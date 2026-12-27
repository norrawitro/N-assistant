// A stand-in for Ollama, for the emulator test (tests/e2e/smoke.js). No AI: fixed answers.
// Serves /api/tags, /api/chat (plain and streaming; translation and picture questions get their own fixed
// answers), /api/embed, /api/pull, /api/delete. PORT env, default 11500.
// Every request is appended to requests.log next to this file.
const http = require("http"), fs = require("fs"), path = require("path");
const LOG = path.join(__dirname, "requests.log");
const models = new Set(["mock-a:latest", "mock-b:latest"]);
const log = o => fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n");

/** A deterministic small vector from the text, so similar words give similar vectors. */
function vec(text) {
  const v = new Array(16).fill(0);
  for (const ch of String(text)) v[ch.codePointAt(0) % 16] += 1;
  return v;
}

http.createServer((req, res) => {
  let body = "";
  req.on("data", d => body += d);
  req.on("end", () => {
    let j = {}; try { j = JSON.parse(body || "{}"); } catch {}
    const json = (o, code = 200) => { res.statusCode = code; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    if (req.method === "GET" && req.url === "/api/tags") {
      return json({ models: [...models].map(name => ({ name, size: 2.5e9 })) });
    }
    if (req.method === "POST" && req.url === "/api/embed") {
      const input = Array.isArray(j.input) ? j.input : [j.input];
      log({ path: "/api/embed", model: j.model, n: input.length });
      return json({ embeddings: input.map(vec) });
    }
    if (req.method === "POST" && req.url === "/api/pull") {
      log({ path: "/api/pull", model: j.model || j.name });
      models.add(String(j.model || j.name));
      return setTimeout(() => json({ status: "success" }), 800);
    }
    if (req.method === "DELETE" && req.url === "/api/delete") {
      log({ path: "/api/delete", model: j.model || j.name });
      models.delete(String(j.model || j.name));
      return json({});
    }
    if (req.method === "POST" && req.url === "/api/chat") {
      const content = (j.messages && j.messages[0] && j.messages[0].content) || "";
      const images = (j.messages && j.messages[0] && j.messages[0].images) || [];
      log({ path: "/api/chat", model: j.model, stream: !!j.stream, head: content.slice(0, 200), tail: content.slice(-300), images: images.length, web: (content.match(/แอปค้นเรื่อง[^\n]*|ข้อมูลจากวิกิพีเดีย เรื่อง[^\n]*/) || [""])[0].slice(0, 200) });
      const weekly = content.includes("สรุปสัปดาห์นี้");
      const text = images.length ? "ภาพทดสอบ: แมวสีส้มนั่งบนโต๊ะ"
        : content.startsWith("Translate the following") ? "สวัสดี คุณสบายดีไหม (แปลทดสอบ)"
        : weekly ? "สรุปทดสอบ สัปดาห์นี้ทำได้ดี" : JSON.stringify({ reply: "คำตอบทดสอบแบบทยอยส่งจาก " + j.model, reminders: [], open: "" });
      if (!j.stream) return setTimeout(() => json({ message: { role: "assistant", content: text }, done: true, eval_count: 42 }), 1200);
      res.setHeader("content-type", "application/x-ndjson");
      const parts = [], n = 5;
      for (let i = 0; i < n; i++) parts.push(text.slice(Math.floor(i * text.length / n), Math.floor((i + 1) * text.length / n)));
      let i = 0;
      const tick = setInterval(() => {
        if (i < parts.length) { res.write(JSON.stringify({ message: { role: "assistant", content: parts[i++] }, done: false }) + "\n"); return; }
        clearInterval(tick);
        res.end(JSON.stringify({ message: { role: "assistant", content: "" }, done: true, eval_count: 42 }) + "\n");
      }, 700);
      return;
    }
    // A stand-in agent board for the call-mode check: only under /mockboard, so the plain base answers 404
    // like a server that has no board.
    if (req.method === "GET" && req.url.startsWith("/mockboard/agentchat/api")) {
      json({ messages: [{ id: 1, sender: "agent", text: "ทดสอบกระดาน" }] });
      return;
    }
    json({ error: "not found" }, 404);
  });
}).listen(+(process.env.PORT || 11500), "127.0.0.1", () => console.log("mock ollama ready on " + (process.env.PORT || 11500)));
