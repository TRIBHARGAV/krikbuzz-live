import type { Request, Response } from 'express';
import type { HealthResponse } from '@krikbuzz/shared';
import {
  getModerationProviderDiagnostics,
  type ModerationProviderDiagnostics,
} from '../ai/moderation.service';
import { env } from '../config/env';
import {
  demoBallSimulator,
  type BallSimulatorStatus,
} from '../simulator/ballSimulator';

export interface SimulatorHealthResponse {
  autoStartEnabled: boolean;
  simulator: BallSimulatorStatus;
  moderation: ModerationProviderDiagnostics;
}

/**
 * Returns exact `{ "status": "ok" }` with HTTP 200 for uptime and connectivity checks.
 */
export function getHealth(_req: Request, res: Response<HealthResponse>): void {
  res.status(200).json({ status: 'ok' });
}

/**
 * Returns non-sensitive simulator runtime and advisory lock status for observability.
 */
export function getSimulatorHealth(
  _req: Request,
  res: Response<SimulatorHealthResponse>,
): void {
  res.status(200).json({
    autoStartEnabled: env.SIMULATOR_AUTO_START === 'true',
    simulator: demoBallSimulator.getStatus(),
    moderation: getModerationProviderDiagnostics(),
  });
}
