import { Prisma } from "../../generated/prisma/client";
import { AiAnswer, Correction } from "@/libs/corrections";

export interface CorrectionContext {
    actor: string | null;
    note?: string | null;
    report_topics?: string[];
    /** The event being corrected, when there is one. */
    post?: { event_id: bigint; raw_post_id: bigint; caption: string | null; posted_at: Date };
    call?: AiCall | null;
}

export interface AiCall {
    model: string;
    prompt_hash: string | null;
    answer: AiAnswer;
}

/** The model's latest answer for a post, or null when it was pruned or never logged. */
export async function findAiCall(tx: Prisma.TransactionClient, rawPostId: bigint): Promise<AiCall | null> {
    const call = await tx.llmCallLog.findFirst({
        where: { raw_post_id: rawPostId, step: "processing", result: "succeeded" },
        orderBy: { id: "desc" },
        select: { model: true, prompt_hash: true, parsed: true }
    });
    return call?.parsed ? { model: call.model, prompt_hash: call.prompt_hash, answer: call.parsed as AiAnswer } : null;
}

const orNull = (value: Correction["old_value"]) => value ?? Prisma.DbNull;

export async function writeCorrections(tx: Prisma.TransactionClient, corrections: Correction[], context: CorrectionContext): Promise<void> {
    if (corrections.length === 0) return;
    const earlier = await tx.correctionLog.findMany({
        where: { OR: corrections.map(({ entity_type, entity_id, field }) => ({ entity_type, entity_id, field })) },
        select: { entity_type: true, entity_id: true, field: true }
    });
    const key = (row: Pick<Correction, "entity_id" | "field"> & { entity_type: string }) => `${row.entity_type}:${row.entity_id}:${row.field}`;
    const corrected = new Set(earlier.map(key));

    await tx.correctionLog.createMany({
        data: corrections.map((row) => ({
            ...row,
            old_value: orNull(row.old_value),
            new_value: orNull(row.new_value),
            ai_value: orNull(row.ai_value),
            origin: corrected.has(key(row)) ? "admin" : row.origin,
            ...context.post,
            model: context.call?.model,
            prompt_hash: context.call?.prompt_hash,
            report_topics: context.report_topics ?? [],
            note: context.note,
            actor: context.actor
        }))
    });
}
