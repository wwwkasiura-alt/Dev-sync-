import express from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import JSZip from 'jszip';
import dotenv from 'dotenv';
import { executeInSandbox } from './server/sandboxRunner.js';
import { getLanguageMatrix } from './server/languageMatrix.js';
import {
  buildAssistantPrompt,
  extractProviderText,
  parseAssistantResponse,
} from './src/lib/aiPrompt.js';
import {
  destroySession,
  ensureSession,
  getSessionToken,
  PublicError,
  pruneExpiredSessions,
  rateLimit,
  requireSameOrigin,
  requireSession,
  securityHeaders,
  SESSION_COOKIE,
  startSessionPruning,
} from './server/security.js';
import { normalizeBaseUrl, safeFetch } from './server/ssrf.js';
import { runDeployGuards } from './server/deployGuard.js';
import { and, desc, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';
import { getDb } from './server/db/client.js';
import {
  appSecrets,
  guestSubmissions,
  projectFiles,
  projects,
  projectShares,
  type GuestSubmission,
  type ProjectShare,
} from './server/db/schema.js';

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Trust exactly one proxy hop (the hosting/preview proxy in front of this app).
// NOTE: rate limiting keys on the session token when present (hard to spoof) and
// falls back to req.ip otherwise. X-Forwarded-For is only spoofable if this server
// is exposed directly (bypassing the proxy); behind the intended proxy, req.ip is
// the real client. Per-account rate limiting lands with auth in P1.
app.set('trust proxy', 1);

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use(securityHeaders(process.env.NODE_ENV === 'production'));

// Wrap async route handlers so rejections flow to the central error middleware
// instead of leaking err.message (hostnames/paths) to the client.
type AsyncHandler = (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<void>;
const asyncHandler =
  (fn: AsyncHandler): express.RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

// Lightweight abuse protection for the no-login local-first app.
const shareReadLimiter = rateLimit('share-read', 60, 60_000);
const shareImportLimiter = rateLimit('share-import', 30, 60 * 60 * 1000);
const bridgeSubmitLimiter = rateLimit('bridge-submit', 30, 60_000);

app.get('/api/session', rateLimit('session', 30, 60_000), ensureSession);

// Revoke the current session (logout). Removes the DB session row and cookie.
app.post('/api/session/logout', async (req, res, next) => {
  try {
    const token = getSessionToken(req);
    if (token) await destroySession(token);
    res.clearCookie(SESSION_COOKIE, { path: '/', sameSite: 'lax', httpOnly: true, secure: req.secure });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});
app.use('/api/code', requireSession, requireSameOrigin, rateLimit('code', 30, 60_000));
app.use('/api/agents', requireSession, requireSameOrigin, rateLimit('agents', 60, 60_000));
app.use('/api/github', requireSession, requireSameOrigin, rateLimit('github', 80, 60_000));
app.use('/api/e2b', requireSession, requireSameOrigin, rateLimit('e2b', 40, 60_000));
app.use('/api/bridge', (req, res, next) => {
  if (req.method === 'POST' && req.path === '/submit') {
    bridgeSubmitLimiter(req, res, next);
    return;
  }
  requireSession(req, res, () => requireSameOrigin(req, res, next));
});
app.use('/api/projects', (req, res, next) => {
  const isPublicShareRead = req.method === 'GET' && /^\/share\/[A-Z0-9]{12}$/i.test(req.path);
  const isPublicShareImport = req.method === 'POST' && req.path === '/import-share';
  if (isPublicShareRead) {
    shareReadLimiter(req, res, next);
    return;
  }
  if (isPublicShareImport) {
    shareImportLimiter(req, res, () => requireSameOrigin(req, res, next));
    return;
  }
  requireSession(req, res, () => requireSameOrigin(req, res, next));
});
app.use('/api/public', rateLimit('public-api', 60, 60_000));
app.use('/api/library', rateLimit('public-library', 60, 60_000));
app.use('/api/health', rateLimit('health', 120, 60_000));

// --- P1a persistence: projects, shares and guest submissions live in PostgreSQL ---

// The faithful full-project JSON as synced by the client. `payload` is the read
// path everywhere (the client expects the exact object it sent), while the
// name/type/description columns and the project_files mirror exist for queries.
type ProjectFilePayload = { path: string; content: string; language?: string };
type ProjectPayload = {
  id: string;
  name?: string;
  type?: string;
  description?: string;
  files?: ProjectFilePayload[];
  updatedAt?: number;
  [key: string]: unknown;
};

function toMillis(value: Date): number {
  return value.getTime();
}

function projectColumnValues(project: ProjectPayload): {
  name: string;
  type: string;
  description: string;
} {
  return {
    name: typeof project.name === 'string' ? project.name : '',
    type: typeof project.type === 'string' ? project.type : '',
    description: typeof project.description === 'string' ? project.description : '',
  };
}

// Upsert a synced project. The payload upsert and the project_files mirror
// rewrite happen in ONE transaction so the two can never diverge. The mirror is
// the queryable file store P2's GitHub backend will read from; P1a reads use
// payload only.
async function upsertProject(project: ProjectPayload, ownerSession: string): Promise<void> {
  const db = getDb();
  const now = new Date();
  const columns = projectColumnValues(project);
  await db.transaction(async (tx) => {
    await tx
      .insert(projects)
      .values({
        id: project.id,
        ownerSession,
        ...columns,
        payload: project,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: projects.id,
        set: {
          ownerSession,
          ...columns,
          payload: project,
          updatedAt: now,
        },
      });
    await tx.delete(projectFiles).where(eq(projectFiles.projectId, project.id));
    const files = Array.isArray(project.files) ? project.files : [];
    if (files.length > 0) {
      await tx.insert(projectFiles).values(
        files.map((file) => ({
          id: crypto.randomUUID(),
          projectId: project.id,
          path: file.path,
          content: file.content,
          language: typeof file.language === 'string' ? file.language : null,
          updatedAt: now,
        })),
      );
    }
  });
}

async function getProject(id: string): Promise<ProjectPayload | undefined> {
  const rows = await getDb()
    .select({ payload: projects.payload })
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1);
  if (rows.length === 0) return undefined;
  return rows[0].payload as ProjectPayload;
}

async function getProjectOwnerSession(id: string): Promise<string | undefined> {
  const rows = await getDb()
    .select({ ownerSession: projects.ownerSession })
    .from(projects)
    .where(eq(projects.id, id))
    .limit(1);
  return rows[0]?.ownerSession;
}

async function getShare(code: string): Promise<ProjectShare | undefined> {
  const rows = await getDb()
    .select()
    .from(projectShares)
    .where(eq(projectShares.code, code))
    .limit(1);
  return rows[0];
}

const SHARE_STORE_DIR = path.join(process.cwd(), '.data');
const SHARE_STORE_FILE = path.join(SHARE_STORE_DIR, 'share-store.json');

// One-shot migration of the P0 file-based share store into project_shares.
// Idempotent: the source file is renamed to *.migrated after a successful run,
// and inserts use ON CONFLICT DO NOTHING.
async function migrateShareStoreFile(): Promise<void> {
  if (!fs.existsSync(SHARE_STORE_FILE)) return;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(SHARE_STORE_FILE, 'utf-8'));
    if (!parsed || typeof parsed !== 'object') throw new Error('share store is not an object');
    const db = getDb();
    const now = Date.now();
    let imported = 0;
    for (const [code, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const record = entry as
        | { project?: ProjectPayload; projectId?: string; createdAt?: number; expiresAt?: number }
        | null;
      if (!record?.project || typeof record.expiresAt !== 'number' || record.expiresAt <= now) continue;
      const projectId =
        typeof record.projectId === 'string' && record.projectId
          ? record.projectId
          : typeof record.project.id === 'string'
            ? record.project.id
            : '';
      if (!projectId) continue;
      const createdAt = new Date(typeof record.createdAt === 'number' ? record.createdAt : now);
      await db
        .insert(projects)
        .values({
          id: projectId,
          // Migrated shares predate durable ownership; '' means "no known owner"
          // and never matches a real session token in hasProjectAccess.
          ownerSession: '',
          ...projectColumnValues(record.project),
          payload: record.project,
          createdAt,
          updatedAt: createdAt,
        })
        .onConflictDoNothing();
      await db
        .insert(projectShares)
        .values({
          code: code.toUpperCase(),
          projectId,
          createdBySession: null,
          snapshot: record.project,
          createdAt,
          expiresAt: new Date(record.expiresAt),
        })
        .onConflictDoNothing();
      imported += 1;
    }
    fs.renameSync(SHARE_STORE_FILE, `${SHARE_STORE_FILE}.migrated`);
    console.log(`[devsync] migrated ${imported} share(s) from .data/share-store.json into the database`);
  } catch (err) {
    console.warn('[devsync] share store migration failed; leaving .data/share-store.json in place:', err);
  }
}

// --- P0 security: bound guest submissions (public endpoints) ---
const MAX_PATCH_CONTENT_BYTES = 256 * 1024; // 256KB per patch
const MAX_SUBMISSION_COMMENT_CHARS = 4000;
const MAX_SUBMISSIONS_PER_PROJECT = 200;

type GuestSubmissionInput = {
  id: string;
  author: string;
  comment: string;
  filePath: string;
  newContent: string;
  status: string;
};

async function pushGuestSubmission(
  projectId: string,
  submission: GuestSubmissionInput,
): Promise<{ ok: boolean; error?: string; status?: number }> {
  if (typeof submission.newContent !== 'string' || submission.newContent.length > MAX_PATCH_CONTENT_BYTES) {
    return { ok: false, error: `Patch content too large (max ${Math.floor(MAX_PATCH_CONTENT_BYTES / 1024)}KB).`, status: 413 };
  }
  if (typeof submission.comment === 'string' && submission.comment.length > MAX_SUBMISSION_COMMENT_CHARS) {
    return { ok: false, error: 'Comment too long.', status: 400 };
  }
  if (typeof submission.filePath !== 'string' || submission.filePath.length > 500) {
    return { ok: false, error: 'Invalid file path.', status: 400 };
  }
  const db = getDb();
  // Enforce the per-project cap: keep the newest MAX_SUBMISSIONS_PER_PROJECT,
  // mirroring the old in-memory splice-oldest behaviour.
  const existing = await db
    .select({ id: guestSubmissions.id })
    .from(guestSubmissions)
    .where(eq(guestSubmissions.projectId, projectId))
    .orderBy(desc(guestSubmissions.createdAt), desc(guestSubmissions.id));
  if (existing.length >= MAX_SUBMISSIONS_PER_PROJECT) {
    const stale = existing.slice(MAX_SUBMISSIONS_PER_PROJECT - 1).map((row) => row.id);
    await db.delete(guestSubmissions).where(inArray(guestSubmissions.id, stale));
  }
  await db.insert(guestSubmissions).values({
    id: submission.id,
    projectId,
    author: submission.author,
    comment: submission.comment,
    filePath: submission.filePath,
    newContent: submission.newContent,
    status: submission.status,
    createdAt: new Date(),
  });
  return { ok: true };
}

// Map a row back to the exact camelCase shape the P0 API (and its clients) use.
function toSubmissionView(row: GuestSubmission): Record<string, unknown> {
  const millis = toMillis(row.createdAt);
  return {
    id: row.id,
    projectId: row.projectId,
    author: row.author,
    comment: row.comment,
    filePath: row.filePath,
    newContent: row.newContent,
    timestamp: millis,
    submittedAt: millis,
    status: row.status,
  };
}

async function listGuestSubmissions(projectId: string): Promise<Record<string, unknown>[]> {
  const rows = await getDb()
    .select()
    .from(guestSubmissions)
    .where(eq(guestSubmissions.projectId, projectId))
    // Oldest first, matching the old append-only array order.
    .orderBy(guestSubmissions.createdAt, guestSubmissions.id);
  return rows.map(toSubmissionView);
}

async function deleteGuestSubmission(projectId: string, submissionId: string): Promise<void> {
  await getDb()
    .delete(guestSubmissions)
    .where(and(eq(guestSubmissions.projectId, projectId), eq(guestSubmissions.id, submissionId)));
}

function generateShareCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 31 unambiguous chars
  const limit = 256 - (256 % chars.length); // 248 — largest multiple of 31 <= 256 (avoids modulo bias)
  let code = '';
  while (code.length < 12) {
    const bytes = crypto.randomBytes(12);
    for (let i = 0; i < bytes.length && code.length < 12; i += 1) {
      if (bytes[i] < limit) {
        code += chars[bytes[i] % chars.length];
      }
    }
  }
  return code;
}

// --- P0 security: project ownership + signed short-TTL access tokens ---
// Locks the previously-unauthenticated library readers (/library/:id/raw,
// /api/public/project-context/:id, SSR /library/:id) behind owner-session or a
// signed token, so one user's synced project is no longer world-readable.
// P1a: ownership is the durable projects.owner_session column, and the HMAC
// secret lives in app_secrets so bridge tokens survive restarts.
const PROJECT_TOKEN_DEFAULT_TTL_MS = 15 * 60 * 1000; // 15 minutes
const PROJECT_TOKEN_MAX_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (bridge share links)
const PROJECT_TOKEN_SECRET_KEY = 'project_token_secret';

let projectTokenSecret: Buffer | null = null;

// Called once at startup (startServer). Prefers a PROJECT_TOKEN_SECRET env var
// (hex-encoded 32 bytes); otherwise loads or generates a durable secret in
// app_secrets so tokens stay valid across restarts and instances.
async function initProjectTokenSecret(): Promise<void> {
  const fromEnv = process.env.PROJECT_TOKEN_SECRET;
  if (fromEnv && fromEnv.trim()) {
    projectTokenSecret = Buffer.from(fromEnv.trim(), 'hex');
    return;
  }
  const db = getDb();
  const rows = await db
    .select()
    .from(appSecrets)
    .where(eq(appSecrets.key, PROJECT_TOKEN_SECRET_KEY))
    .limit(1);
  if (rows.length > 0) {
    projectTokenSecret = Buffer.from(rows[0].value, 'hex');
    return;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  await db
    .insert(appSecrets)
    .values({ key: PROJECT_TOKEN_SECRET_KEY, value: generated, updatedAt: new Date() })
    .onConflictDoNothing();
  // Another instance may have won the race: re-read so all instances agree.
  const reread = await db
    .select()
    .from(appSecrets)
    .where(eq(appSecrets.key, PROJECT_TOKEN_SECRET_KEY))
    .limit(1);
  projectTokenSecret = Buffer.from(reread[0]?.value ?? generated, 'hex');
}

function requireProjectTokenSecret(): Buffer {
  if (!projectTokenSecret) {
    throw new PublicError(500, 'Project token secret is not initialised.');
  }
  return projectTokenSecret;
}

function createProjectToken(projectId: string, ttlMs = PROJECT_TOKEN_DEFAULT_TTL_MS): string {
  const safeId = String(projectId || '');
  const ttl = Math.min(Math.max(Number(ttlMs) || PROJECT_TOKEN_DEFAULT_TTL_MS, 60_000), PROJECT_TOKEN_MAX_TTL_MS);
  const exp = Date.now() + ttl;
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = `${safeId}.${exp}.${nonce}`;
  const sig = crypto.createHmac('sha256', requireProjectTokenSecret()).update(payload).digest('base64url');
  return `${exp}.${nonce}.${sig}`;
}

function verifyProjectToken(token: unknown, projectId: string): boolean {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const payload = `${String(projectId || '')}.${exp}.${nonce}`;
  const expected = crypto.createHmac('sha256', requireProjectTokenSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return false;
  try {
    return crypto.timingSafeEqual(sigBuf, expectedBuf);
  } catch {
    return false;
  }
}

async function hasProjectAccess(req: express.Request, projectId: string): Promise<boolean> {
  const ownerSession = await getProjectOwnerSession(String(projectId || ''));
  if (ownerSession && ownerSession === getSessionToken(req)) return true;
  const token = String(req.query.token || req.header('x-project-token') || '');
  if (token && verifyProjectToken(token, projectId)) return true;
  return false;
}

function normalizeShareCode(value: unknown): string {
  return String(value || '').trim().toUpperCase();
}

function validateProjectPayload(
  project: any,
  maxBytes = 6 * 1024 * 1024,
  maxFiles = 1500
): string | null {
  if (!project || typeof project !== 'object') return 'Invalid project payload';
  if (typeof project.id !== 'string' || !project.id.trim()) return 'Project id is required';
  if (!Array.isArray(project.files)) return 'Project files must be an array';
  if (project.files.length > maxFiles) return `Project has too many files (max ${maxFiles})`;

  for (const file of project.files) {
    if (!file || typeof file !== 'object') return 'Invalid project file entry';
    if (typeof file.path !== 'string' || !file.path.trim()) return 'Every file needs a path';
    if (file.path.length > 500) return 'A file path is too long';
    if (typeof file.content !== 'string') return 'Every file needs string content';
  }

  try {
    if (Buffer.byteLength(JSON.stringify(project), 'utf8') > maxBytes) {
      return `Project is too large to share (max ${Math.floor(maxBytes / (1024 * 1024))} MB)`;
    }
  } catch {
    return 'Project payload could not be serialized';
  }

  return null;
}

type AiRequestConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

const DEFAULT_AI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_AI_MODEL = 'gpt-4o-mini';

function getAiConfig(req: express.Request): AiRequestConfig | null {
  const apiKey = String(req.header('x-ai-api-key') || '').trim();
  if (!apiKey) return null;
  const rawBaseUrl = String(req.header('x-ai-base-url') || DEFAULT_AI_BASE_URL).trim() || DEFAULT_AI_BASE_URL;
  const model = String(req.header('x-ai-model') || DEFAULT_AI_MODEL).trim() || DEFAULT_AI_MODEL;
  return {
    baseUrl: normalizeBaseUrl(rawBaseUrl),
    apiKey,
    model,
  };
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    aiMode: 'byok',
    time: Date.now(),
  });
});

// Universal Multi-Language Code Execution API.
// P0 security: execution happens ONLY inside E2B cloud sandboxes. There is no
// host execution path and no fallback — a missing/invalid E2B key yields a
// generic 503 through the central error middleware. Never re-add host exec.
app.post('/api/code/execute', asyncHandler(async (req, res) => {
  const { code, language = 'python', stdin = '', filePath, timeoutMs = 12000 } = req.body || {};
  const allowedLanguages = new Set([
    'python', 'python3', 'py', 'javascript', 'js', 'node', 'nodejs',
    'typescript', 'ts', 'tsx', 'bash', 'sh', 'shell', 'zsh',
    'sql', 'sqlite', 'sqlite3', 'psql', 'c', 'cpp', 'c++', 'cxx',
    'java', 'rust', 'rs', 'go', 'golang', 'html', 'htm', 'web', 'css',
    'kotlin', 'kt', 'kts',
  ]);

  if (typeof code !== 'string') {
    res.status(400).json({ error: 'code (string) is required' });
    return;
  }
  if (code.length > 300_000) {
    res.status(413).json({ error: 'Code is too large to execute (max 300 KB).' });
    return;
  }
  if (typeof stdin !== 'string' || stdin.length > 1_000_000) {
    res.status(413).json({ error: 'stdin is too large (max 1 MB).' });
    return;
  }
  const normalizedLanguage = String(language || '').toLowerCase().trim();
  if (!allowedLanguages.has(normalizedLanguage)) {
    res.status(400).json({ error: `Unsupported language: ${normalizedLanguage || 'unknown'}` });
    return;
  }
  if (filePath !== undefined && (typeof filePath !== 'string' || filePath.length > 500)) {
    res.status(400).json({ error: 'Invalid filePath' });
    return;
  }
  const safeTimeout = Math.min(Math.max(Number(timeoutMs) || 12000, 1000), 15_000);

  // HTML previews render client-side and need no sandbox.
  const isPreviewOnly = ['html', 'htm', 'web', 'css'].includes(normalizedLanguage);
  const apiKey = String(req.header('x-e2b-api-key') || '').trim();
  if (!isPreviewOnly && !apiKey) {
    throw new PublicError(503, 'Sandbox not configured. Add your E2B API key in Settings to run code.');
  }

  const result = await executeInSandbox({
    code,
    language: normalizedLanguage,
    stdin,
    filePath,
    timeoutMs: safeTimeout,
    apiKey,
    ownerSession: getSessionToken(req),
  });
  res.json(result);
}));

// Language Capability Matrix (static curated list of E2B sandbox support)
app.get('/api/code/matrix-probe', (req, res) => {
  const matrix = getLanguageMatrix();
  res.json({
    matrix,
    timestamp: Date.now(),
    totalLanguages: matrix.length,
    passedCount: matrix.filter((m) => m.testStatus === 'passed').length,
  });
});

// BYOK AI connection probe
app.post('/api/agents/test', async (req, res) => {
  let aiConfig: AiRequestConfig | null;
  try {
    aiConfig = getAiConfig(req);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Invalid AI base URL' });
    return;
  }

  if (!aiConfig) {
    res.status(401).json({ error: 'AI API key is required' });
    return;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let upstream: Response;
    try {
      upstream = await safeFetch(`${aiConfig.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${aiConfig.apiKey}` },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    if (!upstream.ok && upstream.status !== 404) {
      res.status(upstream.status === 401 || upstream.status === 403 ? 401 : 502).json({
        error: 'AI provider rejected the request. Check your API key, model, and base URL.',
      });
      return;
    }
    res.json({ ok: true, message: `Connected to ${aiConfig.baseUrl}` });
  } catch (err: any) {
    const message = err?.name === 'AbortError' ? 'Connection timed out' : err.message || 'Connection failed';
    res.status(502).json({ error: message });
  }
});

// Multi-Agent Squad Order Endpoint
app.post('/api/agents/order', async (req, res, next) => {
  const { order, targetAgent = 'all', projectContext, conversationHistory = [] } = req.body;

  if (!order || typeof order !== 'string') {
    res.status(400).json({ error: 'Order is required' });
    return;
  }

  let aiConfig: AiRequestConfig | null;
  try {
    aiConfig = getAiConfig(req);
  } catch (err: any) {
    res.status(400).json({ error: err.message || 'Invalid AI base URL' });
    return;
  }

  if (!aiConfig) {
    res.status(401).json({
      error: 'AI API key not configured. Open Settings and add your own OpenAI-compatible API key.',
    });
    return;
  }

  try {
    const prompt = buildAssistantPrompt({ order, targetAgent, projectContext, conversationHistory });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    let upstream: Response;
    try {
      upstream = await safeFetch(`${aiConfig.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aiConfig.apiKey}`,
        },
        body: JSON.stringify({
          model: aiConfig.model,
          temperature: 0.7,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: `Execute this direct order now: ${order}` },
          ],
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    const upstreamText = await upstream.text();
    let upstreamData: any = null;
    try {
      upstreamData = JSON.parse(upstreamText);
    } catch {
      upstreamData = null;
    }

    if (!upstream.ok) {
      const providerMessage =
        upstreamData?.error?.message || upstreamData?.message || upstreamText.slice(0, 400) || 'AI provider request failed';
      res.status(upstream.status === 401 || upstream.status === 403 ? 401 : 502).json({
        error: `AI provider error (${upstream.status}): ${providerMessage}`,
      });
      return;
    }

    const responseText = extractProviderText(upstreamData);

    if (!responseText) {
      res.status(502).json({ error: 'AI provider returned an empty response' });
      return;
    }

    const parsed = parseAssistantResponse(responseText);
    if (!parsed) {
      res.status(502).json({ error: 'AI provider did not return valid JSON. Try another model.' });
      return;
    }

    res.json(parsed);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      res.status(504).json({ error: 'AI provider timed out after 45 seconds' });
      return;
    }
    console.error('AI provider call failed:', err);
    next(err);
  }
});

// Guest AI / Mobile URL Bridge: Fetch full raw project context for external mobile AIs
app.get('/api/public/project-context/:projectId', asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const project = await getProject(projectId);
  if (!project || !(await hasProjectAccess(req, projectId))) {
    res.status(404).json({ error: 'Project context not found. Open the project in the studio first.' });
    return;
  }
  res.json({
    projectId,
    name: project.name,
    type: project.type,
    description: project.description,
    files: project.files || [],
    instructions:
      'Inspect the files. To propose edits or advice, submit a POST request to /api/public/submit-patch/:projectId or use the web bridge interface.',
  });
}));

// Guest AI / Mobile URL Bridge: Submit direct code patch or advice
app.post('/api/public/submit-patch/:projectId', asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const { author = 'Mobile AI Agent', comment = 'Code optimization', filePath, newContent } = req.body;

  if (!filePath || !newContent) {
    res.status(400).json({ error: 'filePath and newContent are required' });
    return;
  }

  const submission = {
    id: 'sub-' + Date.now() + '-' + Math.random().toString(36).substring(2, 7),
    projectId,
    author,
    comment,
    filePath,
    newContent,
    timestamp: Date.now(),
    status: 'pending',
  };

  const pushResult = await pushGuestSubmission(projectId, {
    id: submission.id,
    author: submission.author,
    comment: submission.comment,
    filePath: submission.filePath,
    newContent: submission.newContent,
    status: submission.status,
  });
  if (!pushResult.ok) {
    res.status(pushResult.status || 400).json({ error: pushResult.error });
    return;
  }

  res.json({
    success: true,
    message: 'Patch received successfully and queued for project owner review',
    submission,
  });
}));

// Fetch pending submissions for project
app.get('/api/projects/:projectId/submissions', asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const submissions = await listGuestSubmissions(projectId);
  res.json({ submissions });
}));

// GitHub Integration: Verify Personal Access Token
app.post('/api/github/verify', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    res.status(400).json({ error: 'GitHub Personal Access Token is required' });
    return;
  }

  try {
    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DevSync-AI-Studio',
      },
    });

    if (!userRes.ok) {
      const errData: any = await userRes.json().catch(() => ({}));
      res.status(userRes.status).json({
        error: errData.message || 'Invalid or expired GitHub token. Ensure it has "repo" scope.',
      });
      return;
    }

    const userData: any = await userRes.json();
    res.json({
      valid: true,
      login: userData.login,
      name: userData.name || userData.login,
      avatar_url: userData.avatar_url,
      html_url: userData.html_url,
      public_repos: userData.public_repos || 0,
      bio: userData.bio || '',
    });
  } catch (err: any) {
    console.error('[github] verify failed:', err);
    res.status(500).json({ error: 'Failed to connect to GitHub API' });
  }
});

// GitHub Integration: List Branches for a Repository
app.post('/api/github/branches', async (req, res) => {
  const { token, owner, repo } = req.body;
  if (!token || !owner || !repo) {
    res.status(400).json({ error: 'token, owner, and repo are required' });
    return;
  }

  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DevSync-AI-Studio',
    };

    const branchesRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/branches?per_page=100`, {
      headers,
    });

    if (!branchesRes.ok) {
      const err = await branchesRes.json().catch(() => ({}));
      res.status(branchesRes.status).json({ error: (err as any).message || 'Failed to fetch branches' });
      return;
    }

    const branchesData: any = await branchesRes.json();
    const branches = branchesData.map((b: any) => ({
      name: b.name,
      commitSha: b.commit?.sha ? b.commit.sha.substring(0, 7) : '',
      fullSha: b.commit?.sha || '',
      protected: Boolean(b.protected),
    }));

    res.json({ branches });
  } catch (err: any) {
    console.error('[github] branches failed:', err);
    res.status(500).json({ error: 'Error fetching branches' });
  }
});

// GitHub Integration: Create a New Branch
app.post('/api/github/branches/create', async (req, res) => {
  const { token, owner, repo, newBranch, sourceBranch = 'main' } = req.body;
  if (!token || !owner || !repo || !newBranch) {
    res.status(400).json({ error: 'token, owner, repo, and newBranch are required' });
    return;
  }

  const cleanBranch = newBranch.trim().replace(/\s+/g, '-');

  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DevSync-AI-Studio',
    };

    // 1. Get SHA of source branch
    const sourceRefRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${sourceBranch}`, {
      headers,
    });

    if (!sourceRefRes.ok) {
      const err = await sourceRefRes.json().catch(() => ({}));
      res.status(400).json({
        error: (err as any).message || `Source branch '${sourceBranch}' not found on repository`,
      });
      return;
    }

    const sourceRefData: any = await sourceRefRes.json();
    const sourceSha = sourceRefData.object?.sha;
    if (!sourceSha) {
      res.status(400).json({ error: `Could not retrieve commit SHA for branch '${sourceBranch}'` });
      return;
    }

    // 2. Create new reference
    const createRefRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/refs`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: `refs/heads/${cleanBranch}`,
        sha: sourceSha,
      }),
    });

    if (!createRefRes.ok) {
      const err = await createRefRes.json().catch(() => ({}));
      res.status(createRefRes.status).json({
        error: (err as any).message || `Failed to create branch '${cleanBranch}'. It may already exist.`,
      });
      return;
    }

    res.json({
      success: true,
      branch: cleanBranch,
      sha: sourceSha.substring(0, 7),
      message: `Branch '${cleanBranch}' created successfully from '${sourceBranch}'`,
    });
  } catch (err: any) {
    console.error('[github] create branch failed:', err);
    res.status(500).json({ error: 'Error creating branch' });
  }
});

// GitHub Integration: Merge Branches
app.post('/api/github/branches/merge', async (req, res) => {
  const { token, owner, repo, baseBranch, headBranch, commitMessage } = req.body;
  if (!token || !owner || !repo || !baseBranch || !headBranch) {
    res.status(400).json({ error: 'token, owner, repo, baseBranch, and headBranch are required' });
    return;
  }

  if (baseBranch === headBranch) {
    res.status(400).json({ error: 'Base and Head branch cannot be the same branch.' });
    return;
  }

  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DevSync-AI-Studio',
    };

    const msg = commitMessage?.trim() || `Merge branch '${headBranch}' into '${baseBranch}' via DevSync`;

    const mergeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/merges`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base: baseBranch,
        head: headBranch,
        commit_message: msg,
      }),
    });

    if (mergeRes.status === 204) {
      res.json({
        success: true,
        status: 'already_merged',
        message: `Base branch '${baseBranch}' is already up-to-date with '${headBranch}'. Nothing to merge.`,
      });
      return;
    }

    if (mergeRes.status === 409) {
      const err = await mergeRes.json().catch(() => ({}));
      res.status(409).json({
        error: (err as any).message || `Merge conflict between '${headBranch}' and '${baseBranch}'. Automatic merge cannot be performed.`,
      });
      return;
    }

    if (!mergeRes.ok) {
      const err = await mergeRes.json().catch(() => ({}));
      res.status(mergeRes.status).json({
        error: (err as any).message || `Failed to merge '${headBranch}' into '${baseBranch}'`,
      });
      return;
    }

    const mergeData: any = await mergeRes.json();
    res.json({
      success: true,
      status: 'merged',
      commitSha: mergeData.sha ? mergeData.sha.substring(0, 7) : '',
      message: `Successfully merged '${headBranch}' into '${baseBranch}'!`,
    });
  } catch (err: any) {
    console.error('[github] merge failed:', err);
    res.status(500).json({ error: 'Error merging branches' });
  }
});

// GitHub Integration: Pull Code Files from a Branch into Workspace
app.post('/api/github/branch-pull', async (req, res) => {
  const { token, owner, repo, branch } = req.body;
  if (!token || !owner || !repo || !branch) {
    res.status(400).json({ error: 'token, owner, repo, and branch are required' });
    return;
  }

  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DevSync-AI-Studio',
    };

    // 1. Fetch Git Tree recursively for target branch
    const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, {
      headers,
    });
    if (!treeRes.ok) {
      const err = await treeRes.json().catch(() => ({}));
      res.status(400).json({ error: (err as any).message || `Could not read tree for branch '${branch}'` });
      return;
    }
    const treeData: any = await treeRes.json();
    const rawTree = treeData.tree || [];

    const binaryExtensions = [
      '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg',
      '.jar', '.apk', '.aab', '.class', '.zip', '.tar', '.gz',
      '.pdf', '.ttf', '.woff', '.woff2', '.mp3', '.mp4', '.wav',
      '.bin', '.exe', '.so', '.dylib', '.lock'
    ];

    const eligibleFiles = rawTree.filter((item: any) => {
      if (item.type !== 'blob') return false;
      const p = item.path.toLowerCase();
      if (p.includes('node_modules/') || p.includes('.git/') || p.includes('build/') || p.includes('dist/')) {
        return false;
      }
      return !binaryExtensions.some((ext) => p.endsWith(ext));
    }).slice(0, 40);

    const files: Array<{
      id: string;
      name: string;
      path: string;
      content: string;
      language: string;
      lastModified: number;
    }> = [];

    for (const item of eligibleFiles) {
      const fileRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${item.path}?ref=${branch}`, { headers });
      if (fileRes.ok) {
        const fileJson: any = await fileRes.json();
        const content = Buffer.from(fileJson.content || '', 'base64').toString('utf-8');
        const fileName = item.path.split('/').pop() || item.path;

        let language = 'text';
        if (fileName.endsWith('.kt')) language = 'kotlin';
        else if (fileName.endsWith('.java')) language = 'java';
        else if (fileName.endsWith('.xml')) language = 'xml';
        else if (fileName.endsWith('.gradle') || fileName.endsWith('.kts')) language = 'groovy';
        else if (fileName.endsWith('.ts') || fileName.endsWith('.tsx')) language = 'typescript';
        else if (fileName.endsWith('.js') || fileName.endsWith('.jsx')) language = 'javascript';
        else if (fileName.endsWith('.json')) language = 'json';
        else if (fileName.endsWith('.md')) language = 'markdown';

        files.push({
          id: 'gh-file-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
          name: fileName,
          path: item.path,
          content,
          language,
          lastModified: Date.now(),
        });
      }
    }

    if (files.length === 0) {
      res.status(400).json({ error: `No readable code files found in branch '${branch}'` });
      return;
    }

    res.json({
      success: true,
      branch,
      files,
      commitSha: treeData.sha ? treeData.sha.substring(0, 7) : '',
      filesCount: files.length,
    });
  } catch (err: any) {
    console.error('[github] pull failed:', err);
    res.status(500).json({ error: 'Failed to pull branch code' });
  }
});

// GitHub Integration: List User's Repositories
app.post('/api/github/user-repos', async (req, res) => {
  const { token } = req.body;
  if (!token) {
    res.status(400).json({ error: 'GitHub token is required' });
    return;
  }

  try {
    const reposRes = await fetch('https://api.github.com/user/repos?sort=updated&per_page=50&affiliation=owner,collaborator', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DevSync-AI-Studio',
      },
    });

    if (!reposRes.ok) {
      const err = await reposRes.json().catch(() => ({}));
      res.status(reposRes.status).json({ error: (err as any).message || 'Failed to fetch repositories' });
      return;
    }

    const reposData: any = await reposRes.json();
    const repos = reposData.map((r: any) => ({
      id: r.id,
      name: r.name,
      full_name: r.full_name,
      owner: r.owner?.login,
      private: r.private,
      html_url: r.html_url,
      description: r.description || '',
      updated_at: r.updated_at,
      default_branch: r.default_branch || 'main',
      stars: r.stargazers_count,
      fork: r.fork,
    }));

    res.json({ repos });
  } catch (err: any) {
    console.error('[github] user repos failed:', err);
    res.status(500).json({ error: 'Error fetching user repositories' });
  }
});

// GitHub Integration: Get Recent Commits of a Repository
app.post('/api/github/repo-commits', async (req, res) => {
  const { token, owner, repo, branch = 'main' } = req.body;
  if (!token || !owner || !repo) {
    res.status(400).json({ error: 'token, owner, and repo are required' });
    return;
  }

  try {
    const commitsRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits?sha=${branch}&per_page=6`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DevSync-AI-Studio',
      },
    });

    if (!commitsRes.ok) {
      const err = await commitsRes.json().catch(() => ({}));
      res.status(commitsRes.status).json({ error: (err as any).message || 'Failed to fetch commits' });
      return;
    }

    const commitsData: any = await commitsRes.json();
    const commits = commitsData.map((c: any) => ({
      sha: c.sha.substring(0, 7),
      full_sha: c.sha,
      message: c.commit?.message?.split('\n')[0] || 'Commit',
      author: c.commit?.author?.name || c.author?.login || 'Developer',
      date: c.commit?.author?.date || new Date().toISOString(),
      html_url: c.html_url,
    }));

    res.json({ commits });
  } catch (err: any) {
    console.error('[github] commits failed:', err);
    res.status(500).json({ error: 'Error fetching commits' });
  }
});

// GitHub Integration: Import Repository into Workspace
app.post('/api/github/import-repo', async (req, res) => {
  const { token, owner, repo, branch } = req.body;
  if (!token || !owner || !repo) {
    res.status(400).json({ error: 'token, owner, and repo are required' });
    return;
  }

  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DevSync-AI-Studio',
    };

    // 1. Get repository metadata
    const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, { headers });
    if (!repoRes.ok) {
      const err = await repoRes.json().catch(() => ({}));
      res.status(repoRes.status).json({ error: (err as any).message || 'Repository not found' });
      return;
    }
    const repoInfo: any = await repoRes.json();
    const targetBranch = branch || repoInfo.default_branch || 'main';

    // 2. Fetch Git Tree recursively
    const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${targetBranch}?recursive=1`, { headers });
    if (!treeRes.ok) {
      res.status(400).json({ error: 'Could not read repository tree. The branch may be empty.' });
      return;
    }
    const treeData: any = await treeRes.json();
    const rawTree = treeData.tree || [];

    // Filter text/code files
    const binaryExtensions = [
      '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg',
      '.jar', '.apk', '.aab', '.class', '.zip', '.tar', '.gz',
      '.pdf', '.ttf', '.woff', '.woff2', '.mp3', '.mp4', '.wav',
      '.bin', '.exe', '.so', '.dylib', '.lock'
    ];

    const eligibleFiles = rawTree.filter((item: any) => {
      if (item.type !== 'blob') return false;
      const p = item.path.toLowerCase();
      if (p.includes('node_modules/') || p.includes('.git/') || p.includes('build/') || p.includes('dist/')) {
        return false;
      }
      return !binaryExtensions.some((ext) => p.endsWith(ext));
    }).slice(0, 30); // limit to 30 core files

    // 3. Fetch contents of files
    const files: Array<{
      id: string;
      name: string;
      path: string;
      content: string;
      language: string;
      lastModified: number;
    }> = [];

    let isAndroid = false;

    for (const item of eligibleFiles) {
      const fileRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${item.path}?ref=${targetBranch}`, { headers });
      if (fileRes.ok) {
        const fileJson: any = await fileRes.json();
        const content = Buffer.from(fileJson.content || '', 'base64').toString('utf-8');
        const fileName = item.path.split('/').pop() || item.path;

        let language = 'text';
        if (fileName.endsWith('.kt')) language = 'kotlin';
        else if (fileName.endsWith('.java')) language = 'java';
        else if (fileName.endsWith('.xml')) language = 'xml';
        else if (fileName.endsWith('.gradle') || fileName.endsWith('.kts')) language = 'groovy';
        else if (fileName.endsWith('.ts') || fileName.endsWith('.tsx')) language = 'typescript';
        else if (fileName.endsWith('.js') || fileName.endsWith('.jsx')) language = 'javascript';
        else if (fileName.endsWith('.json')) language = 'json';
        else if (fileName.endsWith('.md')) language = 'markdown';

        if (fileName.includes('AndroidManifest.xml') || fileName.endsWith('.gradle.kts') || fileName.endsWith('.kt')) {
          isAndroid = true;
        }

        files.push({
          id: 'gh-file-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
          name: fileName,
          path: item.path,
          content,
          language,
          lastModified: Date.now(),
        });
      }
    }

    if (files.length === 0) {
      res.status(400).json({ error: 'No readable code files found in this repository branch.' });
      return;
    }

    const importedProject = {
      id: `gh-${owner}-${repo}-${Date.now().toString().slice(-4)}`,
      name: repoInfo.name,
      description: repoInfo.description || `Imported from GitHub (${owner}/${repo})`,
      type: isAndroid ? 'android-apk' : 'web-app',
      version: '1.0.0',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      files,
      githubSync: {
        owner,
        repo,
        branch: targetBranch,
        lastSyncedAt: Date.now(),
        htmlUrl: repoInfo.html_url,
      },
    };

    res.json({
      success: true,
      project: importedProject,
      filesImported: files.length,
    });
  } catch (err: any) {
    console.error('Import repo error:', err);
    console.error('[github] import failed:', err);
    res.status(500).json({ error: 'Failed to import repository from GitHub' });
  }
});

// GitHub Integration: Push Project to Repository
app.post('/api/github/push', async (req, res) => {
  const {
    token,
    repoName,
    description = '',
    isPrivate = false,
    commitMessage = 'Initial commit from DevSync',
    files = [],
    branch = 'main',
  } = req.body;

  if (!token || !repoName || !files.length) {
    res.status(400).json({ error: 'token, repoName, and project files are required' });
    return;
  }

  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'DevSync-AI-Studio',
    };

    // 1. Get authenticated user
    const userRes = await fetch('https://api.github.com/user', { headers });
    if (!userRes.ok) {
      const err = await userRes.json().catch(() => ({}));
      res.status(401).json({ error: (err as any).message || 'Invalid GitHub token' });
      return;
    }
    const user: any = await userRes.json();
    const owner = user.login;

    // 2. Check if repo exists, if not create it
    const checkRepoRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}`, { headers });
    let repoData: any;

    if (checkRepoRes.status === 404) {
      // Create new repository with initial README so default branch exists
      const createRes = await fetch('https://api.github.com/user/repos', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: repoName,
          description: description || 'Generated with DevSync',
          private: Boolean(isPrivate),
          auto_init: true,
        }),
      });

      if (!createRes.ok) {
        const createErr: any = await createRes.json().catch(() => ({}));
        res.status(createRes.status).json({
          error: createErr.message || 'Failed to create GitHub repository. Please check your token permissions.',
        });
        return;
      }
      repoData = await createRes.json();
      // Brief delay to allow GitHub internal git reference initialization
      await new Promise((resolve) => setTimeout(resolve, 1500));
    } else if (checkRepoRes.ok) {
      repoData = await checkRepoRes.json();
    } else {
      const repoErr: any = await checkRepoRes.json().catch(() => ({}));
      res.status(checkRepoRes.status).json({
        error: repoErr.message || 'Failed to check repository status on GitHub',
      });
      return;
    }

    const targetBranch = (branch && branch.trim()) ? branch.trim() : (repoData.default_branch || 'main');

    // 3. Obtain latest commit SHA for the branch if it exists, or fallback to default branch
    let baseTreeSha: string | undefined;
    let parentCommitSha: string | undefined;
    let branchExists = false;

    const refRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/ref/heads/${targetBranch}`, { headers });
    if (refRes.ok) {
      const refData: any = await refRes.json();
      parentCommitSha = refData.object.sha;
      branchExists = true;

      const commitRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/commits/${parentCommitSha}`, { headers });
      if (commitRes.ok) {
        const commitData: any = await commitRes.json();
        baseTreeSha = commitData.tree.sha;
      }
    } else {
      // Branch doesn't exist yet, get head of default branch to branch off
      const defaultRefRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/ref/heads/${repoData.default_branch || 'main'}`, { headers });
      if (defaultRefRes.ok) {
        const defaultRefData: any = await defaultRefRes.json();
        parentCommitSha = defaultRefData.object.sha;
        const defaultCommitRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/commits/${parentCommitSha}`, { headers });
        if (defaultCommitRes.ok) {
          const defaultCommitData: any = await defaultCommitRes.json();
          baseTreeSha = defaultCommitData.tree.sha;
        }
      }
    }

    // 4. Create Git Blobs for all project files
    const treeItems: Array<{ path: string; mode: string; type: string; sha: string }> = [];

    for (const file of files) {
      const cleanPath = file.path.startsWith('/') ? file.path.slice(1) : file.path;
      const blobRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/blobs`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: Buffer.from(file.content || '').toString('base64'),
          encoding: 'base64',
        }),
      });

      if (blobRes.ok) {
        const blobData: any = await blobRes.json();
        treeItems.push({
          path: cleanPath,
          mode: '100644',
          type: 'blob',
          sha: blobData.sha,
        });
      } else {
        console.warn(`Failed to create blob for ${cleanPath}`);
      }
    }

    if (treeItems.length === 0) {
      res.status(400).json({ error: 'Could not upload any files to GitHub' });
      return;
    }

    // 5. Create Git Tree
    const treePayload: any = { tree: treeItems };
    if (baseTreeSha) {
      treePayload.base_tree = baseTreeSha;
    }

    const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/trees`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(treePayload),
    });

    if (!treeRes.ok) {
      const treeErr: any = await treeRes.json().catch(() => ({}));
      res.status(treeRes.status).json({
        error: treeErr.message || 'Failed to create Git tree on GitHub',
      });
      return;
    }

    const newTree: any = await treeRes.json();

    // 6. Create Git Commit
    const commitPayload: any = {
      message: commitMessage,
      tree: newTree.sha,
      parents: parentCommitSha ? [parentCommitSha] : [],
    };

    const commitRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/commits`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(commitPayload),
    });

    if (!commitRes.ok) {
      const commitErr: any = await commitRes.json().catch(() => ({}));
      res.status(commitRes.status).json({
        error: commitErr.message || 'Failed to create Git commit',
      });
      return;
    }

    const newCommit: any = await commitRes.json();

    // 7. Update or create branch reference
    const updateRefRes = branchExists
      ? await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/refs/heads/${targetBranch}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ sha: newCommit.sha, force: false }),
        })
      : await fetch(`https://api.github.com/repos/${owner}/${repoName}/git/refs`, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: `refs/heads/${targetBranch}`, sha: newCommit.sha }),
        });

    if (!updateRefRes.ok) {
      const refErr: any = await updateRefRes.json().catch(() => ({}));
      res.status(updateRefRes.status).json({
        error:
          refErr.message ||
          `Commit was created but branch "${targetBranch}" could not be updated. It may be protected.`,
      });
      return;
    }

    res.json({
      success: true,
      repoUrl: repoData.html_url,
      cloneUrl: repoData.clone_url,
      branch: targetBranch,
      commitSha: newCommit.sha,
      filesCount: treeItems.length,
      owner,
      repoName,
    });
  } catch (err: any) {
    console.error('GitHub push error:', err);
    console.error('[github] push failed:', err);
    res.status(500).json({ error: 'Server error pushing to GitHub' });
  }
});

// GitHub Actions APK Build Pipeline
const APK_WORKFLOW_FILE = 'devsync-apk.yml';
const APK_WORKFLOW_PATH = `.github/workflows/${APK_WORKFLOW_FILE}`;
const APK_WORKFLOW_YAML = `name: DevSync APK Build
on:
  workflow_dispatch:
jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
      - name: Set up Android SDK
        uses: android-actions/setup-android@v3
      - name: Build debug APK
        run: |
          set -e
          chmod +x ./gradlew 2>/dev/null || true
          if [ -f ./gradlew ]; then
            ./gradlew assembleDebug --stacktrace --no-daemon
          elif [ -f ./gradle/wrapper/gradle-wrapper.jar ]; then
            gradle wrapper --no-daemon
            ./gradlew assembleDebug --stacktrace --no-daemon
          else
            gradle assembleDebug --stacktrace --no-daemon
          fi
      - name: Upload APK artifact
        uses: actions/upload-artifact@v4
        with:
          name: app-debug-apk
          path: "**/build/outputs/apk/debug/*.apk"
          if-no-files-found: error
`;

function githubApiHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'DevSync-AI-Studio',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function isValidGithubName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 100 && /^[A-Za-z0-9_.-]+$/.test(value);
}

// Start (and if needed install) the GitHub Actions APK build workflow.
app.post('/api/github/apk-build', async (req, res) => {
  const { token, owner, repo, branch = 'main' } = req.body || {};
  if (!token || !isValidGithubName(owner) || !isValidGithubName(repo)) {
    res.status(400).json({ error: 'token, owner, and repo are required' });
    return;
  }
  const headers = githubApiHeaders(String(token));
  const ref = typeof branch === 'string' && branch.trim() ? branch.trim() : 'main';

  try {
    const checkRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${APK_WORKFLOW_PATH}?ref=${encodeURIComponent(ref)}`,
      { headers }
    );

    let workflowCreated = false;
    if (checkRes.status === 404) {
      const createRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${APK_WORKFLOW_PATH}`, {
        method: 'PUT',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'ci: add DevSync Android APK build workflow',
          content: Buffer.from(APK_WORKFLOW_YAML, 'utf8').toString('base64'),
          branch: ref,
        }),
      });
      if (!createRes.ok) {
        const err: any = await createRes.json().catch(() => ({}));
        const hint = createRes.status === 403 ? ' Ensure your token has the "repo" and "workflow" scopes.' : '';
        res.status(createRes.status).json({ error: (err.message || 'Could not add APK build workflow') + hint });
        return;
      }
      workflowCreated = true;
    } else if (!checkRes.ok) {
      const err: any = await checkRes.json().catch(() => ({}));
      res.status(checkRes.status).json({ error: err.message || 'Could not read repository contents' });
      return;
    }

    if (workflowCreated) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }

    let dispatchRes: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      dispatchRes = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${APK_WORKFLOW_FILE}/dispatches`,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref }),
        }
      );
      if (dispatchRes.ok) break;
      if (dispatchRes.status === 404 && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      break;
    }

    if (!dispatchRes || !dispatchRes.ok) {
      const err: any = await dispatchRes?.json().catch(() => ({}));
      const hint = dispatchRes?.status === 403 ? ' Ensure your token has the "repo" and "workflow" scopes.' : '';
      res.status(dispatchRes?.status || 502).json({ error: (err?.message || 'Could not start the APK build workflow') + hint });
      return;
    }

    res.json({
      ok: true,
      workflow: APK_WORKFLOW_FILE,
      branch: ref,
      workflowCreated,
      message: 'APK build queued on GitHub Actions.',
    });
  } catch (err: any) {
    console.error('[github] apk build start failed:', err);
    res.status(500).json({ error: 'Failed to start APK build' });
  }
});

// Poll the latest APK build run.
app.post('/api/github/apk-build/status', async (req, res) => {
  const { token, owner, repo } = req.body || {};
  if (!token || !isValidGithubName(owner) || !isValidGithubName(repo)) {
    res.status(400).json({ error: 'token, owner, and repo are required' });
    return;
  }
  try {
    const runsRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${APK_WORKFLOW_FILE}/runs?per_page=5`,
      { headers: githubApiHeaders(String(token)) }
    );
    if (!runsRes.ok) {
      const err: any = await runsRes.json().catch(() => ({}));
      res.status(runsRes.status).json({ error: err.message || 'Failed to fetch workflow runs' });
      return;
    }
    const data: any = await runsRes.json();
    const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    const run = runs[0];
    if (!run) {
      res.json({ status: 'none', conclusion: null, runId: null, htmlUrl: null, updatedAt: null });
      return;
    }
    res.json({
      status: run.status,
      conclusion: run.conclusion,
      runId: run.id,
      htmlUrl: run.html_url,
      headBranch: run.head_branch,
      createdAt: run.created_at,
      updatedAt: run.updated_at,
    });
  } catch (err: any) {
    console.error('[github] apk build status failed:', err);
    res.status(500).json({ error: 'Failed to fetch APK build status' });
  }
});

// Download the built APK from the latest workflow artifact.
app.post('/api/github/apk-build/artifact', async (req, res) => {
  const { token, owner, repo, runId } = req.body || {};
  if (!token || !isValidGithubName(owner) || !isValidGithubName(repo) || !runId) {
    res.status(400).json({ error: 'token, owner, repo, and runId are required' });
    return;
  }
  const headers = githubApiHeaders(String(token));
  try {
    const artifactsRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs/${encodeURIComponent(String(runId))}/artifacts`,
      { headers }
    );
    if (!artifactsRes.ok) {
      const err: any = await artifactsRes.json().catch(() => ({}));
      res.status(artifactsRes.status).json({ error: err.message || 'Failed to list build artifacts' });
      return;
    }
    const artifactsData: any = await artifactsRes.json();
    const artifacts = Array.isArray(artifactsData?.artifacts) ? artifactsData.artifacts : [];
    const artifact = artifacts.find((a: any) => /apk/i.test(String(a?.name || ''))) || artifacts[0];
    if (!artifact) {
      res.status(404).json({ error: 'No APK artifact found for this run. The build may have failed.' });
      return;
    }

    const downloadRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/artifacts/${artifact.id}/zip`,
      { headers, redirect: 'manual' }
    );

    let zipBuffer: Buffer | null = null;
    if (downloadRes.status >= 300 && downloadRes.status < 400) {
      const location = downloadRes.headers.get('location');
      if (!location) {
        res.status(502).json({ error: 'GitHub did not provide an artifact download URL' });
        return;
      }
      const blobRes = await fetch(location);
      if (!blobRes.ok) {
        res.status(502).json({ error: 'Failed to download the APK artifact from GitHub storage' });
        return;
      }
      zipBuffer = Buffer.from(await blobRes.arrayBuffer());
    } else if (downloadRes.ok) {
      zipBuffer = Buffer.from(await downloadRes.arrayBuffer());
    } else {
      const err: any = await downloadRes.json().catch(() => ({}));
      res.status(downloadRes.status).json({ error: err.message || 'Failed to download APK artifact' });
      return;
    }

    const zip = await JSZip.loadAsync(zipBuffer);
    const apkEntry = Object.keys(zip.files).find(
      (name) => name.toLowerCase().endsWith('.apk') && !zip.files[name].dir
    );
    if (!apkEntry) {
      res.status(404).json({ error: 'Build artifact did not contain an APK file.' });
      return;
    }
    const apkBuffer = await zip.files[apkEntry].async('nodebuffer');
    const fileName = (apkEntry.split('/').pop() || 'app-debug.apk').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(apkBuffer);
  } catch (err: any) {
    console.error('[github] apk artifact download failed:', err);
    res.status(500).json({ error: 'Failed to download APK artifact' });
  }
});

// Project Synchronization & Shared Library Endpoints
app.post('/api/projects/sync', asyncHandler(async (req, res) => {
  const { project } = req.body;
  const validationError = validateProjectPayload(project, 20 * 1024 * 1024, 3000);
  if (validationError) {
    res.status(400).json({ error: validationError });
    return;
  }
  await upsertProject(project as ProjectPayload, getSessionToken(req));
  res.json({ success: true, id: project.id, filesCount: project.files?.length || 0 });
}));

app.get('/api/projects/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const project = await getProject(id);
  if (!project) {
    res.status(404).json({ error: 'Project not found in shared cache' });
    return;
  }
  res.json({ project });
}));

// Mint a signed short-TTL access token for a project (owner only). Used by the
// Mobile AI Bridge to hand external contributors time-limited read access.
app.post('/api/projects/:id/access-token', rateLimit('project-token', 20, 60_000), asyncHandler(async (req, res) => {
  const { id } = req.params;
  const project = await getProject(id);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const ownerSession = await getProjectOwnerSession(id);
  const requester = getSessionToken(req);
  if (!ownerSession || ownerSession !== requester) {
    res.status(403).json({ error: 'Only the project owner can mint access tokens.' });
    return;
  }
  const ttlMs = Number(req.body?.ttlMs) || PROJECT_TOKEN_DEFAULT_TTL_MS;
  const token = createProjectToken(id, ttlMs);
  const boundedTtl = Math.min(Math.max(ttlMs, 60_000), PROJECT_TOKEN_MAX_TTL_MS);
  res.json({ token, expiresAt: Date.now() + boundedTtl });
}));

// Repository Share Code Endpoints
app.post('/api/projects/share', rateLimit('share-create', 6, 60 * 60 * 1000), asyncHandler(async (req, res) => {
  const { projectId, expiresInHours = 168, project: providedProject } = req.body || {}; // Default 7 days
  if (!projectId) {
    res.status(400).json({ error: 'Project ID is required' });
    return;
  }
  // P0 security: only the owner may share/overwrite a project (prevents cross-user poisoning).
  const requesterSession = getSessionToken(req);
  const existingOwner = await getProjectOwnerSession(projectId);
  if (existingOwner && existingOwner !== requesterSession) {
    res.status(403).json({ error: 'You do not own this project.' });
    return;
  }
  const sourceProject: ProjectPayload | null =
    (await getProject(projectId)) ||
    (providedProject && typeof providedProject === 'object' && providedProject.id === projectId
      ? (providedProject as ProjectPayload)
      : null);
  if (!sourceProject) {
    res.status(404).json({ error: 'Project not found. Sync the project first.' });
    return;
  }
  const validationError = validateProjectPayload(sourceProject);
  if (validationError) {
    res.status(413).json({ error: validationError });
    return;
  }
  if (providedProject && providedProject.id === projectId) {
    await upsertProject(providedProject as ProjectPayload, requesterSession);
  }

  const db = getDb();
  const safeHours = Math.min(Math.max(Number(expiresInHours) || 168, 1), 720);
  let shareCode = generateShareCode();
  // 12 chars from a 31-char alphabet: collisions are astronomically unlikely,
  // but check the DB anyway so a clash can never shadow another share.
  while (await getShare(shareCode)) {
    shareCode = generateShareCode();
  }
  const now = new Date();
  const expiresAt = new Date(now.getTime() + safeHours * 60 * 60 * 1000);

  // Only one active share code per repository: generating a new code revokes
  // the old one (soft delete — reads on a revoked code 404 exactly as before).
  await db
    .update(projectShares)
    .set({ revokedAt: now })
    .where(and(eq(projectShares.projectId, projectId), isNull(projectShares.revokedAt)));

  // Keep the table bounded: drop expired shares immediately and revoked ones a
  // week later (short audit trail). Replaces the old in-memory 1000-entry cap;
  // active shares are never auto-deleted, they simply expire.
  const revokedCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  await db
    .delete(projectShares)
    .where(
      or(
        lt(projectShares.expiresAt, now),
        and(isNotNull(projectShares.revokedAt), lt(projectShares.revokedAt, revokedCutoff)),
      ),
    );

  const { shareCode: _ignoredShareCode, ...projectSnapshot } = sourceProject as Record<string, unknown>;
  await db.insert(projectShares).values({
    code: shareCode,
    projectId,
    createdBySession: requesterSession,
    snapshot: projectSnapshot,
    createdAt: now,
    expiresAt,
  });

  const forwardedProto = (req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const protocol = forwardedProto || req.protocol;
  res.json({
    success: true,
    shareCode,
    shareUrl: `${protocol}://${req.get('host')}/import/${shareCode}`,
    expiresAt: expiresAt.getTime(),
    expiresInHours: safeHours,
    fileCount: (projectSnapshot.files as unknown[] | undefined)?.length || 0,
  });
}));

app.get('/api/projects/share/:shareCode', asyncHandler(async (req, res) => {
  const code = normalizeShareCode(req.params.shareCode);
  const shareData = await getShare(code);

  if (!shareData || shareData.revokedAt) {
    res.status(404).json({ error: 'Invalid or expired share code' });
    return;
  }

  if (shareData.expiresAt.getTime() <= Date.now()) {
    await getDb().update(projectShares).set({ revokedAt: new Date() }).where(eq(projectShares.code, code));
    res.status(410).json({ error: 'Share code has expired' });
    return;
  }

  const snapshot = shareData.snapshot as ProjectPayload;
  res.json({
    success: true,
    project: snapshot,
    shareCode: code,
    fileCount: snapshot.files?.length || 0,
    createdAt: toMillis(shareData.createdAt),
    expiresAt: toMillis(shareData.expiresAt),
  });
}));

app.post('/api/projects/import-share', asyncHandler(async (req, res) => {
  const code = normalizeShareCode(req.body?.shareCode);
  if (!code) {
    res.status(400).json({ error: 'Share code is required' });
    return;
  }

  const shareData = await getShare(code);
  if (!shareData || shareData.revokedAt) {
    res.status(404).json({ error: 'Invalid or expired share code' });
    return;
  }

  if (shareData.expiresAt.getTime() <= Date.now()) {
    await getDb().update(projectShares).set({ revokedAt: new Date() }).where(eq(projectShares.code, code));
    res.status(410).json({ error: 'Share code has expired' });
    return;
  }

  // Return the project for client to import
  const snapshot = shareData.snapshot as ProjectPayload;
  res.json({
    success: true,
    project: snapshot,
    shareCode: code,
    fileCount: snapshot.files?.length || 0,
  });
}));

app.delete('/api/projects/share/:shareCode', rateLimit('share-revoke', 20, 60 * 60 * 1000), asyncHandler(async (req, res) => {
  const code = normalizeShareCode(req.params.shareCode);
  const shareData = await getShare(code);
  if (!shareData || shareData.revokedAt) {
    res.status(404).json({ error: 'Share code not found or already revoked' });
    return;
  }
  await getDb().update(projectShares).set({ revokedAt: new Date() }).where(eq(projectShares.code, code));
  res.json({ success: true, shareCode: code, revoked: true });
}));

// Guest AI Patch Submissions API
app.post('/api/bridge/submit', asyncHandler(async (req, res) => {
  const { projectId, author, comment, filePath, newContent } = req.body || {};
  if (!projectId || !filePath || !newContent) {
    res.status(400).json({ error: 'Missing required submission fields' });
    return;
  }
  if (typeof newContent !== 'string' || newContent.length > 2_000_000) {
    res.status(413).json({ error: 'Submission content is too large (max 2 MB)' });
    return;
  }
  if (typeof filePath !== 'string' || filePath.length > 500) {
    res.status(400).json({ error: 'Invalid file path' });
    return;
  }

  const submission = {
    id: 'sub-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
    projectId,
    author: (author || 'External AI / Contributor').trim(),
    comment: (comment || 'Source code contribution').trim(),
    filePath,
    newContent,
    timestamp: Date.now(),
    submittedAt: Date.now(),
    status: 'pending' as const,
  };

  const pushResult = await pushGuestSubmission(projectId, {
    id: submission.id,
    author: submission.author,
    comment: submission.comment,
    filePath: submission.filePath,
    newContent: submission.newContent,
    status: submission.status,
  });
  if (!pushResult.ok) {
    res.status(pushResult.status || 400).json({ error: pushResult.error });
    return;
  }

  if (req.is('application/x-www-form-urlencoded')) {
    const token = String(req.query.token || req.body?.token || '');
    const suffix = token ? `&token=${encodeURIComponent(token)}` : '';
    res.redirect(303, `/library/${encodeURIComponent(projectId)}?submitted=1${suffix}`);
    return;
  }

  res.json({ success: true, submission });
}));

app.get('/api/bridge/submissions/:projectId', asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const submissions = await listGuestSubmissions(projectId);
  res.json({ submissions });
}));

app.delete('/api/bridge/submissions/:projectId/:submissionId', asyncHandler(async (req, res) => {
  const { projectId, submissionId } = req.params;
  await deleteGuestSubmission(projectId, submissionId);
  res.json({ success: true });
}));

// Plain Text / Markdown Raw Library endpoint for Claude, ChatGPT, and AI web crawlers
app.get(['/library/:id/raw', '/api/library/:id/raw', '/raw/:id', '/library/raw'], asyncHandler(async (req, res) => {
  const id = req.params.id;
  const project = id ? await getProject(id) : undefined;

  if (!project || !(await hasProjectAccess(req, id))) {
    res.status(404).type('text/plain').send('Not found.');
    return;
  }

  let output = `# ${project.name} (${(project.type || '').toUpperCase()})\n`;
  output += `Description: ${project.description || 'No description provided'}\n`;
  output += `Total Files: ${project.files?.length || 0}\n`;
  output += `Last Modified: ${new Date(project.updatedAt || Date.now()).toISOString()}\n\n`;
  output += `=====================================================\n`;
  output += `AI INSTRUCTIONS FOR EXTERNAL AGENTS (CLAUDE / CHATGPT):\n`;
  output += `1. Review the files and code structures below.\n`;
  output += `2. If you want to submit a code patch, generate updated code with exact file path.\n`;
  output += `=====================================================\n\n`;

  project.files?.forEach((file: ProjectFilePayload, index: number) => {
    output += `\n### FILE [${index + 1}/${project.files?.length}]: ${file.path}\n`;
    output += `Language: ${file.language || 'text'}\n`;
    output += `\`\`\`${file.language || ''}\n`;
    output += `${file.content}\n`;
    output += `\`\`\`\n`;
    output += `-----------------------------------------------------\n`;
  });

  res.type('text/plain; charset=utf-8').send(output);
}));

// Server-Rendered HTML Library View (Never shows white screen even without JavaScript)
app.get(['/library', '/library/:id'], asyncHandler(async (req, res) => {
  const id = req.params.id;
  const project = id ? await getProject(id) : undefined;

  if (!project || !(await hasProjectAccess(req, id))) {
    res.status(404).type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DevSync - Repository Library</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #020617; color: #f8fafc; margin: 0; padding: 2rem; display: flex; align-items: center; justify-content: center; min-height: 80vh; }
    .card { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 2rem; max-width: 550px; text-align: center; }
    h1 { font-size: 1.25rem; color: #818cf8; margin-bottom: 0.5rem; }
    p { font-size: 0.9rem; color: #94a3b8; line-height: 1.5; }
    a { display: inline-block; margin-top: 1.5rem; padding: 0.6rem 1.2rem; background: #4f46e5; color: white; text-decoration: none; border-radius: 8px; font-size: 0.85rem; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>DevSync Repository Library</h1>
    <p>No project repository is loaded yet in the active session. Please open the main workspace to initialize or select a project.</p>
    <a href="/">Open DevSync Workspace</a>
  </div>
</body>
</html>`);
    return;
  }

  // Generate clean server-side rendered HTML
  const filesListHtml = (project.files || [])
    .map(
      (f: any, i: number) => `
    <div style="margin-bottom: 1.5rem; border: 1px solid #1e293b; border-radius: 8px; overflow: hidden; background: #090d16;">
      <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.6rem 1rem; background: #0f172a; border-bottom: 1px solid #1e293b;">
        <span style="font-family: monospace; font-size: 0.85rem; color: #38bdf8; font-weight: 600;">📁 ${escapeHtml(f.path)}</span>
        <span style="font-size: 0.75rem; text-transform: uppercase; background: #1e293b; padding: 0.2rem 0.5rem; border-radius: 4px; color: #94a3b8;">${f.language || 'text'}</span>
      </div>
      <pre style="margin: 0; padding: 1rem; overflow-x: auto; font-family: monospace; font-size: 0.8rem; line-height: 1.5; color: #a7f3d0; background: #020617;"><code>${escapeHtml(f.content)}</code></pre>
    </div>`
    )
    .join('\n');

  const filesOptionsHtml = (project.files || [])
    .map((f: any) => `<option value="${escapeHtml(f.path)}">${escapeHtml(f.path)}</option>`)
    .join('\n');

  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(project.name ?? '')} - Code Library & AI Bridge</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #020617; color: #f1f5f9; margin: 0; padding: 1.5rem; }
    .container { max-width: 960px; margin: 0 auto; }
    .header { background: #0f172a; border: 1px solid #1e293b; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.5rem; }
    .badge { display: inline-block; font-size: 0.75rem; font-weight: 600; padding: 0.2rem 0.6rem; border-radius: 9999px; background: #064e3b; color: #34d399; border: 1px solid #059669; }
    h1 { font-size: 1.4rem; margin: 0.5rem 0 0.25rem; color: #f8fafc; }
    .desc { color: #94a3b8; font-size: 0.875rem; margin: 0; }
    .links-bar { margin-top: 1rem; display: flex; gap: 0.75rem; flex-wrap: wrap; }
    .btn { display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.5rem 0.9rem; border-radius: 6px; font-size: 0.8rem; font-weight: 600; text-decoration: none; cursor: pointer; border: none; }
    .btn-primary { background: #4f46e5; color: white; }
    .btn-secondary { background: #1e293b; color: #e2e8f0; border: 1px solid #334155; }
    .btn-success { background: #059669; color: white; }
    .form-card { background: #0f172a; border: 1px solid #334155; border-radius: 12px; padding: 1.5rem; margin-bottom: 2rem; }
    .form-group { margin-bottom: 1rem; }
    label { display: block; font-size: 0.8rem; font-weight: 600; color: #cbd5e1; margin-bottom: 0.35rem; }
    input, select, textarea { width: 100%; padding: 0.6rem; background: #020617; border: 1px solid #334155; border-radius: 6px; color: #f8fafc; font-family: inherit; font-size: 0.85rem; }
    textarea { font-family: monospace; }
    .section-title { font-size: 1.1rem; color: #e2e8f0; margin: 1.5rem 0 1rem; display: flex; align-items: center; justify-content: space-between; }
  </style>
</head>
<body>
  <div class="container">
    
    <div class="header">
      <span class="badge">${escapeHtml((project.type || '').toUpperCase())}</span>
      <h1>${escapeHtml(project.name ?? '')}</h1>
      <p class="desc">${escapeHtml(project.description || 'Android & Web Code Repository')}</p>

      <div class="links-bar">
        <a href="/" class="btn btn-primary">⚡ Open Interactive Studio</a>
        <a href="/library/${escapeHtml(project.id)}/raw" target="_blank" class="btn btn-secondary">📄 View Raw Markdown / Crawler Text</a>
      </div>
    </div>

    <!-- Direct Code Patch Form for External Mobile AIs & Users -->
    <div class="form-card">
      <h3 style="margin-top:0; color:#38bdf8; font-size: 1rem;">🤖 Submit Code Patch / External AI Advice</h3>
      <p style="font-size: 0.8rem; color: #94a3b8; margin-bottom: 1rem;">If you or Claude/ChatGPT generated a code fix, submit it directly to the studio project here:</p>
      
      <form action="/api/bridge/submit" method="POST" id="patchForm">
        <input type="hidden" name="projectId" value="${escapeHtml(project.id)}">
        
        <div class="form-group">
          <label>Target File to Edit:</label>
          <select name="filePath" required>
            ${filesOptionsHtml}
          </select>
        </div>

        <div class="form-group">
          <label>Author / AI Name:</label>
          <input type="text" name="author" value="Claude (Mobile)" placeholder="e.g. Claude 3.5 Sonnet / ChatGPT" required>
        </div>

        <div class="form-group">
          <label>Summary of Changes / Advice:</label>
          <input type="text" name="comment" placeholder="e.g. Added null safety and resolved Compose state glitch" required>
        </div>

        <div class="form-group">
          <label>Updated Code:</label>
          <textarea name="newContent" rows="10" placeholder="Paste full source code here..." required></textarea>
        </div>

        <button type="submit" class="btn btn-success" style="width: 100%; justify-content: center; padding: 0.75rem;">
          🚀 Submit Patch to Main Project Workspace
        </button>
      </form>
    </div>

    <!-- All Repository Files -->
    <div class="section-title">
      <span>📂 Project Repository Files (${project.files?.length || 0})</span>
      <a href="/library/${escapeHtml(project.id)}/raw" style="font-size: 0.8rem; color: #818cf8; text-decoration: none;">Raw Text Format ↗</a>
    </div>

    ${filesListHtml}

  </div>
</body>
</html>`);
}));

function escapeHtml(str: string): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Active E2B Sandbox micro-VM tracking
const activeE2BSandboxes: Record<string, any> = {};

// E2B Sandbox Endpoints
app.get('/api/e2b/status', (req, res) => {
  res.json({
    hasApiKey: Boolean(String(req.header('x-e2b-api-key') || '').trim()),
    activeCount: Object.keys(activeE2BSandboxes).length,
  });
});

app.post('/api/e2b/spawn', async (req, res, next) => {
  try {
    const apiKey = String(req.header('x-e2b-api-key') || '').trim();
    if (!apiKey) {
      res.status(401).json({
        error: 'E2B API key not configured. Open Settings and add your own E2B key.',
        hasApiKey: false,
      });
      return;
    }

    const { project } = req.body;
    if (!project || !project.files) {
      res.status(400).json({ error: 'Project data is required' });
      return;
    }

    // Lazy load @e2b/code-interpreter
    const { Sandbox } = await import('@e2b/code-interpreter');
    const sandbox = await Sandbox.create({
      apiKey,
      timeoutMs: 600000, // 10 minutes live session
    });

    // Write all project files to the E2B Cloud Micro-VM
    for (const file of project.files) {
      try {
        await sandbox.files.write(file.path, file.content);
      } catch (writeErr) {
        console.warn(`[E2B] Warning: file write skipped for ${file.path}:`, writeErr);
      }
    }

    // Write a robust Python REST API server with full CORS, GET (read file / tree), PUT/POST (write/edit file), DELETE, and JSON endpoints
    const apiServerScript = `
import http.server
import socketserver
import os
import json
import urllib.parse

PORT = 8080

class RestFileHandler(http.server.BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With')

    def do_OPTIONS(self):
        self.send_response(200)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip('/')
        
        # Root health / file tree overview
        if not path or path == 'api/tree' or path == 'tree':
            files_list = []
            for root, dirs, files in os.walk('.'):
                if '.git' in root or '__pycache__' in root or '.cache' in root:
                    continue
                for f in files:
                    if f == 'server.py':
                        continue
                    full_p = os.path.relpath(os.path.join(root, f), '.')
                    files_list.append(full_p)
            
            res_data = {
                "status": "ready",
                "message": "E2B REST File API Active with Read (GET) & Write (PUT/POST)",
                "totalFiles": len(files_list),
                "files": sorted(files_list),
                "instructions": "Use GET /<filepath> to read. Use PUT /<filepath> or POST /<filepath> with body to write/edit."
            }
            body = json.dumps(res_data, indent=2).encode('utf-8')
            self.send_response(200)
            self._send_cors_headers()
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        # Check if requested path is a real file
        clean_path = os.path.normpath(path)
        if clean_path.startswith('..'):
            self.send_error(403, "Access Denied")
            return

        if os.path.isfile(clean_path):
            try:
                with open(clean_path, 'rb') as f:
                    content = f.read()
                self.send_response(200)
                self._send_cors_headers()
                
                # Content type guessing
                if clean_path.endswith('.json'):
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                elif clean_path.endswith('.html'):
                    self.send_header('Content-Type', 'text/html; charset=utf-8')
                elif clean_path.endswith('.md') or clean_path.endswith('.txt'):
                    self.send_header('Content-Type', 'text/plain; charset=utf-8')
                elif clean_path.endswith('.kt') or clean_path.endswith('.java') or clean_path.endswith('.ts') or clean_path.endswith('.tsx') or clean_path.endswith('.js') or clean_path.endswith('.gradle') or clean_path.endswith('.xml'):
                    self.send_header('Content-Type', 'text/plain; charset=utf-8')
                else:
                    self.send_header('Content-Type', 'application/octet-stream')
                
                self.send_header('Content-Length', str(len(content)))
                self.end_headers()
                self.wfile.write(content)
                return
            except Exception as e:
                self.send_error(500, f"Error reading file: {str(e)}")
                return
        elif os.path.isdir(clean_path):
            # Return list of files in directory
            dir_files = [os.path.join(clean_path, f) for f in os.listdir(clean_path)]
            body = json.dumps({"directory": clean_path, "contents": dir_files}, indent=2).encode('utf-8')
            self.send_response(200)
            self._send_cors_headers()
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        else:
            self.send_error(404, f"File '{clean_path}' not found")
            return

    def do_PUT(self):
        self._handle_write()

    def do_POST(self):
        self._handle_write()

    def _handle_write(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip('/')
        if not path:
            self.send_error(400, "File path is required in URL, e.g. PUT /src/index.ts")
            return

        clean_path = os.path.normpath(path)
        if clean_path.startswith('..'):
            self.send_error(403, "Access Denied")
            return

        content_len = int(self.headers.get('Content-Length', 0))
        if content_len == 0:
            post_body = b""
        else:
            post_body = self.rfile.read(content_len)

        # Check if JSON payload with 'content' or direct text
        content_to_write = post_body
        content_type = self.headers.get('Content-Type', '')
        if 'application/json' in content_type:
            try:
                json_data = json.loads(post_body.decode('utf-8'))
                if 'content' in json_data and isinstance(json_data['content'], str):
                    content_to_write = json_data['content'].encode('utf-8')
            except Exception:
                pass

        try:
            os.makedirs(os.path.dirname(clean_path), exist_ok=True) if os.path.dirname(clean_path) else None
            with open(clean_path, 'wb') as f:
                f.write(content_to_write)

            res = {
                "success": True,
                "action": "saved",
                "path": clean_path,
                "bytesWritten": len(content_to_write),
                "message": f"File '{clean_path}' saved successfully."
            }
            body = json.dumps(res, indent=2).encode('utf-8')
            self.send_response(200)
            self._send_cors_headers()
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except Exception as e:
            self.send_error(500, f"Failed to write file: {str(e)}")

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path).lstrip('/')
        clean_path = os.path.normpath(path)
        if clean_path.startswith('..'):
            self.send_error(403, "Access Denied")
            return

        if os.path.exists(clean_path):
            try:
                if os.path.isfile(clean_path):
                    os.remove(clean_path)
                elif os.path.isdir(clean_path):
                    import shutil
                    shutil.rmtree(clean_path)
                res = {"success": True, "action": "deleted", "path": clean_path}
                body = json.dumps(res).encode('utf-8')
                self.send_response(200)
                self._send_cors_headers()
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception as e:
                self.send_error(500, f"Failed to delete: {str(e)}")
        else:
            self.send_error(404, f"File '{clean_path}' not found")

class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True

with ThreadingHTTPServer(("", PORT), RestFileHandler) as httpd:
    print(f"E2B Read/Write REST API Server running on port {PORT}")
    httpd.serve_forever()
`;

    // Write server.py to Sandbox
    try {
      await sandbox.files.write('server.py', apiServerScript);
    } catch (e) {
      console.warn('[E2B] server.py write warning:', e);
    }

    // Kill any older process on port 8080 and launch the new REST API server in background
    try {
      await sandbox.commands.run('fuser -k 8080/tcp || true');
      await sandbox.commands.run('nohup python3 server.py > /tmp/server.log 2>&1 &', { background: true });
    } catch {
      // background task started
    }

    const sandboxId = sandbox.sandboxId;
    let publicHost = '';
    try {
      publicHost = (sandbox as any).getHost?.(8080) || (sandbox as any).getHostname?.(8080) || `${sandboxId}.e2b.dev`;
    } catch {
      publicHost = `${sandboxId}.e2b.dev`;
    }

    activeE2BSandboxes[project.id] = {
      sandbox,
      sandboxId,
      publicHost,
      spawnedAt: Date.now(),
      filesCount: project.files.length,
      ownerSession: getSessionToken(req),
    };

    res.json({
      success: true,
      sandboxId,
      publicUrl: publicHost.startsWith('http') ? publicHost : `https://${publicHost}`,
      filesCount: project.files.length,
      message: 'E2B Cloud Micro-VM REST API running! Full GET (read) and PUT (write/edit) enabled with CORS.',
    });
  } catch (err: any) {
    console.error('E2B Sandbox Spawn Error:', err);
    next(err);
  }
});

// Pull edited files back from E2B Sandbox into DevSync Workspace
app.post('/api/e2b/pull-changes', async (req, res, next) => {
  try {
    const { projectId } = req.body;
    const instance = activeE2BSandboxes[projectId];
    const ownerSession = getSessionToken(req);
    if (!instance || !instance.sandbox || instance.ownerSession !== ownerSession) {
      res.status(404).json({ error: 'Active E2B Sandbox not found. Please spawn one first.' });
      return;
    }

    // Find all files in sandbox excluding server.py and hidden dirs
    const findRes = await instance.sandbox.commands.run("find . -type f -not -path '*/.*' -not -name 'server.py' -not -name '*.pyc'");
    const rawPaths = (findRes.stdout || '').split('\n').map((p: string) => p.trim()).filter((p: string) => p && p !== './server.py');

    const files: Array<{
      id: string;
      name: string;
      path: string;
      content: string;
      language: string;
      lastModified: number;
    }> = [];

    for (const rawPath of rawPaths) {
      const cleanPath = rawPath.replace(/^\.\//, '');
      try {
        const content = await instance.sandbox.files.read(cleanPath);
        const fileName = cleanPath.split('/').pop() || cleanPath;

        let language = 'text';
        if (fileName.endsWith('.kt')) language = 'kotlin';
        else if (fileName.endsWith('.java')) language = 'java';
        else if (fileName.endsWith('.xml')) language = 'xml';
        else if (fileName.endsWith('.gradle') || fileName.endsWith('.kts')) language = 'groovy';
        else if (fileName.endsWith('.ts') || fileName.endsWith('.tsx')) language = 'typescript';
        else if (fileName.endsWith('.js') || fileName.endsWith('.jsx')) language = 'javascript';
        else if (fileName.endsWith('.json')) language = 'json';
        else if (fileName.endsWith('.md')) language = 'markdown';

        files.push({
          id: 'e2b-file-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6),
          name: fileName,
          path: cleanPath,
          content,
          language,
          lastModified: Date.now(),
        });
      } catch (readErr) {
        console.warn(`[E2B] Could not read file ${cleanPath}:`, readErr);
      }
    }

    res.json({
      success: true,
      files,
      filesCount: files.length,
      pulledAt: Date.now(),
    });
  } catch (err: any) {
    console.error('E2B pull-changes error:', err);
    next(err);
  }
});

app.post('/api/e2b/execute', async (req, res, next) => {
  try {
    const { projectId, command } = req.body || {};
    if (typeof projectId !== 'string' || !projectId) {
      res.status(400).json({ error: 'projectId is required' });
      return;
    }
    if (typeof command !== 'string' || !command.trim() || command.length > 5000) {
      res.status(400).json({ error: 'command must be a non-empty string (max 5000 chars)' });
      return;
    }
    const instance = activeE2BSandboxes[projectId];
    const ownerSession = getSessionToken(req);
    if (!instance || !instance.sandbox || instance.ownerSession !== ownerSession) {
      res.status(404).json({ error: 'Active E2B Sandbox not found. Please spawn one first.' });
      return;
    }

    const result = await instance.sandbox.commands.run(command);
    res.json({
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
    });
  } catch (err: any) {
    console.error('E2B execute error:', err);
    next(err);
  }
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: `Unknown API route: ${req.method} ${req.originalUrl}` });
});

// Central error handler: log the real error server-side, return a generic message
// so internal hostnames/paths/stack details never reach the client. PublicError
// carries a developer-authored, client-safe message and status.
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[server error]', req.method, req.originalUrl, err);
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof PublicError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: 'Internal server error' });
});

// Start the server with Vite middleware or static serving
async function startServer() {
  const guards = runDeployGuards();
  for (const warning of guards.warnings) {
    console.warn(`[devsync] ${warning}`);
  }
  if (!guards.ok) {
    for (const error of guards.errors) {
      console.error(`[devsync] ${error}`);
    }
    process.exit(1);
  }

  // P1a bootstrap: durable token secret, one-shot share-store migration and
  // expired-session pruning. Fail fast if the database is unreachable — a
  // silent in-memory fallback would mean silent data loss.
  try {
    await initProjectTokenSecret();
    await migrateShareStoreFile();
    const pruned = await pruneExpiredSessions();
    if (pruned > 0) console.log(`[devsync] pruned ${pruned} expired session(s)`);
    startSessionPruning();
  } catch (err) {
    console.error('[devsync] database bootstrap failed:', err);
    process.exit(1);
  }

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: ['.e2b.app', '.agent37.app', '.on.boat.dev'],
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
