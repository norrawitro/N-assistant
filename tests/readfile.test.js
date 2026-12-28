// File reading ("อ่านไฟล์เสียง"): markdown -> natural Thai for TTS + file titles. Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../app/src/main/assets/www/readfile.js");

test("cleanForTts: strips markdown, keeps every word", () => {
  const t = R.cleanForTts("# บทที่ 1 · ทดสอบ\n\n1. **คำใหม่** : ความหมาย · _ตัวอย่าง_\n- ข้อย่อย\n[ลิงก์](http://x)");
  assert.ok(!t.includes("#") && !t.includes("*") && !t.includes("_") && !t.includes("["), t);
  assert.ok(t.includes("บทที่ 1 , ทดสอบ"));
  assert.ok(t.includes("คำใหม่ : ความหมาย , ตัวอย่าง"));
  assert.ok(t.includes("ข้อย่อย"));
  assert.ok(t.includes("ลิงก์"));
});

test("cleanForTts: tables, blockquotes, code markers", () => {
  const t = R.cleanForTts("> คำนำ\n| a | b |\n`code` ~~del~~");
  assert.equal(t, "คำนำ\na b\ncode del");
});

test("cleanForTts: empty, null, plain text", () => {
  assert.equal(R.cleanForTts(""), "");
  assert.equal(R.cleanForTts(null), "");
  assert.equal(R.cleanForTts("สวัสดีครับ"), "สวัสดีครับ");
});

test("cleanForTts: a real lesson line reads naturally", () => {
  const t = R.cleanForTts("### บทที่ 4 · ศีลห้า\n1. **ศีลข้อหนึ่ง** : ไม่ทำร้ายหรือฆ่าสิ่งมีชีวิต · _ศีลข้อหนึ่งไม่ตีแมว_");
  assert.equal(t, "บทที่ 4 , ศีลห้า\nศีลข้อหนึ่ง : ไม่ทำร้ายหรือฆ่าสิ่งมีชีวิต , ศีลข้อหนึ่งไม่ตีแมว");
});

test("fileTitle: strips extensions, keeps the rest", () => {
  assert.equal(R.fileTitle("month-01.md"), "month-01");
  assert.equal(R.fileTitle("บทเรียน.TXT"), "บทเรียน");
  assert.equal(R.fileTitle("plan.Markdown"), "plan");
  assert.equal(R.fileTitle("noext"), "noext");
  assert.equal(R.fileTitle(""), "ไฟล์ข้อความ");
  assert.equal(R.fileTitle(null), "ไฟล์ข้อความ");
});
