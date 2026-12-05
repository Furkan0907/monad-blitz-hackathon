// Records the demo in headless Edge via CDP screencast: node rec.mjs <amm|shield> <url>
// Writes frames to video/rec-<name>/NNNNN.jpg plus frames.txt (ffmpeg concat list with real durations).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const name = process.argv[2];
const url = process.argv[3] ?? "http://localhost:5173";
const outDir = path.join(here, `rec-${name}`);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const edge = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const profile = path.join(here, ".edge-profile");
const port = 9333;
const proc = spawn(edge, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=1280,720", "--hide-scrollbars", "--disable-gpu", "about:blank"], { stdio: "ignore" });

let targets;
for (let i = 0; i < 50; i++) {
  try {
    targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    if (targets.some((t) => t.type === "page")) break;
  } catch {}
  await sleep(200);
}
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const frames = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m.result ?? m.error);
    pending.delete(m.id);
  } else if (m.method === "Page.screencastFrame") {
    const { data, metadata, sessionId } = m.params;
    const file = String(frames.length).padStart(5, "0") + ".jpg";
    fs.writeFileSync(path.join(outDir, file), Buffer.from(data, "base64"));
    frames.push({ file, t: metadata.timestamp });
    send("Page.screencastFrameAck", { sessionId });
  }
});
const send = (method, params = {}) =>
  new Promise((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const js = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }))?.result?.value;
const clickText = (t) => js(`(() => { const b = [...document.querySelectorAll("button")].find(b => b.textContent.includes(${JSON.stringify(t)})); if (!b) return false; b.click(); return true; })()`);
const glide = (expr) =>
  js(`new Promise(res => { const target = (${expr}); if (target === null) return res("not found"); const s0 = document.scrollingElement.scrollTop, d = target - s0, t0 = performance.now();
    const f = n => { const p = Math.min(1, (n - t0) / 900); const e = p < .5 ? 2*p*p : 1 - Math.pow(-2*p + 2, 2) / 2; document.scrollingElement.scrollTop = s0 + d * e; p < 1 ? requestAnimationFrame(f) : res(document.scrollingElement.scrollTop); };
    requestAnimationFrame(f); })`);
const scrollToText = (t, offset = 20) =>
  glide(`(() => { const q = ${JSON.stringify(t)}; const el = [...document.querySelectorAll("body *")].find(e => e.textContent.includes(q) && ![...e.children].some(c => c.textContent.includes(q))); return el ? el.getBoundingClientRect().top + document.scrollingElement.scrollTop - ${offset} : null; })()`);
const waitText = async (t, timeout = 60000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await js(`document.body.innerText.includes(${JSON.stringify(t)})`)) return true;
    await sleep(250);
  }
  return false;
};
const log = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(5), ...a);

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url });
await sleep(4000);

await sleep(1200);
console.log("dims", await js(`JSON.stringify([document.scrollingElement.scrollHeight, innerHeight, document.visibilityState, (document.scrollingElement.scrollTop = 200, document.scrollingElement.scrollTop)])`)); await js(`document.scrollingElement.scrollTop = 0`);

await send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 });
const T0 = Date.now();
// keep frames flowing even when nothing changes (tiny invisible repaint)
const ticker = setInterval(() => js(`document.title = document.title`), 200);

if (name === "amm") {
  await sleep(6500);
  log("click run", await clickText("Sandviç saldırısını çalıştır"));
  await waitText("botun kârı", 60000);
  await waitText("Saldırı olmasa", 60000);
  log("result");
  await sleep(2500);
  log("scroll", await scrollToText("kurbanın kaybı", 260));
  await sleep(6000);
} else {
  await sleep(1000);
  log("mode on", await clickText("Kalkan AÇIK"));
  await sleep(2500);
  log("click run", await clickText("Aynı emirleri Kalkan'a gönder"));
  await waitText("aynı tura girdi", 60000);
  log("placed");
  await sleep(2500);
  log("scroll", await glide(`document.scrollingElement.scrollTop + 215`)); // bring the depth chart into view
  await waitText("bot da dahil herkesle aynı fiyattan", 90000);
  log("settled");
  log("scroll", await scrollToText("Kalkan'da", 20));
  await sleep(4000);
  log("scroll", await scrollToText("bot da dahil herkesle aynı fiyattan", 330));
  await sleep(4500);
}
clearInterval(ticker);
await send("Page.stopScreencast");
await sleep(300);

// ffmpeg concat list with real frame durations
const lines = [];
for (let i = 0; i < frames.length; i++) {
  const d = i + 1 < frames.length ? frames[i + 1].t - frames[i].t : 0.5;
  lines.push(`file '${frames[i].file}'`, `duration ${Math.max(0.01, d).toFixed(3)}`);
}
lines.push(`file '${frames.at(-1).file}'`);
fs.writeFileSync(path.join(outDir, "frames.txt"), lines.join("\n"));
log(`frames: ${frames.length}, span ${(frames.at(-1).t - frames[0].t).toFixed(1)} s`);
ws.close();
proc.kill();
process.exit(0);
