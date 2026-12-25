import type { Request, Response } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';

/**
 * Returns exact `{ "status": "ok" }` with HTTP 200 for uptime and connectivity checks.
 */
export function getHealth(_req: Request, res: Response<HealthResponse>): void {
  res.status(200).json({ status: 'ok' });
}
