# รุ่น 0.3.2 · สถานะการเชื่อมต่อ iPhone

ตรวจอุปกรณ์จริงบน Mac พบว่า xcdevice ยังให้ available ขณะ USB ไม่มี iPhone และ tunnel ของ CoreDevice ปิดอยู่ รอบต่อมาพบเครื่องทาง USB ตรวจการแก้ที่ backend/apple.cjs และ src/device-status.ts ทดสอบกรณีถอดสาย จับคู่เดิม เครือข่าย และ session หมดอายุด้วย `node --test tests/apple-presence.test.cjs` ผลการเปิด DMG จากโปรไฟล์ชั่วคราวอยู่ใน [ผลตรวจสถานะ](evidence/0.3.2/iphone-status.json)

# จุดรับช่วงงาน รุ่น 0.3.1

ซอร์สอยู่ที่ `/Users/s0mkidd/Desktop/Projects/blockphone` รุ่นนี้เริ่มจากการทำซ้ำ Macro 0.3.0 ที่พิมพ์ข้อความสองครั้ง รีเกรสชันอยู่ที่ `tests/core.test.cjs` หลักฐานรอบเก่าอยู่ใน `docs/evidence/recheck-0.3.0.json` และหลักฐานรอบใหม่อยู่ใน `docs/evidence/0.3.1/`

| ชุดงาน | ไฟล์เริ่มอ่านสำหรับ session ถัดไป | วิธีตรวจซ้ำ |
| --- | --- | --- |
| 1–2 ลองต่อรายขั้น การยืนยันก่อนส่งและกู้คืน | `backend/journal.cjs`, `backend/core.cjs`, `backend/store.cjs` | `node --test tests/release031.test.cjs`, `node scripts/journal-crash-check.cjs`, `node scripts/macro-retry-ui.cjs "$EXE"` |
| 3 สิทธิ์/การจอง | `backend/access.cjs`, `backend/operator.cjs`, `backend/stf.cjs` | `BOX_ROLE_EVIDENCE=/tmp/box-role-result.json node scripts/roles-check.cjs "$EXE"` |
| 4–6 ตรึงเครื่อง/ไฟล์ ภาพความล้มเหลวและความสดของจอ | `backend/transfer.cjs`, `backend/evidence.cjs`, `backend/media.cjs`, `src/Live.tsx` | `node --test tests/stf.test.cjs tests/coordinates.test.cjs tests/release031.test.cjs` และแล็บตาม `docs/stf-lab.md` |
| 7–8 ความจุและการย้ายรุ่น | `scripts/acceptance.cjs`, `scripts/migration-check.cjs`, `scripts/window-lifecycle.cjs` | `node scripts/acceptance.cjs "$EXE"` และ `node scripts/window-lifecycle.cjs "$EXE"` เมื่อเมานต์ DMG แบบอ่านอย่างเดียว |
| รุ่นแจกจ่าย | `package.json` และ `release/0.3.1/` | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` และ `shasum -a 256 -c SHA256SUMS.txt` ภายในโฟลเดอร์รุ่น |

ตั้ง `EXE` เป็นพาธเต็ม `Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop` ที่เมานต์ไว้ หากตรวจบนฮาร์ดแวร์รอบถัดไปให้เริ่มจาก [งานที่ยังเปิด](remaining-work.md) และ [รายการตรวจรับ](acceptance.md) ข้อมูลจำลอง ประวัติงาน และบัญชี QA รอบส่งมอบอยู่ในโปรไฟล์และแล็บแยกจากผู้ใช้

## บันทึกเดิม รุ่น 0.3.0

- ตรวจ checkout บน Desktop ก่อนแก้ เดิมเป็นไฟล์ untracked ทั้งโปรเจกต์ เปิด Electron 0.2.0 โปรไฟล์ชั่วคราวและผ่าน typecheck, lint, build, tests 34 กรณี เปิด DMG 0.2.0 ซ้ำด้วยชุดตรวจเดิมในโฟลเดอร์แยก ผลอยู่ใน evidence/baseline-0.2.json
- Milestone ทะเบียนและสิทธิ์อยู่ที่ backend/stf.cjs และ backend/core.cjs เพิ่มโฮสต์ผ่านหน้า React แล้วตรวจพบ Android จาก Linux STF provider จริง มีการทดสอบ owner ภายนอกและการเปลี่ยน runtime channel
- Milestone จอและ input เปิดจาก DMG 0.3.0 ผ่านสอง provider มีหลักฐานภาพและผลคำสั่งใน evidence/stf-ui.json และ evidence/stf-two-providers.png การจัดลำดับ tx.progress/tx.done มี regression test
- Milestone ไฟล์และ Unicode ใช้ scripts/stf-lab-check.cjs ทำซ้ำกับเครื่องทดสอบเฉพาะ ตรวจไฟล์บน Android และตรวจช่องกรอกจริง รายละเอียดระบบและการกู้คืนอยู่ใน stf.md
- ทดสอบซอฟต์แวร์ด้วย npm run typecheck, npm run lint, npm test และ npm run build ก่อนแพ็ก เปิด scripts/stf-acceptance.cjs กับ executable จาก DMG และ scripts/acceptance.cjs สำหรับจำนวนจำลอง
- งานต่อสำหรับระบบองค์กรเริ่มที่ stf.md และ remaining-work.md โดยเตรียม Android จริงบนสองโฮสต์, TLS reverse proxy และบัญชี STF ที่องค์กรอนุญาต สำหรับ iPhone ที่ต้องการควบคุม ให้เตรียม signed WDA และ session ตรง UDID

- จบรอบตรวจ 0.3.0 จาก DMG บน macOS 26.1 arm64 ด้วยโปรไฟล์ทดสอบ ผ่าน typecheck, lint, build และ 43 tests ตรวจ recovery ซ้ำหลังพบว่า STF ใช้ channel เดิมอีกครั้งเมื่อ provider รีสตาร์ต Box Phone เปลี่ยน generation เมื่อเห็นทางเชื่อมหลุด ตรวจการหยุดคิวเก่า ถอน token เปลี่ยน owner และ SIGKILL Electron ได้ใน [ผล recovery](evidence/stf-recovery.json)
- เส้นทางเดียวตรวจได้ตั้งแต่พบเครื่องไปจนคืนการจอง ทดสอบ Macro ข้าม STF / ADB และ preview iPhone ด้วย [ชุดแล็บผสม](evidence/stf-mixed.json) ตรวจ APK สองไฟล์ที่ติดตั้งใหม่ อ่าน SHA-256 ของไฟล์จาก Emulator และทดสอบ Home ถึง Android Emulatorขณะทิ้ง acknowledgement ผลที่ Box บันทึกคือไม่ทราบผล [แล็บ Android Emulator](evidence/stf-lab.json)
- แพ็กเกจและซอร์สอยู่ใน release/0.3.0 รุ่น 0.2.0 ยังอยู่ที่ release/ ตรวจสามจำนวนและข้อจำกัดใน [รายการตรวจรับ](acceptance.md) ตรวจ digest และสภาพแวดล้อมใน [บันทึกการสร้าง](evidence/release-0.3.json) สร้างแล็บใหม่ด้วย [stf-lab.md](stf-lab.md) งานภาคสนามเริ่มที่ [remaining-work.md](remaining-work.md)

## จุดรับช่วงงาน รุ่น 0.2.0

วันที่ 2 ธันวาคม 2569 บน Mac Apple M4 ทีมทดสอบเปิดแอปรุ่นเดิม 0.1.0 ก่อนแก้ ผ่านชุดเดิม 11 กรณี จากนั้นทดสอบงานใหม่ด้วยโปรไฟล์ Electron, AVD และชุด CoreSimulator ชั่วคราว

- ผ่านการตรวจพบ iPhone SE รุ่น 3 ผ่าน USB ด้วย Xcode 26.1.1 อุปกรณ์รายงาน iOS 27.2.1 และความสามารถอ่านรายละเอียด
- iOS Simulator 26.1 จับภาพและเปิด Settings ได้ Android Emulator API 37 ส่งภาษาไทยพร้อม emoji ผ่าน Agent แล้วอ่านกลับตรงกัน และปฏิเสธการส่งลงช่องรหัสผ่าน
- งานจำลองสองโฮสต์รันสองชุดพร้อมกันที่ทะเบียน 10, 40, 100 และ 200 เครื่อง ดูจำนวนรับคำสั่งได้และจอสดของแต่ละรอบใน load-results.json
- ทะเบียนและตัวตนอยู่ใน backend/core.cjs สิทธิ์อยู่ใน backend/access.cjs การเปิดสตรีมและปิด process อยู่ใน backend/media.cjs ขั้นตอนตรวจรับจากแอปอยู่ใน scripts/acceptance.cjs, scripts/roles-check.cjs และ scripts/device-check.cjs
- งานฮาร์ดแวร์ถัดไปเริ่มที่ docs/remaining-work.md และ docs/acceptance.md ก่อนทดสอบจริงให้บันทึกชนิด hub กำลังจ่าย อุปกรณ์ต่อโฮสต์ และโปรไฟล์ภาพ

## รอบตรวจรับแพ็กเกจ

เปิดไฟล์ DMG แบบอ่านอย่างเดียว ทดสอบ 34 กรณีผ่านครบ ตรวจการสลับโฟกัสระหว่างเฟรมล่าช้า การบันทึก Macro จากคำสั่งจริง การจับภาพสี่เครื่อง และการจองข้าม Agent HTTPS การวัดทะเบียน/พร้อมรับคำสั่ง/จอสดจำลองรอบเปิดการ์ดแปดใบได้ 200/200/8 รายการตอบกลับครบ 200 ดูค่ารอบล่าสุดใน load-results.json และ access-results.json

รอบสุดท้ายเปิดจอสด Android Emulator ผ่าน Agent 195.18 วินาที (0.0542 ชั่วโมง) และตรวจจอ local ได้ ผลการอ่านกลับภาษาไทย ไฟล์ที่ส่ง และ codec วิดีโออยู่ใน device-results.json ฮาร์ดแวร์ที่ยังต้องเตรียมคือชุด Android จริงพร้อม hub และไฟเลี้ยง ส่วน iPhone SE ต้องมี session ที่ผูก UDID และ WDA ที่ลงนามสำหรับเครื่องนั้น
