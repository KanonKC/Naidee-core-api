import { BadRequestError, NotFoundError } from "@/errors";
import { liveConfig } from "@/libs/live-config";
import { EventsRepository, EventWithDetail, EventWithVenue } from "@/repositories/events.repository";

export interface EventListQuery {
    from?: string;
    to?: string;
    categories?: string[];
    nearTransit?: boolean;
}

function parseDate(value: string | undefined, field: string): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        throw new BadRequestError(`Invalid ${field} date`);
    }
    return date;
}

interface StationMatch {
    station: { name: string; name_th: string | null; line: string };
    walk_min: number;
}

export function serializeStation({ station, walk_min }: StationMatch) {
    return {
        name: station.name,
        name_th: station.name_th,
        line: station.line,
        walk_min
    };
}

function serializeVenue(venue: EventWithVenue["venue"]) {
    if (!venue) return null;
    const nearestStation = venue.transit[0] ? serializeStation(venue.transit[0]) : null;
    return {
        id: venue.id.toString(),
        name: venue.name_th ?? venue.name,
        address_text: venue.address_text,
        lat: venue.lat,
        lng: venue.lng,
        marker_icon: venue.marker_icon,
        /** Closest station within walking range (stored up to ~30 min), or null. */
        nearest_station: nearestStation,
        near_transit: nearestStation !== null && nearestStation.walk_min <= liveConfig.nearTransitWalkMin
    };
}

/**
 * The picture of a post: our own copy first, because Instagram's links expire
 * after a few days. A video's media_url is the video file, never a picture.
 */
export function pictureOf(post: EventWithVenue["raw_post"]): string | null {
    if (!post) return null;
    return post.image_url ?? post.thumbnail_url ?? (post.media_type === "VIDEO" ? null : post.media_url) ?? null;
}

export function serializeEvent(event: EventWithVenue) {
    return {
        id: event.id.toString(),
        title: event.title,
        start_at: event.start_at,
        end_at: event.end_at,
        start_time_known: event.start_time_known,
        end_time_known: event.end_time_known,
        price_text: event.price_text,
        categories: event.categories,
        tags: event.tags,
        registration_url: event.registration_url,
        venue: serializeVenue(event.venue),
        thumbnail_url: pictureOf(event.raw_post)
    };
}

function serializeEventDetail(event: EventWithDetail) {
    const summary = serializeEvent(event);
    return {
        ...summary,
        venue: summary.venue && {
            ...summary.venue,
            /** Stations that count as near, closest first. An interchange has one entry per line. */
            nearby_stations: (event.venue?.transit ?? [])
                .filter((match) => match.walk_min <= liveConfig.nearTransitWalkMin)
                .map(serializeStation)
        },
        caption: event.raw_post.caption,
        permalink: event.raw_post.permalink,
        media_url: event.raw_post.media_url,
        source_username: event.raw_post.source.username
    };
}

export class EventsService {
    private readonly repository: EventsRepository;

    constructor(repository: EventsRepository = new EventsRepository()) {
        this.repository = repository;
    }

    async list(query: EventListQuery) {
        const from = parseDate(query.from, "from");
        const to = parseDate(query.to, "to");

        if (from && to && from > to) {
            throw new BadRequestError("`from` must be before `to`");
        }

        const events = await this.repository.list({
            from,
            to,
            categories: query.categories,
            nearTransit: query.nearTransit
        });
        return events.map(serializeEvent);
    }

    async getById(idParam: string) {
        let id: bigint;
        try {
            id = BigInt(idParam);
        } catch {
            throw new BadRequestError("Invalid event id");
        }

        const event = await this.repository.findById(id);
        if (!event) {
            throw new NotFoundError("Event not found");
        }

        return serializeEventDetail(event);
    }
}
