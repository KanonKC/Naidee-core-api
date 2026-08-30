import { Request, Response, NextFunction } from "express";
import { TError, InternalServerError } from "@/errors";
import TLogger, { Layer } from "@/logging/logger";

const logger = new TLogger(Layer.MIDDLEWARE);

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
    const error = err instanceof TError ? err : new InternalServerError();
    if (!(err instanceof TError)) {
        logger.error({ message: "Unhandled error", error: err as Error });
    }
    res.status(error.status).json(error.toJSON());
}
