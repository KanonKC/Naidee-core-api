/** Bangkok has no daylight saving: always UTC+7. */
export const BANGKOK_OFFSET_MIN = 7 * 60;
export const DAY_MIN = 24 * 60;

/** "YYYY-MM-DD" of the Bangkok calendar day the instant falls on. */
export function bangkokDate(instant: Date): string {
    return new Date(instant.getTime() + BANGKOK_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

/** Minutes after Bangkok midnight. */
export function bangkokMinuteOfDay(instant: Date): number {
    const shifted = new Date(instant.getTime() + BANGKOK_OFFSET_MIN * 60_000);
    return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** The instant `minutes` after Bangkok midnight of `date` (may run past 24:00). */
export function bangkokInstant(date: string, minutes: number): Date {
    const [y, m, d] = date.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d) - BANGKOK_OFFSET_MIN * 60_000 + minutes * 60_000);
}

/** Whole days from `a` to `b`, both "YYYY-MM-DD". */
export function daysBetween(a: string, b: string): number {
    return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function addDays(date: string, days: number): string {
    return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "HH:MM" to minutes; null when malformed. */
export function parseClock(value: string): number | null {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
