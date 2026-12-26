import { Request, Response, NextFunction } from "express";
import { TooManyRequestsError } from "@/errors";

/**
 * Who is calling. core-api sits behind the website's server and Cloudflare,
 * so the socket address is theirs: Cloudflare's header first, then the first
 * forwarded address (the website's proxy routes pass the browser's on).
 */
export function clientKey(req: Request): string {
    const cf = req.header("cf-connecting-ip");
    if (cf) return cf.trim();
    const forwarded = req.header("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim();
    return req.ip ?? "unknown";
}

/**
 * A fixed-window limit per caller, kept in memory. One core-api process, so
 * no shared store is needed; a restart only resets the counts.
 */
export function rateLimit({ windowMs, max }: { windowMs: number; max: number }) {
    const hits = new Map<string, { count: number; resetAt: number }>();
    return (req: Request, res: Response, next: NextFunction) => {
        const now = Date.now();
        if (hits.size > 10_000) {
            for (const [key, value] of hits) if (value.resetAt <= now) hits.delete(key);
        }
        const key = clientKey(req);
        let entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }
        entry.count++;
        if (entry.count > max) {
            res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
            next(new TooManyRequestsError("ลองใหม่อีกครั้งในอีกสักครู่"));
            return;
        }
        next();
    };
}
