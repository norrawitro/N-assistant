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

// Answer memory: a question asked again in other words gets the saved answer; a different question never does.
test("the same question in other words is recognised", () => {
  const same = [["ดวงอาทิตย์อยู่ห่างโลกเท่าไหร่", "ดวงอาทิตย์ห่างจากโลกเท่าไร"], ["กรุงเทพมีประชากรกี่คน", "ประชากรกรุงเทพมีกี่คน"],
    ["วัดพระแก้วตั้งอยู่ที่ไหน", "วัดพระแก้วอยู่ที่ไหน"], ["ไอน์สไตน์คือใคร", "ไอน์สไตน์เป็นใคร"], ["วิธีต้มไข่ลวก", "ต้มไข่ลวกยังไง"],
    ["แมวกินช็อกโกแลตได้ไหม", "แมวกินช็อกโกแลตได้มั้ย"], ["ประเทศไทยมีกี่จังหวัด", "เมืองไทยมีกี่จังหวัด"], ["ทำไมท้องฟ้าเป็นสีฟ้า", "ทำไมฟ้าถึงเป็นสีฟ้า"]];
  for (const [a, b] of same) assert.ok(NKb.sameQuestion(a, b) && NKb.sameQuestion(b, a), `${a} | ${b}`);
});

test("a question about something else is never matched", () => {
  const diff = [["ประเทศไทยมีกี่จังหวัด", "ประเทศลาวมีกี่จังหวัด"], ["แมวกินช็อกโกแลตได้ไหม", "หมากินช็อกโกแลตได้ไหม"],
    ["กรุงเทพมีประชากรกี่คน", "เชียงใหม่มีประชากรกี่คน"], ["ไอน์สไตน์คือใคร", "นิวตันคือใคร"], ["ปี 2020 ใครเป็นนายก", "ปี 2021 ใครเป็นนายก"],
    ["ดวงจันทร์ห่างจากโลกเท่าไร", "ดวงอาทิตย์ห่างจากโลกเท่าไร"], ["วิธีต้มไข่ลวก", "วิธีต้มไข่ต้ม"], ["ไข่ไก่มีโปรตีนเท่าไร", "ไข่เป็ดมีโปรตีนเท่าไร"]];
  for (const [a, b] of diff) assert.ok(!NKb.sameQuestion(a, b) && !NKb.sameQuestion(b, a), `${a} | ${b}`);
});
