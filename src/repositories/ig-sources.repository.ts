import { prisma } from "@/libs/prisma";
import { Prisma, type IgSource } from "../../generated/prisma/client";
import { ConflictError, NotFoundError } from "@/errors";
import type { IgProfile, IgSourceCreate, IgSourceUpdate } from "@/schemas/ig-source.schema";

const WITH_COUNT = { _count: { select: { raw_posts: true } } } as const;

export type IgSourceWithCount = Prisma.IgSourceGetPayload<{ include: typeof WITH_COUNT }>;

/**
 * The columns an edit writes. Turning a source back on, or pointing it at
 * another username, starts a new failure streak: Ingestion deactivates at a
 * fixed count, so an old streak would switch it off again on the next error.
 */
export function igSourceChanges(current: { username: string; is_active: boolean }, update: IgSourceUpdate & Partial<IgProfile>, now = new Date()): Prisma.IgSourceUpdateInput {
    const reactivated = update.is_active === true && !current.is_active;
    const renamed = update.username !== undefined && update.username !== current.username;
    return {
        ...update,
        ...(reactivated || renamed ? { consecutive_failures: 0, last_error: null } : {}),
        updated_at: now
    };
}

export class IgSourcesRepository {
    /** Every source. A few hundred rows at most, so no paging. */
    list(): Promise<IgSourceWithCount[]> {
        return prisma.igSource.findMany({ include: WITH_COUNT, orderBy: { username: "asc" } });
    }

    async get(id: bigint): Promise<IgSource> {
        const source = await prisma.igSource.findUnique({ where: { id } });
        if (!source) throw new NotFoundError(`IG source not found: id=${id}`);
        return source;
    }

    /** Throws when another source has the username. */
    assertUsernameFree(username: string, selfId?: bigint): Promise<void> {
        return assertUsernameFree(prisma, username, selfId);
    }

    async create(source: IgSourceCreate & IgProfile): Promise<IgSourceWithCount> {
        try {
            return await prisma.$transaction(async (tx) => {
                await assertUsernameFree(tx, source.username);
                return tx.igSource.create({ data: source, include: WITH_COUNT });
            });
        } catch (error) {
            throw asUsernameTaken(error, source.username);
        }
    }

    async update(id: bigint, update: IgSourceUpdate & Partial<IgProfile>): Promise<IgSourceWithCount> {
        try {
            return await prisma.$transaction(async (tx) => {
                // Locked so a sync finishing now cannot change the row between the read and the write.
                await tx.$queryRaw`SELECT id FROM ig_sources WHERE id = ${id} FOR UPDATE`;
                const current = await tx.igSource.findUnique({ where: { id } });
                if (!current) throw new NotFoundError(`IG source not found: id=${id}`);

                if (update.kind !== undefined && update.kind !== current.kind) await assertNoPosts(tx, current);
                if (update.username !== undefined) await assertUsernameFree(tx, update.username, id);
                return tx.igSource.update({ where: { id }, data: igSourceChanges(current, update), include: WITH_COUNT });
            });
        } catch (error) {
            throw asUsernameTaken(error, update.username);
        }
    }
}

/** The unique index is case sensitive, Instagram is not. */
async function assertUsernameFree(tx: Prisma.TransactionClient, username: string, selfId?: bigint): Promise<void> {
    const other = await tx.igSource.findFirst({
        where: { id: { not: selfId }, username: { equals: username.replace(/_/g, "\\_"), mode: "insensitive" } }
    });
    if (other) throw usernameTaken(username);
}

/** Posts already read as one kind would be left half converted by a switch to the other. */
async function assertNoPosts(tx: Prisma.TransactionClient, source: { id: bigint; username: string }): Promise<void> {
    const posts = await tx.igRawPost.count({ where: { source_id: source.id } });
    if (posts > 0) throw new ConflictError(`@${source.username} already has ${posts} posts, so its kind can no longer change`, { code: "ig_source_has_posts" });
}

/** Two saves of the same username at once: the index refuses the second. */
function asUsernameTaken(error: unknown, username: string | undefined): unknown {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002" ? usernameTaken(username) : error;
}

function usernameTaken(username: string | undefined) {
    return new ConflictError(`@${username} is already an IG source`, { code: "ig_username_taken" });
}
