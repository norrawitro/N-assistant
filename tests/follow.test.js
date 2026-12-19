// The LIVE button follows the voice through a long answer (follow.js). Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../app/src/main/assets/www/follow.js");

test("what is spoken leaves out web addresses, and each letter keeps its place in the shown text", () => {
  const shown = "ดูที่ https://a.co/x แล้วอ่านต่อ";
  const s = F.spoken(shown);
  assert.equal(s.text, "ดูที่ แล้วอ่านต่อ");
  assert.equal(s.map.length, s.text.length);
  [...s.text].forEach((c, i) => assert.equal(shown[s.map[i]], c));
  assert.equal(F.spoken("ก https://a.co").text, "ก");
});

test("only the text on show is followed", () => {
  assert.ok(F.match("คำตอบ ยาว", "คำตอบ ยาว"));
  assert.ok(F.match("ดู https://a.co ได้", " ดู ได้"));
  assert.equal(F.match("ดู https://a.co", "ดู https://a.co").length, 15);
  assert.equal(F.match("คำตอบใหม่", "ขอคิดสักครู่นะครับ"), null);
  assert.equal(F.match("", ""), null);
});

test("without word reports the place comes from the speaking speed and stops at the end", () => {
  const t = F.tracker(100, 2, 10); t.start(1000);
  assert.equal(t.at(1000), 0);
  assert.equal(t.at(2000), 20);
  assert.equal(t.at(60000), 99);
});

test("word reports win, never go back, and the estimate takes over only when they stop coming", () => {
  const t = F.tracker(200, 1, 10); t.start(0);
  t.word(50, 1000); assert.equal(t.at(1500), 50);
  t.word(40, 1600); assert.equal(t.at(1700), 50);
  assert.equal(t.at(1000 + 2500 + 1000), 60);
  const once = F.tracker(200, 1, 10); once.start(0); once.word(0, 0); // a voice that only reports the start
  assert.equal(once.at(2000), 20);
});

test("the speed is learned at normal rate, not from very short texts", () => {
  const t = F.tracker(120, 2, 0); t.start(0); assert.equal(t.finish(4000), 15);
  const s = F.tracker(10, 1, 0); s.start(0); assert.equal(s.finish(1000), 0);
});
