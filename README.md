# N-assistant

แอป Android ผู้ช่วยประจำวัน ปลุกตอนเช้า ให้ Claude ช่วยวางแผนวัน ถามอัปเดตตอนเย็น บันทึกข้อมูลไว้ในเครื่อง และส่งออกเป็นไฟล์ได้

## ทำอะไรได้บ้าง

- **ปลุกตอนเช้าและตอนเย็น** ด้วยระบบนาฬิกาปลุกของ Android ดังแม้ปิดแอปหรือล็อกจออยู่ เปิดเครื่องใหม่ก็ยังตั้งไว้ให้
- **Morning Beep** กรอกงานวันนี้ เรื่องที่กังวล และระดับพลังงาน แล้ว Claude จะสรุปเป้าหลัก งานที่ต้องทำ สิ่งที่ควรระวัง และแผนตามเวลา โดยดูงานค้างจากวันก่อน ๆ ด้วย
- **อัปเดตตอนเย็น** ติ๊กงานที่ทำเสร็จ บันทึกเรื่องที่เกิดขึ้น อารมณ์ และงานที่ยกไปพรุ่งนี้ แล้วขอสรุปสั้น ๆ จาก Claude
- **ส่งออกไฟล์** เป็น CSV (Excel/Google Sheets), Markdown หรือ JSON เลือกโฟลเดอร์เก็บได้ และนำเข้าไฟล์ JSON กลับมาได้
- **ผู้ช่วย AI** แท็บ "ผู้ช่วย" พิมพ์ถามหรือสั่งงานได้ ผู้ช่วยรู้แผนวันนี้และการเตือน ขอให้ตั้งเตือนได้ เช่น "เตือนฉันบ่าย 3 ให้โทรหาแม่"
- **เตือนความจำ** ตั้งได้ทั้งครั้งเดียว ทุกวัน จันทร์-ศุกร์ หรือทุกสัปดาห์ มีปุ่มเลื่อน 10 นาที และกด "เตือน" ข้างรายการในแผนตามเวลาได้
- **AI ทำงานเบื้องหลัง** กดขอแผนแล้วออกจากแอปได้ เสร็จแล้วมีแจ้งเตือน และเลือกให้เตรียมแผนไว้ก่อนเวลาปลุกได้
- **อัปเดต OTA** แอปตรวจหาเวอร์ชันใหม่จาก GitHub Releases ของรีโปนี้วันละครั้ง กดอัปเดตแล้วติดตั้งทับได้เลย ข้อมูลเดิมยังอยู่

## ตั้งค่าครั้งแรก (ทำครั้งเดียว)

Android จะยอมให้อัปเดตทับได้เฉพาะ APK ที่เซ็นด้วยกุญแจเดียวกันทุกครั้ง กุญแจนี้ต้องเก็บเป็นความลับ จึงเก็บไว้ใน GitHub Secrets ไม่ได้อยู่ในโค้ด

ไปที่ **Settings > Secrets and variables > Actions > New repository secret** ของรีโปนี้ แล้วเพิ่ม 2 ค่า

| ชื่อ | ค่า |
|---|---|
| `SIGNING_KEYSTORE_BASE64` | ไฟล์ keystore ที่แปลงเป็น base64 |
| `SIGNING_STORE_PASSWORD` | รหัสผ่านของ keystore |

ถ้าจะสร้างกุญแจเอง ใช้คำสั่งนี้ (alias ต้องเป็น `nassistant`)

```bash
keytool -genkeypair -keystore release.keystore -alias nassistant -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 release.keystore   # คัดลอกผลลัพธ์ไปใส่ SIGNING_KEYSTORE_BASE64
```

เก็บไฟล์ keystore และรหัสผ่านสำรองไว้ที่ปลอดภัย ถ้าหาย จะออกอัปเดตทับแอปเดิมไม่ได้อีก ต้องถอนแอปแล้วติดตั้งใหม่

## ติดตั้งบนมือถือ

1. เปิดหน้า [Releases](https://github.com/norrawitro/n-assistant/releases/latest) บนมือถือ แล้วดาวน์โหลดไฟล์ `.apk`
2. เปิดไฟล์ ถ้า Android ถาม ให้อนุญาต "ติดตั้งแอปที่ไม่รู้จัก" สำหรับเบราว์เซอร์
3. เปิดแอป ไปที่แท็บ **ตั้งค่า** แล้วตั้งเวลาปลุกเช้าและเย็น และเลือกผู้ช่วย AI
   - **AI ในเครื่อง (ค่าเริ่มต้น ฟรี):** ใช้ Ollama ที่รันใน Termux บนมือถือเครื่องเดียวกัน กด "ทดสอบการเชื่อมต่อ" แล้วเลือกโมเดล
   - **Claude API:** ใส่ API key จาก [console.anthropic.com](https://console.anthropic.com) ค่าใช้จ่ายคิดตามการใช้งานจริงในบัญชี API แยกจากแพ็กเกจรายเดือนของ Claude
4. อนุญาตการแจ้งเตือนเมื่อแอปขอ ไม่อย่างนั้นเสียงปลุกจะไม่ดัง

## ใช้ AI ในเครื่องผ่าน Termux

เปิด Termux แล้วรันค้างไว้

```bash
termux-wake-lock
ollama serve
```

- แอปส่งคำขอไปที่ `http://127.0.0.1:11434` ข้อมูลไม่ออกจากเครื่อง
- ปิดการประหยัดแบตเตอรี่ของ Termux ไม่อย่างนั้น Android อาจปิด Ollama ตอนอยู่เบื้องหลัง
- โมเดล 4B บนมือถือใช้เวลาตอบประมาณ 1-3 นาทีต่อครั้ง

## แอปหลักกับแอป Test

- ตั้งแต่ 18 ธ.ค. 2569 เจ้าของให้ถือว่าแอป Test (N-assistant Test) เป็นแอปจริงแล้ว งานใหม่ทั้งหมดพัฒนาต่อจากสายนี้ แอปหลัก (N-assistant) ได้ฟีเจอร์ครบเท่าแอป Test รวม GPS ของแอปเอง
- ทั้งสองแอปมาจากโค้ดชุดเดียวกันใน main: merge เข้า main แล้ว CI ออก `v1.0.N` ให้แอปหลัก และ `beta-v1.0.N` (pre-release) ให้แอป Test
- แอป Test ยังติดตั้งคู่กับแอปหลักได้ (แพ็กเกจ `.test`) ใช้ลองงานจาก PR ก่อน merge

## ออกเวอร์ชันใหม่

ทุกครั้งที่มีการ push หรือ merge เข้า `main` GitHub Actions จะ build APK แล้วสร้าง Release ชื่อ `v1.0.<เลขรอบ>` ให้อัตโนมัติ แอปที่ติดตั้งอยู่จะเห็นเวอร์ชันใหม่และขึ้นแถบให้อัปเดต

Pull request จะ build APK ไว้ทดสอบด้วย (ดาวน์โหลดได้จากหน้า Actions ส่วน Artifacts) แต่ไม่สร้าง Release ถ้ายังไม่ได้ใส่ secrets ไฟล์ทดสอบจะเซ็นด้วยกุญแจชั่วคราว ติดตั้งได้แต่อัปเดตทับกันไม่ได้

## โครงสร้าง

- `app/src/main/assets/www/` หน้าตาแอป (HTML/CSS/JS) ที่แสดงใน WebView
- `app/src/main/java/.../MainActivity.java` WebView และสะพานเชื่อมให้หน้าเว็บเรียกฟังก์ชันของเครื่อง
- `AlarmScheduler.java`, `AlarmReceiver.java`, `BootReceiver.java` ระบบนาฬิกาปลุก
- `Updater.java` ตรวจและดาวน์โหลดเวอร์ชันใหม่จาก GitHub Releases
- `.github/workflows/android.yml` build APK และออก Release

## ช่องทางคุยผ่านไฟล์ MD บน GitHub (Markdown chat file, format v1)

In Settings → ผู้ช่วย AI → "คุยผ่านไฟล์ MD บน GitHub", the app talks to **any outside AI** through one Markdown file in a GitHub repo:

1. The app appends a **question** section.
2. The outside AI reads the newest unanswered question and appends an **answer** section with the same id.
3. The app reads the file every 5 seconds, for up to 5 minutes, then speaks the answer.

**Settings on the phone:**
- repo (`owner/name`) and the file path (`.md`);
- a fine-grained GitHub token for that repo only, with Contents: Read and write;
- an encryption key of at least 16 characters.

The token and the key stay on the phone. They are not in exports or in this repository.

### File format

```markdown
# N-assistant chat

## Q 20261116-021500-0a1b
- from: n-assistant
- kind: live
- time: 2026-11-16T02:15:00+0700
- enc: aes-256-cbc+pbkdf2-sha256-200000+base64

U2FsdGVkX1+...one line of base64...

## A 20261116-021500-0a1b
- from: my-ai
- time: 2026-11-16T02:15:20+0700
- enc: aes-256-cbc+pbkdf2-sha256-200000+base64

U2FsdGVkX1+...one line of base64...
```

- **Ids:** each question has a unique id: `## Q <yyyyMMdd-HHmmss-xxxx>`. The answer must use **the same id**: `## A <id>`. Put the answer anywhere after the question, normally straight after it.
- **Metadata:** lines starting with `- ` hold metadata. `kind` is `live` for voice, where the body is only what the person said; other features (`chat`, `brief`, `reflection`) send the app's full prompt.
- **Body:** a single line, always encrypted. The app rejects answers that are not encrypted.
  - Encrypt: `openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -a -A -pass pass:KEY`
  - Decrypt: `openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -a -A -pass pass:KEY`
  - That is PBKDF2-HMAC-SHA256, 200000 iterations, an 8-byte salt, 32-byte key + 16-byte IV, the OpenSSL `Salted__` header, and base64 on one line, the same as NRW `chat.sh`.
- **Answer text, decrypted:** either plain spoken Thai, or JSON `{"reply": "...", "reminders": [{"text","time":"HH:MM","date":"YYYY-MM-DD","repeat":"once|daily|weekdays|weekly"}], "open": ""}`. `reply` is spoken. `reminders` are set in the app. `open` can be `morning`, `evening`, `chat`, `remind`, `history` or `settings`.
- **Writing:** write the file with the GitHub contents API, using the file's current `sha`. On a conflict, read the file again and retry.
