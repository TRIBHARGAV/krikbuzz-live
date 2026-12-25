import { z } from 'zod';
import { logger } from '../config/logger';
import { closeDbPool, getDbPool, type Queryable } from './client';
import { createUser, findUserByEmail } from '../repositories/users.repository';
import { AppError } from '../utils/AppError';
import { hashPassword } from '../utils/password';

const createAdminSchema = z.object({
  email: z.string().trim().toLowerCase().email('ADMIN_EMAIL must be a valid email'),
  password: z
    .string()
    .min(12, 'ADMIN_PASSWORD must be at least 12 characters long')
    .max(128, 'ADMIN_PASSWORD must not exceed 128 characters'),
  name: z
    .string()
    .trim()
    .min(2, 'ADMIN_NAME must be at least 2 characters long')
    .max(80, 'ADMIN_NAME must not exceed 80 characters'),
});

export interface BootstrapAdminInput {
  email: string | undefined;
  password: string | undefined;
  name: string | undefined;
  allowPromote?: boolean;
}

/**
 * Controlled operator-only admin creation utility.
 * Never exposed over HTTP and never uses a default password.
 */
export async function bootstrapAdmin(
  input: BootstrapAdminInput,
  db: Queryable = getDbPool(),
): Promise<{ id: string; email: string; name: string; role: 'admin' }> {
  const parsed = createAdminSchema.safeParse({
    email: input.email,
    password: input.password,
    name: input.name,
  });

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new AppError(400, 'INVALID_ADMIN_INPUT', details);
  }

  const { email, password, name } = parsed.data;
  const passwordHash = await hashPassword(password);
  const existing = await findUserByEmail(email, db);

  if (existing) {
    if (!input.allowPromote) {
      throw new AppError(
        409,
        'ADMIN_USER_EXISTS',
        'A user with this email already exists. Set ADMIN_ALLOW_PROMOTE=true to promote and rotate password.',
      );
    }

    const updated = await db.query<{
      id: string;
      email: string;
      name: string;
      role: 'admin';
    }>(
      `UPDATE users
       SET password_hash = $1, name = $2, role = 'admin'
       WHERE id = $3
       RETURNING id, email, name, role`,
      [passwordHash, name, existing.id],
    );

    const row = updated.rows[0];
    if (!row) {
      throw new Error('Failed to promote existing user to admin');
    }
    return row;
  }

  const created = await createUser(
    {
      email,
      passwordHash,
      name,
      role: 'admin',
    },
    db,
  );

  return {
    id: created.id,
    email: created.email,
    name: created.name,
    role: 'admin',
  };
}

async function main(): Promise<void> {
  try {
    const admin = await bootstrapAdmin({
      email: process.env.ADMIN_EMAIL,
      password: process.env.ADMIN_PASSWORD,
      name: process.env.ADMIN_NAME,
      allowPromote: process.env.ADMIN_ALLOW_PROMOTE === 'true',
    });
    logger.info(
      { id: admin.id, email: admin.email, role: admin.role },
      'Admin account bootstrapped successfully',
    );
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : err },
      'Admin bootstrap failed',
    );
    process.exitCode = 1;
  } finally {
    await closeDbPool();
  }
}

if (require.main === module) {
  void main();
}
