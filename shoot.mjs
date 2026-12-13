// Screenshot the built dashboard in headless Chrome over CDP at 1440x900. Four states:
// the board, one protocol's detail drawer, a filtered board, and the category-multiples panel.
// Each shot must show what its name says, so the script asserts the visible state before capturing.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

const root = process.argv[2] ?? "out";
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
if (!existsSync(chrome)) throw new Error("no chrome at " + chrome);

const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0].replace(/^\/+/, ""))).replace(/\\/g, "/");
  const file = join(root, path);
  if (!existsSync(file)) { res.writeHead(404).end("not found"); return; }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(7311, "127.0.0.1", r));

const profile = mkdtempSync(join(tmpdir(), "tr-chrome-"));
const proc = spawn(chrome, [
  "--headless=new", "--remote-debugging-port=9333", "--user-data-dir=" + profile,
  "--hide-scrollbars", "--disable-gpu", "--force-device-scale-factor=1",
  "--window-size=1440,900", "about:blank",
], { stdio: "ignore" });

async function waitFor(fn, ms = 20000) {
  const started = Date.now();
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch {}
    if (Date.now() - started > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 150));
  }
}
const target = await waitFor(async () => (await (await fetch("http://127.0.0.1:9333/json/list")).json()).find((t) => t.type === "page"));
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
const evalJs = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Emulation.setScrollbarsHidden", { hidden: true });

const base = "http://127.0.0.1:7311/dashboard/index.html";
const states = [
  {
    name: "1-board.png",
    hash: "",
    ready: "document.querySelectorAll('tbody tr').length > 200 && document.querySelector('.controls') !== null",
    expect: "cover with validation tiles, accounting strip, controls, 241-row board",
  },
  {
    name: "2-detail.png",
    hash: "#p=bittensor-dtao",
    ready: "document.querySelector('dialog[open]') !== null && document.querySelector('dialog').textContent.includes('dTAO')",
    expect: "detail drawer open for Bittensor Dtao",
    settle: 500,
  },
  {
    name: "3-filtered.png",
    hash: "#category=Dexs&peers=peers",
    ready: "(() => { const rows = document.querySelectorAll('tbody tr'); const cats = [...rows].every((r) => r.querySelector('.sub').textContent.startsWith('Dexs')); return rows.length > 2 && rows.length < 60 && cats && document.querySelector('dialog[open]') === null; })()",
    expect: "filtered board: Dexs only, 3+ peers",
  },
  {
    name: "4-multiples.png",
    hash: "",
    ready: "document.querySelector('tbody tr') !== null",
    scroll: "window.scrollTo(0, document.querySelector('.panel.model').getBoundingClientRect().top + window.scrollY - 90)",
    expect: "category evidence and model weights panel",
    check: "(() => { const p = document.querySelector('.panel.model'); if (!p) return false; const r = p.getBoundingClientRect(); return r.top >= 0 && r.top < 260 && document.querySelectorAll('.weight').length === 7 && document.querySelector('dialog[open]') === null; })()",
  },
];

for (const s of states) {
  await send("Page.navigate", { url: base + "?s=" + s.name + s.hash });
  await sleep(400);
  await waitFor(async () => await evalJs(s.ready), 10000);
  if (s.scroll) { await evalJs(s.scroll); await sleep(250); }
  if (s.settle) await sleep(s.settle);
  if (s.check && !(await evalJs(s.check))) throw new Error(s.name + ": state check failed");
  const shot = await send("Page.captureScreenshot", { format: "png" });
  const bytes = Buffer.from(shot.data, "base64");
  if (bytes.length < 20_000) throw new Error(s.name + " is only " + bytes.length + " bytes, likely a blank page");
  writeFileSync(join(root, "screenshots", s.name), bytes);
  console.log(s.name, bytes.length, "bytes -", s.expect);
}

ws.close();
proc.kill();
server.close();
await sleep(300);
