import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import { BadRequestError } from "@/errors";
import { TravelTimeService } from "@/services/travel-time.service";

/** Day Trip allows 10 stops; a start and an end point make 12. */
const MAX_POINTS = 12;

const matrixSchema = z.object({
    points: z
        .array(
            z.object({
                lat: z.number().min(-90).max(90),
                lng: z.number().min(-180).max(180),
                venue_id: z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).optional()
            })
        )
        .min(2)
        .max(MAX_POINTS)
});

const service = new TravelTimeService();

/**
 * POST /admin/travel/matrix: travel time between up to 12 points, for checking
 * the numbers Day Trip will plan with against real places.
 */
export async function travelMatrix(req: Request, res: Response, next: NextFunction) {
    try {
        const parsed = matrixSchema.safeParse(req.body);
        if (!parsed.success) throw new BadRequestError(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
        const points = parsed.data.points.map((p) => ({ lat: p.lat, lng: p.lng, venueId: p.venue_id === undefined ? undefined : BigInt(p.venue_id) }));
        res.json({ data: await service.matrix(points) });
    } catch (error) {
        next(error);
    }
}
