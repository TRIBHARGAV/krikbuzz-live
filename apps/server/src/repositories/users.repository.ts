import type { PublicUser, UserRole } from '@krikbuzz/shared';
import { getDbPool, type Queryable } from '../db/client';
import { mapPostgresError } from '../db/errors';

interface UserRow {
  id: string;
  email: string;
  password_hash?: string;
  name: string;
  role: UserRole;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface UserWithPasswordHash extends PublicUser {
  passwordHash: string;
}

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  name: string;
  role?: UserRole;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

export async function createUser(
  input: CreateUserInput,
  db: Queryable = getDbPool(),
): Promise<PublicUser> {
  try {
    const result = await db.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, name, role, created_at, updated_at`,
      [
        input.email.trim().toLowerCase(),
        input.passwordHash,
        input.name.trim(),
        input.role ?? 'fan',
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error('Failed to create user record');
    }
    return mapPublicUser(row);
  } catch (err) {
    return mapPostgresError(err);
  }
}

export async function findUserById(
  userId: string,
  db: Queryable = getDbPool(),
): Promise<PublicUser | null> {
  const result = await db.query<UserRow>(
    `SELECT id, email, name, role, created_at, updated_at
     FROM users
     WHERE id = $1`,
    [userId],
  );
  const row = result.rows[0];
  return row ? mapPublicUser(row) : null;
}

export async function findUserByEmail(
  email: string,
  db: Queryable = getDbPool(),
): Promise<PublicUser | null> {
  const result = await db.query<UserRow>(
    `SELECT id, email, name, role, created_at, updated_at
     FROM users
     WHERE email = $1`,
    [email.trim().toLowerCase()],
  );
  const row = result.rows[0];
  return row ? mapPublicUser(row) : null;
}

export async function findUserAuthByEmail(
  email: string,
  db: Queryable = getDbPool(),
): Promise<UserWithPasswordHash | null> {
  const result = await db.query<UserRow & { password_hash: string }>(
    `SELECT id, email, password_hash, name, role, created_at, updated_at
     FROM users
     WHERE email = $1`,
    [email.trim().toLowerCase()],
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    ...mapPublicUser(row),
    passwordHash: row.password_hash,
  };
}
