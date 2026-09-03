import { Request, Response, NextFunction } from "express";
import { timingSafeEqual } from "node:crypto";
import config from "@/config";
import { UnauthorizedError } from "@/errors";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.MIDDLEWARE);
const ADMIN_API_KEY_HEADER = "x-api-key";

/**
 * Guards /api/admin/* routes with a shared secret, mirroring AuthenticateAdmin
 * in Ingestion-Service. Comparison is constant-time so the key cannot be
 * recovered by timing the response. An unset ADMIN_API_KEY never authenticates.
 */
export function authenticateAdmin(req: Request, _res: Response, next: NextFunction) {
    logger.setContext("middleware.authenticateAdmin", { silent: true });

    const presented = req.header(ADMIN_API_KEY_HEADER) ?? "";
    const secret = config.adminApiKey;

    if (!presented || !secret || !constantTimeEqual(presented, secret)) {
        logger.warn({ message: "Admin authentication rejected" });
        next(new UnauthorizedError("Invalid admin key"));
        return;
    }

    next();
}

function constantTimeEqual(a: string, b: string): boolean {
    const bufferA = Buffer.from(a);
    const bufferB = Buffer.from(b);
    if (bufferA.length !== bufferB.length) return false;
    return timingSafeEqual(bufferA, bufferB);
}
