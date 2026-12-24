import { prisma } from "@/libs/prisma";

export interface StoredConfig {
    key: string;
    value: string | null;
    value_encrypted: string | null;
    is_secret: boolean;
    updated_at: Date;
    updated_by: string | null;
}

export class AppConfigRepository {
    async all(): Promise<StoredConfig[]> {
        return prisma.appConfig.findMany();
    }

    async find(key: string): Promise<StoredConfig | null> {
        return prisma.appConfig.findUnique({ where: { key } });
    }

    /** Upsert the value and write the audit row in one transaction. */
    async set(row: Omit<StoredConfig, "updated_at">, fingerprint: string): Promise<void> {
        await prisma.$transaction([
            prisma.appConfig.upsert({
                where: { key: row.key },
                create: { ...row, updated_at: new Date() },
                update: { value: row.value, value_encrypted: row.value_encrypted, is_secret: row.is_secret, updated_by: row.updated_by, updated_at: new Date() }
            }),
            prisma.appConfigAudit.create({ data: { key: row.key, action: "set", actor: row.updated_by, value_fingerprint: fingerprint } })
        ]);
    }

    /** Remove the override (the key falls back to env) and audit it. */
    async reset(key: string, actor: string | null): Promise<boolean> {
        const [deleted] = await prisma.$transaction([
            prisma.appConfig.deleteMany({ where: { key } }),
            prisma.appConfigAudit.create({ data: { key, action: "reset", actor } })
        ]);
        return deleted.count > 0;
    }

    /** Record that someone was shown a secret in full. */
    async recordReveal(key: string, source: "admin" | "default", actor: string, fingerprint: string): Promise<void> {
        await prisma.appConfigAudit.create({
            data: { key, action: source === "admin" ? "reveal" : "reveal_default", actor, value_fingerprint: fingerprint }
        });
    }

    async audit(limit: number) {
        return prisma.appConfigAudit.findMany({ orderBy: { at: "desc" }, take: limit });
    }
}
