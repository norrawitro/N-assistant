/*
 * File reading ("อ่านไฟล์เสียง"): helpers for loading a text file into the read-aloud tab.
 * NRead.cleanForTts(text) — markdown/plain text -> natural Thai for the phone's TTS
 * NRead.fileTitle(name)   — the file name without its extension
 */
(function (root) {
  "use strict";

  /** Markdown is markup, not speech: strip the symbols, keep every word. */
  function cleanForTts(text) {
    return String(text || "")
      .replace(/\r/g, "")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "") // headings: drop the #, keep the title
      .replace(/^\s*>\s?/gm, "") // blockquotes
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links: keep the label
      .replace(/[*_`~]+/g, "") // emphasis markers
      .replace(/^\s*\d+\.\s+/gm, "") // numbered list markers
      .replace(/^\s*[-•]\s+/gm, "") // bullet markers
      .replace(/\|/g, " ") // table pipes
      .replace(/·/g, ",")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function fileTitle(name) {
    return String(name || "").replace(/\.(md|markdown|txt|csv)$/i, "").trim() || "ไฟล์ข้อความ";
  }

  const NRead = { cleanForTts, fileTitle };
  if (typeof module !== "undefined" && module.exports) module.exports = NRead;
  else root.NRead = NRead;
})(typeof window !== "undefined" ? window : globalThis);
