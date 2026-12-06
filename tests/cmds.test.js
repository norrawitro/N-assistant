// Voice commands for the to-do list, journal, weekly summary, driving mode and weather. Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../app/src/main/assets/www/cmds.js");
const NBot = require("../app/src/main/assets/www/bot.js");

test("adds a to-do", () => {
  assert.deepEqual(C.parse("เพิ่มงานซื้อนม"), { type: "todoAdd", text: "ซื้อนม" });
  assert.deepEqual(C.parse("ช่วยเพิ่มลงรายการงาน ว่า โทรหาช่าง ครับ"), { type: "todoAdd", text: "โทรหาช่าง" });
});

test("lists open to-dos", () => {
  for (const t of ["งานค้างมีอะไรบ้าง", "รายการงาน", "ดูสิ่งที่ต้องทำ", "งานค้าง"]) assert.deepEqual(C.parse(t), { type: "todoList" }, t);
});

test("marks a to-do done only when one matches", () => {
  assert.deepEqual(C.parse("ซื้อนมเสร็จแล้ว"), { type: "todoDone", text: "ซื้อนม" });
  const list = [{ id: "1", text: "ซื้อนมสด 2 ขวด", done: false }, { id: "2", text: "จ่ายค่าไฟ", done: false }];
  assert.equal(C.findTodo(list, "ซื้อนม").id, "1");
  assert.equal(C.findTodo(list, "ล้างรถ"), null);
  assert.equal(C.findTodo([{ id: "3", text: "ซื้อนม", done: true }], "ซื้อนม"), null);
});

test("journal, weekly, driving mode, morning summary, weather", () => {
  assert.deepEqual(C.parse("บันทึกประจำวัน วันนี้เหนื่อยมาก"), { type: "journal", text: "วันนี้เหนื่อยมาก" });
  assert.deepEqual(C.parse("ไดอารี่ว่า ได้คุยกับแม่"), { type: "journal", text: "ได้คุยกับแม่" });
  assert.deepEqual(C.parse("สรุปสัปดาห์"), { type: "weekly" });
  assert.deepEqual(C.parse("เปิดโหมดขับรถ"), { type: "drive", on: true });
  assert.deepEqual(C.parse("ปิดโหมดขับรถ"), { type: "drive", on: false });
  assert.deepEqual(C.parse("อ่านสรุปเช้า"), { type: "morning" });
  assert.deepEqual(C.parse("อากาศวันนี้เป็นยังไง"), { type: "weather", place: "", day: 0 });
});

test("weather for any place and day", () => {
  const sun = new Date("2026-12-06T09:00:00"); // a Sunday
  const w = t => C.weather(t, sun);
  assert.deepEqual(w("อากาศที่เชียงใหม่พรุ่งนี้เป็นยังไง"), { type: "weather", place: "เชียงใหม่", day: 1 });
  assert.deepEqual(w("ขอนแก่นมะรืนนี้ร้อนไหม"), { type: "weather", place: "ขอนแก่น", day: 2 });
  assert.deepEqual(w("วันเสาร์นี้ภูเก็ตอากาศเป็นไง"), { type: "weather", place: "ภูเก็ต", day: 6 });
  assert.deepEqual(w("กรุงเทพตอนนี้กี่องศา"), { type: "weather", place: "กรุงเทพ", day: 0 });
  assert.deepEqual(w("พรุ่งนี้ฝนจะตกไหม"), { type: "weather", place: "", day: 1 });
  assert.equal(w("ทำไมฝนตกบ่อย"), null);
  assert.equal(C.dayLabel(1, sun), "พรุ่งนี้");
  assert.equal(C.dayLabel(6, sun), "วันเสาร์");
});

test("the internet only when a search is asked for", () => {
  for (const t of ["ค้นหาประวัติวัดพระแก้ว", "ช่วยหาข้อมูลเรื่องแมวหน่อย", "search ราคาทอง", "ราคาทองวันนี้ในเน็ต", "เสิร์ชร้านกาแฟ"]) assert.equal(C.wantsWeb(t), true, t);
  for (const t of ["แมวกินอะไรได้บ้าง", "ปัญหาคืออะไร", "ค้นในคลังความรู้ เบอร์ช่าง", "ประวัติวัดพระแก้ว"]) assert.equal(C.wantsWeb(t), false, t);
  assert.equal(C.webQuery("ค้นหาประวัติวัดพระแก้ว"), "ประวัติวัดพระแก้ว");
  assert.equal(C.webQuery("ช่วยหาข้อมูลเรื่องแมวหน่อย"), "แมว");
});

test("does not take over what the quick bot already handles", () => {
  for (const t of ["เตือนกินยาสองทุ่ม", "จดว่าซื้อนม", "พรุ่งนี้ต้องส่งงาน", "วันนี้มีงานประชุม", "กี่โมงแล้ว"]) {
    assert.equal(C.parse(t), null, t);
  }
  assert.equal(NBot.parse("เตือนกินยาสองทุ่ม", { now: new Date("2026-12-05T09:00:00") }).time, "20:00");
});

test("week key is the Monday of that week", () => {
  assert.equal(C.weekKey(new Date("2026-12-05T10:00:00")), "2026-11-30"); // Saturday
  assert.equal(C.weekKey(new Date("2026-11-30T10:00:00")), "2026-11-30"); // Monday
  assert.equal(C.weekKey(new Date("2026-12-06T10:00:00")), "2026-11-30"); // Sunday
});

test("weather codes in Thai", () => {
  assert.equal(C.weatherWords(0), "ท้องฟ้าแจ่มใส");
  assert.equal(C.weatherWords(63), "ฝนตก");
  assert.equal(C.weatherWords(95), "พายุฝนฟ้าคะนอง");
});
