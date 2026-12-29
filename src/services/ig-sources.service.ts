import { BadRequestError } from "@/errors";
import { IgSourcesRepository, type IgSourceWithCount } from "@/repositories/ig-sources.repository";
import { fetchIgProfile } from "@/libs/ig-profile";
import { igSourceCreateSchema, igSourceUpdateSchema } from "@/schemas/ig-source.schema";

function serialize({ _count, ...source }: IgSourceWithCount) {
    return { ...source, id: source.id.toString(), post_count: _count.raw_posts };
}

function parseId(id: string): bigint {
    if (!/^\d{1,18}$/.test(id)) throw new BadRequestError(`Invalid IG source id: ${id}`);
    return BigInt(id);
}

export class IgSourcesService {
    constructor(
        private readonly repository: Pick<IgSourcesRepository, "list" | "get" | "assertUsernameFree" | "create" | "update"> = new IgSourcesRepository(),
        private readonly fetchProfile = fetchIgProfile
    ) {}

    async list() {
        return (await this.repository.list()).map(serialize);
    }

    /** Adds an account Instagram knows, with the name and picture it has there. */
    async create(body: unknown, actor?: string) {
        const parsed = igSourceCreateSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        }
        await this.repository.assertUsernameFree(parsed.data.username);
        const profile = await this.fetchProfile(parsed.data.username, actor);
        return serialize(await this.repository.create({ ...parsed.data, ...profile }));
    }

    async update(rawId: string, body: unknown, actor?: string) {
        const id = parseId(rawId);
        const parsed = igSourceUpdateSchema.safeParse(body);
        if (!parsed.success) {
            throw new BadRequestError(parsed.error.issues.map((issue) => issue.message).join("; "));
        }
        const { username } = parsed.data;
        const renamed = username !== undefined && username !== (await this.repository.get(id)).username;
        if (!renamed) return serialize(await this.repository.update(id, parsed.data));

        // Another account: it must exist too, and brings its own name and picture.
        await this.repository.assertUsernameFree(username, id);
        const profile = await this.fetchProfile(username, actor);
        return serialize(await this.repository.update(id, { ...parsed.data, ...profile }));
    }

    /** Reads the name and picture from Instagram again. */
    async refreshProfile(rawId: string, actor?: string) {
        const id = parseId(rawId);
        const { username, profile_image_url } = await this.repository.get(id);
        const profile = await this.fetchProfile(username, actor);
        // A picture that could not be copied this time is no reason to drop the one we have.
        return serialize(await this.repository.update(id, { display_name: profile.display_name, profile_image_url: profile.profile_image_url ?? profile_image_url }));
    }
}
