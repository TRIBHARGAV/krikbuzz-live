import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { closeDbPool, getDbPool, isDatabaseConfigured } from '../src/db/client';
import { bootstrapAdmin } from '../src/db/createAdmin';
import { runMigrations } from '../src/db/migrate';
import {
  authenticate,
  requireAdmin,
  requireFan,
} from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errorHandler';
import { authRouter } from '../src/routes/auth.routes';
import { signAccessToken } from '../src/utils/jwt';

const hasDatabaseUrl = isDatabaseConfigured();
const INTEGRATION_JWT_SECRET =
  process.env.JWT_SECRET || 'integration-test-jwt-secret-32-characters';

function createProtectedTestApp() {
  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/auth', authRouter);
  testApp.post('/api/protected/fan', authenticate, requireFan, (req, res) => {
    res.status(200).json({ user: req.user });
  });
  testApp.post(
    '/api/protected/admin',
    authenticate,
    requireAdmin,
    (req, res) => {
      res.status(200).json({ user: req.user });
    },
  );
  testApp.use(errorHandler);
  return testApp;
}

describe.skipIf(!hasDatabaseUrl)(
  'Module 03 - Auth & RBAC Supabase Integration Tests',
  () => {
    const createdUserIds: string[] = [];

    beforeAll(async () => {
      if (!process.env.JWT_SECRET) {
        vi.stubEnv('JWT_SECRET', INTEGRATION_JWT_SECRET);
      }
      await runMigrations();
    }, 20_000);

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        const pool = getDbPool();
        await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
          createdUserIds,
        ]);
      }
      vi.unstubAllEnvs();
      await closeDbPool();
    }, 20_000);

    it(
      'persists signup with bcrypt hash, enforces duplicate email 409, and logs in cleanly',
      async () => {
        const email = `auth-fan-${Date.now()}@example.com`;
        const password = 'FanPassword123!';

        const signupRes = await request(app).post('/api/auth/signup').send({
          email: `  ${email.toUpperCase()} `,
          password,
          name: 'Supabase Fan',
          role: 'admin',
        });

        expect(signupRes.status).toBe(201);
        expect(signupRes.body.user.email).toBe(email);
        expect(signupRes.body.user.role).toBe('fan');
        expect(JSON.stringify(signupRes.body)).not.toContain('password');

        const userId = signupRes.body.user.id as string;
        createdUserIds.push(userId);

        const pool = getDbPool();
        const dbRow = await pool.query<{ password_hash: string; role: string }>(
          'SELECT password_hash, role FROM users WHERE id = $1',
          [userId],
        );
        expect(dbRow.rows[0]?.role).toBe('fan');
        expect(dbRow.rows[0]?.password_hash).not.toBe(password);
        expect(dbRow.rows[0]?.password_hash).toMatch(/^\$2[aby]\$/);

        const duplicateRes = await request(app).post('/api/auth/signup').send({
          email,
          password,
          name: 'Duplicate Fan',
        });
        expect(duplicateRes.status).toBe(409);

        const badLoginRes = await request(app).post('/api/auth/login').send({
          email,
          password: 'WrongPassword!',
        });
        expect(badLoginRes.status).toBe(401);

        const goodLoginRes = await request(app).post('/api/auth/login').send({
          email,
          password,
        });
        expect(goodLoginRes.status).toBe(200);
        expect(goodLoginRes.body.token).toEqual(expect.any(String));
        expect(goodLoginRes.body.user.id).toBe(userId);
      },
      20_000,
    );

    it(
      'enforces fan vs admin authorization with real JWTs and bootstrapped admin in Supabase',
      async () => {
        const testApp = createProtectedTestApp();
        const fanEmail = `rbac-fan-${Date.now()}@example.com`;
        const adminEmail = `rbac-admin-${Date.now()}@example.com`;

        const fanSignup = await request(testApp).post('/api/auth/signup').send({
          email: fanEmail,
          password: 'FanPassword123!',
          name: 'RBAC Fan',
        });
        expect(fanSignup.status).toBe(201);
        createdUserIds.push(fanSignup.body.user.id as string);
        const fanToken = fanSignup.body.token as string;

        const adminUser = await bootstrapAdmin({
          email: adminEmail,
          password: 'AdminPassword!2026',
          name: 'RBAC Admin',
        });
        createdUserIds.push(adminUser.id);

        const adminLogin = await request(testApp).post('/api/auth/login').send({
          email: adminEmail,
          password: 'AdminPassword!2026',
        });
        expect(adminLogin.status).toBe(200);
        const adminToken = adminLogin.body.token as string;

        // Fan passes fan route, fails admin route
        const fanPass = await request(testApp)
          .post('/api/protected/fan')
          .set('Authorization', `Bearer ${fanToken}`)
          .send({});
        expect(fanPass.status).toBe(200);

        const fanDenied = await request(testApp)
          .post('/api/protected/admin')
          .set('Authorization', `Bearer ${fanToken}`)
          .send({});
        expect(fanDenied.status).toBe(403);

        // Admin passes admin route
        const adminPass = await request(testApp)
          .post('/api/protected/admin')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(adminPass.status).toBe(200);
        expect(adminPass.body.user.role).toBe('admin');

        // Expired token rejected with 401
        const expired = signAccessToken(
          { userId: adminUser.id, role: 'admin' },
          { expiresIn: '-5s' },
        );
        const expiredRes = await request(testApp)
          .post('/api/protected/admin')
          .set('Authorization', `Bearer ${expired}`)
          .send({});
        expect(expiredRes.status).toBe(401);
      },
      20_000,
    );
  },
);
