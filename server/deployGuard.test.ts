import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { validateRuntimeEnv, assertClientBuildExists, runDeployGuards } from './deployGuard';

// P1a made DATABASE_URL mandatory (fail-fast, no silent in-memory fallback).
const TEST_DB_URL = 'postgresql://user:pass@localhost:5432/devsync_test';

function withTempDir<T>(run: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devsync-guard-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('validateRuntimeEnv', () => {
  it('accepts a missing PORT by falling back to 3000', () => {
    const result = validateRuntimeEnv({ DATABASE_URL: TEST_DB_URL });
    expect(result.ok).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it('accepts ports across the valid range', () => {
    for (const port of ['1', '3000', '65535']) {
      expect(validateRuntimeEnv({ PORT: port, DATABASE_URL: TEST_DB_URL }).ok).toBe(true);
    }
  });

  it('rejects non-numeric, fractional and out-of-range ports', () => {
    for (const port of ['abc', '', '0', '-1', '70000', '3000.5']) {
      const result = validateRuntimeEnv({ PORT: port, DATABASE_URL: TEST_DB_URL });
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toMatch(/PORT/);
    }
  });

  it('warns on an unexpected NODE_ENV without blocking startup', () => {
    const result = validateRuntimeEnv({ NODE_ENV: 'staging', DATABASE_URL: TEST_DB_URL });
    expect(result.ok).toBe(true);
    expect(result.warnings.join(' ')).toMatch(/NODE_ENV/);
  });

  it('stays quiet for the known NODE_ENV values', () => {
    for (const nodeEnv of ['production', 'development', 'test']) {
      expect(validateRuntimeEnv({ NODE_ENV: nodeEnv, DATABASE_URL: TEST_DB_URL }).warnings).toHaveLength(0);
    }
  });

  it('rejects a missing or blank DATABASE_URL (P1a requires PostgreSQL)', () => {
    for (const env of [{}, { DATABASE_URL: '' }, { DATABASE_URL: '   ' }]) {
      const result = validateRuntimeEnv(env);
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toMatch(/DATABASE_URL/);
    }
  });
});

describe('assertClientBuildExists', () => {
  it('passes when dist/index.html is present', () => {
    withTempDir((dir) => {
      fs.mkdirSync(path.join(dir, 'dist'));
      fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<html></html>');
      expect(assertClientBuildExists(dir)).toBeNull();
    });
  });

  it('fails with an actionable message when the client build is missing', () => {
    withTempDir((dir) => {
      const message = assertClientBuildExists(dir);
      expect(message).toMatch(/bun run build/);
      expect(message).toMatch(/index\.html/);
    });
  });

  it('does not treat an empty dist/ as a build', () => {
    withTempDir((dir) => {
      fs.mkdirSync(path.join(dir, 'dist'));
      expect(assertClientBuildExists(dir)).not.toBeNull();
    });
  });
});

describe('runDeployGuards', () => {
  it('skips the client build check outside production', () => {
    withTempDir((dir) => {
      const result = runDeployGuards(dir, { NODE_ENV: 'development', DATABASE_URL: TEST_DB_URL });
      expect(result.ok).toBe(true);
    });
  });

  it('fails in production when the client build is missing', () => {
    withTempDir((dir) => {
      const result = runDeployGuards(dir, { NODE_ENV: 'production', DATABASE_URL: TEST_DB_URL });
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toMatch(/bun run build/);
    });
  });

  it('passes in production once the client build exists', () => {
    withTempDir((dir) => {
      fs.mkdirSync(path.join(dir, 'dist'));
      fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<html></html>');
      expect(runDeployGuards(dir, { NODE_ENV: 'production', DATABASE_URL: TEST_DB_URL }).ok).toBe(true);
    });
  });

  it('surfaces env errors alongside build errors', () => {
    withTempDir((dir) => {
      const result = runDeployGuards(dir, { NODE_ENV: 'production', PORT: 'nope', DATABASE_URL: TEST_DB_URL });
      expect(result.ok).toBe(false);
      expect(result.errors).toHaveLength(2);
    });
  });

  it('fails when DATABASE_URL is missing even with a valid build', () => {
    withTempDir((dir) => {
      fs.mkdirSync(path.join(dir, 'dist'));
      fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<html></html>');
      const result = runDeployGuards(dir, { NODE_ENV: 'production' });
      expect(result.ok).toBe(false);
      expect(result.errors.join(' ')).toMatch(/DATABASE_URL/);
    });
  });
});