import type { InningsRecord, PlayerRecord } from '@krikbuzz/shared';
import type { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateDelivery } from '../src/services/cricketScoring';
import * as deliveryPersistence from '../src/services/deliveryPersistence.service';
import {
  BallSimulator,
  buildLineupForInnings,
  generateRealisticDelivery,
  resolveNextLineup,
} from '../src/simulator/ballSimulator';

const SAMPLE_INNINGS_1: InningsRecord = {
  id: 'inn-1',
  matchId: 'demo',
  inningsNumber: 1,
  battingTeam: 'Metro Strikers',
  bowlingTeam: 'Coastal Titans',
  totalRuns: 0,
  wickets: 0,
  legalBalls: 0,
  createdAt: new Date().toISOString(),
};

const SAMPLE_PLAYERS: PlayerRecord[] = [
  {
    id: 'p1',
    name: 'Aarav Mehta (Demo)',
    team: 'Metro Strikers',
    role: 'batter',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'p2',
    name: 'Rohan Kulkarni (Demo)',
    team: 'Metro Strikers',
    role: 'wicket_keeper',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'p3',
    name: 'Kabir Nair (Demo)',
    team: 'Metro Strikers',
    role: 'all_rounder',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'p4',
    name: 'Kunal Chatterjee (Demo)',
    team: 'Coastal Titans',
    role: 'bowler',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'p5',
    name: 'Tarun Shetty (Demo)',
    team: 'Coastal Titans',
    role: 'bowler',
    createdAt: new Date().toISOString(),
  },
];

function createMockSimulatorPool(): Pool {
  const now = new Date().toISOString();
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM matches')) {
        return {
          rows: [
            {
              id: 'demo',
              title: 'Demo Match',
              status: 'scheduled',
              current_innings: 1,
              created_at: now,
              updated_at: now,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM innings')) {
        return {
          rows: [
            {
              id: 'inn-1',
              match_id: 'demo',
              innings_number: 1,
              batting_team: 'Metro Strikers',
              bowling_team: 'Coastal Titans',
              total_runs: 0,
              wickets: 0,
              legal_balls: 0,
              created_at: now,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM players')) {
        return {
          rows: SAMPLE_PLAYERS.map((p) => ({
            id: p.id,
            name: p.name,
            team: p.team,
            role: p.role,
            created_at: p.createdAt,
          })),
          rowCount: SAMPLE_PLAYERS.length,
        };
      }
      if (sql.includes('COALESCE(MAX(seq), 0)')) {
        return { rows: [{ max_seq: 0 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }),
  } as unknown as Pool;
}

describe('Module 04 Stage 4.4 - Ball Simulator Unit Tests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates all realistic delivery outcomes and passes validateDelivery', () => {
    const sampleBuckets = [
      0.1, // dot
      0.4, // single
      0.6, // two
      0.68, // three
      0.75, // four
      0.85, // six
      0.89, // wide
      0.92, // no-ball
      0.95, // bye
      0.97, // leg-bye
      0.99, // wicket
    ];

    const outcomes = sampleBuckets.map((val) =>
      generateRealisticDelivery({
        striker: 'Aarav Mehta (Demo)',
        nonStriker: 'Rohan Kulkarni (Demo)',
        bowler: 'Kunal Chatterjee (Demo)',
        random: () => val,
      }),
    );

    for (const outcome of outcomes) {
      expect(() => validateDelivery(outcome)).not.toThrow();
    }

    expect(outcomes.map((o) => o.runsOffBat)).toContain(0);
    expect(outcomes.map((o) => o.runsOffBat)).toContain(1);
    expect(outcomes.map((o) => o.runsOffBat)).toContain(2);
    expect(outcomes.map((o) => o.runsOffBat)).toContain(3);
    expect(outcomes.map((o) => o.runsOffBat)).toContain(4);
    expect(outcomes.map((o) => o.runsOffBat)).toContain(6);
    expect(outcomes.map((o) => o.extraType)).toContain('wide');
    expect(outcomes.map((o) => o.extraType)).toContain('no_ball');
    expect(outcomes.map((o) => o.extraType)).toContain('bye');
    expect(outcomes.map((o) => o.extraType)).toContain('leg_bye');
    expect(outcomes.some((o) => o.wicket)).toBe(true);
  });

  it('rotates strike on odd runs, replaces dismissed batter on wicket, and changes bowler/strike on over transition', () => {
    const initial = buildLineupForInnings(SAMPLE_INNINGS_1, SAMPLE_PLAYERS);
    expect(initial.striker).toBe('Aarav Mehta (Demo)');
    expect(initial.nonStriker).toBe('Rohan Kulkarni (Demo)');
    expect(initial.bowler).toBe('Kunal Chatterjee (Demo)');

    // 1. Single rotates strike
    const afterSingle = resolveNextLineup(
      initial,
      {
        runsOffBat: 1,
        extras: 0,
        extraType: null,
        isLegalDelivery: true,
        wicket: false,
        dismissedPlayer: null,
      },
      1,
    );
    expect(afterSingle.striker).toBe('Rohan Kulkarni (Demo)');
    expect(afterSingle.nonStriker).toBe('Aarav Mehta (Demo)');

    // 2. Wicket brings in Kabir Nair (Demo)
    const afterWicket = resolveNextLineup(
      afterSingle,
      {
        runsOffBat: 0,
        extras: 0,
        extraType: null,
        isLegalDelivery: true,
        wicket: true,
        dismissedPlayer: 'Rohan Kulkarni (Demo)',
      },
      2,
    );
    expect(afterWicket.striker).toBe('Kabir Nair (Demo)');
    expect(afterWicket.nonStriker).toBe('Aarav Mehta (Demo)');

    // 3. 6th legal ball (dot) swaps strike for new over and rotates bowler
    const afterOver = resolveNextLineup(
      afterWicket,
      {
        runsOffBat: 0,
        extras: 0,
        extraType: null,
        isLegalDelivery: true,
        wicket: false,
        dismissedPlayer: null,
      },
      6,
    );
    expect(afterOver.striker).toBe('Aarav Mehta (Demo)');
    expect(afterOver.nonStriker).toBe('Kabir Nair (Demo)');
    expect(afterOver.bowler).toBe('Tarun Shetty (Demo)');
  });

  it('prevents duplicate simulator starts and stops cleanly', async () => {
    const pool = createMockSimulatorPool();
    const simulator = new BallSimulator({
      matchId: 'demo',
      intervalMs: 5_000,
      pool,
    });

    await simulator.start();
    expect(simulator.isRunning()).toBe(true);

    await expect(simulator.start()).rejects.toMatchObject({
      statusCode: 409,
      code: 'SIMULATOR_ALREADY_RUNNING',
    });

    await simulator.stop();
    expect(simulator.isRunning()).toBe(false);

    // Can restart cleanly after stop
    await simulator.start();
    expect(simulator.isRunning()).toBe(true);
    await simulator.stop();
  });

  it('prevents a second simulator worker instance from starting for the same match', async () => {
    const pool = createMockSimulatorPool();
    const worker1 = new BallSimulator({ matchId: 'demo', intervalMs: 5_000, pool });
    const worker2 = new BallSimulator({ matchId: 'demo', intervalMs: 5_000, pool });

    await worker1.start();
    await expect(worker2.start()).rejects.toMatchObject({
      statusCode: 409,
      code: 'SIMULATOR_ALREADY_RUNNING',
    });

    await worker1.stop();
  });

  it('rejects startup cleanly when match is missing or already completed', async () => {
    const missingPool = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    } as unknown as Pool;

    const missingSim = new BallSimulator({ matchId: 'missing-match', pool: missingPool });
    await expect(missingSim.start()).rejects.toMatchObject({
      statusCode: 404,
      code: 'MATCH_NOT_FOUND',
    });
    expect(missingSim.isRunning()).toBe(false);

    const now = new Date().toISOString();
    const completedPool = {
      query: vi.fn(async () => ({
        rows: [
          {
            id: 'completed-match',
            title: 'Done',
            status: 'completed',
            current_innings: 2,
            created_at: now,
            updated_at: now,
          },
        ],
        rowCount: 1,
      })),
    } as unknown as Pool;

    const completedSim = new BallSimulator({ matchId: 'completed-match', pool: completedPool });
    await expect(completedSim.start()).rejects.toMatchObject({
      statusCode: 409,
      code: 'MATCH_ALREADY_COMPLETED',
    });
    expect(completedSim.isRunning()).toBe(false);
  });

  it('preserves pending delivery + idempotencyKey on persistence failure and retries without skipping or corrupting lineup', async () => {
    const pool = createMockSimulatorPool();
    const simulator = new BallSimulator({
      matchId: 'demo',
      intervalMs: 5_000,
      pool,
      random: () => 0.4, // Single (1 run)
    });

    const spy = vi
      .spyOn(deliveryPersistence, 'persistValidatedDelivery')
      .mockRejectedValueOnce(new Error('Transient DB connection drop'))
      .mockResolvedValueOnce({
        ball: {
          id: 'ball-1',
          matchId: 'demo',
          inningsId: 'inn-1',
          seq: 1,
          overNumber: 1,
          ballNumber: 1,
          striker: 'Aarav Mehta (Demo)',
          nonStriker: 'Rohan Kulkarni (Demo)',
          bowler: 'Kunal Chatterjee (Demo)',
          runsOffBat: 1,
          extras: 0,
          extraType: null,
          totalRuns: 1,
          isLegalDelivery: true,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
          commentary: 'Single',
          createdAt: new Date().toISOString(),
        },
        innings: {
          totalRuns: 1,
          wickets: 0,
          legalBalls: 1,
          extras: 0,
          runsOffBat: 1,
          overs: '0.1',
          currentRunRate: 6,
          inningsCompleted: false,
        },
        deduplicated: false,
      });

    // First attempt fails
    await expect(simulator.stepOnce()).rejects.toThrow(
      'Transient DB connection drop',
    );
    // Lineup did NOT rotate on failure
    expect(simulator.getLineup()?.striker).toBe('Aarav Mehta (Demo)');

    // Second attempt retries with the exact same idempotencyKey
    const retryResult = await simulator.stepOnce();
    expect(retryResult?.ball.seq).toBe(1);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0]?.[0].idempotencyKey).toBe(
      spy.mock.calls[1]?.[0].idempotencyKey,
    );
    // Lineup rotates only after confirmed persistence
    expect(simulator.getLineup()?.striker).toBe('Rohan Kulkarni (Demo)');
  });
});
