import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export const SESSION_COOKIE = 'devsync_session';
const SESSION_HEADER = 'x-devsync-session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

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

type SessionRecord = {
  createdAt: number;
  lastSeen: number;
};

const sessions = new Map<string, SessionRecord>();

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

function pruneSessions(now = Date.now()) {
  for (const [token, session] of sessions) {
    if (now - session.lastSeen > SESSION_TTL_MS) sessions.delete(token);
  }
  if (sessions.size > MAX_SESSIONS) {
    const entries = [...sessions.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    for (let i = 0; i < entries.length - MAX_SESSIONS; i++) {
      sessions.delete(entries[i][0]);
    }
  }
}

export function ensureSession(req: Request, res: Response) {
  const now = Date.now();
  const existingToken = getSessionToken(req);
  const existing = existingToken ? sessions.get(existingToken) : undefined;

  if (existing && now - existing.lastSeen <= SESSION_TTL_MS) {
    existing.lastSeen = now;
    res.cookie(SESSION_COOKIE, existingToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
    res.json({ token: existingToken, expiresInMs: SESSION_TTL_MS, reused: true });
    return;
  }

  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { createdAt: now, lastSeen: now });
  pruneSessions(now);

  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({ token, expiresInMs: SESSION_TTL_MS, reused: false });
}

export function requireSession(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  const token = getSessionToken(req);
  const session = token ? sessions.get(token) : undefined;

  if (!session || now - session.lastSeen > SESSION_TTL_MS) {
    if (token) sessions.delete(token);
    res.status(401).json({
      error: 'Session expired or missing. Reload the app and try again.',
      code: 'SESSION_REQUIRED',
    });
    return;
  }

  session.lastSeen = now;
  (req as Request & { devsyncSession?: string }).devsyncSession = token;
  next();
}

// Revoke a session token (logout). Removes it from the in-memory store so it can
// no longer be used, even if the cookie/header still carries it.
export function destroySession(token: string): void {
  if (token) sessions.delete(token);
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
