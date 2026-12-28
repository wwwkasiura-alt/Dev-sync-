# DevSync

**Bring-your-own-key (BYOK) code studio.** A browser-based IDE with GitHub sync,
Android APK builds, a multi-agent AI assistant, secure repository sharing via
unique codes, and cloud-sandboxed code execution.

You bring the keys — E2B for execution, GitHub for sync, an AI provider for the
assistant. Nothing is proxied through a vendor account, and your credentials stay
in your browser.

---

## Features

- **Code workspace** — multi-file editor with syntax highlighting, file tree, and
  per-file language detection.
- **Cloud execution** — code runs inside isolated [E2B](https://e2b.dev)
  micro-VM sandboxes. There is **no host execution path and no fallback**.
- **Language capability matrix** — a curated matrix of sandbox-supported
  languages, probeable at runtime via `/api/code/matrix-probe`.
- **GitHub sync** — import repositories, branch, commit, push, pull, and merge
  with a personal access token.
- **Android APK builds** — trigger remote APK builds and fetch artifacts.
- **AI assistant** — BYOK assistant with an agent squad (architect, coder,
  reviewer, devops) and a mobile bridge for submitting patches from a phone.
- **Repository sharing** — publish a project under a cryptographically random
  share code; guests can read the project and submit patches back.
- **Persistent local storage** — projects, chats and submissions are mirrored to
  IndexedDB with a localStorage fallback for large workspaces.

---

## Tech stack

| Layer     | Technology                                        |
| --------- | ------------------------------------------------- |
| UI        | React 19, TypeScript, Tailwind CSS 4, Vite 6      |
| Server    | Express 4, tsx (dev), esbuild (bundle)            |
| Execution | `@e2b/code-interpreter` (cloud sandboxes)         |
| Storage   | IndexedDB + localStorage (client), PostgreSQL/Neon + Drizzle (server) |
| Tests     | Vitest                                            |
| Quality   | TypeScript strict ratchet, ESLint (flat config)   |

---

## Quick start

Requires [Bun](https://bun.sh) (the project uses `bun.lock` as its only lockfile).

```bash
bun install
cp .env.example .env   # then set DATABASE_URL — required since P1a
bun run db:migrate     # create the database tables
bun run dev            # http://localhost:3000
```

Then open **Settings** in the app and add:

1. **E2B API key** — required to run code.
2. **GitHub personal access token** — required for repo sync and APK builds.
3. **AI provider key + base URL** — required for the assistant.

Keys are stored in the browser. By default they live in `sessionStorage` and are
cleared when the tab closes; opt in to "remember on this device" to persist them
in `localStorage`.

---

## Scripts

| Command             | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `bun run dev`       | Start the Express + Vite dev server on `PORT` (default 3000).        |
| `bun run build`     | Build the client (`vite build`) and bundle the server (`dist/server.cjs`). |
| `bun run start`     | Run the production build (`NODE_ENV=production node dist/server.cjs`). |
| `bun run lint`      | **Full quality gate:** `tsc --noEmit` + strict ratchet + ESLint.     |
| `bun run lint:strict` | Type-check the strict-ratchet subset only.                         |
| `bun run lint:code` | ESLint only.                                                         |
| `bun run test`      | Run the Vitest suite.                                                |
| `bun run verify`    | **Deploy gate:** lint + test + build, in that order.                 |
| `bun run clean`       | Remove build output.                                                |
| `bun run db:generate` | Generate a SQL migration from `server/db/schema.ts`.                |
| `bun run db:migrate`  | Apply migrations to the database in `DATABASE_URL`.                 |
| `bun run db:studio`   | Open Drizzle Studio against the database.                           |

---

## Configuration

Server-side environment variables (see `.env.example`):

| Variable      | Default         | Purpose                                              |
| ------------- | --------------- | ---------------------------------------------------- |
| `DATABASE_URL`| — (required)    | PostgreSQL (Neon) connection string. Since P1a the server stores sessions, projects, shares and guest submissions in the database and refuses to start without it. |
| `PORT`        | `3000`          | Port for the Express + Vite server.                  |
| `NODE_ENV`    | `development`   | `production` serves `dist/` and enables strict headers. |
| `DISABLE_HMR` | `false`         | Disables Vite HMR and file watching.                 |
| `PROJECT_TOKEN_SECRET` | auto    | Optional hex-encoded 32-byte HMAC secret for project access tokens. When unset, a durable secret is generated into the `app_secrets` table. |

Everything else is BYOK and supplied per-request from the browser:

| Credential        | Header            | Stored client-side as              |
| ----------------- | ----------------- | ---------------------------------- |
| E2B API key       | `x-e2b-api-key`   | `codesquad_e2b_key_v1`             |
| AI provider key   | `x-ai-api-key`    | `codesquad_ai_api_key_v1`          |
| GitHub PAT        | request body      | `codesquad_github_pat_v1`          |

---

## Architecture

```
server.ts                 Express app: routes, middleware wiring, Vite integration
server/
  db/
    schema.ts             Drizzle schema: Better Auth tables + projects/shares/submissions
    client.ts             Lazy Neon (pg) connection + Drizzle instance
  security.ts             DB-backed sessions, same-origin checks, CSP/security headers, rate limiting
  sandboxRunner.ts        E2B-only code execution (no host fallback, by design)
  languageMatrix.ts       Static curated language capability matrix
  ssrf.ts                 SSRF-safe URL normalization and fetch
  deployGuard.ts          Startup env validation + production build check
src/
  App.tsx                 Application shell, state, debounced project sync
  components/             UI (workspace, execution, GitHub sync, AI, settings, modals)
  lib/                    Client libraries (apiClient, secretStorage, aiClient, dbStorage)
  utils/                  Helpers (retry/backoff, zip export, file tree, clipboard)
  types.ts                Shared domain types
```

The server is a single Express app. In development it mounts Vite as
middleware; in production it serves the built client from `dist/`.

---

## Security model

DevSync has been through a dedicated hardening pass (P0). Key properties:

- **No host code execution.** User code runs only inside E2B cloud sandboxes.
  Sandboxes are cached per owner session *and* API-key hash, so one user can
  never land in another user's sandbox.
- **Ownership enforced everywhere.** Cross-user access to projects, files,
  shares and sandboxes returns `404`, not `403` — existence is never confirmed.
- **SSRF protection.** All server-side outbound fetches go through
  `normalizeBaseUrl` / `safeFetch`, which block loopback, link-local and
  cloud-metadata addresses.
- **Secrets stay client-side.** Keys are never written to server disk and are
  session-scoped unless the user explicitly opts in to persistence.
- **Session + origin checks.** Mutating requests require a session token and a
  same-origin check; share codes are generated with `crypto.randomBytes`.
- **Rate limiting** keyed on the session token where available, with a central
  error middleware that never leaks internal messages to clients.

---

## Quality gates

`bun run lint` runs three checks and must pass before a change is considered done:

1. `tsc --noEmit` — full-project type check with the base (non-strict) config.
2. `tsc -p tsconfig.strict.json` — the **strict ratchet**: the whole project
   (`server.ts`, `server/**`, `src/**`, `vite.config.ts`, `eslint.config.js`)
   type-checked again with `strict: true`.
3. `eslint .` — flat-config ESLint (JavaScript recommended +
   typescript-eslint recommended + react-hooks). Errors block; warnings do not.

### The strict ratchet

`tsconfig.strict.json` is a one-way gate: every file in the repository must stay
clean under `strict`. It exists separately from the base config so that the
base `tsc --noEmit` run stays fast and forgiving while the strict run proves the
codebase is genuinely type-safe.

Do not add `exclude` entries or relax a rule to make this pass — fix the code.
If a file truly cannot be made strict-clean, that is a bug worth reporting, not
a config change worth making.

---

## Deployment

`bun run verify` is the deploy gate: lint, test and build must all pass.

On startup the server runs a set of guards (`server/deployGuard.ts`) before it
binds a port:

- `PORT` must be an integer in `1..65535`; anything else is fatal.
- `DATABASE_URL` must be set; since P1a the server stores sessions, projects,
  shares and submissions in PostgreSQL and refuses to start without it (a
  silent in-memory fallback would mean silent data loss).
- An unrecognised `NODE_ENV` produces a warning, because only `production`
  serves the built client — every other value runs the Vite dev middleware.
- In production, `dist/index.html` must exist. Without it the server would
  accept traffic and 404 every page, so it exits non-zero instead.

A regression test (`server/noHostExec.test.ts`) fails the suite if any server
source imports `child_process` or calls a host exec primitive. User code runs
only inside E2B sandboxes; that invariant is enforced by tests, not by review.

---

## Roadmap

- **P0 (current)** — security hardening, execution isolation, quality baseline.
- **P1** — real authentication and persistence: Better Auth, encrypted credential
  vault, cookie-based sessions, PostgreSQL/Drizzle.
  - **Security debt:** the deploy credential for this repository is currently an
    embedded token in `.git/config`. It must be rotated, moved to a credential
    helper, and the remote rewritten without credentials. Tracked here so it is
    not forgotten once auth lands.
- **P2** — GitHub-API-compatible backend (read-only first, then write), so the
  platform can be driven by the GitHub CLI and Octokit.

---

## License

Released under the [MIT License](LICENSE).