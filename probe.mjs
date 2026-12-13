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
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(7312, "127.0.0.1", r));
const profile = mkdtempSync(join(tmpdir(), "tr-probe-"));
const proc = spawn(chrome, ["--headless=new", "--remote-debugging-port=9334", "--user-data-dir=" + profile, "--hide-scrollbars", "--disable-gpu", "--window-size=1440,900", "about:blank"], { stdio: "ignore" });
async function waitFor(fn, ms = 15000) { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 150)); } }
const target = await waitFor(async () => (await (await fetch("http://127.0.0.1:9334/json/list")).json()).find((t) => t.type === "page"));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result))); ws.send(JSON.stringify({ id: mid, method, params })); });
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: "http://127.0.0.1:7312/dashboard/index.html" });
await new Promise((r) => setTimeout(r, 900));
const probe = await send("Runtime.evaluate", {
  expression: `(() => {
    const out = [];
    for (const [x, y] of [[100, 613], [100, 675], [80, 550], [1200, 613]]) {
      const e = document.elementFromPoint(x, y);
      out.push({ x, y, tag: e && e.tagName, cls: e && e.className, text: e && (e.textContent || '').slice(0, 40), rect: e && e.getBoundingClientRect().toJSON() });
    }
    const tr = document.querySelector('tbody tr');
    return { out, trRect: tr.getBoundingClientRect().toJSON(), cells: [...tr.children].map((c) => ({ cls: c.className, w: Math.round(c.getBoundingClientRect().width), html: c.innerHTML.slice(0, 160) })) };
  })()`,
  returnByValue: true,
});
console.log(JSON.stringify(probe.result.value, null, 1));
ws.close(); proc.kill(); server.close();
