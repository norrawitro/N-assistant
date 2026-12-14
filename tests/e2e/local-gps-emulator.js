// Run: node tests/e2e/local-gps-emulator.js <N-assistant beta debug apk>  (emulator running, adb on PATH; reinstalls the Test app)
// Emulator test of N-assistant Test's own GPS (the GPS-Tracker features): recording, places, arrive / leave place
// reminders, the "คุณอยู่ที่ไหน?" question, route file, Speed alert, stop. Moves the emulator with "adb emu geo fix".
const { execFileSync } = require("child_process");
const NAT = process.argv[2];
const N = "com.norrawitro.nassistant.test";
const env = { ...process.env, MSYS_NO_PATHCONV: "1" };
const adb = (...a) => execFileSync("adb", a, { encoding: "utf8", env, maxBuffer: 64 << 20 }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const ok = (name, cond, info) => { results.push(!!cond); console.log(cond ? "PASS" : "FAIL", name, info === undefined ? "" : "· " + JSON.stringify(info).slice(0, 400)); };

let ws, seq = 0; const waiting = {};
async function connect(pkg) {
  if (ws) try { ws.close(); } catch {}
  for (let i = 0; i < 60; i++) {
    try {
      const pid = adb("shell", "pidof", pkg);
      if (pid) {
        try { adb("forward", "--remove", "tcp:9222"); } catch {}
        adb("forward", "tcp:9222", "localabstract:webview_devtools_remote_" + pid.split(/\s+/)[0]);
        const pages = await (await fetch("http://127.0.0.1:9222/json")).json();
        const page = pages.find(p => p.type === "page" && /index\.html/.test(p.url));
        if (page) {
          ws = new WebSocket(page.webSocketDebuggerUrl);
          await new Promise((a, b) => { ws.onopen = a; ws.onerror = b; });
          ws.onmessage = m => { const d = JSON.parse(m.data); if (waiting[d.id]) { waiting[d.id](d); delete waiting[d.id]; } };
          return;
        }
      }
    } catch {}
    await sleep(1000);
  }
  throw new Error("page of " + pkg + " did not come up");
}
function ev(expression, timeout = 20000) {
  const id = ++seq;
  return new Promise((a, b) => {
    const t = setTimeout(() => { delete waiting[id]; b(new Error("timeout")); }, timeout);
    waiting[id] = d => { clearTimeout(t); if (d.result && d.result.exceptionDetails) b(new Error(JSON.stringify(d.result.exceptionDetails).slice(0, 300))); else a(d.result && d.result.result ? d.result.result.value : undefined); };
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
}
async function until(fn, ms = 30000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = String(e); } await sleep(700); }
  return null;
}
const newest = f => { const m = f.match(/^(.*\/)([^/.]+)(\.\w+)$/); try { const n = adb("shell", "ls -t '" + m[1] + "'").split(/\r?\n/).find(x => x.startsWith(m[2]) && x.endsWith(m[3])); return n ? m[1] + n : f; } catch { return f; } };
const cat = f => { try { return adb("shell", "cat '" + newest(f) + "'"); } catch { return ""; } };
function tap(re) {
  adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
  const xml = adb("shell", "cat", "/sdcard/ui.xml");
  const nodes = xml.split("<node").filter(n => re.test((n.match(/ text="([^"]*)"/) || [])[1] || "") || re.test((n.match(/content-desc="([^"]*)"/) || [])[1] || ""));
  if (!nodes.length) return false;
  const m = nodes[nodes.length - 1].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  adb("shell", "input", "tap", String((+m[1] + +m[3]) >> 1), String((+m[2] + +m[4]) >> 1));
  return true;
}

const geo = (lat, lng) => adb("emu", "geo", "fix", String(lng), String(lat));
const st = () => ev("JSON.parse(Android.gpsState())");
const where = () => ev("JSON.parse(Android.whereNow())");
const notes = () => adb("shell", "dumpsys", "notification", "--noredact");
const HOME = [13.7563, 100.5018], FAR = [13.7900, 100.5500]; // about 6 km apart

(async () => {
  try { adb("uninstall", N); } catch {}
  await sleep(20000); // Android orphans an uninstalled app's files a little later; wait so it does not hit the new install's files
  try { adb("shell", "rm", "-rf", "/sdcard/Documents/N-assistant-GPS"); } catch {}
  adb("install", "-r", "-g", NAT);
  for (const p of ["ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "POST_NOTIFICATIONS"]) {
    try { adb("shell", "pm", "grant", N, "android.permission." + p); } catch {}
  }
  adb("shell", "settings", "put", "secure", "location_mode", "3");
  adb("shell", "appops", "set", N, "SCHEDULE_EXACT_ALARM", "allow");
  geo(...HOME);
  adb("shell", "am", "start", "-n", N + "/com.norrawitro.nassistant.MainActivity");
  await connect(N);
  await until(() => ev("typeof NApp === 'object' && !!document.getElementById('gpsCard')"));
  try { await ev("document.getElementById('onboard') && (document.getElementById('onboard').hidden = true); true"); } catch {}

  const s0 = await st();
  ok("1 own GPS available in the Test app, location granted", s0.available && s0.permission && s0.background, s0);
  await ev("NApp.showTab('remind'); true");
  ok("2 GPS card shown in the reminders tab, feature #57 listed",
    await ev("!document.getElementById('gpsCard').hidden && NApp.features().some(f => f.n === 57)"));

  // Settings: every minute, name a spot after 2 fixes there.
  await ev(`Android.gpsSettings(JSON.stringify({intervalMin: 1, checkEvery: 2, radiusM: 100})); true`);
  const s1 = await st();
  ok("3 settings saved", s1.intervalMin === 1 && s1.checkEvery === 2 && s1.radiusM === 100, s1);

  // Name home where the phone is now.
  await ev(`Android.gpsNameHere("บ้านทดสอบ"); true`);
  const places = await until(async () => { const p = JSON.parse(await ev("Android.gpsPlaces()")); return p.length ? p : null; }, 60000);
  ok("4 place named here", places && places[0].name === "บ้านทดสอบ" && Math.abs(places[0].lat - HOME[0]) < 0.001, places);

  // Place reminders on that name (N-assistant's own rules).
  await ev(`localStorage.removeItem("x"); Android.setPlaceRules(JSON.stringify([{id:"r1",when:"enter",place:"บ้านทดสอบ",text:"ถึงบ้านแล้ว ทดสอบ",on:true},{id:"r2",when:"leave",place:"บ้านทดสอบ",text:"ออกจากบ้าน เติมน้ำมัน",on:true}])); true`);

  // Start recording at home: the first fix arrives inside the place.
  await ev("Android.gpsStart(); true");
  const w1 = await until(async () => { const w = await where(); return w.source === "local" && w.place === "บ้านทดสอบ" ? w : null; }, 90000);
  ok("5 recording: first fix inside the place, where = บ้านทดสอบ from the own GPS", w1, w1 || await where());
  ok("6 arrive reminder shown", await until(() => /ถึงบ้านแล้ว ทดสอบ/.test(notes()), 20000));
  ok("7 place picker lists the own place", (w1 && w1.places || []).includes("บ้านทดสอบ"), w1 && w1.places);
  const s2 = await st();
  ok("8 state: recording, today's rows counted", s2.recording && s2.dayRows >= 1, s2);

  // Move away 6 km; the next fix (within ~1 min) is outside: leave.
  geo(...FAR);
  const w2 = await until(async () => { const w = await where(); return w.source === "local" && w.place === "" && w.type === "fix" ? w : null; }, 150000);
  ok("9 moved away: left the place", w2, w2 || await where());
  ok("10 leave reminder shown", await until(() => /ออกจากบ้าน เติมน้ำมัน/.test(notes()), 20000));

  // Stay at the far spot: after 2 fixes the app names it (geocoder) or asks.
  const s3 = await until(async () => { const s = await st(); return s.places >= 2 || (s.pending && !s.pending.looking) ? s : null; }, 200000);
  if (s3 && s3.pending) {
    ok("11 unnamed spot: asked คุณอยู่ที่ไหน? (no geocoder result here)", !(await ev("document.getElementById('gpsAsk').hidden")), s3.pending);
    await ev(`document.getElementById("gpsAskName").value = "ร้านทดสอบ"; document.getElementById("gpsAskSave").click(); true`);
    const p2 = await until(async () => { const p = JSON.parse(await ev("Android.gpsPlaces()")); return p.find(x => x.name === "ร้านทดสอบ"); }, 20000);
    ok("12 answer saved as a place", p2, p2);
  } else {
    const p = JSON.parse(await ev("Android.gpsPlaces()"));
    ok("11 unnamed spot named from coordinates", s3 && p.length >= 2, p);
    ok("12 (named automatically, no question needed)", true);
  }

  // Route file.
  const files = JSON.parse(await ev("Android.gpsFiles()"));
  const rows = files.length ? JSON.parse(await ev(`Android.gpsReadFile("${files[0].id}")`)) : [];
  ok("13 daily route file in Documents/N-assistant-GPS with rows and names", files.length && /N-assistant-GPS/.test(files[0].folder) && rows.length >= 3 && rows.some(r => r[3] === "บ้านทดสอบ"), { files: files.slice(0, 2), rows: rows.slice(0, 4) });
  const km = rows.length ? parseFloat(rows[rows.length - 1][8] || "0") : 0;
  ok("14 distance counted (about 6 km)", km > 4 && km < 9, km);

  // Speed alert on and off.
  await ev("Android.gpsSpeed(true, 60); true");
  const s4 = await until(async () => { const s = await st(); return s.speedOn && s.speedLimit === 60 ? s : null; });
  ok("15 Speed alert on with limit 60", s4, s4 || await st());
  await ev("Android.gpsSpeed(false, 60); true");
  ok("16 Speed alert off", await until(async () => !(await st()).speedOn));

  // Stop.
  await ev("Android.gpsStop(); true");
  const s5 = await until(async () => { const s = await st(); return !s.recording ? s : null; });
  const w5 = await where();
  ok("17 stopped: not recording, where says stopped", s5 && w5.type === "stopped" && w5.source === "local", { s5: s5 && s5.recording, w5 });
  ok("18 recording notification gone", await until(() => !/N-assistant กำลังบันทึกการเดินทาง/.test(notes()), 15000));

  const pass = results.filter(Boolean).length;
  console.log(`\n${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error("ERROR", e); process.exit(2); });
