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
