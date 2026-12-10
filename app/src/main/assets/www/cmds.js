/*
 * Voice commands for the newer features (to-do list, journal, weekly summary, driving mode, morning summary,
 * weather). Pure functions, no page access, so they can be tested with Node: node --test tests/
 *
 * parse(text) returns null or one of:
 *   { type: "todoAdd", text }      "เพิ่มงานซื้อนม"
 *   { type: "todoList" }           "งานค้างมีอะไรบ้าง"
 *   { type: "todoDone", text }     "ซื้อนมเสร็จแล้ว" (the page checks that such a to-do exists)
 *   { type: "journal", text }      "บันทึกประจำวัน วันนี้เหนื่อยมาก"
 *   { type: "weekly" }             "สรุปสัปดาห์"
 *   { type: "drive", on }          "เปิดโหมดขับรถ" / "ปิดโหมดขับรถ"
 *   { type: "morning" }            "อ่านสรุปเช้า"
 *   { type: "calendar", ask, day, name }  "วันพระถัดไปวันไหน", "พรุ่งนี้วันพระไหม", "วันหยุดถัดไป", "วันนี้ขึ้นกี่ค่ำ",
 *                                  "วันมาฆบูชาปีนี้วันไหน" (ask: nextHoly | isHoly | nextHoliday | isHoliday | monthHolidays | lunar | when)
 *   { type: "weather" }            "อากาศวันนี้เป็นยังไง"
 */
(function (root) {
  "use strict";
  const clean = s => String(s || "").replace(/\s+/g, " ").trim();

  function parse(raw) {
    const t = clean(raw).replace(/(ครับ|ค่ะ|คะ|นะ|จ้า|หน่อย)+$/g, "").trim();
    if (!t) return null;
    let m;
    if ((m = t.match(/^(?:ช่วย)?(?:เพิ่ม|ใส่)(?:ลง)?(?:งาน|สิ่งที่ต้องทำ|รายการงาน|รายการ|ทูดู|to ?do)\s*(?:ว่า|คือ)?\s*(.+)$/i))) return { type: "todoAdd", text: clean(m[1]) };
    if (/^(?:ดู|อ่าน|ขอ|บอก)?(?:รายการงาน|งานค้าง|สิ่งที่ต้องทำ|ทูดู|to ?do)(?:\s*(?:มี|เหลือ|ที่ค้าง)?\s*(?:อะไร)?\s*(?:บ้าง|ไหม)?)?$/i.test(t)) return { type: "todoList" };
    if ((m = t.match(/^(?:ทำ)?(?:งาน)?\s*(.+?)\s*(?:เสร็จแล้ว|เสร็จละ|เสร็จเรียบร้อย(?:แล้ว)?|เรียบร้อยแล้ว)$/))) return { type: "todoDone", text: clean(m[1]) };
    if ((m = t.match(/^(?:ติ๊ก|ขีด)(?:งาน)?\s*(.+?)\s*(?:ออก|ว่าเสร็จ(?:แล้ว)?)?$/))) return { type: "todoDone", text: clean(m[1]) };
    if ((m = t.match(/^(?:เขียน|จด)?(?:บันทึกประจำวัน|ไดอารี่|ไดอารี)\s*(?:ว่า)?\s*(.+)$/))) return { type: "journal", text: clean(m[1]) };
    if (/^(?:ขอ|อ่าน)?สรุป(?:ประจำ)?สัปดาห์(?:นี้)?(?:ให้ฟัง)?$/.test(t)) return { type: "weekly" };
    if (/^(?:ปิด|ออกจาก|เลิก)โหมดขับรถ$/.test(t)) return { type: "drive", on: false };
    if (/^(?:เปิด|เข้า|ใช้)?โหมดขับรถ$/.test(t)) return { type: "drive", on: true };
    if (/^(?:อ่าน|ขอ)?สรุป(?:ตอน)?เช้า(?:ให้ฟัง)?$/.test(t)) return { type: "morning" };
    const c = calendar(t);
    if (c) return c;
    const w = weather(t);
    if (w) return w;
    return null;
  }

  // ---------- calendar: วันพระ, holidays, the lunar date ----------
  const NAMED_DAYS = /(มาฆบูชา|วิสาขบูชา|อัฏฐมีบูชา|อาสาฬหบูชา|เข้าพรรษา|ออกพรรษา|ลอยกระทง|สงกรานต์|ปีใหม่|วันแม่|วันพ่อ|จักรี|ฉัตรมงคล|ปิยมหาราช|รัฐธรรมนูญ|นวมินทรมหาราช)/;
  const IS_ASK = /ไหม|มั้ย|หรือเปล่า|รึเปล่า|หรือไม่|ใช่ไหม|เปล่า/;
  function calendar(t, now = new Date()) {
    t = clean(t).replace(/\s+/g, "");
    const day = /วันนี้|พรุ่งนี้|มะรืน/.test(t) ? dayOffset(t, now) : 0;
    const named = /(?:วันไหน|วันที่เท่าไ|เมื่อไ|ตรงกับวัน|กี่วัน|วันอะไร|ยังไม่ถึง|อีกนาน)/.test(t) && t.match(NAMED_DAYS);
    if (named) return { type: "calendar", ask: "when", name: named[1], day: 0 };
    if (/วันพระ/.test(t)) {
      if (/วันนี้|พรุ่งนี้|มะรืน/.test(t) && IS_ASK.test(t)) return { type: "calendar", ask: "isHoly", day };
      if (/ถัดไป|ต่อไป|หน้า|วันไหน|เมื่อไ|อีกกี่วัน|ครั้งหน้า|วันอะไร|ตรงกับ|ล่าสุด/.test(t)) return { type: "calendar", ask: "nextHoly", day: 0 };
      return null;
    }
    if (/วันหยุด/.test(t)) {
      if (/เดือนนี้|เดือนหน้า|ปีนี้/.test(t)) return { type: "calendar", ask: "monthHolidays", day: 0, next: /เดือนหน้า/.test(t), year: /ปีนี้/.test(t) };
      if (/วันนี้|พรุ่งนี้|มะรืน/.test(t) && IS_ASK.test(t)) return { type: "calendar", ask: "isHoliday", day };
      if (/ถัดไป|ต่อไป|หน้า|วันไหน|เมื่อไ|อีกกี่วัน|ครั้งหน้า|ยาว/.test(t)) return { type: "calendar", ask: "nextHoliday", day: 0 };
      return null;
    }
    if (/(?:ขึ้น|แรม)?กี่ค่ำ|จันทรคติ|ข้างขึ้น|ข้างแรม/.test(t)) return { type: "calendar", ask: "lunar", day };
    return null;
  }

  // ---------- weather: any place, today up to 6 days ahead ----------
  const DAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี|พฤหัส", "ศุกร์", "เสาร์"];
  const WEATHER_TOPIC = /อากาศ|ฝน(?:จะ)?ตก|ร้อนไหม|ร้อนมั้ย|หนาวไหม|หนาวมั้ย|อุณหภูมิ|กี่องศา|พายุ/;
  const WEATHER_ASK = /ไหม|มั้ย|ยังไง|อย่างไร|เป็นไง|กี่องศา|บ้าง|พยากรณ์|^(?:ช่วย)?(?:ขอ|ดู|บอก|เช็ค|เช็ก)?\s*(?:สภาพ)?อากาศ/;
  /** Days from today (0..6) named in the text, or 0. */
  function dayOffset(t, now) {
    if (/มะรืน/.test(t)) return 2;
    if (/พรุ่งนี้/.test(t)) return 1;
    const today = now.getDay();
    for (let d = 0; d < 7; d++) if (new RegExp("(?:วัน)?(?:" + DAYS[d] + ")").test(t)) return (d - today + 7) % 7;
    return 0;
  }
  /** "อากาศที่เชียงใหม่พรุ่งนี้เป็นยังไง" -> { type: "weather", place: "เชียงใหม่", day: 1 }. place is "" when none is named. */
  function weather(t, now = new Date()) {
    t = clean(t);
    if (!WEATHER_TOPIC.test(t) || !WEATHER_ASK.test(t)) return null;
    const day = dayOffset(t, now);
    const place = t
      .replace(/^(?:ค้นหา|ช่วย)?(?:ขอ|ดู|บอก|เช็ค|เช็ก)?(?=\s|สภาพ|อากาศ|พยากรณ์|ฝน|อุณหภูมิ)/, " ") // "ขอนแก่น" is a place
      .replace(/ค้นหา|พยากรณ์|สภาพ|อากาศ|อุณหภูมิ|กี่องศา|องศา/g, " ")
      .replace(/วันนี้|ตอนนี้|พรุ่งนี้|มะรืนนี้|มะรืน|สัปดาห์นี้|อาทิตย์นี้/g, " ")
      .replace(new RegExp("(?:วัน)?(?:" + DAYS.join("|") + ")(?:นี้|หน้า)?", "g"), " ")
      .replace(/ฝน|จะ|ตก|ร้อน|หนาว|พายุ|เป็น|ยังไง|อย่างไร|ไง|ดีไหม|ไหม|มั้ย|บ้าง|มี|แถว|ที่|ของ|จังหวัด|ครับ|ค่ะ|คะ|นะ|หน่อย|ให้|ฟัง|แล้ว/g, " ")
      .replace(/[?？!.,]/g, " ").replace(/\s+/g, " ").trim();
    return { type: "weather", place: place.length >= 2 ? place : "", day };
  }
  /** "พรุ่งนี้", "วันเสาร์" ... for an answer. */
  function dayLabel(day, now = new Date()) {
    if (day === 0) return "วันนี้";
    if (day === 1) return "พรุ่งนี้";
    if (day === 2) return "มะรืนนี้";
    return "วัน" + DAYS[(now.getDay() + day) % 7].split("|")[0];
  }

  // ---------- the internet is used only when the person asks for a search ----------
  const WEB_WORDS = /ค้นหา|ค้นเน็ต|ค้นเว็บ|ค้นใน(?:เน็ต|เว็บ|กูเกิล|google)|ค้นข้อมูล|ค้นดู|ค้นให้|หาข้อมูล|หาในเน็ต|หาในเว็บ|ช่วยหา|ลองหา|หาให้|เสิร์ช|เสิช|เซิร์ช|search|กูเกิล|google|(?:ใน|จาก)(?:อินเทอร์เน็ต|อินเตอร์เน็ต|เน็ต|เว็บ)|วิกิ|wiki|^ค้น/i;
  /** True when the text asks to look something up on the internet (not in the app's own knowledge base or memory). */
  function wantsWeb(raw) {
    const t = clean(raw);
    if (!WEB_WORDS.test(t)) return false;
    return !/คลังความรู้|ในคลัง|ความจำ|บทสนทนา|ในแอป/.test(t);
  }
  /** The search words without the "please search" part. */
  function webQuery(raw) {
    // Who to ask ("ในวิกิพีเดีย", "จากอินเทอร์เน็ต") and how to ask ("ช่วยค้นหา…", "ขอข้อมูลเรื่อง…") are not part of
    // what is looked up: "ค้นหาในวิกิพีเดียเรื่องช้างเอเชีย" looks up "ช้างเอเชีย", not "วิกิพีเดีย ช้างเอเชีย".
    const q = clean(raw)
      .replace(/(?:ใน|จาก|ที่)?(?:วิกิพีเดีย|วิกิ|wikipedia|wiki|อินเทอร์เน็ต|อินเตอร์เน็ต|เน็ต|เว็บไซต์|เว็บ|กูเกิล|google)/gi, " ")
      .replace(/(?:ช่วย|ลอง)?(?:ค้นหา|ค้นเน็ต|ค้นเว็บ|ค้นข้อมูล|ค้นดู|ค้นให้|ค้น|หาข้อมูล|หาให้|ช่วยหา|ลองหา|ขอข้อมูล|เสิร์ช|เสิช|เซิร์ช|search)(?:ข้อมูล)?/gi, " ")
      .replace(/^\s*(?:ช่วย|ลอง)?(?:หา|ดู|เปิด)(?=\s)/, " ") // a bare "หา" only at the start: never inside มหา, หาดใหญ่
      .replace(/^\s*(?:ใครคือ|อะไรคือ)\s*/, " ")
      .replace(/^\s*(?:เรื่อง|ว่า|เกี่ยวกับ|ของ)\s*/, " ")
      .replace(/\s(?:เรื่อง|ว่า|เกี่ยวกับ)\s*/g, " ")
      .replace(/ให้หน่อย|หน่อย|ให้ที|ครับ|ค่ะ|คะ|นะ|ด้วย|ได้ไหม|ได้มั้ย/gi, " ")
      .replace(/(?:คืออะไร|คือใคร|คือ|อะไร|ใคร|ยังไง|อย่างไร|ไหม|มั้ย)\s*$/, " ")
      .replace(/\s+/g, " ").trim();
    return q || clean(raw);
  }

  /** How close two to-do texts are (0..1), by shared character pairs, so "ซื้อนม" finds "ซื้อนมสด 2 ขวด". */
  function similar(a, b) {
    const pairs = s => { s = String(s).replace(/\s+/g, ""); const out = []; for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2)); return out; };
    const pa = pairs(a), pb = pairs(b);
    if (!pa.length || !pb.length) return a && b && String(b).includes(a) ? 1 : 0;
    const set = new Set(pb);
    return pa.filter(x => set.has(x)).length / pa.length;
  }

  /** The open to-do that best matches what was said, or null. */
  function findTodo(list, text) {
    let best = null, score = 0;
    for (const x of list || []) {
      if (!x || x.done) continue;
      const s = similar(text, x.text);
      if (s > score) { score = s; best = x; }
    }
    return score >= 0.6 ? best : null;
  }

  /** Monday of the week that `date` is in, as YYYY-MM-DD (the key of a weekly summary). */
  function weekKey(date) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const back = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - back);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** Open-Meteo weather code to Thai words. */
  function weatherWords(code) {
    const c = +code;
    if (c === 0) return "ท้องฟ้าแจ่มใส";
    if (c <= 2) return "มีเมฆบางส่วน";
    if (c === 3) return "เมฆมาก";
    if (c === 45 || c === 48) return "มีหมอก";
    if (c >= 51 && c <= 57) return "ฝนปรอยๆ";
    if (c >= 61 && c <= 67) return "ฝนตก";
    if (c >= 80 && c <= 82) return "ฝนตกเป็นช่วงๆ";
    if (c >= 95) return "พายุฝนฟ้าคะนอง";
    return "อากาศแปรปรวน";
  }

  /**
   * The end word ("ทราบแล้วเปลี่ยน"): marks that the person has finished speaking. Spaces are ignored when matching.
   * Returns the text before it (the word is dropped) and whether it was found. The phone does the same in LiveVoice.
   */
  function endWord(text, word) {
    const t = String(text || ""), w = String(word || "").replace(/\s+/g, "");
    if (!w) return { found: false, text: t };
    const pos = []; let sq = "";
    for (let i = 0; i < t.length; i++) if (!/\s/.test(t[i])) { sq += t[i]; pos.push(i); }
    const k = sq.indexOf(w);
    return k < 0 ? { found: false, text: t } : { found: true, text: t.slice(0, pos[k]).trim() };
  }
  const api = { parse, similar, findTodo, weekKey, weatherWords, weather, dayLabel, wantsWeb, webQuery, calendar, endWord };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NCmds = api;
})(typeof window !== "undefined" ? window : globalThis);
