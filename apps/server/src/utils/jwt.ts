import type { UserRole } from '@krikbuzz/shared';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from './AppError';

export interface AuthenticatedTokenClaims {
  userId: string;
  role: UserRole;
}

interface RawJwtPayload extends jwt.JwtPayload {
  role?: unknown;
}

function getRequiredJwtSecret(secretOverride?: string): string {
  const envSecret =
    process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length > 0
      ? process.env.JWT_SECRET
      : env.JWT_SECRET;
  const secret = secretOverride ?? envSecret;
  if (!secret || secret.trim().length === 0) {
    throw new AppError(
      503,
      'AUTH_NOT_CONFIGURED',
      'JWT authentication is not configured. Set JWT_SECRET in your environment.',
    );
  }
  return secret;
}

function resolveExpiresIn(expiresInOverride?: string): SignOptions['expiresIn'] {
  const raw = expiresInOverride ?? env.JWT_EXPIRES_IN ?? '7d';
  if (/^\d+$/.test(raw)) {
    return Number(raw);
  }
  return raw as SignOptions['expiresIn'];
}

export function signAccessToken(
  claims: AuthenticatedTokenClaims,
  options?: { secret?: string; expiresIn?: string },
): string {
  const secret = getRequiredJwtSecret(options?.secret);
  const expiresIn = resolveExpiresIn(options?.expiresIn);

  return jwt.sign({ role: claims.role }, secret, {
    algorithm: 'HS256',
    subject: claims.userId,
    expiresIn,
  });
}

function isValidRole(value: unknown): value is UserRole {
  return value === 'fan' || value === 'admin';
}

export function verifyAccessToken(
  token: string,
  secretOverride?: string,
): AuthenticatedTokenClaims {
  const secret = getRequiredJwtSecret(secretOverride);

  try {
    const decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
    }) as RawJwtPayload;

    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      decoded.sub.trim().length === 0 ||
      !isValidRole(decoded.role)
    ) {
      throw new AppError(401, 'INVALID_TOKEN', 'Authentication token claims are invalid');
    }

    return {
      userId: decoded.sub,
      role: decoded.role,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Authentication token has expired');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid');
  }
}
