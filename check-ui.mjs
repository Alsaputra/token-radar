import { createServer } from "node:http";
import { readFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, extname, normalize } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const server = createServer((req, res) => { const p = normalize(decodeURIComponent((req.url ?? "/").split("?")[0].replace(/^\/+/, ""))).replace(/\\/g, "/"); const f = join("out", p); if (!existsSync(f)) { res.writeHead(404).end(); return; } res.writeHead(200, { "content-type": types[extname(f)] ?? "" }).end(readFileSync(f)); });
await new Promise((r) => server.listen(7314, "127.0.0.1", r));
const profile = mkdtempSync(join(tmpdir(), "tr-r-"));
const proc = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--remote-debugging-port=9336", "--user-data-dir=" + profile, "--hide-scrollbars", "--disable-gpu", "about:blank"], { stdio: "ignore" });
async function waitFor(fn, ms = 15000) { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) throw new Error("timeout"); await new Promise((r) => setTimeout(r, 150)); } }
const target = await waitFor(async () => (await (await fetch("http://127.0.0.1:9336/json/list")).json()).find((t) => t.type === "page"));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (m, p = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, (x) => (x.error ? rej(new Error(JSON.stringify(x.error))) : res(x.result))); ws.send(JSON.stringify({ id: mid, method: m, params: p })); });
const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true })).result.value;
await send("Page.enable");
const results = [];
for (const width of [360, 768, 1440]) {
  await send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 });
  await send("Page.navigate", { url: "http://127.0.0.1:7314/dashboard/index.html?w=" + width });
  await new Promise((r) => setTimeout(r, 900));
  const r = await ev(`(() => {
    const de = document.documentElement;
    const overflow = de.scrollWidth - de.clientWidth;
    const small = [];
    for (const b of document.querySelectorAll('button, input, select, a[href]')) {
      const rc = b.getBoundingClientRect();
      if (rc.width > 0 && rc.height > 0 && rc.height < 44) small.push(b.tagName + '.' + b.className + ' ' + Math.round(rc.height) + 'px');
    }
    // contrast of body text against the paper
    const lum = (c) => { const [r,g,b] = c.match(/\\d+/g).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126*r + 0.7152*g + 0.0722*b; };
    const ratio = (a, b) => { const L1 = lum(a), L2 = lum(b); return ((Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05)).toFixed(2); };
    const bg = getComputedStyle(document.body).backgroundColor;
    const probe = ['.sub', '.name .sub', 'th', '.deck', '.foot', '.cost', '.note', '.kicker'].map((sel) => {
      const n = document.querySelector(sel); if (!n) return null;
      const cs = getComputedStyle(n);
      return { sel, color: cs.color, size: cs.fontSize, ratio: ratio(cs.color, bg) };
    }).filter(Boolean);
    const compressed = [...document.querySelectorAll('tbody tr')].slice(0,3).map(tr => ({ h: Math.round(tr.getBoundingClientRect().height), cells: tr.children.length }));
    return { width: ${width}, overflow, small, probe, compressed, rowCount: document.querySelectorAll('tbody tr').length };
  })()`);
  results.push(r);
  if (width === 360) {
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(tmpdir(), "tr-360.png"), Buffer.from(shot.data, "base64"));
  }
}
console.log(JSON.stringify(results, null, 1));
ws.close(); proc.kill(); server.close();
