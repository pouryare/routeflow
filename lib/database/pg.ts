/* The PostgreSQL implementation of the Db interface, on DATABASE_URL (Wave P).
 *
 * App SQL is written with `?` placeholders and the portable helpers in lib/database/dialect.ts,
 * so this adapter only bridges what the driver does differently from the interface:
 *   - `?` placeholders become `$1, $2...`;
 *   - a camelCase alias (`AS nameFa`, and every later use of it) is quoted, since PostgreSQL
 *     folds unquoted names to lower case and the row would come back as `namefa`;
 *   - an INSERT gets `RETURNING *`, so `lastInsertRowid` means what node:sqlite meant by it;
 *   - bigint and numeric come back as numbers, as node:sqlite returns them, not as strings,
 *     and a boolean comes back as 1 or 0, since SQLite has no booleans and the code reads those.
 *
 * tx() takes one pooled client for the whole transaction and carries it through
 * AsyncLocalStorage, so a function deep in the call chain that just calls getDb() joins it.
 * Statements outside a transaction use any pooled client: unlike SQLite there is no single
 * connection to protect, and PostgreSQL isolates the transactions itself.
 *
 * With PG_APP_ROLE set, every connection switches to that role, which does not own the tables,
 * so row-level security applies to it, and each statement (or transaction) first tells the
 * database which company it runs for (lib/database/scope.ts). Without it the connection is the
 * tables' owner, the policies do not apply, and that round trip is skipped.
 *
 * With PG_SCOPED=1 the connection itself already logs in as a role that does not own the tables
 * (db/server/install.sh creates routeflow_web for it): the scope is set the same way, but there is
 * no SET ROLE, so a query that reaches the database cannot step back up to the owner with
 * RESET ROLE or set_config('role', ...). Prefer this on a server. */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import pg from "pg";
import type { Db, Row, Statement } from "./client";
import { currentDbActor, currentDbScope } from "./scope";

pg.types.setTypeParser(20, (v) => Number(v)); // int8: COUNT, SUM of integers, ids
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric: SUM and AVG of bigint
pg.types.setTypeParser(16, (v) => (v === "t" ? 1 : 0)); // boolean: `x IS NOT NULL AS flag` reads 1 / 0 as in SQLite

/** `?` outside string literals and quoted names becomes `$n`; camelCase words are quoted. */
export function toPg(sql: string): string {
  let out = "";
  let n = 0;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === c && sql[j + 1] !== c)) j += sql[j] === c ? 2 : 1;
      out += sql.slice(i, j + 1);
      i = j;
    } else if (c === "?") out += `$${++n}`;
    else if (/[a-z]/.test(c) && !/[\w$]/.test(sql[i - 1] ?? "")) {
      // A camelCase word can only be an alias the code reads back by that name.
      const word = /^\w+/.exec(sql.slice(i))![0];
      out += /^[a-z][a-z0-9_]*[A-Z]\w*$/.test(word) ? `"${word}"` : word;
      i += word.length - 1;
    } else out += c;
  }
  return out;
}

/** `PRAGMA foreign_keys = OFF ... ON` is how test fixtures and maintenance scripts wipe tables
 *  in any order. PostgreSQL's equivalent is replica mode, which skips the foreign-key checks
 *  (and other triggers) for this session. Only meaningful inside one exec() or one tx(), since
 *  outside a transaction each call may get a different pooled connection. */
function foreignKeySwitch(sql: string): string {
  return sql.replace(/PRAGMA\s+foreign_keys\s*=\s*(OFF|ON)\s*;?/gi, (_, v: string) =>
    v.toUpperCase() === "OFF" ? "SET session_replication_role = replica;" : "SET session_replication_role = DEFAULT;"
  );
}

function withReturning(sql: string): string {
  if (!/^\s*INSERT\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) return sql;
  return `${sql.replace(/;\s*$/, "")} RETURNING *`;
}

type Queryable = Pick<pg.PoolClient, "query">;

/** One open transaction. SQLite undoes only the statement that failed and keeps the
 *  transaction going, and the app relies on it (try an insert, catch the duplicate, carry
 *  on). PostgreSQL aborts the whole transaction instead, so a savepoint always sits just before
 *  the next statement, and a failure rolls back to it. Statements on the transaction run one at
 *  a time, so two awaited together cannot interleave their savepoints.
 *
 *  After a statement succeeds, the savepoint moves past it with one round trip ("RELEASE; SAVEPOINT"
 *  sent together). It used to be SAVEPOINT before and RELEASE after, which made three round trips
 *  for each statement instead of two. After a failure, ROLLBACK TO leaves the savepoint where it is. */
class TxConn {
  private last: Promise<unknown> = Promise.resolve();
  private readonly client: pg.PoolClient;
  private armed = false;
  private savepointId = 0;
  constructor(client: pg.PoolClient) {
    this.client = client;
  }

  private queue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.last.then(fn);
    this.last = next.catch(() => undefined);
    return next;
  }

  run(text: string | pg.QueryConfig, params?: unknown[]): Promise<pg.QueryResult> {
    return this.queue(async () => {
      if (!this.armed) {
        await this.client.query("SAVEPOINT rf_stmt");
        this.armed = true;
      }
      let r: pg.QueryResult;
      try {
        r = await this.client.query(text, params);
      } catch (e) {
        await this.client.query("ROLLBACK TO SAVEPOINT rf_stmt");
        throw e;
      }
      await this.client.query("RELEASE SAVEPOINT rf_stmt; SAVEPOINT rf_stmt");
      return r;
    });
  }

  async savepoint<T>(fn: () => Promise<T>): Promise<T> {
    const name = `rf_unit_${++this.savepointId}`;
    await this.queue(async () => {
      // Release the statement guard first so moving it cannot discard the unit savepoint.
      if (this.armed) await this.client.query("RELEASE SAVEPOINT rf_stmt");
      this.armed = false;
      await this.client.query(`SAVEPOINT ${name}`);
    });
    try {
      const value = await fn();
      await this.queue(async () => {
        await this.client.query(`RELEASE SAVEPOINT ${name}`);
        this.armed = false;
      });
      return value;
    } catch (error) {
      await this.queue(async () => {
        await this.client.query(`ROLLBACK TO SAVEPOINT ${name}; RELEASE SAVEPOINT ${name}`);
        this.armed = false;
      });
      throw error;
    }
  }
}

/** The Db for one PostgreSQL database. `url` is a libpq connection string. */
export function pgDb(url: string, ready: () => Promise<void> = async () => {}): Db {
  let pool: pg.Pool | null = null;
  const txClient = new AsyncLocalStorage<TxConn>();
  const appRole = process.env.PG_APP_ROLE;
  const scoped = !!appRole || process.env.PG_SCOPED === "1";
  if (appRole && !/^[a-z_][a-z0-9_]*$/.test(appRole)) throw new Error(`PG_APP_ROLE is not a plain role name: ${appRole}`);
  const open = () => {
    if (pool) return pool;
    pool = new pg.Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX ?? 10) });
    if (appRole) pool.on("connect", (client) => void client.query(`SET ROLE ${appRole}`));
    return pool;
  };
  /** The rf.scope each pooled connection was last given outside a transaction. */
  const sessionScope = new WeakMap<pg.PoolClient, string>();
  /** One statement outside a transaction, on any pooled client, under the caller's company. */
  const once = async (text: string, params?: unknown[]): Promise<pg.QueryResult> => {
    await ready();
    if (!scoped) return await (open() as Queryable).query(text, params);
    const scope = `${await currentDbScope()}|${await currentDbActor()}`;
    const client = await open().connect();
    try {
      /* The setting lives on the connection, so a connection that last ran under this same scope
         already has it: skipping the call halves the round trips (71,000 extra calls in one walk
         through every page, notes/db-index-audit-2026-11-09.md). A transaction's own setting is
         local (below) and ends with it, which leaves this one in place. */
      if (sessionScope.get(client) !== scope) {
        const [sc, actor] = scope.split("|");
        await client.query("SELECT set_config('rf.scope', $1, false), set_config('rf.actor', $2, false)", [sc, actor]);
        sessionScope.set(client, scope);
      }
      return await client.query(text, params);
    } finally {
      client.release();
    }
  };
  // The short-lived seed CLI repeats the same writer SQL across thousands of
  // transactions. Reuse statement names per pool, never parameters or results.
  const seedStatements = process.env.ROUTEFLOW_SEED_PREPARE === "1" ? new Map<string, pg.QueryConfig>() : null;
  const query = async (sql: string, params: unknown[]) => {
    const inTx = txClient.getStore();
    if (seedStatements && inTx && params.length) {
      const cached = seedStatements.get(sql);
      if (cached) return inTx.run(cached, params);
      if (seedStatements.size < 512) {
        const statement = { name: `rf_seed_${seedStatements.size}`, text: withReturning(toPg(sql)) };
        seedStatements.set(sql, statement);
        return inTx.run(statement, params);
      }
    }
    const text = withReturning(toPg(sql));
    return inTx ? inTx.run(text, params) : await once(text, params);
  };

  return {
    prepare(sql: string): Statement {
      return {
        get: async (...params) => (await query(sql, params)).rows[0] as Row | undefined,
        all: async (...params) => (await query(sql, params)).rows as Row[],
        run: async (...params) => {
          const r = await query(sql, params);
          const id = (r.rows[r.rows.length - 1] as { id?: number } | undefined)?.id;
          return { changes: r.rowCount ?? 0, lastInsertRowid: id ?? 0 };
        },
      };
    },
    async exec(sql: string) {
      const text = foreignKeySwitch(sql);
      const inTx = txClient.getStore();
      if (inTx) await inTx.run(text);
      else await once(text);
    },
    async tx<T>(fn: () => Promise<T>): Promise<T> {
      if (txClient.getStore()) return await fn();
      await ready();
      const client = await open().connect();
      try {
        await client.query("BEGIN");
        if (scoped) {
          await client.query("SELECT set_config('rf.scope', $1, true), set_config('rf.actor', $2, true)", [await currentDbScope(), await currentDbActor()]);
        }
        const out = await txClient.run(new TxConn(client), fn);
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
    async savepoint<T>(fn: () => Promise<T>): Promise<T> {
      const inTx = txClient.getStore();
      if (!inTx) throw new Error("A savepoint requires an open transaction");
      return await inTx.savepoint(fn);
    },
    async close() {
      const p = pool;
      pool = null;
      await p?.end();
    },
  };
}

/** For tests: when ROUTEFLOW_PG_TEMPLATE names a template database, each test file (one
 *  ROUTEFLOW_DB_PATH each) gets its own copy of it, as each got its own SQLite file. */
export function testDatabaseUrl(baseUrl: string, template: string, key: string): { url: string; ready: () => Promise<void> } {
  const name = `rf_t_${createHash("sha1").update(key).digest("hex").slice(0, 16)}`;
  const u = new URL(baseUrl);
  u.pathname = `/${name}`;
  let made: Promise<void> | null = null;
  const ready = () =>
    (made ??= (async () => {
      const admin = new pg.Client({ connectionString: baseUrl });
      await admin.connect();
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${name}`);
        const profile = process.env.ROUTEFLOW_TEST_CLONE_PROFILE;
        const start = performance.now();
        await admin.query(`CREATE DATABASE ${name} TEMPLATE ${template}`);
        if (profile) appendFileSync(profile, `${Math.round(performance.now() - start)}\n`);
      } finally {
        await admin.end();
      }
    })());
  return { url: u.toString(), ready };
}
