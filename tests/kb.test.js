// Knowledge base search (bigrams, works on Thai without spaces).
const test = require("node:test");
const assert = require("node:assert/strict");
const NKb = require("../app/src/main/assets/www/kb.js");

const doc = "# วิธีรดน้ำต้นไม้\nรดน้ำวันละสองครั้ง เช้าและเย็น\n\n# การใส่ปุ๋ย\nใส่ปุ๋ยเดือนละครั้ง";

test("splits a document into pieces under their headings", () => {
  const chunks = NKb.chunk("คู่มือ", doc);
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every(c => c.title.startsWith("คู่มือ")));
});

test("finds the piece that answers the question first", () => {
  const hits = NKb.search(NKb.chunk("คู่มือ", doc), "ใส่ปุ๋ยบ่อยแค่ไหน", 2);
  assert.ok(hits.length >= 1);
  assert.match(hits[0].chunk.title, /การใส่ปุ๋ย/);
  assert.ok(hits[0].cover > 0 && hits[0].cover <= 1);
});

test("drops question and polite words from a query", () => {
  assert.equal(NKb.cleanQuery("ช่วยบอกหน่อยครับว่าใส่ปุ๋ยยังไง").includes("ครับ"), false);
});

test("a web article fits when its title matches the question", () => {
  assert.equal(NKb.relevant("ดาวอังคาร", "ดาวอังคาร", "ดาวอังคารเป็นดาวเคราะห์ลำดับที่สี่"), true);
});

test("an article under another name fits when its intro starts with the asked name", () => {
  const intro = "สมเด็จพระเจ้าตากสินมหาราช หรือ สมเด็จพระเจ้ากรุงธนบุรี เป็นพระมหากษัตริย์";
  assert.equal(NKb.relevant("พระเจ้าตากสิน", "ตากสินมหาราช", intro), true);
});

test("an unrelated article does not fit", () => {
  assert.equal(NKb.relevant("วิธีทำแกงเขียวหวาน", "ฟุตบอลโลก", "ฟุตบอลโลกเป็นการแข่งขันฟุตบอลระดับนานาชาติ"), false);
});
