import fs from 'node:fs/promises';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env';
import {
  checkDatabaseConnection,
  getDbPool,
  isDatabaseConfigured,
  resolveDatabaseSslConfig,
  type Queryable,
} from '../src/db/client';
import {
  DatabaseConflictError,
  DatabaseNotConfiguredError,
  DatabaseValidationError,
} from '../src/db/errors';
import { resolveMigrationsDir } from '../src/db/migrate';
import { resolveSeedFilePath, seedDemoData } from '../src/db/seed';
import {
  findAiCommentaryByBall,
  saveAiCommentary,
} from '../src/repositories/aiCommentary.repository';
import {
  findBallsAfterSeq,
  resolveIsLegalDelivery,
  saveBall,
} from '../src/repositories/balls.repository';
import {
  findChatMessagesByMatch,
  saveChatMessage,
} from '../src/repositories/chat.repository';
import { getMatchScorecard } from '../src/repositories/innings.repository';
import { findDemoMatch } from '../src/repositories/matches.repository';
import {
  createPrediction,
  getLeaderboard,
} from '../src/repositories/predictions.repository';
import { createUser, findUserByEmail } from '../src/repositories/users.repository';

function createMockQueryable(
  handler: (sql: string, params?: unknown[]) => unknown[] | Promise<unknown[]>,
): Queryable & { calls: Array<{ sql: string; params?: unknown[] }> } {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  return {
    calls,
    async query<T extends QueryResultRow = QueryResultRow>(
      text: string,
      values?: unknown[],
    ): Promise<QueryResult<T>> {
      calls.push({ sql: text, params: values });
      const rows = (await handler(text, values)) as T[];
      return {
        rows,
        command: 'SELECT',
        rowCount: rows.length,
        oid: 0,
        fields: [],
      };
    },
  };
}

describe('Module 02 - Database Configuration & Validation', () => {
  it('allows optional DATABASE_URL at startup and applies safe defaults', () => {
    const parsed = parseEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      CLIENT_URL: 'http://localhost:3000',
      DATABASE_URL: '',
    });

    expect(parsed.DATABASE_URL).toBeUndefined();
    expect(parsed.DATABASE_SSL).toBe('auto');
    expect(parsed.DB_POOL_MAX).toBe(10);
  });

  it('validates DATABASE_URL format when provided and rejects invalid URLs', () => {
    const valid = parseEnv({
      DATABASE_URL: 'postgresql://postgres:secret@db.example.supabase.co:5432/postgres',
      DATABASE_SSL: 'true',
      DB_POOL_MAX: '20',
    });

    expect(valid.DATABASE_URL).toContain('postgresql://');
    expect(valid.DATABASE_SSL).toBe('true');
    expect(valid.DB_POOL_MAX).toBe(20);

    expect(() =>
      parseEnv({
        DATABASE_URL: 'http://not-a-postgres-url.example.com',
      }),
    ).toThrow(/DATABASE_URL/i);
  });

  it('resolves SSL automatically for remote Supabase hosts vs localhost', () => {
    expect(
      resolveDatabaseSslConfig(
        'postgresql://postgres:pw@localhost:5432/krikbuzz',
        'auto',
      ),
    ).toBe(false);

    expect(
      resolveDatabaseSslConfig(
        'postgresql://postgres:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres',
        'auto',
      ),
    ).toEqual({ rejectUnauthorized: false });

    expect(
      resolveDatabaseSslConfig('postgresql://postgres:pw@localhost:5432/db', 'true'),
    ).toEqual({ rejectUnauthorized: false });
  });

  it('handles missing DATABASE_URL explicitly without fake fallback', async () => {
    if (!isDatabaseConfigured()) {
      expect(() => getDbPool()).toThrow(DatabaseNotConfiguredError);
      const status = await checkDatabaseConnection();
      expect(status).toEqual({
        configured: false,
        connected: false,
        error: 'DATABASE_URL is not configured',
      });
    }
  });
});

describe('Module 02 - SQL Schema & Seed Contracts', () => {
  it('defines all 8 required tables, unique constraints, and indexes in migration SQL', async () => {
    const migrationsDir = resolveMigrationsDir();
    const sql = await fs.readFile(`${migrationsDir}/001_initial_schema.sql`, 'utf8');

    for (const tableName of [
      'users',
      'matches',
      'players',
      'innings',
      'balls',
      'predictions',
      'chat_messages',
      'ai_commentary',
    ]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${tableName}`);
    }

    expect(sql).toContain('CONSTRAINT uq_balls_match_seq UNIQUE (match_id, seq)');
    expect(sql).toContain('CONSTRAINT uq_predictions_user_over UNIQUE');
    expect(sql).toContain(
      'CONSTRAINT uq_ai_commentary_match_seq UNIQUE (match_id, ball_seq)',
    );
    expect(sql).toContain('idx_balls_match_id');
    expect(sql).toContain('idx_balls_innings_id');
    expect(sql).toContain('idx_balls_seq');
  });

  it('seed.sql creates demo match idempotently with ON CONFLICT DO NOTHING', async () => {
    const seedSql = await fs.readFile(resolveSeedFilePath(), 'utf8');

    expect(seedSql).toContain("'demo'");
    expect(seedSql).toContain('ON CONFLICT (id) DO NOTHING');
    expect(seedSql).toContain(
      'ON CONFLICT (match_id, cycle_id, innings_number) DO NOTHING',
    );
    expect(seedSql).toContain('ON CONFLICT (name, team) DO NOTHING');
  });

  it('seedDemoData runs inside a transaction and stays idempotent across repeated runs', async () => {
    const executedQueries: string[] = [];
    const mockClient = {
      query: vi.fn(async (sql: string) => {
        executedQueries.push(sql);
        if (sql.includes('FROM innings')) {
          return { rows: [{ count: '2' }], rowCount: 1 };
        }
        if (sql.includes('FROM players')) {
          return { rows: [{ count: '12' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    } as unknown as PoolClient;

    const mockPool = {
      connect: vi.fn(async () => mockClient),
    } as unknown as Pool;

    const first = await seedDemoData(mockPool);
    const second = await seedDemoData(mockPool);

    expect(first).toEqual({ matchId: 'demo', inningsCount: 2, playersCount: 12 });
    expect(second).toEqual({ matchId: 'demo', inningsCount: 2, playersCount: 12 });
    expect(executedQueries.filter((q) => q === 'BEGIN')).toHaveLength(2);
    expect(executedQueries.filter((q) => q === 'COMMIT')).toHaveLength(2);
  });
});

describe('Module 02 - Repository Behaviour & Constraint Handling', () => {
  it('creates and finds users with parameterized queries and never selects password_hash in public lookups', async () => {
    const now = new Date('2026-12-25T02:00:00.000Z');
    const db = createMockQueryable(async () => [
      {
        id: 'user-1',
        email: 'fan@example.com',
        name: 'Aarav',
        role: 'fan',
        created_at: now,
        updated_at: now,
      },
    ]);

    const created = await createUser(
      {
        email: 'FAN@example.com ',
        passwordHash: 'hashed-pw',
        name: ' Aarav ',
      },
      db,
    );

    expect(created.email).toBe('fan@example.com');
    expect(created.name).toBe('Aarav');
    expect(db.calls[0]?.params?.[0]).toBe('fan@example.com');

    const found = await findUserByEmail('FAN@example.com', db);
    expect(found?.id).toBe('user-1');
    expect(db.calls[1]?.sql).not.toContain('password_hash');
  });

  it('fetches demo match, balls after seq, scorecard, chat, and leaderboard cleanly', async () => {
    const now = new Date('2026-12-25T02:00:00.000Z');
    const db = createMockQueryable(async (sql) => {
      if (sql.includes('FROM matches')) {
        return [
          {
            id: 'demo',
            title: 'Demo Match',
            status: 'scheduled',
            current_innings: 1,
            created_at: now,
            updated_at: now,
          },
        ];
      }
      if (sql.includes('FROM innings')) {
        return [
          {
            id: 'inn-1',
            match_id: 'demo',
            innings_number: 1,
            batting_team: 'Metro Strikers',
            bowling_team: 'Coastal Titans',
            total_runs: 12,
            wickets: 0,
            legal_balls: 6,
            created_at: now,
          },
        ];
      }
      if (sql.includes('FROM players')) {
        return [];
      }
      if (sql.includes('FROM balls')) {
        return [
          {
            id: 'ball-2',
            match_id: 'demo',
            innings_id: 'inn-1',
            seq: 2,
            over_number: 1,
            ball_number: 2,
            striker: 'Aarav',
            non_striker: 'Rohan',
            bowler: 'Kunal',
            runs_off_bat: 4,
            extras: 0,
            extra_type: null,
            total_runs: 4,
            is_legal_delivery: true,
            wicket: false,
            wicket_type: null,
            dismissed_player: null,
            commentary: 'Crisp cover drive.',
            created_at: now,
          },
        ];
      }
      if (sql.includes('FROM predictions')) {
        return [
          {
            user_id: 'user-1',
            name: 'Aarav',
            total_points: 25,
            predictions_count: 3,
          },
        ];
      }
      if (sql.includes('chat_messages')) {
        return [
          {
            id: 'msg-1',
            match_id: 'demo',
            user_id: 'user-1',
            user_name: 'Aarav',
            user_role: 'fan',
            text: 'Great start!',
            moderation_status: 'approved',
            created_at: now,
          },
        ];
      }
      if (sql.includes('FROM ai_commentary')) {
        return [
          {
            id: 'ai-1',
            match_id: 'demo',
            ball_seq: 2,
            commentary: 'Four through extra cover.',
            created_at: now,
          },
        ];
      }
      return [];
    });

    const match = await findDemoMatch(db);
    expect(match?.id).toBe('demo');

    const balls = await findBallsAfterSeq('demo', 1, 50, db);
    expect(balls).toHaveLength(1);
    expect(balls[0]?.seq).toBe(2);

    const scorecard = await getMatchScorecard('demo', 12, db);
    expect(scorecard?.innings[0]?.totalRuns).toBe(12);

    const leaderboard = await getLeaderboard('demo', 10, db);
    expect(leaderboard[0]).toEqual({
      userId: 'user-1',
      name: 'Aarav',
      totalPoints: 25,
      predictionsCount: 3,
    });

    const chat = await findChatMessagesByMatch('demo', 20, db);
    expect(chat[0]?.text).toBe('Great start!');

    const savedChat = await saveChatMessage(
      { matchId: 'demo', userId: 'user-1', text: '  Nice shot!  ' },
      db,
    );
    expect(savedChat.id).toBe('msg-1');

    const ai = await findAiCommentaryByBall('demo', 2, db);
    expect(ai?.ballSeq).toBe(2);
  });

  it('prevents wides and no-balls from incrementing legal_balls', async () => {
    expect(resolveIsLegalDelivery('wide')).toBe(false);
    expect(resolveIsLegalDelivery('no_ball')).toBe(false);
    expect(resolveIsLegalDelivery('bye')).toBe(true);
    expect(resolveIsLegalDelivery(null)).toBe(true);
    expect(() => resolveIsLegalDelivery('wide', true)).toThrow(
      DatabaseValidationError,
    );

    const now = new Date('2026-12-25T02:00:00.000Z');
    const inningsUpdates: Array<unknown[] | undefined> = [];

    const db = createMockQueryable(async (sql, params) => {
      if (sql.startsWith('INSERT INTO balls')) {
        return [
          {
            id: 'ball-wide',
            match_id: 'demo',
            innings_id: 'inn-1',
            seq: 10,
            over_number: 2,
            ball_number: 1,
            striker: 'Aarav',
            non_striker: 'Rohan',
            bowler: 'Kunal',
            runs_off_bat: 0,
            extras: 1,
            extra_type: 'wide',
            total_runs: 1,
            is_legal_delivery: false,
            wicket: false,
            wicket_type: null,
            dismissed_player: null,
            commentary: 'Wide down leg.',
            created_at: now,
          },
        ];
      }
      if (sql.startsWith('UPDATE innings')) {
        inningsUpdates.push(params);
        return [];
      }
      return [];
    });

    // Inject rowCount=1 for UPDATE innings
    const dbWithRowCount: Queryable = {
      async query<T extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: unknown[],
      ): Promise<QueryResult<T>> {
        const res = await db.query<T>(text, values);
        if (text.startsWith('UPDATE innings')) {
          return { ...res, rowCount: 1 };
        }
        return res;
      },
    };

    const saved = await saveBall(
      {
        matchId: 'demo',
        inningsId: 'inn-1',
        seq: 10,
        overNumber: 2,
        ballNumber: 1,
        striker: 'Aarav',
        nonStriker: 'Rohan',
        bowler: 'Kunal',
        runsOffBat: 0,
        extras: 1,
        extraType: 'wide',
        wicket: false,
        wicketType: null,
        dismissedPlayer: null,
      },
      dbWithRowCount,
    );

    expect(saved.isLegalDelivery).toBe(false);
    // [totalRuns, wicketDelta, legalBallDelta, inningsId, matchId]
    expect(inningsUpdates[0]).toEqual([1, 0, 0, 'inn-1', 'demo']);
  });

  it('maps PostgreSQL unique violations for duplicate seq, prediction, and AI commentary', async () => {
    const duplicateSeqDb: Queryable = {
      async query() {
        throw { code: '23505', constraint: 'uq_balls_match_seq' };
      },
    };

    await expect(
      saveBall(
        {
          matchId: 'demo',
          inningsId: 'inn-1',
          seq: 1,
          overNumber: 1,
          ballNumber: 1,
          striker: 'Aarav',
          nonStriker: 'Rohan',
          bowler: 'Kunal',
          runsOffBat: 1,
          extras: 0,
          extraType: null,
          wicket: false,
          wicketType: null,
          dismissedPlayer: null,
        },
        duplicateSeqDb,
      ),
    ).rejects.toMatchObject({
      name: 'DatabaseConflictError',
      code: 'DUPLICATE_BALL_SEQUENCE',
      statusCode: 409,
    });

    const duplicatePredictionDb: Queryable = {
      async query() {
        throw { code: '23505', constraint: 'uq_predictions_user_over' };
      },
    };

    await expect(
      createPrediction(
        {
          matchId: 'demo',
          userId: 'user-1',
          inningsNumber: 1,
          overNumber: 1,
          bucket: '6-10',
        },
        duplicatePredictionDb,
      ),
    ).rejects.toBeInstanceOf(DatabaseConflictError);

    const duplicateAiDb: Queryable = {
      async query() {
        throw { code: '23505', constraint: 'uq_ai_commentary_match_seq' };
      },
    };

    await expect(
      saveAiCommentary(
        {
          matchId: 'demo',
          ballSeq: 1,
          commentary: 'Great delivery.',
        },
        duplicateAiDb,
      ),
    ).rejects.toMatchObject({
      code: 'DUPLICATE_AI_COMMENTARY',
      statusCode: 409,
    });
  });
});
