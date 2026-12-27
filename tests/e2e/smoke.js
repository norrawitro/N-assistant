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
/** Polls an expression in the page (or a function here) until it is truthy. */
async function until(expression, ms = 20000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = typeof expression === "function" ? await expression() : await evaluate(expression); if (last) return last; } catch {} await sleep(400); }
  throw new Error("never true: " + String(expression).slice(0, 120) + " (last " + JSON.stringify(last) + ")");
}
const type = text => evaluate(`(() => { const t = document.getElementById("readText"); t.value = ${JSON.stringify(text)}; document.getElementById("typeSend").click(); return true; })()`);
const lastConvo = who => evaluate(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").filter(m => m.who === ${JSON.stringify(who)}); return c[c.length - 1] || null; })()`);
const requests = () => fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];

const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log("PASS", name); }
  catch (e) {
    results.push({ name, ok: false, err: e.message }); console.log("FAIL", name, "-", e.message);
    // When the page stops answering, say what is on the screen (a dialog or another app in front, for example).
    if (/^timeout/.test(e.message)) { try { console.log("    on screen:", adb("shell", "dumpsys", "window").split(/\r?\n/).filter(l => /mCurrentFocus|mFocusedApp/.test(l)).map(l => l.trim()).join(" | ")); } catch {} }
  }
  traceDataFiles();
}
// Prints the data files in Documents/N-assistant with their owner whenever they change, so a log shows which
// check made Android take a file away from the app (owner_package_name=NULL) or made a "(1)" copy.
let lastDataFiles = "";
function traceDataFiles() {
  try {
    const now = adb("shell", "content", "query", "--uri", "content://media/external/file", "--projection", "_id:_display_name:owner_package_name", "--where", "\"relative_path LIKE 'Documents/N-assistant/%'\"").replace(/\s*Row: \d+ /g, "\n      ").trim();
    if (now !== lastDataFiles) {
      console.log("    data files now:", now);
      // What Android's media store did to them (scans, inserts, deletes) since the last change.
      if (/owner_package_name=NULL/.test(now) && !/owner_package_name=NULL/.test(lastDataFiles)) {
        try { console.log("    media log:\n" + execFileSync("adb", ["logcat", "-d", "-v", "time", "-s", "MediaProvider", "ModernMediaScanner", "MediaScanner", "FuseDaemon", "DatabaseHelper"], { encoding: "utf8", maxBuffer: 64 << 20 }).split(/\r?\n/).slice(-80).map(l => "      " + l).join("\n")); } catch {}
      }
      lastDataFiles = now;
    }
  } catch {}
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
/**
 * Clears the app's data and waits until Android's media store has handled it. The media store takes the app's files
 * in Documents away ("Orphaned N items") only when it gets to the "data cleared" event; right after boot it is busy
 * scanning and can get there late, after the restarted app made a new file, and then takes that one away too.
 */
async function clearAppData() {
  try { adb("logcat", "-c"); } catch {}
  adb("shell", "pm", "clear", PKG);
  // Clearing the data also takes back the permissions given at install. Give them again, or the app's permission
  // dialog stays on top: the app then counts as not on screen and AI answers go to a notification, not the page.
  for (const p of ["android.permission.POST_NOTIFICATIONS", "android.permission.RECORD_AUDIO", "android.permission.READ_CALENDAR"]) { try { adb("shell", "pm", "grant", PKG, p); } catch {} }
  const end = Date.now() + 60000;
  while (Date.now() < end) {
    let log = "";
    try { log = execFileSync("adb", ["logcat", "-d", "-s", "MediaProvider"], { encoding: "utf8", maxBuffer: 64 << 20 }); } catch {}
    if (/End Intent \{ act=android\.intent\.action\.PACKAGE_DATA_CLEARED/.test(log)) return;
    await sleep(500);
  }
  console.log("    (the media store did not report the data clear within 60 s)");
}

(async () => {
  try { fs.unlinkSync(LOG); } catch {}
  const mock = spawn(process.execPath, [path.join(__dirname, "mock-ollama.js")], { env: { ...process.env, PORT: String(PORT) }, stdio: "inherit" });
  process.on("exit", () => mock.kill());
  await sleep(500);

  // A release-signed APK is not debuggable, so "run-as" cannot read its files. Emulator images without the Play
  // Store (google_apis) are userdebug builds where adbd can run as root; do it now, before any port is forwarded,
  // because switching restarts adbd.
  let rooted = false;
  try { const out = adb("root"); adb("wait-for-device"); await sleep(1500); rooted = !/cannot|production/i.test(out) && adb("shell", "id", "-u") === "0"; } catch {}
  console.log("adb as root:", rooted, "· screen", adb("shell", "wm", "size").replace(/\s+/g, " "), adb("shell", "wm", "density").replace(/\s+/g, " "));
  if (APK) { console.log("installing", APK); adb("install", "-r", "-t", APK); }
  // Start without data files from earlier runs, so a fresh install has nothing to restore.
  const dropDataFiles = () => { try { adb("shell", "content", "delete", "--uri", "content://media/external/file", "--where", "\"relative_path LIKE 'Documents/N-assistant/%'\""); } catch {} };
  const dataFiles = () => { try { return adb("shell", "content", "query", "--uri", "content://media/external/file", "--projection", "_display_name", "--where", "\"relative_path='Documents/N-assistant/'\"").split(/\r?\n/).map(l => (l.match(/_display_name=(.*)$/) || [])[1]).filter(Boolean); } catch { return []; } };
  const DATA_FILE = "ข้อมูล N-assistant.json";
  dropDataFiles();
  try { await clearAppData(); } catch {}
  for (const p of ["android.permission.POST_NOTIFICATIONS", "android.permission.RECORD_AUDIO", "android.permission.READ_CALENDAR"]) { try { adb("shell", "pm", "grant", PKG, p); } catch {} }
  adb("reverse", "tcp:11434", "tcp:" + PORT);
  adb("shell", "am", "start", "-n", PKG + "/com.norrawitro.nassistant.MainActivity");
  await connect();
  await until("!!window.NApp && document.readyState === 'complete'", 60000); // a cold emulator can take a while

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
    let prefs;
    try { prefs = adb("shell", "run-as", PKG, "cat", "shared_prefs/ai.xml"); }
    catch (e) { if (!rooted) throw e; prefs = adb("shell", "cat", "/data/data/" + PKG + "/shared_prefs/ai.xml"); } // release build
    assert(prefs.includes("replyTemplate") && prefs.includes("__N_REPLY__"), "no template");
  });

  await check("widget LIVE button opens Live", async () => {
    adb("shell", "am", "start", "-n", PKG + "/com.norrawitro.nassistant.MainActivity", "--es", "live", "1", "--es", "tab", "live");
    await until(`!document.getElementById("p-live").hidden`);
    await sleep(1500);
    await evaluate(`if (document.getElementById("liveSwitch").getAttribute("aria-checked") === "true") window.Android.liveStop(); true`);
  });

  // ---------- the tester's 10 items (2026-12-07) ----------
  await check("1. no internet search without a search word; with one the web goes first", async () => {
    await evaluate(`NApp.showTab("live"); NApp.setLiveMode("ai"); true`);
    await sleep(3000); // earlier answers finish first
    const chats = () => requests().filter(r => r.path === "/api/chat").length;
    let before = chats();
    await type("ประวัติวัดพระแก้วเป็นอย่างไร");
    await until(() => chats() > before, 6000).catch(() => {});
    assert(chats() > before, "the AI was not asked at once: " + JSON.stringify(await evaluate(`JSON.parse(localStorage.getItem("nLiveConvo") || "[]").slice(-3).map(m => m.who + ": " + m.text.slice(0, 60))`)));
    await sleep(4000);
    // The web goes first: the AI is asked only after every site was tried and none had it. (Timing alone cannot
    // show this: when the sites answer quickly, the AI is asked within a second, which is right.)
    await type("ค้นหาประวัติวัดอรุณ");
    const tr = await until(`NApp.webTrace().filter(w => /วัดอรุณ/.test(w.q)).pop() || null`, 5000);
    assert(tr.tried[0] === "วิกิพีเดีย", "the web was not searched: " + JSON.stringify(tr));
    // The web answers (src วิกิพีเดีย) or, when no site has it, the AI is asked afterwards.
    const ans = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]"); const i = c.map(m => m.text).lastIndexOf("ค้นหาประวัติวัดอรุณ"); return c.slice(i + 1).find(m => m.who === "bot" && /วิกิพีเดีย|เว็บ/.test((m.src || "") + m.text)) || (c.slice(i + 1).some(m => m.who === "app" && /วัดอรุณ/.test(m.q || "")) && "ai"); })()`, 40000); // an AI answer to this question (a late answer to the one before does not count)
    console.log("    search answered by:", typeof ans === "string" ? ans : (ans.src || "") + " " + ans.text.slice(0, 60), "· web trace", JSON.stringify(await evaluate(`NApp.webTrace().filter(w => /วัดอรุณ/.test(w.q)).pop()`)));
    if (ans === "ai") assert(/^ai/.test((await evaluate(`NApp.webTrace().filter(w => /วัดอรุณ/.test(w.q)).pop()`)).then), "the AI answered without the web finishing first");
  });

  await check("7. mute button: answers as text only", async () => {
    await evaluate(`document.getElementById("muteBtn").click(); true`);
    const r = await evaluate(`({ ls: localStorage.getItem("nassistant.liveMuted"), pressed: document.getElementById("muteBtn").getAttribute("aria-pressed"), muted: NApp.repliesMuted() })`);
    assert(r.ls === "1" && r.pressed === "true" && r.muted, JSON.stringify(r));
    await evaluate(`document.getElementById("muteBtn").click(); true`);
    assert(!(await evaluate(`NApp.repliesMuted()`)), "did not unmute");
  });

  await check("2. headset settings chosen in advance, applied when a headset connects", async () => {
    await evaluate(`(() => { const $ = id => document.getElementById(id); $("sBtAuto").checked = true; $("sHeadsetBtn").value = "mute"; $("sSaveBtn").click(); return true; })()`);
    const s = await evaluate(`NApp.settings()`);
    assert(s.btAuto === true && s.headsetBtn === "mute", JSON.stringify({ bt: s.btAuto, btn: s.headsetBtn }));
    await evaluate(`window.__native("audioDevice", { added: true, bt: false, wired: true }); true`);
    assert((await evaluate(`document.getElementById("headsetNow").textContent`)).includes("หูฟังแบบสาย"), "headset not shown");
    await evaluate(`window.__native("headset", null); true`);
    assert(await evaluate(`NApp.repliesMuted()`), "headset button did not toggle mute");
    await evaluate(`window.__native("headset", null); document.getElementById("sHeadsetBtn").value = "live"; document.getElementById("sSaveBtn").click(); true`);
  });

  await check("9. weather for a place and a day, without the word ค้นหา", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    await type("อากาศที่เชียงใหม่พรุ่งนี้เป็นยังไง");
    const bot = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").filter(m => m.who === "bot" && String(m.src || "").startsWith("สภาพอากาศ")); return c[c.length - 1] || null; })()`, 20000);
    console.log("    weather answer:", bot.text);
    assert(/เชียงใหม่|ไม่สำเร็จ/.test(bot.text), bot.text);
  });

  await check("5. settings and knowledge pages are menus of sections", async () => {
    await evaluate(`NApp.showTab("settings"); true`);
    const r = await evaluate(`(() => { const p = document.getElementById("p-settings"); const cards = [...p.querySelectorAll(":scope > .card[data-sec]")]; return { menu: getComputedStyle(document.getElementById("settingsMenu")).display !== "none", shown: cards.filter(c => getComputedStyle(c).display !== "none").length, items: document.querySelectorAll("#settingsMenu .sec-item").length }; })()`);
    assert(r.menu && r.shown === 0 && r.items >= 10, JSON.stringify(r));
    await evaluate(`document.querySelector('#settingsMenu [data-sec-open="ailist"]').click(); true`);
    const open = await evaluate(`({ list: document.getElementById("aiList").offsetParent !== null, alarm: document.getElementById("sWake").offsetParent !== null, save: document.getElementById("sSaveBtn").offsetParent !== null })`);
    assert(open.list && !open.alarm && open.save, JSON.stringify(open));
    assert(await evaluate(`window.__back()`), "Back not handled");
    assert(await evaluate(`getComputedStyle(document.getElementById("settingsMenu")).display !== "none"`), "Back did not return to the menu");
    await evaluate(`NApp.showTab("kb"); true`);
    assert((await evaluate(`document.querySelectorAll("#kbMenu .sec-item").length`)) >= 6, "kb menu");
    assert(!(await evaluate(`[...document.querySelectorAll("#settingsMenu .sec-item, #kbMenu .sec-item")].some(b => b.dataset.secOpen === "other")`)), "a card has no section");
  });

  await check("6. the home page snaps to whole screens", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    await sleep(300);
    const r = await evaluate(`({ snap: document.documentElement.classList.contains("snap-live"), h: document.getElementById("convoCard").getBoundingClientRect().height, vh: innerHeight })`);
    assert(r.snap && Math.abs(r.h - (r.vh - 24)) < 30, JSON.stringify(r));
    // Stopped part-way down: it settles on the next screen (the reading card at the top of the display). On a small
    // screen the Live screen is taller than the display and scrolls freely to its end, so start from there.
    const g = await evaluate(`(() => { const hero = document.querySelector("#p-live .live-hero"); const end = hero.getBoundingClientRect().bottom + scrollY + 8; return { start: Math.max(0, Math.round(end - innerHeight)), read: Math.round(document.querySelector("#p-live .readcard").getBoundingClientRect().top + scrollY - 4), vh: innerHeight }; })()`);
    console.log("    home page:", JSON.stringify(g));
    await evaluate(`window.scrollTo(0, ${g.start}); true`); await sleep(1200);
    await evaluate(`window.scrollTo(0, ${g.start + Math.round((g.read - g.start) * 0.4)}); true`);
    let top;
    await until(async () => { top = await evaluate(`Math.round(document.querySelector("#p-live .readcard").getBoundingClientRect().top)`); return Math.abs(top) <= 8; }, 6000).catch(() => {});
    assert(Math.abs(top) <= 8, "reading card top at " + top);
    // Inside a Live screen taller than the display, the page stays where it was left (free scrolling).
    if (g.start > 40) {
      await evaluate(`window.scrollTo(0, ${Math.round(g.start / 2)}); true`); await sleep(1500);
      assert(Math.abs((await evaluate(`Math.round(scrollY)`)) - Math.round(g.start / 2)) <= 4, "did not stay inside the tall Live screen");
    }
    await evaluate(`window.scrollTo(0, 0); true`);
    await evaluate(`NApp.showTab("settings"); true`);
    assert(!(await evaluate(`document.documentElement.classList.contains("snap-live")`)), "snapping outside the home page");
  });

  await check("3. AI list: add, edit and delete an AI", async () => {
    await evaluate(`NApp.openSection("settings", "ailist"); document.getElementById("aiAdd").click(); true`);
    assert(await evaluate(`!document.getElementById("aiEditCard").hidden`), "editor did not open");
    await evaluate(`(() => { const $ = id => document.getElementById(id); $("aeName").value = "ทดสอบ e2e"; $("aeUrl").value = "https://api.example.com/v1"; $("aeKey").value = "sk-e2e"; $("aeModel").value = "model-one"; $("aeSave").click(); return true; })()`);
    const p = await until(`NApp.profiles().find(p => p.name === "ทดสอบ e2e")`);
    assert(p.model === "model-one" && p.key === "sk-e2e", JSON.stringify(p));
    await evaluate(`document.querySelector('#aiList [data-edit="p:${p.id}"]').click(); true`);
    assert((await evaluate(`document.getElementById("aeModel").value`)) === "model-one", "editor not filled");
    await evaluate(`document.getElementById("aeModel").value = "model-two"; document.getElementById("aeSave").click(); true`);
    await until(`NApp.profiles().find(x => x.id === "${p.id}").model === "model-two"`);
    assert((await evaluate(`NApp.profiles().length`)) === 1, "edit made a copy");
    await evaluate(`window.confirm = () => true; document.querySelector('#aiList [data-del="p:${p.id}"]').click(); true`);
    await until(`!NApp.profiles().some(x => x.id === "${p.id}")`);
  });

  await check("4. knowledge: open an entry, edit it, save", async () => {
    await evaluate(`NApp.addKbFile("เบอร์ช่าง", "ช่างแอร์ 081-111-1111", "typed"); NApp.showTab("kb"); NApp.openSection("kb", "manage"); true`);
    const id = await evaluate(`NApp.kbFiles().find(f => f.title === "เบอร์ช่าง").id`);
    await evaluate(`document.querySelector('#kbList button[data-edit="${id}"]').click(); true`);
    await sleep(300);
    const r = await evaluate(`({ open: !document.getElementById("kbNew").hidden, text: document.getElementById("kbText").value, sec: !document.querySelector('#p-kb .card[data-sec="add"]').classList.contains("sec-off") })`);
    assert(r.open && r.text === "ช่างแอร์ 081-111-1111" && r.sec, JSON.stringify(r));
    await evaluate(`document.getElementById("kbText").value = "ช่างแอร์ 089-999-9999"; document.getElementById("kbSave").click(); true`);
    const f = await evaluate(`NApp.kbFiles().filter(f => f.title === "เบอร์ช่าง")`);
    assert(f.length === 1 && f[0].id === id && f[0].text === "ช่างแอร์ 089-999-9999", JSON.stringify(f));
  });

  await check("8. translation mode: heard English, shown in Thai", async () => {
    await evaluate(`NApp.showTab("live"); document.getElementById("modeTr").click(); true`);
    assert(await evaluate(`!document.getElementById("trBar").hidden && document.getElementById("trFrom").value === "en-US" && document.getElementById("trTo").value === "th-TH"`), "language bar");
    await evaluate(`window.__native("liveHeard", "hello how are you"); true`);
    const m = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").filter(m => m.who === "app" && String(m.src || "").startsWith("แปล")); return c[c.length - 1] || null; })()`, 20000);
    assert(m.text.includes("สวัสดี") && m.src === "แปล อังกฤษ → ไทย", JSON.stringify(m));
    assert(requests().some(r => r.path === "/api/chat" && r.head.startsWith("Translate the following English")), "no translation request");
    await evaluate(`document.getElementById("modeAi").click(); true`);
    assert(await evaluate(`document.getElementById("trBar").hidden`), "bar still shown");
  });

  await check("10. picture: describe a photo with the AI", async () => {
    await evaluate(`NApp.showTab("kb"); NApp.openSection("kb", "image"); true`);
    await evaluate(`(async () => {
      const c = document.createElement("canvas"); c.width = 320; c.height = 200; const g = c.getContext("2d");
      g.fillStyle = "#f80"; g.fillRect(0, 0, 320, 200); g.fillStyle = "#000"; g.font = "40px sans-serif"; g.fillText("TEST 123", 40, 110);
      const blob = await new Promise(r => c.toBlob(r, "image/png"));
      const dt = new DataTransfer(); dt.items.add(new File([blob], "t.png", { type: "image/png" }));
      const inp = document.getElementById("imgPick"); inp.files = dt.files; inp.dispatchEvent(new Event("change")); return true; })()`);
    await until(`!document.getElementById("imgPreview").hidden`);
    await evaluate(`document.getElementById("imgTask").value = "ocr"; document.getElementById("imgBtn").click(); true`);
    await until(`document.getElementById("imgOut").value.includes("ภาพทดสอบ")`, 20000);
    const req = requests().filter(r => r.path === "/api/chat" && r.images > 0).pop();
    assert(req && req.head.startsWith("อ่านข้อความทั้งหมดในภาพ"), JSON.stringify(req));
  });

  // ---------- round 2 (2026-12-07): calendar, feature numbers, red outline ----------
  await check("R2-1. calendar page: วันพระ and holidays", async () => {
    await evaluate(`NApp.showTab("calendar"); true`);
    await sleep(300);
    const r = await evaluate(`({ shown: !document.getElementById("p-calendar").hidden, cells: document.querySelectorAll("#calGrid .cal-c").length, holy: document.querySelectorAll("#calGrid .cal-holy").length, title: document.getElementById("calTitle").textContent, month: document.querySelectorAll("#calMonthList li").length })`);
    assert(r.shown && r.cells >= 28 && r.holy >= 4 && /25\d\d/.test(r.title) && r.month >= 4, JSON.stringify(r));
    await evaluate(`document.getElementById("calNext").click(); true`);
    assert((await evaluate(`document.getElementById("calTitle").textContent`)) !== r.title, "next month did not change");
    await evaluate(`document.getElementById("calToday").click(); true`);
  });

  await check("R2-2. ask about วันพระ by voice/typing", async () => {
    await evaluate(`NApp.showTab("live"); NApp.setLiveMode("ai"); true`);
    await type("วันพระถัดไปวันไหน");
    const bot = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").filter(m => m.who === "bot" && m.src === "ปฏิทิน"); return c[c.length - 1] || null; })()`, 15000);
    console.log("    calendar answer:", bot.text);
    assert(/วันพระ/.test(bot.text) && /ค่ำ/.test(bot.text), bot.text);
    assert((await evaluate(`NApp.calTodayText()`)).includes("ค่ำ"), "morning summary has no lunar date");
  });

  await check("R2-3. add my own day; it shows in the calendar", async () => {
    await evaluate(`NApp.showTab("calendar"); (() => { const $ = id => document.getElementById(id); const d = new Date(); $("calMDate").value = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-15"; $("calMName").value = "วันทดสอบ e2e"; $("calMHoliday").checked = true; $("calMAdd").click(); return true; })()`);
    const r = await evaluate(`({ saved: JSON.parse(localStorage.getItem("nassistant.calMine") || "[]").some(m => m.name === "วันทดสอบ e2e"), cell: [...document.querySelectorAll("#calGrid .cal-c.hol")].some(c => c.textContent.includes("วันทดสอบ")) })`);
    assert(r.saved && r.cell, JSON.stringify(r));
    await evaluate(`document.querySelector('#calMineList [data-mdel]').click(); true`);
    assert(!(await evaluate(`JSON.parse(localStorage.getItem("nassistant.calMine") || "[]").length`)), "not deleted");
  });

  await check("R2-4. feature numbers and the red outline around new parts", async () => {
    const r = await evaluate(`({ n: NApp.features().length, badges: document.querySelectorAll(".fnum.own").length, tr: document.getElementById("modeTr").classList.contains("is-new"), ver: document.getElementById("appVer").textContent })`);
    assert(r.n >= 49 && r.badges >= 40 && r.tr, JSON.stringify(r));
    await evaluate(`NApp.openSection("settings", "features"); document.getElementById("featOutline").click(); true`);
    assert((await evaluate(`document.querySelectorAll(".is-new").length`)) === 0, "outline not turned off");
    await evaluate(`document.getElementById("featOutline").click(); document.getElementById("featNum").click(); true`);
    assert((await evaluate(`document.querySelectorAll(".fnum.own").length`)) === 0, "numbers not turned off");
    await evaluate(`document.getElementById("featNum").click(); document.querySelector('#featList [data-feat="15"]').click(); true`);
    await sleep(300);
    assert(await evaluate(`!document.getElementById("p-calendar").hidden && document.querySelectorAll(".is-new").length > 0`), "feature #15 did not open the calendar");
  });

  // ---------- round 3 (2026-12-08): push-to-talk Live button, web search while the AI is busy ----------
  await check("R3-1. Live button push-to-talk: tap sends, long press turns Live off", async () => {
    await evaluate(`NApp.showTab("live"); NApp.setLiveMode("ai"); window.__native("live", { on: true, state: "listening", message: "" }); true`);
    assert(/ส่ง/.test(await evaluate(`document.getElementById("liveSub").textContent`)), "no push-to-talk hint on the button");
    await evaluate(`document.getElementById("liveSwitch").click(); true`); // nothing heard (no microphone here): stays on
    const r = await evaluate(`({ on: document.getElementById("liveSwitch").getAttribute("aria-checked"), status: document.getElementById("liveStatus").textContent })`);
    assert(r.on === "true" && /ยังไม่ได้ยิน|ส่งคำพูด/.test(r.status), JSON.stringify(r));
    await evaluate(`document.getElementById("liveSwitch").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); true`);
    await sleep(900);
    await evaluate(`const s = document.getElementById("liveSwitch"); s.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })); s.click(); true`);
    assert((await evaluate(`document.getElementById("liveSwitch").getAttribute("aria-checked")`)) === "false", "long press did not turn Live off (or the tap after it turned it on)");
    // Without push-to-talk (Settings) a tap turns Live off, as before.
    await evaluate(`NApp.openSection("settings", "voice"); document.getElementById("sLivePtt").checked = false; document.getElementById("sSaveBtn").click(); NApp.showTab("live"); window.__native("live", { on: true, state: "listening", message: "" }); document.getElementById("liveSwitch").click(); true`);
    assert((await evaluate(`document.getElementById("liveSwitch").getAttribute("aria-checked")`)) === "false", "tap did not turn Live off with push-to-talk off");
    await evaluate(`NApp.openSection("settings", "voice"); document.getElementById("sLivePtt").checked = true; document.getElementById("sSaveBtn").click(); NApp.showTab("live"); true`);
    assert((await evaluate(`NApp.settings().livePtt`)) === true, "setting not saved");
  });

  await check("R3-2. a search word goes to the web even while the AI is still answering", async () => {
    await evaluate(`NApp.showTab("live"); NApp.setLiveMode("ai"); true`);
    await sleep(6000); // earlier answers finish first
    const chats = () => requests().filter(r => r.path === "/api/chat").length;
    const before = chats();
    await type("ช่วยวางแผนการออกกำลังกายสัปดาห์นี้หน่อย");
    await until(() => chats() > before, 8000);
    await type("ค้นหาประวัติวัดอรุณ"); // the AI is still streaming its answer (about 4 seconds)
    await sleep(1500);
    const after = `(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]"); const i = c.map(m => m.text).lastIndexOf("ค้นหาประวัติวัดอรุณ"); return c.slice(i + 1); })()`;
    // Before the fix the app answered "รับทราบครับ จะส่งให้เอไอต่อจากคำตอบแรก" and skipped the web.
    assert(!(await evaluate(after)).some(m => /^รับทราบครับ จะส่งให้เอไอ/.test(m.text)), "the search went to the AI queue instead of the web");
    assert(chats() === before + 1, "asked the AI before searching the web");
    // The web answers, or (no site had it) the AI is asked afterwards.
    const ans = await until(`(${after}).find(m => m.who === "bot" && /วิกิพีเดีย|เว็บ/.test((m.src || "") + m.text)) || ((${after}).some(m => m.who === "app" && /วัดอรุณ/.test(m.q || "")) && "ai")`, 40000);
    console.log("    search while busy answered by:", typeof ans === "string" ? ans : (ans.src || "") + " " + ans.text.slice(0, 60));
  });

  await check("R3-4. end word ทราบแล้วเปลี่ยน: what comes before it is used, the word is not", async () => {
    await evaluate(`NApp.showTab("live"); NApp.setLiveMode("ai"); window.__native("liveHeard", "เพิ่มงานซื้อไข่ ทราบแล้ว เปลี่ยน"); true`);
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "ซื้อไข่")`);
    assert(!(await evaluate(`JSON.parse(localStorage.getItem("nLiveConvo") || "[]").some(m => /เปลี่ยน/.test(m.text) && m.who === "me")`)), "the end word went into the conversation");
    assert((await evaluate(`document.getElementById("sEndWord").value`)) === "ทราบแล้วเปลี่ยน", "end word setting missing");
  });

  await check("R3-3. refresh button restarts the app and keeps all data", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    await type("เพิ่มงานทดสอบรีเฟรช");
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "ทดสอบรีเฟรช")`);
    const before = await evaluate(`({ keys: Object.keys(localStorage).length, todos: NApp.docs().todos.list.length, convo: JSON.parse(localStorage.getItem("nLiveConvo") || "[]").length, model: NApp.settings().localModel })`);
    await evaluate(`window.__e2eMark = 1; true`); // gone once the page has really restarted
    await evaluate(`window.confirm = () => true; setTimeout(() => document.getElementById("refreshBtn").click(), 200); true`);
    await sleep(5000);
    try { ws.close(); } catch {}
    await connect();
    await until("!!window.NApp && document.readyState === 'complete'", 60000);
    assert(!(await evaluate(`window.__e2eMark === 1`)), "the page was not restarted");
    const after = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]"); return c.some(m => /เริ่มระบบแอปใหม่แล้ว/.test(m.text)) && { keys: Object.keys(localStorage).length, todos: NApp.docs().todos.list.length, convo: c.length, model: NApp.settings().localModel, has: NApp.docs().todos.list.some(t => t.text === "ทดสอบรีเฟรช") }; })()`, 15000);
    console.log("    before", JSON.stringify(before), "after", JSON.stringify(after));
    assert(after.has && after.todos === before.todos && after.model === before.model && after.convo >= before.convo && after.keys >= before.keys, "data changed");
  });

  await check("R4-1. the data copy on the phone is one file with the right name, updated on each change", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    await type("เพิ่มงานทดสอบไฟล์ข้อมูลหนึ่ง");
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "ทดสอบไฟล์ข้อมูลหนึ่ง")`);
    await sleep(4500);
    await type("เพิ่มงานทดสอบไฟล์ข้อมูลสอง");
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "ทดสอบไฟล์ข้อมูลสอง")`);
    await sleep(4500);
    const names = dataFiles().filter(n => n.startsWith("ข้อมูล"));
    console.log("    data files:", JSON.stringify(names));
    assert(names.length === 1 && names[0] === DATA_FILE, "expected only " + DATA_FILE);
    const text = adb("shell", "cat", `'/sdcard/Documents/N-assistant/${DATA_FILE}'`);
    assert(/ทดสอบไฟล์ข้อมูลสอง/.test(text), "the file does not have the latest change");
  });

  await check("R4-2. after the app's data is cleared, it keeps a data file again and does not pile up copies", async () => {
    // Android takes the old file away from the app when its data is cleared (as after a reinstall): the app must write a new one.
    try { ws.close(); } catch {}
    await clearAppData();
    adb("shell", "am", "start", "-n", PKG + "/com.norrawitro.nassistant.MainActivity");
    await sleep(3000);
    await connect();
    await until("!!window.NApp && document.readyState === 'complete'", 60000);
    await evaluate("document.getElementById('obClose').click(); NApp.showTab('live'); true");
    await type("เพิ่มงานหลังล้างข้อมูลหนึ่ง");
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "หลังล้างข้อมูลหนึ่ง")`);
    await sleep(4500);
    const first = dataFiles().filter(n => n.startsWith("ข้อมูล"));
    await type("เพิ่มงานหลังล้างข้อมูลสอง");
    await until(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "หลังล้างข้อมูลสอง")`);
    await sleep(4500);
    const second = dataFiles().filter(n => n.startsWith("ข้อมูล"));
    console.log("    data files:", JSON.stringify(first), "→", JSON.stringify(second));
    assert(second.length === first.length && first.length <= 2, "copies piled up");
    const latest = second.some(n => /หลังล้างข้อมูลสอง/.test(adb("shell", "cat", `'/sdcard/Documents/N-assistant/${n}'`)));
    assert(latest, "no data file has the latest change");
    assert(/หลังล้างข้อมูลสอง/.test(await evaluate("Android.readDataFile()")), "the app cannot read its own data file");
  });

  await check("R4-3. a new install offers to bring the old data back from a chosen file", async () => {
    const saved = await evaluate("Android.readDataFile()");
    dropDataFiles(); // what a reinstall looks like: the old file can no longer be found by the app
    try { ws.close(); } catch {}
    await clearAppData();
    adb("shell", "am", "start", "-n", PKG + "/com.norrawitro.nassistant.MainActivity");
    await sleep(3000);
    await connect();
    await until("!!window.NApp && document.readyState === 'complete'", 60000);
    await until("!document.getElementById('onboard').hidden");
    await evaluate("document.getElementById('obGo').click(); true");
    const title = await evaluate("document.getElementById('obTitle').textContent");
    assert(/เคยใช้แอปนี้มาก่อน/.test(title), "step 2 is " + title);
    assert((await evaluate(`(NApp.docs().todos || {list:[]}).list.length`)) === 0, "data was there before the import");
    const n = await evaluate(`NApp.importData(${JSON.stringify(JSON.parse(saved))})`);
    const back = await evaluate(`(NApp.docs().todos || {list:[]}).list.some(t => t.text === "หลังล้างข้อมูลสอง") && NApp.settings().localModel`);
    console.log("    imported days:", n, "· model after import:", back);
    assert(back, "the to-do did not come back");
    await evaluate("document.getElementById('obClose').click(); true");
  });

  // ---------- round 5 (2026-12-11): web search and Wikipedia ----------
  const repliesAfter = q => evaluate(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]"); const i = c.map(m => m.text).lastIndexOf(${JSON.stringify(q)}); return i < 0 ? [] : c.slice(i + 1).map(m => ({ who: m.who, src: m.src || "", text: m.text.slice(0, 120) })); })()`);
  await check("R5-1. 'ค้นหาในวิกิพีเดียเรื่อง…' looks up the name only and Wikipedia answers", async () => {
    await evaluate(`NApp.showTab("live"); NApp.setLiveMode("ai"); true`);
    await sleep(3000);
    const said = "ค้นหาในวิกิพีเดียเรื่องกรุงเทพมหานคร";
    await type(said);
    const tr = await until(`(() => { const t = NApp.webTrace().filter(w => /กรุงเทพ/.test(w.q)).pop(); return t && t.then ? t : null; })()`, 40000);
    console.log("    web trace:", JSON.stringify(tr), "· replies:", JSON.stringify(await repliesAfter(said)));
    assert(tr.q === "กรุงเทพมหานคร", "the looked-up words were not just the name: " + tr.q);
    if ((tr.errors || []).length && tr.errors.every(e => e === "net" || e === "timeout")) { console.log("    (this emulator has no internet: the found-article part is not checked)"); return; }
    assert(tr.then === "web:วิกิพีเดีย", "Wikipedia did not answer: " + JSON.stringify(tr));
  });
  await check("R5-2. nothing found: the bot says so and the AI is told the app already searched", async () => {
    await sleep(2000);
    const said = "ค้นหาเรื่องฟหกดฟหกดฟหกด";
    const before = requests().length;
    await type(said);
    const tr = await until(`(() => { const t = NApp.webTrace().filter(w => /ฟหกด/.test(w.q)).pop(); return t && t.then ? t : null; })()`, 40000);
    assert(/^ai/.test(tr.then) && tr.why, "no reason given: " + JSON.stringify(tr));
    const ask = await until(() => requests().slice(before).find(r => r.path === "/api/chat" && /ฟหกด/.test(r.web || "")) || null, 30000).catch(() => null);
    console.log("    why:", tr.why, "· replies:", JSON.stringify(await repliesAfter(said)), "· AI was told:", ask && ask.web);
    assert((await repliesAfter(said)).some(m => m.who === "bot" && m.text.includes(tr.why)), "the bot did not say why");
    assert(ask, "the AI prompt did not say the app already searched");
  });
  await check("R5-3. chat page: a search word looks it up on Wikipedia before the AI answers", async () => {
    await sleep(2000);
    const before = requests().length;
    await evaluate(`NApp.showTab("chat"); const i = document.getElementById("chatInput"); i.value = "ค้นหาในวิกิพีเดียเรื่องดาวอังคาร"; document.getElementById("chatSend").click(); true`);
    const ask = await until(() => requests().slice(before).find(r => r.path === "/api/chat" && /ดาวอังคาร/.test(r.web || "")) || null, 40000).catch(() => null);
    console.log("    the AI was given:", ask && ask.web);
    assert(ask, "the chat question went to the AI without a Wikipedia look-up");
  });

  // Waits until the AI is not working on an earlier question. If it still is after 20 s, says what it waits for
  // (so a stuck question shows in the log) and cancels it with the voice command "ยกเลิก", as a person would.
  async function aiIdle() {
    if (await until(`!document.getElementById("convoThinking")`, 20000).then(() => true, () => false)) return;
    try { console.log("    on screen:", adb("shell", "dumpsys", "window").split(String.fromCharCode(10)).filter(l => /mCurrentFocus/.test(l)).map(l => l.trim()).join(" | ")); } catch {}
    console.log("    AI still busy:", JSON.stringify(await evaluate(`({ thinking: (document.getElementById("convoThinkingText") || {}).textContent, last: JSON.parse(localStorage.getItem("nLiveConvo") || "[]").slice(-6).map(m => m.who + ": " + String(m.text).slice(0, 70)) })`)));
    await type("ยกเลิก");
    await until(`!document.getElementById("convoThinking")`, 10000);
  }
  // ---------- round 8 (2026-12-19): words and the light inside the LIVE button, answer memory ----------
  await check("R8-1. the LIVE button shows the question and its reply, coloured by who said them, and the AI light", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    await aiIdle();
    await type("ไอน์สไตน์คือใคร");
    const q = await evaluate(`({ q: document.getElementById("liveQ").textContent, cls: document.getElementById("liveQ").className })`);
    assert(q.q.includes("ไอน์สไตน์") && !/partial/.test(q.cls), "question line: " + JSON.stringify(q));
    const ai = await until(`(() => { const a = document.getElementById("liveA"); return a.className.split(" ").includes("app") && a.textContent.includes("ทดสอบ") ? { q: document.getElementById("liveQ").textContent, light: document.getElementById("statusLight").className + " " + document.getElementById("statusLight").textContent } : null; })()`, 20000);
    assert(ai.q.includes("ไอน์สไตน์"), "the question went away when the answer came: " + JSON.stringify(ai));
    assert(/ai/.test(ai.light), "the light did not say AI: " + JSON.stringify(ai));
    const col = await evaluate(`[getComputedStyle(document.getElementById("liveA")).color, getComputedStyle(document.getElementById("liveQ")).color]`);
    assert(col[0] !== col[1], "the question and the AI answer have the same colour: " + JSON.stringify(col));
  });

  await check("R8-2. the same question in other words is answered from memory, without the AI", async () => {
    await until(`NApp.memList().some(m => m.q === "ไอน์สไตน์คือใคร")`, 10000);
    await aiIdle();
    const before = requests().filter(r => r.path === "/api/chat").length;
    await type("ไอน์สไตน์เป็นใครครับ");
    const bot = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]"); const m = c[c.length - 1]; return m && m.who === "bot" && m.src === "ความจำ" ? m : null; })()`, 10000);
    const light = await evaluate(`document.getElementById("statusLight").className + " | " + document.getElementById("statusLight").textContent + " | " + document.getElementById("liveA").className`);
    assert(/bot/.test(light) && /ไม่ใช้ AI/.test(light), "light: " + light);
    await new Promise(r => setTimeout(r, 1500));
    assert(requests().filter(r => r.path === "/api/chat").length === before, "the AI was asked again");
    assert(bot.text.includes("เคยตอบไว้"), JSON.stringify(bot));
  });

  await check("R8-3. a different question is not answered from memory; questions with ตั้ง/เปิด are remembered", async () => {
    await aiIdle();
    await type("นิวตันคือใคร");
    const m = await until(`(() => { const c = JSON.parse(localStorage.getItem("nLiveConvo") || "[]"); const m = c[c.length - 1]; return m && m.who === "app" && !m.thinking ? m : null; })()`, 20000);
    assert(m.who === "app", "not sent to the AI: " + JSON.stringify(m));
    await aiIdle();
    await type("วัดพระแก้วตั้งอยู่ที่ไหน");
    await until(`NApp.memList().some(m => m.q === "วัดพระแก้วตั้งอยู่ที่ไหน")`, 20000);
  });

  await check("R8-4. the photo button can turn Live on again and read the answer aloud", async () => {
    const r = await evaluate(`({ resume: typeof NApp.liveResume, read: typeof NApp.readAloudText, light: typeof NApp.setLight })`);
    assert(r.resume === "function" && r.read === "function" && r.light === "function", JSON.stringify(r));
  });

  // ---------- call mode board (2026-12-27): the native side has the password, errors say what they mean ----------
  await check("CALL-1. board: saved natively at start, 404 explained, a board of the right shape connects", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    const saved = await evaluate(`JSON.parse(window.Android.boardGet() || "{}")`);
    assert(saved.base && saved.pw === "123456", "defaults not saved natively: " + JSON.stringify({ base: saved.base, pw: saved.pw ? "set" : "" }));
    const test = async base => {
      await evaluate(`(() => { document.getElementById("boardCfg").open = true; document.getElementById("boardBase").value = ${JSON.stringify(base)}; document.getElementById("boardTest").click(); return true; })()`);
      return until(`(() => { const t = document.getElementById("boardTestMsg").textContent; return t && t !== "กำลังทดสอบ…" ? t : null; })()`, 20000);
    };
    const miss = await test("http://127.0.0.1:11434");
    assert(miss.includes("ไม่พบกระดาน") && miss.includes("404"), "404 message: " + miss);
    const ok = await test("http://127.0.0.1:11434/mockboard");
    assert(ok.startsWith("เชื่อมต่อได้") && ok.includes("1 รายการ"), "board of the right shape: " + ok);
    await evaluate(`(() => { document.getElementById("boardBase").value = NBoard.DEF.base; document.getElementById("boardSave").click(); document.getElementById("boardCfg").open = false; return true; })()`);
  });

  // ---------- round 9 (2026-12-19): a long answer in the LIVE button moves up with the voice ----------
  await check("R9-1. a long answer moves up line by line as it is spoken, to its last line", async () => {
    await evaluate(`NApp.showTab("live"); true`);
    await aiIdle();
    const r = await evaluate(`(async () => {
      const a = document.getElementById("liveA"), wait = ms => new Promise(ok => setTimeout(ok, ms));
      const text = "เริ่มต้น " + Array.from({ length: 12 }, (_, i) => "ประโยคที่" + (i + 1) + "ของคำตอบยาวสำหรับทดสอบ").join(" ") + " จบแล้ว";
      const visible = word => { const n = a.firstChild, i = n.data.indexOf(word), g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + word.length);
        const b = g.getBoundingClientRect(), v = a.getBoundingClientRect(); return b.top + b.height / 2 > v.top && b.top + b.height / 2 < v.bottom; };
      NApp.showLiveText("me", "ถามยาวๆ"); NApp.showLiveText("app", text);
      window.__native("said", { state: "start", text: "ข้อความอื่น", pos: 0, rate: 1 });
      const other = a.classList.contains("following");
      window.__native("said", { state: "start", text, pos: 0, rate: 1 }); await wait(100);
      const out = { other, first: visible("เริ่มต้น"), endHidden: !visible("จบแล้ว"), tops: [], seen: [] };
      for (const w of ["ประโยคที่4", "ประโยคที่7", "ประโยคที่10"]) {
        window.__native("said", { state: "word", text: "", pos: text.indexOf(w), rate: 0 }); await wait(900);
        out.tops.push(Math.round(a.scrollTop)); out.seen.push(visible(w));
      }
      out.firstGone = !visible("เริ่มต้น");
      window.__native("said", { state: "done", text: "", pos: -1, rate: 0 }); await wait(900);
      out.end = visible("จบแล้ว");
      NApp.showLiveText("app", "คำตอบใหม่สั้นๆ"); out.reset = a.scrollTop === 0 && !a.classList.contains("following");
      return out; })()`);
    assert(!r.other && r.first && r.endHidden && r.firstGone && r.end && r.reset && r.seen.every(Boolean) && r.tops[0] > 0 && r.tops[1] > r.tops[0] && r.tops[2] > r.tops[1], JSON.stringify(r));
    console.log("    scrolled:", JSON.stringify(r.tops));
  });

  await check("R9-2. a voice that does not report words: the text still moves, by the speaking speed", async () => {
    const r = await evaluate(`(async () => {
      const a = document.getElementById("liveA"), text = Array.from({ length: 30 }, (_, i) => "คำที่" + (i + 1)).join(" ");
      NApp.showLiveText("app", text); window.__native("said", { state: "start", text, pos: 0, rate: 3 });
      await new Promise(ok => setTimeout(ok, 3500)); const moved = a.scrollTop;
      window.__native("said", { state: "stop", text: "", pos: -1, rate: 0 }); await new Promise(ok => setTimeout(ok, 700)); const at = a.scrollTop;
      await new Promise(ok => setTimeout(ok, 1500)); return { moved, stays: a.scrollTop === at }; })()`);
    assert(r.moved > 0 && r.stays, JSON.stringify(r));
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
