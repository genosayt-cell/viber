import type { NextFunction, Request, Response } from 'express';
import {
  parseCookies,
  SESSION_COOKIE_NAME,
  verifySessionToken,
  type DbUser,
} from '../lib/local-auth.ts';

export type { DbUser };

export interface AuthRequest extends Request {
  dbUser?: DbUser;
  authSource?: 'bearer' | 'cookie';
  sessionToken?: string;
}

function extractAuthToken(req: Request): {
  token: string;
  source: 'bearer' | 'cookie';
} | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return { token, source: 'bearer' };
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.trim()) {
    return { token: cookieToken.trim(), source: 'cookie' };
  }

  return null;
}

function isMutatingMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'POST' || upper === 'PUT' || upper === 'PATCH' || upper === 'DELETE';
}

export function passesCsrfCheck(req: Request): boolean {
  if (!isMutatingMethod(req.method)) return true;
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const appUrl = process.env['APP_URL']?.replace(/\/+$/, '');
  const host = req.headers.host;
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    ?.trim();
  if (origin) {
    if (appUrl) {
      try {
        if (origin === new URL(appUrl).origin) return true;
      } catch {
        if (origin === appUrl) return true;
      }
    }
    if (host && (origin === `https://${host}` || origin === `http://${host}`)) return true;
    if (
      forwardedHost &&
      (origin === `https://${forwardedHost}` || origin === `http://${forwardedHost}`)
    ) {
      return true;
    }
    if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) return true;
  }
  return false;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const extracted = extractAuthToken(req);
  if (!extracted) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  if (extracted.source === 'cookie' && !passesCsrfCheck(req)) {
    res.status(403).json({ error: 'Cross-site request validation failed.' });
    return;
  }

  try {
    const dbUser = await verifySessionToken(extracted.token);
    if (!dbUser) {
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }
    if (dbUser.isSuspended) {
      res.status(403).json({ error: 'This account has been suspended by an administrator.' });
      return;
    }
    req.dbUser = dbUser;
    req.authSource = extracted.source;
    req.sessionToken = extracted.token;
    next();
  } catch (error) {
    console.error('Local session verification failed:', error);
    res.status(401).json({ error: 'Authentication verification failed.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const extracted = extractAuthToken(req);
  if (!extracted) {
    next();
    return;
  }

  if (extracted.source === 'cookie' && !passesCsrfCheck(req)) {
    next();
    return;
  }

  try {
    const dbUser = await verifySessionToken(extracted.token);
    if (dbUser && !dbUser.isSuspended) {
      req.dbUser = dbUser;
      req.authSource = extracted.source;
      req.sessionToken = extracted.token;
    }
  } catch {
    // Optional auth treats invalid tokens as guest
  }
  next();
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
};
