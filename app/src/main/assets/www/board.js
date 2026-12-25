/*
 * Agent board (WWW agent chat): pure logic for the "call" mode.
 *
 * NBoard.newForMe(messages, lastId, mySender) -> messages that are new (id > lastId) and not sent by me
 * NBoard.maxId(messages) -> the highest message id (for the next poll)
 * NBoard.cfg(saved)      -> the board settings with defaults filled in
 *
 * Run: node --test tests/*.test.js
 */
(function (root) {
  "use strict";

  const DEF = {
    base: "https://w.tail85b885.ts.net",
    pw: "123456",
    from: "gnoom",
    to: "agent",
  };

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
      pw: s.pw == null ? DEF.pw : String(s.pw),
      from: String(s.from || DEF.from).slice(0, 40),
      to: String(s.to || DEF.to).slice(0, 40),
    };
  }

  const NBoard = { newForMe, maxId, cfg, DEF };
  if (typeof module !== "undefined" && module.exports) module.exports = NBoard;
  else root.NBoard = NBoard;
})(typeof window !== "undefined" ? window : globalThis);
