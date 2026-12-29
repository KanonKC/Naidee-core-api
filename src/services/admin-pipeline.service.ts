import { z } from "zod";
import { BadRequestError, NotFoundError } from "@/errors";
import { callIngestion } from "@/libs/ingestion-client";
import { AdminRunsRepository, PIPELINE_STEPS, RunRow, Step, STEPS } from "@/repositories/admin-runs.repository";

const TRIGGER_PATHS: Record<Step, { path: string; limitParam?: string }> = {
    ingestion: { path: "/api/v1/admin/ingestion/trigger", limitParam: "post_limit" },
    filter: { path: "/api/v1/admin/filter/trigger", limitParam: "limit" },
    processing: { path: "/api/v1/admin/processing/trigger", limitParam: "limit" },
    transit: { path: "/api/v1/admin/transit/trigger" },
    walking: { path: "/api/v1/admin/walking/trigger" },
    food: { path: "/api/v1/admin/food/trigger", limitParam: "limit" }
};

/** A run that has not finished after this long is shown as stale. */
const STALE_AFTER_MS: Record<Step, number> = {
    ingestion: 15 * 60_000,
    filter: 2 * 60 * 60_000 + 10 * 60_000,
    processing: 2 * 60 * 60_000 + 10 * 60_000,
    transit: 10 * 60_000,
    walking: 30 * 60_000,
    // A two hour batch at most, then one geocoding call a second.
    food: 3 * 60 * 60_000
};

/** Steps that ask a model something, so their runs have call logs. */
const LLM_STEPS: Step[] = ["filter", "processing", "food"];

const triggerSchema = z.object({ limit: z.number().int().min(1).max(100_000).optional() }).strict();

const listSchema = z.object({
    step: z.enum(["ingestion", "filter", "processing", "transit", "walking", "food"]).optional(),
    status: z.string().max(32).optional(),
    trigger: z.enum(["cron", "manual"]).optional(),
    before: z.iso.datetime({ offset: true }).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20)
});

const callsSchema = z.object({
    result: z.string().max(32).optional(),
    after: z.string().regex(/^\d+$/).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50)
});

export function parseStep(raw: string): Step {
    if (!(STEPS as string[]).includes(raw)) throw new BadRequestError(`step must be one of ${STEPS.join(", ")}`);
    return raw as Step;
}

export function parseId(raw: string): bigint {
    if (!/^\d+$/.test(raw)) throw new BadRequestError("id must be a positive integer");
    return BigInt(raw);
}

export function serializeRun(run: RunRow, now = Date.now()) {
    const open = run.finished_at === null && !["success", "partial", "completed", "failed"].includes(run.status);
    return {
        step: run.step,
        id: run.id.toString(),
        status: run.status,
        open,
        stale: open && now - run.started_at.getTime() > STALE_AFTER_MS[run.step],
        trigger: run.trigger,
        triggered_by: run.triggered_by,
        started_at: run.started_at.toISOString(),
        finished_at: run.finished_at?.toISOString() ?? null,
        duration_ms: (run.finished_at ?? new Date(now)).getTime() - run.started_at.getTime(),
        error: run.error,
        batch_id: run.batch_id,
        router: run.router,
        counters: run.counters
    };
}

function serializeBigInts<T>(value: T): T {
    return JSON.parse(JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? v.toString() : v)));
}

/** Whether Ingestion-Service can use Instagram, as it reports it. */
export interface InstagramTokenStatus {
    state: "ok" | "unusable" | "unknown";
    reason?: "missing" | "rejected" | "permission";
    code?: number;
    message?: string;
    since: string | null;
    checked_at: string | null;
}

interface PipelineStatus {
    run_all_in_progress: boolean;
    steps: Record<string, { next_run: string | null }>;
    /** Missing from an Ingestion-Service older than the token status. */
    instagram_token?: InstagramTokenStatus;
}

export interface TriggerResult {
    httpStatus: number;
    body: { status: string; step: Step | "all"; run_id: string | null; message?: string };
}

export class AdminPipelineService {
    constructor(private readonly runs = new AdminRunsRepository()) {}

    async trigger(stepRaw: string, body: unknown, actor: string | undefined): Promise<TriggerResult> {
        const parsed = triggerSchema.safeParse(body ?? {});
        if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));

        if (stepRaw === "all") {
            const res = await callIngestion<{ status?: string; error?: string }>("POST", "/api/v1/admin/pipeline/run-all", actor);
            if (res.status === 202) return { httpStatus: 202, body: { status: "started", step: "all", run_id: null } };
            if (res.status === 409) return { httpStatus: 409, body: { status: "already_running", step: "all", run_id: null, message: "A Run all is already in progress" } };
            throw new BadRequestError(`Ingestion-Service answered ${res.status}`);
        }

        const step = parseStep(stepRaw);
        const { path, limitParam } = TRIGGER_PATHS[step];
        if (parsed.data.limit && !limitParam) throw new BadRequestError(`${step} does not take a limit`);
        const query = parsed.data.limit ? `?${limitParam}=${parsed.data.limit}` : "";
        const res = await callIngestion<{ run_id?: number; error?: string; message?: string }>("POST", path + query, actor);
        const runId = res.body?.run_id != null ? String(res.body.run_id) : null;

        switch (res.status) {
            case 202:
                return { httpStatus: 202, body: { status: "started", step, run_id: runId } };
            case 409:
                return { httpStatus: 409, body: { status: "already_running", step, run_id: runId, message: `A ${step} run is already in progress` } };
            case 400:
                throw new BadRequestError(res.body?.error ?? res.body?.message ?? "Ingestion-Service rejected the request");
            default:
                throw new BadRequestError(`Ingestion-Service answered ${res.status}: ${res.body?.error ?? res.body?.message ?? ""}`);
        }
    }

    async summary() {
        const now = Date.now();
        const [latest, open, backlog, transitLatest, transitOpen, transitState, walkingLatest, walkingOpen, foodLatest, foodOpen, foodState, status] = await Promise.all([
            Promise.all(PIPELINE_STEPS.map((step) => this.runs.latest(step))),
            Promise.all(PIPELINE_STEPS.map((step) => this.runs.latestOpen(step))),
            this.runs.backlog(),
            this.runs.latest("transit"),
            this.runs.latestOpen("transit"),
            this.runs.transitState(),
            this.runs.latest("walking"),
            this.runs.latestOpen("walking"),
            this.runs.latest("food"),
            this.runs.latestOpen("food"),
            this.runs.foodState(),
            callIngestion<PipelineStatus>("GET", "/api/v1/admin/pipeline/status")
                .then((res) => (res.status === 200 ? { ok: true as const, body: res.body } : { ok: false as const, error: `answered ${res.status}` }))
                .catch((error: Error) => ({ ok: false as const, error: error.message }))
        ]);

        return {
            steps: PIPELINE_STEPS.map((step, index) => ({
                step,
                latest: latest[index] ? serializeRun(latest[index]!, now) : null,
                open: open[index] ? serializeRun(open[index]!, now) : null,
                next_run: status.ok ? status.body.steps?.[step]?.next_run ?? null : null
            })),
            backlog,
            // Beside steps, not in it: steps is what Run all covers.
            transit: {
                latest: transitLatest ? serializeRun(transitLatest, now) : null,
                open: transitOpen ? serializeRun(transitOpen, now) : null,
                stations: transitState.stations,
                refreshed_at: transitState.refreshed_at?.toISOString() ?? null,
                venues_pending: transitState.venues_pending
            },
            walking: {
                latest: walkingLatest ? serializeRun(walkingLatest, now) : null,
                open: walkingOpen ? serializeRun(walkingOpen, now) : null
            },
            food: {
                latest: foodLatest ? serializeRun(foodLatest, now) : null,
                open: foodOpen ? serializeRun(foodOpen, now) : null,
                ...foodState
            },
            run_all_in_progress: status.ok ? status.body.run_all_in_progress : null,
            // Up is not the same as ready: without a usable token it cannot fetch posts.
            instagram_token: status.ok ? status.body.instagram_token ?? null : null,
            ingestion_reachable: status.ok,
            ingestion_error: status.ok ? null : status.error
        };
    }

    async listRuns(query: unknown) {
        const parsed = listSchema.safeParse(query);
        if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        const { step, status, trigger, before, limit } = parsed.data;

        const rows = await this.runs.list(step ? [step] : STEPS, { status, trigger, before: before ? new Date(before) : undefined }, limit + 1);
        const page = rows.slice(0, limit);
        return {
            data: page.map((run) => serializeRun(run)),
            next_before: rows.length > limit ? page[page.length - 1].started_at.toISOString() : null
        };
    }

    async getRun(stepRaw: string, idRaw: string) {
        const step = parseStep(stepRaw);
        const id = parseId(idRaw);
        const run = await this.runs.get(step, id);
        if (!run) throw new NotFoundError(`${step} run ${id} not found`);

        const [logs, calls] = await Promise.all([this.runs.logs(step, id, 2000), LLM_STEPS.includes(step) ? this.runs.llmCallCounts(step, id) : []]);
        return {
            run: serializeRun(run),
            logs: serializeBigInts(logs),
            llm_calls: calls
        };
    }

    async listCalls(stepRaw: string, idRaw: string, query: unknown) {
        const step = parseStep(stepRaw);
        const id = parseId(idRaw);
        const parsed = callsSchema.safeParse(query);
        if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        const { result, after, limit } = parsed.data;

        const rows = await this.runs.llmCalls(step, id, result, after ? BigInt(after) : undefined, limit + 1);
        const page = rows.slice(0, limit);
        return {
            data: serializeBigInts(page),
            next_after: rows.length > limit ? page[page.length - 1].id.toString() : null
        };
    }

    async getPost(idRaw: string) {
        const id = parseId(idRaw);
        const post = await this.runs.post(id);
        if (!post) throw new NotFoundError(`post ${id} not found`);
        return serializeBigInts(post);
    }

    async getPrompt(hash: string) {
        if (!/^[0-9a-f]{8,64}$/.test(hash)) throw new BadRequestError("hash must be hex");
        const prompt = await this.runs.prompt(hash);
        if (!prompt) throw new NotFoundError("prompt not found");
        return prompt;
    }
}
