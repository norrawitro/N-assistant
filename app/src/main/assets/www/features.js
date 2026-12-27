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
      const place = r.place || String(S().weatherPlace || "").trim();
      if (S().offline) { say("โหมดออฟไลน์เปิดอยู่ จึงดูสภาพอากาศไม่ได้ครับ", "คำสั่ง"); return true; }
      if (!place) { say("ที่ไหนครับ บอกชื่อจังหวัดหรือเมืองด้วย เช่น อากาศที่เชียงใหม่พรุ่งนี้ หรือตั้งเมืองของคุณไว้ในตั้งค่า สรุปตอนเช้า", "สภาพอากาศ"); return true; }
      weatherText(place, r.day || 0).then(w => say(w || "ดูสภาพอากาศไม่สำเร็จครับ", "สภาพอากาศ (Open-Meteo)"));
      return true;
    }
    if (r.type === "calendar") { const a = calAnswer(r); if (!a) return false; say(a, "ปฏิทิน"); return true; }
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
      const d = document.createElement("div"); d.className = "day ai-row";
      d.innerHTML = `<span class="d">${c.id === N.currentChoice() ? "หลัก" : "AI"}</span><div class="s">${esc(c.label)}<div class="small muted" data-st="${esc(c.id)}">${esc(modelTests[c.id] || "ยังไม่ได้ทดสอบ")}</div></div>`;
      const btns = document.createElement("div"); btns.className = "ai-btns";
      const mk = (text, key, cls) => { const b = document.createElement("button"); b.className = "btn small-btn" + (cls ? " " + cls : ""); b.type = "button"; b.textContent = text; b.dataset[key] = c.id; btns.appendChild(b); };
      mk("ทดสอบ", "test");
      mk("แก้ไข", "edit");
      if (c.id.startsWith("p:")) mk("ลบ", "del", "danger-btn");
      d.appendChild(btns); box.appendChild(d);
    }
  }
  // ---------- the AI editor: name, address, token, model (saved providers; built-in ones open their settings) ----------
  let aeId = null;
  function openAiEditor(id) {
    if (id && !id.startsWith("p:")) { // built-in: local / Claude / GitHub MD are set up in the main AI settings
      N.openSection("settings", "ai");
      const prov = id === "githubmd" ? "githubmd" : id === "openai" ? "openai" : id;
      if ($("sProvider") && [...$("sProvider").options].some(o => o.value === prov)) { $("sProvider").value = prov; N.showProviderBox(); }
      return;
    }
    const p = id ? N.profiles().find(x => "p:" + x.id === id) : null;
    aeId = p ? p.id : null;
    const pre = $("aePreset");
    if (pre && !pre.options.length) [...$("sOtherPreset").options].forEach(o => pre.append(new Option(o.textContent, o.value)));
    $("aeTitle").textContent = p ? `แก้ไข AI: ${p.name}` : "เพิ่ม AI";
    $("aeName").value = p ? p.name : ""; $("aeUrl").value = p ? p.url : ""; $("aeKey").value = p ? p.key || "" : ""; $("aeModel").value = p ? p.model || "" : "";
    if (pre) pre.value = p && [...pre.options].some(o => o.value === p.url) ? p.url : "";
    $("aeKey").type = "password"; $("aeShowKey").textContent = "แสดง";
    $("aeMain").checked = p ? N.currentChoice() === "p:" + p.id : false;
    $("aeDel").hidden = !p;
    $("aeStatus").textContent = "";
    $("aiEditCard").hidden = false;
    N.openSection("settings", "ailist");
    setTimeout(() => { $("aiEditCard").scrollIntoView({ block: "start" }); $("aeName").focus(); }, 50);
  }
  function closeAiEditor() { $("aiEditCard").hidden = true; aeId = null; }
  on("aiAdd", "click", () => openAiEditor(null));
  on("aePreset", "change", () => { const v = $("aePreset").value; if (v) { $("aeUrl").value = v; if (!$("aeName").value) $("aeName").value = $("aePreset").selectedOptions[0].textContent.replace(/\s*\(.*$/, ""); } });
  on("aeShowKey", "click", () => { const show = $("aeKey").type === "password"; $("aeKey").type = show ? "text" : "password"; $("aeShowKey").textContent = show ? "ซ่อน" : "แสดง"; });
  on("aeCancel", "click", closeAiEditor);
  on("aeSave", "click", () => {
    const url = $("aeUrl").value.trim().replace(/\/+$/, ""), key = $("aeKey").value.trim(), model = $("aeModel").value.trim();
    if (!/^https:\/\//.test(url)) { $("aeStatus").textContent = "ใส่ที่อยู่ API ที่ขึ้นต้นด้วย https:// (หรือเลือกจากรายการผู้ให้บริการ)"; return; }
    if (!model) { $("aeStatus").textContent = "ใส่ชื่อโมเดลด้วย เช่น gpt-4o-mini"; return; }
    let name = $("aeName").value.trim();
    if (!name) { try { name = new URL(url).host; } catch { name = "ผู้ให้บริการ"; } }
    const list = N.profiles(), item = { id: aeId || uid(), name, url, key, model };
    N.saveProfiles(aeId && list.some(p => p.id === aeId) ? list.map(p => p.id === aeId ? item : p) : [...list, item]);
    if ($("aeMain").checked) N.useChoice("p:" + item.id); else N.hydrate();
    closeAiEditor(); renderAiList(); renderTaskAi();
    $("sStatus").textContent = `บันทึก AI "${name}" แล้ว` + ($("aeMain").checked ? " และใช้เป็น AI หลัก" : "");
  });
  function deleteAi(id) {
    const p = N.profiles().find(x => "p:" + x.id === id); if (!p) return;
    if (!confirm(`ลบ AI "${p.name} · ${p.model}" ออกจากรายชื่อ?` + (N.currentChoice() === id ? "\nตัวนี้เป็น AI หลักอยู่ หลังลบแล้วให้เลือก AI หลักตัวใหม่" : ""))) return;
    N.saveProfiles(N.profiles().filter(x => x.id !== p.id));
    if (aeId === p.id) closeAiEditor();
    N.hydrate(); renderAiList(); renderTaskAi();
    $("sStatus").textContent = `ลบ ${p.name} แล้ว`;
  }
  on("aeDel", "click", () => { if (aeId) deleteAi("p:" + aeId); });
  const modelTests = lsGet("nassistant.modelTests", {});
  const testStarted = {};
  on("aiList", "click", e => {
    const ed = e.target.closest("button[data-edit]"); if (ed) { openAiEditor(ed.dataset.edit); return; }
    const dl = e.target.closest("button[data-del]"); if (dl) { deleteAi(dl.dataset.del); return; }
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
    const live = new Set(N.kbAll().map(c => c.text)); // an entry edited or deleted since the index was built is left out
    const [qv] = await embed([q]);
    return idx.items.filter(it => live.has(it.text)).map(it => ({ chunk: { title: it.title, text: it.text }, cover: cos(qv, fromB64(it.v)) }))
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
  /** Place name -> coordinates (Open-Meteo geocoding), remembered per place. Thai names are tried as given,
   *  then without "จังหวัด/อำเภอ" and with "จังหวัด" in front. */
  async function geo(place) {
    let cache = lsGet("nassistant.geo2", {});
    if (cache[place] && cache[place].lat != null) return cache[place];
    const tries = [place, place.replace(/^(?:จังหวัด|อำเภอ|เมือง)/, ""), "จังหวัด" + place].filter((x, i, a) => x && a.indexOf(x) === i);
    let g = null;
    for (const name of tries) {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=th&name=${encodeURIComponent(name)}`);
      const j = await r.json();
      g = j.results && j.results[0];
      if (g) break;
    }
    if (!g) throw new Error("ไม่พบสถานที่ชื่อ " + place);
    const out = { place, lat: g.latitude, lon: g.longitude, name: g.name };
    cache = lsGet("nassistant.geo2", {}); cache[place] = out;
    const keys = Object.keys(cache); if (keys.length > 40) delete cache[keys[0]];
    lsSet("nassistant.geo2", cache);
    return out;
  }
  /** Weather for a place, today (day 0) up to 6 days ahead, in a sentence to read out. */
  async function weatherText(place = String(S().weatherPlace || "").trim(), day = 0) {
    if (!place || S().offline) return "";
    day = Math.max(0, Math.min(6, +day || 0));
    try {
      const g = await geo(place);
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=7`);
      const j = await r.json();
      const d = j.daily || {}, cur = j.current || {};
      if (!d.weather_code || d.weather_code[day] == null) throw new Error("ไม่มีข้อมูลวันนั้น");
      const words = C.weatherWords(d.weather_code[day]);
      const rain = d.precipitation_probability_max ? d.precipitation_probability_max[day] : null;
      const now = day === 0 && cur.temperature_2m != null ? ` ตอนนี้ ${Math.round(cur.temperature_2m)} องศา` : "";
      return `อากาศที่${g.name}${C.dayLabel(day)}${words}${now} ต่ำสุด ${Math.round(d.temperature_2m_min[day])} สูงสุด ${Math.round(d.temperature_2m_max[day])} องศา` + (rain != null ? ` โอกาสฝน ${rain} เปอร์เซ็นต์` : "");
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
    const tc = calTodayText(); if (tc) parts.push(tc);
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
      if (N.repliesMuted()) N.setRepliesMuted(false); // no screen while driving: answers must be spoken
      if (!N.liveOn()) $("liveSwitch").click();
    }
    lsSet("nassistant.drive", enable);
  }
  on("driveBtn", "click", () => setDrive(true));
  // Refresh button (top bar): restarts the app's screen, Live and reading aloud when something misbehaves.
  // Nothing is deleted: to-dos, notes, settings, the conversation and the knowledge base are kept on the phone and
  // load again. Only a form being typed and not saved yet is lost, so the question says so.
  on("refreshBtn", "click", () => {
    if (!confirm("เริ่มระบบแอปใหม่?\nLive และเสียงอ่านจะหยุด แล้วแอปจะเปิดใหม่\nข้อมูลทั้งหมด (งาน บันทึก การตั้งค่า ประวัติสนทนา คลังความรู้) ยังอยู่ครบ ไม่ถูกลบ\nเฉพาะช่องที่กำลังพิมพ์และยังไม่ได้กดบันทึกจะหายไป")) return;
    try { localStorage.setItem("nassistant.restartedAt", String(Date.now())); } catch {}
    if (A && A.restartApp) A.restartApp(); else location.reload();
  });
  try {
    const at = +localStorage.getItem("nassistant.restartedAt") || 0;
    if (at && Date.now() - at < 60000) { localStorage.removeItem("nassistant.restartedAt"); setTimeout(() => { if (N.addConvo) N.addConvo("note", "เริ่มระบบแอปใหม่แล้ว ข้อมูลอยู่ครบ"); }, 500); }
  } catch {}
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
    if (A.liveSetEndWord) A.liveSetEndWord(s.endWord == null ? "ทราบแล้วเปลี่ยน" : s.endWord);
    if (A.liveSetOffline) A.liveSetOffline(!!s.offline || !!s.offlineSpeech);
    if (A.liveSetVoice) A.liveSetVoice(s.voiceName || "");
    if (btConnected && s.btAuto) useBtMic("ตั้งไว้ล่วงหน้า");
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
  // The headset button does what Settings says, chosen in advance: Live on/off, mute on/off, or nothing.
  handlers.headset = () => {
    const act = S().headsetBtn || "live";
    if (act === "none") return;
    if (act === "mute") { N.setRepliesMuted(!N.repliesMuted()); return; }
    N.showTab("live"); $("liveSwitch").click();
  };
  // A headset connected or disconnected: apply the settings chosen in advance.
  let btConnected = false;
  function useBtMic(reason) {
    if (!A || !A.setBluetoothMic) return;
    const r = A.setBluetoothMic(true);
    $("btStatus").textContent = r === "on" ? `ใช้ไมค์และลำโพงของหูฟัง Bluetooth แล้ว (${reason})` : r === "no_headset" ? "ต่อหูฟังแล้ว แต่ยังใช้ไมค์ของหูฟังไม่ได้ ลองกดปุ่มด้านบน" : "เปลี่ยนเป็นไมค์หูฟังไม่สำเร็จ: " + r;
    $("btMicBtn").setAttribute("aria-pressed", String(r === "on"));
    $("btMicBtn").textContent = `ไมค์หูฟัง Bluetooth: ${r === "on" ? "เปิด" : "ปิด"}`;
  }
  handlers.audioDevice = d => {
    if (!d) return;
    const s = S();
    if (d.bt) btConnected = !!d.added;
    $("headsetNow").textContent = d.added ? `ต่อ${d.bt ? "หูฟัง Bluetooth" : "หูฟังแบบสาย"}อยู่` : "ไม่ได้ต่อหูฟัง";
    if (d.added && d.bt && s.btAuto) setTimeout(() => useBtMic("ตั้งไว้ล่วงหน้า"), 1500); // the call profile comes up a moment later
    if (d.added && s.headsetLive && !N.liveOn()) { N.showTab("live"); N.setLiveMode("ai"); $("liveSwitch").click(); }
  };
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
    { t: "เคยใช้แอปนี้มาก่อนไหม", d: "ถ้าเพิ่งติดตั้งแอปใหม่ ข้อมูลเดิมยังอยู่ในโทรศัพท์ ที่ไฟล์ \"ข้อมูล N-assistant.json\" ในโฟลเดอร์ Documents › N-assistant (หรือไฟล์ JSON ที่ส่งออกไว้) กดปุ่มด้านล่างแล้วเลือกไฟล์นั้น ถ้ามีหลายไฟล์ เช่น \"ข้อมูล N-assistant (1).json\" ให้เลือกไฟล์ที่วันที่ใหม่ที่สุด ถ้าไม่เคยใช้ กด \"ข้ามขั้นนี้\"", b: "เลือกไฟล์ข้อมูลเดิม", pick: true },
    { t: "การแจ้งเตือน", d: "ใช้สำหรับนาฬิกาปลุก การเตือนความจำ และบอกเมื่อ AI ตอบเสร็จตอนที่ไม่ได้เปิดแอป", b: "อนุญาตการแจ้งเตือน", perm: "notifications" },
    { t: "ไมโครโฟน", d: "ใช้ตอนเปิด Live หรือคำปลุกเท่านั้น เสียงถูกแปลงเป็นข้อความด้วยระบบของเครื่อง แอปไม่บันทึกเสียงเก็บไว้", b: "อนุญาตไมโครโฟน", perm: "mic" },
    { t: "เลือก AI", d: "บอทตอบเรื่องง่ายได้ทันทีโดยไม่ต้องใช้ AI เรื่องที่ต้องคิดจะส่งให้ AI ที่เลือก: AI ในเครื่อง (Ollama ใน Termux ฟรี), Claude หรือผู้ให้บริการอื่น ตั้งได้ภายหลังในตั้งค่า", b: "ไปตั้งค่า AI", go: "settings" },
    { t: "พร้อมแล้ว", d: "แตะปุ่ม LIVE แล้วพูดได้เลย เช่น \"เตือนกินยาสองทุ่ม\" \"เพิ่มงานซื้อนม\" หรือ \"วันนี้มีอะไรบ้าง\"", b: "เริ่มใช้งาน" },
  ];
  let onboardIdx = 0, onboardWaiting = null;
  function onboardStep(i) {
    onboardIdx = i;
    if (i >= STEPS.length) { endOnboard(); return; }
    if (STEPS[i].pick && Object.keys(N.docs()).length) { onboardStep(i + 1); return; } // the data is already here
    const s = STEPS[i];
    $("obStep").textContent = `ขั้นที่ ${i + 1} จาก ${STEPS.length}`;
    $("obTitle").textContent = s.t; $("obText").textContent = s.d; $("obGo").textContent = s.b;
    $("obGo").focus();
  }
  function endOnboard() { $("onboard").hidden = true; try { localStorage.setItem("nassistant.onboarded", "1"); } catch {} }
  on("obGo", "click", () => {
    const s = STEPS[onboardIdx];
    if (s.pick) { $("importFile").click(); return; } // the system file picker; the result comes back through hooks.imported
    if (s.perm && A) { onboardWaiting = s.perm; if (s.perm === "mic") A.askMic(); else A.askNotifications(); return; }
    if (s.go) { endOnboard(); N.openSection("settings", "ai"); setTimeout(() => $("sProvider").scrollIntoView({ block: "center" }), 100); return; }
    onboardStep(onboardIdx + 1);
  });
  N.hooks.imported.push(msg => {
    if ($("onboard").hidden || !STEPS[onboardIdx].pick) return;
    if (!/^นำเข้าแล้ว/.test(msg)) { $("obText").textContent = msg + " ลองเลือกไฟล์อีกครั้ง หรือกด \"ข้ามขั้นนี้\""; return; }
    onboardStep(onboardIdx + 1);
    $("obText").textContent = msg + " · " + STEPS[onboardIdx].d;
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
      weatherPlace: (val("sWeatherPlace") || "").trim(), morningRead: chk("sMorningRead"), morningCal: chk("sMorningCal"), livePtt: chk("sLivePtt"), endWord: (val("sEndWord") || "").trim(),
      quietMs: +val("sQuiet") || 2000, marginDb: +val("sMargin") || 4,
      botRate: +val("sBotRate") || 0, botPitch: +val("sBotPitch") || 1, aiRate: +val("sAiRate") || 0, aiPitch: +val("sAiPitch") || 1,
      btAuto: chk("sBtAuto"), headsetBtn: val("sHeadsetBtn") || "live", headsetLive: chk("sHeadsetLive"),
      voiceName: val("sVoice") || "", embedModel: (val("sEmbedModel") || "").trim(), sttProfile: val("sSttProfile") || "", sttModel: (val("sSttModel") || "whisper-1").trim(),
    };
  });
  const setV = (id, v) => { const el = $(id); if (el && document.activeElement !== el) { if (el.tagName === "SELECT" && v !== "" && ![...el.options].some(o => o.value === String(v))) el.append(new Option(String(v), String(v))); el.value = v ?? ""; } };
  const setC = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
  hooks.hydrate.push(s => {
    renderTaskAi(); renderAiList(); renderSttProfiles();
    setC("sStream", s.stream !== false); setV("sMemDays", String(s.memDays || 0)); setC("sOffline", s.offline); setC("sOfflineSpeech", s.offlineSpeech);
    setV("sWeatherPlace", s.weatherPlace || ""); setC("sMorningRead", s.morningRead); setC("sMorningCal", s.morningCal !== false); setC("sLivePtt", s.livePtt !== false); setV("sEndWord", s.endWord == null ? "ทราบแล้วเปลี่ยน" : s.endWord);
    setV("sQuiet", String(s.quietMs || 2000)); setV("sMargin", String(s.marginDb || 4));
    setV("sBotRate", String(s.botRate || 0)); setV("sBotPitch", String(s.botPitch || 1)); setV("sAiRate", String(s.aiRate || 0)); setV("sAiPitch", String(s.aiPitch || 1));
    setC("sBtAuto", s.btAuto); setV("sHeadsetBtn", s.headsetBtn || "live"); setC("sHeadsetLive", s.headsetLive);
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

  // =====================================================================================
  // Translation mode (Live): listens in one language, shows (and says) it in another, using the chosen AI.
  // With replies muted the microphone never closes, so a speaker can go on without pauses.
  // =====================================================================================
  const LANGS = [["en-US", "อังกฤษ", "English"], ["th-TH", "ไทย", "Thai"], ["zh-CN", "จีน", "Chinese (Simplified)"], ["ja-JP", "ญี่ปุ่น", "Japanese"],
    ["ko-KR", "เกาหลี", "Korean"], ["vi-VN", "เวียดนาม", "Vietnamese"], ["lo-LA", "ลาว", "Lao"], ["my-MM", "พม่า", "Burmese"], ["km-KH", "เขมร", "Khmer"],
    ["ms-MY", "มาเลย์", "Malay"], ["id-ID", "อินโดนีเซีย", "Indonesian"], ["fr-FR", "ฝรั่งเศส", "French"], ["de-DE", "เยอรมัน", "German"],
    ["es-ES", "สเปน", "Spanish"], ["ru-RU", "รัสเซีย", "Russian"], ["hi-IN", "ฮินดี", "Hindi"]];
  const lang = code => LANGS.find(l => l[0] === code) || LANGS[0];
  const trPrefs = () => ({ from: "en-US", to: "th-TH", ...lsGet("nassistant.tr", {}) });
  function fillLangs() {
    const p = trPrefs();
    for (const [id, v] of [["trFrom", p.from], ["trTo", p.to]]) {
      const sel = $(id); if (!sel) continue;
      if (!sel.options.length) LANGS.forEach(l => sel.append(new Option(l[1], l[0])));
      sel.value = v;
    }
  }
  function applyLangs() {
    if (!A || !A.liveSetLanguages) return;
    const p = trPrefs();
    if (N.liveMode() === "translate") A.liveSetLanguages(p.from, p.to.startsWith("th") ? "" : p.to);
    else A.liveSetLanguages("th-TH", "");
  }
  hooks.liveMode = m => {
    if ($("trBar")) $("trBar").hidden = m !== "translate";
    fillLangs(); applyLangs();
  };
  const saveTr = () => { lsSet("nassistant.tr", { from: $("trFrom").value, to: $("trTo").value }); applyLangs(); };
  on("trFrom", "change", saveTr);
  on("trTo", "change", saveTr);
  on("trSwap", "click", () => { const f = $("trFrom").value; $("trFrom").value = $("trTo").value; $("trTo").value = f; saveTr(); });
  const trJobs = {}; // job id -> { from, to }
  hooks.translate = text => {
    const p = trPrefs(), from = lang(p.from), to = lang(p.to);
    const prompt = `Translate the following ${from[2]} speech into ${to[2]}. It comes from speech recognition, so fix obvious recognition mistakes. ` +
      `Reply with the ${to[2]} translation only: no explanation, no notes, no quotes.\n\n${text}`;
    let job;
    try { job = N.buildJob("translate", "tr:" + uid(), prompt, { effort: "low", userText: text }); }
    catch (e) { N.liveReply("แปลไม่ได้: " + e.message, "note"); return; }
    trJobs[job.id] = { from: from[1], to: to[1], at: Date.now() };
    if (A && A.liveSay) A.liveSay(""); // listen to the next sentence while this one is translated
    N.startJob(job);
  };
  hooks.result.translate = res => {
    const j = trJobs[res.id]; delete trJobs[res.id];
    if (!res.ok) { N.liveReply("แปลไม่สำเร็จ: " + (res.error || ""), "note"); return; }
    const out = N.cleanText(res.text).replace(/^["“]|["”]$/g, "");
    N.liveReply(out || "(ไม่มีคำแปล)", "app", { src: j ? `แปล ${j.from} → ${j.to}` : "แปล", ...(res.sec != null ? { sec: res.sec, ai: res.ai } : {}) });
  };

  // =====================================================================================
  // Pictures: describe a photo or read the text in it, with an AI that can see images
  // (Claude, OpenAI-style providers, or an Ollama vision model such as qwen2.5vl / gemma3 / llava)
  // =====================================================================================
  let imgData = null; // { b64, w, h }
  /** A photo made small enough to send (long side up to 1600 px, JPEG), as base64 without the data: prefix. */
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement("canvas"); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve({ b64: c.toDataURL("image/jpeg", 0.85).split(",")[1], w: c.width, h: c.height });
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error("เปิดรูปนี้ไม่ได้")); };
      im.src = url;
    });
  }
  const IMG_TASKS = {
    describe: "อธิบายภาพนี้เป็นภาษาไทยอย่างกระชับ: มีอะไรในภาพ อยู่ที่ไหน กำลังเกิดอะไรขึ้น ถ้ามีข้อความสำคัญในภาพให้บอกด้วย",
    ocr: "อ่านข้อความทั้งหมดในภาพนี้ แล้วพิมพ์ออกมาตามต้นฉบับทุกตัวอักษร เรียงตามลำดับที่อ่าน รักษาการขึ้นบรรทัดใหม่ ไม่ต้องแปล ไม่ต้องอธิบาย ถ้าไม่มีข้อความให้ตอบว่า ไม่พบข้อความในภาพ",
  };
  const imgJobs = {}; // job id -> { live }
  function askImage(question, live) {
    if (!imgData) throw new Error("ยังไม่มีรูป ถ่ายหรือเลือกรูปก่อน");
    const choice = ($("imgAi") && $("imgAi").value) || "";
    const job = N.buildJob("image", "img:" + uid(), question, { effort: "low", choice });
    const m = job.body && job.body.messages && job.body.messages[0];
    if (job.format === "claude") m.content = [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: imgData.b64 } }, { type: "text", text: m.content }];
    else if (job.format === "openai") m.content = [{ type: "text", text: m.content }, { type: "image_url", image_url: { url: "data:image/jpeg;base64," + imgData.b64 } }];
    else if (job.format === "ollama") m.images = [imgData.b64];
    else throw new Error("AI ช่องทางไฟล์ MD บน GitHub ส่งรูปไม่ได้ เลือก AI ตัวอื่น");
    imgJobs[job.id] = { live: !!live, q: question };
    N.startJob(job);
    if (N.setLight) N.setLight("ai-think"); // the light says the AI (not the bot) is looking at the picture
    return job;
  }
  hooks.result.image = res => {
    const j = imgJobs[res.id] || {}; delete imgJobs[res.id];
    const text = res.ok ? N.cleanText(res.text) : "";
    const err = res.ok ? "" : (res.error || "วิเคราะห์ไม่สำเร็จ") + " (ต้องใช้ AI ที่อ่านภาพได้ เช่น Claude, GPT-4o หรือ Ollama รุ่น qwen2.5vl / gemma3 / llava)";
    lsSet("nassistant.imgLast", { text, err, at: Date.now(), sec: res.sec, ai: res.ai });
    showImgResult();
    if (N.setLight) N.setLight(res.ok ? "ai-answer" : null, 3000);
    if (!j.live) return;
    N.liveReply(text || err, res.ok ? "app" : "note", res.ok ? { src: "จากภาพ", ...(res.sec != null ? { sec: res.sec, ai: res.ai } : {}) } : undefined);
    // Live speaks only while it is on. When it is off the answer is read aloud once by the read-aloud voice.
    if (res.ok && text && !N.liveOn() && !N.repliesMuted() && N.readAloudText) N.readAloudText(text);
  };
  function showImgResult() {
    const r = lsGet("nassistant.imgLast", null); if (!r || !$("imgOut")) return;
    $("imgBtn").disabled = false;
    $("imgStatus").textContent = r.err ? r.err : `เสร็จแล้ว${r.sec != null ? ` ใช้ ${r.sec} วินาที` : ""}${r.ai ? ` (${r.ai})` : ""}`;
    $("imgOut").hidden = !r.text; $("imgOut").value = r.text || "";
    $("imgActions").hidden = !r.text;
  }
  function renderImgAi() {
    const sel = $("imgAi"); if (!sel) return;
    const keep = sel.value; sel.innerHTML = "";
    sel.append(new Option("ใช้ AI หลัก", ""));
    N.aiChoices().filter(c => c.id !== "githubmd").forEach(c => sel.append(new Option(c.label, c.id)));
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : "";
  }
  async function takeImage(file) {
    if (!file) return;
    $("imgStatus").textContent = "กำลังเตรียมรูป…";
    try {
      imgData = await shrinkImage(file);
      $("imgPreview").src = "data:image/jpeg;base64," + imgData.b64; $("imgPreview").hidden = false;
      $("imgStatus").textContent = `ได้รูปแล้ว (${imgData.w}×${imgData.h}) เลือกสิ่งที่ต้องการแล้วกด "วิเคราะห์ภาพ"`;
    } catch (e) { $("imgStatus").textContent = e.message; }
  }
  on("imgCam", "change", e => { takeImage(e.target.files[0]); e.target.value = ""; });
  on("imgPick", "change", e => { takeImage(e.target.files[0]); e.target.value = ""; });
  on("imgTask", "change", () => { $("imgQField").hidden = $("imgTask").value !== "ask"; });
  on("imgBtn", "click", () => {
    const task = $("imgTask").value;
    const q = task === "ask" ? $("imgQ").value.trim() : IMG_TASKS[task];
    if (!q) { $("imgStatus").textContent = "พิมพ์คำถามเกี่ยวกับภาพก่อน"; return; }
    try { askImage(q, false); $("imgBtn").disabled = true; $("imgStatus").textContent = "ส่งรูปให้ AI แล้ว กำลังรอคำตอบ…"; $("imgOut").hidden = true; $("imgActions").hidden = true; }
    catch (e) { $("imgStatus").textContent = e.message; }
  });
  on("imgToKb", "click", () => {
    const t = $("imgOut").value.trim(); if (!t) return;
    const f = N.addKbFile("จากภาพ " + new Date().toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), t, "typed");
    $("imgStatus").textContent = f ? `เก็บลงคลังความรู้แล้ว (${f.title})` : "เก็บไม่สำเร็จ";
  });
  on("imgCopy", "click", async () => { try { await navigator.clipboard.writeText($("imgOut").value); $("imgStatus").textContent = "คัดลอกแล้ว"; } catch { $("imgOut").select(); document.execCommand("copy"); $("imgStatus").textContent = "คัดลอกแล้ว"; } });
  on("imgToRead", "click", () => { $("readText").value = $("imgOut").value; N.showTab("live"); $("imgStatus").textContent = "ส่งไปกล่องอ่านในหน้า Live แล้ว"; });
  // Live: the camera button takes a photo and the AI describes it (the next question can be about it too)
  // Opening the camera app puts this app in the background, which turns Live off (the microphone is never left open
  // behind another app). If Live was on, it is turned on again when the person comes back, so the answer is spoken.
  let camLiveWasOn = false;
  on("liveCam", "click", () => { camLiveWasOn = N.liveOn(); });
  // The "Live is off" news from the phone can come a moment after the page is back, so wait before checking.
  const camBack = () => { if (!camLiveWasOn) return; camLiveWasOn = false; setTimeout(() => { if (!N.liveOn() && N.liveResume) N.liveResume(); }, 800); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) camBack(); });
  on("liveCam", "change", async e => {
    camBack();
    const file = e.target.files[0]; e.target.value = ""; if (!file) return;
    try {
      imgData = await shrinkImage(file);
      N.addConvo("me", "📷 (ส่งภาพ) " + (IMG_TASKS.describe.slice(0, 18) + "…"));
      askImage(IMG_TASKS.describe, true);
      N.liveReply("ได้รูปแล้ว กำลังดูภาพให้นะครับ", "bot");
    } catch (err) { N.liveReply("ส่งภาพไม่ได้: " + err.message, "note"); }
  });
  hooks.hydrate.push(() => { renderImgAi(); showImgResult(); });

  // =====================================================================================
  // Long pages as a menu: only the section names are listed; a tap opens one section (Back returns to the list)
  // =====================================================================================
  const SECTIONS = {
    settings: { name: "ตั้งค่า", list: [
      { key: "alarm", icon: "⏰", title: "นาฬิกาปลุก", heads: ["นาฬิกาปลุก"] },
      { key: "me", icon: "👤", title: "ข้อมูลส่วนตัว", heads: ["ข้อมูลส่วนตัว"] },
      { key: "voice", icon: "🎧", title: "คำปลุก เสียงพูด และหูฟัง", heads: ["คำปลุกและเสียงพูด"] },
      { key: "ailist", icon: "🤖", title: "รายชื่อ AI (เพิ่ม ลบ แก้ไข ทดสอบ)", heads: ["AI ทั้งหมด"], ids: ["aiEditCard"] },
      { key: "ai", icon: "🔌", title: "AI หลักและการเชื่อมต่อ", heads: ["ผู้ช่วย AI", "ทดสอบให้ AI ตอบจริง"] },
      { key: "aimore", icon: "🧩", title: "AI สำรอง บุคลิก และ AI แยกตามงาน", heads: ["AI สำรองและบุคลิก", "AI แยกตามงาน"] },
      { key: "ollama", icon: "📦", title: "จัดการโมเดล Ollama", heads: ["จัดการโมเดล Ollama"] },
      { key: "web", icon: "🌐", title: "แหล่งข้อมูลจากเว็บ", heads: ["แหล่งข้อมูลจากเว็บ"] },
      { key: "look", icon: "🎨", title: "หน้าตาแอปและหน้าแรก", heads: ["หน้าตาแอป"] },
      { key: "morning", icon: "☀️", title: "สรุปตอนเช้าและสภาพอากาศ", heads: ["สรุปตอนเช้า"] },
      { key: "privacy", icon: "🔒", title: "ความเป็นส่วนตัวและข้อมูล", heads: ["ความเป็นส่วนตัวและข้อมูล"] },
      { key: "version", icon: "⬆️", title: "เวอร์ชันและอัปเดต", heads: ["เวอร์ชันแอป", "ย้อนกลับไปเวอร์ชันเก่า"] },
      { key: "features", icon: "🔢", title: "รายการฟีเจอร์ทั้งหมด (เลขฟีเจอร์)", ids: ["featCard"] },
    ] },
    kb: { name: "คลังความรู้", list: [
      { key: "add", icon: "➕", title: "เพิ่มความรู้ (นำเข้าไฟล์ / พิมพ์เอง)", heads: ["คลังความรู้"] },
      { key: "manage", icon: "🗂️", title: "จัดการความรู้ (ดู แก้ไข ลบ)", heads: ["เรื่องในคลัง"] },
      { key: "search", icon: "🔎", title: "ค้นในคลัง", ids: ["kbQuery"], heads: ["ค้นหาตามความหมาย"] },
      { key: "image", icon: "🖼️", title: "วิเคราะห์ภาพ / อ่านข้อความจากภาพ", ids: ["imgCard"] },
      { key: "stt", icon: "🎙️", title: "ถอดเสียงจากไฟล์", heads: ["ถอดเสียงจากไฟล์"] },
      { key: "memory", icon: "🧠", title: "คำตอบที่จำไว้", heads: ["คำตอบที่จำไว้"] },
      { key: "faq", icon: "📘", title: "ความรู้พื้นฐานในแอป", heads: ["ความรู้พื้นฐานในแอป"] },
    ] },
  };
  const secState = {}; // panel -> open key or null
  const headOf = card => { const h = card.querySelector("h2,h3"); return h ? h.textContent.trim() : ""; };
  function buildSections(panel) {
    const cfg = SECTIONS[panel], el = $("p-" + panel); if (!cfg || !el) return;
    const cards = [...el.children].filter(c => c.classList.contains("card"));
    const other = { key: "other", icon: "•", title: "อื่นๆ", heads: [] };
    for (const c of cards) {
      const h = headOf(c);
      const sec = cfg.list.find(s => (s.ids || []).some(id => c.id === id || c.querySelector("#" + id)) || (s.heads || []).some(x => h.startsWith(x))) || other;
      c.dataset.sec = sec.key;
      if (sec === other && !cfg.list.includes(other)) cfg.list.push(other);
    }
    const menu = document.createElement("div"); menu.className = "card sec-menu"; menu.id = panel + "Menu";
    menu.innerHTML = `<h2>${esc(cfg.name)}</h2>` + cfg.list.map(s => `<button type="button" class="sec-item" data-sec-open="${s.key}"><span class="sec-ic" aria-hidden="true">${s.icon}</span><span class="sec-t">${esc(s.title)}</span><span class="sec-go" aria-hidden="true">›</span></button>`).join("");
    const back = document.createElement("div"); back.className = "sec-head"; back.id = panel + "SecHead";
    back.innerHTML = `<button type="button" class="btn sec-back">‹ ${esc(cfg.name)}</button><b class="sec-title"></b>`;
    el.prepend(back); el.prepend(menu);
    menu.addEventListener("click", e => { const b = e.target.closest("[data-sec-open]"); if (b) openSection(panel, b.dataset.secOpen); });
    back.querySelector(".sec-back").addEventListener("click", () => openSection(panel, null));
    if (panel === "settings") { // the save button and its status stay at the bottom of every section
      const bar = $("sSaveBtn").parentElement; bar.classList.add("save-bar"); bar.appendChild($("sStatus"));
      el.appendChild(bar);
    }
    // Coming back to the page (menu, gear button, voice command) starts at the list again.
    new MutationObserver(() => { if (!el.hidden && !secKeep) openSection(panel, null, true); secKeep = false; }).observe(el, { attributes: true, attributeFilter: ["hidden"] });
    openSection(panel, null, true);
  }
  let secKeep = false;
  function openSection(panel, key, quiet) {
    const cfg = SECTIONS[panel], el = $("p-" + panel); if (!cfg || !el) return;
    if (el.hidden) { secKeep = true; N.showTab(panel); }
    secState[panel] = key || null;
    el.classList.toggle("sec-open", !!key);
    const s = cfg.list.find(x => x.key === key);
    $(panel + "SecHead").querySelector(".sec-title").textContent = s ? s.title : "";
    for (const c of el.querySelectorAll(":scope > .card[data-sec]")) c.classList.toggle("sec-off", c.dataset.sec !== key);
    if (!quiet) window.scrollTo(0, 0);
  }
  N.openSection = openSection;
  hooks.kbOpen = () => { if (secState.kb !== "add") openSection("kb", "add"); };
  const prevBack = window.__back;
  window.__back = () => { // Android Back: close the open section first
    for (const p of Object.keys(SECTIONS)) if (secState[p] && !$("p-" + p).hidden) { openSection(p, null); return true; }
    return prevBack ? prevBack() : false;
  };

  buildSections("settings"); buildSections("kb");

  // =====================================================================================
  // Calendar: month grid with วันพระ, Thai holidays and the user's own days (works offline, see cal.js)
  // =====================================================================================
  const K = window.NCal;
  const MINE_KEY = "nassistant.calMine";
  const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  const TH_MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const WD = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
  const WD_FULL = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];
  const mine = () => lsGet(MINE_KEY, []);
  const dateOfNum = n => new Date(n * dayMs);
  // The user's days in Gregorian year g (yearly ones repeat every year).
  const mineFor = g => mine().map(m => ({ date: m.yearly ? g + m.date.slice(4) : m.date, name: m.name, holiday: !!m.holiday, mine: true, id: m.id }));
  const dayInfo = n => K.info(n, mineFor(dateOfNum(n).getUTCFullYear()));
  const todayNum = () => K.fromDate(new Date());
  const thDay = n => { const d = dateOfNum(n); return `วัน${WD_FULL[d.getUTCDay()]}ที่ ${d.getUTCDate()} ${TH_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear() + 543}`; };
  const shortDay = n => { const d = dateOfNum(n); return `${d.getUTCDate()} ${TH_MON[d.getUTCMonth()]}`; };
  const inDays = k => k === 0 ? "วันนี้" : k === 1 ? "พรุ่งนี้" : k === 2 ? "มะรืนนี้" : `อีก ${k} วัน`;
  const offDay = n => { const w = K.weekday(n); return w === 0 || w === 6 || dayInfo(n).holiday; };
  function findDay(from, test, max = 400) { for (let n = from; n < from + max; n++) if (test(dayInfo(n), n)) return n; return null; }
  /** Days off in a row around day n (weekends and holidays): [first, last]. */
  function offStreak(n) { let a = n, b = n; while (offDay(a - 1)) a--; while (offDay(b + 1)) b++; return [a, b]; }
  const holNames = i => i.days.filter(x => x.holiday).map(x => x.name);
  const allNames = i => i.days.map(x => x.name);
  function nextHolidayText(from, max = 400) {
    const t = todayNum(), n = findDay(from, i => i.holiday, max); if (n == null) return "";
    const [a, b] = offStreak(n), long = b - a + 1 >= 3 ? ` หยุดยาว ${b - a + 1} วัน ตั้งแต่ ${shortDay(a)} ถึง ${shortDay(b)}` : "";
    return `วันหยุดถัดไปคือ ${holNames(dayInfo(n)).join(" และ ")} ${thDay(n)} ${inDays(n - t)}${long}`;
  }
  function nextHolyText(from) {
    const t = todayNum(), n = findDay(from, i => i.holy); if (n == null) return "";
    return `วันพระถัดไป ${thDay(n)} ${inDays(n - t)} ตรงกับ${dayInfo(n).lunar}`;
  }
  /** The spoken answer to a calendar question (cmds.js calendar()). */
  function calAnswer(r) {
    if (!K) return "ปฏิทินยังไม่พร้อมครับ";
    const t = todayNum(), n = t + (r.day || 0), i = dayInfo(n), lbl = inDays(r.day || 0);
    if (r.ask === "lunar") return `${lbl}${thDay(n)} ตรงกับ${i.lunar || "วันที่อยู่นอกช่วงปฏิทินจันทรคติ"}${i.holy ? " เป็นวันพระ" : ""}`;
    if (r.ask === "isHoly") return i.holy ? `ใช่ครับ ${lbl}เป็นวันพระ ตรงกับ${i.lunar}` : `${lbl}ไม่ใช่วันพระครับ ${nextHolyText(n + 1)}`;
    if (r.ask === "isHoliday") {
      const h = holNames(i);
      if (h.length) return `ใช่ครับ ${lbl}เป็น${h.join(" และ ")}`;
      const w = K.weekday(n);
      return (w === 0 || w === 6 ? `${lbl}เป็นวัน${WD_FULL[w]} ไม่ใช่วันหยุดนักขัตฤกษ์ครับ ` : `${lbl}ไม่ใช่วันหยุดครับ `) + nextHolidayText(n + 1);
    }
    if (r.ask === "nextHoly") return i.holy && !r.day ? `วันนี้เป็นวันพระครับ ตรงกับ${i.lunar} ต่อไปคือ${nextHolyText(t + 1).replace(/^วันพระถัดไป/, "")}` : nextHolyText(t);
    if (r.ask === "nextHoliday") return (holNames(i).length ? `วันนี้เป็น${holNames(i).join(" และ ")} ` : "") + nextHolidayText(t + 1);
    if (r.ask === "monthHolidays") {
      const d = dateOfNum(t), y = d.getUTCFullYear(), m = r.next ? (d.getUTCMonth() + 1) % 12 : d.getUTCMonth(), yy = r.next && m === 0 ? y + 1 : y;
      if (r.year) {
        const list = K.daysOfYear(y).concat(mineFor(y)).filter(x => x.holiday && !x.sub);
        return `ปี ${y + 543} มีวันหยุด ${list.length} วัน ` + list.map(x => `${shortDay(K.parseKey(x.date))} ${x.name}`).join(" ต่อไป ");
      }
      const first = K.dayNum(yy, m + 1, 1), days = new Date(Date.UTC(yy, m + 1, 0)).getUTCDate(), hol = [], holy = [];
      for (let k = 0; k < days; k++) { const ii = dayInfo(first + k); if (ii.holiday) hol.push(`${k + 1} ${holNames(ii).join(" และ ")}`); if (ii.holy) holy.push(k + 1); }
      return `เดือน${TH_MONTHS[m]} ${hol.length ? `มีวันหยุด ${hol.length} วัน ${hol.join(" ต่อไป ")}` : "ไม่มีวันหยุดนักขัตฤกษ์"} วันพระ ${holy.length} วัน คือวันที่ ${holy.join(" ")}`;
    }
    if (r.ask === "when") {
      const pick = y => K.daysOfYear(y).concat(mineFor(y)).find(x => !x.sub && x.name.includes(r.name));
      const d = dateOfNum(t).getUTCFullYear(); let x = pick(d), past = false;
      if (x && K.parseKey(x.date) < t) { past = true; x = pick(d + 1); }
      if (!x) return `ไม่พบ${r.name}ในปฏิทินครับ`;
      const n2 = K.parseKey(x.date);
      return `${past ? `ปีนี้ผ่านไปแล้ว ครั้งถัดไปคือ` : ""}${x.name} ตรงกับ${thDay(n2)} ${inDays(n2 - t)}`;
    }
    return "";
  }
  /** วันพระ, holidays and the user's days for the morning summary. */
  function calTodayText() {
    if (!K || S().morningCal === false) return "";
    const t = todayNum(), i = dayInfo(t), parts = [];
    if (i.lunar) parts.push(`ตรงกับ${i.lunar}`);
    if (i.holy) parts.push("วันนี้เป็นวันพระ");
    if (i.days.length) parts.push(`วันนี้เป็น${allNames(i).join(" และ ")}`);
    const tm = dayInfo(t + 1);
    if (tm.holy) parts.push("พรุ่งนี้วันพระ");
    if (tm.days.length) parts.push(`พรุ่งนี้เป็น${allNames(tm).join(" และ ")}`);
    const nh = nextHolidayText(t + 2, 14); if (nh) parts.push(nh);
    return parts.join(" ");
  }

  // ---------- the calendar page ----------
  let calY, calM, calSel;
  const shortName = s => s.replace(/^วันหยุดชดเชย/, "ชดเชย").replace(/^วัน(?!พระ)/, "").replace(/เฉลิมพระชนมพรรษา.*/, "เฉลิมฯ").slice(0, 12);
  function renderCal() {
    if (!K || !$("calGrid")) return;
    const first = K.dayNum(calY, calM + 1, 1), startWd = K.weekday(first), days = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate(), t = todayNum();
    $("calTitle").textContent = `${TH_MONTHS[calM]} ${calY + 543}`;
    let h = WD.map((w, i) => `<div class="cal-wd${i === 0 ? " sun" : ""}">${w}</div>`).join("");
    for (let i = 0; i < 42; i++) {
      const n = first - startWd + i; if (i % 7 === 0 && n >= first + days) break;
      const inf = dayInfo(n), d = dateOfNum(n), tags = [];
      if (inf.holy) tags.push(`<span class="cal-holy">พระ</span>`);
      const named = inf.days.filter(x => !x.mine)[0]; if (named) tags.push(esc(shortName(named.name)));
      const my = inf.days.filter(x => x.mine); if (my.length) tags.push(`<span class="cal-mine">● ${esc(my[0].name.slice(0, 8))}</span>`);
      const cls = ["cal-c", d.getUTCMonth() !== calM ? "out" : "", d.getUTCDay() === 0 ? "sun" : "", inf.holiday ? "hol" : "", n === t ? "today" : "", n === calSel ? "sel" : ""].filter(Boolean).join(" ");
      const label = `${thDay(n)} ${inf.lunar}${inf.holy ? " วันพระ" : ""} ${allNames(inf).join(" ")}`;
      h += `<button type="button" class="${cls}" data-n="${n}" aria-label="${esc(label)}"><span class="cal-n">${d.getUTCDate()}</span><span class="cal-tags">${tags.join("<br>")}</span></button>`;
    }
    $("calGrid").innerHTML = h;
    renderCalDay(); renderCalMonth(); renderMine();
  }
  function renderCalDay() {
    const n = calSel, i = dayInfo(n);
    $("calDay").innerHTML = `<b>${esc(thDay(n))}</b><div class="small">${esc(i.lunar)}${i.holy ? ` · <b class="cal-holy">วันพระ</b>` : ""}</div>`
      + (i.days.length ? `<ul class="small">${i.days.map(x => `<li>${esc(x.name)}${x.holiday ? ` <b style="color:#d33">(วันหยุด)</b>` : ""}${x.sub ? " <span class=\"muted\">(คาดการณ์)</span>" : ""}${x.mine ? ` <button type="button" class="link-btn" data-mdel="${esc(x.id)}">ลบ</button>` : ""}</li>`).join("")}</ul>` : "")
      + `<div class="row"><button type="button" class="btn" id="calAddHere">+ เพิ่มวันของฉันวันนี้</button></div>`;
  }
  function renderCalMonth() {
    const first = K.dayNum(calY, calM + 1, 1), days = new Date(Date.UTC(calY, calM + 1, 0)).getUTCDate(), rows = [];
    for (let k = 0; k < days; k++) {
      const n = first + k, i = dayInfo(n), names = allNames(i);
      if (!i.holy && !names.length) continue;
      const what = [i.holy ? `วันพระ (${i.lunar})` : "", ...i.days.map(x => x.name + (x.holiday ? " · หยุด" : ""))].filter(Boolean).join(", ");
      rows.push(`<li${i.holiday ? ' style="color:#d33"' : ""}><b>${esc(shortDay(n))}</b> ${esc(what)}</li>`);
    }
    $("calMonthHead").textContent = `วันสำคัญเดือน${TH_MONTHS[calM]} ${calY + 543}`;
    $("calMonthList").innerHTML = rows.join("") || `<li class="muted">ไม่มี</li>`;
  }
  function renderMine() {
    const list = mine().slice().sort((a, b) => a.date.localeCompare(b.date));
    $("calMineList").innerHTML = list.map(m => { const n = K.parseKey(m.date); return `<li><b>${esc(m.yearly ? shortDay(n) + " ทุกปี" : shortDay(n) + " " + (dateOfNum(n).getUTCFullYear() + 543))}</b> ${esc(m.name)}${m.holiday ? " · หยุด" : ""} <button type="button" class="link-btn" data-mdel="${esc(m.id)}">ลบ</button></li>`; }).join("") || `<li class="muted">ยังไม่มี</li>`;
  }
  function calGo(n) { const d = dateOfNum(n); calY = d.getUTCFullYear(); calM = d.getUTCMonth(); calSel = n; renderCal(); }
  function delMine(id) { lsSet(MINE_KEY, mine().filter(m => m.id !== id)); renderCal(); }
  if (K && $("calGrid")) {
    calGo(todayNum());
    on("calPrev", "click", () => { calM--; if (calM < 0) { calM = 11; calY--; } calSel = K.dayNum(calY, calM + 1, 1); renderCal(); });
    on("calNext", "click", () => { calM++; if (calM > 11) { calM = 0; calY++; } calSel = K.dayNum(calY, calM + 1, 1); renderCal(); });
    on("calToday", "click", () => calGo(todayNum()));
    on("calGrid", "click", e => { const b = e.target.closest("[data-n]"); if (!b) return; const n = +b.dataset.n; if (dateOfNum(n).getUTCMonth() !== calM) calGo(n); else { calSel = n; renderCal(); } });
    for (const id of ["calDay", "calMineList"]) on(id, "click", e => {
      const d = e.target.closest("[data-mdel]"); if (d) { delMine(d.dataset.mdel); return; }
      if (e.target.id === "calAddHere") { $("calMDate").value = K.keyOf(calSel); $("calMName").focus(); $("calMineCard").scrollIntoView({ block: "center" }); }
    });
    on("calMAdd", "click", () => {
      const date = $("calMDate").value, name = $("calMName").value.trim();
      if (!date || !name) { $("calMStatus").textContent = "ใส่วันที่และชื่อก่อนครับ"; return; }
      lsSet(MINE_KEY, mine().concat({ id: uid(), date, name, holiday: $("calMHoliday").checked, yearly: $("calMYearly").checked }));
      $("calMName").value = ""; $("calMStatus").textContent = `เพิ่ม "${name}" แล้ว`;
      calGo(K.parseKey(date));
    });
  }
  const prevTabShown = hooks.tabShown;
  hooks.tabShown = name => { if (prevTabShown) prevTabShown(name); if (name === "calendar" && K) calGo(calSel != null && dateOfNum(calSel).getUTCMonth() === calM ? calSel : todayNum()); };
  N.calAnswer = calAnswer; N.calTodayText = calTodayText;

  // =====================================================================================
  // Feature numbers: every feature has a fixed number (#N) shown on the page and in a list, so problems can be
  // reported as "feature #N". Numbers never change: new features are added at the end.
  // The test build also draws a red outline around what changed in the rounds the tester has not checked yet.
  // =====================================================================================
  const NEW_ROUNDS = [1, 2, 3, 4, 5, 6, 7, 8, 9]; // round 9 = a long answer in the LIVE button moves up with the voice; round 8 = words and light in the LIVE button, answer memory, photo answers spoken; round 7 = the GPS-Tracker features inside the Test app (its own GPS); round 6 = reading GPS-Tracker's plain files and the Test app getting its events; round 1 = the tester's 10 fixes (2026-12-07), round 2 = calendar, numbers, outline, round 3 = push-to-talk, search while busy, round 4 = data file kept on the phone, round 5 = web search and Wikipedia fixed
  const FEATURES = [
    { n: 1, name: "Live คุยด้วยเสียง", tab: "live", sel: "#liveSwitch", inside: true },
    { n: 2, name: "วิธีตอบ: บอท + AI / พูดซ้ำ", tab: "live", sel: "#modeAi" },
    { n: 3, name: "โหมดแปลภาษา", tab: "live", sel: "#modeTr", r: 1 },
    { n: 4, name: "เลือก AI ที่ใช้ตอบ", tab: "live", sel: "#p-live .ai-pick", inside: true },
    { n: 5, name: "ปุ่มปิดเสียงตอบ (ตอบเป็นข้อความ)", tab: "live", sel: "#muteBtn", r: 1 },
    { n: 6, name: "ถามจากภาพใน Live", tab: "live", sel: 'label[for="liveCam"]', r: 1 },
    { n: 7, name: "โหมดขับรถ", tab: "live", sel: "#driveBtn" },
    { n: 8, name: "อ่านข้อความออกเสียง / พิมพ์ถาม", tab: "live", sel: "#p-live .readcard" },
    { n: 9, name: "บันทึกการสนทนา", tab: "live", sel: "#convoCard" },
    { n: 10, name: "หน้าแรกเลื่อนแล้วหยุดพอดีทีละหน้าจอ", tab: "live", how: "เลื่อนหน้าแรกขึ้นลง", r: 1 },
    { n: 11, name: "ค้นเน็ตเมื่อมีคำว่า ค้นหา หรือ วิกิพีเดีย", tab: "live", how: 'พูดว่า "ค้นหาประวัติวัดอรุณ" หรือ "ค้นในวิกิพีเดียเรื่องกรุงเทพมหานคร"', r: 5 },
    { n: 12, name: "ถามสภาพอากาศ ทุกที่ ล่วงหน้า 6 วัน", tab: "live", how: 'พูดว่า "อากาศที่เชียงใหม่พรุ่งนี้เป็นยังไง"', r: 1 },
    { n: 13, name: "ถามวันพระ วันหยุด ข้างขึ้นข้างแรม", tab: "live", how: 'พูดว่า "วันพระถัดไปวันไหน" หรือ "วันหยุดถัดไป"', r: 2 },
    { n: 14, name: "คำสั่งเสียง งานค้าง ไดอารี่ สรุปสัปดาห์", tab: "live", how: 'พูดว่า "เพิ่มงานซื้อนม"' },
    { n: 15, name: "ปฏิทิน วันพระ วันหยุด", tab: "calendar", sel: "#calCard", r: 2 },
    { n: 16, name: "วันสำคัญของเดือน", tab: "calendar", sel: "#calMonthCard", r: 2 },
    { n: 17, name: "เพิ่มวันของฉัน (วันหยุดพิเศษ วันเกิด)", tab: "calendar", sel: "#calMineCard", r: 2 },
    { n: 18, name: "เพิ่มความรู้ (นำเข้าไฟล์ / พิมพ์เอง)", tab: "kb", sec: "add" },
    { n: 19, name: "จัดการความรู้ (ดู แก้ไข ลบ)", tab: "kb", sec: "manage", r: 1 },
    { n: 20, name: "ค้นในคลังตามความหมาย", tab: "kb", sec: "search" },
    { n: 21, name: "วิเคราะห์ภาพ / อ่านข้อความจากภาพ", tab: "kb", sec: "image", r: 1 },
    { n: 22, name: "ถอดเสียงจากไฟล์", tab: "kb", sec: "stt" },
    { n: 23, name: "คำตอบที่จำไว้", tab: "kb", sec: "memory" },
    { n: 24, name: "ความรู้พื้นฐานในแอป", tab: "kb", sec: "faq" },
    { n: 25, name: "Morning Beep แผนวันนี้", tab: "morning", sel: "#p-morning > .card:first-child" },
    { n: 26, name: "สรุปตอนเช้าอ่านออกเสียง (มีวันพระ วันหยุด)", tab: "morning", sel: "#p-morning .card:has(#morningReadBtn)", r: 2 },
    { n: 27, name: "ทบทวนตอนเย็น", tab: "evening", sel: "#p-evening .card:has(#eChecks)" },
    { n: 28, name: "บันทึกประจำวัน (ไดอารี่)", tab: "evening", sel: "#p-evening .card:has(#jText)" },
    { n: 29, name: "สรุปรายสัปดาห์จาก AI", tab: "evening", sel: "#p-evening .card:has(#weeklyBtn)" },
    { n: 30, name: "เตือนความจำ", tab: "remind", sel: "#p-remind .card:has(#rText)" },
    { n: 31, name: "รายการงาน", tab: "remind", sel: "#p-remind .card:has(#todoList)" },
    { n: 32, name: "เตือนตามสถานที่", tab: "remind", sel: "#p-remind .card:has(#prText)" },
    { n: 33, name: "ส่งออกข้อมูล", tab: "history", sel: "#p-history > .card:first-child" },
    { n: 34, name: "นาฬิกาปลุก", tab: "settings", sec: "alarm" },
    { n: 35, name: "ข้อมูลส่วนตัว", tab: "settings", sec: "me" },
    { n: 36, name: "คำปลุกและเสียงพูด", tab: "settings", sec: "voice" },
    { n: 37, name: "ตั้งค่าหูฟังล่วงหน้า", tab: "settings", sel: "#headsetBox", r: 1 },
    { n: 38, name: "รายชื่อ AI (เพิ่ม ลบ แก้ไข ทดสอบ)", tab: "settings", sec: "ailist", r: 1 },
    { n: 39, name: "AI หลักและการเชื่อมต่อ", tab: "settings", sec: "ai" },
    { n: 40, name: "AI สำรอง บุคลิก และ AI แยกตามงาน", tab: "settings", sec: "aimore" },
    { n: 41, name: "จัดการโมเดล Ollama", tab: "settings", sec: "ollama" },
    { n: 42, name: "แหล่งข้อมูลจากเว็บ", tab: "settings", sec: "web" },
    { n: 43, name: "หน้าตาแอปและหน้าแรก", tab: "settings", sec: "look" },
    { n: 44, name: "ตั้งค่าสรุปตอนเช้าและสภาพอากาศ", tab: "settings", sec: "morning", r: 2 },
    { n: 45, name: "ความเป็นส่วนตัวและข้อมูล", tab: "settings", sec: "privacy" },
    { n: 46, name: "เวอร์ชันและอัปเดต", tab: "settings", sec: "version" },
    { n: 47, name: "เมนูแยกหมวด (ตั้งค่า คลังความรู้)", tab: "settings", sel: "#settingsMenu", r: 1, noBox: true },
    { n: 48, name: "เลขฟีเจอร์และรายการฟีเจอร์ทั้งหมด", tab: "settings", sec: "features", r: 2 },
    { n: 49, name: "กรอบแดงรอบส่วนที่ปรับปรุงใหม่", tab: "settings", sel: "#featOutlineRow", r: 2 },
    { n: 50, name: "ปุ่ม Live แบบ PTT: แตะส่งคำพูดทันที กดค้างปิด Live", tab: "live", sel: "#liveSwitch", inside: true, r: 3 },
    { n: 51, name: "ตั้งค่าปุ่ม Live แบบ PTT", tab: "settings", sel: "#sLivePttRow", r: 3 },
    { n: 52, name: "ปุ่มรีเฟรช: เริ่มระบบแอปใหม่ ข้อมูลไม่หาย", tab: "live", sel: "#refreshBtn", inside: true, r: 3 },
    { n: 53, name: "คำบอกว่าพูดจบ \"ทราบแล้วเปลี่ยน\" ส่งคำพูดทันที", tab: "settings", sel: "#sEndWordRow", r: 3 },
    { n: 54, name: "นำข้อมูลเดิมกลับหลังติดตั้งแอปใหม่ (ไฟล์ข้อมูล N-assistant.json)", tab: "history", sel: "#importLabel", inside: true, r: 4,
      how: "ขั้นที่ 2 ตอนเปิดแอปครั้งแรก หรือ ประวัติ › นำเข้าไฟล์ JSON" },
    { n: 55, name: "ค้นวิกิพีเดียในหน้าแชท (พิมพ์ว่า ค้นหา…)", tab: "chat", how: 'ในหน้าแชท พิมพ์ "ค้นหาในวิกิพีเดียเรื่องดาวอังคาร"', r: 5 },
    { n: 56, name: "อ่านไฟล์ตำแหน่งและสถานที่จาก GPS-Tracker", tab: "remind", sel: "#trkPick", how: 'กด "อ่านไฟล์จาก GPS-Tracker" แล้วเลือกโฟลเดอร์ Documents/GPS-Track', r: 6 },
    { n: 57, name: "GPS ของแอปนี้: บันทึกเส้นทาง ตั้งชื่อสถานที่ เตือนตามสถานที่ Speed alert (เหมือน GPS-Tracker)", tab: "remind", sel: "#gpsCard", r: 7, testOnly: true },
    { n: 58, name: "ปุ่ม LIVE แสดงคำถามและคำตอบล่าสุด (สีแยกว่าใครพูด) และไฟบอก บอท/AI กำลังทำงาน", tab: "live", sel: "#statusLight", r: 8 },
    { n: 59, name: "ความจำถามซ้ำ: ถามเรื่องเดิมด้วยคำอื่น บอทตอบจากคำตอบเดิมทันที ไม่ต้องให้ AI คิด", tab: "kb", sec: "memory", r: 8 },
    { n: 60, name: "ถามจากภาพแล้วได้ยินคำตอบ (Live เปิดต่อหลังถ่ายภาพ)", tab: "live", sel: "label[for=liveCam]", r: 8 },
    { n: 61, name: "คำตอบยาวในปุ่ม LIVE เลื่อนขึ้นตามเสียงพูดจนจบ", tab: "live", sel: "#liveSub", r: 9 },
  ].filter(f => !f.testOnly || (() => { try { return !!(A && A.gpsState && JSON.parse(A.gpsState()).available); } catch { return false; } })()); // testOnly: the Test app's own GPS
  const FEAT_KEY = "nassistant.feat";
  const featPrefs = () => Object.assign({ num: true, outline: true }, lsGet(FEAT_KEY, {}));
  let appVersion = "เว็บ"; try { if (A && A.info) appVersion = JSON.parse(A.info()).version || ""; } catch {}
  const testBuild = !A || /-test$/.test(appVersion);
  const isNewF = f => testBuild && featPrefs().outline && NEW_ROUNDS.includes(f.r);
  const featTarget = f => f.sel ? document.querySelector(f.sel) : f.sec ? document.querySelector(`#p-${f.tab} > .card[data-sec="${f.sec}"]`) : null;
  const TAB_NAME = { live: "Live", calendar: "ปฏิทิน", kb: "คลังความรู้", morning: "เช้า", evening: "เย็น", remind: "เตือน", history: "ประวัติ", settings: "ตั้งค่า" };
  function featWhere(f) {
    if (f.how) return f.how;
    const card = featTarget(f) && featTarget(f).closest(".card[data-sec]");
    const sec = SECTIONS[f.tab] && SECTIONS[f.tab].list.find(s => s.key === (f.sec || (card && card.dataset.sec)));
    return TAB_NAME[f.tab] + (sec ? " › " + sec.title : "");
  }
  function badge(f, cls) { const b = document.createElement("span"); b.className = "fnum " + cls + (isNewF(f) ? " new" : ""); b.textContent = "#" + f.n; b.title = f.name; return b; }
  function markFeatures() {
    document.querySelectorAll(".fnum.own,.fnum.sec").forEach(x => x.remove());
    document.querySelectorAll(".is-new").forEach(x => x.classList.remove("is-new"));
    const p = featPrefs();
    for (const f of FEATURES) {
      const el = featTarget(f), nw = isNewF(f);
      if (el && p.num) {
        const h = /^H[23]$/.test(el.tagName) ? el : el.querySelector(":scope > h2, :scope > h3, :scope > .row > h2, :scope > .row > h3, :scope > div > h3");
        if (h) h.appendChild(badge(f, "own"));
        else if (/^(DIV|SECTION)$/.test(el.tagName)) el.prepend(badge(f, "own"));
        else if (f.inside || el.parentElement.classList.contains("seg")) el.appendChild(badge(f, "own")); // inside, so the Live screen keeps its height
        else el.insertAdjacentElement("afterend", badge(f, "own")); // buttons whose text changes: next to them
      }
      const card = el && el.closest(".card[data-sec]"), sec = f.sec || (card && card.dataset.sec);
      const item = sec ? document.querySelector(`#${f.tab}Menu [data-sec-open="${sec}"]`) : null;
      if (item && p.num) item.querySelector(".sec-t").appendChild(badge(f, "sec"));
      if (!nw) continue;
      if (el && !f.noBox) el.classList.add("is-new"); // a whole page menu is not boxed, only its number is red
      if (item) item.classList.add("is-new");
      const go = document.querySelector(`#menu [data-go="${f.tab}"]`); if (go) go.classList.add("is-new");
      if (f.tab === "settings" && $("settingsBtn")) $("settingsBtn").classList.add("is-new");
    }
    renderFeatList();
  }
  let featOnlyNew = false;
  function renderFeatList() {
    if (!$("featList")) return;
    const list = FEATURES.filter(f => !featOnlyNew || NEW_ROUNDS.includes(f.r));
    const nNew = FEATURES.filter(f => NEW_ROUNDS.includes(f.r)).length;
    $("featCount").textContent = `ทั้งหมด ${FEATURES.length} ฟีเจอร์ · ใหม่ ${nNew}`;
    $("featList").innerHTML = list.map(f => `<button type="button" class="feat-row" data-feat="${f.n}"><span class="fnum${NEW_ROUNDS.includes(f.r) ? " new" : ""}">#${f.n}</span><span class="ft">${esc(f.name)}<br><span class="fw">${esc(featWhere(f))}</span></span>${NEW_ROUNDS.includes(f.r) ? '<span class="fnum new">ใหม่</span>' : ""}</button>`).join("");
  }
  function goFeature(n) {
    const f = FEATURES.find(x => x.n === n); if (!f) return;
    const el = featTarget(f), card = el && el.closest(".card[data-sec]"), sec = f.sec || (card && card.dataset.sec);
    if (sec && SECTIONS[f.tab]) openSection(f.tab, sec); else N.showTab(f.tab);
    if (f.how && f.tab === "live") $("liveStatus").textContent = `ฟีเจอร์ #${f.n} ${f.name}: ${f.how}`;
    if (el) setTimeout(() => { el.scrollIntoView({ block: "center" }); el.classList.remove("feat-flash"); void el.offsetWidth; el.classList.add("feat-flash"); }, 120);
  }
  N.features = () => FEATURES.map(f => ({ n: f.n, name: f.name, isNew: NEW_ROUNDS.includes(f.r), where: featWhere(f) }));
  N.goFeature = goFeature; N.markFeatures = markFeatures;


  // ---------- home page: scrolling stops on whole screens (Live, reading, conversation), never half-way ----------
  // Done here rather than with CSS scroll-snap: that gets stuck when the first screen is taller than the display
  // (small phones, the translation bar). After a swipe ends, the page settles on the next screen in the swipe's
  // direction; inside a screen taller than the display it scrolls freely.
  let snapTimer = null, touching = false, settling = false, lastStop = 0;
  function snapStops() {
    const y = window.scrollY, vh = window.innerHeight, stops = [0];
    const hero = document.querySelector("#p-live .live-hero");
    const heroEnd = hero.getBoundingClientRect().bottom + y + 8;
    const tall = heroEnd > vh ? [0, heroEnd - vh] : null; // the Live screen is taller than the display
    if (tall) stops.push(tall[1]);
    for (const c of document.querySelectorAll("#p-live > .card")) if (c.offsetParent !== null) stops.push(c.getBoundingClientRect().top + y - 4);
    const max = document.documentElement.scrollHeight - vh;
    return { stops: [...new Set(stops.map(s => Math.max(0, Math.min(max, Math.round(s)))))].sort((a, b) => a - b), tall };
  }
  function settle() {
    if (touching || !document.documentElement.classList.contains("snap-live")) return;
    const y = window.scrollY, { stops, tall } = snapStops();
    if (tall && y > tall[0] && y < tall[1]) { lastStop = y; return; } // free scrolling inside the tall Live screen
    const vh = window.innerHeight, moved = y - lastStop;
    let target;
    if (Math.abs(moved) > vh * 0.12) target = moved > 0 ? stops.find(s => s > lastStop + 2) : [...stops].reverse().find(s => s < lastStop - 2); // the next screen that way
    if (target == null) target = stops.reduce((a, b) => Math.abs(b - y) < Math.abs(a - y) ? b : a, stops[0]);
    lastStop = target;
    if (Math.abs(target - y) < 2) return;
    settling = true;
    window.scrollTo({ top: target, behavior: "smooth" });
    setTimeout(() => { settling = false; }, 600);
  }
  window.addEventListener("touchstart", () => { touching = true; clearTimeout(snapTimer); }, { passive: true });
  window.addEventListener("touchend", () => { touching = false; clearTimeout(snapTimer); snapTimer = setTimeout(settle, 180); }, { passive: true });
  window.addEventListener("scroll", () => {
    if (settling || touching) return;
    clearTimeout(snapTimer); snapTimer = setTimeout(settle, 140); // after the fling has slowed to a stop
  }, { passive: true });
  function fitHome() {
    const hero = document.querySelector("#p-live .live-hero"); if (!hero || $("p-live").hidden) return;
    document.documentElement.style.setProperty("--hero-top", Math.max(0, hero.getBoundingClientRect().top + window.scrollY) + "px");
  }
  function homeSnap() {
    const onHome = !$("p-live").hidden && !document.body.classList.contains("drive") && window.innerWidth < 900;
    document.documentElement.classList.toggle("snap-live", onHome);
    if (onHome) { fitHome(); lastStop = window.scrollY; }
  }
  new MutationObserver(homeSnap).observe($("p-live"), { attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(homeSnap).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", homeSnap);
  for (const id of ["updBanner", "permWarn"]) if ($(id)) new MutationObserver(fitHome).observe($(id), { attributes: true, childList: true });
  homeSnap();


  // ---------- feature numbers: start ----------
  if ($("featNum")) {
    $("featNum").checked = featPrefs().num; $("featOutline").checked = featPrefs().outline;
    if (!testBuild) $("featOutlineRow").hidden = true;
    const setPref = (k, v) => { const p = featPrefs(); p[k] = v; lsSet(FEAT_KEY, p); markFeatures(); };
    on("featNum", "change", e => setPref("num", e.target.checked));
    on("featOutline", "change", e => setPref("outline", e.target.checked));
    on("featOnlyNew", "click", e => { featOnlyNew = !featOnlyNew; e.target.setAttribute("aria-pressed", String(featOnlyNew)); renderFeatList(); });
    on("featList", "click", e => { const b = e.target.closest("[data-feat]"); if (b) goFeature(+b.dataset.feat); });
  }
  markFeatures();

  // ---------- start ----------
  hooks.liveMode(N.liveMode());
  N.hydrate();
  if (A && !N.docs().settings && !localStorage.getItem("nassistant.onboarded")) { $("onboard").hidden = false; onboardStep(0); }
  if (lsGet("nassistant.drive", false)) setDrive(true);
})();
