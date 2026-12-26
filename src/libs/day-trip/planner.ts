import type { VisitWindow } from "./window";

export interface PlannerStop {
    window: VisitWindow;
    stay: number;
}

export interface PlannedVisit {
    /** Index into the stops given to plan(). */
    stop: number;
    arrive: number;
    /** Minutes waiting for it to open. */
    wait: number;
    start: number;
    leave: number;
}

export interface PlannerResult {
    visits: PlannedVisit[];
    /** Stops left out because no order fits them. */
    dropped: number[];
    /** Back at the end point. */
    finish: number;
}

export interface PlannerInput {
    stops: PlannerStop[];
    /**
     * Minutes between points: index 0 is the start, 1..n the stops in order,
     * n+1 the end point.
     */
    travel: number[][];
    startAt: number;
    /** Must be back at the end point by then. */
    endBy: number;
    /** true: visit in the given order, leaving out what does not fit. */
    keepOrder?: boolean;
}

/** Arrival at a stop: null if it cannot be visited then. */
function visit(stop: PlannerStop, arrive: number): { start: number; leave: number } | null {
    if (arrive > stop.window.latestArrival) return null;
    const start = Math.max(arrive, stop.window.opensAt);
    const leave = start + stop.stay;
    if (leave > stop.window.closesAt) return null;
    return { start, leave };
}

/**
 * Plan A: the order that fits the most stops, then gets back earliest.
 * Waiting is allowed, so leaving a stop earlier is never worse, which makes
 * "earliest departure per (visited set, last stop)" an exact DP. 10 stops is
 * 1024 x 10 states.
 */
export function plan(input: PlannerInput): PlannerResult {
    return input.keepOrder ? planInOrder(input) : planBest(input);
}

function planBest({ stops, travel, startAt, endBy }: PlannerInput): PlannerResult {
    const n = stops.length;
    const end = n + 1;
    const size = 1 << n;
    const leaveAt = new Float64Array(size * n).fill(Infinity);
    const prev = new Int16Array(size * n).fill(-1);

    for (let k = 0; k < n; k++) {
        const v = visit(stops[k], startAt + travel[0][k + 1]);
        if (v) leaveAt[(1 << k) * n + k] = v.leave;
    }
    for (let mask = 1; mask < size; mask++) {
        for (let last = 0; last < n; last++) {
            const t = leaveAt[mask * n + last];
            if (t === Infinity) continue;
            for (let next = 0; next < n; next++) {
                if (mask & (1 << next)) continue;
                const v = visit(stops[next], t + travel[last + 1][next + 1]);
                if (!v) continue;
                const key = (mask | (1 << next)) * n + next;
                if (v.leave < leaveAt[key]) {
                    leaveAt[key] = v.leave;
                    prev[key] = last;
                }
            }
        }
    }

    let best: { mask: number; last: number; finish: number; count: number } | null = null;
    for (let mask = 1; mask < size; mask++) {
        const count = popcount(mask);
        for (let last = 0; last < n; last++) {
            const t = leaveAt[mask * n + last];
            if (t === Infinity) continue;
            const finish = t + travel[last + 1][end];
            if (finish > endBy) continue;
            if (!best || count > best.count || (count === best.count && finish < best.finish)) best = { mask, last, finish, count };
        }
    }
    if (!best) return { visits: [], dropped: stops.map((_, i) => i), finish: startAt + travel[0][end] };

    const order: number[] = [];
    let mask = best.mask;
    let last = best.last;
    while (last !== -1) {
        order.unshift(last);
        const p = prev[mask * n + last];
        mask &= ~(1 << last);
        last = p;
    }
    return replay(stops, travel, startAt, order);
}

function planInOrder({ stops, travel, startAt, endBy }: PlannerInput): PlannerResult {
    const end = stops.length + 1;
    const order: number[] = [];
    let at = 0;
    let time = startAt;
    for (let k = 0; k < stops.length; k++) {
        const v = visit(stops[k], time + travel[at][k + 1]);
        // Keep it only if we can still get back in time afterwards.
        if (!v || v.leave + travel[k + 1][end] > endBy) continue;
        order.push(k);
        at = k + 1;
        time = v.leave;
    }
    return replay(stops, travel, startAt, order);
}

function replay(stops: PlannerStop[], travel: number[][], startAt: number, order: number[]): PlannerResult {
    const end = stops.length + 1;
    const visits: PlannedVisit[] = [];
    let at = 0;
    let time = startAt;
    for (const k of order) {
        const arrive = time + travel[at][k + 1];
        const v = visit(stops[k], arrive)!;
        visits.push({ stop: k, arrive, wait: v.start - arrive, start: v.start, leave: v.leave });
        at = k + 1;
        time = v.leave;
    }
    const kept = new Set(order);
    return { visits, dropped: stops.map((_, i) => i).filter((i) => !kept.has(i)), finish: time + travel[at][end] };
}

function popcount(x: number): number {
    let c = 0;
    while (x) {
        x &= x - 1;
        c++;
    }
    return c;
}
