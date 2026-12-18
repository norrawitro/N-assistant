/*
 * Thai calendar data that needs no internet: Buddhist holy days (วันพระ), the Thai lunar date of any day,
 * Thai public holidays (fixed and lunar), and estimated substitution days.
 * Pure functions, no page access, so they can be tested with Node.
 *
 * The lunar calendar follows the Thai lunisolar calendar as used by the python "holidays" library (MIT):
 * a lunar year starts on 1st waxing of month 1 (counted from 28 Nov 1913), months alternate 29/30 days,
 * an athikawan year (355 days) gives month 7 a 30th day, and an athikamat year (384 days) repeats month 8.
 * Year types come from the published 1914-2157 Thai lunar calendar tables. Dates outside that range return nothing.
 * Special holidays the cabinet announces each year (วันหยุดพิเศษ) cannot be computed; the user adds them on the page.
 */
(function (root) {
  "use strict";
  const ATHIKAWAN = new Set([1914, 1917, 1925, 1929, 1933, 1936, 1945, 1949, 1952, 1957, 1963, 1970, 1973, 1979, 1987, 1990,
    1997, 2000, 2006, 2009, 2016, 2020, 2025, 2032, 2035, 2041, 2046, 2052, 2055, 2058, 2067, 2071, 2076, 2083, 2086, 2092,
    2097, 2103, 2109, 2111, 2117, 2121, 2126, 2133, 2136, 2142, 2147, 2153]);
  const ATHIKAMAT = new Set([1915, 1918, 1920, 1923, 1926, 1928, 1931, 1934, 1937, 1939, 1942, 1944, 1947, 1950, 1953, 1956,
    1958, 1961, 1964, 1966, 1969, 1972, 1975, 1977, 1980, 1983, 1985, 1988, 1991, 1993, 1996, 1999, 2002, 2004, 2007, 2010,
    2012, 2015, 2018, 2021, 2023, 2026, 2029, 2031, 2034, 2037, 2040, 2043, 2045, 2048, 2050, 2053, 2056, 2059, 2062, 2064,
    2066, 2069, 2072, 2074, 2077, 2080, 2082, 2085, 2088, 2091, 2094, 2096, 2099, 2101, 2104, 2107, 2112, 2114, 2116, 2119,
    2122, 2124, 2127, 2130, 2132, 2135, 2138, 2141, 2144, 2146, 2149, 2151, 2154, 2157]);
  const FIRST = 1914, LAST = 2157;
  const DAY = 86400000;
  const EPOCH = Date.UTC(1913, 10, 28) / DAY; // day number of 1st waxing, month 1 of lunar year 1914

  // Day numbers (days since 1970-01-01) and "YYYY-MM-DD" keys, all in calendar dates (no time zone shifts).
  const dayNum = (y, m, d) => Date.UTC(y, m - 1, d) / DAY;
  const fromDate = dt => dayNum(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  const keyOf = n => new Date(n * DAY).toISOString().slice(0, 10);
  const parseKey = k => { const [y, m, d] = String(k).split("-").map(Number); return dayNum(y, m, d); };
  const weekday = n => new Date(n * DAY).getUTCDay(); // 0 = Sunday

  const yearType = y => ATHIKAMAT.has(y) ? "athikamat" : ATHIKAWAN.has(y) ? "athikawan" : "normal";
  const yearLen = y => ATHIKAMAT.has(y) ? 384 : ATHIKAWAN.has(y) ? 355 : 354;
  const startCache = new Map();
  function yearStart(y) { // day number of 1st waxing, month 1 of lunar year y (falls in Nov/Dec of y-1)
    if (y < FIRST || y > LAST + 1) return null;
    if (startCache.has(y)) return startCache.get(y);
    let n = EPOCH;
    for (let i = FIRST; i < y; i++) n += yearLen(i);
    startCache.set(y, n);
    return n;
  }
  // The months of lunar year y: [{ month, second, start, len }]; "second" marks the repeated month 8 (เดือน 8 หลัง).
  function monthsOf(y) {
    const s = yearStart(y); if (s == null || y > LAST) return [];
    const out = []; let n = s;
    for (let m = 1; m <= 12; m++) {
      let len = m % 2 ? 29 : 30;
      if (m === 7 && ATHIKAWAN.has(y)) len = 30;
      out.push({ month: m, second: false, start: n, len }); n += len;
      if (m === 8 && ATHIKAMAT.has(y)) { out.push({ month: 8, second: true, start: n, len: 30 }); n += 30; }
    }
    return out;
  }
  const MONTH_NAME = ["", "อ้าย", "ยี่", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
  // The Thai lunar date of a day: { year, month, second, waxing, day, len, text } or null outside 1914-2157.
  function lunar(n) {
    const g = new Date(n * DAY).getUTCFullYear();
    for (const y of [g, g + 1]) {
      const s = yearStart(y), e = yearStart(y + 1);
      if (s == null || e == null || y > LAST || n < s || n >= e) continue;
      const mo = monthsOf(y).find(m => n >= m.start && n < m.start + m.len);
      const i = n - mo.start + 1, waxing = i <= 15, day = waxing ? i : i - 15;
      const mname = mo.second ? "8 หลัง" : mo.month === 8 && ATHIKAMAT.has(y) ? "8 แรก" : MONTH_NAME[mo.month];
      return { year: y, month: mo.month, second: mo.second, waxing, day, len: mo.len,
        text: `${waxing ? "ขึ้น" : "แรม"} ${day} ค่ำ เดือน${/^\d/.test(mname) ? " " : ""}${mname}` };
    }
    return null;
  }
  // วันพระ: 8th and 15th waxing, 8th waning, and the last day of the month (14th waning in a 29-day month).
  function holyDay(n) {
    const l = lunar(n); if (!l) return null;
    const full = l.waxing ? l.day === 15 : l.day === l.len - 15;
    if (l.day === 8 || full) return { lunar: l, major: full };
    return null;
  }

  // Offsets from the lunar year start, per year type, as in the published calendar.
  const LUNAR_DAYS = [
    { key: "makha", name: "วันมาฆบูชา", off: { athikamat: 102, athikawan: 73, normal: 73 }, holiday: true },
    { key: "visakha", name: "วันวิสาขบูชา", off: { athikamat: 191, athikawan: 161, normal: 161 }, holiday: true },
    { key: "atthami", name: "วันอัฏฐมีบูชา", off: { athikamat: 199, athikawan: 169, normal: 169 }, holiday: false },
    { key: "asarnha", name: "วันอาสาฬหบูชา", off: { athikamat: 250, athikawan: 221, normal: 220 }, holiday: true },
    { key: "khaophansa", name: "วันเข้าพรรษา", off: { athikamat: 251, athikawan: 222, normal: 221 }, holiday: true },
    { key: "okphansa", name: "วันออกพรรษา", off: { athikamat: 339, athikawan: 310, normal: 309 }, holiday: false },
    { key: "loykrathong", name: "วันลอยกระทง", off: { athikamat: 368, athikawan: 339, normal: 338 }, holiday: false },
  ];
  const FIXED = [
    [1, 1, "วันขึ้นปีใหม่", true], [4, 6, "วันจักรี", true], [4, 13, "วันสงกรานต์", true], [4, 14, "วันสงกรานต์", true],
    [4, 15, "วันสงกรานต์", true], [5, 1, "วันแรงงานแห่งชาติ", true], [5, 4, "วันฉัตรมงคล", true],
    [6, 3, "วันเฉลิมพระชนมพรรษาสมเด็จพระราชินี", true], [7, 28, "วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว", true],
    [8, 12, "วันแม่แห่งชาติ", true], [10, 13, "วันนวมินทรมหาราช", true], [10, 23, "วันปิยมหาราช", true],
    [12, 5, "วันพ่อแห่งชาติ", true], [12, 10, "วันรัฐธรรมนูญ", true], [12, 31, "วันสิ้นปี", true],
    [2, 14, "วันวาเลนไทน์", false], [4, 1, "วันโกหก", false],
  ];
  // Every special day of Gregorian year g: [{ date, name, holiday, sub, lunar }], sorted by date.
  const yearCache = new Map();
  function daysOfYear(g) {
    if (yearCache.has(g)) return yearCache.get(g);
    const out = FIXED.map(([m, d, name, holiday]) => ({ n: dayNum(g, m, d), name, holiday }));
    const s = yearStart(g);
    if (s != null && g <= LAST) for (const L of LUNAR_DAYS) out.push({ n: s + L.off[yearType(g)], name: L.name, holiday: L.holiday, lunar: true, key: L.key });
    // A holiday on a Saturday or Sunday gets the next working day off (the usual rule; the cabinet may decide otherwise).
    const taken = new Set(out.filter(x => x.holiday).map(x => x.n));
    for (const h of out.filter(x => x.holiday).sort((a, b) => a.n - b.n)) {
      if (![0, 6].includes(weekday(h.n)) || h.name === "วันสิ้นปี") continue;
      let n = h.n + 1; while ([0, 6].includes(weekday(n)) || taken.has(n)) n++;
      taken.add(n); out.push({ n, name: `วันหยุดชดเชย${h.name}`, holiday: true, sub: true });
    }
    const res = out.filter(x => new Date(x.n * DAY).getUTCFullYear() === g)
      .sort((a, b) => a.n - b.n).map(x => ({ date: keyOf(x.n), name: x.name, holiday: x.holiday, sub: !!x.sub, lunar: !!x.lunar, key: x.key || "" }));
    yearCache.set(g, res);
    return res;
  }
  // Everything about one day: { date, lunar, holy, days: [special days] , holiday }; extra = the user's own days.
  function info(k, extra) {
    const n = typeof k === "number" ? k : parseKey(k), date = keyOf(n);
    const days = daysOfYear(new Date(n * DAY).getUTCFullYear()).filter(x => x.date === date)
      .concat((extra || []).filter(x => x.date === date));
    const holy = holyDay(n), l = lunar(n);
    return { date, lunar: l ? l.text : "", holy: !!holy, holyMajor: !!(holy && holy.major), days, holiday: days.some(x => x.holiday) };
  }
  // The next day (from k, inclusive) that matches: "holy" or "holiday"; returns info(...) with "in" = days away.
  function next(kind, k, extra) {
    const n0 = typeof k === "number" ? k : parseKey(k);
    for (let n = n0; n < n0 + 400; n++) {
      const i = info(n, extra);
      if (kind === "holy" ? i.holy : i.holiday) return Object.assign(i, { in: n - n0 });
    }
    return null;
  }

  const api = { yearType, yearStart, monthsOf, lunar, holyDay, daysOfYear, info, next, dayNum, fromDate, keyOf, parseKey, weekday };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NCal = api;
})(typeof window !== "undefined" ? window : globalThis);
