import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ---------------------------------------------------------------------------
// Better Auth core tables (canonical shape).
//
// These mirror Better Auth's default Drizzle schema so P1b can mount the
// Better Auth handler on /api/auth/* with ZERO further migrations. The single
// deliberate deviation: `session.userId` is NULLABLE so anonymous (pre-login)
// device sessions can live in the same table. Better Auth only ever writes
// rows with a userId set; anonymous rows are owned by the app's session code.
// GitHub identity lands in `account` (providerId = 'github'), not on `user`.
// ---------------------------------------------------------------------------

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull(),
  image: text('image'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  // Nullable by design (see header comment): anonymous sessions have no user.
  userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at'),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at'),
  updatedAt: timestamp('updated_at'),
});

// ---------------------------------------------------------------------------
// DevSync application tables (P1a persistence).
//
// `projects.payload` is the faithful full-project JSON and the READ path: the
// client expects the exact object it synced, so reads never reassemble from
// columns. `project_files` is a transactional write-through MIRROR (same tx as
// the payload upsert) kept queryable for P2's GitHub-API backend; P1a reads do
// not use it yet.
// ---------------------------------------------------------------------------

export const projects = pgTable(
  'projects',
  {
    id: text('id').primaryKey(),
    // Session token of the owning device session (P0 ownership model, now
    // durable). P1b adds a user_id column and migrates ownership to users.
    ownerSession: text('owner_session').notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    description: text('description').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at').notNull(),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (table) => [index('projects_owner_session_idx').on(table.ownerSession)],
);

export const projectFiles = pgTable(
  'project_files',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    content: text('content').notNull(),
    language: text('language'),
    updatedAt: timestamp('updated_at').notNull(),
  },
  (table) => [
    index('project_files_project_idx').on(table.projectId),
    uniqueIndex('project_files_project_path_uidx').on(table.projectId, table.path),
  ],
);

export const projectShares = pgTable(
  'project_shares',
  {
    code: text('code').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    createdBySession: text('created_by_session'),
    // Point-in-time snapshot of the project at share time (matches the P0
    // behaviour: shares are frozen copies, not live references).
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    // Soft delete: revoking stamps revoked_at instead of removing the row.
    revokedAt: timestamp('revoked_at'),
  },
  (table) => [
    index('project_shares_project_idx').on(table.projectId),
    index('project_shares_expires_idx').on(table.expiresAt),
  ],
);

export const guestSubmissions = pgTable(
  'guest_submissions',
  {
    id: text('id').primaryKey(),
    // No FK to projects on purpose: the public bridge endpoints accept patches
    // for project ids that were never synced (P0 behaviour, preserved). Orphan
    // rows are harmless queued patches; P1c token-gates this endpoint anyway.
    projectId: text('project_id').notNull(),
    author: text('author').notNull(),
    comment: text('comment').notNull(),
    filePath: text('file_path').notNull(),
    newContent: text('new_content').notNull(),
    status: text('status').notNull(),
    createdAt: timestamp('created_at').notNull(),
  },
  (table) => [index('guest_submissions_project_idx').on(table.projectId)],
);

export const appSecrets = pgTable('app_secrets', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').notNull(),
});

export type User = typeof user.$inferSelect;
export type Session = typeof session.$inferSelect;
export type Account = typeof account.$inferSelect;
export type Verification = typeof verification.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type ProjectFile = typeof projectFiles.$inferSelect;
export type ProjectShare = typeof projectShares.$inferSelect;
export type GuestSubmission = typeof guestSubmissions.$inferSelect;
export type AppSecret = typeof appSecrets.$inferSelect;