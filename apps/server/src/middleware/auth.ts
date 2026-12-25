import type { UserRole } from '@krikbuzz/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../utils/AppError';
import { verifyAccessToken } from '../utils/jwt';

export interface AuthenticatedRequestUser {
  id: string;
  role: UserRole;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedRequestUser;
  }
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2) {
    return null;
  }

  const [scheme, token] = parts;
  if (scheme !== 'Bearer' || !token) {
    return null;
  }

  return token;
}

/**
 * Verifies the `Authorization: Bearer <token>` header and attaches verified
 * `{ id, role }` claims to `req.user`. Rejects missing/invalid/expired tokens with 401.
 */
export function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next(
      new AppError(
        401,
        'UNAUTHORIZED',
        'Missing or malformed Authorization Bearer token',
      ),
    );
    return;
  }

  try {
    const claims = verifyAccessToken(token);
    req.user = {
      id: claims.userId,
      role: claims.role,
    };
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Authorizes requests whose verified `req.user.role` is included in `allowedRoles`.
 * Returns 401 when unauthenticated and 403 when authenticated without permission.
 */
export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication is required'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to access this resource',
        ),
      );
      return;
    }

    next();
  };
}

export const requireAuthenticated: RequestHandler = authenticate;
export const requireFan: RequestHandler = requireRole('fan', 'admin');
export const requireAdmin: RequestHandler = requireRole('admin');
