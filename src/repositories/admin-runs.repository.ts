import { prisma } from "@/libs/prisma";
import { FOOD_PLACE_TO_REVIEW, PUBLIC_FOOD_PLACE } from "@/repositories/food-places.repository";

/** The three stages Run all goes through, in order. */
export type PipelineStep = "ingestion" | "filter" | "processing";
export const PIPELINE_STEPS: PipelineStep[] = ["ingestion", "filter", "processing"];

/**
 * Every job with a run history. transit (station refresh), walking (venue to
 * station walking times) and food (the food map, from fetching posts to pins)
 * stand alone and are never part of Run all.
 */
export type Step = PipelineStep | "transit" | "walking" | "food";
export const STEPS: Step[] = [...PIPELINE_STEPS, "transit", "walking", "food"];

/** Statuses that mean the run has not finished yet, per step. */
export const OPEN_STATUSES: Record<Step, string[]> = {
    ingestion: ["running"],
    filter: ["submitted", "polling"],
    processing: ["submitted", "polling"],
    transit: ["running"],
    walking: ["running"],
    food: ["running", "polling"]
};

export interface RunRow {
    step: Step;
    id: bigint;
    status: string;
    trigger: string;
    triggered_by: string | null;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
    batch_id: string | null;
    /** walking only: osrm, or haversine for the straight-line estimate. */
    router: string | null;
    counters: Record<string, number>;
}

export interface RunFilter {
    status?: string;
    trigger?: string;
    before?: Date;
}

type AnyRun = {
    id: bigint;
    status: string;
    trigger: string;
    triggered_by: string | null;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
    batch_id?: string | null;
    router?: string | null;
    [key: string]: unknown;
};

const COUNTERS: Record<Step, string[]> = {
    ingestion: ["sources_total", "sources_ok", "sources_failed", "posts_new", "posts_updated"],
    filter: ["posts_submitted", "posts_succeeded", "posts_failed", "events_found"],
    processing: ["posts_submitted", "posts_succeeded", "posts_failed", "events_geocoded"],
    transit: ["stations_fetched"],
    walking: ["venues_updated", "venues_failed", "venues_with_station"],
    food: ["posts_fetched", "posts_new", "posts_submitted", "posts_succeeded", "posts_failed", "places_new", "places_geocoded", "places_not_found"]
};

function toRow(step: Step, run: AnyRun): RunRow {
    const counters: Record<string, number> = {};
    for (const key of COUNTERS[step]) counters[key] = Number(run[key] ?? 0);
    return {
        step,
        id: run.id,
        status: run.status,
        trigger: run.trigger,
        triggered_by: run.triggered_by,
        started_at: run.started_at,
        finished_at: run.finished_at,
        error: run.error,
        batch_id: run.batch_id ?? null,
        router: run.router ?? null,
        counters
    };
}

function delegate(step: Step) {
    switch (step) {
        case "ingestion":
            return prisma.ingestionRun as unknown as RunDelegate;
        case "filter":
            return prisma.filterRun as unknown as RunDelegate;
        case "processing":
            return prisma.processingRun as unknown as RunDelegate;
        case "transit":
            return prisma.transitRun as unknown as RunDelegate;
        case "walking":
            return prisma.walkingRun as unknown as RunDelegate;
        case "food":
            return prisma.foodRun as unknown as RunDelegate;
    }
}

interface RunDelegate {
    findMany(args: unknown): Promise<AnyRun[]>;
    findUnique(args: unknown): Promise<AnyRun | null>;
}

export class AdminRunsRepository {
    async list(steps: Step[], filter: RunFilter, limit: number): Promise<RunRow[]> {
        const where: Record<string, unknown> = {};
        if (filter.status) where.status = filter.status;
        if (filter.trigger) where.trigger = filter.trigger;
        if (filter.before) where.started_at = { lt: filter.before };

        const perStep = await Promise.all(
            steps.map(async (step) => {
                const runs = await delegate(step).findMany({ where, orderBy: [{ started_at: "desc" }, { id: "desc" }], take: limit });
                return runs.map((run) => toRow(step, run));
            })
        );

        return perStep
            .flat()
            .sort((a, b) => b.started_at.getTime() - a.started_at.getTime())
            .slice(0, limit);
    }

    async get(step: Step, id: bigint): Promise<RunRow | null> {
        const run = await delegate(step).findUnique({ where: { id } });
        return run ? toRow(step, run) : null;
    }

    async latest(step: Step): Promise<RunRow | null> {
        const [run] = await delegate(step).findMany({ orderBy: [{ started_at: "desc" }, { id: "desc" }], take: 1 });
        return run ? toRow(step, run) : null;
    }

    async latestOpen(step: Step): Promise<RunRow | null> {
        const [run] = await delegate(step).findMany({
            where: { status: { in: OPEN_STATUSES[step] } },
            orderBy: [{ started_at: "desc" }],
            take: 1
        });
        return run ? toRow(step, run) : null;
    }

    async logs(step: Step, runId: bigint, limit: number) {
        return prisma.pipelineRunLog.findMany({
            where: { step, run_id: runId },
            orderBy: [{ at: "asc" }, { id: "asc" }],
            take: limit
        });
    }

    async llmCalls(step: Step, runId: bigint, result: string | undefined, afterId: bigint | undefined, limit: number) {
        return prisma.llmCallLog.findMany({
            where: {
                step,
                run_id: runId,
                ...(result ? { result } : {}),
                ...(afterId !== undefined ? { id: { gt: afterId } } : {})
            },
            orderBy: { id: "asc" },
            take: limit,
            include: { raw_post: { select: { caption: true, permalink: true } } }
        });
    }

    async llmCallCounts(step: Step, runId: bigint) {
        const groups = await prisma.llmCallLog.groupBy({
            by: ["result"],
            where: { step, run_id: runId },
            _count: { _all: true },
            _sum: { input_tokens: true, output_tokens: true }
        });
        return groups.map((group) => ({
            result: group.result,
            count: group._count._all,
            input_tokens: group._sum.input_tokens ?? 0,
            output_tokens: group._sum.output_tokens ?? 0
        }));
    }

    async backlog() {
        const [awaitingFilter, awaitingProcessing] = await Promise.all([
            prisma.igRawPost.count({ where: { is_event: null, source: { kind: "event" } } }),
            prisma.igRawPost.count({ where: { is_event: true, processed_at: null } })
        ]);
        return { awaiting_filter: awaitingFilter, awaiting_processing: awaitingProcessing };
    }

    /** What is stored now, whoever fetched it, and how many pinned venues still wait to be matched to it. */
    async transitState() {
        const [stations, venuesPending] = await Promise.all([
            prisma.transitStation.aggregate({ _count: { _all: true }, _max: { refreshed_at: true } }),
            prisma.venue.count({ where: { transit_tagged_at: null, lat: { not: null }, lng: { not: null } } })
        ]);
        return { stations: stations._count._all, refreshed_at: stations._max.refreshed_at, venues_pending: venuesPending };
    }

    /** What the food job has to work with, and what it left for an admin to look at. */
    async foodState() {
        const [sources, awaiting, visible, review] = await Promise.all([
            prisma.igSource.findMany({ where: { kind: "food", is_active: true }, select: { username: true }, orderBy: { username: "asc" } }),
            prisma.igRawPost.count({ where: { source: { kind: "food" }, processed_at: null, caption: { not: null }, NOT: { caption: "" } } }),
            prisma.foodPlace.count({ where: PUBLIC_FOOD_PLACE }),
            prisma.foodPlace.count({ where: FOOD_PLACE_TO_REVIEW })
        ]);
        return { sources: sources.map((source) => source.username), awaiting_posts: awaiting, places_visible: visible, places_to_review: review };
    }

    async post(id: bigint) {
        return prisma.igRawPost.findUnique({
            where: { id },
            include: {
                source: { select: { username: true } },
                event: true,
                llm_calls: { orderBy: { id: "desc" }, take: 50 }
            }
        });
    }

    async prompt(hash: string) {
        return prisma.llmPrompt.findUnique({ where: { hash } });
    }
}
