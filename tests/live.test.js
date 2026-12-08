// Live: the end word that says the person has finished speaking (cmds.js endWord). Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../app/src/main/assets/www/cmds.js");

test("end word ทราบแล้วเปลี่ยน: found with or without spaces, and dropped from what is sent", () => {
  const W = "ทราบแล้วเปลี่ยน";
  assert.deepEqual(C.endWord("พรุ่งนี้ฝนตกไหม ทราบแล้วเปลี่ยน", W), { found: true, text: "พรุ่งนี้ฝนตกไหม" });
  assert.deepEqual(C.endWord("พรุ่งนี้ฝนตกไหม ทราบแล้ว เปลี่ยน", W), { found: true, text: "พรุ่งนี้ฝนตกไหม" });
  assert.deepEqual(C.endWord("เพิ่มงานซื้อนมทราบแล้วเปลี่ยน", W), { found: true, text: "เพิ่มงานซื้อนม" });
  assert.deepEqual(C.endWord("ทราบแล้วเปลี่ยน", W), { found: true, text: "" });
  assert.deepEqual(C.endWord("ทราบแล้วครับ", W), { found: false, text: "ทราบแล้วครับ" });
  assert.deepEqual(C.endWord("เปลี่ยนเพลงหน่อย", W), { found: false, text: "เปลี่ยนเพลงหน่อย" });
  assert.deepEqual(C.endWord("ถามอะไรหน่อย ทราบแล้วเปลี่ยน", ""), { found: false, text: "ถามอะไรหน่อย ทราบแล้วเปลี่ยน" }); // turned off
});
