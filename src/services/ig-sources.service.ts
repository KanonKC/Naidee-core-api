import { BadRequestError } from "@/errors";
import { IgSourcesRepository, type IgSourceWithCount } from "@/repositories/ig-sources.repository";
import { igSourceCreateSchema, igSourceUpdateSchema } from "@/schemas/ig-source.schema";

function serialize({ _count, ...source }: IgSourceWithCount) {
    return { ...source, id: source.id.toString(), post_count: _count.raw_posts };
}

export class IgSourcesService {
    constructor(private readonly repository: Pick<IgSourcesRepository, "list" | "create" | "update"> = new IgSourcesRepository()) {}

    async list() {
        return (await this.repository.list()).map(serialize);
    }

    async create(body: unknown) {
        const parsed = igSourceCreateSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        }
        return serialize(await this.repository.create(parsed.data));
    }

    async update(id: string, body: unknown) {
        if (!/^\d{1,18}$/.test(id)) throw new BadRequestError(`Invalid IG source id: ${id}`);
        const parsed = igSourceUpdateSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        }
        return serialize(await this.repository.update(BigInt(id), parsed.data));
    }
}
