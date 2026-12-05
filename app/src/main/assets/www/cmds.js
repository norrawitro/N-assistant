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
    if (/(?:อากาศ|พยากรณ์อากาศ)(?:วันนี้|พรุ่งนี้)?\s*(?:เป็น)?(?:ยังไง|อย่างไร|ดีไหม|ร้อนไหม)|^(?:วันนี้)?ฝน(?:จะ)?ตกไหม$|^พยากรณ์อากาศ$/.test(t)) return { type: "weather" };
    return null;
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

  const api = { parse, similar, findTodo, weekKey, weatherWords };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NCmds = api;
})(typeof window !== "undefined" ? window : globalThis);
