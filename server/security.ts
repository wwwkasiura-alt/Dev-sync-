import crypto from 'crypto';
import { eq, lt } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { getDb } from './db/client.js';
import { session as sessionTable } from './db/schema.js';

export const SESSION_COOKIE = 'devsync_session';
const SESSION_HEADER = 'x-devsync-session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
// Sliding-TTL writes are throttled: an active session's expiry is extended at
// most once per hour, so a busy session costs ~1 UPDATE/hour instead of one
// per request. Idle sessions still expire exactly SESSION_TTL_MS after their
// last extension, matching the old in-memory semantics.
const SESSION_TOUCH_INTERVAL_MS = 60 * 60 * 1000;

// Error whose message is developer-authored and safe to expose to clients
// (e.g. "Sandbox not configured"). Anything else is genericized by the
// central error middleware.
export class PublicError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'PublicError';
    this.statusCode = statusCode;
  }
}

type RateBucket = {
  count: number;
  resetAt: number;
};

const rateBuckets = new Map<string, RateBucket>();

function parseCookies(header?: string): Record<string, string> {
  if (!header) return {};
  const cookies: Record<string, string> = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

export function getSessionToken(req: Request): string {
  const headerToken = String(req.header(SESSION_HEADER) || '').trim();
  if (headerToken) return headerToken;
  const cookies = parseCookies(req.header('cookie'));
  return String(cookies[SESSION_COOKIE] || '').trim();
}

async function touchSession(token: string, now: number, lastTouchedMs: number): Promise<void> {
  if (now - lastTouchedMs <= SESSION_TOUCH_INTERVAL_MS) return;
  await getDb()
    .update(sessionTable)
    .set({ expiresAt: new Date(now + SESSION_TTL_MS), updatedAt: new Date(now) })
    .where(eq(sessionTable.token, token));
}

export async function ensureSessionAsync(req: Request, res: Response): Promise<void> {
  const now = Date.now();
  const db = getDb();
  const existingToken = getSessionToken(req);
  const existing = existingToken
    ? (await db.select().from(sessionTable).where(eq(sessionTable.token, existingToken)).limit(1))[0]
    : undefined;

  const setSessionCookie = (token: string): void => {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
  };

  if (existing && existing.expiresAt.getTime() > now) {
    await touchSession(existingToken, now, existing.updatedAt.getTime());
    setSessionCookie(existingToken);
    res.json({ token: existingToken, expiresInMs: SESSION_TTL_MS, reused: true });
    return;
  }

  const token = crypto.randomBytes(32).toString('hex');
  await db.insert(sessionTable).values({
    id: crypto.randomUUID(),
    token,
    expiresAt: new Date(now + SESSION_TTL_MS),
    createdAt: new Date(now),
    updatedAt: new Date(now),
    // Anonymous device session: no user until P1b's Better Auth login links one.
    userId: null,
    ipAddress: req.ip ?? null,
    userAgent: req.header('user-agent') ?? null,
  });

  setSessionCookie(token);
  res.json({ token, expiresInMs: SESSION_TTL_MS, reused: false });
}

// Express 4 does not catch async rejections, so the exported middleware keeps
// its synchronous signature and routes failures to the central error handler.
export function ensureSession(req: Request, res: Response, next: NextFunction): void {
  ensureSessionAsync(req, res).catch(next);
}

async function requireSessionAsync(req: Request, res: Response, next: NextFunction): Promise<void> {
  const now = Date.now();
  const token = getSessionToken(req);
  const row = token
    ? (await getDb().select().from(sessionTable).where(eq(sessionTable.token, token)).limit(1))[0]
    : undefined;

  if (!row || row.expiresAt.getTime() <= now) {
    if (row) {
      await getDb().delete(sessionTable).where(eq(sessionTable.token, token));
    }
    res.status(401).json({
      error: 'Session expired or missing. Reload the app and try again.',
      code: 'SESSION_REQUIRED',
    });
    return;
  }

  await touchSession(token, now, row.updatedAt.getTime());
  (req as Request & { devsyncSession?: string }).devsyncSession = token;
  next();
}

export function requireSession(req: Request, res: Response, next: NextFunction): void {
  requireSessionAsync(req, res, next).catch(next);
}

// Revoke a session token (logout). Removes the row so it can no longer be used,
// even if the cookie/header still carries it.
export async function destroySession(token: string): Promise<void> {
  if (!token) return;
  await getDb().delete(sessionTable).where(eq(sessionTable.token, token));
}

export async function pruneExpiredSessions(): Promise<number> {
  const deleted = await getDb()
    .delete(sessionTable)
    .where(lt(sessionTable.expiresAt, new Date()))
    .returning({ id: sessionTable.id });
  return deleted.length;
}

let pruneTimer: ReturnType<typeof setInterval> | null = null;

export function startSessionPruning(intervalMs: number = 15 * 60 * 1000): void {
  if (pruneTimer) return;
  pruneTimer = setInterval(() => {
    pruneExpiredSessions().catch((err: unknown) => {
      console.warn('[devsync] session pruning failed:', err);
    });
  }, intervalMs);
  pruneTimer.unref();
}

export function rateLimit(name: string, max: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const identity = getSessionToken(req) || req.ip || 'unknown';
    const key = `${name}:${identity}`;
    const now = Date.now();
    let bucket = rateBuckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      rateBuckets.set(key, bucket);
    }

    bucket.count += 1;

    if (rateBuckets.size > 10000) {
      for (const [bucketKey, value] of rateBuckets) {
        if (value.resetAt <= now) rateBuckets.delete(bucketKey);
      }
    }

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))));
      res.status(429).json({ error: 'Too many requests. Please wait before trying again.' });
      return;
    }

    next();
  };
}

// CSRF invariant: Origin enforcement only matters for COOKIE-authenticated
// requests, because browsers attach cookies to cross-site requests automatically.
// Requests authenticated via the custom X-DevSync-Session header cannot be forged
// by a cross-site page (setting that header requires a CORS preflight, which this
// server never grants), so header-auth clients (native apps, curl, future git
// smart-HTTP) are exempt. If BOTH are present, header auth wins and we skip.
// Requests with no session credentials at all are left to requireSession (401).
export function requireSameOrigin(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const hasHeaderAuth = Boolean(String(req.header(SESSION_HEADER) || '').trim());
  if (hasHeaderAuth) {
    next();
    return;
  }

  const hasCookieAuth = Boolean(parseCookies(req.header('cookie'))[SESSION_COOKIE]);
  if (!hasCookieAuth) {
    // No cookie session to CSRF; requireSession will reject if auth is needed.
    next();
    return;
  }

  const origin = req.header('origin');
  if (!origin) {
    res.status(403).json({ error: 'Missing Origin header on state-changing request' });
    return;
  }

  try {
    const parsed = new URL(origin);
    if (parsed.host !== req.header('host')) {
      res.status(403).json({ error: 'Cross-origin request blocked' });
      return;
    }
  } catch {
    res.status(403).json({ error: 'Invalid request origin' });
    return;
  }

  next();
}

export function securityHeaders(production: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }

    if (production) {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: blob: https://avatars.githubusercontent.com",
          "font-src 'self' data:",
          "connect-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'self'",
        ].join('; ')
      );
      if (req.secure) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
    }

    next();
  };
}