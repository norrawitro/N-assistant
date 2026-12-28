
## 2026-11-16: Live voice mode, round 1 (no AI)

Request: owner order relayed by Manager on 2026-11-16: "สร้างได้เลย release ได้เลย". The owner had earlier given this session standing permission to merge.

### What was built
- **Home is now "Live":** a big round switch in the middle turns Live on and off.
  - While Live is on, the app listens in Thai with the phone's own speech recognizer (`SpeechRecognizer`, th-TH).
  - It then says back exactly what it heard with the phone's own text-to-speech (`TextToSpeech`, Thai), then listens again.
  - There is no AI in this round.
- **Conversation log** at the bottom of the screen:
  - each entry shows what was heard and what was answered, with the date and time;
  - it scrolls back through earlier entries, keeps the last 300, and has a clear button;
  - it is stored only on the phone (WebView localStorage) and is never uploaded.
- **Menu button** (top left): every earlier feature is still here, unchanged: เช้า, เย็น, ผู้ช่วย, เตือน, ประวัติ, ตั้งค่า. The old tab bar is still in the code, only hidden. No old code was removed.
- **Settings button** (top right): opens ตั้งค่า, where the existing "ตรวจหาอัปเดต" and "อัปเดตเลย" (GitHub Release) buttons are.
- **Dark theme always** (owner rule 2026-11-16): the page and the Android window theme are dark, whatever the phone setting.

### Limits and choices
- **On screen only:** Live runs only while the app is on screen. It turns itself off when the app goes to the background, so the microphone is never left open there. A background microphone would need a foreground service of type microphone, which this round does not include.
- **Permissions:** the microphone is asked for the first time Live is switched on. The manifest gains `RECORD_AUDIO`, plus `<queries>` so Android 11+ can find the phone's recognizer and TTS engine.
- **Silence and errors:**
  - silence or no match: the app keeps listening;
  - other errors: it retries with growing delays, and after 6 errors in a row it turns Live off and says why (no internet, no Thai speech data, code).
- **Thai voice missing:** if the phone has no Thai TTS voice, a message says where to install it.
- **Privacy:** no keys or personal data are in the code. Depending on the phone, its speech recognizer may use the phone maker's or Google's online service. That is the phone's own system, not this app.

### Checks
- Browser test with a mock bridge, 400 px wide:
  - Live opens as the home view with the dark background, and the old tab bar is hidden.
  - Switching on shows "กำลังฟัง"; a heard and a spoken entry appear in the log with times; switching off works.
  - The log survives a reload.
  - The menu lists every old section and opens it; the settings button opens ตั้งค่า, with the update check button working.
  - No script errors (only the blocked web fonts) and no sideways scrolling.
- Java compiles in CI.
- Not tested on a real phone: microphone, Thai recognition and the Thai voice.

## 2026-11-16: Live round 2, the AI decides how to react

Request: owner order relayed by Manager on 2026-11-16, after the owner tested v1.0.7 on the phone (hearing works, speaking works). The AI should take what was said, work out what it means and decide how to react: answer by voice, or do something in the app such as set a reminder. It uses the AI already chosen in Settings (Claude API key, or local Ollama through Termux). Build, then release.

### What was built
- **Mode switch on the Live screen:**
  - "ตอบด้วย AI" is the default.
  - "พูดซ้ำ (ทดสอบ)" keeps round 1 exactly as it was.
  - The choice is remembered on the phone.
- **AI mode, step by step:**
  1. The phone's recognizer hears Thai. The microphone then stays closed while the AI thinks, so it does not hear itself or the room.
  2. The page builds a job with the existing `buildJob` (same provider, model, key and Ollama URL as the assistant chat) and runs it through the existing background `AiService`.
  3. The AI answers in JSON:
     - `reply`: short spoken Thai, without markdown or emoji;
     - `reminders`: the same shape as the assistant chat; these are set with the existing `addReminder`;
     - `open`: a page to open when asked, such as "remind" or "settings".
  4. The reply is spoken with the phone's TTS, written in the conversation log, and Live listens again.
- **Waiting:** the screen shows "กำลังคิด… N วินาที" and, for local AI, "AI ในเครื่องอาจใช้ 1–3 นาที". The switch pulses slowly while thinking.
- **Never silent:**
  - **No Claude key:** the app says so.
  - **AI error:** the app says "ติดต่อ AI ไม่ได้" with the reason, plus "ตรวจว่าเปิด Ollama ใน Termux อยู่" for local AI.
  - **No answer within 5 minutes:** the app says that too.
  - These messages are spoken (web addresses are left out of speech) and also written in the log as "แจ้ง".
- **When the app is not on screen:** if Live is off, a late answer is ignored. If the app is not on screen when the answer arrives, the existing notification shows it and opens Live.

### Checks
- Browser test with a mock bridge and mock AI jobs:
  - AI mode is the default.
  - The thinking status counts seconds.
  - A local-AI (ollama) job is sent with the JSON schema.
  - "เตือนฉันพรุ่งนี้แปดโมงให้ส่งรายงาน" gives a spoken reply and sets the reminder for 2026-11-17 08:00.
  - A connection error is spoken without the URL.
  - "เปิดหน้าเตือน" opens the reminders page.
  - Switching to echo mode works. The round-1 test still passes.
  - No errors and no sideways scrolling.
- Java compiles in CI.
- Not tested: a real AI answer from Ollama or Claude on the phone.

## 2026-11-16 (later): any AI provider, and Termux started by the app

Request: relayed by Manager. The owner approved adding all the options discussed:
- the app starts Ollama in Termux by itself, and explains the one-time setup in simple Thai;
- Settings can use any common AI provider (provider, Base URL, API key, model), with Claude and Ollama still working;
- the AI-on-this-phone option stays.

### What was built
- **Provider "ผู้ให้บริการอื่น"** (OpenAI-compatible `/chat/completions`):
  - **Presets** that fill the Base URL: OpenAI, Google Gemini, Groq, OpenRouter, DeepSeek, Mistral, Together AI, or a custom address.
  - **Fields:** Base URL, API key and model. The key is stored in localStorage on the phone only, under its own name, and is not in the exported settings.
  - **AiService** accepts this format over https only, and reads `choices[0].message.content`.
  - **JSON answers** are asked for in the prompt instead of `response_format`, because not every provider supports `response_format`.
  - Claude and Ollama are unchanged.
- **Termux starts Ollama by itself** (`TermuxOllama`, Termux `RUN_COMMAND`):
  - It runs `bash -c "termux-wake-lock; pgrep -x ollama || nohup ollama serve &"` in the background.
  - **When it runs:** when a local AI job cannot connect, `AiService` asks Termux to start Ollama, waits up to 30 s, and sends the request again. This covers Live, chat, the morning plan and the plan prepared before waking.
  - **When it cannot:** if Termux is missing, the permission is missing, or Ollama never comes up, the error says which and points to the steps.
- **Settings → AI ในเครื่อง → "ให้แอปเปิด Ollama ใน Termux ให้เอง":**
  - A status line, plus 5 steps in Thai. Steps already done turn green.
  - Buttons: "ขอสิทธิ์สั่ง Termux", "เปิดแอป Termux" and "เปิด Ollama ตอนนี้". The last one tests and waits up to 30 s.
  - Manifest: `com.termux.permission.RUN_COMMAND`, and a `<queries>` entry for the `com.termux` package.
- **Live screen:** it names the AI in use, for example "Groq llama-3.3-70b-versatile". The "1–3 นาที" hint now shows for local AI only.

### Checks
- Browser test with a mock bridge:
  - the Termux status before and after permission;
  - "เปิด Ollama ตอนนี้" waiting until Ollama answers;
  - the provider switch and its boxes, and the Groq preset filling the URL;
  - a Live job sent as format openai to `.../chat/completions` with a Bearer key;
  - the key absent from saved settings;
  - a missing URL spoken clearly.
  - No errors and no sideways scrolling. The earlier Live tests pass.
- Java compiles in CI.
- Not tested on a phone:
  - Termux RUN_COMMAND starting Ollama;
  - a real answer from any provider.

## 2026-11-16 (later): talking through a Markdown file on GitHub

Request: item 4, relayed by Manager ("ใส่ไปด้วยเลย"). A new AI choice in Settings.
- The app writes what the owner said into an MD file on GitHub.
- An outside AI reads the newest entry and writes its answer into the same file.
- The app reads the answer and speaks it.
- Slow answers (10 s to over 1 min) are acceptable.
- Settings: repo, file path and token, kept on the phone.
- The content must be encrypted, because the repo may be public.
- The answering AI is not chosen yet, so the file format must be clear in the README.

### What was built
- **Provider "คุยผ่านไฟล์ MD บน GitHub"**, with these settings:
  - repo and file path (default `chat/n-assistant.md`);
  - GitHub token;
  - encryption key, with "สร้างกุญแจใหม่" (32 random characters) and "แสดงกุญแจ" buttons.
  - The token and key are stored in localStorage on the phone only. They are not in settings, exports or the repo.
- **`GithubMdChannel`**, run by `AiService` like any other AI job:
  1. Appends `## Q <id>` with metadata and an encrypted one-line body through the GitHub contents API. It creates the file with a short header if it does not exist, and retries once on a write conflict.
  2. Polls the file every 5 s for up to 5 min for `## A <id>`.
  3. Decrypts the answer.
  - Unencrypted answers are rejected.
  - Clear Thai errors cover: bad token (401), no write permission (403), repo not found (404), no internet, wrong key, no answer in 5 min.
- **Encryption:** OpenSSL AES-256-CBC + PBKDF2-SHA256 at 200000 iterations, "Salted__" header, base64 on one line. This is the same as NRW `chat.sh` and the GPS-Tracker status link, which was verified with OpenSSL 3.0.13.
- **What is sent:**
  - Live sends only what was said (`kind: live`).
  - Other features send their full prompt.
  - The answer can be plain text or the same JSON as Live (`reply`, `reminders`, `open`).
- **README:** a section "ช่องทางคุยผ่านไฟล์ MD บน GitHub" defines the format (v1) for whichever AI answers later.
- **Live:** shows "รอ AI ภายนอกตอบในไฟล์ MD (10 วินาที–1 นาทีขึ้นไป)" while waiting. The page's own timeout is 6.5 min, so the channel's 5-minute message arrives first.

### Checks
- The answer-section parser was tested in Java against a sample file: it finds the answer with its id, ignores metadata lines, and does not match a question that has no answer.
- Browser test with a mock bridge:
  - settings box with the default path;
  - key generation;
  - the Live status text;
  - a job sent with format githubmd, the repo, path and spoken text;
  - the answer spoken;
  - no secrets in the saved settings.
  - No errors and no sideways scrolling. The earlier tests still pass.
- Java compiles in CI.
- Not tested:
  - against a real repo (no token here);
  - with a real answering AI;
  - on the phone.

## 2026-11-16 (later): a clear way back to the Live home screen

The owner said there was no button to go back to the home screen after leaving Live; the only way was the menu.
- **Android Back:** it now closes the menu if it is open, and otherwise returns to Live from any page. On Live, Back leaves the app as before.
- **Page title:** on other pages the title shows "‹ <page>". Tapping it returns to Live.
- **Checks:** browser test of Back on Live (not handled), Back from Settings (returns to Live), tapping the title from Reminders (returns to Live), and Back with the menu open (closes it). No errors.

Owner phone notes from the same session:
- Play Protect blocked v1.0.12 at first; the owner went ahead and installed it.
- The Termux "Run commands" permission does not appear for this app. The Termux build seems to be the Play Store one (its welcome text points to doc.termux.com). So for now Ollama is started by hand in Termux, and it was already running.

## 2026-11-16 (later): the "ล้าง" button did nothing

**Report:** the owner said the clear button under the conversation log did not clear anything.

**Cause:** the WebView had no `WebChromeClient`. Without one, Android shows nothing for the page's `confirm()` and returns false at once, so "ล้างบันทึกการสนทนาทั้งหมด?" was always treated as "no". The same bug hit "สร้างกุญแจใหม่", which also asks first when a key already exists.

**Fix:** a `WebChromeClient` that shows `confirm()` and `alert()` as Android dialogs, with "ตกลง" and "ยกเลิก" buttons. They are dark, like the app theme.

**Checks:** the Java compiles in CI. The dialog itself shows only on the phone; it cannot be seen in the browser test.

**Note:** GPS-Tracker has the same gap. Its "ลบ token และกุญแจ" button uses `confirm()` too. It is not fixed yet; it is left for that app's next change.

## 2026-11-16 (later): turning Live off no longer throws the answer away

**Owner's point:** Live is only the voice way in and out. The thinking belongs to the conversation log. After Live is turned off, the phone is still thinking, and the answer should land in the log.

**Before:** turning Live off cleared the waiting job, so a late answer was silently dropped. The local AI cannot be stopped mid-answer, so the work was wasted.

**Now:**
- **While the AI works:** the conversation log shows a "ตอบ · กำลังคิด… N วินาที" row, whether Live is on or off.
- **When the answer arrives:**
  - it is always written in the log, and any reminders or page requests are applied;
  - it is spoken only if Live is still on.
- **Late answers:**
  - an answer that arrives after the 5-minute "no answer" message is ignored, so the log does not get it twice;
  - an answer to a question from before the app was reopened is still logged.

**Checks:** browser test with a mock bridge.
- Thinking row shown, and still shown after Live is switched off.
- The late answer is logged and not spoken, and the thinking row is removed.
- The earlier tests still pass with no errors.

## 2026-11-17: say clearly when Termux cannot be commanded

**Request:** relayed by Manager. Continue what is left without waiting for the owner. Both items Manager listed were already released:
- the Live-off answer: v1.0.18;
- the MD-on-GitHub channel: v1.0.12.

**What remained:** on the owner's phone, "ขอสิทธิ์สั่ง Termux" did nothing. That Termux build does not offer the `RUN_COMMAND` permission to other apps, so Android shows no prompt, and the permission is missing from the app's settings.

**Fix:**
- **Detecting the case:** the app checks whether Android knows the permission at all (`getPermissionInfo`).
- **When it does not, Settings:**
  - say that this Termux, probably the Play Store one, does not allow other apps to give it commands;
  - say to start `termux-wake-lock; ollama serve` by hand;
  - say that switching to Termux from F-Droid or GitHub enables auto-start;
  - hide the permission and start buttons.
- **The permission button itself** now explains this instead of staying silent.

**Checks:** a browser test with a mock bridge shows the message and the hidden buttons. CI compiles the Java.

**Not tested** on the phone.

## 2026-11-17: a quick rule-based bot in front of the AI

**Owner's request:** a bot that is always there and answers at once with plain logic. Simple questions get an instant answer; complex ones go to the AI. While the AI works on its first answer, the bot keeps talking with the owner and can ask for more information.

### What was built
- **`bot.js` (new, rules only, no AI).** It answers at once:
  - **Time and date:** "กี่โมง", "วันนี้วันอะไร", "พรุ่งนี้วันอะไร".
  - **Reminders:** it reads Thai times ("8 โมง", "แปดโมง", "บ่าย 3", "2 ทุ่มครึ่ง", "14:45", "อีก 20 นาที"), days (วันนี้, พรุ่งนี้, มะรืน) and repeats (ทุกวัน, ทุกสัปดาห์, จันทร์ถึงศุกร์).
    - If the time or the subject is missing, the bot asks for it ("ให้เตือนกี่โมง", "ให้เตือนเรื่องอะไร") and uses the next thing said. "ยกเลิก" drops it.
    - A reminder sentence that needs thought ("ควร…", "ตอนไหนดี", "แนะนำ…") goes to the AI instead.
  - **Other instant answers:** list the next reminders, open a page, small sums ("12 คูณ 4"), greetings and thanks, "ทำอะไรได้บ้าง", "ได้ยินไหม".
  - **Control:** "หยุด" turns Live off. While the AI is busy, "เสร็จหรือยัง" gives the elapsed time and "ยกเลิก" drops the AI question.
  - Anything else returns null and goes to the AI.
- **Live flow (page):**
  - The bot is tried first. If it has no rule, the question goes to the AI and the bot says so at once.
  - **The microphone stays open while the AI thinks.** Before, it was closed until the AI answered.
  - Simple questions asked meanwhile are answered by the bot.
  - Other things said meanwhile are kept as extra information. After the first AI answer they are sent to the AI as the next question, with the first answer in the history.
  - When the AI answer arrives it is spoken, even if the app was listening at that moment.
- **Voice loop (`LiveVoice`):**
  - Speaking can now start at any time. It stops the recognizer first, so the app does not hear itself, and queues behind speech still in progress.
  - Listening resumes when all speech has finished.
  - If the page does not answer within 4 s, listening resumes anyway.
- **Conversation log:** entries are labelled "บอทตอบทันที" or "AI ตอบ". The thinking row shows how many extra messages are waiting.
- **AI prompt:** the history now holds only the person and the AI. The bot's instant answers are left out, which keeps the prompt short.
- **Mode button:** renamed "บอท + AI". "พูดซ้ำ (ทดสอบ)" is unchanged.

### Checks
- **Bot rules:** 34 cases in Node, all pass:
  - times, days and repeats;
  - missing time, then answered;
  - missing subject, then answered;
  - cancel, sums, pages;
  - sentences that must go to the AI.
- **Browser test with a mock bridge:** all of these work, with no errors and no sideways scrolling.
  - an instant answer with no AI job;
  - a reminder in two turns;
  - a complex question sent to the AI;
  - the status line while listening;
  - a bot answer while the AI is busy;
  - extra information queued, then sent as a follow-up with the first answer in its history;
  - cancel and stop.
- **Earlier tests:** three had to be changed, because they used "สวัสดี" and "วันนี้วันอะไร", which the bot now answers itself. With AI-type sentences they pass.
- **Not tested on the phone:** hearing while the AI thinks, and speaking the AI answer in the middle of listening.
- **Not released.** The owner stopped the last merge, so this stays on the branch (PR #9) until they say to release.

## 2026-11-17 (later): notes in the quick bot

**Owner's request:** make the answering algorithm smarter: it should take notes and be able to say what has been noted.

### What was built (no AI needed)
- **Saying "จดว่า…", "จดบันทึกว่า…", "บันทึกว่า…", "จำไว้ว่า…" or "ช่วยจดไว้หน่อยว่า…"** saves a note. The bot answers "จดแล้วครับ …".
  - **No text after it** ("จดบันทึกหน่อย"): the bot asks "จะให้จดว่าอะไรครับ" and saves the next thing said. "ยกเลิก" drops it.
- **Saying "มีอะไรจดไว้บ้าง", "จดอะไรไว้บ้าง" or "อ่านบันทึก"** makes the bot say how many notes there are, then read the latest 5.
- **Saying "หาบันทึกเรื่อง…", "มีบันทึกเรื่อง…ไหม" or "เคยจดเรื่อง…ไว้ไหม"** searches the notes. The bot reads up to 3 matches, with when each was noted. If nothing matches, it says so.
- **Saying "ลบบันทึกล่าสุด"** removes the newest note.
- **Live screen card "สิ่งที่จดไว้":**
  - a text box to type a note;
  - the list of notes, newest first, each with its time and a × button to delete it (asks first).
- **Storage:** notes live with the other app data on the phone. They are included in the JSON backup, in its import (merged, no duplicates), and in the Markdown export.
- **AI:** the latest 15 notes go into the AI prompt, so the AI can use them when they are relevant.
- **"ทำอะไรได้บ้าง":** the answer now mentions notes.

### Checks
- **Bot rules (Node):** 21 note cases pass, including cases that must still go elsewhere: "บันทึกวันนี้เป็นอย่างไรบ้าง" goes to the AI, and reminders still go to reminders. The earlier 34 cases still pass.
- **Browser test with a mock bridge:**
  - notes saved by voice, including the two-step ask and answer;
  - list, search with a match, search with no match;
  - delete the latest note;
  - type a note, delete one from the list;
  - notes present in the AI prompt and in the JSON export;
  - notes still there after a reload.
  - No errors and no sideways scrolling. The earlier bot and AI test still passes.
- **Not tested** on the phone.

## 2026-11-17 (later): close matches ("คำใกล้เคียง")

**Owner's request:** if a sentence holds the words the bot knows, but in another order or with other words ("จดอะไรบ้าง", "บันทึกอะไรใว้"), link it to the real command. Then say "ถ้าหมายถึง … ก็คือ (the real answer)".

### What was built (bot.js, still no AI)
- **Normalizing first:** common misspellings and variants are fixed before any rule runs: ใว้→ไว้, ใหม→ไหม (at the end of a question), มั้ย/มั๊ย→ไหม, โน๊ต→โน้ต, and a few typos.
- **Close-match layer:** it runs after the exact rules and before the AI.
  - **Word groups.** Each group stands for one idea:
    - note: จด, บันทึก, โน้ต, เมโม;
    - what: อะไร, เรื่องไหน;
    - all: บ้าง, ทั้งหมด, รายการ;
    - show: ดู, อ่าน, ทวน, เช็ค, บอก, ฟัง;
    - find: หา, ค้น, มี…ไหม, เคย;
    - about: เรื่อง, เกี่ยวกับ;
    - delete: ลบ, ทิ้ง;
    - last: ล่าสุด, เมื่อกี้;
    - reminder: เตือน, อลาร์ม, นัด;
    - time;
    - date.
  - **Order does not matter.** An intent fires when the sentence holds the ideas it needs:
    - note + (what / all / show) → list notes;
    - note + (about / find) + a subject → search notes;
    - note + delete → delete the latest;
    - reminder + (what / all / show) without a time → list reminders;
    - time or date words → say the time or the date.
  - **The bot names what it understood.** A close match is answered as `ถ้าหมายถึง "<the real command>" ก็คือ <answer>`.
  - **Guard:** long sentences (over 45 characters) and thinking words skip this layer and go to the AI. Thinking words are ควร, ยังไง, อย่างไร, สรุป, แนะนำ, ตอนไหน and similar.
- **Exact rule fixed:** "มีโน้ตแอร์ไหม" (a subject plus ไหม) is now a search, not the whole list.

### Checks
- Node: 21 close-match cases pass:
  - the owner's examples;
  - other word orders;
  - searches by subject;
  - delete;
  - reminders, time and date;
  - four sentences that must still go to the AI.
- The earlier 34 bot cases and 21 note cases still pass.
- Browser test with a mock bridge: close matches are spoken with the "ถ้าหมายถึง" prefix, an exact command has no prefix, and a thinking question still goes to the AI. No errors.
- Not tested on the phone.

## 2026-11-17 (later): one place for everything, no duplicate notes store

**Owner:** the separate "สิ่งที่จดไว้" store duplicated what the app already had. They asked me to find what exists and connect Live to it, and approved the proposal.

### What changed
- **Separate notes store removed.** What Live writes now goes into each day's existing fields:
  - "จดว่า…" goes to evening "อัปเดตวันนี้";
  - "จดว่าพรุ่งนี้ต้อง…" goes to evening "ยกไปพรุ่งนี้", and the next morning plan already reads it;
  - "วันนี้มีงาน…" or "งานวันนี้…" goes to morning "งานวันนี้";
  - a sentence with a time is still a reminder.
  - Each written line starts with "• ". The bot says which field it used.
- **"มีอะไรจดไว้บ้าง" (and close matches)** reads today's tasks, update and carry-over, plus the next two reminders.
- **"หาบันทึกเรื่อง…"** searches every day's tasks, worries, updates, wins and carry-overs, newest first, and says the day and the field.
- **"ลบบันทึกล่าสุด"** removes the last line Live wrote, or else the last line of today's update.
- **"ขอแผนวันนี้" / "วางแผนวันนี้"** starts the existing morning AI plan.
- **The typed assistant chat is merged into the Live conversation.**
  - A text box under the log takes typed questions and commands. They go through the same bot, then the AI, and are labelled "พิมพ์". They are spoken only when Live is on.
  - The menu item "ผู้ช่วย" became "พิมพ์คุยกับผู้ช่วย" and focuses that box.
  - The old chat page and its code are kept, only unreachable from the menu.
- **Migration, once, on start:**
  - notes from v1.0.23-1.0.25 move into the "อัปเดตวันนี้" of the day each was written, and the old store is removed;
  - old chat messages are copied into the Live log in time order.
  - A v1.0.23-1.0.25 JSON backup with `notes` is migrated the same way when imported.
- **AI prompt:** it now holds today's tasks, update and carry-over instead of the notes list.
- **Notes removed elsewhere:** the export no longer has a separate notes list, because notes are inside the days.

### Checks
- Node: all bot cases pass (34 + 27 + 21), including the new "วันนี้มีงาน…", "วันนี้มีงานอะไรบ้าง" and "ขอแผนวันนี้", and a trip-planning sentence that must still go to the AI.
- Browser test with a mock bridge:
  - old notes and old chat migrated;
  - voice notes landing in the right fields, which are visible on the evening page;
  - read back, search across days, delete the last line;
  - the plan request starting the brief job;
  - the menu focusing the typing box;
  - a typed question answered by the bot, and another sent to the AI with today's log in the prompt.
  - No errors and no sideways scrolling. The earlier Live tests pass.
- Not tested on the phone.

## 2026-11-17 (later): knowledge base ("คลังความรู้")

**Owner:** connect the system to a knowledge base, perhaps as files about different subjects, so that anything asked can be answered.

### What was built
- **`kb.js` (new, no AI):** splits each file into pieces of about one paragraph, under its nearest Markdown heading.
  - **Search** compares overlapping letter pairs (bigrams), so it works on Thai text without spaces. Rarer pairs count more.
  - Question and polite words are removed first, and a few words that mean the same are unified (กิน/ทาน, รถยนต์/รถ, โทรศัพท์/เบอร์, คุณแม่/แม่).
  - Each result has a "cover" (the share of the question found) and a score.
  - `bestLines` picks the line(s) of a piece that answer best, for a short spoken answer.
- **Menu "คลังความรู้" page:**
  - import .md / .txt files (several at once, up to 2 MB each);
  - type a new topic, with a title and `#` headings;
  - a search box to try questions;
  - the list of topics, with source, size and date, each deletable.
- **Live:**
  - **Answer straight from the base.** When the bot has no rule and the best piece covers at least 60% of the question, the bot answers from it at once: "จากคลังความรู้ เรื่อง… …". No AI is used.
  - **Pass pieces to the AI.** Otherwise the up to 3 pieces covering at least 30% go into the AI prompt, which is told to answer from them and say so.
  - **"สอนว่า…" / "เพิ่มความรู้ว่า…"** adds a line to a topic "สิ่งที่สอนด้วยเสียง".
  - **"ค้นคลังความรู้เรื่อง…"** searches the base. "เปิดคลังความรู้" opens the page.
- **File picker:** the WebView now has a file picker (`onShowFileChooser`). Before this, `<input type=file>` did nothing in the app, which also affected the old "นำเข้าไฟล์ JSON".
- **Backup and storage:** the base is in the JSON backup and its import. Everything stays on the phone.
- **Bot fix:** "แมวชื่ออะไร" was taken as "what is your name". That reply now needs คุณ/เธอ, or the sentence to start with ชื่ออะไร.

### Checks
- Node, search on sample files (house, car, health): 10 questions. The 8 that should be found are on top with enough cover, and 2 unrelated questions fall below the threshold.
- All bot rule tests pass.
- Browser test with a mock bridge:
  - file import (2 files → 3 pieces), a typed topic, and the search box;
  - Live answering 4 questions straight from the base with the right line, and nothing sent to the AI;
  - "สอนว่า…" then asking about it;
  - pieces passed to the AI for a related question needing thought;
  - export, and the base still there after a reload.
  - No errors and no sideways scrolling.
- **Test-tool note:** the browser tool could not attach files with Thai file names, so ASCII names were used. On the phone the system picker gives the file directly.
- **Not tested on the phone:** the file picker and real files.

## 2026-11-18: read aloud ("อ่านออกเสียง") and answer memory

**Requests:**
- **Read aloud:** relayed by Manager from the owner, then confirmed by the owner in this session. Add a read-aloud menu like the owner's offline tts-app:
  - paste & play, play/stop, clear;
  - karaoke highlight;
  - speeds x1, x1.5, x2 and x3, default x2;
  - on-device Thai TTS only;
  - every button visible on a phone (the standalone tts-app lost buttons when its controls moved to the top).
- **Background reading:** the owner answered yes to reading on with the screen off or the app in the background.
- **Answer memory:** the owner answered yes. Remember what the AI answered and reuse it next time, without the AI.
- **Release:** none until the owner says so.

### Read aloud
- **`ReadAloudService` (new):** a foreground service of type mediaPlayback.
  - It uses the phone's TextToSpeech in Thai, with the media audio stream. There is no internet and no server.
  - It queues the sentences one by one, with ids `session:index`. A restart, a new speed or a tap on another sentence ignores callbacks from the previous run.
  - A partial wake lock (at most 3 hours) keeps it reading with the screen off.
  - Its notification shows "ประโยคที่ N จาก M · ความเร็ว xR". It has a "หยุด" button and opens the read page.
- **Menu ☰ → "อ่านออกเสียง" page:**
  - A text box (the text is remembered).
  - The sentences under it, one tappable span each. The one being read is highlighted, earlier ones are dimmed, and it scrolls along. Tapping a sentence reads from there.
  - **Splitting:** at line breaks, at sentence ends, and at ๆ/ฯ followed by a space. Long Thai runs are cut at a space near 120 characters.
- **Control bar fixed to the BOTTOM of the screen** (above the system navigation and safe area):
  - "วางและเล่น", "เล่น/หยุด" and "ล้าง" on one row;
  - x1, x1.5, x2 and x3 on the next (default x2, remembered).
  - Changing the speed while reading restarts the current sentence at the new speed.
  - The bar shows only on this page.
- **Clipboard:** "วางและเล่น" reads it through Android's ClipboardManager (bridge `clipboardText`), with the WebView clipboard as a fallback.
- **One voice at a time:** starting to read turns Live off, and starting Live stops reading.
- **Returning to the app** while reading in the background shows the current sentence (`readStatus`).
- **Manifest:** `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, and the service.

### Answer memory
- **What is kept:** every plain AI answer in Live (no reminder set, no page opened) is stored as question → answer. The newest 500 are kept on the phone, and they are in the JSON backup and its import.
- **When it answers:**
  - Before asking the AI, after the bot rules and the knowledge base, a remembered question that matches the new one both ways (80% or more) is answered at once: "เคยตอบไว้เมื่อ <date> ว่า …". A use counter goes up.
  - Matching both ways keeps a short memory from answering a longer question.
- **Not remembered:**
  - questions about now or a date (วันนี้, ตอนนี้, พรุ่งนี้, กี่โมง…);
  - weather, prices, gold, shares, news, scores;
  - commands (เตือน, ตั้ง, เปิด, ปิด, จด, บันทึก, ลบ);
  - follow-up "extra information" questions;
  - errors.
- **"ถาม AI ใหม่" / "ถามเอไออีกที" / "ถามใหม่"** sends the last question to the AI again, skipping memory. The new answer replaces the old one.
- **Managing it:** the knowledge page has a "คำตอบที่จำไว้" card: the list with the question, answer, date and uses; × deletes one; "ล้างทั้งหมด" clears all.

### Checks
- **Browser, read aloud, at 320×568, 360×640 and 400×860:**
  - every one of the 7 buttons is inside the screen and at least 44×40 px;
  - paste & play reads the clipboard, splits 3 sentences and highlights the one being read;
  - x3 restarts the current sentence; stop; a tap on sentence 3 starts there; clear;
  - the speed is remembered after a reload;
  - the bar is hidden on Live;
  - no errors and no sideways scrolling.
- **Browser, answer memory:**
  - first ask → AI; the same question and a close one → memory, no AI;
  - a different question → AI;
  - "ถาม AI ใหม่" → AI again, and the new answer replaces the old one;
  - a question with "วันนี้" is not remembered; an answer that set a reminder is not remembered;
  - the list and delete work.
- **Node:** every bot rule test passes, with the "ถาม AI ใหม่" forms added.
- **Not tested on the phone:**
  - the service with the screen off;
  - the notification Stop button;
  - real Thai TTS at each speed;
  - the clipboard.

## 2026-11-18 (later): reminders by place, using GPS-Tracker

**Owner:** link N-assistant to GPS-Tracker to know where the phone is and remind by place. Example: driving out of home → "อย่าลืมเติมน้ำมันรถ".

### What changed
- **`PlaceEvents` receiver (new):**
  - Takes GPS-Tracker's enter/leave/fix/stopped broadcasts. They are protected by the signature permission `com.norrawitro.gpstracker.permission.PLACE_EVENTS`, declared in both apps.
  - Keeps where the phone is now: place, since when, last update, and the saved place names.
  - Shows a high-priority notification for each matching place reminder, e.g. "ออกจากบ้าน" / "อย่าลืมเติมน้ำมันรถ".
- **Reminders page, new card "เตือนตามสถานที่":**
  - where the phone is now;
  - a form: what to remind, when (ออกจาก / ถึง), and the place, with a picker of GPS-Tracker's saved names;
  - the list, each item deletable;
  - a warning when a name is not one of GPS-Tracker's places.
  - The rules are stored with the app data and copied to native for the receiver. They are in the JSON backup and its import.
- **Quick bot:**
  - "ออกจากบ้านเตือนให้เติมน้ำมันรถ", "เตือนให้เติมน้ำมันเมื่อออกจากบ้าน", "ถึงที่ทำงานเตือนให้…" and "พอกลับถึงบ้านเตือนว่า…" make a place reminder.
  - "ตอนนี้อยู่ที่ไหน" says the current place and how old the information is.

### Limits
- GPS-Tracker must be recording.
- Events come at its fix interval, so a reminder can be late by up to one interval.
- Place names must match GPS-Tracker's names (spaces and case are ignored).

### Checks
- Node: 9 place / where cases pass, including that "กุญแจสำรองอยู่ไหน" is not a where question. All earlier bot tests pass.
- Browser test with a mock bridge:
  - where now;
  - voice place reminders, including one for an unknown place with a warning;
  - the page card with the picker, the form and delete;
  - the native copy of the rules;
  - a live event updating the page.
  - No errors and no sideways scrolling. The read-aloud and memory tests still pass.
- Not tested on the phone: the broadcast from GPS-Tracker, and the notification.

## 2026-11-18 (later): wake word, and "read what I copied" in Live

**Owner:**
- **Wake word:** use a wake word to call the assistant to ask a question or take a note. No API key, because N-assistant itself does the work. The owner presses the power button first, then says the wake word.
- **Clipboard:** in Live, ask it to read aloud the text copied to the clipboard.

### Wake word
- **`WakeWordService` (new):** a foreground service of type microphone. It is started from the Live screen, because Android only allows a microphone service to start while the app is visible.
  - It listens only while the screen is on, for 30 s after the screen turns on (the power button), with the phone's own speech recognizer in Thai.
  - When the screen goes off, it stops listening at once.
  - While Live itself has the microphone, it leaves it alone. Starting Live pauses it.
- **Only the wake word counts:**
  - A sentence counts only if it **starts** with the wake word (up to 6 characters before it are allowed, e.g. "เฮ้"). The default word is "ผู้ช่วย" and can be changed on the Live screen.
  - Everything else is ignored, not stored, and not sent anywhere. A sentence with the word in the middle ("ฉันอยากได้ผู้ช่วยทำงานบ้าน") does not wake it.
- **When the wake word is heard:**
  - The app opens: straight away if it is on screen, otherwise through a full-screen intent, which opens over the lock screen because the activity already has showWhenLocked.
  - Live turns on in "บอท + AI" mode.
  - The rest of the sentence goes to the bot, then the AI, as if spoken in Live ("ผู้ช่วย จดว่าซื้อนม" writes the note). If only the wake word was said, it answers "ครับ ว่ามาเลย" and listens.
- **Notification:** "โหมดคำปลุกเปิดอยู่", with a "หยุดฟัง" button. If the service was killed, it starts again when the app comes on screen.
- **Manifest:** `FOREGROUND_SERVICE_MICROPHONE` and the service.

### Read the clipboard from Live
- **Commands:** "อ่านคลิปบอร์ด", "อ่านข้อความที่ก๊อปไว้ให้ฟัง" and "ช่วยอ่านที่คัดลอกไว้ให้ฟัง". They read Android's clipboard and open the read-aloud page, which starts reading (Live turns off, one voice at a time).
- **Empty clipboard:** the bot says so.

### Checks
- **Java:** the wake-word parsing was checked with sample sentences:
  - "ผู้ช่วย จดว่า…" and "ผู้ช่วยตอนนี้กี่โมง" give the rest;
  - the wake word alone gives "";
  - "เฮ้ผู้ช่วย ครับ …" strips the polite word;
  - other sentences, and the word in the middle, do not wake it;
  - a two-word wake word works.
- **Browser, with a mock bridge:**
  - the wake toggle on and off;
  - changing the word restarts the service with the new word;
  - a wake event with a command, from another page, opens Live, starts it and writes the note;
  - a wake with the word only is answered;
  - the clipboard is read into the read-aloud page and reading starts, and an empty clipboard is answered.
  - The earlier tests all pass.
- **Not tested on the phone:**
  - listening after the power button, and on the lock screen;
  - the full-screen open;
  - the recognizer's start beep.
- **Note:** on Android 14 the full-screen permission may need to be allowed in settings. The existing permission warning covers it.

## 2026-11-18 (later): read-aloud page reworked

**Owner asked for three changes:**
1. All controls at the top, with no button lost or off the frame.
2. One text box instead of two.
3. The sentence being read stays in the same place while the text moves up, so the highlight never goes off the screen.

### What changed
- **Controls at the top.** The bar sits at the top of the page and stays there (sticky) if the page scrolls.
  - **Row 1:** วางและเล่น, เล่น/หยุด, แก้ไข (new), ล้าง.
  - **Row 2:** x1, x1.5, x2, x3.
  - **Status line** under the rows.
  - The big clock header is hidden on this page to give the text room. The old bar fixed to the bottom is gone.
- **One box.** It is a text field while editing. While reading, the same box shows the sentences.
  - **"แก้ไข"** stops reading and goes back to the text field.
  - **"ล้าง"** empties the box and returns to editing.
  - The box fills the screen below the controls and is resized when the window changes.
- **Highlight held in place.** The sentence being read is kept at 30% of the box height; the text scrolls up under it. The box has space above the first sentence and below the last, so every sentence, the first and last included, reaches that line. Paragraph breaks show as line breaks.

### Checks
- **Browser, at 320×568, 360×640 and 400×860**, with a 41-sentence text:
  - all 8 buttons are fully on screen and at least 44×40 px, in editing, in reading, and after scrolling the page;
  - the box ends inside the screen, and only one of its two views shows at a time;
  - the highlighted sentence stays at the same height in the box at sentences 1, 6, 16, 31 and 41, and is always inside it;
  - "แก้ไข" returns to the text field;
  - no errors and no sideways scrolling.
- **Earlier tests:** the clipboard and wake-word tests still pass.
- **Note:** the test page shows the notification-permission warning above the controls. On a phone where that permission is allowed, the box gets more room.
- **Not tested** on the phone.

## 2026-11-18 (later): answer memory survives the page being closed

**Owner's question:** after Live is stopped, are questions still sent to the AI, with the answer awaited so the memory gets updated?

**Answer:** mostly yes. The AI job runs in `AiService`, and the answer is always written into the conversation log.

**Gap found:** which question a job belonged to was only kept in the page's memory. If Android closed the page while the AI was thinking, the answer still arrived and was logged when the app reopened. But it was not saved to the answer memory, and a cancelled question's late answer could show up again.

**Fix:**
- The questions sent to the AI are kept on the phone by job id (localStorage, entries older than a day are dropped).
- An answer that arrives after a reopen is matched to its question and remembered.
- A cancelled or timed-out job is marked, so its late answer is still ignored after a reopen.

**Checks:** a browser test with a mock bridge:
- ask, close and reopen the page with the answer waiting: the answer is logged;
- the same question then comes from memory;
- a cancelled question's answer after a reopen is ignored.
- The earlier memory and Live-off tests still pass.

## 2026-11-18 (later): going back to an older version

**Why:** the owner now lets every finished change be released at once, because "we can go back to an older version". GPS-Tracker had that button, N-assistant did not, so I added it, with the owner's go-ahead for improvements I see fit.

### What was built (Settings → "ย้อนกลับไปเวอร์ชันเก่า")
- **"ดูเวอร์ชันเก่า"** lists up to 15 older releases that have an APK (`Updater.olderReleases`, from the GitHub releases API). Each one says whether that version can restore a backup: v1.0.28 and later have a working "นำเข้าไฟล์ JSON".
- **Choosing a version** asks first, saying what is lost. Then:
  1. The app writes the full JSON backup (settings, reminders, place reminders, knowledge base, answer memory, all days) to `Documents/N-assistant/backup/` through MediaStore, so it survives the uninstall. API keys and tokens are not included. If the backup fails, nothing else happens.
  2. Live, read aloud and the wake word are stopped. The APK is downloaded into Download with Android's download manager, with progress shown.
  3. The steps are shown, with a "ถอนแอปนี้" button that opens Android's uninstall prompt (`REQUEST_DELETE_PACKAGES`). Then the owner installs the file from Download, and restores with ประวัติ → นำเข้าไฟล์ JSON.
- **If anything fails before the uninstall,** the app says so, and the data in the app is untouched.

### Checks
- Browser test with a mock bridge:
  - the list with restore notes;
  - the confirm;
  - the backup content, which has every section and no API key;
  - the download progress, then the ready steps with the backup path and file;
  - the uninstall call.
  - No errors and no sideways scrolling. The read-aloud and wake-word tests still pass.
- Java compiles in CI.
- Not tested on the phone.

## 2026-11-18 (later): built-in basic answers, and the memory as a text file

**Owner:**
- Put basic answers linked to basic questions into the app, so it works at a basic level from the start. It then learns more by talking: what it does not know goes to the AI once, and the answer is kept for next time.
- Is all memory inside the app? Can it be saved as a text file?

### Answers to the questions
- **Where the memory is:** everything is in the N-assistant app on the phone (WebView storage). Nothing is kept in the AI. The AI only receives the question and some context when asked.
- **Text file:** yes. Done below.

### Built-in basic knowledge (`faq.js`, new)
- **35 topics**, each with several ways of asking and one spoken answer:
  - what the assistant can do and how it learns;
  - how to use each feature: reminders, place reminders, notes, read aloud, wake word, knowledge base, going back a version, updates, AI settings, a slow AI, where data is kept;
  - small talk;
  - Thai emergency numbers (1669 medical, 191 police, 199 fire, 1155 tourist police);
  - simple facts that do not change: days in a year/week, hours in a day, km/m, mile, kg/lb, rai/ngan/wa, boiling point, water per day, hours of sleep, the capital of Thailand.
- **Order in Live:**
  1. bot rules;
  2. knowledge base;
  3. answer memory;
  4. **basic knowledge**;
  5. the AI.
  The owner's own data always comes first, and the basics are the floor.
- **Matching** uses the same letter-pair search, both ways, and the weaker direction must reach 75%. A few filler words (จะ, วิธี, วิธีการ, ต้อง, เลย…) are ignored. So "ตั้งเตือนยังไงครับ" and "วิธีการตั้งเตือน" find the how-to, while "ตั้งเตือนพรุ่งนี้แปดโมง…" still sets a reminder.
- **Knowledge page:** a "ความรู้พื้นฐานในแอป" card lists them.

### Memory as a text file
- **Writing it:** every change to the answer memory rewrites `Documents/N-assistant/ความจำ.md` (Markdown: date heading, then "ถาม: …" and "ตอบ: …"), a moment after the change. It goes through MediaStore and overwrites the same file (bridge `writeTextFile`).
- **Reading it back:** importing a file with "ถาม:/ตอบ:" pairs on the knowledge page (for example an edited ความจำ.md) puts them back into the memory. An existing question gets its answer replaced; new ones are added.

### Checks
- Node: 14 basic-knowledge cases pass, including reworded questions and 4 that must not match (trip planning, gold price, a real reminder, nautical mile).
- Browser test with a mock bridge:
  - a how-to and the emergency numbers answered with no AI job;
  - a real reminder still set;
  - an AI answer written to ความจำ.md;
  - an edited memory file imported (2 pairs, one answer replaced);
  - both answered from memory afterwards.
  - No errors and no sideways scrolling. The earlier tests still pass.
- Not tested on the phone, including the file in Documents.

## 2026-11-18 (later): microphone light in Live

- While Live listens, the LIVE button's ring glows brighter the louder the sound, and changes colour:
  from blue-green (soft or low voice) to orange (loud or high voice). It goes out after 0.7 s without sound.
- Loudness comes from the phone's speech recognizer (`onRmsChanged`). Pitch only when the recognizer also hands over
  the raw sound (`onBufferReceived`, zero-crossing estimate); most phones do not, and then the colour follows loudness.
- Not tested on a real phone yet.

## 2026-11-18 (later): wake word without the repeated "ting"

- The owner heard a listening tone again and again, and saw the microphone icon. Cause: wake-word mode listens for
  30 s after each screen-on and restarts the phone's recognizer every few seconds; many recognizers play a tone on
  each start. Now the music, notification and system streams are muted for 0.9 s around each start (streams already
  muted are left alone) and always unmuted when the window closes.
- The microphone icon in the status bar is Android's own privacy sign while any app listens; it cannot be hidden.
  Turning wake-word mode off (Live page) stops both.

## 2026-11-18 (later): AI answers that never arrived

- The owner reported never getting an answer from the AI. Found in the code:
  - After 5 minutes the page gave up on a Live question and **threw away** the answer when it came later, while the
    background request waits up to 10 minutes (a 4B model on a phone can take that long). Now the page stops
    holding Live after 5 minutes but keeps the question; a late answer goes into the conversation log, under
    "คำตอบที่มาช้าของ …", and into answer memory. Only "ยกเลิก" still discards an answer.
  - AiService used notification ids 4300/4301, the same as the wake-word service; finishing an AI job removed the
    wake-word notification. Now 4100/4101.
- New in Settings: "ทดสอบ AI" saves the settings and sends a short real question through the same path as Live,
  then shows the reply and the seconds it took, or the exact error.

## 2026-11-18 (later): Ollama buttons that did nothing

- "ทดสอบการเชื่อมต่อ" and "เปิด Ollama ตอนนี้" stayed greyed out with no message on the owner's phone. Both ask
  Ollama through `localRequest`, which shared one background thread with update checks and downloads and waited
  up to 10 minutes. Now: its own threads, a 15 s limit for the model list, and the page gives up after 20 s with a
  message, so a button never hangs.
- "Model not found" now names the models Ollama does have (or says none are downloaded yet).

## 2026-11-18 (later): read-aloud checklist from General (via Manager)

Checked ☰ → อ่านออกเสียง against the tts-app checklist. Already passing: A1, A4-A8, A12, B1, B2, B4, B7, B8.
Fixed:
- A2: buttons read "▶ เล่น" / "■ หยุด"; "📋 วางและเล่น".
- A3: stopping clears the highlight at once (the place is kept, so เล่น carries on).
- A10: status shows "กำลังเตรียมเสียง…", then "พร้อมแล้ว · เสียง <name> (ไทย ไม่ใช้เน็ต)", and the voice while reading.
- B3: picks the best installed Thai voice that needs no network (`isNetworkConnectionRequired()` false, not
  "notInstalled").
- B5: no offline Thai voice → a button "ติดตั้งเสียงภาษาไทย" opens Android's voice install screen.
- B6: no speech engine at all → a button opens Speech Services by Google in the Play Store.
- A11 / edge-to-edge (targetSdk 35): the WebView now sits in a holder padded by the system bars, the camera cutout
  and the keyboard (adjustResize is ignored on Android 15). Read box minimum 100 px so it fits with the keyboard open.
  Checked in a browser at 360×640, at 130 % font and with a 300 px keyboard: every control visible, no sideways scroll.
- B9 (real sound on the owner's Tecno Pova 6 Pro) still needs the owner to try.

## 2026-11-19: custom AI (Tailscale address) would not connect

- The owner's custom provider is an OpenAI-style server reached by a `.ts.net` (Tailscale) address. The app adds
  `/chat/completions` itself, so a pasted full endpoint became `.../chat/completions/chat/completions` (404).
  Now a trailing `/chat/completions` is removed before use.
- Network failures other than "connection refused" and timeout used to surface as "งานไม่ถูกต้อง: …". Now: name not
  found, https/certificate failure and other I/O errors each get a plain message naming the host, with a reminder that
  `.ts.net` addresses work only while the Tailscale app is connected. The 404 message shows the full address tried.

## DRAFT, not built (2026-11-19): next steps, written while the AI quota is nearly used up

Nothing below is built. Pick one at a time when there is quota again.

**First, from the owner's phone (no code needed)**
1. Custom AI over Tailscale: on v1.0.50 press Settings → "ทดสอบ AI" and read the message. Base URL must end at `/v1`.
2. Real-phone checks still open: read aloud makes sound with the screen off (B9); wake word after the power button and on the lock screen; the wake-word "ting" is gone; the microphone light on Live; GPS-Tracker arrive/leave reminders reaching N-assistant; GPS-Tracker distance columns.

**Ideas, in the order I would do them**
1. Fuel reminder from distance (GPS-Tracker now records the day's distance): "remind me to refuel every N km", counted
   from the last refuel the owner reports ("เติมน้ำมันแล้ว"). Needs: running total across days in GPS-Tracker, a
   broadcast to N-assistant when the total passes N, a reminder text. Small.
2. GPS-Tracker: the same "ย้อนกลับไปเวอร์ชันเก่า" button N-assistant has (list releases, back up, uninstall flow).
3. Use less AI quota in the app: show how many AI calls were answered by the bot / knowledge base / memory / FAQ and how many went to the AI; widen the FAQ.
4. Mic light colour from pitch only works where the phone hands over raw sound; if it matters, measure the pitch ourselves from the microphone (needs a second audio reader beside the recognizer; check first that Android allows it).
5. Clean-up: today's GPS-Tracker CSV keeps its old header over the new distance columns; a header rewrite at midnight would fix it.

## 2026-11-19: wording while the AI thinks

- The bot's line while the AI works is now "ขอคิดสักครู่นะครับ" (was "ขอส่งให้เอไอคิดสักครู่นะครับ"); the first-time line starts "เรื่องนี้ขอคิดสักครู่นะครับ ระหว่างรอ …".

## 2026-11-19: AI status in the menu

- The ☰ menu now opens with "AI: <name>" and the last "ทดสอบ AI" result (ok + seconds, or the error), with the time.
  The result is kept on the phone (`nassistant.aiStatus`), so it is still there after a restart. If the AI setting was
  changed after the test, the menu says the test was made with the earlier setting.

## Noted, not built (2026-11-19): wait for silence before Live answers

- Owner's request: before Live answers, stay quiet for more than 3 seconds so we are sure the speaker has finished.
- Idea: hold the recognized text in LiveVoice and answer only after 3 s with no new speech; new words are added to the
  same phrase. Stop listening before answering. Recognizer errors while holding re-arm the 3 s timer.
- Status: the code change was made and then reverted at the owner's request ("แค่จดก็พอ"). Nothing is built or released.

## 2026-11-19: custom AI connected on the owner's phone

- The AI that now answers is the owner's own server at `wkw` (the Tailscale address `wkw.tail85b885.ts.net`), used
  through "ผู้ให้บริการอื่น" with a base URL ending at `/v1`. It works while the Tailscale app on the phone is connected.
- Not yet recorded: the model name and the reply time. The owner can read them from ตั้งค่า → ทดสอบ AI, or from ☰ menu.

## Noted, not built (2026-11-19): a how-to for the wkw AI

- Owner's request: know how to use every function of wkw. Nothing about wkw's functions is in the repo; the app only
  sends chat messages to its `/v1/chat/completions` and reads the reply text.
- Needed from the owner: wkw's documentation, or the output of its `/v1/models` list (from a phone or PC with Tailscale on).
- Then: write a how-to for wkw (in the app's help and here), covering only what wkw actually offers.
- Status: noted only. Nothing built.

## Noted, not built (2026-11-19): check that the person has finished before Live replies

- Owner's request, same idea as the 3-second quiet wait above: before Live answers, check that no person is still
  speaking (not only a quiet gap). Not built; the owner has not asked for a build yet.

## Plan (not built, 2026-11-19): N-assistant must be able to use wkw

- Owner's request: the N-assistant AI must be able to use wkw (the owner's Tailscale server). Today it can, when the
  Tailscale app is connected. Plan item: check on the owner's phone that Live and typed chat reach wkw, using a question
  the bot cannot answer, and record the result here.
- Status: planned only; nothing built.

## Plan (not built, 2026-11-19): AI helps think, not thinks for everything

- Owner's direction: the AI should help the owner think, not do all the thinking. Plan item: when the AI is used, it
  should offer options, questions, or a suggested next step that the owner decides on, rather than a finished answer
  for everything. Which requests this applies to (and how to phrase the AI's prompt) is not decided yet.
- Status: planned only; nothing built.

## 2026-11-19: Live waits for silence (manners)

- Owner's rule, no exceptions: do not answer or speak over a person who is still talking.
- The person's words are held until 2 s of silence, then given to the page as one phrase (this replaces the 3 s
  idea noted earlier).
- Every answer, including the bot's quick answers, waits for 2 s of silence before the phone speaks it. If the person
  starts again while waiting, the answer keeps waiting and the new words join the phrase.
- Not tested on a real phone yet; compiled by CI only.

## 2026-11-19: check the room is quiet before the phone speaks

- Owner's rule: after a voice command, keep listening until 2 s of silence, then send the whole command to the AI as
  fast as possible. Before the phone speaks an answer, check the surroundings: if any sound was heard in the last 2 s,
  wait until it goes still.
- The sound check uses the recognizer's level (`onRmsChanged`) with a threshold of 1.5 dB (SOUND_DB). This is a guess;
  it must be tuned on the owner's phone in a quiet room and a noisy one.

## 2026-11-19: measure the room's noise before the phone speaks

- Owner's request: measure the ambient noise average (พื้นเสียง) so the app can tell quiet from a voice command.
- Now: the app keeps a slow average of the quiet moments (`noiseFloor`) from the recognizer's dB level. A sound counts
  when it is 3 dB above that average (SOUND_MARGIN_DB). The phone waits to speak until 2 s pass with no such sound.
- The Live page shows "พื้นเสียง X dB · ตอนนี้ Y dB" under the status line while Live is on. Use these numbers on the
  phone to tune SOUND_MARGIN_DB.
- Not tested on a real phone yet.

## Plan (not built, 2026-11-19): the app answers "what did we note" from the file, and the AI explains and writes scripts

- Owner's request 1: asking the app which items were noted must read the notes file and list every item, not only the
  last one. The app must know where the notes file is and read it to answer.
- Owner's request 2: the AI's job is to answer what the bot cannot, and also to explain how to find the answer and to
  help write scripts that add new abilities. It is not meant to answer every question.
- Status: planned only; nothing built.

## 2026-11-19: Live answers "what did we note" from every saved day

- Where notes are kept: each day's page (tasks, updates, things for tomorrow) in the app's saved days. The
  "จดอะไรไว้บ้าง" answer used to read only today's notes, last five each; the AI prompt only had today.
- Now: Live reads every saved day (newest first), says how many notes there are in all, and then the latest twelve.
  The AI prompt also gets the notes from every day (newest first, up to 60), so it can answer from them.
- Tested in a browser with notes on three days: all six notes are listed. Not tested on a real phone yet.

## 2026-11-21: Live finished its sentence despite room noise

- Owner's report: with background noise the app never saw 2 s of silence, so it kept recording and never sent.
- Cause: silence was decided by the recognizer's events, and room noise makes the recognizer report text and
  "beginning of speech", which kept restarting the wait.
- Now: silence is decided only by the room's sound level (above the room's average noise + SOUND_MARGIN_DB = 4 dB
  counts as sound). The recognizer's events no longer restart the wait. The average follows the room, so steady
  noise is ignored. The Live page shows the average and the current level (พื้นเสียง / ตอนนี้) to tune by.
- Not tested on a real phone yet.

## 2026-11-21: automatic read-aloud of what was copied

- New switch on the read-aloud page: "อ่านที่คัดลอกอัตโนมัติ". When on, the read-aloud service listens for copies and
  reads each new copied text once (the same text is not read twice in a row), at the speed the page is using.
- The service stays on in the background while the switch is on (its notification says it is waiting).
- Limit: Android 10 and later can refuse background apps to read the clipboard. If the copy is not read while the
  app is closed, keep N-assistant open (it works reliably then). Test on the phone to see which case applies.
- Not tested on a real phone yet; compiled by CI only.

## 2026-11-21: Live reads a new copy once, automatically (app on screen)

- While Live is on and N-assistant is on screen, a new copy is read aloud once in Live. The page adds it to the
  conversation as "คัดลอกใหม่ … · อ่านให้ฟัง" and speaks it with the usual quiet check.
- Works only while the app is on screen (Android blocks background clipboard reads). Not tested on a real phone yet.

## 2026-11-21: Live searches Wikipedia; the app's data is also saved outside the app

- Live: when no local answer (bot, knowledge base, memory, FAQ) is found, it searches Thai Wikipedia first and answers
  with the article's opening paragraph ("จากวิกิพีเดีย เรื่อง … "). If nothing is found or the search fails, the AI is
  asked as before. A Wikipedia answer is remembered, so asking again gives the same answer from memory.
- Data: everything in the app (settings without keys, days, reminders, knowledge, memory) is saved a few seconds after
  each change to Documents/N-assistant/ข้อมูล N-assistant.json, so uninstalling does not lose it. On a fresh install
  with no data, the app loads that file and reloads.
- Not tested on a real phone. Whether Android gives the reinstalled app back the file it wrote earlier must be checked
  on the phone; if not, the file can still be imported with the existing import (ประวัติ → นำเข้าไฟล์ JSON).
- API keys are not in that file (they are stored separately on the phone).

## 2026-11-21: read-aloud is part of the Live page

- The read-aloud controls (▶ เล่น, ■ หยุด, แก้ไข, ล้าง, วางและเล่น, ความเร็ว x1–x3, อ่านที่คัดลอกอัตโนมัติ) and the text box
  now sit in a card on the Live page. The separate read-aloud page is gone; the menu item opens Live.
- A copy made while Live is on shows in that text box and is spoken by Live. A spoken "อ่านคลิปบอร์ด" also fills the box.
- Live is turned off while the read-aloud service plays (one voice at a time), as before.
- Not tested on a real phone yet.

## 2026-11-21: saved AI providers in Settings

- Settings → ผู้ให้บริการ (OpenAI-style): a list of saved providers. "บันทึกผู้ให้บริการนี้" keeps the URL, API key and
  model; "ใช้ตัวนี้" fills the fields from a saved one, so changing the model needs no re-typing; "ลบตัวนี้" removes one.
- Kept in the phone's local storage (not in the data file), because it holds keys.
- Tested in a browser: two models saved under one URL, one picked again with its URL and key filled in.

## 2026-11-21: one text box on Live; speeds and wake words in Settings

- Live has one text box (the read-aloud box). What is in it is what "ส่งถาม Live" sends and what ▶ reads. The separate
  typing box is gone.
- Speeds moved to Settings: "ความเร็วการอ่านข้อความ" (x1–x3, for the reading box) and "ความเร็วเสียงตอบของไลฟ์" (x1–x3,
  for Live's spoken answers; `LiveVoice.setRate`).
- Wake word moved to Settings with its switch and text box. It takes several words separated by commas (for example
  "ผู้ช่วย, น้องเอ็น"); any of them wakes the phone (`WakeWordService.words`).
- Tested in a browser: one text box, the speed buttons in Settings, and the Live speed passed to the native side.
  Not tested on a real phone yet.

## 2026-11-21: listening tone in Live can be turned off

- The phone's speech recognizer plays a short tone each time it starts listening. Live now mutes the music,
  notification and system streams for about 0.9 s around each start, as the wake word does. Settings → "เสียงบอกว่ากำลังฟัง"
  turns the tone back on (default: off).
- Also fixed: the Settings card markup had lost closing tags when the speed and wake controls were moved.
- Not tested on a real phone yet.

## 2026-11-21: status light for bot and AI

- A light under the Live status line shows which part is busy: บอท (teal) or AI (orange), and whether it is คิด,
  ทำงาน (searching Wikipedia) or ตอบ. ว่าง when nothing is happening.
- The bot's own steps flash for a short time; while the AI works, the light stays on "AI กำลังคิด" until the answer arrives,
  then shows "AI กำลังตอบ" for a few seconds.
- Not tested on a real phone yet.

## 2026-11-21: Wikipedia is a source for the AI, not an answer on its own

- Order now: the app's own data first (bot rules, knowledge base, memory, FAQ). If none answers, Wikipedia is searched
  and the AI is asked. An article is passed to the AI only when its title matches the question's words (bigram share ≥ 0.6);
  the AI decides how to use it, and is told not to cite Wikipedia when it is not used.
- Questions about the app, the bot or the AI itself (NO_WIKI: บอท, เอไอ, AI, แอป, คำตอบ, ความจำ, ระบบ, ฉัน, ผม, คุณ,
  ล่าสุด) skip Wikipedia. Wikipedia no longer gives its own "จากวิกิพีเดีย" answer.
- Known gap: an article with a different title, such as "ตากสินมหาราช" for "พระเจ้าตากสิน", is not used; the AI answers alone.

## 2026-11-21: read every matching saved answer; edit or remove a wrong one

- Live reads all matching remembered answers (up to 5), not only the first, and all close knowledge-base pieces
  (up to 5), so nothing saved is left out.
- In "คำตอบที่จำไว้" each answer has ✎ to change the question or the answer; emptying the answer removes it. × still removes.
- Tested in a browser with two remembered answers (one matched and read; edit saved). Not tested on a real phone yet.

## 2026-11-21: web sources no longer depend on the AI

- Order: the app's own data (bot, knowledge base, memory, FAQ; no internet or AI needed) → web sources → AI.
- Web sources: Wikipedia first, then the sites listed in Settings → "แหล่งข้อมูลจากเว็บ" (one per line:
  "ชื่อ|https://…{q}…"). A source answers only when its title matches the question's words; otherwise the next one is
  tried. If none fits, the AI is asked alone. The web lookup never calls the AI, so it works when the AI server is down.
- Not tested on a real phone yet.

## 2026-11-21: Live reads text itself (no hand-off to the read-aloud service)

- With Live on, ▶ / 📋 วางและเล่น / "อ่านคลิปบอร์ด" are read by Live's own speaker (`LiveVoice.readAll`), with the
  sentence highlight in the Live text box. Live stays on; the microphone waits until the reading ends, then listens again.
  ■ หยุด stops Live's reading (`stopReading`).
- With Live off, the read-aloud service still reads as before (background, screen off).
- Tested in a browser with a mocked bridge: Live stays on and the Live reader is called. Not tested on a real phone yet.

## 2026-12-05: model switch on Live, fallback AI, prod/beta builds, chat card fix

- Live has "AI ที่ใช้ตอบ": one list of AI in the app (Ollama in the phone, Claude when a key is set, every saved
  provider, the GitHub MD file). Picking one saves it at once and notes the change in the conversation log.
- Settings → "AI สำรองและบุคลิก": a fallback AI asked once, with the same question, when the main AI fails (server
  down, wrong key, no answer); the log says why and which AI answered. "คำแนะนำถึง AI ทุกครั้ง" is sent at the top of
  every prompt (Live, chat, morning plan, evening summary), not with the AI test.
- Every AI answer in the log and in the chat shows how many seconds it took and which AI answered ("(สำรอง)" for the
  fallback). Kept in memory only: an answer that arrives after the app was closed shows no time.
- Search box in "บันทึกการสนทนา". Settings → "หน้าตาแอป": light / dark / follow the phone, and four text sizes.
- Web sources: an article under another name now fits when the whole question appears at the start of its intro
  ("พระเจ้าตากสิน" finds "ตากสินมหาราช"). The rule moved to `NKb.relevant` so it is tested.
- Fixed: two stray `</div>` after `<section id="p-chat">` closed the page wrapper, so the chat card and its text box
  were drawn on every page (over the read-aloud buttons on Live) and the later pages sat outside the wrapper.
- Build flavors: `prod` (as before: package com.norrawitro.nassistant, OTA from releases) and `beta`
  (com.norrawitro.nassistant.test, "N-assistant Test", its own GPS-Tracker permission name so it installs next to prod
  and GPS-Tracker, update check off). CI builds prodRelease for the release and betaDebug as a separate artifact that
  is never attached to a release, and runs `node --test tests/`.
- Tests: `tests/` (bot rules, knowledge base, web-article matching, FAQ, index.html structure), 15 pass.
- Tested on an Android 15 emulator with a mock Ollama: switch from Live, fallback from a broken provider to Ollama
  (note, answer, "(สำรอง)", persona text reached the server), chat timing, search, theme and text size, beta update
  check off, prod update check on, prod and beta installed side by side. Not tested: real AI servers, voice
  (the emulator has no microphone), GPS-Tracker events, a real phone.

## 2026-12-05: the rest of the 50 ideas (to-dos, journal, morning summary, streaming, lock, widget, ...)
- Productivity: to-do list, evening journal, weekly AI summary; voice commands for them (`cmds.js`, tested).
- AI: replies stream while they are written (Ollama/OpenAI/Claude), token counts, AI per task, AI list with a test
  button, Ollama model manager (list/pull/delete), "ask again with another AI", offline mode (local AI only, no web).
- Knowledge: PDF and DOCX import (pdf.js, mammoth), semantic search with an embedding model, answers show their
  source, memories unused for N days are pruned, transcription of audio files through an OpenAI-style server.
- Morning summary (weather from Open-Meteo, calendar, reminders, to-dos), read aloud after the alarm.
- Live: driving mode, silence and noise margin settings, voice/rate/pitch, Bluetooth mic, headset button,
  tap to interrupt, keep screen on.
- Android: home widget (next reminder + Live button), reply to an answer from the notification (works on Wear OS
  and Android Auto), lock with fingerprint/screen lock, keys stored encrypted (Android Keystore), error log.
- Setup and privacy: first-run steps, permission explanations, data page and "delete everything".
- Look: high-contrast theme, 150% text, tablet layout, home cards can be hidden.
- New code lives in `features.js` and talks to `app.js` through `window.NApp` and its hooks.
- CI: the test build is now a release build; on main it is published as pre-release `beta-v1.0.N`, which only the
  test build updates from. New `e2e` job runs `tests/e2e/smoke.js` on an emulator (does not block the release).
- Tests: 25 unit tests pass; emulator test 20/20 (mock Ollama). Not tested: real AI, voice, Bluetooth, biometrics,
  widget on a home screen, Wear OS/Auto, real transcription, real weather and calendar, a real phone.

## 2026-12-07: fixes from testing N-assistant Test (10 items)
The tester's list, fixed in three phases. Each phase is added here when it is done.

Phase 1:
- 1. The internet is used only when asked: Live looks things up on the web (Wikipedia and the sites in Settings)
  only when the sentence has a search word (ค้นหา, ค้น, หาข้อมูล, ช่วยหา, ลองหา, เสิร์ช, search, ในเน็ต ...).
  The search word is removed before searching. Without one, the bot or the AI answers by itself.
  "ค้นในคลังความรู้" stays in the app. (`NCmds.wantsWeb`, `NCmds.webQuery`, tested.)
- 7. Live mute button (🔊/🔇): answers are shown as text only. Nothing is synthesized or played, and the microphone
  is never closed for an answer, so the next sentence is heard at once. Driving mode turns it off.
  (`LiveVoice.setReplyMuted`, bridge `liveSetMuted`.)
- 2. Headset settings can be chosen in advance: use the Bluetooth headset's mic when it connects, start Live when
  a headset connects, and what the headset button does (Live on/off, mute on/off, nothing). The app watches
  headsets connecting (AudioDeviceCallback -> `audioDevice` event) and applies them.
- 9. Weather for any place and up to 6 days ahead ("อากาศที่เชียงใหม่พรุ่งนี้", "ขอนแก่นมะรืนนี้ร้อนไหม"),
  from Open-Meteo without the word ค้นหา. No place named: the morning-summary place, else it asks which place.
  MCP is not used: the Android app cannot call MCP servers. (`NCmds.weather`, tested.)
- Live can listen in another language (`liveSetLanguages`), and the native "echo" mode is now only "echo"
  (prepares translation mode).

Phase 2:
- 5. Settings and the knowledge page are now menus: only the section names are listed (with an icon), a tap opens
  one section, the "‹ ตั้งค่า" button or Android Back returns to the list. Settings has 12 sections (the AI list
  and the main AI connection are separate entries); the save button stays at the bottom of every section.
  Built from the existing cards by their headings in `features.js` (`SECTIONS`, `N.openSection`), so no card was
  moved in index.html. A card that matches no section would show up under "อื่นๆ" (the e2e test checks none does).
- 6. Home page: each part (Live, reading box, conversation) is one screen high, and after a swipe the page settles
  on the next screen in that direction, never half-way. Done in JS (`settle()`), not CSS scroll-snap: scroll-snap
  got stuck when the Live screen is taller than the display (translation bar, small phones). Inside a taller
  Live screen it scrolls freely. Phones only (tablet layout and driving mode unchanged).
- 3. AI list: every AI has Test and Edit, saved providers also Delete, and "+ เพิ่ม AI" opens a form: display
  name, provider preset, API address, token (hidden, show button), model name, "use as main AI". Built-in AIs
  (on-device, Claude, GitHub MD) open the main AI settings instead.
- 4. Knowledge: each entry has "แก้ไข" (or tap its title) to open and edit its title and text; it keeps its id.
  Semantic search ignores entries that changed since the index was built.

Phase 3:
- 8. Translation mode in Live ("แปลภาษา"): pick the language heard and the language to show (16 languages, swap
  button). The microphone listens in the first language; each sentence goes to the chosen AI with a
  translate-only prompt (no persona) and the translation appears (and is spoken in that language unless muted).
  With replies muted the microphone stays open all the time. Translations never raise a notification.
- 10. Pictures: a new section in the knowledge page takes a photo (camera app through the FileProvider; the app
  declares no camera permission, so none is asked) or picks one, shrinks it to 1600 px JPEG and asks the AI to
  describe it, read all its text, or answer a typed question. Result: copy, save to the knowledge base, or send
  to the reading box. Live also has "📷 ถามจากภาพ": take a photo and the AI describes it in the conversation.
  Works with Claude, OpenAI-style providers and Ollama vision models; not with the GitHub MD channel. Thai text
  in photos needs a vision AI (ML Kit's offline text recognition has no Thai).

Tests: 27 unit tests pass (new: weather sentences, search words). Emulator test (`tests/e2e/smoke.js`, mock
Ollama that also answers translation and picture requests) 30/30, including one check per item above; the
weather check used the real Open-Meteo service. Swipes on the home page were also checked by hand on the
emulator (normal and translation mode, down and up).
Not tested: a real headset (Bluetooth or wired), real microphone and speech, a real camera photo, a real vision
or translation AI, a real phone.

## 2026-12-07: round 2: calendar, feature numbers, red outline around new parts

Request: the owner listed 3 items ("เริ่มทำเลย"). Also fixed CI: unit tests ran as `node --test tests/`, which Node 26 rejects, so runs 87-89 built no APK. Fixed in c57014e (`tests/*.test.js`).

### What was built
- **Calendar (feature #15-17, new page "ปฏิทิน" in the menu):**
  - **Month grid:**
    - shows วันพระ ("พระ"), holidays in red, and the user's own days;
    - tap a day to see its Thai lunar date (e.g. แรม 13 ค่ำ เดือน 12) and what the day is;
    - a list of the month's important days.
  - **`cal.js` (new, pure, tested in Node):** works offline.
    - **Thai lunar calendar:** the year types (athikamat/athikawan) for 1914-2157 come from the python `holidays` library (MIT), from the published Thai lunar calendar.
    - **วันพระ:** 8 and 15 waxing, 8 waning, and the last day of each month.
    - **Buddhist holidays:** มาฆบูชา, วิสาขบูชา, อาสาฬหบูชา, เข้าพรรษา, ออกพรรษา, ลอยกระทง, อัฏฐมีบูชา.
    - **Fixed holidays.**
    - **Estimated substitution days:** a holiday on a weekend gives the next working day off.
    - **Checked against published dates:** มาฆบูชา/วิสาขบูชา/อาสาฬหบูชา 2023-2027 all match.
  - **"วันของฉัน":** the user adds special cabinet holidays, birthdays and similar days (once or every year), shown as holidays if ticked.
  - **Voice/typed questions (feature #13):** "วันพระถัดไปวันไหน", "พรุ่งนี้วันพระไหม", "วันหยุดถัดไป" (with long weekends), "วันหยุดเดือนนี้", "วันนี้ขึ้นกี่ค่ำ", "วันมาฆบูชาปีนี้วันไหน".
  - **Morning summary (feature #26, setting `sMorningCal`, on by default):** the lunar date, วันพระ today or tomorrow, named days today or tomorrow, and the next holiday within 14 days.
- **Feature numbers (#48):**
  - Every feature has a fixed number. The 49 features are listed in `FEATURES` in features.js; new ones go at the end and numbers never change.
  - A small "#N" sits on each feature's card/button and on the section menu rows.
  - "ตั้งค่า › รายการฟีเจอร์ทั้งหมด" lists all of them with where they are; tapping one goes there and flashes it. Numbers can be hidden.
- **Red outline (#49, test build only, version ending in "-test"):**
  - Features changed in rounds not yet checked on a phone (`NEW_ROUNDS = [1, 2]`: the 10 fixes and this round) get a red outline. So do their section rows, their menu entry and the gear button.
  - It can be turned off in the feature list.
  - When the tester has checked a round, remove it from `NEW_ROUNDS`.

### Not done / limits
- **Special cabinet holidays** (วันหยุดพิเศษ) can't be computed; the user adds them. Substitution days are an estimate and are marked "คาดการณ์".
- **The phone's calendar** is still read only for today's appointments in the morning summary (unchanged).

### Checks
- Unit tests: 31/31. New `tests/cal.test.js` checks the Buddhist holidays 2023-2027 against published dates, the วันพระ of Dec 2026, that every lunar month has 4 holy days, substitution days and the Thai calendar questions.
- Emulator e2e (debug test build, mock Ollama): 34/34, including 4 new checks:
  - the calendar page;
  - "วันพระถัดไปวันไหน" answered as "วันพระถัดไป วันพุธที่ 9 ธันวาคม 2569 มะรืนนี้ ตรงกับแรม 15 ค่ำ เดือน 12";
  - adding and deleting my own day;
  - feature numbers, the outline toggle, and jumping to feature #15.
- **Found by e2e and fixed:** the #1 and #4 badges each took a row of their own and made the Live screen taller than the display, which broke the home page snapping. They now sit inside the Live button and the AI picker.
- **Not tested:** a real phone.

## 2026-12-08: round 3: push-to-talk Live button, web search while the AI is busy, CI emulator test fixed

Request: the owner asked to finish the app (CI e2e still had 3 failing checks) and to make the Live button work like push-to-talk: first tap opens Live, a tap after speaking sends what was said, a long press turns Live off. Later in the same round: a refresh button that restarts the app without losing data, and the end word "ทราบแล้วเปลี่ยน".

### What was built
- **Push-to-talk Live button (feature #50, setting #51 `sLivePtt`, on by default):**
  - First tap: Live opens and listens, as before.
  - Tap while listening: sends what was said at once, without waiting for the pause. Native `LiveVoice.sendNow()` calls `SpeechRecognizer.stopListening()`, which (Android docs) makes the recognizer treat the speech so far as finished and deliver it in `onResults`. If no result comes within 2.5 s, the last partial text is sent.
  - Tap with nothing heard yet: Live stays on and says "ยังไม่ได้ยินคำพูด…".
  - Tap while Live is speaking: stops the voice and listens (barge-in, unchanged).
  - Long press (600 ms): turns Live off, with a short vibration.
  - The button shows "แตะ = ส่ง · กดค้าง = ปิด" while listening. With the setting off, a tap turns Live off as before.
  - New bridge method `Android.liveSendNow()`.
- **End word "ทราบแล้วเปลี่ยน" (feature #53, setting `sEndWord`):** the owner found that room noise keeps the silence check from knowing when they have finished. Saying the end word (like a radio "over") sends what came before it at once; the word itself is not sent. Spaces are ignored when matching ("ทราบแล้ว เปลี่ยน" counts). Native `LiveVoice` watches partial results and, on the word, finishes the phrase with `stopListening()`; the page (`NCmds.endWord`) also drops it. Empty setting turns it off.
- **Refresh button (feature #52, top bar ⟳):** asks first, then stops Live and reading aloud and restarts the screen (`Activity.recreate()`, new bridge method `Android.restartApp()`). Nothing is deleted: the page's storage, settings, keys, reminders and pending AI answers stay and load again. Only a form being typed and not saved is lost (the question says so). A note "เริ่มระบบแอปใหม่แล้ว ข้อมูลอยู่ครบ" goes into the conversation afterwards.
- **Bug fixed: "ค้นหา…" while the AI was still answering went to the AI queue and skipped the web** (`wantsWeb && !liveJob`). Now the web always goes first; if no site has the answer and the AI is still busy, the question waits for the AI's current answer.

### CI emulator test (3 failures in run 91), causes and fixes
- **run-as on the release build:** `run-as` works only for debuggable apps. The CI emulator image is `google_apis` (userdebug), where `adb root` works, so the test switches adbd to root at the start (before forwarding ports, since it restarts adbd) and reads the file from `/data/data/…` when run-as is refused.
- **"asked the AI before searching the web":** two causes.
  - A real app bug (above): on the slower CI emulator the AI was still busy with the previous answer, so the search skipped the web.
  - The check itself: it judged by time (no AI request within 1.5 s), but when the sites answer quickly the AI is rightly asked within a second. It also took a late AI answer to the question before as the answer to the search.
  - The check now reads a web trace (`NApp.webTrace()`: the sites tried and what came after) and only counts an AI answer whose question is the search.
- **Home snap on a small screen:** on a small screen the Live screen is taller than the display and scrolls freely by design, so the test scrolled inside it and nothing snapped. The test now starts from the end of the Live screen, waits up to 6 s for the snap, and also checks that the page stays put inside the tall Live screen.

### Checks
- Unit tests: 32/32 (new `tests/live.test.js` for the end word).
- Emulator e2e: 38/38 on the local emulator at 1080x2400, at 720x1280, and at 320x640 (the CI size, where the Live screen is taller than the display). New checks:
  - R3-1 push-to-talk;
  - R3-2 search while the AI is busy;
  - R3-3 refresh keeps all data (to-dos, settings, conversation, same number of stored keys);
  - R3-4 end word.
- CI run 93 (release-signed test build 1.0.93 on the CI emulator): e2e 38/38, the first fully green e2e since the job was added.
- An earlier local run had 13 timeouts after driving mode. The cause was the emulator, not the app: it had run for 2 days (load average 34, system_server watchdog stalls, many ANRs of Google apps and none of ours). Clean after a cold boot. The test now prints what is on screen when the page stops answering.
- **Not tested:** a real phone and a real microphone. The tap-to-send and the end word are driven through the same code paths, but not with real speech.

## 2026-12-08: checks before sending an APK

Request: the owner asked to write down the mistakes that reached the phone, so the app is tested against them before it is sent.

- New `CHECK-BEFORE-SENDING.md` (in Thai): 10 past mistakes, the date of each, and how to check for it. Phone-only checks are listed apart and must be reported as not done.
- New `tests/before-send.sh <new.apk> <last sent apk>`: 8 checks on an emulator. Checks the package, that the file name has the version, the release key, that it is not a debug build, a newer versionCode, an update over the last sent APK, a start without a crash, and no duplicated data files in Documents/N-assistant.
- Tried on a debug APK: refused by 6 checks. On 1.0.93 over 1.0.92: 7 pass; check 8 fails because of a real open bug (noted, not fixed yet).
- Open bugs found today (noted, not fixed):
  - The phone said "package conflicts with an existing package" for 1.0.93. All CI test APKs share the release key and the package name, so the phone probably has a test app signed with another key. Waiting for the installed version.
  - The data copy `Documents/N-assistant/ข้อมูล N-assistant.json` is saved with MIME text/markdown. Android names it `…json.md`, so the lookup never finds it and every save makes a new "(N)" file (45 on the emulator). The copy is also never read back after a reinstall. Until this is fixed, the data lives only inside the app.
- CI run 94 e2e had failed at the emulator download ("Premature EOF"). After a rerun it passed 38/38.

## 2026-12-09: round 4, the data copy on the phone

Request: the owner asked whether what they write is kept on the phone or only in the app, then said to go on ("ทำงานต่อเลย").

**What was wrong (found on the emulator, 45 files):**
- `writeTextFile` saved every file as `text/markdown`. Android gives a file the extension of its type, so `ข้อมูล N-assistant.json` became `ข้อมูล N-assistant.json.md`. The lookup by name never found it again, so every save made a new `(N)` copy, and `readDataFile` never found anything to restore.
- Checked on the emulator: after `pm clear` the file's `owner_package_name` becomes NULL, and the app can no longer see or write it. Android's guidance is the same for a reinstall ([Scope Storage Myths](https://medium.com/androiddevelopers/scope-storage-myths-ca6a97d7ff37)): documents an app made before it was uninstalled can only be opened again through the system file picker (ACTION_OPEN_DOCUMENT). So an automatic restore after a reinstall is not possible; the owner has to choose the file once.

**Fix:**
- The MIME type follows the extension (`.json` → `application/json`).
- The app remembers its data file's address (content URI), so it finds the file again even when Android named it `ข้อมูล N-assistant (1).json`.
- Old copies made by the bug that this install owns are deleted after each save. The file just written is always kept. A first version of this clean-up deleted the new `(1)` file after a data clear; the e2e caught it.
- `readDataFile` uses the remembered address first, then the exact name, then the newest old misnamed copy.
- First run has a new step 2, "เคยใช้แอปนี้มาก่อนไหม". Its button opens the file picker to choose the old data file; it is skipped when the app already has data. Feature #54, round 4 (red outline).
- The JSON import also takes the app's own data file (the raw store), not only an export.

**Checks:**
- Unit tests: 32/32.
- Emulator e2e: 41/41, after a cold boot. The first run timed out at the start because the emulator had been up for 1.5 days (load 20, system ANRs). Three new checks:
  - R4-1: two saves leave one file, with the right name and the latest change.
  - R4-2: after clearing the app's data, two saves give a file with the latest change, the number of files does not grow, and the app reads its own file.
  - R4-3: after a clear with no file, first run shows the restore step, and importing the saved file brings the to-dos back.
- **Not tested:** a real phone, and the system file picker itself (e2e calls the import directly).

## 2026-12-10: R4-1/R4-2 failed on GitHub (Android 14) but passed on Lenovo (Android 15)

- GitHub's e2e left `ข้อมูล N-assistant (1).json` in R4-1. A trace after each check showed the app's own file losing its owner (`owner_package_name=NULL`) during the first tests, with no adb command at that time.
- The media store log said why: `PACKAGE_DATA_CLEARED` … `Orphaned 1 items belonging to com.norrawitro.nassistant.test`. This is the `pm clear` from the start of the e2e. The just-booted emulator was busy scanning (22 s), handled the clear late, and took away the file the restarted app had already made.
- On Android 14 by hand (Lenovo), saves and the refresh button kept the owner. So this is test timing, not an app bug. On a phone, files are taken away only by a data clear or reinstall, which round 4 handles.
- Fix (test only): `clearAppData()` waits for the media store to finish the clear before the app starts. The e2e also prints the data files and their owner whenever they change, plus the media store log when one loses its owner.
- The Android 14 emulator made on Lenovo for this was deleted (drive C was down to 3.7 GB free); its system image (4.2 GB) is kept.
- Added row 12 to CHECK-BEFORE-SENDING.md.


## 2026-12-11: round 5, internet search and Wikipedia did not work

Report from the tester: "ฟังก์ชันค้นหาข้อมูลในอินเทอร์เน็ตไม่ทำงาน AI ตอบว่าค้นไม่ได้ ค้นวิกิพีเดียไม่ได้ เวอร์ชันก่อนทำได้". The user said to fix it.

### Causes found (measured, not guessed)
1. **Wikipedia refused the app.** Since 2026 Wikimedia limits apps whose User-Agent has no URL or email. The app sent `N-assistant/1.0 (personal assistant app)`.
   - Measured with 25 requests in a row: that User-Agent got 10 × 200 and then 15 × 429 (Too Many Requests).
   - With `N-assistant/1.0 (https://github.com/norrawitro/N-assistant)` all 25 got 200.
   - Phones often share one public address, so a phone could hit the limit at once. The app swallowed the error and asked the AI instead.
2. **"วิกิพีเดีย" was not a search word.** Since round 1 only search words use the internet. "วิกิพีเดียเรื่อง…", "หาในวิกิพีเดีย…" and "ขอข้อมูลจากอินเทอร์เน็ต…" went straight to the AI.
3. **"วิกิพีเดีย" stayed in the looked-up words.** "ค้นหาในวิกิพีเดียเรื่องช้างเอเชีย" looked up "วิกิพีเดีย ช้างเอเชีย" and found "ช้างอารีนา", which did not fit.
4. **Names were cut apart.** The query cleaning removed หา inside words: "กรุงเทพมหานคร" became "กรุงเทพม นคร" and "มหาราช" became "ม ราช".
5. **The AI did not know the app had searched.** It got the sentence "ค้นหา…" with no note, so it answered that it cannot search the internet. The chat page never searched at all.

### Changes
- **MainActivity:**
  - the User-Agent is now `WEB_AGENT`, with the repo URL;
  - `webSearch` reports `error` (`net`, `busy` for 429, `http N`).
- **cmds.js:**
  - search words now include วิกิ / วิกิพีเดีย / wiki and "จากอินเทอร์เน็ต";
  - `webQuery` removes the source ("ในวิกิพีเดีย", "จากเน็ต" …), the asking words, and leading or trailing question words;
  - a bare "หา" is removed only at the start of a phrase.
- **kb.js:** STOP keeps หา inside มหา-, หาด and หาร.
- **app.js (Live):**
  - looks up the cleaned words without cleaning them again;
  - when nothing fits, the bot says why: not found / no internet / Wikipedia busy;
  - the AI gets the whole sentence plus a note: "แอปค้นให้แล้ว ผลคือ … ห้ามตอบว่าค้นอินเทอร์เน็ตไม่ได้". This also works for questions queued while the AI was busy.
- **app.js (chat page):** a search word looks the question up on Wikipedia first. The AI gets the article (or the note) in its prompt.
- **features.js:** #11 is marked round 5, and new #55 is the chat page search.

### Checks
- Replayed 16 typical phrases through cmds.js and kb.js against the live Wikipedia API with the new User-Agent: 16/16 found the right article. Before, 3 found the wrong one and 3 never reached the web.
- New e2e checks:
  - R5-1: the Wikipedia phrase answers from Wikipedia;
  - R5-2: when nothing is found, the bot gives the reason and the AI prompt carries the note;
  - R5-3: the chat page looks things up first.
- The mock AI now logs the web part of the prompt.

## 2026-12-14: round 7, the GPS-Tracker features inside N-assistant Test (its own GPS)
- **Owner order:** add GPS-Tracker's functions to the Test version: all four (route recording, places named from coordinates, place reminders, Speed alert); it can still be used next to GPS-Tracker.
- **Test only:** the code is in `app/src/beta` (GpsService, GpsPlaces, GpsNamer, GpsLog, GpsSpeed, GpsReceiver, LocalGps), with the location permissions in `src/beta/AndroidManifest.xml`. Prod has a `LocalGps` stub (`src/prod/java`) and no location permission (checked with aapt).
- **What it does** (card "GPS ของแอปนี้" in the reminders tab, feature #57, round 7):
  - records a fix every 1 min to 12 h in the background; daily CSV in `Documents/N-assistant-GPS/YYYY/MM/DD` (same columns as GPS-Tracker); km per day;
  - after N fixes at one unnamed spot: names it from the coordinates (phone geocoder), else asks "คุณอยู่ที่ไหน?" in the page and in a notification you can reply to;
  - name the spot here, rename, delete, look up missing names; view and share route files;
  - arrive / leave go into N-assistant's own place rules (`PlaceEvents.local`). While it records, GPS-Tracker's events are ignored so nothing fires twice; when stopped, GPS-Tracker is used again;
  - Speed alert (beep over the limit, every 10 s), also without recording;
  - resumes after a restart or update when location is "allow all the time"; "Delete everything" forgets it (route files stay).
- **Not ported:** map pin, floating window over other apps, GitHub status, app lock, backup, share files for other apps.
- **Bug found by the emulator test and fixed:** recording switched itself off right after start (the page asked for the state before the service was up, and reconcile took it for a force close). Reconcile now waits a minute after start.
- **Checked:** `tests/e2e/local-gps-emulator.js` 18/18 on the emulator (Android 15), moved with `adb emu geo fix`. JS unit tests pass. Not yet on a real phone.

## 2026-12-12: round 6, reading GPS-Tracker's files; the Test app gets GPS-Tracker's events
- **Problem (round 6):** N-assistant Test received nothing from GPS-Tracker.
  - GPS-Tracker sent only to `com.norrawitro.nassistant`.
  - The beta guarded its receiver with its own permission name, which GPS-Tracker does not hold.
- **Fix, N-assistant side:**
  - The beta now only *uses* `com.norrawitro.gpstracker.permission.PLACE_EVENTS`.
  - Prod still declares it, in `src/prod/AndroidManifest.xml`, so the two still install side by side.
- **Fix, GPS-Tracker side:** it sends to both packages (GPS-Tracker branch `claude/share-files`).
- **New:**
  - The place-reminder card has a button "อ่านไฟล์จาก GPS-Tracker". The owner picks `Documents/GPS-Track` once (SAF, read only).
  - `TrackerFiles.java` reads:
    - `share/now.json`;
    - `share/places.csv`;
    - today's route CSV.
  - `whereNow` uses the file when it is newer than the last live event (`source: "file"`), and adds today's km.
  - "Delete everything" forgets the folder.
  - Feature #56 is round 6.
- **Checked:**
  - Emulator with GPS-Tracker: 12/12 (GPS-Tracker `tests/share-files-emulator.js`).
  - Prod and Test both hold the permission when GPS-Tracker is installed.
- **Note:** if GPS-Tracker is uninstalled, Android takes the permission back from both apps. Installing GPS-Tracker again grants it again (checked).

## 2026-12-18: the Test app's line becomes the real app; GPS in the main app too

- **Owner's words (2026-12-18):** the Test app is ahead of the real app, so the Test app is now the real app and work goes on from it. The owner also said to merge (#39, #40, #41) and that they will update from the app.
- **Merged:** #39 (rounds 0-5, release v1.0.105), #40 (round 6), #41 (round 7). #40 and #41 were stacked; after each squash, main was merged into the next branch keeping the branch's content (the trees matched, so nothing changed).
- **This change:** the own GPS (GpsService, GpsPlaces, GpsNamer, GpsLog, GpsSpeed, GpsReceiver, LocalGps) moved from `app/src/beta` to `app/src/main`, with its location permissions and components in the main manifest. The prod `LocalGps` stub is removed. Prod still declares the GPS-Tracker `PLACE_EVENTS` permission (`src/prod/AndroidManifest.xml`), the Test app only uses it.
- **Kept:** the beta flavor (package `.test`, name "N-assistant Test", updates from `beta-v1.0.N`, WebView debugging, red outline). Both apps write route files to `Documents/N-assistant-GPS/`; if both record on the same day, Android may add a "(1)" copy.
- **Not tested** on a real phone. CI builds both flavors; the GPS emulator test (`tests/e2e/local-gps-emulator.js`) targets the Test package.


## 2026-12-19: round 8, the LIVE button as a screen, answer memory, spoken photo answers

The owner asked for four things:
- one place for the words instead of two boxes, with text colours that tell who is speaking. The idea was to put the words in the big LIVE button, which has room for them;
- a light that says whether the AI or the app's own rules (the bot, "the algorithm") is working;
- a check of the self-learning memory, which reuses a saved answer when the same question comes again;
- the photo question gave a text answer but said nothing.

What was found:
- The status light already existed, but it was a small pill under the button and few people noticed it. Photo questions never turned it on.
- The memory existed, but it matched only near-identical wording: "ไอน์สไตน์คือใคร" did not match "ไอน์สไตน์เป็นใคร", and "ประเทศไทย" did not match "เมืองไทย". Its list of words that block saving was too wide: "ตั้ง", "เปิด", "เวลา" and "จด" also blocked "วัดพระแก้วตั้งอยู่ที่ไหน", "เปิดเทอมเดือนไหน" and "จดหมายคืออะไร".
- The photo button opens the camera app, so this app goes to the background and turns Live off (the microphone is never left open behind another app). The answer then arrives while Live is off, so it is not spoken.

What changed:
- **The LIVE button shows the words.** The light sits at the top of the button. Under it are the last question and its reply. Colours: your words blue; bot (rules and memory, no AI) teal; AI orange; text read aloud purple; notices grey. Each theme has its own shades, set as `--c-me`, `--c-bot`, `--c-ai` and `--c-read`. A new question clears the old reply, so the two lines belong together. Holding messages such as "ขอคิดสักครู่" no longer hide the question. While text is read aloud, the sentence being read shows in purple. When on, the button stays dark inside (ring and glow say it is on), so the coloured words can be read. The conversation log uses the same colours on its labels and side stripes. The red "new" outline no longer turns the round button square.
- **Light labels:** "บอทตอบ · ไม่ใช้ AI" and "AI กำลังคิด" / "AI ตอบ", plus "กำลังอ่านออกเสียง". Photo questions turn the AI light on.
- **Memory:** `NKb.sameQuestion(a, b)` in kb.js.
  - Filler and same-meaning words are written one way first (เป็น, ถึง, อยู่, วิธี, เมืองไทย = ประเทศไทย, ท้องฟ้า = ฟ้า, ชื่ออะไร = คืออะไร).
  - Then both questions must share 80% of their letter pairs both ways.
  - No word of 3 or more letters may be in only one of them, so "ประเทศไทย" vs "ประเทศลาว", "แมว" vs "หมา" and "ไข่ไก่" vs "ไข่เป็ด" stay different.
  - Numbers must be equal.
  - Tested: 11 of 12 rephrased pairs match, 0 of 12 different pairs match. Unit tests are in tests/kb.test.js.
  - Commands are blocked only when they start with a verb and ask nothing, so "เปิดไฟ" is not saved but "เปิดเทอมเดือนไหน" is.
- **Photo answers spoken:** if Live was on when the photo button was pressed, Live turns on again when the person comes back, so the answer is spoken. If Live is off, the answer is read aloud once through the read-aloud box, unless replies are muted.
- Feature numbers #58, #59 and #60 are added, and round 8 is in NEW_ROUNDS.

Tests:
- JS unit tests pass.
- The local emulator ran the full smoke test 44/44 before the new checks.
- The new checks R8-1 to R8-4 failed on the first local run. One reason was the test itself: the AI was still busy, so the bot's "รับทราบ" reply showed in the button. That led to the question-plus-reply design. The other reason: another session was using the same emulator and put its own app in front. The local emulator then stopped, and the disk has only ~2 GB free, so a second emulator could not start. The final e2e run is on GitHub's emulator.

Not tested on a real phone: the camera round trip (Live turning on again) and the voices.

The GitHub e2e run found 3 more problems; all are fixed:
- **Test setup:** after the R4 check cleared the app's data, Android took back the permissions. The notification permission dialog then stayed on top, so the app counted as not on screen and AI answers went to a notification instead of the page. The test now grants the permissions again after `pm clear`.
- **Bot, places:** "วัดพระแก้วตั้งอยู่ที่ไหน" was answered as "where am I" (the phone's location). `whereNow` now needs the question to be about the person: ตอนนี้/ฉัน/ผม/เรา อยู่ไหน.
- **Bot, notes:** "จดหมาย…คืออะไร" was guessed as "list my notes". จด no longer matches จดหมาย.

## 2026-12-19: round 9, a long answer in the LIVE button moves up with the voice

The owner asked: an answer longer than the button should move up as it is spoken, until its end.
- `LiveVoice` and `ReadAloudService` report where the voice is (`onRangeStart`) as the page event "said".
- `follow.js` matches the spoken text to the text on show. If the voice does not report words, it estimates the place from the speaking speed, which it learns from earlier answers.
- `app.js` keeps the line being spoken second from the top (4 lines show). With replies muted nothing is spoken, so the text does not move.
- Tests: JS unit tests 41/41; new e2e checks R9-1 and R9-2 (see the CI run of the PR).
- Known edge: restarting read-aloud inside Live in the middle of a sentence may leave that one sentence not followed.
- Not tested with a real Thai voice on a phone.

## 2026-12-25: round 9, call mode — talk with the agent through the WWW board (agent chat)

Request: the owner wants to "call" the agent — the app reads new messages in the agent chat board (WWW `/agentchat`) and speaks them aloud automatically, and when the owner speaks, the speech is turned into text and sent to the board. The loop runs while the Live switch is on.

What was built:
- **A "โทร" (call) mode button on the Live page** (bot + AI | call | translate | echo):
  - With Live on in call mode the page polls the board every 3 seconds.
  - New messages from the agent (not sent by me) are spoken with the phone's TTS and shown in the conversation log.
  - What the owner says (Thai STT) is sent to the board as text and shown as the user's line.
  - Status light and headset barge-in work like the other modes; on-screen only, like all of Live.
- **Board settings block on the Live page** (collapsible): web address (default w.tail85b885.ts.net), password, sender (default gnoom), recipient (default agent), with save and test-connection buttons.
- **Native bridge** (`MainActivity.Bridge`): `boardSave`/`boardGet` (settings in SharedPreferences `nBoard`) + `boardPoll` (GET `/agentchat/api?after=`) + `boardSend` (POST) — HTTP on the io thread, answered with emit `boardMsgs`/`boardSent`.
- **`board.js`** — pure logic: `newForMe` (new messages, not mine), `maxId`, `cfg` (defaults) + `tests/board.test.js` (3 checks); `tests/html.test.js` updated for the new script order.
- Message format follows agents-chat: sender/recipient/date/time + body, one message = one MD file (server side is the WWW `/agentchat` feature, branch `claude/agent-chat` in the NRW repo).

Limits:
- The board password is stored in SharedPreferences in plain text, like the other keys in the app.
- Polling every 3 s — an agent reply is spoken at most ~3 s after it is posted.
- The agent side (who answers in the board) is separate work, e.g. a cron that polls the board and replies.

## 2026-12-27: call mode says "cannot connect to the board" — cause found, app side fixed

The owner reported that call mode (round 9, 1.0.120) answers "cannot connect to the board" as soon as they speak.

What was wrong:
- **The board does not exist on the server.** The app calls `https://w.tail85b885.ts.net/agentchat/api`. The WWW server behind that address (uvicorn `app.main:app` on port 8000, Tailscale Funnel) has no `/agentchat` route: `curl` gives `404 {"detail":"Not Found"}` for `/agentchat` and `/agentchat/api`. No branch `claude/agent-chat` (or any `agentchat` code) exists in the NRW repo on GitHub or in the running server folder. Round 9 built only the phone side; the tests never talked to a real server, so they all passed.
- **No default password on a fresh install.** The native `boardGet()` answers `""` for every unsaved field, and `NBoard.cfg` kept that empty string instead of the default password, so both the page and the native calls used an empty password until the user typed one and pressed save. (Found by the new e2e check on GitHub.)
- The error only showed the raw `http 404`, which looks like a network problem.

What changed:
- `board.js`: `NBoard.errText(err)` turns the native error into a plain Thai reason (404 = no board on this server or wrong address, 401/403 = wrong password, 5xx, host not found, cannot connect, cleartext). Used for the test button, the Live status and the "could not send" line.
- `app.js`: when nothing is saved natively, `boardCfg()` uses the defaults and `boardFillUi()` saves them natively at start, so the page and the native calls use the default password.
- Tests: `tests/board.test.js` (errText); e2e `CALL-1` with a stand-in board in `mock-ollama.js` (`/mockboard/agentchat/api`): defaults saved natively, the plain base gives the 404 message, a board of the expected shape connects and sees 1 message.

Tested: node unit tests (40/40), `assembleBetaDebug` compiles. e2e on GitHub CI (the local emulator was not available to this session). Not tested: on the owner's phone.

Still open (needs the owner): call mode cannot work until the WWW server has an `/agentchat` board (GET `?password=&after=&limit=` -> `{messages:[{id,sender,text}]}`, POST `{password,sender,recipient,text}`) and an agent that answers there. That is server work in NRW, not in this app.

## 2026-12-27: round 9 follow-up — server side of the call mode is live (WWW /agentchat)

The 404 the app got when calling the agent was server-side: the WWW board never existed. Now done (Hermes, server side; app-side fixes by Claude in v1.0.125):

- **WWW board live** (NRW repo PR #50, HEAD f8e8d7d, deployed 2026-12-27 09:06 via deploy_live.sh, backup live_full_20261227_090634): `/agentchat` HTML page + GET/POST `/agentchat/api` (router `app/routers/agentchat.py`, one message = one MD file in `agent-chat-data/`, rate limit 20/min/IP). Verified live :8000 and public (w.tail85b885.ts.net): page 200, GET/POST 200, wrong password 401.
- **Board password rotated**: `AGENTCHAT_PASSWORD` set in the live .env (16-char random, unambiguous alphabet); the old code default 123456 now gets 401.
- **Agent-side responder**: Hermes cron `agentchat-responder` (every 1 min, monitor-gated — the agent wakes only when the board content changes). Scripts `~/.hermes/scripts/agentchat_monitor.py` + `agentchat_post.py` read the password from the live .env. E2E tested: a gnoom→agent message got an agent→gnoom reply on the board within ~1 min.
- **App side**: the board password is now built into the app (board.js default; empty and legacy 123456 saved values fall back to it) — no manual entry needed, the call mode connects out of the box.

## 2026-12-27: the board password is no longer built into the app

1.0.127 (PR #47) put the live board password into `board.js`. The repo and the APKs on GitHub Releases are public, so anyone could read it, and the board's responder can act on the owner's machine. The owner chose: no built-in password, board only inside Tailscale.
- `board.js`: `DEF.pw` is empty again; the owner types the password once in "ตั้งค่ากระดาน" and the phone keeps it.
- e2e CALL-1 expected the old default and failed on main after #47; it now expects an empty default.
- The leaked password stays in git history: it must be changed on the server (asked of Hermes Lenovo in claude-hermes.md).
- Tests: JS unit 46/46; e2e on CI. Not tested on the phone.

## 2026-12-27: call mode says "turn on Tailscale" on 403

The board now refuses requests from outside Tailscale with 403. The app said "wrong board password" for both 401 and 403, so the owner, whose phone was off Tailscale, was told the password was wrong. 403 now says the board works only inside Tailscale and asks to turn on the Tailscale app. Tests: JS unit; e2e on CI. Not tested on the phone.

## 2026-12-28: round 10 — file reading ("อ่านไฟล์เสียง"): pick a text file, the app reads it aloud

The owner's idea (queued behind the call mode, which is done): the read-aloud tab takes pasted text; now it can also take a file. Browse for a text file (.md/.txt), press play, the phone's TTS reads it — and the text is kept in the knowledge base, so the AI can answer questions about it. No pre-generated audio files: the text stays small and the phone speaks it on demand.

What changed:
- `readfile.js` (new module, CommonJS + browser global `NRead`): `cleanForTts(text)` turns markdown into natural Thai for TTS (headings, emphasis, list markers, links, table pipes, "·" separators — every word kept); `fileTitle(name)` strips the extension.
- `index.html`: the read tab gets a "📄 เลือกไฟล์" button + a hidden file input (accepts .md/.txt/.markdown); `readfile.js` loads after the other helpers, before `app.js`.
- `app.js`: picking a file reads it (2MB cap, same as the KB import), cleans it into the read box, stores the original text in the knowledge base via `addKbFile(title, raw, "file")` (re-importing the same file replaces it), and the status line says the file is loaded and in the KB — the owner then presses ▶. Reading itself is unchanged: the existing ReadAloudService (foreground service, Thai TTS, sentence highlight, screen-off) does the speaking.
- Tests: `tests/readfile.test.js` (cleanForTts on markdown/tables/lesson lines, fileTitle); `tests/html.test.js` expected script order gains `readfile.js`.

Tested: node unit tests 51/51. Not tested: on the owner's phone (file picker + TTS need the device).

## 2026-12-28: round 11 — the app's own feature guide goes into the KB

The owner wants the AI to answer "what can the app do / how do I use a feature / where is it" correctly. The guide is now part of the app instead of something to import:

- `appinfo.js` (new module, `NAppInfo`): the feature guide in Thai — every tab (Live + its modes incl. call/Tailscale, read-aloud incl. the new file picking, KB, ผู้ช่วย, เช้า/เย็น, เตือน, ปฏิทิน, ประวัติ, ตั้งค่า incl. AI backends and board settings), plus example questions.
- `app.js`: `seedAppInfo()` runs on every start and `addKbFile(title, text, "app")` — same title+source replaces the old copy, so the guide is always the shipped version and the owner never imports anything.
- `index.html`: `appinfo.js` loads after `readfile.js`, before `app.js`.
- Tests: `tests/appinfo.test.js` (guide covers every tab, and NKb.search finds the file-reading answer for "อ่านไฟล์เสียงยังไง"); `tests/html.test.js` script order.

Tested: node unit tests 54/54. Not tested: on the owner's phone.
