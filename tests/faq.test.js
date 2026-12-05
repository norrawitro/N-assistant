// Built-in FAQ: every entry has questions and an answer.
const test = require("node:test");
const assert = require("node:assert/strict");
const FAQ = require("../app/src/main/assets/www/faq.js");

test("every FAQ entry has at least one question and a non-empty answer", () => {
  assert.ok(Array.isArray(FAQ) && FAQ.length > 0);
  for (const e of FAQ) {
    assert.ok(Array.isArray(e.q) && e.q.length > 0, "questions");
    assert.ok(e.q.every(q => typeof q === "string" && q.trim()), "question text");
    assert.ok(typeof e.a === "string" && e.a.trim().length > 0, "answer");
  }
});

test("no question appears in two entries", () => {
  const seen = new Map();
  FAQ.forEach((e, i) => e.q.forEach(q => {
    assert.ok(!seen.has(q), `"${q}" is in entries ${seen.get(q)} and ${i}`);
    seen.set(q, i);
  }));
});
