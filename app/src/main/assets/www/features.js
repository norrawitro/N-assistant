/*
 * Features added on top of app.js, through window.NApp (shared helpers) and its hooks:
 * to-do list and journal by voice, weekly summary, AI per task and per-AI tests, Ollama model manager,
 * semantic search, PDF/DOCX import, audio transcription, morning summary with weather and calendar,
 * driving mode, Live room and voice settings, Bluetooth headset, offline mode, app lock, error log,
 * data page with delete-all, first-run steps, home layout, ask again with another AI, notification reply.
 */
(() => {
  "use strict";
  const N = window.NApp;
  if (!N) return;
  const { A, $, esc, uid, hooks, handlers } = N;
  const S = () => N.settings();
  const C = window.NCmds;
  const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
  const say = (text, src) => N.liveReply(text, "bot", src ? { src } : undefined);
  const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const listOf = name => (N.docs()[name] && Array.isArray(N.docs()[name].list)) ? N.docs()[name].list : [];
  const saveList = (name, list) => N.save(name, { list, updatedAt: Date.now() });
  const dayMs = 864e5;

  // ---------- requests to Ollama on this phone (POST / DELETE as well as GET) ----------
  const fPending = {};
  let fSeq = 0;
  const origLocal = handlers.local;
  handlers.local = r => {
    if (r && fPending[r.id]) { const p = fPending[r.id]; delete fPending[r.id]; p(r); return; }
    if (origLocal) origLocal(r);
  };
  function localSend(method, path, body, timeoutMs = 30000) {
    if (!A || !A.localRequest) return Promise.reject(new Error("ใช้ได้เฉพาะในแอปบนมือถือ"));
    const base = String(S().localUrl || N.DEFAULT_SETTINGS.localUrl).replace(/\/+$/, "");
    return new Promise(resolve => {
      const id = "f" + (++fSeq);
      fPending[id] = resolve;
      A.localRequest(id, method, base + path, body ? JSON.stringify(body) : "");
      setTimeout(() => { if (fPending[id]) { delete fPending[id]; resolve({ id, error: "ไม่ตอบภายในเวลาที่กำหนด" }); } }, timeoutMs);
    }).then(r => {
      if (r.error === "offline") throw new Error("ติดต่อ Ollama ไม่ได้ เปิด Termux แล้วรัน: ollama serve");
      if (r.error) throw new Error(r.error);
      let data = {}; try { data = JSON.parse(r.body || "{}"); } catch {}
      if (!r.ok) throw new Error(data.error || ("Ollama ตอบกลับรหัส " + r.status));
      return data;
    });
  }

  // =====================================================================================
  // To-do list (voice and screen)
  // =====================================================================================
  const todos = () => listOf("todos");
  function addTodo(text) { const t = { id: uid(), text: String(text).trim(), done: false, at: Date.now() }; saveList("todos", [...todos(), t]); renderTodos(); return t; }
  function setTodo(id, done) { saveList("todos", todos().map(t => t.id === id ? { ...t, done, doneAt: done ? Date.now() : null } : t)); renderTodos(); }
  function renderTodos() {
    const box = $("todoList"); if (!box) return;
    const list = todos().slice().sort((a, b) => (a.done - b.done) || (b.at - a.at));
    box.textContent = "";
    const open = list.filter(t => !t.done).length;
    $("todoCount").textContent = list.length ? `(ค้าง ${open} จาก ${list.length})` : "";
    if (!list.length) { const p = document.createElement("p"); p.className = "small muted"; p.textContent = "ยังไม่มีงานในรายการ พูดว่า \"เพิ่มงานซื้อนม\" หรือพิมพ์ด้านบน"; box.appendChild(p); return; }
    for (const t of list.slice(0, 80)) {
      const row = document.createElement("label"); row.className = "todo" + (t.done ? " done" : "");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!t.done; cb.dataset.id = t.id;
      const span = document.createElement("span"); span.textContent = t.text;
      const del = document.createElement("button"); del.type = "button"; del.className = "link-btn"; del.textContent = "ลบ"; del.dataset.del = t.id; del.setAttribute("aria-label", "ลบงาน " + t.text);
      row.append(cb, span, del); box.appendChild(row);
    }
  }
  on("todoList", "change", e => { const id = e.target.dataset.id; if (id) setTodo(id, e.target.checked); });
  on("todoList", "click", e => { const id = e.target.dataset.del; if (!id) return; e.preventDefault(); saveList("todos", todos().filter(t => t.id !== id)); renderTodos(); });
  on("todoAdd", "click", () => { const v = $("todoText").value.trim(); if (!v) return; addTodo(v); $("todoText").value = ""; });
  on("todoText", "keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("todoAdd").click(); } });
  on("todoClearDone", "click", () => { saveList("todos", todos().filter(t => !t.done)); renderTodos(); });

  // =====================================================================================
  // Journal by voice, and the weekly summary from the AI
  // =====================================================================================
  const journal = () => listOf("journal");
  function addJournal(text) { const j = { id: uid(), text: String(text).trim(), at: Date.now() }; saveList("journal", [...journal(), j].slice(-2000)); renderJournal(); return j; }
  function renderJournal() {
    const box = $("jList"); if (!box) return;
    box.textContent = "";
    const list = journal().slice().reverse().slice(0, 30);
    if (!list.length) { const p = document.createElement("p"); p.className = "small muted"; p.textContent = "ยังไม่มีบันทึก พูดว่า \"บันทึกประจำวัน วันนี้…\" หรือพิมพ์ด้านบน"; box.appendChild(p); return; }
    for (const j of list) {
      const d = document.createElement("div"); d.className = "jitem";
      const w = document.createElement("span"); w.className = "small muted"; w.textContent = new Date(j.at).toLocaleString("th-TH", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      const p = document.createElement("p"); p.textContent = j.text;
      d.append(w, p); box.appendChild(d);
    }
  }
  on("jAdd", "click", () => { const v = $("jText").value.trim(); if (!v) return; addJournal(v); $("jText").value = ""; });

  let weeklyFromLive = false;
  function weeklyPrompt(wk) {
    const start = N.dateOf(wk), end = new Date(start.getTime() + 7 * dayMs);
    const inWeek = t => t >= start.getTime() && t < end.getTime();
    const days = N.allDays().filter(d => { const t = N.dateOf(d.date).getTime(); return inWeek(t); });
    const dayLines = days.map(d => `- ${d.date}: งาน ${d.morning?.tasks || "-"} | อัปเดต ${d.evening?.notes || "-"} | เรื่องดี ${d.evening?.wins || "-"} | อารมณ์ ${d.evening?.mood || "-"}/5 | พลังงาน ${d.morning?.energy || "-"}/5`).join("\n");
    const jLines = journal().filter(j => inWeek(j.at)).map(j => `- ${new Date(j.at).toLocaleDateString("th-TH", { weekday: "short", day: "numeric" })}: ${j.text}`).join("\n");
    const done = todos().filter(t => t.done && t.doneAt && inWeek(t.doneAt)).map(t => t.text);
    const open = todos().filter(t => !t.done).map(t => t.text);
    return `คุณเป็นโค้ชส่วนตัวที่อบอุ่นและตรงไปตรงมา ตอบเป็นภาษาไทย ไม่เกิน 180 คำ ไม่ใช้ markdown เป็นภาษาพูดที่อ่านออกเสียงได้
${N.contextText(N.todayDate())}
สัปดาห์ที่เริ่ม ${start.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" })}
บันทึกแต่ละวัน:
${dayLines || "(ไม่มี)"}
บันทึกประจำวันด้วยเสียง:
${jLines || "(ไม่มี)"}
งานที่ทำเสร็จสัปดาห์นี้: ${done.join("; ") || "(ไม่มี)"}
งานที่ยังค้าง: ${open.join("; ") || "(ไม่มี)"}
สรุปสัปดาห์นี้: เรื่องที่ทำได้ดี รูปแบบอารมณ์และพลังงาน สิ่งที่ค้าง และคำแนะนำ 2 ข้อสำหรับสัปดาห์หน้า`;
  }
  function startWeekly(fromLive) {
    const wk = C.weekKey(new Date());
    if (N.isPending("weekly", wk)) { if (fromLive) say("กำลังสรุปสัปดาห์อยู่ครับ รอสักครู่"); return false; }
    let job;
    try { job = N.buildJob("weekly", wk, weeklyPrompt(wk), { effort: "medium" }); }
    catch (e) { if (fromLive) say("ยังสรุปไม่ได้ " + e.message); $("weeklyOut").textContent = e.message; return false; }
    weeklyFromLive = !!fromLive;
    $("weeklyOut").textContent = "AI กำลังสรุปสัปดาห์… ออกจากแอปได้ จะแจ้งเตือนเมื่อเสร็จ";
    $("weeklyBtn").disabled = true;
    N.startJob(job);
    return true;
  }
  hooks.result.weekly = res => {
    $("weeklyBtn").disabled = false;
    if (!res.ok) { $("weeklyOut").textContent = res.error || "สรุปไม่สำเร็จ"; if (weeklyFromLive) say("สรุปสัปดาห์ไม่สำเร็จ " + (res.error || "")); weeklyFromLive = false; return; }
    const text = N.cleanText(res.text);
    const all = { ...(N.docs().weekly || {}) }; all[res.date] = { text, at: Date.now(), ai: res.ai || "" };
    N.save("weekly", all);
    renderWeekly();
    if (weeklyFromLive) N.liveReply(text, "app", { sec: res.sec, ai: res.ai, tokens: res.tokens });
    weeklyFromLive = false;
  };
  function renderWeekly() {
    const out = $("weeklyOut"); if (!out) return;
    const all = N.docs().weekly || {}, keys = Object.keys(all).filter(k => /^\d{4}-/.test(k)).sort().reverse();
    if (!keys.length) { if (!N.isPending("weekly", C.weekKey(new Date()))) out.textContent = "ยังไม่มีสรุป กดปุ่มด้านบน หรือพูดว่า \"สรุปสัปดาห์\""; return; }
    out.textContent = "";
    for (const k of keys.slice(0, 4)) {
      const d = document.createElement("div"); d.className = "jitem";
      const h = document.createElement("b"); h.textContent = "สัปดาห์ที่เริ่ม " + N.dateOf(k).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
      const p = document.createElement("p"); p.textContent = all[k].text;
      d.append(h, p); out.appendChild(d);
    }
  }
  on("weeklyBtn", "click", () => startWeekly(false));

  // =====================================================================================
  // Voice commands for the above (run before the quick bot)
  // =====================================================================================
  hooks.beforeBot.push(t => {
    semanticPrefetch(t);
    const r = C && C.parse(t);
    if (!r) return false;
    if (r.type === "todoAdd") { addTodo(r.text); const n = todos().filter(x => !x.done).length; say(`เพิ่มลงรายการงานแล้วครับ ${r.text} ตอนนี้มีงานค้าง ${n} รายการ`, "รายการงาน"); return true; }
    if (r.type === "todoList") {
      const open = todos().filter(x => !x.done);
      say(open.length ? `งานค้าง ${open.length} รายการ ${open.slice(0, 8).map(x => x.text).join(" ต่อไป ")}` : "ไม่มีงานค้างในรายการครับ", "รายการงาน");
      return true;
    }
    if (r.type === "todoDone") {
      const hit = C.findTodo(todos(), r.text);
      if (!hit) return false; // not a to-do: let the bot and the AI handle it
      setTodo(hit.id, true);
      const n = todos().filter(x => !x.done).length;
      say(`ติ๊กว่าเสร็จแล้วครับ ${hit.text} เหลืองานค้าง ${n} รายการ`, "รายการงาน");
      return true;
    }
    if (r.type === "journal") { addJournal(r.text); say("บันทึกลงไดอารี่แล้วครับ", "บันทึกประจำวัน"); return true; }
    if (r.type === "weekly") { if (startWeekly(true)) say("ได้ครับ ส่งให้เอไอสรุปสัปดาห์นี้ เสร็จแล้วจะอ่านให้ฟัง", "คำสั่ง"); return true; }
    if (r.type === "drive") { setDrive(r.on); say(r.on ? "เปิดโหมดขับรถแล้วครับ พูดได้เลย ไม่ต้องดูจอ" : "ปิดโหมดขับรถแล้วครับ", "คำสั่ง"); return true; }
    if (r.type === "morning") { morningSummary(true); return true; }
    if (r.type === "weather") {
      if (!S().weatherPlace) return false; // no place set: let the AI answer as before
      if (S().offline) { say("โหมดออฟไลน์เปิดอยู่ จึงดูสภาพอากาศไม่ได้ครับ", "คำสั่ง"); return true; }
      weatherText().then(w => say(w || "ดูสภาพอากาศไม่สำเร็จครับ", "สภาพอากาศ"));
      return true;
    }
    return false;
  });

  // =====================================================================================
  // Per-task AI, streaming switch, and testing every AI one by one
  // =====================================================================================
  const TASKS = [["chat", "tChat"], ["brief", "tBrief"], ["reflection", "tReflection"], ["weekly", "tWeekly"]];
  function renderTaskAi() {
    const choices = N.aiChoices(), ta = S().taskAi || {};
    for (const [k, id] of TASKS) {
      const sel = $(id); if (!sel) continue;
      sel.innerHTML = "";
      sel.append(new Option("ใช้ AI หลัก", ""));
      choices.forEach(c => sel.append(new Option(c.label, c.id)));
      sel.value = choices.some(c => c.id === ta[k]) ? ta[k] : "";
    }
  }
  function renderAiList() {
    const box = $("aiList"); if (!box) return;
    box.textContent = "";
    for (const c of N.aiChoices()) {
      const d = document.createElement("div"); d.className = "day";
      d.innerHTML = `<span class="d">${c.id === N.currentChoice() ? "หลัก" : "AI"}</span><div class="s">${esc(c.label)}<div class="small muted" data-st="${esc(c.id)}">${esc(modelTests[c.id] || "ยังไม่ได้ทดสอบ")}</div></div>`;
      const b = document.createElement("button"); b.className = "btn small-btn"; b.type = "button"; b.textContent = "ทดสอบ"; b.dataset.test = c.id;
      d.appendChild(b); box.appendChild(d);
    }
  }
  const modelTests = lsGet("nassistant.modelTests", {});
  const testStarted = {};
  on("aiList", "click", e => {
    const id = e.target.dataset.test; if (!id) return;
    let job;
    try { job = N.buildJob("test", "t:" + id, "ตอบสั้นๆ ภาษาไทยหนึ่งประโยคว่า สวัสดีครับ ผมพร้อมช่วยแล้ว", { effort: "low", choice: id }); }
    catch (err) { modelTests[id] = "ทดสอบไม่ได้: " + err.message; lsSet("nassistant.modelTests", modelTests); renderAiList(); return; }
    testStarted[id] = Date.now();
    modelTests[id] = "กำลังทดสอบ…"; renderAiList();
    N.startJob(job);
  });
  hooks.result.modeltest = res => {
    const id = String(res.date).slice(2);
    const sec = testStarted[id] ? Math.round((Date.now() - testStarted[id]) / 1000) : res.sec;
    const when = new Date().toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    modelTests[id] = res.ok ? `ใช้ได้ · ${sec} วินาที${res.tokens != null ? ` · ${res.tokens} token` : ""} · ${when}` : `ไม่สำเร็จ: ${String(res.error || "").slice(0, 100)} · ${when}`;
    lsSet("nassistant.modelTests", modelTests);
    renderAiList();
  };
  on("aiListRefresh", "click", renderAiList);

  // =====================================================================================
  // Ollama models: list, download, delete (no Termux typing needed)
  // =====================================================================================
  const gb = n => n > 1e9 ? (n / 1e9).toFixed(1) + " GB" : (n / 1e6).toFixed(0) + " MB";
  async function renderOllama() {
    const box = $("olList"); if (!box) return;
    $("olStatus").textContent = "กำลังดูรายการโมเดล…";
    try {
      const data = await localSend("GET", "/api/tags");
      const models = data.models || [];
      box.textContent = "";
      for (const m of models) {
        const d = document.createElement("div"); d.className = "day";
        d.innerHTML = `<span class="d">${esc(gb(m.size || 0))}</span><div class="s">${esc(m.name)}${m.name === S().localModel ? ' <span class="chip ok">ใช้อยู่</span>' : ""}</div>`;
        const del = document.createElement("button"); del.className = "btn small-btn"; del.type = "button"; del.textContent = "ลบ"; del.dataset.olDel = m.name;
        d.appendChild(del); box.appendChild(d);
      }
      $("olStatus").textContent = models.length ? `มี ${models.length} โมเดล` : "ยังไม่มีโมเดล ใส่ชื่อแล้วกดดาวน์โหลด เช่น qwen3.5:4b";
    } catch (e) { $("olStatus").textContent = e.message; }
  }
  on("olRefresh", "click", renderOllama);
  on("olList", "click", async e => {
    const name = e.target.dataset.olDel; if (!name) return;
    if (!confirm(`ลบโมเดล ${name} ออกจาก Ollama? (ดาวน์โหลดใหม่ได้ภายหลัง)`)) return;
    $("olStatus").textContent = `กำลังลบ ${name}…`;
    try { await localSend("DELETE", "/api/delete", { model: name, name }); $("olStatus").textContent = `ลบ ${name} แล้ว`; renderOllama(); }
    catch (err) { $("olStatus").textContent = "ลบไม่สำเร็จ: " + err.message; }
  });
  on("olPullBtn", "click", async () => {
    const name = $("olPull").value.trim(); if (!name) { $("olStatus").textContent = "ใส่ชื่อโมเดลก่อน เช่น qwen3.5:4b"; return; }
    const btn = $("olPullBtn"); btn.disabled = true;
    const t0 = Date.now(), tick = setInterval(() => { $("olStatus").textContent = `กำลังดาวน์โหลด ${name}… ${Math.round((Date.now() - t0) / 1000)} วินาที (โมเดลใหญ่ใช้เวลาหลายนาที อย่าปิดแอป)`; }, 1000);
    try { await localSend("POST", "/api/pull", { model: name, name, stream: false }, 15 * 60 * 1000); $("olStatus").textContent = `ดาวน์โหลด ${name} เสร็จแล้ว เลือกใช้ได้ที่ "โมเดล" ด้านบน`; $("olPull").value = ""; renderOllama(); }
    catch (err) { $("olStatus").textContent = "ดาวน์โหลดไม่สำเร็จ: " + err.message; }
    finally { clearInterval(tick); btn.disabled = false; }
  });

  // =====================================================================================
  // Semantic search with an embedding model in Ollama
  // =====================================================================================
  const VEC_KEY = "nassistant.kbVec";
  let vecIndex = null;
  const loadVec = () => { if (!vecIndex) { vecIndex = lsGet(VEC_KEY, null); } return vecIndex; };
  const toB64 = arr => { const f = new Float32Array(arr), b = new Uint8Array(f.buffer); let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); };
  const fromB64 = s => { const bin = atob(s), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return new Float32Array(b.buffer); };
  const cos = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length && i < b.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return x && y ? d / Math.sqrt(x * y) : 0; };
  async function embed(texts) {
    const model = String(S().embedModel || "").trim();
    if (!model) throw new Error("ยังไม่ได้ใส่ชื่อโมเดล embedding");
    const data = await localSend("POST", "/api/embed", { model, input: texts }, 120000);
    if (!Array.isArray(data.embeddings)) throw new Error("Ollama ไม่ได้ส่ง embedding กลับมา (โมเดลนี้อาจไม่ใช่โมเดล embedding)");
    return data.embeddings;
  }
  on("semBuild", "click", async () => {
    $("sSaveBtn").click();
    const st = $("semStatus"), chunks = N.kbAll();
    if (!chunks.length) { st.textContent = "คลังความรู้ยังว่าง"; return; }
    $("semBuild").disabled = true;
    try {
      const items = [];
      for (let i = 0; i < chunks.length; i += 8) {
        st.textContent = `กำลังสร้างดัชนี ${Math.min(i + 8, chunks.length)} / ${chunks.length} ส่วน…`;
        const part = chunks.slice(i, i + 8);
        const vecs = await embed(part.map(c => `${c.title}\n${c.text}`.slice(0, 1500)));
        part.forEach((c, k) => items.push({ title: c.title, text: c.text, v: toB64(vecs[k] || []) }));
      }
      vecIndex = { model: S().embedModel, at: Date.now(), items };
      lsSet(VEC_KEY, vecIndex);
      st.textContent = `สร้างดัชนีความหมายแล้ว ${items.length} ส่วน ต่อไป Live จะหาเรื่องในคลังที่ความหมายใกล้กันได้ แม้ใช้คำต่างกัน`;
    } catch (e) { st.textContent = "สร้างไม่สำเร็จ: " + e.message + (/model/i.test(e.message) ? " (ลองดาวน์โหลด nomic-embed-text ในหัวข้อจัดการโมเดล)" : ""); }
    finally { $("semBuild").disabled = false; }
  });
  async function semanticSearch(q, k = 3) {
    const idx = loadVec(); if (!idx || !idx.items || !idx.items.length) return [];
    const [qv] = await embed([q]);
    return idx.items.map(it => ({ chunk: { title: it.title, text: it.text }, cover: cos(qv, fromB64(it.v)) }))
      .sort((a, b) => b.cover - a.cover).slice(0, k);
  }
  const semCache = new Map();
  function semanticPrefetch(q) {
    const idx = loadVec();
    if (!idx || !S().embedModel || semCache.has(q)) return;
    semCache.set(q, []);
    semanticSearch(q).then(hits => semCache.set(q, hits.filter(h => h.cover >= 0.55))).catch(() => {});
    if (semCache.size > 50) semCache.delete(semCache.keys().next().value);
  }
  hooks.kbExtra.push(q => semCache.get(q) || []);
  on("semSearch", "click", async () => {
    const q = $("kbQuery").value.trim(), box = $("kbResults"); if (!q) return;
    box.textContent = "กำลังค้นตามความหมาย…";
    try {
      const res = await semanticSearch(q, 3);
      box.textContent = res.length ? "" : "ยังไม่มีดัชนีความหมาย กดสร้างดัชนีก่อน";
      for (const r of res) {
        const d = document.createElement("div"); d.className = "kbhit";
        const b = document.createElement("b"); b.textContent = `${r.chunk.title} · ใกล้เคียง ${Math.round(r.cover * 100)}%`;
        d.append(b, document.createTextNode(r.chunk.text.slice(0, 400))); box.appendChild(d);
      }
    } catch (e) { box.textContent = e.message; }
  });

  // =====================================================================================
  // PDF and Word files into the knowledge base
  // =====================================================================================
  let pdfLib = null;
  function loadScript(src) { return new Promise((ok, bad) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => bad(new Error("โหลด " + src + " ไม่ได้")); document.head.appendChild(s); }); }
  hooks.importDoc = async file => {
    const buf = await file.arrayBuffer();
    if (/\.pdf$/i.test(file.name)) {
      if (!pdfLib) { pdfLib = await import("./vendor/pdfjs/pdf.mjs"); pdfLib.GlobalWorkerOptions.workerSrc = "./vendor/pdfjs/pdf.worker.mjs"; }
      const pdf = await pdfLib.getDocument({ data: new Uint8Array(buf) }).promise;
      const pages = [];
      for (let i = 1; i <= pdf.numPages && i <= 300; i++) {
        const tc = await (await pdf.getPage(i)).getTextContent();
        pages.push(tc.items.map(x => x.str + (x.hasEOL ? "\n" : "")).join(""));
      }
      return pages.map((p, i) => `# หน้า ${i + 1}\n${p.trim()}`).join("\n\n");
    }
    if (!window.mammoth) await loadScript("vendor/mammoth/mammoth.browser.min.js");
    const r = await window.mammoth.extractRawText({ arrayBuffer: buf });
    return r.value || "";
  };

  // =====================================================================================
  // Audio file to text (Whisper-style API of a saved provider)
  // =====================================================================================
  let sttText = "", sttName = "";
  function renderSttProfiles() {
    const sel = $("sSttProfile"); if (!sel) return;
    const list = N.profiles(), keep = S().sttProfile || "";
    sel.innerHTML = "";
    sel.append(new Option(list.length ? "เลือกผู้ให้บริการ…" : "ยังไม่มีผู้ให้บริการที่บันทึกไว้ (บันทึกได้ในตั้งค่า → ผู้ช่วย AI)", ""));
    list.forEach(p => sel.append(new Option(`${p.name} · ${p.url}`, p.id)));
    sel.value = list.some(p => p.id === keep) ? keep : "";
  }
  on("sttBtn", "click", () => {
    const st = $("sttStatus");
    if (!A || !A.transcribeFile) { st.textContent = "ใช้ได้เฉพาะในแอปบนมือถือ"; return; }
    $("sSaveBtn").click();
    if (S().offline) { st.textContent = "โหมดออฟไลน์เปิดอยู่ ถอดเสียงต้องส่งไฟล์ไปยังผู้ให้บริการ"; return; }
    const p = N.profiles().find(x => x.id === ($("sSttProfile").value || S().sttProfile));
    if (!p) { st.textContent = "เลือกผู้ให้บริการที่มีบริการถอดเสียงก่อน (เช่น OpenAI หรือ Groq)"; return; }
    const model = ($("sSttModel").value || S().sttModel || "whisper-1").trim();
    st.textContent = "เลือกไฟล์เสียง…";
    A.transcribeFile("s" + uid(), p.url, p.key || "", model);
  });
  handlers.transcribed = r => {
    const st = $("sttStatus");
    if (!r) return;
    if (!r.ok) { st.textContent = "ถอดเสียงไม่สำเร็จ: " + (r.error || ""); return; }
    sttText = r.text || ""; sttName = r.name || "เสียง";
    $("sttOut").value = sttText; $("sttOut").hidden = false; $("sttActions").hidden = false;
    st.textContent = `ถอดเสียงแล้ว ${sttText.length.toLocaleString("th-TH")} ตัวอักษร จาก ${sttName}`;
  };
  on("sttToKb", "click", () => { const t = $("sttOut").value.trim(); if (!t) return; N.addKbFile("ถอดเสียง " + sttName.replace(/\.[a-z0-9]+$/i, ""), t, "file"); $("sttStatus").textContent = "เก็บลงคลังความรู้แล้ว"; });
  on("sttToRead", "click", () => { const t = $("sttOut").value.trim(); if (!t) return; $("readText").value = t; N.showTab("live"); });
  on("sttToJournal", "click", () => { const t = $("sttOut").value.trim(); if (!t) return; addJournal(t); $("sttStatus").textContent = "เก็บลงบันทึกประจำวันแล้ว"; });

  // =====================================================================================
  // Morning summary: weather, calendar, reminders, to-dos and the plan, read aloud
  // =====================================================================================
  async function geo(place) {
    const cache = lsGet("nassistant.geo", {});
    if (cache.place === place && cache.lat != null) return cache;
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=th&name=${encodeURIComponent(place)}`);
    const j = await r.json();
    const g = j.results && j.results[0];
    if (!g) throw new Error("ไม่พบสถานที่ " + place);
    const out = { place, lat: g.latitude, lon: g.longitude, name: g.name };
    lsSet("nassistant.geo", out);
    return out;
  }
  async function weatherText() {
    const place = String(S().weatherPlace || "").trim();
    if (!place || S().offline) return "";
    try {
      const g = await geo(place);
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`);
      const j = await r.json();
      const d = j.daily || {}, cur = j.current || {};
      const words = C.weatherWords(d.weather_code ? d.weather_code[0] : cur.weather_code);
      const rain = d.precipitation_probability_max ? d.precipitation_probability_max[0] : null;
      return `อากาศที่${g.name}วันนี้${words} ตอนนี้ ${Math.round(cur.temperature_2m)} องศา ต่ำสุด ${Math.round(d.temperature_2m_min[0])} สูงสุด ${Math.round(d.temperature_2m_max[0])} องศา` + (rain != null ? ` โอกาสฝน ${rain} เปอร์เซ็นต์` : "");
    } catch (e) { return "ดูสภาพอากาศไม่สำเร็จ " + e.message; }
  }
  function calendarText() {
    if (!A || !A.calendarToday) return "";
    let list = []; try { list = JSON.parse(A.calendarToday() || "[]"); } catch {}
    if (!list.length) return "";
    return `ในปฏิทินวันนี้มี ${list.length} นัด ` + list.slice(0, 6).map(e => (e.allDay ? "ทั้งวัน " : N.hhmm(new Date(e.start)) + " ") + e.title).join(" ต่อไป ");
  }
  async function morningSummary(fromLive) {
    const s = S(), now = new Date();
    const parts = [`${now.getHours() < 12 ? "อรุณสวัสดิ์" : "สวัสดี"}${s.name ? "ครับ " + s.name : "ครับ"} วันนี้${N.thDate(now)}`];
    const w = await weatherText(); if (w) parts.push(w);
    const cal = calendarText(); if (cal) parts.push(cal);
    const rem = N.remindersOn(N.todayDate()).filter(r => { const n = N.nextAt(r); return n && n.toDateString() === now.toDateString(); });
    if (rem.length) parts.push(`การเตือนวันนี้ ${rem.slice(0, 6).map(r => `${r.time} ${r.text}`).join(" ต่อไป ")}`);
    const open = todos().filter(t => !t.done);
    if (open.length) parts.push(`งานค้าง ${open.length} รายการ เช่น ${open.slice(0, 3).map(t => t.text).join(" ")}`);
    const b = N.today().morning.brief;
    if (b && b.focus) parts.push(`เป้าหลักวันนี้ ${b.focus}`);
    const text = parts.join(". ");
    const st = $("morningStatus"); if (st) st.textContent = text;
    if (N.liveOn()) say(text, "สรุปเช้า");
    else {
      N.addConvo("bot", text, { src: "สรุปเช้า" });
      $("readText").value = text;
      N.startReading(0);
    }
  }
  on("morningReadBtn", "click", () => morningSummary(false));
  on("calPerm", "click", () => { if (A && A.askCalendar) A.askCalendar(); else $("calStatus").textContent = "ใช้ได้เฉพาะในแอปบนมือถือ"; });
  handlers.calendarPerm = ok => { $("calStatus").textContent = ok ? "อ่านปฏิทินได้แล้ว นัดของวันนี้จะอยู่ในสรุปเช้า" : "ยังไม่ได้รับสิทธิ์อ่านปฏิทิน"; };
  // After the morning alarm is stopped, the summary is read once (when turned on in Settings).
  on("ringStop", "click", () => { if ($("ring").dataset.kind !== "evening" && S().morningRead) setTimeout(() => morningSummary(false), 1200); });

  // =====================================================================================
  // Driving mode: big Live button, screen stays on, nothing else on screen
  // =====================================================================================
  function setDrive(enable) {
    document.body.classList.toggle("drive", enable);
    if (A && A.keepScreenOn) A.keepScreenOn(enable);
    $("driveBar").hidden = !enable;
    if (enable) {
      N.showTab("live");
      N.setLiveMode("ai");
      if (!N.liveOn()) $("liveSwitch").click();
    }
    lsSet("nassistant.drive", enable);
  }
  on("driveBtn", "click", () => setDrive(true));
  on("driveExit", "click", () => setDrive(false));
  hooks.convoExtra.push((li, m) => {
    if (document.body.classList.contains("drive") && (m.who === "app" || m.who === "bot")) $("driveLast").textContent = m.text;
  });

  // =====================================================================================
  // Ask again with another AI (button under each AI answer in the conversation)
  // =====================================================================================
  hooks.convoExtra.push((li, m) => {
    if (m.who !== "app" || !m.q) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "link-btn again"; b.textContent = "↻ ถามใหม่ด้วย AI อื่น";
    b.addEventListener("click", () => {
      const row = document.createElement("span"); row.className = "again-row";
      const sel = document.createElement("select"); sel.setAttribute("aria-label", "เลือก AI");
      N.aiChoices().forEach(c => sel.append(new Option(c.label, c.id)));
      const go = document.createElement("button"); go.type = "button"; go.className = "btn small-btn"; go.textContent = "ถาม";
      go.addEventListener("click", () => {
        N.addConvo("note", `ถาม "${m.q.length > 50 ? m.q.slice(0, 50) + "…" : m.q}" ใหม่ด้วย ${N.choiceLabel(sel.value)}`);
        N.askLiveAI(m.q, "", { choice: sel.value });
      });
      row.append(sel, go); b.replaceWith(row);
    });
    li.appendChild(b);
  });

  // =====================================================================================
  // Live: room sensitivity, bot / AI voices, Bluetooth headset, headset button, widget
  // =====================================================================================
  function pushLiveSettings() {
    const s = S();
    if (!A) return;
    if (A.liveSetSilence) A.liveSetSilence(+s.quietMs || 2000, +s.marginDb || 4);
    if (A.liveSetOffline) A.liveSetOffline(!!s.offline || !!s.offlineSpeech);
    if (A.liveSetVoice) A.liveSetVoice(s.voiceName || "");
  }
  hooks.sayStyle = kind => {
    const s = S(), base = +localStorage.getItem("nassistant.liveRate") || 1;
    const rate = +(kind === "bot" ? s.botRate : s.aiRate) || base;
    const pitch = +(kind === "bot" ? s.botPitch : s.aiPitch) || 1;
    return { rate, pitch };
  };
  on("voiceLoad", "click", () => {
    const sel = $("sVoice"), keep = S().voiceName || "";
    let list = []; try { list = JSON.parse(A && A.liveVoices ? A.liveVoices() : "[]"); } catch {}
    if (!list.length) { $("voiceStatus").textContent = "เปิด Live ก่อนหนึ่งครั้ง แล้วกดอีกครั้ง (ต้องให้ระบบเสียงพูดพร้อมก่อน)"; return; }
    sel.innerHTML = ""; sel.append(new Option("เสียงไทยเริ่มต้นของเครื่อง", ""));
    list.forEach(v => sel.append(new Option(`${v.name}${v.offline ? " (ไม่ใช้เน็ต)" : " (ใช้เน็ต)"}`, v.name)));
    sel.value = list.some(v => v.name === keep) ? keep : "";
    $("voiceStatus").textContent = `พบเสียงไทย ${list.length} เสียง`;
  });
  on("voiceTest", "click", () => {
    if (!N.liveOn()) { $("voiceStatus").textContent = "เปิด Live ก่อน แล้วกดทดสอบ"; return; }
    $("sSaveBtn").click();
    N.liveReply("นี่คือเสียงของบอท ตอบเร็วจากในเครื่อง", "bot", { src: "ทดสอบเสียง" });
    setTimeout(() => N.liveReply("และนี่คือเสียงของเอไอ เมื่อตอบเรื่องที่ต้องคิด", "app"), 300);
  });
  on("btMicBtn", "click", () => {
    if (!A || !A.setBluetoothMic) { $("btStatus").textContent = "ใช้ได้เฉพาะในแอปบนมือถือ"; return; }
    const want = $("btMicBtn").getAttribute("aria-pressed") !== "true";
    const r = A.setBluetoothMic(want);
    const okNow = r === "on";
    $("btMicBtn").setAttribute("aria-pressed", String(want && okNow));
    $("btMicBtn").textContent = `ไมค์หูฟัง Bluetooth: ${want && okNow ? "เปิด" : "ปิด"}`;
    $("btStatus").textContent = r === "on" ? "ใช้ไมค์และลำโพงของหูฟังแล้ว" : r === "off" ? "กลับมาใช้ไมค์ของเครื่อง" : r === "no_headset" ? "ไม่พบหูฟัง Bluetooth ที่ต่ออยู่" : "เปลี่ยนไม่สำเร็จ: " + r;
  });
  handlers.headset = () => { N.showTab("live"); $("liveSwitch").click(); };
  handlers.widgetLive = () => { N.showTab("live"); N.setLiveMode("ai"); if (!N.liveOn()) $("liveSwitch").click(); };

  // =====================================================================================
  // Permissions: clear messages, and a way to the app's settings when Android stops asking
  // =====================================================================================
  handlers.perm = p => {
    if (!p) return;
    if (onboardWaiting === p.name) { onboardWaiting = null; onboardStep(onboardIdx + 1); }
    if (p.name === "mic" && !p.ok) {
      const box = $("permWarn");
      box.innerHTML = p.blocked
        ? 'Android ไม่ถามสิทธิ์ไมโครโฟนอีกแล้ว (เคยกดไม่อนุญาต) Live และคำปลุกจึงใช้ไม่ได้ <button class="btn" type="button" id="fixMic">เปิดหน้าสิทธิ์ของแอป</button>'
        : 'ยังไม่ได้อนุญาตไมโครโฟน Live ต้องใช้ไมค์เพื่อฟังเสียงพูด (เสียงถูกแปลงเป็นข้อความโดยระบบของเครื่อง) <button class="btn" type="button" id="fixMic">ขอสิทธิ์อีกครั้ง</button>';
      box.hidden = false;
      $("fixMic").onclick = () => { box.hidden = true; if (p.blocked) A.openAppSettings(); else A.askMic(); };
    }
  };

  // =====================================================================================
  // First run: one step at a time, each permission with its reason
  // =====================================================================================
  const STEPS = [
    { t: "ยินดีต้อนรับสู่ N-assistant", d: "ผู้ช่วยส่วนตัวที่คุยด้วยเสียงภาษาไทย ตั้งเตือน จดบันทึก วางแผนตอนเช้า และอ่านข้อความให้ฟัง ข้อมูลทั้งหมดเก็บในเครื่องนี้", b: "เริ่มตั้งค่า" },
    { t: "การแจ้งเตือน", d: "ใช้สำหรับนาฬิกาปลุก การเตือนความจำ และบอกเมื่อ AI ตอบเสร็จตอนที่ไม่ได้เปิดแอป", b: "อนุญาตการแจ้งเตือน", perm: "notifications" },
    { t: "ไมโครโฟน", d: "ใช้ตอนเปิด Live หรือคำปลุกเท่านั้น เสียงถูกแปลงเป็นข้อความด้วยระบบของเครื่อง แอปไม่บันทึกเสียงเก็บไว้", b: "อนุญาตไมโครโฟน", perm: "mic" },
    { t: "เลือก AI", d: "บอทตอบเรื่องง่ายได้ทันทีโดยไม่ต้องใช้ AI เรื่องที่ต้องคิดจะส่งให้ AI ที่เลือก: AI ในเครื่อง (Ollama ใน Termux ฟรี), Claude หรือผู้ให้บริการอื่น ตั้งได้ภายหลังในตั้งค่า", b: "ไปตั้งค่า AI", go: "settings" },
    { t: "พร้อมแล้ว", d: "แตะปุ่ม LIVE แล้วพูดได้เลย เช่น \"เตือนกินยาสองทุ่ม\" \"เพิ่มงานซื้อนม\" หรือ \"วันนี้มีอะไรบ้าง\"", b: "เริ่มใช้งาน" },
  ];
  let onboardIdx = 0, onboardWaiting = null;
  function onboardStep(i) {
    onboardIdx = i;
    if (i >= STEPS.length) { endOnboard(); return; }
    const s = STEPS[i];
    $("obStep").textContent = `ขั้นที่ ${i + 1} จาก ${STEPS.length}`;
    $("obTitle").textContent = s.t; $("obText").textContent = s.d; $("obGo").textContent = s.b;
    $("obGo").focus();
  }
  function endOnboard() { $("onboard").hidden = true; try { localStorage.setItem("nassistant.onboarded", "1"); } catch {} }
  on("obGo", "click", () => {
    const s = STEPS[onboardIdx];
    if (s.perm && A) { onboardWaiting = s.perm; if (s.perm === "mic") A.askMic(); else A.askNotifications(); return; }
    if (s.go) { endOnboard(); N.showTab(s.go); setTimeout(() => $("sProvider").scrollIntoView({ block: "center" }), 100); return; }
    onboardStep(onboardIdx + 1);
  });
  on("obSkip", "click", () => { onboardWaiting = null; onboardStep(onboardIdx + 1); });
  on("obClose", "click", endOnboard);

  // =====================================================================================
  // Privacy: offline mode, app lock, memory age, data on this phone and deleting it
  // =====================================================================================
  function renderLock() {
    const b = $("lockBtn"); if (!b) return;
    let st = { on: false, secure: false }; try { st = JSON.parse(A && A.lockState ? A.lockState() : "{}"); } catch {}
    b.setAttribute("aria-pressed", String(!!st.on));
    b.textContent = `ล็อกแอปด้วยลายนิ้วมือ/รหัสเครื่อง: ${st.on ? "เปิด" : "ปิด"}`;
    $("lockStatus").textContent = !A ? "ใช้ได้เฉพาะในแอปบนมือถือ" : !st.secure ? "เครื่องนี้ยังไม่ได้ตั้งรหัสหน้าจอ ต้องตั้งรหัส PIN, แบบ หรือลายนิ้วมือของเครื่องก่อน การล็อกจึงจะมีผล" : st.on ? "แอปจะล็อกทุกครั้งที่เปิด และเมื่อออกจากแอปเกิน 30 วินาที" : "";
  }
  on("lockBtn", "click", () => { if (!A || !A.setLock) return; let st = {}; try { st = JSON.parse(A.lockState()); } catch {} A.setLock(!st.on); renderLock(); });

  const kb = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KB" : (n / 1048576).toFixed(2) + " MB";
  function renderData() {
    const box = $("dataList"); box.textContent = "";
    const d = N.docs(), rows = [];
    const count = (label, n, bytes) => rows.push([label, n, bytes]);
    const days = Object.keys(d).filter(k => k.startsWith("day-"));
    count("บันทึกรายวัน (เช้า/เย็น)", `${days.length} วัน`, days.reduce((a, k) => a + JSON.stringify(d[k]).length, 0));
    count("การเตือน", `${N.reminders().length} รายการ`, JSON.stringify(d.reminders || "").length);
    count("รายการงาน", `${todos().length} รายการ`, JSON.stringify(d.todos || "").length);
    count("บันทึกประจำวัน", `${journal().length} รายการ`, JSON.stringify(d.journal || "").length);
    count("คลังความรู้", `${N.kbFiles().length} เรื่อง`, JSON.stringify(d.kb || "").length);
    count("คำตอบที่จำไว้", `${N.memList().length} รายการ`, JSON.stringify(d.memory || "").length);
    count("สรุปรายสัปดาห์", `${Object.keys(d.weekly || {}).length} สัปดาห์`, JSON.stringify(d.weekly || "").length);
    let convoN = 0; try { convoN = JSON.parse(localStorage.getItem("nLiveConvo") || "[]").length; } catch {}
    count("บันทึกการสนทนา Live", `${convoN} ข้อความ`, (localStorage.getItem("nLiveConvo") || "").length);
    count("ดัชนีความหมาย", loadVec() ? `${loadVec().items.length} ส่วน` : "ไม่มี", (localStorage.getItem(VEC_KEY) || "").length);
    count("ข้อความในกล่องอ่าน", "", (localStorage.getItem("nassistant.read") || "").length);
    let secrets = []; try { secrets = JSON.parse(A && A.secretNames ? A.secretNames() : "[]"); } catch {}
    const NAMES = { "nassistant.apikey": "Claude API key", "nassistant.apikey.other": "API key ผู้ให้บริการ", "nassistant.mdchat.token": "GitHub token", "nassistant.mdchat.key": "กุญแจไฟล์ MD", "nassistant.aiProfiles": "ผู้ให้บริการที่บันทึกไว้" };
    count("กุญแจและ token (เข้ารหัสด้วย Android Keystore)", secrets.map(k => NAMES[k] || k).join(", ") || "ไม่มี", 0);
    for (const [label, n, bytes] of rows) {
      const r = document.createElement("div"); r.className = "day";
      r.innerHTML = `<span class="d">${esc(bytes ? kb(bytes) : "")}</span><div class="s">${esc(label)}<div class="small muted">${esc(n)}</div></div>`;
      box.appendChild(r);
    }
    let files = []; try { files = JSON.parse(A && A.appFiles ? A.appFiles() : "[]"); } catch {}
    const f = document.createElement("p"); f.className = "small muted";
    f.textContent = files.length ? `ไฟล์นอกแอป (${files.length} ไฟล์): ` + files.map(x => `${x.path}${x.name} (${kb(x.size)})`).join(", ") : "ไฟล์นอกแอป: ไม่มี หรือดูไม่ได้";
    box.appendChild(f);
  }
  on("dataShow", "click", () => { $("dataBox").hidden = false; renderData(); });
  on("wipeConfirm", "input", () => { $("wipeBtn").disabled = $("wipeConfirm").value.trim() !== "ลบทั้งหมด"; });
  on("wipeBtn", "click", () => {
    if ($("wipeConfirm").value.trim() !== "ลบทั้งหมด") return;
    const files = $("wipeFiles").checked;
    let n = 0;
    try { n = A && A.wipeNative ? A.wipeNative(files) : 0; } catch {}
    try { localStorage.clear(); if (!files) localStorage.setItem("nassistant.noRestore", "1"); localStorage.setItem("nassistant.onboarded", "1"); } catch {}
    alert(`ลบข้อมูลในแอปแล้ว${files ? ` และลบไฟล์นอกแอป ${n} ไฟล์ (ไฟล์ที่แอปเวอร์ชันก่อนการติดตั้งใหม่สร้างไว้ อาจต้องลบเองในแอปจัดการไฟล์)` : " (ไฟล์สำรองใน Documents/N-assistant ยังอยู่)"}`);
    location.reload();
  });
  on("memPrune", "click", () => { $("sSaveBtn").click(); const n = N.pruneMem(); $("memPruneStatus").textContent = (+S().memDays ? `ลบความจำที่ไม่ได้ใช้นานกว่า ${S().memDays} วันแล้ว ${n} รายการ` : "ตั้งอายุความจำก่อน"); });

  // ---------- error log ----------
  on("errShow", "click", () => { const t = A && A.errorLog ? A.errorLog() : ""; $("errLog").textContent = t || "ไม่มีข้อผิดพลาดที่บันทึกไว้"; $("errLog").hidden = false; });
  on("errShare", "click", () => { const t = A && A.errorLog ? A.errorLog() : ""; if (!t) { $("errLog").textContent = "ไม่มีข้อผิดพลาดที่บันทึกไว้"; $("errLog").hidden = false; return; } const info = (() => { try { return JSON.parse(A.info()); } catch { return {}; } })(); A.shareText("N-assistant error log", `N-assistant ${info.version || ""}\n\n${t}`); });
  on("errClear", "click", () => { if (A && A.clearErrorLog) A.clearErrorLog(); $("errLog").textContent = "ล้างแล้ว"; });

  // =====================================================================================
  // Home screen layout and the extra looks
  // =====================================================================================
  const CARDS = { read: [".readcard"], convo: ["#convoCard"], light: ["#statusLight"], pick: ["label.ai-pick"], mic: ["#micInfo"], mode: ["#p-live .seg"] };
  function applyCards() {
    const lc = S().liveCards || {};
    for (const [k, sels] of Object.entries(CARDS)) sels.forEach(sel => document.querySelectorAll(sel).forEach(el => el.classList.toggle("user-hidden", lc[k] === false)));
  }

  // =====================================================================================
  // Settings: save and fill the new fields
  // =====================================================================================
  const val = id => $(id) ? $(id).value : undefined;
  const chk = id => $(id) ? $(id).checked : undefined;
  hooks.settingsSave.push(() => {
    const taskAi = {}; for (const [k, id] of TASKS) { const v = val(id); if (v) taskAi[k] = v; }
    const liveCards = {}; for (const k of Object.keys(CARDS)) { const el = $("lc_" + k); if (el) liveCards[k] = el.checked; }
    return {
      taskAi, liveCards, stream: chk("sStream"), memDays: +val("sMemDays") || 0, offline: chk("sOffline"), offlineSpeech: chk("sOfflineSpeech"),
      weatherPlace: (val("sWeatherPlace") || "").trim(), morningRead: chk("sMorningRead"),
      quietMs: +val("sQuiet") || 2000, marginDb: +val("sMargin") || 4,
      botRate: +val("sBotRate") || 0, botPitch: +val("sBotPitch") || 1, aiRate: +val("sAiRate") || 0, aiPitch: +val("sAiPitch") || 1,
      voiceName: val("sVoice") || "", embedModel: (val("sEmbedModel") || "").trim(), sttProfile: val("sSttProfile") || "", sttModel: (val("sSttModel") || "whisper-1").trim(),
    };
  });
  const setV = (id, v) => { const el = $(id); if (el && document.activeElement !== el) { if (el.tagName === "SELECT" && v !== "" && ![...el.options].some(o => o.value === String(v))) el.append(new Option(String(v), String(v))); el.value = v ?? ""; } };
  const setC = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
  hooks.hydrate.push(s => {
    renderTaskAi(); renderAiList(); renderSttProfiles();
    setC("sStream", s.stream !== false); setV("sMemDays", String(s.memDays || 0)); setC("sOffline", s.offline); setC("sOfflineSpeech", s.offlineSpeech);
    setV("sWeatherPlace", s.weatherPlace || ""); setC("sMorningRead", s.morningRead);
    setV("sQuiet", String(s.quietMs || 2000)); setV("sMargin", String(s.marginDb || 4));
    setV("sBotRate", String(s.botRate || 0)); setV("sBotPitch", String(s.botPitch || 1)); setV("sAiRate", String(s.aiRate || 0)); setV("sAiPitch", String(s.aiPitch || 1));
    setV("sVoice", s.voiceName || ""); setV("sEmbedModel", s.embedModel || ""); setV("sSttModel", s.sttModel || "whisper-1");
    const lc = s.liveCards || {}; for (const k of Object.keys(CARDS)) setC("lc_" + k, lc[k] !== false);
    document.body.classList.toggle("offline", !!s.offline);
    $("offlineBadge").hidden = !s.offline;
    applyCards(); pushLiveSettings(); renderLock(); renderTodos(); renderJournal(); renderWeekly();
    setReplyTemplate();
  });

  // Saving settings applies the new ones at once (app.js saves, then this runs).
  on("sSaveBtn", "click", () => {
    const s = S();
    document.body.classList.toggle("offline", !!s.offline);
    $("offlineBadge").hidden = !s.offline;
    applyCards(); pushLiveSettings(); renderTaskAi(); renderAiList(); setReplyTemplate();
  });

  // ---------- notification reply (watch / car): a ready-made chat request with a placeholder ----------
  let tplTimer = null;
  function setReplyTemplate() {
    if (!A || !A.setReplyTemplate) return;
    clearTimeout(tplTimer);
    tplTimer = setTimeout(() => {
      try {
        const job = N.buildJob("chat", "chat", N.chatPrompt("__N_REPLY__"), { schema: N.CHAT_SCHEMA, effort: "low", userText: "__N_REPLY__" });
        delete job.stream; // nobody is looking at a page while answering from the watch
        A.setReplyTemplate(JSON.stringify(job));
      } catch { A.setReplyTemplate(""); }
    }, 1500);
  }

  // ---------- start ----------
  N.hydrate();
  if (A && !N.docs().settings && !localStorage.getItem("nassistant.onboarded")) { $("onboard").hidden = false; onboardStep(0); }
  if (lsGet("nassistant.drive", false)) setDrive(true);
})();
