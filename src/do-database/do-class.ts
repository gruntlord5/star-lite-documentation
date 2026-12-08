/**
 * DocsDB — Production Durable Object database
 *
 * emdash's EmDashDB (query routing, batched reads, atomic batches, read
 * replicas, collection-deletion guard), plus a best-effort mirror of every
 * write to the D1 backup when the `site:backupToD1Enabled` option is on.
 * Paired with `durableObjects({ binding: 'DOCS_DB', name: 'production' })`.
 */

import { EmDashDB } from '@emdash-cms/cloudflare/db/do-sql';
import type { CollectionDeletionGuardInput, CollectionDeletionGuardResult } from 'emdash';

interface Env {
  DB?: D1Database;
}

interface DOQueryOptions {
  bookmark?: string;
  primary?: boolean;
}

interface DOQueryStatement {
  sql: string;
  params?: unknown[];
}

interface DOQueryResult {
  rows: Record<string, unknown>[];
  changes?: number;
  bookmark?: string;
}

export class DocsDB extends EmDashDB {
  #backupEnabled: boolean | null = null;
  #backupCheckedAt = 0;

  /** A replica proxies writes to the primary, which mirrors them; mirroring here too would double them. */
  get #isPrimary(): boolean {
    return (this.ctx.storage as { primary?: unknown }).primary === undefined;
  }

  #isBackupEnabled(): boolean {
    // Cache for 60s, read directly from own SQLite (zero RPC)
    if (this.#backupEnabled !== null && Date.now() - this.#backupCheckedAt < 60_000) {
      return this.#backupEnabled;
    }
    try {
      for (const row of this.ctx.storage.sql.exec(
        "SELECT value FROM options WHERE name = 'site:backupToD1Enabled'",
      )) {
        this.#backupEnabled = JSON.parse(String((row as any).value)) === true;
        this.#backupCheckedAt = Date.now();
        return this.#backupEnabled;
      }
    } catch {}
    this.#backupEnabled = false;
    this.#backupCheckedAt = Date.now();
    return false;
  }

  #mirrorToD1(sql: string, params?: unknown[]): void {
    if (!this.#isPrimary) return;
    if (!this.#isBackupEnabled()) return;
    const db = (this.env as Env).DB;
    if (!db) return;
    try {
      const stmt = params?.length ? db.prepare(sql).bind(...params) : db.prepare(sql);
      this.ctx.waitUntil(
        db
          .batch([db.prepare('PRAGMA defer_foreign_keys = ON'), stmt])
          .then((results: any) => {
            const meta = results?.[1]?.meta;
            const changed = meta?.changes ?? meta?.rows_written ?? '?';
            console.log(`D1 mirror (${changed} changes): ${sql.substring(0, 80)}`);
          })
          .catch((e: Error) => {
            console.error(`D1 MIRROR FAILED: ${e.message} — SQL: ${sql.substring(0, 120)}`);
          }),
      );
    } catch (e) {
      console.error('D1 mirror error:', (e as Error).message);
    }
  }

  override async query(
    sql: string,
    params?: unknown[],
    opts?: DOQueryOptions,
  ): Promise<DOQueryResult> {
    const result = await super.query(sql, params, opts);
    if (result.changes !== undefined) this.#mirrorToD1(sql, params);
    return result;
  }

  override async executeAtomicBatch(statements: DOQueryStatement[]): Promise<DOQueryResult[]> {
    const results = await super.executeAtomicBatch(statements);
    results.forEach((result, i) => {
      if (result.changes !== undefined) this.#mirrorToD1(statements[i].sql, statements[i].params);
    });
    return results;
  }

  override async executeCollectionDeletionGuard(
    input: CollectionDeletionGuardInput,
  ): Promise<CollectionDeletionGuardResult> {
    const result = await super.executeCollectionDeletionGuard(input);
    if (result.outcome === 'dropped') {
      const fts = `_emdash_fts_${input.collectionSlug}`;
      this.#mirrorToD1(`DROP TABLE IF EXISTS "${fts}"`);
      this.#mirrorToD1(`DROP TABLE IF EXISTS "ec_${input.collectionSlug}"`);
    }
    return result;
  }
}
