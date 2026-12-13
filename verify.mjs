// Check the built /output against the gate's published limits, then rebuild into a second directory
// and compare every byte. Usage: node verify.mjs <kitDir>
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const kit = process.argv[2] ?? "../tr-kit3/token-radar-01-kit";
const out = "out";
const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); console.log((cond ? "PASS " : "FAIL ") + msg); };

// --- screenshots
const shotDir = join(out, "screenshots");
const shots = readdirSync(shotDir).filter((n) => !n.startsWith("."));
ok(shots.length >= 3 && shots.length <= 4, `screenshots count ${shots.length} in 3..4`);
for (const name of shots) {
  ok(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name), `screenshot name ${name}`);
  const size = statSync(join(shotDir, name)).size;
  ok(size <= 524288, `screenshot ${name} ${size} bytes <= 512 KiB`);
  const b = readFileSync(join(shotDir, name));
  ok(b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `screenshot ${name} is a PNG`);
  // PNG IHDR: width at byte 16, height at 20, big endian
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  const long = Math.max(w, h), short = Math.min(w, h);
  ok(long <= 1440 && short >= 800, `screenshot ${name} ${w}x${h}: long <= 1440, short >= 800`);
}

// --- dashboard files
const dashDir = join(out, "dashboard");
const dash = readdirSync(dashDir);
let dashBytes = 0;
for (const n of dash) dashBytes += statSync(join(dashDir, n)).size;
ok(dash.length <= 400, `dashboard files ${dash.length} <= 400`);
ok(dashBytes <= 4194304, `dashboard bytes ${dashBytes} <= 4 MiB`);
let netHit = [];
for (const n of dash) {
  const t = readFileSync(join(dashDir, n), "utf8");
  for (const re of [/https?:\/\//g, /fetch\(/g, /XMLHttpRequest/g, /WebSocket/g, /@import/g, /url\(\s*['"]?https?:/g]) {
    const m = t.match(re);
    if (m) netHit.push(`${n}: ${m[0]} (${m.length})`);
  }
}
ok(netHit.length === 0, `dashboard names no network address ${netHit.join("; ")}`);

// --- board
const boardRaw = readFileSync(join(out, "board.json"), "utf8");
const board = JSON.parse(boardRaw);
const rows = board.rows;
const snap = JSON.parse(readFileSync(join(kit, "input/snapshot.json"), "utf8"));
ok(Array.isArray(rows) && rows.length >= 100 && rows.length <= 4000, `board rows ${rows.length} in 100..4000`);
ok(Buffer.byteLength(boardRaw) <= 8 * 1024 * 1024, `board bytes ${Buffer.byteLength(boardRaw)} <= 8 MiB`);
const slugs = new Set(snap.protocols.map((p) => p.slug));
const seen = new Set();
let rankBad = 0, orderBad = 0, stepBad = [], valueBad = [], slugBad = [];
for (const r of rows) {
  if (seen.has(r.slug)) slugBad.push("dup " + r.slug);
  seen.add(r.slug);
  if (!slugs.has(r.slug)) slugBad.push("unknown " + r.slug);
  if (!/^\S{1,128}$/.test(r.slug)) slugBad.push("shape " + r.slug);
  if (typeof r.name !== "string" || r.name.length === 0) slugBad.push("name " + r.slug);
  if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) valueBad.push(r.slug + " " + r.implied_value_usd);
  if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) stepBad.push(r.slug + " count");
  else for (const s of r.farm_steps) if (typeof s !== "string" || s.trim().length < 20 || s.trim().length > 600) stepBad.push(r.slug + " len " + s.trim().length);
}
ok(slugBad.length === 0, `slugs unique, known and shaped ${slugBad.slice(0, 3).join("; ")}`);
ok(valueBad.length === 0, `implied values safe ints in range ${valueBad.slice(0, 3).join("; ")}`);
ok(stepBad.length === 0, `farm steps 3..12, 20..600 chars ${stepBad.slice(0, 3).join("; ")}`);
const ranks = rows.map((r) => r.rank).sort((a, b) => a - b);
for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) rankBad++;
ok(rankBad === 0, `ranks are 1..${rows.length} once each`);
for (let i = 1; i < rows.length; i++) if (rows[i].implied_value_usd > rows[i - 1].implied_value_usd) orderBad++;
ok(orderBad === 0, `implied value does not rise as rank ascends`);
const distinct = new Set(rows.map((r) => r.implied_value_usd)).size;
ok(rows.length < 2 || distinct > 1, `board ranks by value (${distinct} distinct values)`);
const missing = snap.watchlist.filter((s) => !seen.has(s));
ok(missing.length === 0, `watchlist coverage ${snap.watchlist.length - missing.length}/${snap.watchlist.length} ${missing.slice(0, 5).join(",")}`);
const preTokenRule = (p) => p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));
const liveInBoard = rows.filter((r) => !preTokenRule(bySlug.get(r.slug)));
ok(liveInBoard.length === 0, `board holds only pre-token protocols ${liveInBoard.slice(0, 3).map((r) => r.slug).join(",")}`);

// --- the page's own arithmetic matches board.json for every row
const data = JSON.parse(readFileSync(join(out, "data.js"), "utf8").slice("window.RADAR=".length).replace(/;\s*$/, ""));
const M = data.model;
const mismatch = [];
for (const r of data.rows) {
  const growth = Math.min(M.growth_cap, Math.max(M.growth_floor, r.change_7d === null ? 0 : r.change_7d));
  const growthMult = 1 + (growth / 100) * M.growth_weight;
  const age = r.age_days === null ? M.unknown_age_days : r.age_days;
  const maturity = Math.min(M.maturity_ceiling, Math.max(M.maturity_floor, r.runway_days > 0 ? age / r.runway_days : 1));
  const implied = Math.max(1, Math.round(Math.max(1, r.tvl_usd) * r.peer_multiple * maturity * growthMult * r.launch_odds));
  if (implied !== r.implied_value_usd) mismatch.push(r.slug);
  if (!(r.low_value_usd <= r.implied_value_usd && r.high_value_usd >= r.implied_value_usd)) mismatch.push(r.slug + " range");
}
ok(mismatch.length === 0, `the page recomputes every row to its board value (${data.rows.length} rows) ${mismatch.slice(0, 3).join(",")}`);
const rowSlugs = new Set(rows.map((r) => r.slug));
const dataOnly = data.rows.filter((r) => !rowSlugs.has(r.slug));
ok(dataOnly.length === 0, `data.js rows are board.json rows (${data.rows.length} vs ${rows.length})`);

// --- dossier is exactly what the vendored library writes
const dossierPath = join(out, "dossier.json");
const before = readFileSync(dossierPath);
const dossier = JSON.parse(before.toString("utf8"));
ok(dossier.schema === "makefun/dossier/v1", `dossier schema ${dossier.schema}`);
ok(before.length <= 1.5 * 1024 * 1024, `dossier bytes ${before.length} <= 1.5 MiB`);
ok(dossier.images.length === shots.length, `dossier images ${dossier.images.length}`);
const textBytes = Buffer.byteLength(dossier.text, "utf8");
ok(textBytes <= 65536, `dossier text ${textBytes} bytes <= 65536`);
const cut = /not shown|left out/.test(dossier.text);
console.log((cut ? "NOTE " : "PASS ") + "dossier text: " + (cut ? "some source was cut at the 64 KiB cap" : "every source file is shown whole"));

// --- determinism: a second run writes the same board and data
const out2 = "out-det";
rmSync(out2, { recursive: true, force: true });
mkdirSync(join(out2, "screenshots"), { recursive: true });
for (const n of shots) {
  writeFileSync(join(out2, "screenshots", n), readFileSync(join(shotDir, n)));
}
execFileSync(process.execPath, ["main.ts", "--input", join(kit, "input/snapshot.json"), "--output", out2], { env: { ...process.env, MAKEFUN_OUTPUT_DIR: out2 }, stdio: "pipe" });
for (const f of ["board.json", "data.js", "dossier.json"]) {
  const a = readFileSync(join(out, f));
  const b = readFileSync(join(out2, f));
  ok(a.equals(b), `${f} is byte-identical across two runs (${a.length} bytes)`);
}
rmSync(out2, { recursive: true, force: true });

console.log("\n" + (fail.length === 0 ? "ALL CHECKS PASSED" : fail.length + " CHECKS FAILED"));
process.exit(fail.length === 0 ? 0 : 1);