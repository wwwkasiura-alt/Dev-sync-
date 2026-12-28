import { describe, it, expect } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from './schema';

// Smoke test for the P1a schema: catches import/syntax errors under vitest and
// pins the one deliberate Better Auth deviation (nullable session.userId for
// anonymous device sessions). No database connection is made here.
const ALL_TABLES = [
  schema.user,
  schema.session,
  schema.account,
  schema.verification,
  schema.projects,
  schema.projectFiles,
  schema.projectShares,
  schema.guestSubmissions,
  schema.appSecrets,
];

const EXPECTED_TABLE_NAMES = [
  'account',
  'app_secrets',
  'guest_submissions',
  'project_files',
  'project_shares',
  'projects',
  'session',
  'user',
  'verification',
];

describe('db schema (P1a)', () => {
  it('defines every expected table', () => {
    const names = ALL_TABLES.map((table) => getTableConfig(table).name).sort();
    expect(names).toEqual([...EXPECTED_TABLE_NAMES].sort());
  });

  it('gives every table a primary key', () => {
    for (const table of ALL_TABLES) {
      const config = getTableConfig(table);
      const hasPrimaryKey =
        config.primaryKeys.length > 0 || config.columns.some((column) => column.primary === true);
      expect(hasPrimaryKey, `${config.name} should have a primary key`).toBe(true);
    }
  });

  it('keeps session.userId nullable so anonymous sessions fit the Better Auth table', () => {
    const userId = getTableConfig(schema.session).columns.find((column) => column.name === 'user_id');
    expect(userId).toBeDefined();
    expect(userId?.notNull).toBe(false);
  });

  it('indexes the foreign keys used by hot queries', () => {
    const shareIndexes = getTableConfig(schema.projectShares).indexes.map((index) => index.config.name);
    expect(shareIndexes).toContain('project_shares_project_idx');
    expect(shareIndexes).toContain('project_shares_expires_idx');
    const submissionIndexes = getTableConfig(schema.guestSubmissions).indexes.map((index) => index.config.name);
    expect(submissionIndexes).toContain('guest_submissions_project_idx');
  });
});