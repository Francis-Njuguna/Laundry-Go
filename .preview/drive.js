/**
 * Minimal Chrome DevTools Protocol driver for previewing the LaundryGo apps.
 * Usage: node drive.js <port> <url> <shotPath> [stepsJsonFile]
 *
 * Connects to an already-running Edge/Chrome with --remote-debugging-port,
 * captures console + page errors + failed requests, runs optional steps,
 * then screenshots. Exists because no Playwright/Puppeteer is installed.
 */
const WebSocket = require("ws");
const fs = require("fs");
const http = require("http");

const [, , PORT, URL_, SHOT, STEPS_FILE] = process.argv;
const steps = STEPS_FILE ? JSON.parse(fs.readFileSync(STEPS_FILE, "utf8")) : [];

const getJSON = (path) =>
  new Promise((res, rej) => {
    http
      .get({ host: "127.0.0.1", port: PORT, path }, (r) => {
        let b = "";
        r.on("data", (d) => (b += d));
        r.on("end", () => res(JSON.parse(b)));
      })
      .on("error", rej);
  });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // Find (or create) a page target.
  let targets = await getJSON("/json/list");
  let page = targets.find((t) => t.type === "page");
  if (!page) {
    await getJSON("/json/new?about:blank");
    await sleep(500);
    targets = await getJSON("/json/list");
    page = targets.find((t) => t.type === "page");
  }

  const ws = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0;
  const pending = new Map();
  const logs = [];
  const errors = [];
  const netfail = [];

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve) => {
      const msgId = ++id;
      pending.set(msgId, resolve);
      ws.send(JSON.stringify({ id: msgId, method, params, sessionId }));
    });

  ws.on("message", (raw) => {
    const msg = JSON.parse(raw);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg.result ?? msg.error);
      pending.delete(msg.id);
      return;
    }
    switch (msg.method) {
      case "Runtime.consoleAPICalled": {
        const text = (msg.params.args || [])
          .map((a) => a.value ?? a.description ?? a.unserializableValue ?? `[${a.type}]`)
          .join(" ");
        logs.push(`${msg.params.type}: ${text}`);
        break;
      }
      case "Runtime.exceptionThrown": {
        const d = msg.params.exceptionDetails;
        errors.push(d.exception?.description || d.text || JSON.stringify(d));
        break;
      }
      case "Log.entryAdded": {
        const e = msg.params.entry;
        if (e.level === "error") errors.push(`[${e.source}] ${e.text} ${e.url || ""}`);
        break;
      }
      case "Network.loadingFailed":
        netfail.push(`${msg.params.type} ${msg.params.errorText}`);
        break;
    }
  });

  await new Promise((r) => ws.on("open", r));

  await send("Runtime.enable");
  await send("Log.enable");
  await send("Network.enable");
  await send("Page.enable");

  await send("Page.navigate", { url: URL_ });
  await sleep(3500);

  // Run steps: {eval} to execute JS, {wait} to pause, {reload} to reload.
  for (const s of steps) {
    if (s.eval) {
      const r = await send("Runtime.evaluate", {
        expression: s.eval,
        awaitPromise: true,
        returnByValue: true,
      });
      const v = r?.result?.value;
      if (v !== undefined) console.log(`STEP ${s.label || ""} => ${JSON.stringify(v)}`);
      if (r?.exceptionDetails)
        console.log(`STEP ${s.label || ""} THREW: ${r.exceptionDetails.exception?.description}`);
    }
    if (s.reload) {
      await send("Page.navigate", { url: s.reload === true ? URL_ : s.reload });
    }
    await sleep(s.wait ?? 1200);
  }

  // Report what the DOM actually contains.
  const dom = await send("Runtime.evaluate", {
    expression: `(() => {
      const root = document.getElementById('root');
      const txt = (document.body.innerText || '').trim().replace(/\\n{2,}/g, '\\n');
      return JSON.stringify({
        url: location.href,
        rootChildren: root ? root.children.length : -1,
        htmlLen: root ? root.innerHTML.length : -1,
        buttons: [...document.querySelectorAll('button')].map(b => b.innerText.trim()).slice(0, 12),
        text: txt.slice(0, 1800)
      });
    })()`,
    returnByValue: true,
  });

  console.log("=== DOM ===");
  console.log(dom?.result?.value ?? JSON.stringify(dom));
  if (errors.length) {
    console.log("=== PAGE ERRORS ===");
    [...new Set(errors)].slice(0, 12).forEach((e) => console.log(e.split("\n").slice(0, 4).join("\n")));
  }
  if (logs.length) {
    console.log("=== CONSOLE ===");
    [...new Set(logs)].slice(0, 15).forEach((l) => console.log(l));
  }
  if (netfail.length) {
    console.log("=== NET FAILURES ===");
    [...new Set(netfail)].slice(0, 8).forEach((n) => console.log(n));
  }

  if (SHOT && SHOT !== "-") {
    const shot = await send("Page.captureScreenshot", { format: "png" });
    if (shot?.data) {
      fs.writeFileSync(SHOT, Buffer.from(shot.data, "base64"));
      console.log(`\nscreenshot -> ${SHOT}`);
    }
  }
  ws.close();
  process.exit(0);
})().catch((e) => {
  console.error("driver failed:", e.message);
  process.exit(1);
});
