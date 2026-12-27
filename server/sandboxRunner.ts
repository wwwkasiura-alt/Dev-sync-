import crypto from 'crypto';
import path from 'path';
import { PublicError } from './security.js';

// P0 security: user code runs ONLY inside E2B cloud sandboxes. There is no
// host execution path and no fallback: if the sandbox cannot be created or the
// E2B key is missing, we throw a generic PublicError (503). Never re-add a
// host-exec fallback — that would be RCE reborn.

export interface SandboxExecutionResponse {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionTimeMs: number;
  language: string;
  status: 'success' | 'error' | 'timeout';
  isWebPreview?: boolean;
}

const SANDBOX_TTL_MS = 5 * 60 * 1000;
const SANDBOX_LIFETIME_MS = 10 * 60 * 1000;
const MAX_OUTPUT_CHARS = 500_000;

interface EphemeralSandbox {
  sandbox: any;
  apiKeyHash: string;
  lastUsed: number;
}

// Ephemeral sandboxes are cached per owner session (item-1a ownership pattern):
// reuse only when the session AND the API-key hash match, so one user can never
// land in another user's sandbox.
const ephemeralSandboxes = new Map<string, EphemeralSandbox>();

function hashApiKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey).digest('hex');
}

export function normalizeLanguage(lang: string, filePath?: string): string {
  if (filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.py') return 'python';
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return 'javascript';
    if (ext === '.ts' || ext === '.tsx') return 'typescript';
    if (ext === '.sh' || ext === '.bash') return 'bash';
    if (ext === '.sql') return 'sql';
    if (ext === '.c' || ext === '.h') return 'c';
    if (ext === '.cpp' || ext === '.cc' || ext === '.cxx' || ext === '.hpp') return 'cpp';
    if (ext === '.java') return 'java';
    if (ext === '.rs') return 'rust';
    if (ext === '.go') return 'go';
    if (ext === '.html' || ext === '.htm') return 'html';
    if (ext === '.kt' || ext === '.kts') return 'kotlin';
    if (ext === '.json') return 'json';
  }

  const clean = (lang || '').toLowerCase().trim();
  if (['python', 'python3', 'py'].includes(clean)) return 'python';
  if (['javascript', 'js', 'node', 'nodejs'].includes(clean)) return 'javascript';
  if (['typescript', 'ts', 'tsx'].includes(clean)) return 'typescript';
  if (['bash', 'sh', 'shell', 'zsh'].includes(clean)) return 'bash';
  if (['sql', 'sqlite', 'sqlite3', 'psql'].includes(clean)) return 'sql';
  if (['c'].includes(clean)) return 'c';
  if (['cpp', 'c++', 'cxx'].includes(clean)) return 'cpp';
  if (['java'].includes(clean)) return 'java';
  if (['rust', 'rs'].includes(clean)) return 'rust';
  if (['go', 'golang'].includes(clean)) return 'go';
  if (['html', 'htm', 'web', 'css'].includes(clean)) return 'html';
  if (['kotlin', 'kt', 'kts'].includes(clean)) return 'kotlin';
  return clean || 'text';
}

async function getEphemeralSandbox(ownerSession: string, apiKey: string): Promise<any> {
  const hash = hashApiKey(apiKey);
  const now = Date.now();
  const existing = ephemeralSandboxes.get(ownerSession);

  if (existing && existing.apiKeyHash === hash && now - existing.lastUsed < SANDBOX_TTL_MS) {
    existing.lastUsed = now;
    return existing.sandbox;
  }

  if (existing) {
    ephemeralSandboxes.delete(ownerSession);
    try {
      await existing.sandbox.kill();
    } catch {
      // sandbox already gone; nothing to clean up
    }
  }

  const { Sandbox } = await import('@e2b/code-interpreter');
  let sandbox: any;
  try {
    sandbox = await Sandbox.create({ apiKey, timeoutMs: SANDBOX_LIFETIME_MS });
  } catch {
    // No fallback to host execution, ever. Generic message only.
    throw new PublicError(503, 'Sandbox not configured');
  }

  ephemeralSandboxes.set(ownerSession, { sandbox, apiKeyHash: hash, lastUsed: now });
  return sandbox;
}

const SQL_RUNNER = `import sqlite3
import sys

sql_script = open(sys.argv[1]).read()

try:
    conn = sqlite3.connect(":memory:")
    cursor = conn.cursor()
    statements = [s.strip() for s in sql_script.split(';') if s.strip()]
    for stmt in statements:
        print(f"--> EXECUTING: {stmt[:60]}...")
        cursor.execute(stmt)
        if cursor.description:
            cols = [col[0] for col in cursor.description]
            rows = cursor.fetchall()
            col_widths = [max(len(str(col)), max([len(str(r[i])) for r in rows], default=0)) for i in range(len(cols))]
            header = " | ".join(f"{cols[i]:<{col_widths[i]}}" for i in range(len(cols)))
            divider = "-+-".join("-" * w for w in col_widths)
            print(header)
            print(divider)
            for row in rows:
                print(" | ".join(f"{str(row[i]):<{col_widths[i]}}" for i in range(len(cols))))
            print(f"({len(rows)} row{'s' if len(rows) != 1 else ''} returned)\\n")
        else:
            conn.commit()
            print(f"Query OK, {cursor.rowcount if cursor.rowcount >= 0 else 0} rows affected\\n")
    conn.close()
    print("Database session completed successfully.")
except Exception as e:
    print(f"SQL Execution Error: {e}", file=sys.stderr)
    sys.exit(1)
`;

interface RunPlan {
  srcName: string;
  command: string;
}

// Commands are fixed strings built from server-controlled paths only. User code
// is written to files and never interpolated into the command line.
function buildRunPlan(lang: string, runDir: string): RunPlan {
  const src = `${runDir}/src`;
  const bin = `${runDir}/bin`;
  const stdin = `${runDir}/stdin.txt`;
  switch (lang) {
    case 'python':
      return { srcName: 'main.py', command: `python3 ${src}.py < ${stdin}` };
    case 'javascript':
      return { srcName: 'main.js', command: `node ${src}.js < ${stdin}` };
    case 'typescript':
      return { srcName: 'main.ts', command: `npx -y tsx ${src}.ts < ${stdin}` };
    case 'bash':
      return { srcName: 'main.sh', command: `bash ${src}.sh < ${stdin}` };
    case 'c':
      return { srcName: 'main.c', command: `gcc -O2 ${src}.c -o ${bin} && ${bin} < ${stdin}` };
    case 'cpp':
      return { srcName: 'main.cpp', command: `g++ -O2 ${src}.cpp -o ${bin} && ${bin} < ${stdin}` };
    case 'java':
      return { srcName: 'Main.java', command: `javac ${runDir}/Main.java && java -cp ${runDir} Main < ${stdin}` };
    case 'rust':
      return { srcName: 'main.rs', command: `rustc ${src}.rs -o ${bin} && ${bin} < ${stdin}` };
    case 'go':
      return { srcName: 'main.go', command: `go run ${src}.go < ${stdin}` };
    case 'kotlin':
      return { srcName: 'Main.kt', command: `kotlinc ${runDir}/Main.kt -include-runtime -d ${bin}.jar && java -jar ${bin}.jar < ${stdin}` };
    default:
      return { srcName: 'main.txt', command: `cat ${src}.txt < ${stdin}` };
  }
}

function truncate(value: string): string {
  if (typeof value !== 'string') return '';
  return value.length > MAX_OUTPUT_CHARS ? value.slice(0, MAX_OUTPUT_CHARS) : value;
}

export async function executeInSandbox(options: {
  code: string;
  language: string;
  stdin?: string;
  filePath?: string;
  timeoutMs?: number;
  apiKey: string;
  ownerSession: string;
}): Promise<SandboxExecutionResponse> {
  const { code, stdin = '', filePath, apiKey, ownerSession } = options;
  const lang = normalizeLanguage(options.language, filePath);
  const startTime = Date.now();

  // HTML/CSS previews render client-side in a sandboxed iframe; no execution needed.
  if (lang === 'html') {
    return {
      stdout: 'Web Preview rendered successfully.\nDOM tree mounted and interactive.',
      stderr: '',
      exitCode: 0,
      executionTimeMs: Date.now() - startTime,
      language: 'html',
      status: 'success',
      isWebPreview: true,
    };
  }

  const safeTimeout = Math.min(Math.max(Number(options.timeoutMs) || 12000, 1000), 15_000);
  const sandbox = await getEphemeralSandbox(ownerSession, apiKey);

  const runId = crypto.randomBytes(8).toString('hex');
  const runDir = `/tmp/devsync_${runId}`;
  const isSql = lang === 'sql';
  const plan = isSql ? { srcName: 'query.sql', command: `python3 ${runDir}/sql_runner.py ${runDir}/query.sql` } : buildRunPlan(lang, runDir);
  const srcPath = isSql ? `${runDir}/query.sql` : `${runDir}/${plan.srcName}`;

  await sandbox.files.write(`${runDir}/stdin.txt`, stdin);
  if (isSql) {
    await sandbox.files.write(`${runDir}/sql_runner.py`, SQL_RUNNER);
  }
  await sandbox.files.write(srcPath, code);

  let stdout = '';
  let stderr: string;
  let exitCode: number;
  let status: SandboxExecutionResponse['status'] = 'success';

  try {
    const result = await sandbox.commands.run(plan.command, {
      cwd: runDir,
      timeoutMs: safeTimeout,
      requestTimeoutMs: safeTimeout + 10_000,
    });
    stdout = result.stdout;
    stderr = result.stderr;
    exitCode = result.exitCode;
  } catch (err: any) {
    if (err?.name === 'CommandExitError') {
      // User program exited non-zero: its output is user-facing and must be shown.
      stdout = err.stdout || '';
      stderr = err.stderr || '';
      exitCode = typeof err.exitCode === 'number' ? err.exitCode : 1;
    } else if (err?.name === 'TimeoutError') {
      exitCode = 124;
      stderr = `[Execution timed out after ${safeTimeout / 1000}s limit]`;
      status = 'timeout';
    } else {
      // Internal/sandbox failure: generic message, no stack or API details.
      throw new PublicError(503, 'Sandbox execution failed');
    }
  }

  if (status === 'success') {
    status = exitCode === 0 ? 'success' : 'error';
  }

  // Best-effort cleanup of the run directory (never fails the request).
  try {
    await sandbox.commands.run(`rm -rf ${runDir}`, { timeoutMs: 5000 });
  } catch {
    // ignore cleanup failures
  }

  return {
    stdout: truncate(stdout).trimEnd(),
    stderr: truncate(stderr).trimEnd(),
    exitCode,
    executionTimeMs: Date.now() - startTime,
    language: lang,
    status,
  };
}