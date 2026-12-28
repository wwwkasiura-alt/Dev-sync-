import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();

// User code must only ever run inside E2B cloud sandboxes. A host execution
// path was removed during P0 hardening and must never come back: it is RCE
// reborn, and no amount of input validation makes it safe.
const SERVER_SOURCES = [
  'server.ts',
  'server/security.ts',
  'server/ssrf.ts',
  'server/sandboxRunner.ts',
  'server/languageMatrix.ts',
  'server/deployGuard.ts',
  'server/db/client.ts',
  'server/db/schema.ts',
];

const FORBIDDEN: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /['"](?:node:)?child_process['"]/, label: 'child_process import' },
  { pattern: /\bexecSync\s*\(/, label: 'execSync() call' },
  { pattern: /\bspawnSync\s*\(/, label: 'spawnSync() call' },
  { pattern: /\bexecFileSync\s*\(/, label: 'execFileSync() call' },
  { pattern: /\bexecFile\s*\(/, label: 'execFile() call' },
];

function readSources(): Array<{ file: string; contents: string }> {
  return SERVER_SOURCES.map((relative) => {
    const absolute = path.join(ROOT, relative);
    expect(fs.existsSync(absolute), `expected server source ${relative} to exist`).toBe(true);
    return { file: relative, contents: fs.readFileSync(absolute, 'utf8') };
  });
}

describe('no host code execution', () => {
  it('scans a non-empty set of server sources', () => {
    expect(readSources().length).toBe(SERVER_SOURCES.length);
  });

  it('never imports child_process or calls a host exec primitive', () => {
    const offenders: string[] = [];

    for (const { file, contents } of readSources()) {
      for (const { pattern, label } of FORBIDDEN) {
        if (pattern.test(contents)) offenders.push(`${file}: ${label}`);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('keeps the E2B-only execution note in the sandbox runner', () => {
    const contents = fs.readFileSync(path.join(ROOT, 'server/sandboxRunner.ts'), 'utf8');
    expect(contents).toMatch(/E2B/);
    expect(contents.toLowerCase()).toMatch(/no fallback|never re-add/);
  });
});