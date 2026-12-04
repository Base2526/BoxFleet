# โครงสร้าง BoxFleet 0.3.8

## แผนตรวจวิดีโอแบบมีผู้ใช้ยืนยันในซอร์สปัจจุบัน

หน้า `src/VideoQaPage.tsx` ใช้ preload/IPC แบบ allowlist ผ่าน `electron/main.cjs` ไปยัง `backend/video-qa-service.cjs` ซึ่งใช้ทะเบียนและตัวตรวจรูปแบบใน `backend/video-qa.cjs` ข้อมูล `videoQaSources`, `videoQaVideos`, `videoQaViewers`, `videoQaPlans` และ `videoQaRuns` อยู่ใน `JsonStore`/ไฟล์สำรองเดิม การนำเข้า CSV/TSV จะตรวจทั้งชุดและบันทึกด้วยไฟล์ชั่วคราว/rename ของ store; หากเขียนไม่ได้ ค่าในหน่วยความจำไม่เปลี่ยน ข้อมูลเก่าที่ไม่มีฟิลด์เหล่านี้ใช้รายการว่างโดยไม่เปลี่ยน schema version ของไฟล์เดิม

แผนมีสองโหมด: `distribute` แบ่งวิดีโอให้เครื่อง และ `compare` ให้ทุกเครื่องตรวจรายการเดียวกัน จำกัด 20 รอบ, กำหนดเวลาเริ่ม/ระยะห่างรอบ/เวลาสิ้นสุดภายใน 90 วัน, 2,000 รายการต่อแผน และเก็บผลไม่เกิน 10 รอบใน snapshot/store โดยตัดเฉพาะรอบเก่าที่จบแล้วพร้อมเพิ่มตัวนับ `videoQaRunsPruned` ตัวเลือก `autoQueue` ให้ `tickSchedules()` สร้างรอบรายการรอตรวจครั้งเดียวเมื่อถึงเวลา โดยบันทึก `autoQueuedAt` และ `autoRunId` กับรอบตรวจในการเขียนเดียวกัน; ถ้าเลยเวลาสิ้นสุดหรือสิทธิ์ผู้สร้างไม่พร้อม จะปิดตัวเลือกพร้อมรหัสเหตุผล งานแต่ละรายการผูก device identity, connection, transport, actor, reservation generation และ STF session เมื่อผู้ใช้เริ่มตรวจ; ค่า binding ภายในไม่ถูกส่งไป renderer และถูกตัดจากไฟล์สำรอง การเปิดรายละเอียดเครื่องและคำสั่งจริงยังผ่าน Coordinator เดิม งานนี้ไม่ได้เปิด URL หรือแตะหน้าจอให้อัตโนมัติและไม่ใช้ Agent protocol ใหม่ `backend/video-qa-adapters.cjs` ประกาศ capability อัตโนมัติของ Facebook, Instagram, TikTok และ Shopee เป็น `false` ทุกตัวจนกว่าจะมีหลักฐานตรวจรับจริง

ผล `completed` หมายถึงผู้ใช้กดยืนยันว่าเห็นวิดีโอปกติจบ; `monitored` คือผู้ใช้ยืนยัน Live หลังครบระยะเวลาขั้นต่ำ ทั้งคู่เป็นหลักฐานจากผู้ใช้ ไม่ใช่หลักฐานจากตัวเล่นหรือยอดแพลตฟอร์ม `failed` คือผู้ใช้พบปัญหาและระบุ reason code; `unknown` คือไม่พอจะตัดสินหรือ binding เปลี่ยน `videoQaObserve` เก็บ hash ภาพในหน่วยความจำเพื่อเปรียบเทียบตัวอย่างอย่างน้อย 2 วินาทีห่างกัน บันทึกเพียงจำนวนตัวอย่าง/จำนวนภาพที่เปลี่ยน ไม่เก็บภาพหรือ hash ใน journal/log ภาพเปลี่ยนไม่ยืนยันว่าเป็นวิดีโอเป้าหมายหรือเล่นจบ

`videoQaRuns` เป็น journal สำหรับผลรายรายการ ส่วน audit คำสั่งเดิมยังเป็นหลักฐานการส่ง input ของ BoxFleet; diagnostic log แบบ JSON Lines รับ `VIDEO_QA_EVENT` ที่มีชื่อฟีเจอร์จาก allowlist, `planId`, `runId`/`jobId` (ค่าเดียวกันสำหรับรอบตรวจ), `correlationId` รายรายการ และรหัสเครื่องที่ถูกแทนค่าเมื่อส่งออก การสร้างคิวและการข้ามคิวบันทึก event ระดับฟีเจอร์โดยไม่เก็บ URL การขอตัวอย่างภาพจาก Agent รุ่นปัจจุบันส่ง `correlationId` เดียวกันและ Agent บันทึก `AGENT_FEATURE` โดยไม่เก็บภาพ; Agent รุ่นเก่าจะเพิกเฉยต่อฟิลด์เพิ่ม ไม่บันทึก URL, ชื่อเพจ, ตัวตนผู้ดู, ข้อความบนภาพ หรือ payload รายงาน JSON ที่ผู้ดูแลเลือกส่งออกเป็นคนละไฟล์กับ log วินิจฉัย และมีชื่อภายใน/รหัสอุปกรณ์ จึงต้องจัดการตามสิทธิ์ข้อมูลขององค์กร

จอสดเดิมใช้ ADB `screenrecord`/FFmpeg และ scrcpy สำหรับ MP4 บน Android local; `uiautomator dump` ใช้กับคำสั่งค้นองค์ประกอบเดิม งานใหม่นี้ยังไม่ติดตั้ง Appium UiAutomator2, MobileRun หรือ MobileAgent เพราะไม่มีตัวตรวจเป้าหมายและจุดจบที่ผ่านการตรวจบนแอปจริง การนำ AI มาใช้ภายหลังต้องเสนอ action จากภาพ/UI ล่าสุด แล้วให้ Coordinator ตรวจเครื่อง สิทธิ์ และ session ก่อนส่ง; ไม่เปิด ADB หรือ shell ให้ renderer/AI

## เส้นทางฟีเจอร์ปัจจุบัน

`src/main.tsx` ใช้ `window.boxFleet` ผ่าน `electron/preload.cjs` และ IPC `boxfleet:*` เข้าสู่ `electron/main.cjs` แล้ว `backend/core.cjs` ตรวจบทบาท ตัวตนเครื่อง connection/transport และ session ก่อนส่งไป ADB, Agent หรือ STF หน้าต่างควบคุมแยกใช้ `electron/detached-preload.cjs` ที่มี API เพียงภาพ สถานะ และ input ตาม allowlist; main ผูกหน้าต่างกับ device ID, connection, transport, host, session และผู้ใช้ทุกคำขอ ไม่มี Node หรือ shell ใน renderer

`electron/profile.cjs` คัดลอกไฟล์ข้อมูลและ Chromium Local Storage จากโปรไฟล์ Desktop เดิมไปโปรไฟล์ `boxfleet` เฉพาะเมื่อยังไม่มีข้อมูลใหม่ และไม่แก้ต้นฉบับ `src/main.tsx` ย้ายค่า `box-nav` เป็น `boxfleet-nav` เมื่ออ่านครั้งแรก `backend/env.cjs` ให้ `BOXFLEET_*` มาก่อน `BOX_PHONE_*` เพื่อให้ Agent และการตั้งค่าเดิมยังใช้ได้ โปรโตคอล Agent `/v1` รุ่น 2 และ package `th.boxphone.input` ของ APK ที่ลงนามแล้วคงเดิม ตัวติดตั้ง Windows ใช้ `appId` ใหม่และ NSIS GUID เดิมเพื่อรักษาเส้นทางอัปเกรด

หน้าต่างแยกเป็น `BrowserWindow` ที่ผูกกับตัวตนเครื่อง connection/transport/session และ actor เช่นเดิม บน Windows/macOS ผู้ใช้เลือก `setAlwaysOnTop` ตอนเปิดได้; Linux ใช้หน้าต่างแยกปกติ ไม่มี dock `src/macro-shortcut.ts` กรอง F2 เมื่อกำลังอัด Macro โดยเว้นช่องกรอกและ dialog อื่น `backend/desktop-clipboard.cjs` อ่าน clipboard คอมใน Electron main เฉพาะเมื่อกดปุ่ม ตรวจสิทธิ์/capability/connection/session และส่ง `text` ผ่าน Coordinator; audit/journal/diagnostic เก็บชนิดคำสั่งกับผล ไม่เก็บข้อความ Android copy/paste keyevent ยังแยกจากทางนี้ และ notification ยังมีเพียงเปิด/ปิดแผง (`backend/providers.cjs`, `backend/commands.cjs`)

แผนไฟล์รายช่องใน `backend/slot-files.cjs` อ่านเฉพาะโฟลเดอร์ตามหมายเลขช่องในทะเบียน เก็บ token แผนในหน่วยความจำของ Coordinator 5 นาที Preview ไม่ส่ง path ไฟล์ให้ renderer งานใช้ journal รายขั้นเดียวกับ Macro และ `backend/transfer.cjs` ตรวจ SHA-256 อีกครั้งก่อน dispatch ทุกไฟล์ การเปลี่ยนช่องหรือ connection ปิดทางส่งก่อนออกคิว ผล unknown ไม่ถูกส่งซ้ำอัตโนมัติ Agent รับไฟล์พร้อม hash และส่งค่า `mediaScan` ไป provider; Android ตรวจ MediaStore หลัง broadcast หากยืนยันไม่ได้จะเป็น unknown

การส่งออก APK ใช้ `pm path` และอ่านทุก base/split APK ภายใต้ขนาดจำกัดใน `backend/providers.cjs` ข้าม Agent ได้ผ่าน `/v1/action` ที่ผูก serial, transport และ connection `backend/apk-export.cjs` ตรวจชื่อ ขนาด และ hash ของทุกส่วนก่อนบันทึกเป็นโฟลเดอร์ใหม่พร้อม `manifest.json` STF/iOS/simulator ไม่มี capability นี้ คำสั่งล้าง/ถอนแอปยังต้องผ่าน preview และ dialog ใน Electron main

`backend/media.cjs` นับเฟรมต้นทางจาก screenrecord/FFmpeg สำหรับการตรวจ 60 fps เมื่อผู้ใช้สั่งเอง หลักฐานผูก connection และหมดอายุใน 10 นาที UI แสดง FPS ที่รับจริง ค่าเป้าหมาย และเฟรมค้าง จอรวมลดจำนวนจอสดตามทรัพยากรที่อ่านได้; STF ไม่ประกาศ 60 fps `backend/adb-key.cjs` ตรวจ private key นอกรีโปและสิทธิ์ไฟล์ แล้วรีสตาร์ต ADB server เมื่อไม่มีงาน/จอ/การจอง กุญแจอยู่ใน environment ของ process เท่านั้นและการอนุญาตของเครื่องยังแยกจากการพบ key

คลังคำสั่ง `backend/commands.cjs` และสคริปต์ `backend/script.cjs` เป็น allowlist ไม่มี JavaScript/shell ทั่วไป สคริปต์จำกัด 20 ขั้น ข้อความรวม 8 KiB รอรวม 120 วินาที และพร้อมกันไม่เกิน 4 เป้าหมาย `backend/core.cjs` ตั้ง deadline สูงสุด 180 วินาทีและไม่เริ่มขั้นถัดไปเมื่อเลยกำหนด คำสั่งที่ส่งแล้วอาจจบหลัง deadline และยังต้องเก็บผลตามจริง ทุกขั้นผ่าน Coordinator และตรวจสิทธิ์ใหม่ก่อนส่ง

Coordinator ตรึง UUID, เส้นทาง, รุ่นการเชื่อมต่อ, รุ่นการจอง และคำสั่งที่ขยายตามเป้าหมายก่อนเริ่มคิว ใน `backend/journal.cjs` งานที่ลองต่อเชื่อมกับงานแม่และคัดลอกผลรายขั้น การบันทึกลิงก์งานและรายการเป้าหมายในการเขียนครั้งเดียวป้องกันการคลิกซ้อน

ก่อนส่ง input แต่ละ provider เรียกจุดบันทึกสถานะ sending หลังตรวจ session และ target ที่จะใช้จริง เมื่อได้รับผลยืนยันจึงบันทึกผลและเวลาจบ หาก process หยุดระหว่างบันทึก sending กับส่งจริง การเปิดครั้งต่อไปแสดง “ไม่ทราบผล” การส่งไฟล์ผ่านสำเนาชั่วคราวที่ตรวจ digest ซ้ำก่อน dispatch แต่ละเป้าหมาย ไฟล์ชั่วคราวใช้สิทธิ์เฉพาะเจ้าของและล้างหลังใช้ รวมถึงเก็บกวาดโฟลเดอร์ของ process เก่าที่สิ้นสุดแล้ว

React ขอ preview หนึ่งครั้งต่อการเลือก Backend ใช้ทะเบียนหนึ่ง snapshot ต่อคำขอและตรวจสิทธิ์ใหม่เมื่อถึงคิว ภาพสดผูกกับ UUID, connection และ session ค่า sequence ของแต่ละจอกำหนดความสดในการรับภาพ การอ่านเฟรม Agent ที่เครือข่ายสะดุดทำซ้ำด้วย handle เดิม สิทธิ์และ transport ยังคงต้องผ่านการตรวจ

## เส้นทาง provider จากรุ่น 0.3.0

```mermaid
flowchart LR
  UI[React ภาษาไทย] --> IPC[Electron IPC]
  IPC --> C[Coordinator และคิวรายเครื่อง]
  REST[BoxFleet Operator HTTPS] --> C
  C --> D[ADB ในเครื่อง]
  C --> A[Apple บน Mac]
  C --> BA[BoxFleet Agent]
  C --> S[STF adapter ใน backend]
  S -->|Bearer REST บัญชี ทะเบียน จอง คืน| API[STF API]
  S -->|session cookie และ Socket.IO input| WS[STF WebSocket]
  S -->|JPEG ผ่าน display.url| P[Linux Android providers]
  API --> P
  WS --> P
  S -->|multipart ไฟล์ที่เลือก| STORE[STF Storage]
  STORE --> P
```

เส้นทาง STF อยู่ใน backend/stf.cjs ชื่อโฮสต์ของระบบ STF และชื่อ Linux provider เป็นคนละค่า สิทธิ์ของ BoxFleet ใช้ AsyncLocalStorage และการล็อกเครื่องในคิว ก่อนส่งจะตรวจทั้ง UUID, runtime channel และการจองที่ STF ยืนยัน Token และ cookie อยู่ใน backend ระหว่างเปิดแอป หน้าต่างลงชื่อเข้าใช้มี session แยกและล้าง storage หลังยืนยัน การเปิด React จอเดิมใช้งานต่อได้ทั้ง ADB, Agent และ Apple [คู่มือ STF และ interface](stf.md)

## เส้นทางที่สืบต่อจากรุ่น 0.2.0

React ส่งคำขอที่ระบุชื่อผ่าน preload ของ Electron เข้าสู่ Coordinator ใน backend/core.cjs การเปิดผ่าน REST ใช้ HTTPS ใน backend/operator.cjs ทั้งสองทางเรียก Coordinator และสิทธิ์ชุดเดียวกัน หน้าต่างหลักเปิด context isolation, sandbox และปิด Node integration

Coordinator แปลง UUID ในทะเบียนเป็นโฮสต์ serial และตัวระบุการเชื่อมต่อแต่ละครั้ง DeviceAgent ตรวจซ้ำตอนออกจากคิวและเลือก ADB transport ที่ตรวจพบ การเปลี่ยน serial ที่ USB path เดิมต้องยืนยัน Android และ Apple อยู่หลัง FleetProvider ซึ่งประกาศความสามารถรายอุปกรณ์ ชุดทดสอบสังเคราะห์ใช้ SimProvider แทนทั้งโฮสต์

คำสั่งเคลื่อนผ่านคิวรวม คิวต่อโฮสต์ และการล็อกอุปกรณ์ทีละคำสั่ง การจองและสิทธิ์ตรวจเมื่อคิวพร้อมส่ง ค่าที่ขาดการตอบรับมีสถานะ unknown งานและ audit มี correlation ID และเวลา Agent รับชุดคำสั่งจำกัดผ่านโปรโตคอล 2 ไฟล์ถูกส่งเป็นเนื้อหาพร้อมแฮช ตรวจ SHA-256 บนโฮสต์ก่อนใช้ แล้วล้าง staging

Android ส่ง H.264 จาก screenrecord ผ่าน FFmpeg บนโฮสต์ ส่ง JPEG ล่าสุดให้ renderer พร้อมลำดับและเวลา จอรวมแบ่งหน้า จอสดมีเพดานต่อ Agent และหมดอายุเมื่อหยุดอ่าน Renderer เขียน WebM ผ่าน IPC เป็นชิ้น; main ตรึง connection/session ระหว่างบันทึก ลบไฟล์ชั่วคราวเมื่อยกเลิกหรือปิด และไม่รายงานสำเร็จเมื่อไม่มีข้อมูลหรือ header ไม่ใช่ WebM MP4 ผ่าน scrcpy เฉพาะ Android local ตรึง connection และ actor; การหยุดตรวจว่าไฟล์ไม่ว่างและมี `ftyp` แต่ยังไม่ใช่การรับรองว่าเล่นได้ อุปกรณ์ iOS ใช้ xcdevice หรือ simctl และ adapter สำหรับ Appium session ที่ผูก UDID โดยตรวจ UDID ซ้ำก่อนภาพนิ่ง/คำสั่ง; ยังไม่มี iOS live media หรือเส้นทาง IPA/ไฟล์ที่ยืนยันปลายทางได้

JsonStore เขียนไฟล์ชั่วคราวและ rename บน filesystem เดียวกัน เก็บผลล่าสุดและ snapshot ของ Macro บันทึกรอบ scheduler ก่อนส่ง คิวที่เคยรันแล้วแอปปิดจะถูกทำเครื่องหมาย interrupted เพื่อให้ผู้ใช้ตรวจผล เมื่อพื้นที่จัดเก็บหรือไฟล์หลักเสีย ให้ใช้สำเนาที่ตรวจสอบแล้ว

`backend/diagnostic-log.cjs` เก็บ log วินิจฉัยแยกจาก `backend/store.cjs` ใน Electron `userData/diagnostic-logs/` ไฟล์ `diagnostic-0.jsonl` เป็น JSON Lines schema version 1; event code, outcome, reason และ stage ผ่าน allowlist เท่านั้น Coordinator บันทึกการเปลี่ยนสถานะโฮสต์/เครื่อง วงจรคำสั่ง งาน การจอง จอสด และ scheduler; Electron main บันทึกวงจรแอป การเข้าถึง renderer และผลระดับฟีเจอร์ เช่น STF login, wireless pairing, วิดีโอ, backup และ ADB key; REST Operator บันทึกผลคำขอสำคัญ ไม่มี IPC ให้ renderer เขียน record หรือเลือกฟิลด์เอง จึงไม่บันทึกทุกคลิก ทุก poll หรือทุกเฟรม

คิว diagnostic จำกัด 1,000 record และระบายด้วย `setImmediate` ครั้งละไม่เกิน 10 record การเขียน/หมุนไฟล์ยังใช้ filesystem แบบ synchronous ในแต่ละชุด จึงลดการยึด event loop เมื่อเหตุการณ์ถี่ แต่ไม่รับประกันเวลาไม่บล็อกบนดิสก์ที่ช้ามาก การเขียน diagnostic ล้มเหลวไม่เปลี่ยนผลคำสั่ง; audit และ journal ใน JsonStore ยังบันทึก `sending` ก่อน dispatch และรักษา `unknown` เมื่อขาดคำยืนยัน งานที่เคยรันแล้วแอปปิดใช้กฎ recovery ของ journal เดิม `run-state.json` ระบุได้เพียงว่ารอบก่อนยังไม่บันทึกการปิดสมบูรณ์ ไม่ใช่หลักฐานสาเหตุ crash

Agent แยกโปรเซสเขียน log ใต้ `~/.boxfleet-agent/diagnostic-logs/` โดยค่าเริ่มต้น หรือใต้โฟลเดอร์แม่ที่กำหนดด้วย `BOXFLEET_AGENT_LOG_DIR` เมื่อผู้ดูแลส่งออก Coordinator จึงเรียก `/v1/diagnostic` ด้วย Agent token เดิมและดึงข้อมูลที่คัดฟิลด์แล้ว `correlationId` เชื่อม `COMMAND_*` กับ `AGENT_ACTION` และเชื่อม wireless/จอสดกับ `AGENT_FEATURE`; scheduler ใช้ `runId`, `scheduleId` และ `jobId` รหัส actor/host ที่กำหนดเองถูก HMAC ด้วยกุญแจในโปรไฟล์ก่อนเขียน แล้วแทนค่าอีกครั้งต่อไฟล์ส่งออก `sourceAlias` เชื่อมแหล่ง Agent กับ `hostId` ฝั่ง Coordinator โดยไม่เผยค่าจริง

Logger คัดฟิลด์แบบ allowlist ไม่ serialize action, response, snapshot หรือ error ทั้งก้อน ไฟล์จำกัด 2 MiB × 5 และลบไฟล์เก่าเมื่อเขียน/ส่งออกหลัง 14 วัน บน POSIX ใช้โฟลเดอร์ 0700 และไฟล์ 0600; Windows อาศัย ACL ของ `userData` การส่งออกผ่านสิทธิ์ admin เลือก 24 ชั่วโมง/7 วัน/14 วัน จำกัด 10,000 record และแทน `deviceId`, `hostId`, `actorId`, `connectionId`, `sessionId` ด้วยรหัส HMAC เฉพาะไฟล์นั้น หลักฐาน Agent จำกัด response ที่ 2 MiB คัดช่วงเวลาด้วยเวลาของไฟล์ส่งออก และเลือก 500 เหตุการณ์ล่าสุดต่อแหล่งโดยนับส่วนที่ตัดได้ `truncated` จาก Agent ยังคงอยู่แม้ไม่ทราบจำนวนที่ตัด ส่วน `correlationId` และ `jobId` เป็น UUID ภายในสำหรับโยงกับ audit/jobs ที่ผู้มีสิทธิ์ดูได้ ไม่รวมเนื้อหาไฟล์หรือภาพ

โหลดจำลองใช้สองโปรเซสโฮสต์บน Mac เครื่องเดียว ตัวเลข 10–200 ในชุดนี้ระบุจำนวนรายการทะเบียน แต่ละรอบรายงานจำนวนรับคำสั่งและจำนวนจอสดแยกกัน รายละเอียดการวัดอยู่ใน load-results.json
