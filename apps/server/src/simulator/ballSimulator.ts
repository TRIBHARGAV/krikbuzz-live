import crypto from 'node:crypto';
import type {
  BallRecord,
  DeliveryInput,
  InningsRecord,
  PlayerRecord,
  WicketType,
} from '@krikbuzz/shared';
import type { Pool, PoolClient } from 'pg';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getDbPool } from '../db/client';
import { getLatestBallSeq, mapBall } from '../repositories/balls.repository';
import { findInningsByMatchId } from '../repositories/innings.repository';
import { findMatchById } from '../repositories/matches.repository';
import { AppError } from '../utils/AppError';
import {
  isInningsCompleted,
  validateDelivery,
} from '../services/cricketScoring';
import {
  persistValidatedDelivery,
  type PersistDeliveryInput,
  type PersistDeliveryResult,
} from '../services/deliveryPersistence.service';
import { scoreCompletedOver } from '../services/prediction.service';

export interface GeneratedDelivery extends DeliveryInput {
  commentary: string;
}

export interface LineupState {
  battingTeam: string;
  bowlingTeam: string;
  batters: string[];
  bowlers: string[];
  striker: string;
  nonStriker: string;
  bowler: string;
  nextBatterIndex: number;
  bowlerIndex: number;
}

export interface BallSimulatorOptions {
  matchId?: string;
  intervalMs?: number;
  maxOvers?: number;
  loopOnComplete?: boolean;
  pool?: Pool;
  random?: () => number;
  onDelivery?: (result: PersistDeliveryResult) => void;
}

export interface BallSimulatorStatus {
  matchId: string;
  running: boolean;
  lockHeld: boolean;
  currentInningsNumber: number | null;
  lastSeq: number;
  lastError: string | null;
  deliveriesProcessed: number;
}

// In-process registry to prevent two BallSimulator instances in the same Node process
// from running concurrently against the same matchId.
const activeInProcessMatches = new Set<string>();

/**
 * Generates a realistic cricket delivery outcome covering dots, 1/2/3/4/6 runs,
 * wides, no-balls, byes, leg-byes, and wickets, validated through `validateDelivery`.
 */
export function generateRealisticDelivery(params: {
  striker: string;
  nonStriker: string;
  bowler: string;
  random?: () => number;
}): GeneratedDelivery {
  const rand = (params.random ?? Math.random)();
  let raw: GeneratedDelivery;

  if (rand < 0.28) {
    raw = {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `${params.bowler} bowls a tight length delivery; ${params.striker} defends.`,
    };
  } else if (rand < 0.54) {
    raw = {
      runsOffBat: 1,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `${params.striker} nudges it into the gap for a quick single.`,
    };
  } else if (rand < 0.66) {
    raw = {
      runsOffBat: 2,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `${params.striker} places it cleanly into the deep for two runs.`,
    };
  } else if (rand < 0.7) {
    raw = {
      runsOffBat: 3,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `Well-timed drive by ${params.striker}; the batters sprint back for three.`,
    };
  } else if (rand < 0.81) {
    raw = {
      runsOffBat: 4,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `FOUR! ${params.striker} pierces the infield off ${params.bowler}.`,
    };
  } else if (rand < 0.87) {
    raw = {
      runsOffBat: 6,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `SIX! ${params.striker} launches ${params.bowler} high over the boundary!`,
    };
  } else if (rand < 0.91) {
    raw = {
      runsOffBat: 0,
      extras: 1,
      extraType: 'wide',
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `Wide signalled! ${params.bowler} strays down the leg side.`,
    };
  } else if (rand < 0.94) {
    raw = {
      runsOffBat: 0,
      extras: 1,
      extraType: 'no_ball',
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `No-ball! ${params.bowler} oversteps the popping crease.`,
    };
  } else if (rand < 0.96) {
    raw = {
      runsOffBat: 0,
      extras: 1,
      extraType: 'bye',
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `Beats the bat and the keeper; the batters sneak a bye.`,
    };
  } else if (rand < 0.98) {
    raw = {
      runsOffBat: 0,
      extras: 1,
      extraType: 'leg_bye',
      wicket: false,
      wicketType: null,
      dismissedPlayer: null,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `Clips the pad and rolls away for a leg-bye.`,
    };
  } else {
    const wicketTypes: readonly WicketType[] = [
      'bowled',
      'caught',
      'lbw',
      'stumped',
    ];
    const wicketIndex = Math.min(
      wicketTypes.length - 1,
      Math.floor(((rand - 0.98) / 0.02) * wicketTypes.length),
    );
    const wicketType = wicketTypes[wicketIndex] ?? 'bowled';

    raw = {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      wicket: true,
      wicketType,
      dismissedPlayer: params.striker,
      striker: params.striker,
      nonStriker: params.nonStriker,
      commentary: `WICKET! ${params.striker} is out (${wicketType}) off ${params.bowler}!`,
    };
  }

  validateDelivery(raw);
  return raw;
}

export function buildLineupForInnings(
  innings: InningsRecord,
  players: readonly PlayerRecord[],
  wicketsAlreadyLost = 0,
  legalBallsAlreadyBowled = 0,
  lastBall?: BallRecord | null,
): LineupState {
  const battingRoster = players
    .filter((p) => p.team === innings.battingTeam)
    .map((p) => p.name);

  // Ensure up to 11 batters exist even when seeded roster has 6 players.
  const batters = [...battingRoster];
  while (batters.length < 11) {
    batters.push(`${innings.battingTeam} Batter ${batters.length + 1} (Demo)`);
  }

  const bowlingRoster = players
    .filter(
      (p) =>
        p.team === innings.bowlingTeam &&
        (p.role === 'bowler' || p.role === 'all_rounder'),
    )
    .map((p) => p.name);
  const allBowlingTeam = players
    .filter((p) => p.team === innings.bowlingTeam)
    .map((p) => p.name);
  const bowlers =
    bowlingRoster.length > 0
      ? bowlingRoster
      : allBowlingTeam.length > 0
        ? allBowlingTeam
        : [`${innings.bowlingTeam} Bowler 1 (Demo)`];

  const strikerIndex = Math.min(wicketsAlreadyLost, batters.length - 1);
  const nonStrikerIndex = Math.min(wicketsAlreadyLost + 1, batters.length - 1);
  const nextBatterIndex = Math.min(wicketsAlreadyLost + 2, batters.length);
  const completedOvers = Math.floor(legalBallsAlreadyBowled / 6);
  const bowlerIndex = completedOvers % bowlers.length;

  const baseState: LineupState = {
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    batters,
    bowlers,
    striker: batters[strikerIndex] ?? `${innings.battingTeam} Batter 1`,
    nonStriker: batters[nonStrikerIndex] ?? `${innings.battingTeam} Batter 2`,
    bowler: bowlers[bowlerIndex] ?? `${innings.bowlingTeam} Bowler 1`,
    nextBatterIndex,
    bowlerIndex,
  };

  // Restore exact striker, non-striker, and bowler from the last persisted ball on restart.
  if (lastBall && lastBall.inningsId === innings.id) {
    const lastBowlerIdx = bowlers.indexOf(lastBall.bowler);
    const prevNextBatterIdx = Math.min(
      Math.max(0, wicketsAlreadyLost - (lastBall.wicket ? 1 : 0)) + 2,
      batters.length,
    );

    return resolveNextLineup(
      {
        ...baseState,
        striker: lastBall.striker,
        nonStriker: lastBall.nonStriker,
        bowler: lastBall.bowler,
        nextBatterIndex: prevNextBatterIdx,
        bowlerIndex: lastBowlerIdx >= 0 ? lastBowlerIdx : baseState.bowlerIndex,
      },
      {
        runsOffBat: lastBall.runsOffBat,
        extras: lastBall.extras,
        extraType: lastBall.extraType,
        isLegalDelivery: lastBall.isLegalDelivery,
        wicket: lastBall.wicket,
        dismissedPlayer: lastBall.dismissedPlayer,
      },
      legalBallsAlreadyBowled,
    );
  }

  return baseState;
}

/**
 * Purely computes the next striker, non-striker, and bowler after a delivery completes:
 * - Replaces dismissed batter on wicket.
 * - Rotates strike on odd runs.
 * - Rotates strike and changes bowler on over completion (every 6th legal ball).
 */
export function resolveNextLineup(
  current: LineupState,
  delivery: {
    runsOffBat: number;
    extras: number;
    extraType: DeliveryInput['extraType'];
    isLegalDelivery: boolean;
    wicket: boolean;
    dismissedPlayer: string | null;
  },
  legalBallsAfter: number,
): LineupState {
  let { striker, nonStriker, bowler, nextBatterIndex, bowlerIndex } = current;

  if (delivery.wicket) {
    const incomingBatter =
      nextBatterIndex < current.batters.length
        ? current.batters[nextBatterIndex]!
        : `${current.battingTeam} Batter ${nextBatterIndex + 1} (Demo)`;
    nextBatterIndex = Math.min(nextBatterIndex + 1, current.batters.length);

    if (delivery.dismissedPlayer === nonStriker) {
      nonStriker = incomingBatter;
    } else {
      striker = incomingBatter;
    }
  }

  // Rotate strike for odd runs completed by running between wickets.
  const runningRuns =
    delivery.extraType === 'wide' || delivery.extraType === 'no_ball'
      ? delivery.runsOffBat + Math.max(0, delivery.extras - 1)
      : delivery.runsOffBat + delivery.extras;

  if (runningRuns % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // End-of-over transition: swap strike and rotate bowler.
  if (delivery.isLegalDelivery && legalBallsAfter > 0 && legalBallsAfter % 6 === 0) {
    [striker, nonStriker] = [nonStriker, striker];
    bowlerIndex = (bowlerIndex + 1) % current.bowlers.length;
    bowler = current.bowlers[bowlerIndex] ?? bowler;
  }

  return {
    ...current,
    striker,
    nonStriker,
    bowler,
    nextBatterIndex,
    bowlerIndex,
  };
}

/**
 * Stateful, single-loop ball-by-ball simulator for a match (default `'demo'`).
 * Delegates scoring validation and PostgreSQL persistence to `persistValidatedDelivery`
 * and uses both an in-process registry and a PostgreSQL session advisory lock to prevent
 * multiple workers from simulating the same match simultaneously.
 */
export class BallSimulator {
  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly maxOvers: number;
  private readonly loopOnComplete: boolean;
  private readonly explicitPool?: Pool;
  private readonly random: () => number;

  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private activeStepPromise: Promise<PersistDeliveryResult | null> | null = null;
  private lockClient: PoolClient | null = null;
  private currentInnings: InningsRecord | null = null;
  private allInnings: InningsRecord[] = [];
  private players: PlayerRecord[] = [];
  private lineup: LineupState | null = null;
  private pendingDelivery: PersistDeliveryInput | null = null;
  private lastSeq = 0;
  private lastError: string | null = null;
  private deliveriesProcessed = 0;
  private onDeliveryListener?: (result: PersistDeliveryResult) => void;

  constructor(options: BallSimulatorOptions = {}) {
    this.matchId = options.matchId ?? 'demo';
    this.intervalMs = options.intervalMs ?? env.SIMULATOR_INTERVAL_MS;
    this.maxOvers = options.maxOvers ?? env.SIMULATOR_MAX_OVERS;
    this.loopOnComplete = options.loopOnComplete ?? this.matchId === 'demo';
    this.explicitPool = options.pool;
    this.random = options.random ?? Math.random;
    this.onDeliveryListener = options.onDelivery;
  }

  public setOnDelivery(
    listener?: (result: PersistDeliveryResult) => void,
  ): void {
    this.onDeliveryListener = listener;
  }

  private getPool(): Pool {
    return this.explicitPool ?? getDbPool();
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getStatus(): BallSimulatorStatus {
    return {
      matchId: this.matchId,
      running: this.running,
      lockHeld:
        this.lockClient !== null || activeInProcessMatches.has(this.matchId),
      currentInningsNumber: this.currentInnings?.inningsNumber ?? null,
      lastSeq: this.lastSeq,
      lastError: this.lastError,
      deliveriesProcessed: this.deliveriesProcessed,
    };
  }

  public getLineup(): LineupState | null {
    return this.lineup;
  }

  private async acquireWorkerLock(): Promise<void> {
    if (activeInProcessMatches.has(this.matchId)) {
      logger.warn(
        { matchId: this.matchId, reason: 'in_process_active' },
        'Simulator lock contention',
      );
      throw new AppError(
        409,
        'SIMULATOR_ALREADY_RUNNING',
        `Ball simulator is already running for match "${this.matchId}"`,
      );
    }

    const pool = this.getPool();
    if (typeof pool.connect === 'function') {
      const client = await pool.connect();
      try {
        const lockRes = await client.query<{ acquired: boolean }>(
          `SELECT pg_try_advisory_lock(hashtext('krikbuzz_simulator:' || $1)) AS acquired`,
          [this.matchId],
        );
        if (!lockRes.rows[0]?.acquired) {
          client.release();
          logger.warn(
            { matchId: this.matchId, reason: 'pg_advisory_lock_held' },
            'Simulator lock contention',
          );
          throw new AppError(
            409,
            'SIMULATOR_ALREADY_RUNNING',
            `Another worker already holds the simulator lock for match "${this.matchId}"`,
          );
        }
        client.on('error', (err) => {
          logger.error(
            { matchId: this.matchId, err: err.message },
            'Simulator failure',
          );
        });
        this.lockClient = client;
        logger.info(
          { matchId: this.matchId, lockType: 'pg_advisory_lock' },
          'Simulator lock acquired',
        );
      } catch (err) {
        if (this.lockClient !== client) {
          try {
            client.release();
          } catch {
            // ignore release error
          }
        }
        throw err;
      }
    }

    activeInProcessMatches.add(this.matchId);
  }

  private async releaseWorkerLock(): Promise<void> {
    activeInProcessMatches.delete(this.matchId);

    if (this.lockClient) {
      const client = this.lockClient;
      this.lockClient = null;
      try {
        await client.query(
          `SELECT pg_advisory_unlock(hashtext('krikbuzz_simulator:' || $1))`,
          [this.matchId],
        );
      } catch {
        // Session advisory lock also releases automatically when connection closes.
      } finally {
        try {
          client.release();
        } catch {
          // ignore release error
        }
      }
    }
  }

  private async initializeStateFromDb(): Promise<void> {
    const pool = this.getPool();
    const match = await findMatchById(this.matchId, pool);
    if (!match) {
      throw new AppError(
        404,
        'MATCH_NOT_FOUND',
        `Cannot start simulator: match "${this.matchId}" not found`,
      );
    }

    if (match.status === 'completed') {
      if (!this.loopOnComplete) {
        throw new AppError(
          409,
          'MATCH_ALREADY_COMPLETED',
          `Match "${this.matchId}" is already completed`,
        );
      }
      await this.resetMatchCycleForLoop(pool);
      match.status = 'live';
      match.currentInnings = 1;
    }

    let inningsList = await findInningsByMatchId(this.matchId, pool);
    if (inningsList.length === 0) {
      throw new AppError(
        404,
        'INNINGS_NOT_FOUND',
        `Cannot start simulator: no innings found for match "${this.matchId}"`,
      );
    }

    let activeInnings =
      inningsList.find((i) => i.inningsNumber === match.currentInnings) ??
      inningsList[0]!;

    // Recover cleanly if a previous process crashed after completing an innings
    // but before advancing matches.current_innings / status.
    while (
      isInningsCompleted(
        {
          wickets: activeInnings.wickets,
          legalBalls: activeInnings.legalBalls,
          inningsCompleted: false,
        },
        this.maxOvers,
      )
    ) {
      const nextInnings = inningsList.find(
        (i) => i.inningsNumber === activeInnings.inningsNumber + 1,
      );
      if (!nextInnings) {
        if (!this.loopOnComplete) {
          await pool.query(
            `UPDATE matches SET status = 'completed' WHERE id = $1`,
            [this.matchId],
          );
          throw new AppError(
            409,
            'MATCH_ALREADY_COMPLETED',
            `Match "${this.matchId}" has already completed all innings`,
          );
        }
        await this.resetMatchCycleForLoop(pool);
        inningsList = await findInningsByMatchId(this.matchId, pool);
        activeInnings =
          inningsList.find((i) => i.inningsNumber === 1) ?? inningsList[0]!;
        break;
      }

      await pool.query(
        `UPDATE matches SET current_innings = $1, status = 'live' WHERE id = $2`,
        [nextInnings.inningsNumber, this.matchId],
      );
      activeInnings = nextInnings;
    }

    const teamNames = Array.from(
      new Set(inningsList.flatMap((i) => [i.battingTeam, i.bowlingTeam])),
    );
    const playersRes =
      teamNames.length > 0
        ? await pool.query<{
            id: string;
            name: string;
            team: string;
            role: PlayerRecord['role'];
            created_at: Date | string;
          }>(
            `SELECT id, name, team, role, created_at
             FROM players
             WHERE team = ANY($1::text[])
             ORDER BY created_at ASC`,
            [teamNames],
          )
        : { rows: [] };

    this.players = playersRes.rows.map((row) => ({
      id: row.id,
      name: row.name,
      team: row.team,
      role: row.role,
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : new Date(row.created_at).toISOString(),
    }));

    this.lastSeq = await getLatestBallSeq(this.matchId, pool);

    const lastBallRes = await pool.query<Parameters<typeof mapBall>[0]>(
      `SELECT id, match_id, innings_id, seq, over_number, ball_number,
              striker, non_striker, bowler, runs_off_bat, extras, extra_type,
              total_runs, is_legal_delivery, wicket, wicket_type,
              dismissed_player, commentary, idempotency_key, created_at
       FROM balls
       WHERE match_id = $1 AND innings_id = $2
       ORDER BY seq DESC
       LIMIT 1`,
      [this.matchId, activeInnings.id],
    );
    const lastBall = lastBallRes.rows[0] ? mapBall(lastBallRes.rows[0]) : null;

    this.allInnings = inningsList;
    this.currentInnings = activeInnings;
    this.lineup = buildLineupForInnings(
      activeInnings,
      this.players,
      activeInnings.wickets,
      activeInnings.legalBalls,
      lastBall,
    );

    if (match.status === 'scheduled' || match.status === 'innings_break') {
      await pool.query(`UPDATE matches SET status = 'live' WHERE id = $1`, [
        this.matchId,
      ]);
    }

    if (this.lastSeq > 0) {
      logger.info(
        {
          matchId: this.matchId,
          inningsNumber: activeInnings.inningsNumber,
          lastSeq: this.lastSeq,
          legalBalls: activeInnings.legalBalls,
          totalRuns: activeInnings.totalRuns,
          wickets: activeInnings.wickets,
        },
        'Simulator recovery',
      );
    }
  }

  /**
   * Starts a fresh simulation cycle atomically by incrementing `matches.current_cycle_id`
   * and inserting new `innings` rows for the new cycle, preserving all historical
   * `innings`, `balls`, and monotonic `seq` numbers.
   */
  private async resetMatchCycleForLoop(pool: Pool): Promise<void> {
    let newCycleId = 0;

    if (typeof pool.connect === 'function') {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const matchRes = await client.query<{ current_cycle_id: number }>(
          `SELECT current_cycle_id
           FROM matches
           WHERE id = $1
           FOR UPDATE`,
          [this.matchId],
        );
        const currentCycleId = matchRes.rows[0]?.current_cycle_id ?? 1;
        newCycleId = currentCycleId + 1;

        const prevInningsRes = await client.query<{
          innings_number: number;
          batting_team: string;
          bowling_team: string;
        }>(
          `SELECT innings_number, batting_team, bowling_team
           FROM innings
           WHERE match_id = $1 AND cycle_id = $2
           ORDER BY innings_number ASC`,
          [this.matchId, currentCycleId],
        );

        await client.query(
          `UPDATE matches
           SET current_cycle_id = $1,
               status = 'live',
               current_innings = 1,
               updated_at = NOW()
           WHERE id = $2`,
          [newCycleId, this.matchId],
        );

        for (const inn of prevInningsRes.rows) {
          await client.query(
            `INSERT INTO innings (
               match_id, cycle_id, innings_number, batting_team, bowling_team,
               total_runs, wickets, legal_balls
             )
             VALUES ($1, $2, $3, $4, $5, 0, 0, 0)`,
            [
              this.matchId,
              newCycleId,
              inn.innings_number,
              inn.batting_team,
              inn.bowling_team,
            ],
          );
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } else {
      const matchRes = await pool.query<{ current_cycle_id: number }>(
        `SELECT current_cycle_id FROM matches WHERE id = $1`,
        [this.matchId],
      );
      const currentCycleId = matchRes.rows[0]?.current_cycle_id ?? 1;
      newCycleId = currentCycleId + 1;

      const prevInningsRes = await pool.query<{
        innings_number: number;
        batting_team: string;
        bowling_team: string;
      }>(
        `SELECT innings_number, batting_team, bowling_team
         FROM innings
         WHERE match_id = $1 AND cycle_id = $2
         ORDER BY innings_number ASC`,
        [this.matchId, currentCycleId],
      );

      await pool.query(
        `UPDATE matches
         SET current_cycle_id = $1,
             status = 'live',
             current_innings = 1,
             updated_at = NOW()
         WHERE id = $2`,
        [newCycleId, this.matchId],
      );

      for (const inn of prevInningsRes.rows) {
        await pool.query(
          `INSERT INTO innings (
             match_id, cycle_id, innings_number, batting_team, bowling_team,
             total_runs, wickets, legal_balls
           )
           VALUES ($1, $2, $3, $4, $5, 0, 0, 0)`,
          [
            this.matchId,
            newCycleId,
            inn.innings_number,
            inn.batting_team,
            inn.bowling_team,
          ],
        );
      }
    }

    logger.info(
      {
        matchId: this.matchId,
        newCycleId,
        lastSeq: this.lastSeq,
      },
      'Simulator recovery',
    );
  }

  public async start(): Promise<void> {
    if (this.running) {
      throw new AppError(
        409,
        'SIMULATOR_ALREADY_RUNNING',
        `Ball simulator is already running for match "${this.matchId}"`,
      );
    }

    await this.acquireWorkerLock();
    try {
      await this.initializeStateFromDb();
    } catch (err) {
      await this.releaseWorkerLock();
      throw err;
    }

    this.running = true;
    this.lastError = null;
    this.scheduleNextTick();

    logger.info(
      {
        matchId: this.matchId,
        intervalMs: this.intervalMs,
        maxOvers: this.maxOvers,
        loopOnComplete: this.loopOnComplete,
        inningsNumber: this.currentInnings?.inningsNumber,
        lastSeq: this.lastSeq,
      },
      'Simulator started',
    );
  }

  public async stop(): Promise<void> {
    const wasRunning = this.running || this.lockClient !== null;
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (this.activeStepPromise) {
      try {
        await this.activeStepPromise;
      } catch {
        // Errors from an in-flight step are already logged and recorded in `lastError`.
      }
    }

    await this.releaseWorkerLock();

    if (wasRunning) {
      logger.info({ matchId: this.matchId, lastSeq: this.lastSeq }, 'Ball simulator stopped');
    }
  }

  private scheduleNextTick(): void {
    if (!this.running) {
      return;
    }

    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.running) {
        return;
      }
      void this.runTick();
    }, this.intervalMs);
    this.timer.unref();
  }

  private async runTick(): Promise<void> {
    try {
      await this.stepOnce();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      logger.error(
        { matchId: this.matchId, lastSeq: this.lastSeq, err: this.lastError },
        'Simulator failure',
      );
    } finally {
      if (this.running) {
        this.scheduleNextTick();
      }
    }
  }

  /**
   * Generates (or retries a previously failed) delivery and persists it atomically.
   * Exposed for deterministic testing as well as internal timer ticks.
   */
  public async stepOnce(): Promise<PersistDeliveryResult | null> {
    if (this.activeStepPromise) {
      return this.activeStepPromise;
    }

    const execute = async (): Promise<PersistDeliveryResult | null> => {
      if (!this.currentInnings || !this.lineup) {
        await this.initializeStateFromDb();
      }
      if (!this.currentInnings || !this.lineup) {
        return null;
      }

      const pool = this.getPool();

      // Reuse pendingDelivery on retry so failed deliveries are never silently skipped
      // and duplicate writes are prevented by the same idempotencyKey.
      if (!this.pendingDelivery) {
        const generated = generateRealisticDelivery({
          striker: this.lineup.striker,
          nonStriker: this.lineup.nonStriker,
          bowler: this.lineup.bowler,
          random: this.random,
        });

        this.pendingDelivery = {
          matchId: this.matchId,
          inningsId: this.currentInnings.id,
          striker: this.lineup.striker,
          nonStriker: this.lineup.nonStriker,
          bowler: this.lineup.bowler,
          runsOffBat: generated.runsOffBat,
          extras: generated.extras,
          extraType: generated.extraType,
          wicket: generated.wicket,
          wicketType: generated.wicketType,
          dismissedPlayer: generated.dismissedPlayer,
          commentary: generated.commentary,
          idempotencyKey: `sim-${this.matchId}-${crypto.randomUUID()}`,
        };

        logger.debug(
          {
            matchId: this.matchId,
            inningsNumber: this.currentInnings.inningsNumber,
            runsOffBat: generated.runsOffBat,
            extras: generated.extras,
            extraType: generated.extraType,
            wicket: generated.wicket,
          },
          'Delivery generated',
        );
      }

      const deliveryToPersist = this.pendingDelivery;
      const result = await persistValidatedDelivery(deliveryToPersist, {
        pool,
        maxOvers: this.maxOvers,
      });

      logger.info(
        {
          matchId: this.matchId,
          seq: result.ball.seq,
          inningsNumber: this.currentInnings.inningsNumber,
          overNumber: result.ball.overNumber,
          ballNumber: result.ball.ballNumber,
          totalRuns: result.innings.totalRuns,
          wickets: result.innings.wickets,
          overs: result.innings.overs,
        },
        'Delivery persisted',
      );

      // Clear pendingDelivery and advance lineup only after confirmed commit.
      this.pendingDelivery = null;
      this.lastSeq = result.ball.seq;
      this.lastError = null;
      this.deliveriesProcessed += 1;

      this.lineup = resolveNextLineup(
        this.lineup,
        {
          runsOffBat: result.ball.runsOffBat,
          extras: result.ball.extras,
          extraType: result.ball.extraType,
          isLegalDelivery: result.ball.isLegalDelivery,
          wicket: result.ball.wicket,
          dismissedPlayer: result.ball.dismissedPlayer,
        },
        result.innings.legalBalls,
      );

      this.onDeliveryListener?.(result);

      const completedInningsNumber = this.currentInnings.inningsNumber;
      const shouldScoreOver =
        (result.ball.isLegalDelivery && result.innings.legalBalls % 6 === 0) ||
        result.innings.inningsCompleted;

      if (result.innings.inningsCompleted) {
        const nextInnings = this.allInnings.find(
          (i) => i.inningsNumber === this.currentInnings!.inningsNumber + 1,
        );

        if (nextInnings) {
          await pool.query(
            `UPDATE matches
             SET current_innings = $1, status = 'live'
             WHERE id = $2`,
            [nextInnings.inningsNumber, this.matchId],
          );
          this.currentInnings = nextInnings;
          this.lineup = buildLineupForInnings(
            nextInnings,
            this.players,
            nextInnings.wickets,
            nextInnings.legalBalls,
          );
        } else if (this.loopOnComplete) {
          await this.resetMatchCycleForLoop(pool);
          const refreshedInnings = await findInningsByMatchId(
            this.matchId,
            pool,
          );
          this.allInnings = refreshedInnings;
          const firstInnings =
            refreshedInnings.find((i) => i.inningsNumber === 1) ??
            refreshedInnings[0];
          if (firstInnings) {
            this.currentInnings = firstInnings;
            this.lineup = buildLineupForInnings(
              firstInnings,
              this.players,
              firstInnings.wickets,
              firstInnings.legalBalls,
            );
          }
        } else {
          await pool.query(
            `UPDATE matches SET status = 'completed' WHERE id = $1`,
            [this.matchId],
          );
          this.running = false;
          if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
          }
          await this.releaseWorkerLock();
        }
      }

      if (shouldScoreOver) {
        try {
          await scoreCompletedOver(
            this.matchId,
            completedInningsNumber,
            result.ball.overNumber,
            pool,
          );
        } catch (scoreErr) {
          logger.warn(
            {
              matchId: this.matchId,
              inningsNumber: completedInningsNumber,
              overNumber: result.ball.overNumber,
              err:
                scoreErr instanceof Error
                  ? scoreErr.message
                  : String(scoreErr),
            },
            'Non-fatal error while scoring completed over predictions',
          );
        }
      }

      return result;
    };

    this.activeStepPromise = execute().finally(() => {
      this.activeStepPromise = null;
    });

    return this.activeStepPromise;
  }
}

export const demoBallSimulator = new BallSimulator({ matchId: 'demo' });
