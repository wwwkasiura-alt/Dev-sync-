import fs from 'fs';
import path from 'path';

export interface GuardResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const VALID_NODE_ENVS = new Set(['production', 'development', 'test']);

/**
 * Validates the environment the server is about to start with. Errors are
 * fatal (the process should not listen); warnings are advisory.
 */
export function validateRuntimeEnv(env: NodeJS.ProcessEnv = process.env): GuardResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const rawPort = env.PORT;
  const port = Number(rawPort ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push(
      `PORT must be an integer between 1 and 65535 (received ${JSON.stringify(rawPort)}).`,
    );
  }

  const nodeEnv = env.NODE_ENV;
  if (nodeEnv !== undefined && !VALID_NODE_ENVS.has(nodeEnv)) {
    warnings.push(
      `NODE_ENV is "${nodeEnv}", which is not one of production/development/test. ` +
        'Anything other than "production" runs the Vite dev middleware.',
    );
  }

  // Since P1a, sessions, projects, shares and submissions live in PostgreSQL.
  // Starting without a database would mean silent data loss, so refuse to boot.
  if (!env.DATABASE_URL || !env.DATABASE_URL.trim()) {
    errors.push(
      'DATABASE_URL is required. Since P1a the server stores sessions, projects, ' +
        'shares and submissions in PostgreSQL (Neon); set DATABASE_URL in .env.',
    );
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Production serves the client from dist/. Without it the server would start,
 * accept traffic and 404 every page, so fail before listening instead.
 * Returns an error message, or null when the build is present.
 */
export function assertClientBuildExists(cwd: string = process.cwd()): string | null {
  const indexPath = path.join(cwd, 'dist', 'index.html');
  if (fs.existsSync(indexPath)) return null;
  return `Production mode requires a built client but ${indexPath} is missing. Run "bun run build" first.`;
}

/**
 * Runs every startup check. Callers decide how to surface the result.
 */
export function runDeployGuards(
  cwd: string = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): GuardResult {
  const result = validateRuntimeEnv(env);
  const errors = [...result.errors];
  const warnings = [...result.warnings];

  if ((env.NODE_ENV ?? '') === 'production') {
    const buildError = assertClientBuildExists(cwd);
    if (buildError) errors.push(buildError);
  }

  return { ok: errors.length === 0, errors, warnings };
}