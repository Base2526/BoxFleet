# โครงสร้าง Box Phone Desktop 0.3.5

## เส้นทางฟีเจอร์ปัจจุบัน

`src/main.tsx` ส่งคำขอผ่าน `electron/preload.cjs` เข้าสู่ `electron/main.cjs` แล้ว `backend/core.cjs` ตรวจบทบาท ตัวตนเครื่อง connection/transport และ session ก่อนส่งไป ADB, Agent หรือ STF หน้าต่างควบคุมแยกใช้ `electron/detached-preload.cjs` ที่มี API เพียงภาพ สถานะ และ input ตาม allowlist; main ผูกหน้าต่างกับ device ID, connection, transport, host, session และผู้ใช้ทุกคำขอ ไม่มี Node หรือ shell ใน renderer

หน้าต่างแยกเป็น `BrowserWindow` ปกติ ไม่มี always-on-top หรือ dock คำสั่ง clipboard ที่มีเป็น Android copy/paste keyevent ไม่อ่าน clipboard ของคอม และ notification ที่มีเป็นการเปิด/ปิดแผง ไม่อ่านรายการหรือเนื้อหา (`backend/providers.cjs`, `backend/commands.cjs`)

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
  REST[Box Phone Operator HTTPS] --> C
  C --> D[ADB ในเครื่อง]
  C --> A[Apple บน Mac]
  C --> BA[Box Phone Agent]
  C --> S[STF adapter ใน backend]
  S -->|Bearer REST บัญชี ทะเบียน จอง คืน| API[STF API]
  S -->|session cookie และ Socket.IO input| WS[STF WebSocket]
  S -->|JPEG ผ่าน display.url| P[Linux Android providers]
  API --> P
  WS --> P
  S -->|multipart ไฟล์ที่เลือก| STORE[STF Storage]
  STORE --> P
```

เส้นทาง STF อยู่ใน backend/stf.cjs ชื่อโฮสต์ของระบบ STF และชื่อ Linux provider เป็นคนละค่า สิทธิ์ของ Box Phone ใช้ AsyncLocalStorage และการล็อกเครื่องในคิว ก่อนส่งจะตรวจทั้ง UUID, runtime channel และการจองที่ STF ยืนยัน Token และ cookie อยู่ใน backend ระหว่างเปิดแอป หน้าต่างลงชื่อเข้าใช้มี session แยกและล้าง storage หลังยืนยัน การเปิด React จอเดิมใช้งานต่อได้ทั้ง ADB, Agent และ Apple [คู่มือ STF และ interface](stf.md)

## เส้นทางที่สืบต่อจากรุ่น 0.2.0

React ส่งคำขอที่ระบุชื่อผ่าน preload ของ Electron เข้าสู่ Coordinator ใน backend/core.cjs การเปิดผ่าน REST ใช้ HTTPS ใน backend/operator.cjs ทั้งสองทางเรียก Coordinator และสิทธิ์ชุดเดียวกัน หน้าต่างหลักเปิด context isolation, sandbox และปิด Node integration

Coordinator แปลง UUID ในทะเบียนเป็นโฮสต์ serial และตัวระบุการเชื่อมต่อแต่ละครั้ง DeviceAgent ตรวจซ้ำตอนออกจากคิวและเลือก ADB transport ที่ตรวจพบ การเปลี่ยน serial ที่ USB path เดิมต้องยืนยัน Android และ Apple อยู่หลัง FleetProvider ซึ่งประกาศความสามารถรายอุปกรณ์ ชุดทดสอบสังเคราะห์ใช้ SimProvider แทนทั้งโฮสต์

คำสั่งเคลื่อนผ่านคิวรวม คิวต่อโฮสต์ และการล็อกอุปกรณ์ทีละคำสั่ง การจองและสิทธิ์ตรวจเมื่อคิวพร้อมส่ง ค่าที่ขาดการตอบรับมีสถานะ unknown งานและ audit มี correlation ID และเวลา Agent รับชุดคำสั่งจำกัดผ่านโปรโตคอล 2 ไฟล์ถูกส่งเป็นเนื้อหาพร้อมแฮช ตรวจ SHA-256 บนโฮสต์ก่อนใช้ แล้วล้าง staging

Android ส่ง H.264 จาก screenrecord ผ่าน FFmpeg บนโฮสต์ ส่ง JPEG ล่าสุดให้ renderer พร้อมลำดับและเวลา จอรวมแบ่งหน้า จอสดมีเพดานต่อ Agent และหมดอายุเมื่อหยุดอ่าน Renderer เขียน WebM บน Coordinator ผ่าน IPC เป็นชิ้น อุปกรณ์ iOS ใช้ xcdevice หรือ simctl และ adapter สำหรับ Appium session ที่ผูก UDID

JsonStore เขียนไฟล์ชั่วคราวและ rename บน filesystem เดียวกัน เก็บผลล่าสุดและ snapshot ของ Macro บันทึกรอบ scheduler ก่อนส่ง คิวที่เคยรันแล้วแอปปิดจะถูกทำเครื่องหมาย interrupted เพื่อให้ผู้ใช้ตรวจผล เมื่อพื้นที่จัดเก็บหรือไฟล์หลักเสีย ให้ใช้สำเนาที่ตรวจสอบแล้ว

โหลดจำลองใช้สองโปรเซสโฮสต์บน Mac เครื่องเดียว ตัวเลข 10–200 ในชุดนี้ระบุจำนวนรายการทะเบียน แต่ละรอบรายงานจำนวนรับคำสั่งและจำนวนจอสดแยกกัน รายละเอียดการวัดอยู่ใน load-results.json
