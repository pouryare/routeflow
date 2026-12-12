import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The server command (deploy/routeflow) is bash. These source it and call its helpers inside a
 *  throwaway ROUTEFLOW_ROOT, so nothing touches systemd, the database or /opt. */
const SCRIPT = path.join(process.cwd(), "deploy", "routeflow");

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "rf-cli-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function run(snippet: string): { code: number; out: string; err: string } {
  const r = spawnSync("bash", ["-c", `. "${SCRIPT}"; ${snippet}`], {
    env: { ...process.env, ROUTEFLOW_ROOT: root },
    encoding: "utf8",
  });
  return { code: r.status ?? -1, out: r.stdout.trim(), err: r.stderr.trim() };
}

const HOST_ARCH = os.arch() === "arm64" ? "arm64" : "x64";

/** A minimal release tarball with its .sha256, in the layout scripts/release/pack.sh writes. */
function fakeTarball(version: string, arch = HOST_ARCH): string {
  const name = `routeflow-${version}-linux-${arch}`;
  const dir = path.join(root, "build", name);
  fs.mkdirSync(path.join(dir, "node", "bin"), { recursive: true });
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node", "bin", "node"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "server.js"), "");
  fs.writeFileSync(path.join(dir, "VERSION"), `${version}\n`);
  fs.writeFileSync(path.join(dir, "data", "tehran-districts.json"), "{}");
  const tarball = path.join(root, "incoming", `${name}.tar.gz`);
  fs.mkdirSync(path.dirname(tarball), { recursive: true });
  execFileSync("tar", ["-czf", tarball, "-C", path.join(root, "build"), name]);
  const sum = execFileSync("sha256sum", [tarball], { encoding: "utf8" }).split(" ")[0];
  fs.writeFileSync(`${tarball}.sha256`, `${sum}  ${path.basename(tarball)}\n`);
  return tarball;
}

function release(version: string, ageMinutes: number) {
  const dir = path.join(root, "releases", version);
  fs.mkdirSync(dir, { recursive: true });
  const t = new Date(Date.now() - ageMinutes * 60_000);
  fs.utimesSync(dir, t, t);
}

describe("routeflow: machine type and tarball names", () => {
  it("maps uname -m to the tarball's machine type", () => {
    expect(run("machine_arch x86_64").out).toBe("x64");
    expect(run("machine_arch aarch64").out).toBe("arm64");
    expect(run("machine_arch armv7l").code).not.toBe(0);
  });

  it("reads the version and type from a tarball name and refuses anything else", () => {
    expect(run("parse_tarball_name /x/routeflow-0.2.10-linux-arm64.tar.gz").out).toBe("0.2.10 arm64");
    expect(run("parse_tarball_name routeflow-0.2-linux-x64.tar.gz").code).not.toBe(0);
    expect(run("parse_tarball_name 'routeflow-0.2.0-linux-x64.tar.gz;rm'").code).not.toBe(0);
  });

  it("names the pmtiles release asset suffix for each machine type", () => {
    expect(run("pmtiles_asset x64").out).toBe("Linux_x86_64.tar.gz");
    expect(run("pmtiles_asset arm64").out).toBe("Linux_arm64.tar.gz");
    expect(run("pmtiles_asset armv7l").code).not.toBe(0);
  });
});

describe("routeflow: unpacking a release", () => {
  it("checks the sum, unpacks to releases/<version> and links the shared photo, map, cache and held folders", () => {
    const t = fakeTarball("0.1.0");
    const r = run(`unpack_release "${t}"`);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("0.1.0");
    const rel = path.join(root, "releases", "0.1.0");
    expect(fs.readlinkSync(path.join(rel, "data", "photos"))).toBe(path.join(root, "data", "photos"));
    expect(fs.readlinkSync(path.join(rel, "data", "map"))).toBe(path.join(root, "data", "map"));
    // The 7-day file cache and held uploads must outlive the release folder (lib/storage/cache.ts, files.ts).
    expect(fs.readlinkSync(path.join(rel, "data", "cache"))).toBe(path.join(root, "data", "cache"));
    expect(fs.readlinkSync(path.join(rel, "data", "held"))).toBe(path.join(root, "data", "held"));
    expect(fs.existsSync(path.join(rel, "data", "tehran-districts.json"))).toBe(true);
    // The app user is not root: a release folder only root can enter ("Permission denied" on node/bin/node).
    expect(fs.statSync(rel).mode & 0o755).toBe(0o755);
  });

  it("refuses a tarball whose sum does not match, and leaves nothing behind", () => {
    const t = fakeTarball("0.1.0");
    fs.writeFileSync(`${t}.sha256`, `${"0".repeat(64)}  x\n`);
    expect(run(`unpack_release "${t}"`).code).not.toBe(0);
    expect(fs.existsSync(path.join(root, "releases", "0.1.0"))).toBe(false);
  });

  it("starts a stopped first install over, but keeps a release that is live", () => {
    const t = fakeTarball("0.1.0");
    fs.mkdirSync(path.join(root, "releases", "0.1.0"), { recursive: true });
    fs.writeFileSync(path.join(root, "releases", "0.1.0", "leftover"), "");
    expect(run(`unpack_release "${t}"`).code).toBe(0);
    expect(fs.existsSync(path.join(root, "releases", "0.1.0", "leftover"))).toBe(false);
    fs.symlinkSync("releases/0.1.0", path.join(root, "current"));
    expect(run(`unpack_release "${t}"`).code).not.toBe(0);
  });

  it("is quiet when there is no terminal to set the title on", () => {
    const r = spawnSync("setsid", ["bash", "-c", `. "${SCRIPT}"; set_title test`], { encoding: "utf8", env: { ...process.env, ROUTEFLOW_ROOT: root } });
    expect(r.stderr).toBe("");
  });

  it("refuses a tarball built for the other machine type", () => {
    const t = fakeTarball("0.1.0", HOST_ARCH === "x64" ? "arm64" : "x64");
    const r = run(`unpack_release "${t}"`);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("this machine is");
  });
});

describe("routeflow: choosing releases", () => {
  it("keeps the live release and the two newest others", () => {
    release("0.1.0", 50);
    release("0.2.0", 40);
    release("0.3.0", 30);
    release("0.4.0", 20);
    release("0.5.0", 10);
    fs.symlinkSync("releases/0.3.0", path.join(root, "current"));
    expect(run("prune_releases").code).toBe(0);
    expect(fs.readdirSync(path.join(root, "releases")).sort()).toEqual(["0.3.0", "0.4.0", "0.5.0"]);
  });

  it("rolls back to the newest release that is not live", () => {
    release("0.1.0", 30);
    release("0.2.0", 20);
    release("0.3.0", 10);
    fs.symlinkSync("releases/0.3.0", path.join(root, "current"));
    expect(run("previous_release").out).toBe("0.2.0");
  });

  it("picks the highest waiting version for the nightly upgrade, comparing numbers not text", () => {
    fakeTarball("0.9.0");
    fakeTarball("0.10.0");
    expect(path.basename(run("newest_incoming").out)).toBe(`routeflow-0.10.0-linux-${HOST_ARCH}.tar.gz`);
  });
});

describe("routeflow: when switching back is safe", () => {
  it("is safe only when every new migration is marked expand-only", () => {
    const mig = path.join(root, "rel", "db", "migrations");
    fs.mkdirSync(mig, { recursive: true });
    fs.writeFileSync(path.join(mig, "1_add.sql"), "-- Up Migration\n-- rf: expand-only\nALTER TABLE a ADD COLUMN b int;\n");
    fs.writeFileSync(path.join(mig, "2_drop.sql"), "-- Up Migration\n-- rf: contract\nALTER TABLE a DROP COLUMN c;\n");
    const rel = path.join(root, "rel");
    expect(run(`all_expand_only "${rel}" 1_add`).code).toBe(0);
    expect(run(`all_expand_only "${rel}" 1_add 2_drop`).code).not.toBe(0);
  });
});

describe("routeflow: secrets stay out of the plain env file", () => {
  it("knows which keys are secrets", () => {
    for (const k of ["DATABASE_URL", "SESSION_SECRET", "TELEGRAM_BOT_TOKEN", "SMOKE_PASSWORD", "FARAZSMS_APIKEY", "S3_SECRET_KEY"]) {
      expect(run(`is_secret_key ${k}`).code, k).toBe(0);
    }
    for (const k of ["PG_SCOPED", "ROUTEFLOW_PHOTOS_DIR", "COVERAGE_BACKUP_DIR", "KEYBOARD"]) {
      expect(run(`is_secret_key ${k}`).code, k).not.toBe(0);
    }
  });

  it("splits an env file into plain and secret lines", () => {
    const env = path.join(root, "env");
    fs.writeFileSync(env, "# note\nDATABASE_URL=postgres://u:p@/db?host=/run\nPG_SCOPED=1\nSESSION_SECRET=abc=\n");
    expect(run(`split_env "${env}" "${root}/plain" "${root}/secret"`).code).toBe(0);
    expect(fs.readFileSync(path.join(root, "plain"), "utf8")).toBe("# note\nPG_SCOPED=1\n");
    expect(fs.readFileSync(path.join(root, "secret"), "utf8")).toBe("DATABASE_URL=postgres://u:p@/db?host=/run\nSESSION_SECRET=abc=\n");
  });

  it("merges two secret lists with the second one winning, one line per key", () => {
    fs.writeFileSync(path.join(root, "a"), "SESSION_SECRET=new\nX_TOKEN=1\n");
    fs.writeFileSync(path.join(root, "b"), "SESSION_SECRET=kept=x\nY_KEY=2\n");
    const lines = run(`merge_env "${root}/a" "${root}/b"`).out.split("\n").sort();
    expect(lines).toEqual(["SESSION_SECRET=kept=x", "X_TOKEN=1", "Y_KEY=2"]);
  });
});

describe("routeflow: a tarball still being copied", () => {
  it("is not picked until its .sha256 has arrived", () => {
    const t = fakeTarball("0.2.0");
    fs.rmSync(`${t}.sha256`);
    expect(run("newest_incoming").out).toBe("");
  });
});

describe("routeflow install: no questions with --yes", () => {
  it("takes the value from the environment or the default instead of asking", () => {
    expect(run('ROUTEFLOW_YES=1; DOMAIN=app.test; ask DOMAIN "q" ""; ask OWNER_USER "q" admin; echo "$DOMAIN $OWNER_USER"').out).toBe("app.test admin");
  });

  it("finds the tarball in incoming/ when none is named", () => {
    fakeTarball("0.3.0");
    expect(path.basename(run("install_tarball").out)).toBe(`routeflow-0.3.0-linux-${HOST_ARCH}.tar.gz`);
    expect(run("install_tarball /nope.tar.gz").code).not.toBe(0);
  });

  it("makes a 16-character password of unambiguous letters and digits", () => {
    const pw = run("new_password").out;
    expect(pw).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
  });
});

describe("routeflow install: Pi pairing and checks", () => {
  it("prints commands for the Pi that add the backup key once and point the monitor at the domain", () => {
    const out = run('pi_pair_command "ssh-ed25519 AAAAkey routeflow-backup@vps" rfbackup /srv/rf app.test').out;
    expect(out).toContain('grep -qxF "ssh-ed25519 AAAAkey routeflow-backup@vps"');
    expect(out).toContain("install -d -o rfbackup -m 750 /srv/rf");
    expect(out).toContain("URL=https://app.test");
    // The Pi part is valid bash.
    const pi = out.split("\n").slice(0, 8).join("\n");
    expect(spawnSync("bash", ["-n"], { input: pi }).status).toBe(0);
  });

  it("refuses a domain that does not resolve", () => {
    const r = run("DOMAIN=nothing-here.invalid; preflight 2>/dev/null");
    expect(r.out).toContain("nothing-here.invalid does not resolve");
  });
});

describe("routeflow install: kernel settings", () => {
  it("keeps outgoing ports clear of the app and PostgreSQL, and keeps timestamps and retries", () => {
    const conf = run("write_sysctl").out;
    const start = Number(/ip_local_port_range = (\d+)/.exec(conf)?.[1]);
    expect(start).toBeGreaterThan(5432);
    expect(conf).toContain("tcp_congestion_control = bbr");
    expect(conf).not.toMatch(/tcp_timestamps|tcp_syn_retries|tcp_synack_retries|tcp_max_tw_buckets/);
  });
});

describe("routeflow: Arvan-only web ports and the certificate", () => {
  it("reads address ranges from Arvan's list and ignores anything else", () => {
    const r = run(`printf '185.143.232.0/22\\n<html>\\n2a0b:4d07::/32\\n\\n94.101.182.0/27 # x\\n' | parse_cdn_ips`);
    expect(r.out.split("\n")).toEqual(["185.143.232.0/22", "2a0b:4d07::/32", "94.101.182.0/27"]);
  });

  it("removes open-to-all web rules and ranges Arvan dropped, keeps SSH and current ranges", () => {
    const status = [
      "Status: active",
      "     To                         Action      From",
      "[ 1] OpenSSH                    ALLOW IN    Anywhere",
      "[ 2] 80/tcp                     ALLOW IN    Anywhere",
      "[ 3] 443/tcp                    ALLOW IN    Anywhere",
      "[ 4] 80,443/tcp                 ALLOW IN    185.143.232.0/22           # routeflow-cdn",
      "[ 5] 80,443/tcp                 ALLOW IN    10.9.9.0/24                # routeflow-cdn",
      "[ 6] 80/tcp (v6)                ALLOW IN    Anywhere (v6)",
    ].join("\n");
    fs.writeFileSync(path.join(root, "ufw"), status);
    const r = run(`stale_web_rules "185.143.232.0/22" < "${root}/ufw"`);
    expect(r.out.split("\n")).toEqual(["2", "3", "5"]);
  });

  it("uses an origin certificate when one is in place, Caddy's own when asked, else Let's Encrypt", () => {
    const conf = path.join(root, "etc");
    fs.mkdirSync(path.join(conf, "tls"), { recursive: true });
    const withConf = { ...process.env, ROUTEFLOW_CONF_DIR: conf };
    expect(spawnSync("bash", ["-c", `. "${SCRIPT}"; caddy_tls_line`], { encoding: "utf8", env: withConf }).stdout.trim()).toBe("");
    expect(spawnSync("bash", ["-c", `CERT_MODE=internal; . "${SCRIPT}"; caddy_tls_line`], { encoding: "utf8", env: withConf }).stdout.trim()).toBe("tls internal");
    fs.writeFileSync(path.join(conf, "tls", "origin.crt"), "x");
    fs.writeFileSync(path.join(conf, "tls", "origin.key"), "x");
    expect(spawnSync("bash", ["-c", `. "${SCRIPT}"; caddy_tls_line`], { encoding: "utf8", env: withConf }).stdout.trim()).toBe(
      `tls ${conf}/tls/origin.crt ${conf}/tls/origin.key`,
    );
  });
});

describe("routeflow: helper keys that expire", () => {
  it("turns 3d and 12h into an expiry time and refuses anything else", () => {
    expect(run("support_expiry 3d").out).toMatch(/^\d{12}$/);
    expect(run("support_expiry 12h").out).toMatch(/^\d{12}$/);
    expect(run("support_expiry 0d").code).not.toBe(0);
    expect(run("support_expiry soon").code).not.toBe(0);
  });

  it("removes only helper keys whose time has passed", () => {
    const keys = path.join(root, "authorized_keys");
    fs.writeFileSync(
      keys,
      [
        "ssh-ed25519 AAAAowner owner@laptop",
        'expiry-time="200001010000Z" ssh-ed25519 AAAAold helper routeflow-support',
        'expiry-time="299901010000Z" ssh-ed25519 AAAAnew helper routeflow-support',
      ].join("\n") + "\n",
    );
    const r = run(`SUPPORT_KEYS="${keys}"; support_prune`);
    expect(r.out).toBe("1");
    expect(fs.readFileSync(keys, "utf8")).toBe(
      'ssh-ed25519 AAAAowner owner@laptop\nexpiry-time="299901010000Z" ssh-ed25519 AAAAnew helper routeflow-support\n',
    );
  });
});

describe("routeflow: upgrade preview, maintenance and tidy-up", () => {
  it("lists the database changes a release would make and whether it can switch back", () => {
    const t = fakeTarball("0.2.0");
    // Rebuild the tarball with two migrations in it.
    const dir = path.join(root, "build", `routeflow-0.2.0-linux-${HOST_ARCH}`);
    fs.mkdirSync(path.join(dir, "db", "migrations"), { recursive: true });
    fs.writeFileSync(path.join(dir, "db", "migrations", "1_add.sql"), "-- Up Migration\n-- rf: expand-only\n");
    fs.writeFileSync(path.join(dir, "db", "migrations", "2_drop.sql"), "-- Up Migration\n-- rf: contract\n");
    execFileSync("tar", ["-czf", t, "-C", path.join(root, "build"), path.basename(dir)]);
    const sum = execFileSync("sha256sum", [t], { encoding: "utf8" }).split(" ")[0];
    fs.writeFileSync(`${t}.sha256`, `${sum}  ${path.basename(t)}\n`);
    // No database here: pending_migrations lists every file as pending.
    const r = run(`pending_migrations() { ls "$1/db/migrations" | sed 's/\\.sql$//'; }; cmd_upgrade_check "${t}"`);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("1_add   expand-only");
    expect(r.out).toContain("2_drop   contract");
    expect(r.out).toContain("waits for you");
  });

  it("anonymising SQL switches triggers off and covers phones, names and two-step secrets", () => {
    const sql = run("anonymise_sql").out;
    expect(sql).toContain("SET session_replication_role = replica");
    expect(sql).toMatch(/phone\|mobile/);
    expect(sql).toContain("business_name");
    expect(sql).toContain("totp_secret = NULL");
  });
});

describe("write_caddy: one file per site", () => {
  it("writes sites/routeflow.caddy, imports the folder once and moves an old import", () => {
    const caddy = path.join(root, "caddy");
    fs.mkdirSync(caddy);
    fs.writeFileSync(path.join(caddy, "Caddyfile"), "{\n\temail a@b.c\n}\nimport /etc/caddy/routeflow.caddy\n");
    fs.writeFileSync(path.join(caddy, "routeflow.caddy"), "old");
    const r = spawnSync(
      "bash",
      ["-c", `. "${SCRIPT}"; DOMAIN=app.test; APP_PORT=3003; caddy() { :; }; systemctl() { :; }; write_caddy; write_caddy`],
      { env: { ...process.env, ROUTEFLOW_ROOT: root, ROUTEFLOW_CADDY_DIR: caddy, ROUTEFLOW_CONF_DIR: path.join(root, "conf") }, encoding: "utf8" },
    );
    expect(r.status, r.stderr).toBe(0);
    expect(fs.readFileSync(path.join(caddy, "sites", "routeflow.caddy"), "utf8")).toContain("app.test {");
    const main = fs.readFileSync(path.join(caddy, "Caddyfile"), "utf8");
    expect(main.match(/import sites\/\*\.caddy/g)).toHaveLength(1);
    expect(main).not.toContain("routeflow.caddy");
    expect(main).toContain("email a@b.c");
    expect(fs.existsSync(path.join(caddy, "routeflow.caddy"))).toBe(false);
  });
});

describe("install questions", () => {
  it("ask nothing without a terminal or with --yes, and keep the values given", () => {
    const r = run('ROUTEFLOW_YES=1; DOMAIN=app.test; install_questions; echo "$DOMAIN"');
    expect(r.out).toBe("app.test");
    expect(run("interactive && echo yes || echo no").out).toBe("no");
  });
});

describe("install helpers", () => {
  it("checks a domain, a username, a host and an SSH key", () => {
    const ok = (fn: string, v: string) => run(`${fn} '${v}' && echo y || echo n`).out;
    expect(ok("valid_domain", "app.example.ir")).toBe("y");
    expect(ok("valid_domain", "localhost")).toBe("n");
    expect(ok("valid_domain", "-bad.example.ir")).toBe("n");
    expect(ok("valid_domain", "a b.example.ir")).toBe("n");
    expect(ok("valid_username", "admin")).toBe("y");
    expect(ok("valid_username", "a")).toBe("n");
    expect(ok("valid_host", "192.168.1.5")).toBe("y");
    expect(ok("valid_host", "pi host")).toBe("n");
    expect(ok("valid_pubkey", "")).toBe("y");
    expect(ok("valid_pubkey", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabc github-deploy")).toBe("y");
    expect(ok("valid_pubkey", "not a key")).toBe("n");
  });

  it("hides passwords, tokens and database passwords in the support file", () => {
    const r = run(
      `printf 'TELEGRAM_BOT_TOKEN=abc123\\nSMS_API_KEY=zzz\\nDATABASE_URL=postgres://u:secretpw@/db\\nDOMAIN=app.test\\n' | redact`,
    );
    expect(r.out).toContain("TELEGRAM_BOT_TOKEN=***");
    expect(r.out).toContain("SMS_API_KEY=***");
    expect(r.out).toContain("postgres://u:***@/db");
    expect(r.out).toContain("DOMAIN=app.test");
    expect(r.out).not.toContain("secretpw");
  });

  it("skips a finished step on a second run, unless asked to repeat it", () => {
    const conf = path.join(root, "conf");
    fs.mkdirSync(conf);
    const sh = (extra: string) => spawnSync("bash", ["-c", `. "${SCRIPT}"; ${extra}`], {
      env: { ...process.env, ROUTEFLOW_ROOT: root, ROUTEFLOW_CONF_DIR: conf }, encoding: "utf8",
    }).stdout.trim();
    expect(sh("step_done packages && echo y || echo n")).toBe("n");
    expect(sh("mark_step packages; step_done packages && echo y || echo n")).toBe("y");
    expect(sh("ROUTEFLOW_FRESH=1; step_done packages && echo y || echo n")).toBe("n");
  });

  describe("commands and patches", () => {
    const conf = () => { const c = path.join(root, "conf"); fs.mkdirSync(c, { recursive: true }); return c; };
    const sh = (extra: string, c: string) => spawnSync("bash", ["-c", `. "${SCRIPT}"; ${extra}`], {
      env: { ...process.env, ROUTEFLOW_ROOT: root, ROUTEFLOW_CONF_DIR: c }, encoding: "utf8",
    }).stdout.trim();

    it("derives pending for a required step the ledger never recorded, ran after marking", () => {
      const c = conf();
      // Fresh: pmtiles/incoming are required but unrecorded -> pending.
      expect(sh("patch_status pmtiles", c)).toBe("pending");
      // After a recorded run -> ran.
      expect(sh("mark_patch pmtiles ran; patch_status pmtiles", c)).toBe("ran");
      // A failed attempt -> failed.
      expect(sh("mark_patch incoming failed; patch_status incoming", c)).toBe("failed");
    });

    it("renders one row per required step with its status (no-whiptail path)", () => {
      const c = conf();
      const out = sh("need_root() { :; }; cmd_patches", c);
      expect(out).toContain("pmtiles");
      expect(out).toContain("incoming");
      expect(out).toContain("pending"); // fresh -> pending rows
    });

    it("reports a required command missing after an upgrade (bootstrap trap)", () => {
      const c = conf();
      // Simulate: live release requires pmtiles, but nothing recorded it (old script ran upgrade).
      fs.writeFileSync(path.join(c, "install-steps"), "packages\n"); // unrelated step present
      expect(sh("patch_status pmtiles", c)).toBe("pending");
    });

    it("reruns a pending step and marks it ran", () => {
      const c = conf();
      // Stub the step function so the rerun is deterministic and offline.
      const out = sh("need_root() { :; }; ensure_incoming_writable() { return 0; }; cmd_patches_run incoming; patch_status incoming", c);
      expect(out).toContain("incoming: ran");
      expect(out).toContain("ran");
    });

    it("treats aria2 as a required step (pending until recorded)", () => {
      const c = conf();
      expect(sh("patch_status aria2", c)).toBe("pending");
      expect(sh("mark_patch aria2 ran; patch_status aria2", c)).toBe("ran");
    });

    it("prune_incoming keeps the live tarball and the newest N, never a .part", () => {
      const c = conf();
      const inc = path.join(root, "incoming");
      fs.mkdirSync(inc, { recursive: true });
      const arch = HOST_ARCH;
      // Live 0.3.4, plus 0.3.3, 0.3.2, 0.3.1 (with sums) and a half-copied 0.3.5 (.part, no sum).
      for (const v of ["0.3.1", "0.3.2", "0.3.3", "0.3.4"]) {
        const f = path.join(inc, `routeflow-${v}-linux-${arch}.tar.gz`);
        fs.writeFileSync(f, "x");
        fs.writeFileSync(`${f}.sha256`, "sum");
      }
      const part = path.join(inc, `routeflow-0.3.5-linux-${arch}.tar.gz.part`);
      fs.writeFileSync(part, "partial");
      fs.symlinkSync("releases/0.3.4", path.join(root, "current"));
      fs.mkdirSync(path.join(root, "releases", "0.3.4"), { recursive: true });
      // keep=2 newest non-live (0.3.3, 0.3.2); live 0.3.4 kept; 0.3.1 deleted; .part untouched.
      expect(sh("KEEP_INCOMING=2; prune_incoming", c)).toBe("");
      const left = fs.readdirSync(inc).sort();
      expect(left).toContain(`routeflow-0.3.4-linux-${arch}.tar.gz`);
      expect(left).toContain(`routeflow-0.3.3-linux-${arch}.tar.gz`);
      expect(left).toContain(`routeflow-0.3.2-linux-${arch}.tar.gz`);
      expect(left).not.toContain(`routeflow-0.3.1-linux-${arch}.tar.gz`);
      expect(left).toContain(`routeflow-0.3.5-linux-${arch}.tar.gz.part`);
    });
  });

  it("shows the first login once and then removes it", () => {
    const conf = path.join(root, "conf");
    fs.mkdirSync(conf);
    fs.writeFileSync(path.join(conf, "first-login"), "password: Abc123\n");
    const sh = () => spawnSync("bash", ["-c", `. "${SCRIPT}"; need_root() { :; }; cmd_first_login`], {
      env: { ...process.env, ROUTEFLOW_ROOT: root, ROUTEFLOW_CONF_DIR: conf }, encoding: "utf8",
    });
    expect(sh().stdout).toContain("Abc123");
    const again = sh();
    expect(again.status).not.toBe(0);
    expect(again.stderr).toContain("reset-login");
  });

  it("numbers the install steps so the total is right", () => {
    const src = fs.readFileSync(SCRIPT, "utf8");
    const body = src.slice(src.indexOf("\ncmd_install() {"), src.indexOf("\nmenu() {"));
    const calls = (body.match(/^ {2}step "/gm) ?? []).length;
    const total = Number(/^STEP_TOTAL=(\d+)/m.exec(src)?.[1]);
    expect(calls + 1).toBe(total); // the first step is the checks done before the install is handed to the background
  });
});

describe("install.sh", () => {
  it("stops on a wrong checksum before it runs anything", () => {
    fs.mkdirSync(path.join(root, "pkg"));
    const dir = path.join(root, "pkg");
    fs.copyFileSync(path.join(process.cwd(), "scripts", "release", "install.sh"), path.join(dir, "install.sh"));
    const name = `routeflow-0.0.1-linux-${HOST_ARCH}.tar.gz`;
    fs.writeFileSync(path.join(dir, name), "not really a tarball");
    fs.writeFileSync(path.join(dir, `${name}.sha256`), `${"0".repeat(64)}  ${name}\n`);
    const r = spawnSync("bash", [path.join(dir, "install.sh")], { encoding: "utf8" });
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain("FAILED");
  });
});

describe("installer: Arvan record and photo upload rule", () => {
  it("points the address at the server and makes one hyphen-free allow rule, then leaves it alone", async () => {
    const seen: { method: string; url: string; body: Record<string, unknown> }[] = [];
    const rules: Record<string, unknown>[] = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : {};
        seen.push({ method: req.method ?? "", url: req.url ?? "", body });
        const url = req.url ?? "";
        let data: unknown = {};
        if (url.endsWith("/firewall/rules") && req.method === "GET") data = rules;
        else if (url.endsWith("/firewall/rules") && req.method === "POST") rules.push(body);
        else if (url.includes("/dns-records") && req.method === "GET") data = [];
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ data }));
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const once = () =>
      new Promise<string>((ok, bad) =>
        execFile("bash", ["-c", `. "${SCRIPT}"; DOMAIN=app.x.ir; ARVAN_API_KEY=k; arvan_point_domain 1.2.3.4`], { env: { ...process.env, ROUTEFLOW_ROOT: root, ARVAN_API_BASE: base } }, (e, out, err) => (e ? bad(new Error(err)) : ok(out + err)))
      );
    try {
      expect(await once()).toContain("photo upload rule made");
      expect(await once()).toContain("already there");
    } finally {
      server.close();
    }
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ name: "routeflowphotos", action: "allow", filter_expr: '((http.request.uri.path starts_with "/api/photos"))' });
    expect(String(rules[0].name)).toMatch(/^[A-Za-z0-9]+$/);
    expect(seen.some((c) => c.method === "POST" && c.url.endsWith("/dns-records"))).toBe(true);
  });
});

// These fixtures stub curl to exercise its download and retry paths. Hide the
// optional aria2 executable in the child shell, including on GitHub runners.
function curlFixtureEnv(bin: string): NodeJS.ProcessEnv {
  const bashEnv = path.join(bin, "curl-fixture.bash");
  fs.writeFileSync(bashEnv, `command() {
  if [[ "$#" == 2 && "$1" == -v && "$2" == aria2c ]]; then
    return 1
  fi
  builtin command "$@"
}
`);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}`, BASH_ENV: bashEnv };
}

describe("install.sh download", () => {
  // A fake curl: the release list and the two asset downloads come from here, or everything fails.
  function setup(works: boolean) {
    const dir = path.join(root, "dl");
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    fs.copyFileSync(path.join(process.cwd(), "scripts", "release", "install.sh"), path.join(dir, "install.sh"));
    const name = `routeflow-0.0.1-linux-${HOST_ARCH}.tar.gz`;
    const rel = JSON.stringify({ assets: [
      { name, url: "http://x/asset/1" }, { name: `${name}.sha256`, url: "http://x/asset/2" },
      { name: "routeflow-0.0.1-linux-other.tar.gz", url: "http://x/asset/3" },
    ] });
    fs.writeFileSync(path.join(dir, "bin", "curl"), `#!/bin/bash
[ ${works ? 1 : 0} = 1 ] || exit 22
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; http*) url=$1 ;; esac; shift; done
case "$url" in
  */releases/latest) echo '${rel}' ;;
  */asset/1) printf 'not a tarball' > "$out" ;;
  */asset/2) printf '%s  ${name}\\n' '0000000000000000000000000000000000000000000000000000000000000000' > "$out" ;;
esac
`, { mode: 0o755 });
    return dir;
  }

  it("downloads this machine's release files, then checks them", () => {
    const dir = setup(true);
    const r = spawnSync("bash", [path.join(dir, "install.sh")], {
      encoding: "utf8", input: "\n", timeout: 5_000, env: { ...curlFixtureEnv(path.join(dir, "bin")), ROUTEFLOW_API: "http://x" },
    });
    expect(r.stdout).toContain(`downloading routeflow-0.0.1-linux-${HOST_ARCH}.tar.gz`);
    expect(r.stdout).not.toContain("linux-other");
    expect(r.stdout + r.stderr).toContain("FAILED"); // the fake file does not match its sum: the check ran
  });

  it("says how to upload the files by hand when the download fails, and waits", () => {
    const dir = setup(false);
    const r = spawnSync("bash", [path.join(dir, "install.sh")], {
      encoding: "utf8", input: "\n", timeout: 3000, env: { ...curlFixtureEnv(path.join(dir, "bin")), ROUTEFLOW_API: "http://x" },
    });
    expect(r.stdout).toContain("Upload the files by hand");
    expect(r.stdout).toContain("scp routeflow-*-linux-");
  });
});

describe("routeflow update", () => {
  // A fake curl: the release list and the two files come from here. The sum is right unless `damaged`.
  function fakeGitHub(damaged: boolean) {
    const bin = path.join(root, "fakebin");
    fs.mkdirSync(bin, { recursive: true });
    const name = `routeflow-9.9.9-linux-${HOST_ARCH}.tar.gz`;
    const rel = JSON.stringify({ tag_name: "v9.9.9", assets: [
      { name, url: "http://x/a/1" }, { name: `${name}.sha256`, url: "http://x/a/2" }, { name: "routeflow-9.9.9-linux-other.tar.gz", url: "http://x/a/3" },
    ] });
    const good = execFileSync("bash", ["-c", "printf 'tarball' | sha256sum | cut -d' ' -f1"], { encoding: "utf8" }).trim();
    fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; http*) url=$1 ;; esac; shift; done
case "$url" in
  */releases/latest) echo '${rel}' ;;
  */a/1) printf 'tarball' > "$out" ;;
  */a/2) printf '%s  ${name}\\n' '${damaged ? "0".repeat(64) : good}' > "$out" ;;
esac
`, { mode: 0o755 });
    return { bin, name };
  }
  const update = (bin: string) =>
    spawnSync("bash", ["-c", `. "${SCRIPT}"; need_root() { :; }; cmd_update`], {
      encoding: "utf8", env: { ...curlFixtureEnv(bin), ROUTEFLOW_ROOT: root, ROUTEFLOW_API: "http://x", UPGRADE_AT: "*-*-* 03:30:00 Asia/Tehran" },
    });

  it("downloads this machine's files into incoming/ and leaves them for tonight when not asked to upgrade now", () => {
    const { bin, name } = fakeGitHub(false);
    const r = update(bin);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("applied tonight");
    expect(r.stdout).toContain("tonight at 03:30,");
    expect(fs.readdirSync(path.join(root, "incoming")).sort()).toEqual([name, `${name}.sha256`]);
  });

  it("carries on from the part that arrived when the line drops, instead of starting over", () => {
    const { bin, name } = fakeGitHub(false);
    const count = path.join(root, "tries");
    // The tarball download breaks after 3 bytes the first time; the second asks to resume (-C -) and appends the rest.
    fs.writeFileSync(path.join(bin, "curl"), fs.readFileSync(path.join(bin, "curl"), "utf8").replace(
      "*/a/1) printf 'tarball' > \"$out\" ;;",
      `*/a/1) if [ ! -e "${count}" ]; then printf 'tar' > "$out"; touch "${count}"; exit 18; else case " $* " in *" -C - "*) printf 'ball' >> "$out" ;; *) printf 'ball' > "$out" ;; esac; fi ;;`,
    ).replace("out=\"\"; url=\"\"", "all=\" $* \"; out=\"\"; url=\"\"").replace('case " $* " in', 'case "$all" in'), { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "sleep"), "#!/bin/bash\nexit 0\n", { mode: 0o755 });
    const r = update(bin);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("trying again from where it stopped");
    expect(fs.readFileSync(path.join(root, "incoming", name), "utf8")).toBe("tarball");
  });

  it("fetches a big file in several pieces side by side and joins them in order", () => {
    const bin = path.join(root, "bigbin");
    fs.mkdirSync(bin, { recursive: true });
    const name = `routeflow-9.9.9-linux-${HOST_ARCH}.tar.gz`;
    const size = 5 * 1024 * 1024 + 123; // over the 4 MiB line, and not a multiple of the piece size
    const payload = path.join(root, "payload.bin");
    execFileSync("bash", ["-c", `head -c ${size} /dev/urandom > "${payload}"`]);
    const sum = execFileSync("bash", ["-c", `sha256sum "${payload}" | cut -d' ' -f1`], { encoding: "utf8" }).trim();
    const rel = JSON.stringify({ tag_name: "v9.9.9", assets: [
      { name, url: "http://x/a/1", size }, { name: `${name}.sha256`, url: "http://x/a/2", size: 99 },
    ] });
    fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash
all=" $* "; out=""; url=""; range=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; -r) range=$2; shift ;; http*) url=$1 ;; esac; shift; done
case "$url" in
  */releases/latest) echo '${rel}' ;;
  */a/1) case "$all" in *redirect_url*) printf 'http://x/blob/1' ;; *) echo "direct download" >&2; exit 1 ;; esac ;;
  */blob/1) a=\${range%-*}; b=\${range#*-}; tail -c +$((a + 1)) "${payload}" | head -c $((b - a + 1)) ;;
  */a/2) printf '%s  ${name}\\n' '${sum}' > "$out" ;;
esac
`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "sleep"), "#!/bin/bash\nexit 0\n", { mode: 0o755 });
    const r = spawnSync("bash", ["-c", `. "${SCRIPT}"; need_root() { :; }; cmd_update`], {
      encoding: "utf8", env: { ...curlFixtureEnv(bin), ROUTEFLOW_ROOT: root, ROUTEFLOW_API: "http://x", DOWNLOAD_SEGMENTS: "4", UPGRADE_AT: "*-*-* 03:30:00 Asia/Tehran" },
    });
    expect(r.stderr).not.toContain("did not finish");
    expect(r.status).toBe(0);
    expect(fs.readdirSync(path.join(root, "incoming")).sort()).toEqual([name, `${name}.sha256`]);
    expect(fs.readFileSync(path.join(root, "incoming", name)).equals(fs.readFileSync(payload))).toBe(true);
  });

  it("removes a damaged download and says so", () => {
    const { bin } = fakeGitHub(true);
    const r = update(bin);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("damaged");
    expect(fs.readdirSync(path.join(root, "incoming"))).toEqual([]);
  });

  it("uses a release GitHub already copied into incoming/ without downloading, and asks", () => {
    const bin = path.join(root, "nocurl");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "curl"), "#!/bin/bash\nexit 22\n", { mode: 0o755 });
    fakeTarball("9.9.9");
    const r = update(bin);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("already waiting in incoming/");
    expect(r.stdout).toContain("applied tonight");
  });

  // The small update: a live release with a BASE_ID, and a new release published as a full pair and an app pair.
  function smallUpdateSetup(newBase: string) {
    const live = path.join(root, "releases", "9.9.8");
    for (const d of ["node/bin", "node_modules/lib", "tools/node_modules"]) fs.mkdirSync(path.join(live, d), { recursive: true });
    fs.writeFileSync(path.join(live, "node", "bin", "node"), "live-node");
    fs.writeFileSync(path.join(live, "BASE_ID"), "base-one\n");
    fs.symlinkSync("releases/9.9.8", path.join(root, "current"));
    const top = `routeflow-9.9.9-linux-${HOST_ARCH}`;
    const stage = path.join(root, "appstage", top);
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(path.join(stage, "server.js"), "new-app");
    fs.writeFileSync(path.join(stage, "BASE_ID"), `${newBase}\n`);
    const app = path.join(root, "appstage", `${top}.app.tar.gz`);
    execFileSync("tar", ["-czf", app, "-C", path.join(root, "appstage"), top]);
    const sum = execFileSync("sha256sum", [app], { encoding: "utf8" }).split(" ")[0];
    const bin = path.join(root, "smallbin");
    fs.mkdirSync(bin, { recursive: true });
    const rel = JSON.stringify({ tag_name: "v9.9.9", assets: [
      { name: `${top}.tar.gz`, url: "http://x/a/1", size: 99 }, { name: `${top}.tar.gz.sha256`, url: "http://x/a/2", size: 99 },
      { name: `${top}.app.tar.gz`, url: "http://x/a/3", size: 99 }, { name: `${top}.app.tar.gz.sha256`, url: "http://x/a/4", size: 99 },
    ] });
    // The full tarball must NOT be asked for when the base is the same: its url answers with a failure and a marker.
    fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; http*) url=$1 ;; esac; shift; done
case "$url" in
  */releases/latest) echo '${rel}' ;;
  */a/1) touch "${root}/full-asked"; printf 'full' > "$out" ;;
  */a/2) touch "${root}/full-asked"; printf '%s  x\\n' 0 > "$out" ;;
  */a/3) cp "${app}" "$out" ;;
  */a/4) printf '%s  ${top}.app.tar.gz\\n' '${sum}' > "$out" ;;
esac
`, { mode: 0o755 });
    return { bin, top };
  }

  it("downloads only the app part when Node and the libraries are unchanged, and puts the full tarball together", () => {
    const { bin, top } = smallUpdateSetup("base-one");
    const r = update(bin);
    expect(r.stdout).toContain("Only the app part");
    expect(r.status).toBe(0);
    expect(fs.existsSync(path.join(root, "full-asked"))).toBe(false);
    const tarball = path.join(root, "incoming", `${top}.tar.gz`);
    const listing = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" });
    expect(listing).toContain(`${top}/server.js`);
    expect(listing).toContain(`${top}/node/bin/node`);
    expect(listing).toContain(`${top}/tools/node_modules/`);
    expect(fs.readFileSync(`${tarball}.sha256`, "utf8")).toContain(`${top}.tar.gz`);
    expect(fs.readdirSync(root).filter((n) => n.startsWith(".update."))).toEqual([]);
  });

  it("falls back to the whole release when a library changed", () => {
    const { bin } = smallUpdateSetup("base-two");
    const r = update(bin);
    expect(r.stdout).toContain("fetching the whole release");
    expect(fs.existsSync(path.join(root, "full-asked"))).toBe(true);
    expect(fs.readdirSync(root).filter((n) => n.startsWith(".update."))).toEqual([]);
  });

  it("does nothing when the live version is already the newest", () => {
    const { bin } = fakeGitHub(false);
    fs.mkdirSync(path.join(root, "releases", "9.9.9"), { recursive: true });
    fs.symlinkSync("releases/9.9.9", path.join(root, "current"));
    const r = update(bin);
    expect(r.stdout).toContain("Already on 9.9.9");
    expect(fs.existsSync(path.join(root, "incoming"))).toBe(false);
  });
});

describe("routeflow github-deploy", () => {
  it("builds the DEPLOY_KNOWN_HOSTS line from the server's own host key, without the comment", () => {
    const pub = path.join(root, "host.pub");
    fs.writeFileSync(pub, "ssh-ed25519 AAAAC3Nz root@ubuntu\n");
    expect(run(`deploy_known_hosts 37.32.8.229 "${pub}"`).out).toBe("37.32.8.229 ssh-ed25519 AAAAC3Nz");
  });

  it("needs a terminal and changes nothing without one", () => {
    const r = run("need_root() { :; }; cmd_github_deploy");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("run it in a terminal");
  });
});

describe("install progress", () => {
  it("draws a bar that fills with the steps and lists the time of each", () => {
    expect(run("progress_bar 0 10").out).toBe("░░░░░░░░░░");
    expect(run("progress_bar 5 10").out).toBe("█████░░░░░");
    expect(run("progress_bar 10 10").out).toBe("██████████");
    const r = run(`
      date() { printf '%s\\n' "$test_epoch"; }
      STEP_TOTAL=2
      test_epoch=1000; step "One"
      test_epoch=1003; step "Two"
      test_epoch=1008; step_times
    `);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("[█████░░░░░] 1/2 One");
    expect(r.out).toContain("[██████████] 2/2 Two");
    expect(r.out).toContain("3 s  One\n  5 s  Two");
  });
});

describe("after the install", () => {
  it("guesses the time left from the finished steps, and says nothing too early", () => {
    expect(run("INSTALL_T0=1000; STEP_TOTAL=11; STEP_N=3; time_left 1010").out).toBe("");
    // 10 s of weight 1 + 30 done, 70 of 92 left: 3 min elapsed -> about 6 min left
    const r = run("INSTALL_T0=1000; STEP_TOTAL=11; STEP_N=3; time_left 1180");
    expect(r.out).toMatch(/about \d+ min left/);
  });

  it("explains each way the Pi link can fail", () => {
    for (const st of ["ok", "network", "nokey", "key", "hostkey", "folder"]) {
      expect(run(`pi_state_text ${st}`).out.length).toBeGreaterThan(10);
    }
  });

  it("cdn-ips --open opens the ports and keeps them open on later refreshes", () => {
    const conf = path.join(root, "conf");
    fs.mkdirSync(conf);
    fs.writeFileSync(path.join(conf, "routeflow.conf"), "DOMAIN=app.test\nCDN_ONLY=1\n");
    const r = spawnSync("bash", ["-c", `. "${SCRIPT}"; need_root() { :; }; ufw() { echo "ufw $*" >> "${root}/ufw.log"; }; cmd_cdn_ips --open`], {
      env: { ...process.env, ROUTEFLOW_ROOT: root, ROUTEFLOW_CONF_DIR: conf }, encoding: "utf8",
    });
    expect(r.status, r.stderr).toBe(0);
    expect(fs.readFileSync(path.join(conf, "routeflow.conf"), "utf8")).toContain("CDN_ONLY=0");
    expect(fs.readFileSync(path.join(root, "ufw.log"), "utf8")).toContain("ufw allow 443/tcp");
  });
});

describe("release pack: runtime scripts are shipped", () => {
  // The app spawns some scripts by a computed path (path.join(process.cwd(), "scripts", ...)),
  // which Next's file tracer cannot see. pack.sh's git archive list is the only thing that ships
  // them; if it forgets one, the bundle boots and passes /api/health but the feature dies with
  // ENOENT at run time (the map build's refresh-basemap.mjs did exactly this). This guards it.
  const PACK = fs.readFileSync(path.join(process.cwd(), "scripts", "release", "pack.sh"), "utf8");

  /** The allow-list paths handed to `git archive HEAD` in pack.sh (one tree per line). */
  function packList(): string[] {
    const m = PACK.match(/git archive HEAD([^\n]*\n(?:[^\n]*\\\n)*[^\n]*)/);
    if (!m) throw new Error("could not find the git archive line in pack.sh");
    return m[1]
      .replace(/\\\n/g, " ")
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /** Does the pack list cover this repo-relative script path? A bare dir (scripts) covers all. */
  function shipped(rel: string): boolean {
    return packList().some((entry) => rel === entry || rel.startsWith(entry + "/"));
  }

  it("ships the script the map build spawns by a computed path", () => {
    // Referenced at app/api/admin/map/build/route.ts:52 and refresh/route.ts:30.
    expect(shipped("scripts/refresh-basemap.mjs")).toBe(true);
  });

  it("ships the systemd/cron runtime scripts too", () => {
    for (const s of [
      "scripts/run-sweeps.mjs",
      "scripts/pg/backup.mjs",
      "scripts/pg/restore-drill.mjs",
      "scripts/create-user.mjs",
      "scripts/reset-login.mjs",
    ]) {
      expect(shipped(s), `${s} is not in pack.sh's git archive list`).toBe(true);
    }
  });

  it("ships the whole scripts/ tree, so a new runtime script is covered by default", () => {
    expect(packList()).toContain("scripts");
  });
});

describe("routeflow: downloadable database backup", () => {
  it("writes a private file and prints an SCP command with the SSH port", () => {
    const r = run(`
      need_root() { :; }
      runuser() { shift 3; "$@"; }
      as_app() { printf 'mock database dump'; }
      SUDO_USER=operator
      cmd_downloadable_backup 2001:db8::1 2222
    `);
    expect(r.code, r.err).toBe(0);
    const file = r.out.match(/Database backup: (.+)/)?.[1];
    expect(file).toBeDefined();
    try {
      expect(fs.readFileSync(file!, "utf8")).toBe("mock database dump");
      expect(fs.statSync(file!).mode & 0o777).toBe(0o600);
      expect(r.out).toContain("scp -P 2222 operator@\\[2001:db8::1\\]:");
    } finally {
      if (file) {
        fs.unlinkSync(file);
        fs.rmdirSync(path.dirname(file));
      }
    }
  });

  it("rejects invalid SSH ports before starting a backup", () => {
    const r = run("need_root() { :; }; cmd_downloadable_backup example.test 65536");
    expect(r.code).toBe(1);
    expect(r.err).toContain("Enter an SSH port");
  });
  it("refuses a staging-only dump before replacing the app database", () => {
    const archive = path.join(root, "staging.dump");
    fs.writeFileSync(archive, "placeholder");
    const r = run(`
      need_root() { :; }
      pg_restore() { printf '%s\n' '1; 1259 123 TABLE historical_staging customers routeflow'; }
      confirm() { printf 'unexpected confirmation'; }
      cmd_import "${archive}"
    `);
    expect(r.code).toBe(1);
    expect(r.err).toContain("missing RouteFlow's public.organizations table");
    expect(r.out).not.toContain("unexpected confirmation");
  });

});

describe("routeflow: GitHub asset downloads", () => {
  it("requests GitHub asset bytes with aria2", () => {
    const r = run(`
      auth=()
      aria2c() {
        local dir file accept=0
        while [ "$#" -gt 0 ]; do
          case "$1" in
            -d) dir=$2; shift ;;
            -o) file=$2; shift ;;
            '--header=Accept: application/octet-stream') accept=1 ;;
          esac
          shift
        done
        if [ "$accept" = 1 ]; then printf asset; else printf '{"metadata":true}'; fi > "$dir/$file"
      }
      curl() { exit 1; }
      download_asset https://api.github.com/assets/1 release 5 "$ROOT"
      cat "$ROOT/release.part"
    `);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("asset");
  });

  it("discards an aria2 response with the wrong byte count and retries with curl", () => {
    const r = run(`
      auth=()
      aria2c() { printf '{"metadata":true}' > "$ROOT/release.part"; }
      curl() { printf asset > "$ROOT/release.part"; }
      download_asset https://api.github.com/assets/1 release 5 "$ROOT"
      cat "$ROOT/release.part"
    `);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("asset");
    expect(r.err).toContain("falling back");
  });

  it("uses authenticated curl for private GitHub assets", () => {
    const r = run(`
      auth=(-H "Authorization: Bearer fixture")
      aria2c() { exit 1; }
      curl() {
        [[ " $* " == *"Authorization: Bearer fixture"* ]] || exit 1
        printf asset > "$ROOT/release.part"
      }
      download_asset https://api.github.com/assets/1 release 5 "$ROOT"
      cat "$ROOT/release.part"
    `);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("asset");
    expect(r.err).toBe("");
  });
});
