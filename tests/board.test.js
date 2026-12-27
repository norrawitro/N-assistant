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
