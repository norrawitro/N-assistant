// Quick bot rules (no AI). Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const NBot = require("../app/src/main/assets/www/bot.js");

const ctx = () => ({ now: new Date("2026-12-05T09:00:00"), pending: null, aiBusy: false });

test("sets a reminder for today at an exact time", () => {
  assert.deepEqual(NBot.parse("เตือนกินยา 20:00", ctx()),
    { type: "reminder", text: "กินยา", time: "20:00", date: "2026-12-05", repeat: "once" });
});

test("understands พรุ่งนี้ and Thai hour words", () => {
  const r = NBot.parse("เตือนประชุมพรุ่งนี้ 10 โมง", ctx());
  assert.equal(r.type, "reminder");
  assert.equal(r.date, "2026-12-06");
  assert.equal(r.time, "10:00");
});

test("answers the time and date without the AI", () => {
  assert.equal(NBot.parse("กี่โมงแล้ว", ctx()).type, "say");
  assert.match(NBot.parse("วันนี้วันอะไร", ctx()).say, /5 ธันวาคม 2569/);
});

test("opens pages, saves notes and stops", () => {
  assert.deepEqual(NBot.parse("เปิดตั้งค่า", ctx()).tab, "settings");
  assert.deepEqual(NBot.parse("จดว่า ซื้อนม", ctx()), { type: "note", text: "ซื้อนม" });
  assert.equal(NBot.parse("หยุด", ctx()).type, "stop");
});

test("leaves open questions to the AI", () => {
  assert.equal(NBot.parse("อธิบายทฤษฎีสัมพัทธภาพ", ctx()), null);
});
