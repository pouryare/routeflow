// Runs the unit suite against PostgreSQL. This is `npm test`.
//
//   DATABASE_URL=postgres://user@host:5432/postgres npm test
//
// Builds a template database from db/migrations, gives every test file its own copy of it
// (lib/database/pg.ts testDatabaseUrl), and runs vitest with the app's own role so row-level
// security and the grants are what production gets. Extra arguments go to vitest, so
// `npm test -- tests/orders.test.ts` runs one file.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statfsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import { dropDatabases, freshDatabase } from "./fresh-database.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TEMPLATE = "rf_template";
// LIKE treats underscores as wildcards. Escape the prefix so rf_template never matches.
const TEST_DATABASES = String.raw`rf\_t\_%`;
const base = process.env.DATABASE_URL;
if (!base) {
  console.error("DATABASE_URL is required (a database to connect to for CREATE DATABASE)");
  process.exit(2);
}

const cli = process.argv.slice(2);
const fullSuite = cli.every((arg) => arg.startsWith("--maxWorkers="));
const batches = fullSuite && process.env.ROUTEFLOW_TEST_SHARDS === "4" ? 4 : fullSuite ? 8 : 1;
const profile = process.env.ROUTEFLOW_TEST_PROFILE === "true";
function timing(message) {
  if (!profile) return;
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${message}\n`);
}

let started = performance.now();
await dropDatabases(base, TEMPLATE, TEST_DATABASES);
timing(`Initial database cleanup: ${Math.round(performance.now() - started)}ms`);
started = performance.now();
const templateUrl = await freshDatabase(base, TEMPLATE);
timing(`Template creation and migration: ${Math.round(performance.now() - started)}ms (${batches} shards)`);

/* The suite connects as the app's own role, as the server does, so row-level security and the
   grants are what production gets. Fixtures reset tables in replica mode (PRAGMA foreign_keys
   = OFF in lib/database/pg.ts), which a non-superuser may only set when granted it. The grant
   is server-wide, so it is for a test server only; production's never gets it. */
const APP_ROLE = "routeflow_app";
{
  const c = new pg.Client({ connectionString: templateUrl });
  await c.connect();
  try {
    await c.query(`GRANT SET ON PARAMETER session_replication_role TO ${APP_ROLE}`);
  } finally {
    await c.end();
  }
}

const args = [
  "vitest", "run",
  "--exclude", "**/node_modules/**", "--exclude", "tests/smoke/**", "--exclude", "tests/playwrightExtract.test.ts",
  // Each file first copies the template database, which takes longer than an SQLite file.
  "--hookTimeout=60000", "--testTimeout=30000",
  "--reporter=dot",
  ...process.argv.slice(2),
];
// Bound the number of template copies on disk during the full suite. Focused runs
// retain Vitest's normal filtering and can pass their own --shard argument.
const directory = profile ? mkdtempSync(path.join(tmpdir(), "routeflow-test-timings-")) : null;
const slowFiles = [];
function vitest(extra, clones) {
  return new Promise((resolve) => {
    const child = spawn("npx", [...args, ...extra], {
      cwd: ROOT,
      stdio: "inherit",
      env: {
        ...process.env, ROUTEFLOW_PG_TEMPLATE: TEMPLATE, PG_APP_ROLE: APP_ROLE,
        PG_POOL_MAX: process.env.PG_POOL_MAX ?? "3",
        ...(clones ? { ROUTEFLOW_TEST_CLONE_PROFILE: clones } : {}),
      },
    });
    child.on("error", (error) => console.error("Vitest could not start:", error));
    child.on("close", (code, signal) => {
      if (signal) console.error("Vitest terminated by signal:", signal);
      resolve(code ?? 1);
    });
  });
}

// The CLI builds its own rf_demo_<pid> databases, outside shard cleanup (rf_t_*).
// Run both reproducibility builds alongside the shards and require both exits.
const demoFile = "tests/seed-demo-build.test.ts";
const parallel = fullSuite && process.env.ROUTEFLOW_PARALLEL_DEMO === "true";
const demo = parallel ? vitest(["--no-cache", demoFile]) : null;
if (parallel) args.push("--exclude", demoFile);
let status = 0;
try {
  for (let batch = 1; batch <= batches; batch++) {
    const shard = batches > 1 ? ["--shard", `${batch}/${batches}`] : [];
    const report = directory && path.join(directory, `vitest-${batch}.json`);
    const clones = directory && path.join(directory, `clones-${batch}.txt`);
    const profileArgs = report ? ["--reporter=json", `--outputFile.json=${report}`] : [];
    try {
      const start = performance.now();
      const code = await vitest([...shard, ...profileArgs], clones);
      status ||= code;
      timing(`Shard ${batch}/${batches} Vitest wall time: ${Math.round(performance.now() - start)}ms`);
      if (clones && existsSync(clones)) {
        const times = readFileSync(clones, "utf8").trim().split("\n").map(Number);
        timing(`Shard ${batch}/${batches}: ${times.length} database clones, ${times.reduce((sum, ms) => sum + ms, 0)}ms cumulative clone query time`);
      }
      if (report && existsSync(report)) {
        const { testResults } = JSON.parse(readFileSync(report, "utf8"));
        for (const { name, startTime, endTime } of testResults) {
          if (Number.isFinite(startTime) && Number.isFinite(endTime)) {
            slowFiles.push({ name: path.relative(ROOT, name), duration: endTime - startTime });
          }
        }
      }
      if (profile) {
        const disk = statfsSync(ROOT);
        timing(`Shard ${batch}/${batches}: ${(disk.bavail * disk.bsize / 2 ** 30).toFixed(1)} GiB workspace disk free before cleanup`);
      }
    } finally {
      // Keep rf_template for the schema verifier and doctor. Only drop test copies.
      const start = performance.now();
      await dropDatabases(base, "rf_t_cleanup", TEST_DATABASES);
      timing(`Shard ${batch}/${batches} database cleanup: ${Math.round(performance.now() - start)}ms`);
    }
  }
  for (const { name, duration } of slowFiles.sort((a, b) => b.duration - a.duration).slice(0, 10)) {
    timing(`Slow test file: ${name} (${Math.round(duration)}ms)`);
  }
} finally {
  const demoStatus = await demo;
  status ||= demoStatus ?? 0;
  if (directory) rmSync(directory, { recursive: true, force: true });
}
process.exit(status);
