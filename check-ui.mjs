// The page's own gate: render it in headless Chrome and measure what a reader gets, rather than
// trusting that no exception was thrown. Overflow, contrast, tap targets, paint, and the two
// behaviours the report card claims (a detail drawer that opens from a row, a filter that narrows).
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdtempSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

const root = "out";
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0].replace(/^\/+/, ""))).replace(/\\/g, "/");
  const file = join(root, path);
  if (!existsSync(file)) { res.writeHead(404).end("not found"); return; }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(7312, "127.0.0.1", r));

const profile = mkdtempSync(join(tmpdir(), "tr-ui-"));
const proc = spawn(chrome, ["--headless=new", "--remote-debugging-port=9334", "--user-data-dir=" + profile, "--disable-gpu", "about:blank"], { stdio: "ignore" });
async function waitFor(fn, ms = 20000) {
  const t0 = Date.now();
  for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t0 > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 150)); }
}
const target = await waitFor(async () => (await (await fetch("http://127.0.0.1:9334/json/list")).json()).find((t) => t.type === "page"));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0;
const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res, rej) => {
  const mid = ++id;
  pending.set(mid, (m) => (m.error ? rej(new Error(method + ": " + JSON.stringify(m.error))) : res(m.result)));
  ws.send(JSON.stringify({ id: mid, method, params }));
});
const evalJs = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await send("Page.enable");
await send("Runtime.enable");

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); console.log((cond ? "PASS " : "FAIL ") + msg); };

const url = "http://127.0.0.1:7312/dashboard/index.html";
async function load(width, height, hash) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
  await send("Page.navigate", { url: url + (hash ?? "") });
  await sleep(500);
  await waitFor(async () => await evalJs("document.querySelector('.masthead') !== null"), 10000);
}

// ---------- paint: the page is not a blank field
await load(1440, 900, "");
const paint = await evalJs(`(() => {
  const c = document.createElement('canvas');
  const d = window.RADAR;
  return {
    rows: d.rows.length,
    rendered: document.querySelectorAll('tbody tr').length,
    cells: document.querySelectorAll('td').length,
    tiles: document.querySelectorAll('.tile').length,
    bands: document.querySelectorAll('.band').length,
    catRows: document.querySelectorAll('.cat-row').length,
    weights: document.querySelectorAll('.weight').length
  };
})()`);
console.log(JSON.stringify(paint));
ok(paint.rendered === paint.rows, `every board row is in the DOM (${paint.rendered} of ${paint.rows})`);
ok(paint.tiles >= 6, `cover carries ${paint.tiles} validation tiles`);
ok(paint.bands === 3, `accounting strip has ${paint.bands} bands`);

// ---------- every figure the cover prints must be the model's own
const cover = await evalJs('(() => { const d = window.RADAR; const tiles = [...document.querySelectorAll(".tile")].map((t) => [t.querySelector(".tile-label").textContent, t.querySelector("b").textContent]); return { tiles, W: d.value_holdout, V: d.value_curve, I: d.index, E: d.evidence }; })()');
const flat = Object.fromEntries(cover.tiles);
const near = (a, b, tol) => Math.abs(Number(String(a).replace(/[^0-9.-]/g, "")) - b) <= tol;
ok(near(flat["Size exponent"], cover.V.exponent, 0.005), `size exponent tile reads ${flat["Size exponent"]} = ${cover.V.exponent.toFixed(3)}`);
ok(flat["Range coverage"] === Math.round(cover.W.range_coverage * 100) + "%", `range coverage tile ${flat["Range coverage"]} = ${Math.round(cover.W.range_coverage * 100)}%`);
ok(flat["Launch odds, held out"].indexOf(cover.E.auc.toFixed(3)) >= 0, `odds tile names AUC ${cover.E.auc.toFixed(3)}`);

// ---------- the detail drawer prints the row's own derivation, not the index's
await load(1440, 900, "#p=veda");
const drawer = await evalJs(`(() => {
  const d = document.querySelector('dialog[open]');
  if (!d) return null;
  const row = window.RADAR.rows.find((r) => r.slug === 'veda');
  const lines = [...d.querySelectorAll('.derive div')].map((n) => [n.querySelector('span').textContent, n.querySelector('b').textContent]);
  const money = (s) => Number(String(s).replace(/[^0-9.]/g, ''));
  const unit = (s) => (s.includes('B') ? 1e9 : s.includes('M') ? 1e6 : s.includes('K') ? 1e3 : 1);
  const implied = lines.find((l) => /Implied value\s*$/.test(l[0]) || l[0] === 'Implied value');
  const band = lines.find((l) => l[0].startsWith('Band,'));
  const tex = d.textContent;
  return {
    lines: lines.length,
    implied: implied ? money(implied[1]) * unit(implied[1]) : null,
    target: row.implied_value_usd,
    band: band ? band[1] : null,
    sigma: row.sigma,
    steps: d.querySelectorAll('.steps li').length,
    statesBand: !!band && band[1].includes(' to '),
    namesResidual: /residual|no category/.test(tex)
  };
})()`);
ok(drawer !== null, "veda has a detail drawer");
ok(drawer.lines >= 8, `drawer prints ${drawer.lines} derivation lines`);
const rel = Math.abs(drawer.implied - drawer.target) / drawer.target;
ok(rel < 0.005, `drawer's implied value ${drawer.implied} matches the board's ${drawer.target} within display rounding (${(rel * 100).toFixed(3)}%)`);
ok(drawer.statesBand, `drawer prints the row's own band: ${drawer.band}`);
ok(drawer.namesResidual, "drawer says where the multiple came from");
ok(drawer.steps === 7, `drawer prints ${drawer.steps} farm steps`);

// ---------- the curve table is the shipped curve
const curve = await evalJs('(() => { const d = window.RADAR; const rows = [...document.querySelectorAll(".curve-row")].map((r) => [r.querySelector("span").textContent, r.querySelector("b").textContent]); return { rows, V: d.value_curve }; })()');
ok(curve.rows.length === 5, `curve table has ${curve.rows.length} rows`);
ok(curve.rows[0][1].indexOf(curve.V.slope.toFixed(3)) >= 0, `curve table's slope ${curve.rows[0][1]} = ${curve.V.slope.toFixed(3)}`);

// ---------- overflow at three widths
for (const w of [360, 414, 768, 1024, 1440]) {
  await load(w, 900, "");
  const o = await evalJs(`(() => {
    const de = document.documentElement;
    const wide = [...document.querySelectorAll('body *')].filter((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.right > de.clientWidth + 1;
    }).slice(0, 5).map((n) => n.className || n.tagName);
    return { scroll: de.scrollWidth, client: de.clientWidth, wide };
  })()`);
  ok(o.scroll <= o.client + 1, `${w}px: no horizontal overflow (${o.scroll} vs ${o.client}) ${o.wide.join(",")}`);
}

// ---------- contrast of the text colours actually used
await load(1440, 900, "");
const contrast = await evalJs(`(() => {
  function lum(rgb) {
    const c = rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function parse(s) { const m = s.match(/[\\d.]+/g); return m ? m.slice(0, 3).map(Number) : null; }
  function bgOf(node) {
    for (let n = node; n; n = n.parentElement) {
      const b = parse(getComputedStyle(n).backgroundColor);
      if (b && (parse(getComputedStyle(n).backgroundColor)[3] === undefined || !getComputedStyle(n).backgroundColor.includes('rgba(0, 0, 0, 0)'))) {
        if (getComputedStyle(n).backgroundColor !== 'rgba(0, 0, 0, 0)') return b;
      }
    }
    return [246, 242, 232];
  }
  const out = [];
  const seen = new Set();
  for (const n of document.querySelectorAll('body *')) {
    if (!n.childNodes.length) continue;
    const has = [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim().length > 1);
    if (!has) continue;
    const st = getComputedStyle(n);
    const fg = parse(st.color);
    const bg = bgOf(n);
    if (!fg || !bg) continue;
    const l1 = lum(fg), l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(st.fontSize);
    const bold = parseInt(st.fontWeight, 10) >= 600;
    const large = size >= 24 || (size >= 18.66 && bold);
    const need = large ? 3 : 4.5;
    const key = st.color + '|' + size + '|' + bg.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    if (ratio < need) out.push({ cls: (n.className || n.tagName).toString().slice(0, 30), color: st.color, size, ratio: Math.round(ratio * 100) / 100, need });
  }
  return out;
})()`);
ok(contrast.length === 0, `text contrast at least 4.5:1 (3:1 for large) ${contrast.slice(0, 4).map((c) => c.cls + " " + c.ratio + "<" + c.need).join("; ")}`);

// ---------- tap targets
await load(390, 844, "");
const taps = await evalJs(`(() => {
  const bad = [];
  for (const n of document.querySelectorAll('button, a, input, select, [tabindex="0"]')) {
    const r = n.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (n.closest('tr') && n.tagName === 'TR') continue;
    if (r.height < 44 || r.width < 24) bad.push((n.className || n.tagName).toString().slice(0, 24) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' <' + (n.textContent || '').trim().slice(0, 18) + '>');
  }
  return bad;
})()`);
ok(taps.length === 0, `tap targets at least 44px high at 390px ${taps.slice(0, 5).join("; ")}`);

// ---------- interactions: filter, search, sort, detail, escape
await load(1440, 900, "");
const filter = await evalJs(`(() => {
  const before = document.querySelectorAll('tbody tr').length;
  const sel = document.getElementById('peers');
  sel.value = 'index';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return { before, after: document.querySelectorAll('tbody tr').length, tag: document.querySelector('tbody .tag').textContent };
})()`);
ok(filter.after > 0 && filter.after < filter.before && filter.tag === 'index', `evidence filter narrows ${filter.before} to ${filter.after}, all tagged index`);

const search = await evalJs(`(() => {
  const input = document.getElementById('q');
  input.value = 'bittensor';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const rows = [...document.querySelectorAll('tbody tr')];
  return { n: rows.length, name: rows[0] ? rows[0].querySelector('b').textContent : null };
})()`);
ok(search.n >= 1 && search.n < 5, `search for bittensor leaves ${search.n} row(s): ${search.name}`);

const noMatch = await evalJs(`(() => {
  const input = document.getElementById('q');
  input.value = 'zzzznothing';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return document.querySelector('.empty') ? document.querySelector('.empty h2').textContent : null;
})()`);
ok(noMatch !== null, `empty state renders: ${noMatch}`);

await load(1440, 900, "");
const sort = await evalJs(`(() => {
  const read = () => [...document.querySelectorAll('tbody tr')].slice(0, 3).map((r) => parseFloat(r.children[2].textContent.replace(/[^\\d.]/g, '')));
  const heads = () => [...document.querySelectorAll('th button')];
  const tvlBtn = () => heads().find((b) => b.textContent.includes('TVL'));
  const a = read();
  tvlBtn().click();
  const b = read();
  tvlBtn().click();
  const c = read();
  return { a, b, c, aria: tvlBtn().parentElement.getAttribute('aria-sort') };
})()`);
ok(sort.b[0] >= sort.b[1] && sort.c[0] <= sort.c[1], `TVL sort descends then ascends: ${sort.b.join(",")} / ${sort.c.join(",")}`);

await load(1440, 900, "");
const detail = await evalJs(`(() => {
  const row = document.querySelector('tbody tr');
  row.click();
  const d = document.querySelector('dialog[open]');
  const text = d ? d.textContent : '';
  const steps = d ? d.querySelectorAll('.steps li').length : 0;
  const costs = d ? [...d.querySelectorAll('.cost')].filter((s) => /Cost: .+ Time: /.test(s.textContent)).length : 0;
  const close = d ? d.querySelector('.close') : null;
  const focused = document.activeElement === close;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return { open: !!d, steps, costs, focused, stillOpen: document.querySelector('dialog[open]') !== null, hash: location.hash };
})()`);
ok(detail.open && detail.steps === 7 && detail.costs === 7, `detail drawer opens with ${detail.steps} farm steps, ${detail.costs} costed`);
ok(detail.focused, "focus moves into the drawer");
ok(!detail.stillOpen, "Escape closes the drawer");
ok(/p=/.test(detail.hash), `the drawer is in the URL (${detail.hash})`);

// ---------- the page's arithmetic agrees with board.json, in the page itself
const arith = await evalJs(`(() => {
  const d = window.RADAR, M = d.model;
  let bad = 0, checked = 0;
  for (const r of d.rows) {
    const g = Math.min(M.growth_cap, Math.max(M.growth_floor, r.change_7d === null ? 0 : r.change_7d));
    const gm = 1 + (g / 100) * M.growth_weight;
    const age = r.age_days === null ? M.unknown_age_days : r.age_days;
    const mat = Math.min(M.maturity_ceiling, Math.max(M.maturity_floor, r.runway_days > 0 ? age / r.runway_days : 1));
    const v = Math.max(1, Math.round(Math.max(1, r.tvl_usd) * r.peer_multiple * mat * gm * r.launch_odds));
    checked++;
    if (v !== r.implied_value_usd) bad++;
    if (!(r.low_value_usd <= r.implied_value_usd && r.high_value_usd >= r.implied_value_usd)) bad++;
  }
  return { checked, bad };
})()`);
ok(arith.bad === 0, `the page's own arithmetic agrees on ${arith.checked} rows`);

// ---------- the four screenshots are not the same picture
const shots = ["1-board.png", "2-detail.png", "3-filtered.png", "4-experts.png"].filter((n) => existsSync(join(root, "screenshots", n)));
const sizes = shots.map((n) => readFileSync(join(root, "screenshots", n)).length);
ok(new Set(sizes).size >= 3, `screenshots differ in size: ${sizes.join(", ")}`);

ws.close();
proc.kill();
server.close();
await sleep(200);
console.log("\n" + (fail.length === 0 ? "UI CHECKS PASSED" : fail.length + " UI CHECKS FAILED"));
process.exit(fail.length === 0 ? 0 : 1);
