// Thai lunar calendar, วันพระ and holidays (cal.js). Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../app/src/main/assets/www/cal.js");
const C = require("../app/src/main/assets/www/cmds.js");

const lunarDay = (y, key) => K.daysOfYear(y).find(x => x.key === key).date;

test("Buddhist holidays match the published dates 2023-2027", () => {
  const known = {
    2023: { makha: "2023-03-06", visakha: "2023-06-03", asarnha: "2023-08-01", khaophansa: "2023-08-02" },
    2024: { makha: "2024-02-24", visakha: "2024-05-22", asarnha: "2024-07-20", khaophansa: "2024-07-21" },
    2025: { makha: "2025-02-12", visakha: "2025-05-11", asarnha: "2025-07-10", loykrathong: "2025-11-05" },
    2026: { makha: "2026-03-03", visakha: "2026-05-31", asarnha: "2026-07-29", khaophansa: "2026-07-30" },
    2027: { makha: "2027-02-21" },
  };
  for (const [y, days] of Object.entries(known)) for (const [k, d] of Object.entries(days)) assert.equal(lunarDay(+y, k), d, `${k} ${y}`);
});

test("วันพระ: 8th and 15th waxing, 8th waning and the last day of the month", () => {
  const holy = [];
  for (let n = K.dayNum(2026, 12, 1); n < K.dayNum(2027, 1, 1); n++) if (K.holyDay(n)) holy.push(K.keyOf(n));
  assert.deepEqual(holy, ["2026-12-02", "2026-12-09", "2026-12-17", "2026-12-24"]);
  assert.equal(K.info("2026-12-09").lunar, "แรม 15 ค่ำ เดือน 12");
  assert.equal(K.info("2026-12-17").lunar, "ขึ้น 8 ค่ำ เดือนอ้าย");
  // every lunar month has exactly 4 holy days
  for (const m of K.monthsOf(2026)) {
    let c = 0; for (let n = m.start; n < m.start + m.len; n++) if (K.holyDay(n)) c++;
    assert.equal(c, 4, JSON.stringify(m));
  }
});

test("holidays, with a substitution day for a weekend holiday", () => {
  const i = K.info("2026-12-05");
  assert.ok(i.holiday && i.days.some(d => d.name === "วันพ่อแห่งชาติ"));
  assert.ok(K.info("2026-12-07").days.some(d => d.sub && d.name.includes("วันพ่อ")), "Monday after Saturday 5 Dec");
  assert.ok(!K.info("2026-12-08").holiday);
  assert.ok(K.info("2026-12-13", [{ date: "2026-12-13", name: "วันเกิดแม่", holiday: false, mine: true }]).days.some(d => d.mine));
});

test("calendar questions in Thai", () => {
  const now = new Date(2026, 11, 7);
  assert.deepEqual(C.calendar("วันพระถัดไปวันไหน", now), { type: "calendar", ask: "nextHoly", day: 0 });
  assert.deepEqual(C.calendar("พรุ่งนี้วันพระไหม", now), { type: "calendar", ask: "isHoly", day: 1 });
  assert.deepEqual(C.calendar("วันหยุดถัดไปวันไหน", now), { type: "calendar", ask: "nextHoliday", day: 0 });
  assert.equal(C.calendar("วันนี้ขึ้นกี่ค่ำ", now).ask, "lunar");
  assert.deepEqual(C.calendar("วันมาฆบูชาปีนี้วันไหน", now), { type: "calendar", ask: "when", name: "มาฆบูชา", day: 0 });
  assert.equal(C.calendar("วันหยุดเดือนนี้มีอะไรบ้าง", now).ask, "monthHolidays");
  assert.equal(C.calendar("ไปวัดวันพระ", now), null);
  assert.equal(C.parse("อากาศที่เชียงใหม่พรุ่งนี้เป็นยังไง").type, "weather");
});
