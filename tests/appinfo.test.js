// App feature guide (appinfo.js): the KB seed so the AI knows what the app does. Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../app/src/main/assets/www/appinfo.js");

test("guide has a title and a substantial body", () => {
  assert.ok(I.title.length > 5);
  assert.ok(I.text.length > 1000, `too short: ${I.text.length}`);
});

test("guide covers every tab and the new file reading", () => {
  for (const f of ["Live", "อ่านออกเสียง", "คลังความรู้", "ผู้ช่วย", "เช้า", "เย็น", "เตือน", "ปฏิทิน", "ประวัติ", "ตั้งค่า", "เลือกไฟล์", "Tailscale"]) {
    assert.ok(I.text.includes(f), `missing: ${f}`);
  }
});

test("guide is searchable by NKb for a usage question", () => {
  const NKb = require("../app/src/main/assets/www/kb.js");
  const chunks = NKb.chunk(I.title, I.text);
  assert.ok(chunks.length >= 8, `chunks: ${chunks.length}`);
  const res = NKb.search(chunks, "อ่านไฟล์เสียงยังไง", 3);
  assert.ok(res.length > 0, "no hit");
  assert.ok(res[0].chunk.text.includes("เลือกไฟล์") || res[0].chunk.title.includes("อ่านออกเสียง"), res[0].chunk.title);
});
