// End-to-end test on an Android emulator: installs the test build, starts a mock Ollama, drives the page through
// Chrome DevTools (the beta build allows it) and checks the main features. Needs adb on PATH and Node 22+.
//
//   node tests/e2e/smoke.js app/build/outputs/apk/beta/debug/app-beta-debug.apk
//
// Exits with 1 when any check fails. The mock answers instead of a real AI; voice is not tested (no microphone).
const { execFileSync, spawn } = require("child_process");
const fs = require("fs"), path = require("path");

const APK = process.argv[2];
const PKG = process.env.PKG || "com.norrawitro.nassistant.test";
const PORT = 11500;
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", env: { ...process.env, MSYS_NO_PATHCONV: "1" } }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LOG = path.join(__dirname, "requests.log");

let ws, seq = 0;
const waiting = {};
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const pid = adb("shell", "pidof", PKG);
      if (pid) {
        try { adb("forward", "--remove", "tcp:9222"); } catch {}
        adb("forward", "tcp:9222", "localabstract:webview_devtools_remote_" + pid.split(/\s+/)[0]);
        const pages = await (await fetch("http://127.0.0.1:9222/json")).json();
        const page = pages.find(p => p.type === "page" && /index\.html/.test(p.url));
        if (page) {
          ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
          ws.onmessage = m => { const d = JSON.parse(m.data); if (waiting[d.id]) { waiting[d.id](d); delete waiting[d.id]; } };
          return;
        }
      }
    } catch {}
    await sleep(1000);
  }
  throw new Error("the page did not come up");
}
function evaluate(expression, timeout = 20000) {
  const id = ++seq;
  return new Promise((ok, bad) => {
    const t = setTimeout(() => { delete waiting[id]; bad(new Error("timeout: " + expression.slice(0, 80))); }, timeout);
    waiting[id] = d => {
      clearTimeout(t);
      if (d.result && d.result.exceptionDetails) bad(new Error((d.result.exceptionDetails.exception || {}).description || "exception"));
      else ok(d.result && d.result.result ? d.result.result.value : undefined);
    };
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}
/** Polls an expression until it is truthy. */
async function until(expression, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await evaluate(expression); if (last) return last; } catch {} await sleep(400); }
  throw new Error("never true: " + expression.slice(0, 120) + " (last " + JSON.stringify(last) + ")");
}
const type = text => evaluate(`(() => { const t = document.getElementById("readText"); t.value = ${JSON.stringify(text)}; document.getElementById("typeSend").click(); return true; })()`);
const lastConvo = who => evaluate(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").filter(m => m.who === ${JSON.stringify(who)}); return c[c.length - 1] || null; })()`);
const requests = () => fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];

const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log("PASS", name); }
  catch (e) { results.push({ name, ok: false, err: e.message }); console.log("FAIL", name, "-", e.message); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

(async () => {
  try { fs.unlinkSync(LOG); } catch {}
  const mock = spawn(process.execPath, [path.join(__dirname, "mock-ollama.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "inherit" });
  process.on("exit", () => mock.kill());
  await sleep(500);

  if (APK) { console.log("installing", APK); adb("install", "-r", "-t", APK); }
  try { adb("shell", "pm", "clear", PKG); } catch {}
  for (const p of ["android.permission.POST_NOTIFICATIONS", "android.permission.RECORD_AUDIO", "android.permission.READ_CALENDAR"]) { try { adb("shell", "pm", "grant", PKG, p); } catch {} }
  adb("reverse", "tcp:11434", "tcp:" + PORT);
  adb("shell", "am", "start", "-n", PKG + "/com.norrawitro.nassistant.MainActivity");
  await connect();
  await until("!!window.NApp && document.readyState === 'complete'");

  await check("first-run steps appear on a fresh install", async () => {
    await until("!document.getElementById('onboard').hidden");
    await evaluate("document.getElementById('obClose').click()");
    assert(await evaluate("document.getElementById('onboard').hidden"), "still open");
  });

  await check("settings: local AI, embedding model, save", async () => {
    await evaluate(`(() => { const $ = id => document.getElementById(id);
      $("sProvider").value = "local"; $("sLocalUrl").value = "http://127.0.0.1:11434";
      const m = $("sLocalModel"); if (![...m.options].some(o => o.value === "mock-a:latest")) m.append(new Option("mock-a:latest", "mock-a:latest")); m.value = "mock-a:latest";
      $("sEmbedModel").value = "mock-embed"; $("sSaveBtn").click(); return true; })()`);
    const s = await evaluate("NApp.settings()");
    assert(s.localModel === "mock-a:latest" && s.embedModel === "mock-embed", JSON.stringify(s).slice(0, 200));
  });

  await check("the chat composer is not on the Live page", async () => {
    const visible = await evaluate("(() => { const c = document.querySelector('.composer'); return !!c && c.offsetParent !== null; })()");
    assert(!visible, "composer visible on Live");
  });

  await check("to-do by voice command: add, list, done", async () => {
    await type("เพิ่มงานซื้อนม");
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "ซื้อนม")`);
    const bot = await lastConvo("bot");
    assert(bot && bot.src === "รายการงาน", "source " + JSON.stringify(bot));
    await type("ซื้อนมเสร็จแล้ว");
    await until(`NApp.docs().todos.list.find(t => t.text === "ซื้อนม").done === true`);
  });

  await check("journal by voice command", async () => {
    await type("บันทึกประจำวัน ทดสอบระบบวันนี้");
    await until(`(NApp.docs().journal || {list:[]}).list.some(j => j.text === "ทดสอบระบบวันนี้")`);
  });

  await check("AI answer streams, then shows seconds, tokens and the AI", async () => {
    await type("คุณคิดว่าวันนี้ควรทำอะไรก่อนดี");
    await until(`(document.getElementById("convoThinkingText") || {}).textContent?.includes("คำตอบทดสอบ")`, 20000);
    const app = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").filter(m => m.who === "app"); const m = c[c.length - 1]; return m && m.text.includes("ทยอยส่ง") ? m : null; })()`, 20000);
    assert(app.tokens === 42 && app.sec != null && app.ai, JSON.stringify(app));
    assert(requests().some(r => r.path === "/api/chat" && r.stream), "request was not streamed");
  });

  await check("ask again with another AI", async () => {
    const before = requests().filter(r => r.path === "/api/chat").length;
    await evaluate(`(() => { const b = [...document.querySelectorAll("#convo .again")].pop(); b.click(); const row = document.querySelector("#convo .again-row"); row.querySelector("button").click(); return true; })()`);
    await until(`JSON.parse(localStorage.getItem("nLiveConvo")).some(m => m.who === "note" && m.text.includes("ใหม่ด้วย"))`);
    await sleep(500);
    assert(requests().filter(r => r.path === "/api/chat").length > before, "no new request");
  });

  await check("weekly summary from the AI", async () => {
    await evaluate("NApp.showTab('evening'); document.getElementById('weeklyBtn').click(); true");
    await until(`document.getElementById("weeklyOut").textContent.includes("สรุปทดสอบ")`, 25000);
  });

  await check("test one AI from the AI list", async () => {
    await evaluate(`NApp.showTab("settings"); document.querySelector('#aiList [data-test="local"]').click(); true`);
    await until(`document.querySelector('#aiList [data-st="local"]').textContent.includes("ใช้ได้")`, 20000);
  });

  await check("Ollama models: list, download, delete", async () => {
    await evaluate("document.getElementById('olRefresh').click(); true");
    await until(`document.querySelectorAll("#olList .day").length === 2`);
    await evaluate(`document.getElementById("olPull").value = "mock-c:latest"; document.getElementById("olPullBtn").click(); true`);
    await until(`document.getElementById("olStatus").textContent.includes("เสร็จแล้ว") || document.querySelectorAll("#olList .day").length === 3`, 20000);
    await evaluate(`window.confirm = () => true; document.querySelector('[data-ol-del="mock-b:latest"]').click(); true`);
    await until(`!document.querySelector('[data-ol-del="mock-b:latest"]')`, 15000);
    assert(requests().some(r => r.path === "/api/delete" && r.model === "mock-b:latest"), "delete not sent");
  });

  await check("semantic index and search", async () => {
    await evaluate(`NApp.addKbFile("ข้อมูลรถ", "รถยนต์ต้องเปลี่ยนน้ำมันเครื่องทุก 10000 กิโลเมตร", "typed"); NApp.addKbFile("สุขภาพ", "หมอนัดตรวจฟันเดือนหน้า", "typed"); NApp.showTab("kb"); document.getElementById("semBuild").click(); true`);
    await until(`document.getElementById("semStatus").textContent.includes("สร้างดัชนีความหมายแล้ว")`, 20000);
    await evaluate(`document.getElementById("kbQuery").value = "น้ำมันเครื่องรถ"; document.getElementById("semSearch").click(); true`);
    await until(`document.querySelectorAll("#kbResults .kbhit").length > 0`);
  });

  await check("API keys are kept encrypted, not in localStorage", async () => {
    await evaluate(`NApp.showTab("settings"); document.getElementById("sKey").value = "sk-ant-e2e-test"; document.getElementById("sSaveBtn").click(); true`);
    const r = await evaluate(`({ ls: localStorage.getItem("nassistant.apikey"), sec: window.Android.secretGet("nassistant.apikey") })`);
    assert(r.ls === null && r.sec === "sk-ant-e2e-test", JSON.stringify(r));
    await evaluate(`document.getElementById("sKey").value = ""; document.getElementById("sSaveBtn").click(); true`);
  });

  await check("data page lists what the app keeps", async () => {
    await evaluate(`document.getElementById("dataShow").click(); true`);
    const n = await evaluate(`document.querySelectorAll("#dataList .day").length`);
    assert(n >= 10, "rows " + n);
  });

  await check("contrast theme and hiding a home card", async () => {
    await evaluate(`document.getElementById("sTheme").value = "contrast"; document.getElementById("lc_convo").checked = false; document.getElementById("sSaveBtn").click(); true`);
    const r = await evaluate(`({ theme: document.documentElement.dataset.theme, hidden: document.getElementById("convoCard").classList.contains("user-hidden") })`);
    assert(r.theme === "contrast" && r.hidden, JSON.stringify(r));
    await evaluate(`document.getElementById("sTheme").value = "dark"; document.getElementById("lc_convo").checked = true; document.getElementById("sSaveBtn").click(); true`);
  });

  await check("offline mode shows its badge and blocks outside AI", async () => {
    await evaluate(`document.getElementById("sOffline").checked = true; document.getElementById("sSaveBtn").click(); true`);
    const r = await evaluate(`(() => { let err = ""; try { NApp.buildJob("chat", "chat", "x", { choice: "githubmd" }); } catch (e) { err = e.message; } return { badge: !document.getElementById("offlineBadge").hidden, job: NApp.buildJob("chat", "chat", "x", {}).format, err }; })()`);
    assert(r.badge && r.job === "ollama", JSON.stringify(r));
    await evaluate(`document.getElementById("sOffline").checked = false; document.getElementById("sSaveBtn").click(); true`);
  });

  await check("driving mode on and off", async () => {
    await evaluate(`document.getElementById("driveBtn").click(); true`);
    assert(await evaluate(`document.body.classList.contains("drive") && !document.getElementById("driveBar").hidden`), "not in drive mode");
    await evaluate(`document.getElementById("driveExit").click(); true`);
    assert(!(await evaluate(`document.body.classList.contains("drive")`)), "still in drive mode");
    await evaluate(`if (document.getElementById("liveSwitch").getAttribute("aria-checked") === "true") window.Android.liveStop(); true`);
  });

  await check("error log keeps page errors", async () => {
    await evaluate(`window.Android.logError("e2e-marker"); true`);
    assert((await evaluate(`window.Android.errorLog()`)).includes("e2e-marker"), "not logged");
  });

  await check("notification reply request is prepared", async () => {
    await sleep(2000);
    const prefs = adb("shell", "run-as", PKG, "cat", "shared_prefs/ai.xml");
    assert(prefs.includes("replyTemplate") && prefs.includes("__N_REPLY__"), "no template");
  });

  await check("widget LIVE button opens Live", async () => {
    adb("shell", "am", "start", "-n", PKG + "/com.norrawitro.nassistant.MainActivity", "--es", "live", "1", "--es", "tab", "live");
    await until(`!document.getElementById("p-live").hidden`);
    await sleep(1500);
    await evaluate(`if (document.getElementById("liveSwitch").getAttribute("aria-checked") === "true") window.Android.liveStop(); true`);
  });

  await check("delete everything", async () => {
    await evaluate(`NApp.showTab("settings"); document.getElementById("dataShow").click(); const c = document.getElementById("wipeConfirm"); c.value = "ลบทั้งหมด"; c.dispatchEvent(new Event("input")); window.alert = () => {}; setTimeout(() => document.getElementById("wipeBtn").click(), 100); true`);
    await sleep(1500);
    await sleep(3000);
    await connect();
    await until("!!window.NApp");
    const r = await evaluate(`({ todos: (NApp.docs().todos || {list:[]}).list.length, kb: NApp.kbFiles().length, key: window.Android.secretGet("nassistant.aiProfiles") })`);
    assert(r.todos === 0 && r.kb === 0 && r.key === "", JSON.stringify(r));
  });

  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  failed.forEach(f => console.log(" -", f.name, ":", f.err));
  mock.kill();
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
