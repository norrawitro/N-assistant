/*
 * Agent board (WWW agent chat): pure logic for the "call" mode.
 *
 * NBoard.newForMe(messages, lastId, mySender) -> messages that are new (id > lastId) and not sent by me
 * NBoard.maxId(messages) -> the highest message id (for the next poll)
 * NBoard.cfg(saved)      -> the board settings with defaults filled in
 * NBoard.errText(err)    -> a plain Thai reason for a failed board call (from the native "http 404", exception text…)
 *
 * Run: node --test tests/*.test.js
 */
(function (root) {
  "use strict";

  const DEF = {
    base: "https://w.tail85b885.ts.net",
    pw: "", // never build the board password into the app: the repo and the APKs are public. The owner types it once in the board settings and the phone keeps it.
    from: "gnoom",
    to: "agent",
  };
  // The original built-in default — dead on the server since the 2026-12-27 rotation;
  // treat it like "unset" so devices that saved it pick up the built-in default.
  const LEGACY_PW = "123456";

  function newForMe(messages, lastId, mySender) {
    const list = Array.isArray(messages) ? messages : [];
    const last = Number(lastId) || 0;
    const me = String(mySender == null ? "" : mySender);
    return list.filter(m => m && typeof m.id === "number" && m.id > last && String(m.sender || "") !== me);
  }

  function maxId(messages) {
    const list = Array.isArray(messages) ? messages : [];
    return list.reduce((a, m) => (m && typeof m.id === "number" && m.id > a ? m.id : a), 0);
  }

  function cfg(saved) {
    const s = saved && typeof saved === "object" ? saved : {};
    return {
      base: String(s.base || DEF.base).replace(/\/+$/, ""),
      pw: s.pw == null || s.pw === "" || s.pw === LEGACY_PW ? DEF.pw : String(s.pw),
      from: String(s.from || DEF.from).slice(0, 40),
      to: String(s.to || DEF.to).slice(0, 40),
    };
  }

  // The native side reports "http <code>" or the Java exception message. Say what it means in plain words, so
  // "the board is not on this server" (404) is not mistaken for a network problem.
  function errText(err) {
    const e = String(err == null ? "" : err).trim();
    const code = (e.match(/^http (\d{3})$/) || [])[1];
    if (code === "404") return "ไม่พบกระดานบนเว็บนี้ (http 404) — เซิร์ฟเวอร์ยังไม่มีหน้า /agentchat หรือที่อยู่เว็บผิด";
    if (code === "401") return "รหัสผ่านกระดานไม่ถูก (http 401)";
    // The board is open inside Tailscale only: a phone that is off Tailscale reaches it through Funnel and gets 403.
    if (code === "403") return "กระดานใช้ได้เฉพาะในเครือข่าย Tailscale — เปิดแอป Tailscale ในมือถือแล้วลองใหม่ (http 403)";
    if (code && code[0] === "5") return "เซิร์ฟเวอร์กระดานขัดข้อง (http " + code + ")";
    if (code) return "เซิร์ฟเวอร์ตอบ http " + code;
    if (/resolve host|UnknownHost|No address associated/i.test(e)) return "หาเว็บกระดานไม่เจอ — ตรวจที่อยู่เว็บหรือเน็ต (" + e + ")";
    if (/timed? ?out|timeout|failed to connect|ECONNREFUSED|Connection refused|unreachable/i.test(e)) return "ต่อเว็บกระดานไม่ได้ — ตรวจเน็ต (" + e + ")";
    if (/cleartext/i.test(e)) return "แอปไม่ยอมใช้ http ธรรมดา — ใช้ที่อยู่ https";
    return e || "ไม่ทราบสาเหตุ";
  }

  const NBoard = { newForMe, maxId, cfg, errText, DEF };
  if (typeof module !== "undefined" && module.exports) module.exports = NBoard;
  else root.NBoard = NBoard;
})(typeof window !== "undefined" ? window : globalThis);
