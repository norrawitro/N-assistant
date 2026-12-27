// Agent board (call mode): picking new messages to speak + settings defaults. Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("../app/src/main/assets/www/board.js");

test("newForMe: only new (id > lastId) and not sent by me", () => {
  const msgs = [
    { id: 1, sender: "agent", text: "a" },
    { id: 2, sender: "gnoom", text: "mine" },
    { id: 3, sender: "agent", text: "b" },
  ];
  assert.deepEqual(B.newForMe(msgs, 0, "gnoom").map(m => m.id), [1, 3]);
  assert.deepEqual(B.newForMe(msgs, 1, "gnoom").map(m => m.id), [3]);
  assert.deepEqual(B.newForMe(msgs, 3, "gnoom"), []);
  assert.deepEqual(B.newForMe(null, 0, "gnoom"), []);
  assert.deepEqual(B.newForMe([null, { text: "no id" }], 0, "gnoom"), []);
});

test("maxId: highest id, 0 for empty/nil", () => {
  assert.equal(B.maxId([{ id: 5 }, { id: 9 }, { id: 7 }]), 9);
  assert.equal(B.maxId([]), 0);
  assert.equal(B.maxId(null), 0);
});

test("cfg: fills defaults, trims the base, caps names", () => {
  const c = B.cfg({});
  assert.equal(c.base, "https://w.tail85b885.ts.net");
  assert.equal(c.from, "gnoom");
  assert.equal(c.to, "agent");
  const c2 = B.cfg({ base: "https://x.example///", from: "a".repeat(50), to: "" });
  assert.equal(c2.base, "https://x.example");
  assert.equal(c2.from.length, 40);
  assert.equal(c2.to, "agent"); // empty falls back to the default
});

test("errText: plain reasons for the native errors", () => {
  assert.match(B.errText("http 404"), /ไม่พบกระดาน.*404/);
  assert.match(B.errText("http 401"), /รหัสผ่าน/);
  assert.match(B.errText("http 403"), /Tailscale/);
  assert.doesNotMatch(B.errText("http 403"), /รหัสผ่าน/);
  assert.match(B.errText("http 502"), /ขัดข้อง/);
  assert.match(B.errText('Unable to resolve host "w.example": No address associated with hostname'), /หาเว็บกระดานไม่เจอ/);
  assert.match(B.errText("failed to connect to /1.2.3.4 (port 443) after 6000ms"), /ตรวจเน็ต/);
  assert.match(B.errText("Cleartext HTTP traffic to x not permitted"), /https/);
  assert.equal(B.errText("something odd"), "something odd");
  assert.equal(B.errText(""), "ไม่ทราบสาเหตุ");
  assert.equal(B.errText(null), "ไม่ทราบสาเหตุ");
});

test("cfg: board password — built-in default, empty and legacy saved values fall back", () => {
  const def = B.cfg({});
  assert.equal(def.pw, ""); // no password is built in: the repo and APKs are public
  assert.equal(B.cfg({ pw: "" }).pw, def.pw); // empty saved -> built-in default
  assert.equal(B.cfg({ pw: "123456" }).pw, def.pw); // old default is dead on the server
  assert.equal(B.cfg({ pw: "custom-pw" }).pw, "custom-pw"); // explicit saved value wins
});
