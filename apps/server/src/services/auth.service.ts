import type { AuthResponse, AuthUser, PublicUser } from '@krikbuzz/shared';
import type { Queryable } from '../db/client';
import {
  createUser,
  findUserAuthByEmail,
} from '../repositories/users.repository';
import { AppError } from '../utils/AppError';
import { signAccessToken } from '../utils/jwt';
import { hashPassword, verifyPassword } from '../utils/password';
import { loginSchema, signupSchema } from '../validators/auth.validator';

// Used solely to keep login response timing uniform when an email is not registered.
const DUMMY_BCRYPT_HASH =
  '$2b$10$CwTycUXWue0Thq9StjUM0uJ8l1R5fE1eQv1Jqv6H7V8YQn9b5dF5e';

function toAuthUser(user: PublicUser): AuthUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

function formatZodErrorMessage(issues: Array<{ path: PropertyKey[]; message: string }>): string {
  return issues
    .map((issue) => {
      const field = issue.path.map(String).join('.');
      return field ? `${field}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

export async function signup(
  rawInput: unknown,
  db?: Queryable,
): Promise<AuthResponse> {
  const parsed = signupSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      formatZodErrorMessage(parsed.error.issues),
    );
  }

  const { email, password, name } = parsed.data;
  const passwordHash = await hashPassword(password);

  // Public registration always assigns the lowest-privilege 'fan' role regardless of payload.
  const user = await createUser(
    {
      email,
      passwordHash,
      name,
      role: 'fan',
    },
    db,
  );

  const token = signAccessToken({
    userId: user.id,
    role: user.role,
  });

  return {
    token,
    user: toAuthUser(user),
  };
}

export async function login(
  rawInput: unknown,
  db?: Queryable,
): Promise<AuthResponse> {
  const parsed = loginSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      formatZodErrorMessage(parsed.error.issues),
    );
  }

  const { email, password } = parsed.data;
  const user = await findUserAuthByEmail(email, db);

  if (!user) {
    await verifyPassword(password, DUMMY_BCRYPT_HASH);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const isPasswordValid = await verifyPassword(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const token = signAccessToken({
    userId: user.id,
    role: user.role,
  });

  return {
    token,
    user: toAuthUser(user),
  };
}
