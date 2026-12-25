import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '../src/config/env';
import { bootstrapAdmin } from '../src/db/createAdmin';
import { DatabaseConflictError } from '../src/db/errors';
import {
  authenticate,
  requireAdmin,
  requireFan,
} from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errorHandler';
import { authRouter } from '../src/routes/auth.routes';
import * as usersRepository from '../src/repositories/users.repository';
import { signAccessToken } from '../src/utils/jwt';
import { hashPassword } from '../src/utils/password';

const TEST_JWT_SECRET = 'test-only-jwt-secret-at-least-32-chars-long';

interface InMemoryUser {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: 'fan' | 'admin';
  createdAt: string;
  updatedAt: string;
}

function createAuthTestApp() {
  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/auth', authRouter);

  testApp.post('/api/test/fan', authenticate, requireFan, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  testApp.post('/api/test/admin', authenticate, requireAdmin, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  testApp.use(errorHandler);
  return testApp;
}

describe('Module 03 - Auth & RBAC Unit Tests', () => {
  const store = new Map<string, InMemoryUser>();
  let nextId = 1;

  beforeEach(() => {
    store.clear();
    nextId = 1;
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);

    vi.spyOn(usersRepository, 'createUser').mockImplementation(async (input) => {
      const normalizedEmail = input.email.trim().toLowerCase();
      if (store.has(normalizedEmail)) {
        throw new DatabaseConflictError(
          'DUPLICATE_EMAIL',
          'An account with this email already exists',
          'users_email_key',
        );
      }
      const now = new Date().toISOString();
      const created: InMemoryUser = {
        id: `user-${nextId++}`,
        email: normalizedEmail,
        passwordHash: input.passwordHash,
        name: input.name.trim(),
        role: input.role ?? 'fan',
        createdAt: now,
        updatedAt: now,
      };
      store.set(normalizedEmail, created);
      return {
        id: created.id,
        email: created.email,
        name: created.name,
        role: created.role,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      };
    });

    vi.spyOn(usersRepository, 'findUserAuthByEmail').mockImplementation(
      async (email) => {
        const record = store.get(email.trim().toLowerCase());
        if (!record) {
          return null;
        }
        return { ...record };
      },
    );

    vi.spyOn(usersRepository, 'findUserByEmail').mockImplementation(
      async (email) => {
        const record = store.get(email.trim().toLowerCase());
        if (!record) {
          return null;
        }
        return {
          id: record.id,
          email: record.email,
          name: record.name,
          role: record.role,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        };
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('requires JWT_SECRET of at least 32 characters in production', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        PORT: '4000',
        CLIENT_URL: 'https://live.krikbuzz.example',
      }),
    ).toThrow(/JWT_SECRET is required in production/i);

    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'short-secret-123456',
      }),
    ).toThrow(/32 characters/i);
  });

  it('1 & 4 & 14: signs up a fan with hashed password and never leaks password hash', async () => {
    const testApp = createAuthTestApp();
    const res = await request(testApp).post('/api/auth/signup').send({
      email: '  Fan@Example.com ',
      password: 'SecurePassword123!',
      name: '  Cricket Fan  ',
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toEqual({
      id: 'user-1',
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan',
    });

    const rawBody = JSON.stringify(res.body);
    expect(rawBody).not.toContain('passwordHash');
    expect(rawBody).not.toContain('password_hash');
    expect(rawBody).not.toContain('SecurePassword123!');

    const saved = store.get('fan@example.com');
    expect(saved).toBeDefined();
    expect(saved?.passwordHash).not.toBe('SecurePassword123!');
    expect(saved?.passwordHash).toMatch(/^\$2[aby]\$/);
  });

  it('2: rejects duplicate email signup with HTTP 409', async () => {
    const testApp = createAuthTestApp();
    await request(testApp).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'SecurePassword123!',
      name: 'First Fan',
    });

    const duplicate = await request(testApp).post('/api/auth/signup').send({
      email: '  FAN@example.com ',
      password: 'AnotherPassword123!',
      name: 'Second Fan',
    });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DUPLICATE_EMAIL');
  });

  it('3: rejects invalid signup input with HTTP 400', async () => {
    const testApp = createAuthTestApp();
    const res = await request(testApp).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: '123',
      name: 'A',
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('13: public signup cannot assign admin role even if role is sent in body', async () => {
    const testApp = createAuthTestApp();
    const res = await request(testApp).post('/api/auth/signup').send({
      email: 'attacker@example.com',
      password: 'SecurePassword123!',
      name: 'Sneaky User',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
    expect(store.get('attacker@example.com')?.role).toBe('fan');
  });

  it('5 & 6: logs in with valid credentials and returns uniform 401 on wrong password or unknown email', async () => {
    const testApp = createAuthTestApp();
    await request(testApp).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'SecurePassword123!',
      name: 'Cricket Fan',
    });

    const okLogin = await request(testApp).post('/api/auth/login').send({
      email: '  FAN@EXAMPLE.COM ',
      password: 'SecurePassword123!',
    });
    expect(okLogin.status).toBe(200);
    expect(okLogin.body.token).toEqual(expect.any(String));
    expect(okLogin.body.user).toEqual({
      id: 'user-1',
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan',
    });
    expect(JSON.stringify(okLogin.body)).not.toContain('passwordHash');

    const wrongPassword = await request(testApp).post('/api/auth/login').send({
      email: 'fan@example.com',
      password: 'WrongPassword123!',
    });
    const unknownEmail = await request(testApp).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'SecurePassword123!',
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it('7, 8 & 9: rejects missing Authorization header, invalid JWT, and expired JWT with HTTP 401', async () => {
    const testApp = createAuthTestApp();

    const missingHeader = await request(testApp).post('/api/test/fan').send({});
    expect(missingHeader.status).toBe(401);

    const invalidToken = await request(testApp)
      .post('/api/test/fan')
      .set('Authorization', 'Bearer not.a.valid.jwt')
      .send({});
    expect(invalidToken.status).toBe(401);

    const expiredToken = signAccessToken(
      { userId: 'user-1', role: 'fan' },
      { secret: TEST_JWT_SECRET, expiresIn: '-10s' },
    );
    const expiredRes = await request(testApp)
      .post('/api/test/fan')
      .set('Authorization', `Bearer ${expiredToken}`)
      .send({});
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('10, 11 & 12: enforces fan vs admin RBAC and ignores body-supplied userId/role', async () => {
    const testApp = createAuthTestApp();
    const fanToken = signAccessToken({ userId: 'fan-1', role: 'fan' });
    const adminToken = signAccessToken({ userId: 'admin-1', role: 'admin' });

    const fanOnFanRoute = await request(testApp)
      .post('/api/test/fan')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ userId: 'spoofed-id', role: 'admin' });

    expect(fanOnFanRoute.status).toBe(200);
    expect(fanOnFanRoute.body.user).toEqual({ id: 'fan-1', role: 'fan' });

    const fanOnAdminRoute = await request(testApp)
      .post('/api/test/admin')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ role: 'admin' });

    expect(fanOnAdminRoute.status).toBe(403);
    expect(fanOnAdminRoute.body.error.code).toBe('FORBIDDEN');

    const adminOnAdminRoute = await request(testApp)
      .post('/api/test/admin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(adminOnAdminRoute.status).toBe(200);
    expect(adminOnAdminRoute.body.user).toEqual({ id: 'admin-1', role: 'admin' });
  });

  it('bootstraps an admin account only with explicit valid credentials', async () => {
    await expect(
      bootstrapAdmin({
        email: 'admin@krikbuzz.example',
        password: 'short',
        name: 'Admin',
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_ADMIN_INPUT' });

    const admin = await bootstrapAdmin({
      email: 'Admin@Krikbuzz.Example',
      password: 'VeryStrongAdminPassword!2026',
      name: 'Match Admin',
    });

    expect(admin.role).toBe('admin');
    expect(admin.email).toBe('admin@krikbuzz.example');

    const saved = store.get('admin@krikbuzz.example');
    expect(saved?.role).toBe('admin');
    expect(saved?.passwordHash).not.toBe('VeryStrongAdminPassword!2026');
    expect(await hashPassword('check')).toMatch(/^\$2[aby]\$/);
  });
});
