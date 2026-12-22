// Photographs the homepage's product shots (drawn in HTML and CSS) so other
// pages can show the app with a plain <img>. Run by hand after changing them:
//   npm run render:shots        (needs Google Chrome; CHROME overrides its path)
import { spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";

const shots = {
  editor: "[data-hero-shot]",
  sync: "section[aria-labelledby=c-sync] .lx",
  errors: "section[aria-labelledby=c-errors] .lx",
  ai: "section[aria-labelledby=c-ai] .lx",
  citations: "section[aria-labelledby=c-cite] .lx-stack",
  review: "section[aria-labelledby=c-review] .lx",
};
const root = process.cwd();
const output = join(root, "assets/shots");
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp" };

const server = createServer((request, response) => {
  let path = join(root, normalize(decodeURIComponent(new URL(request.url, "http://local").pathname)));
  if (existsSync(path) && statSync(path).isDirectory()) path = join(path, "index.html");
  if (!path.startsWith(root) || !existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const profile = mkdtempSync(join(tmpdir(), "latexdo-shots-"));
const browser = spawn(chrome, ["--headless", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"]);

try {
  const endpoint = await new Promise((resolve, reject) => {
    let log = "";
    browser.on("error", reject);
    browser.on("exit", () => reject(new Error(`Chrome stopped early.\n${log}`)));
    browser.stderr.on("data", (data) => {
      log += data;
      const url = log.match(/ws:\/\/\S+/)?.[0];
      if (url) resolve(url);
    });
  });
  const socket = new WebSocket(endpoint);
  await new Promise((resolve) => { socket.onopen = resolve; });
  const pending = new Map();
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(message.error.message));
    else waiting.resolve(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  // Reduced motion shows every scene in its finished state.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, sessionId);
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` }, sessionId);
  await evaluate("new Promise((done) => document.readyState === 'complete' ? done() : addEventListener('load', done))");
  await evaluate(`document.head.insertAdjacentHTML("beforeend", "<style>html{scroll-behavior:auto!important}*{animation:none!important;transition:none!important}.h-reveal{opacity:1!important;transform:none!important}.site-header,[class*=consent]{display:none!important}.lx-fit,.lx-fit *{box-shadow:none}</style>"); new Promise((done) => setTimeout(done, 1200))`);

  mkdirSync(output, { recursive: true });
  for (const [name, selector] of Object.entries(shots)) {
    const box = await evaluate(`(async () => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      element.scrollIntoView({ block: "center" });
      await new Promise((done) => setTimeout(done, 250));
      const { left, top, width, height } = element.getBoundingClientRect();
      return { x: left + scrollX, y: top + scrollY, width, height };
    })()`);
    if (!box?.width) throw new Error(`No product shot found for ${name}`);
    const { data } = await send("Page.captureScreenshot", {
      format: "webp", quality: 86, captureBeyondViewport: true, clip: { ...box, scale: 1600 / box.width },
    }, sessionId);
    writeFileSync(join(output, `${name}.webp`), Buffer.from(data, "base64"));
    console.log(`${name}: 1600x${Math.round((box.height * 1600) / box.width)}`);
  }
  socket.close();
} finally {
  server.close();
  server.closeAllConnections();
  if (browser.exitCode === null) {
    const exited = new Promise((resolve) => browser.on("exit", resolve));
    browser.kill();
    await exited;
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
