// index.html structure: a stray closing tag once pushed the chat card out of its page and onto every page.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/www/index.html"), "utf8")
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "");

test("every <div> and <section> in index.html is closed in order", () => {
  const stack = [];
  for (const m of html.matchAll(/<(\/?)(div|section)\b[^>]*>/gi)) {
    const line = html.slice(0, m.index).split("\n").length;
    if (!m[1]) { stack.push({ tag: m[2].toLowerCase(), line }); continue; }
    const top = stack.pop();
    assert.ok(top, `extra </${m[2]}> near line ${line}`);
    assert.equal(top.tag, m[2].toLowerCase(), `</${m[2]}> near line ${line} closes <${top.tag}> from line ${top.line}`);
  }
  assert.deepEqual(stack, [], "unclosed tags");
});

test("the chat composer is inside the chat page", () => {
  const chat = html.slice(html.indexOf('id="p-chat"'), html.indexOf('id="p-remind"'));
  assert.match(chat, /class="composer"/);
});

const raw = fs.readFileSync(path.join(__dirname, "../app/src/main/assets/www/index.html"), "utf8");
const js = ["app.js", "features.js"].map(f => fs.readFileSync(path.join(__dirname, "../app/src/main/assets/www/" + f), "utf8")).join("\n");

test("every id in index.html is used once", () => {
  const ids = [...raw.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  assert.deepEqual(dup, []);
});

test("every element the scripts look up by id exists in index.html", () => {
  const ids = new Set([...raw.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  const used = new Set([...js.matchAll(/\$\("([A-Za-z][\w-]*)"\)/g)].map(m => m[1]));
  // created by the scripts themselves
  for (const x of ["convoThinking", "convoThinkingText", "fixNotif", "fixAlarm", "fixMic"]) used.delete(x);
  const missing = [...used].filter(x => !ids.has(x));
  assert.deepEqual(missing, []);
});

test("scripts load in order: helpers, then app.js, then features.js", () => {
  const order = [...raw.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(order, ["kb.js", "faq.js", "bot.js", "cmds.js", "board.js", "cal.js", "follow.js", "readfile.js", "appinfo.js", "app.js", "features.js"]);
});
