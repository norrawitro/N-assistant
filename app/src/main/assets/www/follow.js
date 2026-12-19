/*
 * Follows the voice through a long answer in the LIVE button: which letter of the shown text is being spoken now.
 * The phone reports the place of each word when its voice supports it; otherwise the place is worked out from the
 * speaking speed, which is learned from earlier answers.
 *
 * NFollow.spoken(text)             -> { text, map }  what is spoken (no web addresses, single spaces); map[i] = place of
 *                                     spoken letter i in the shown text
 * NFollow.match(shown, said)       -> map or null when `said` is not the shown text
 * NFollow.tracker(len, rate, cps)  -> { start, word, at, finish } times are milliseconds
 */
(function (root) {
  "use strict";
  const CPS = 14;          // letters a second of a Thai voice at normal speed, until it has been measured
  const WORD_QUIET = 2500; // no word reported for this long: estimate again from the last known place

  function spoken(shown) {
    const s = String(shown || ""), map = [];
    let out = "", i = 0;
    while (i < s.length) {
      const url = /^https?:\/\/\S+/.exec(s.slice(i, i + 2000));
      if (url) { i += url[0].length; continue; }
      if (/\s/.test(s[i])) { if (out && !out.endsWith(" ")) { out += " "; map.push(i); } i++; continue; }
      out += s[i]; map.push(i); i++;
    }
    if (out.endsWith(" ")) { out = out.slice(0, -1); map.pop(); }
    return { text: out, map };
  }

  function match(shown, said) {
    const t = String(said || "").replace(/\s+/g, " ").trim();
    if (!t) return null;
    if (t === shown) return Array.from({ length: t.length }, (_, i) => i); // read aloud: web addresses are read too
    const s = spoken(shown);
    return s.text === t ? s.map : null;
  }

  function tracker(len, rate, cps) {
    const speed = (cps > 0 ? cps : CPS) * (rate > 0 ? rate : 1) / 1000;
    let t0 = 0, base = 0, baseAt = 0, words = false;
    return {
      start(now) { t0 = baseAt = now; },
      word(pos, now) { if (pos > 0) words = true; if (pos >= base) { base = pos; baseAt = now; } },
      at(now) {
        const quiet = now - baseAt - (words ? WORD_QUIET : 0);
        return Math.min(len - 1, Math.floor(base + Math.max(0, quiet) * speed));
      },
      /** The measured speed (letters a second at normal rate), or 0 when the text was too short to tell. */
      finish(now) {
        const sec = (now - t0) / 1000, v = len / sec / (rate > 0 ? rate : 1);
        return len >= 30 && sec > 0.5 && v >= 4 && v <= 40 ? v : 0;
      },
    };
  }

  const NFollow = { spoken, match, tracker, CPS };
  if (typeof module !== "undefined" && module.exports) module.exports = NFollow;
  else root.NFollow = NFollow;
})(typeof window !== "undefined" ? window : globalThis);
