import { bangkokDate, bangkokMinuteOfDay, DAY_MIN, daysBetween } from "./time";

export const DEFAULT_STAY_MIN = 60;
/**
 * A one-day event this long or shorter is a show (a gig, a workshop): you go
 * for all of it and being late matters. Longer ones (a market, a fair) are
 * dropped in on like an exhibition.
 */
const MAX_SHOW_MIN = 180;
/** Arriving at a show with no end time later than this after it starts does not count. */
const SHOW_LATE_GRACE_MIN = 30;

export interface EventTiming {
    start_at: Date | null;
    end_at: Date | null;
    start_time_known: boolean;
    end_time_known: boolean;
}

/**
 * When a stop can be visited on the trip day, in minutes after Bangkok midnight.
 * Kanon decided there are no venue opening hours: only the event's own times.
 */
export interface VisitWindow {
    /** Earliest arrival. Arriving before it means waiting. */
    opensAt: number;
    /** Must have left by then. */
    closesAt: number;
    /** Latest arrival that still counts, for a show without an end time. */
    latestArrival: number;
    /** A one-day event with a start time: arriving after it starts is late. */
    isShow: boolean;
    /** Show start, for the "late" warning. */
    showStart: number | null;
    /** What the stay is when the user gives none. */
    defaultStay: number;
}

/** null when the event is not on that day. */
export function visitWindow(event: EventTiming, date: string): VisitWindow | null {
    if (!event.start_at) return null;
    const startDate = bangkokDate(event.start_at);
    const endDate = event.end_at ? bangkokDate(event.end_at) : startDate;
    if (daysBetween(startDate, date) < 0 || daysBetween(date, endDate) < 0) return null;

    const startTod = event.start_time_known ? bangkokMinuteOfDay(event.start_at) : null;
    const endTod = event.end_at && event.end_time_known ? bangkokMinuteOfDay(event.end_at) : null;
    const span = daysBetween(startDate, endDate);
    // A one-night show that ends after midnight, e.g. 20:00 to 02:00.
    const overnight = span === 1 && startTod !== null && endTod !== null && endTod < startTod;
    if (overnight && date === endDate) return null;
    const oneDay = span === 0 || overnight;

    const opensAt = startTod ?? 0;
    let closesAt = DAY_MIN;
    if (endTod !== null) {
        if (overnight) closesAt = DAY_MIN + endTod;
        else if (oneDay || date === endDate || endTod > opensAt) closesAt = endTod;
    }
    // An end at or before the start is a placeholder, not a real end.
    if (closesAt <= opensAt) closesAt = DAY_MIN;

    const hasEnd = closesAt < DAY_MIN || overnight;
    const isShow = oneDay && startTod !== null && (!hasEnd || closesAt - opensAt <= MAX_SHOW_MIN);
    const latestArrival = isShow && !hasEnd ? opensAt + SHOW_LATE_GRACE_MIN : closesAt;
    const defaultStay = isShow && hasEnd ? Math.max(closesAt - opensAt, 15) : DEFAULT_STAY_MIN;

    return { opensAt, closesAt, latestArrival, isShow, showStart: isShow ? opensAt : null, defaultStay };
}
