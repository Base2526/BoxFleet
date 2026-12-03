# เทียบความสามารถ BoxFleet 0.3.6 กับ PhoneFarm Box Software

ตรวจจากซอร์สใน checkout นี้ ไม่ใช่การรับรองการทำงานบนโทรศัพท์จริง หน้าอ้างอิงคือ [PhoneFarm Box Software](https://phonefarm.org/learn/phone-farm-box-software/) และ [รายการฟีเจอร์](https://phonefarm.org/#features) สถาปัตยกรรมยังเป็น Electron → Coordinator → ADB/Agent/STF

สถานะในตารางหมายถึงความสามารถ **ฝั่งซอฟต์แวร์ใน checkout นี้**: “มีแล้ว” คือมีเส้นทางใช้งานและการทดสอบซอฟต์แวร์, “มีบางส่วน” คือขอบเขตที่ขอได้เพียงส่วนหนึ่ง, “ยังไม่มี” คือไม่มี API/เส้นทางใช้งาน ฟีเจอร์ที่ต้องพึ่ง Android, Agent หรือ STF จริงยังไม่ถือว่าผ่านฮาร์ดแวร์จากสถานะนี้

| ความสามารถ | สถานะ | หลักฐานซอร์ส/ทดสอบ | เกณฑ์ตรวจรับและขอบเขตที่ยังเปิด |
| --- | --- | --- | --- |
| ทะเบียนหลายเครื่อง, Agent/STF, ภาพย่อและจอสด | มีแล้ว | `backend/core.cjs`, `backend/fleet.cjs`, `backend/media.cjs`, `src/Live.tsx` | ตรวจทะเบียน/การจอง/เฟรมราย connection ด้วย simulator; วัดโฮสต์และอุปกรณ์จริงแยก |
| ซิงก์ tap/swipe/text ต่อเนื่อง | มีแล้ว | `src/main.tsx`, `backend/core.cjs`, `tests/core.test.cjs` | ทุก input ต้องตรึง ID, connection, provider และสิทธิ์; เปลี่ยนเป้าหมายแล้วปิดซิงก์ |
| เลือกหมายเลขช่องและกลุ่มจากทะเบียน | มีแล้ว | `backend/store.cjs`, `src/main.tsx`, `tests/slot-files.test.cjs` | ช่อง 1–200 ไม่ซ้ำและไม่ผูกลำดับค้นพบ; เปลี่ยนช่องแล้วแผนเก่าใช้ไม่ได้ |
| อัด Macro พร้อมช่วงเวลา, loop, รอสุ่ม, ความเร็ว | มีแล้ว | `src/main.tsx`, `backend/targets.cjs`, `tests/automation.test.cjs` | preview ลำดับและเวลาจริง; loop 1–20 รอบและขยายไม่เกิน 100 ขั้นต่อเครื่อง |
| ปุ่ม F2 เพื่อจบการอัดตามหน้า PhoneFarm | มีแล้ว | `src/macro-shortcut.ts`, `src/main.tsx`, `tests/desktop-features.test.cjs`, `scripts/diagnostic-ui-check.cjs` | Electron simulator ตรวจว่าหยุดจาก checkbox ที่โฟกัสโดยไม่ส่งคำสั่ง; ช่องข้อความและ dialog อื่นไม่รับ shortcut; ยังไม่ตรวจ keyboard layout ทุกแพลตฟอร์ม |
| ข้อความรายเครื่องจาก CSV/TSV | มีแล้ว | `src/device-data.ts`, `src/main.tsx`, `tests/automation.test.cjs` | จับคู่ด้วย `deviceId` และ preview ค่าที่ขยาย; ไม่ใช้ลำดับค้นพบ |
| ผลรายเครื่อง/รายขั้น พัก ยกเลิก ทำต่อ | มีแล้ว | `backend/core.cjs`, `backend/journal.cjs`, `tests/slot-files.test.cjs` | retry เฉพาะ failed; unknown ต้องตรวจปลายทางและยืนยันขั้นนั้นก่อนส่งใหม่ |
| ติดตั้ง APK เป็นชุด | มีแล้ว | `backend/transfer.cjs`, `backend/core.cjs`, `tests/core.test.cjs` | pin SHA-256 และแสดงผลแต่ละเป้าหมาย; ตรวจ APK บน Android จริงก่อนใช้งานภาคสนาม |
| ไฟล์หลายไฟล์ต่อช่อง | มีแล้ว | `backend/slot-files.cjs`, `backend/core.cjs`, `tests/slot-files.test.cjs` | preview ID/ช่อง/ไฟล์/ขนาด/SHA-256/ปลายทาง; 1–10 ไฟล์ต่อช่อง, ตรวจไฟล์/ช่อง/connection ซ้ำ, pause/cancel/retry failed และ unknown ไม่ replay |
| เพิ่มรูป/วิดีโอเข้าคลังสื่อ | มีบางส่วน | `backend/providers.cjs`, `backend/slot-files.cjs`, `tests/slot-files.test.cjs` | ส่ง DCIM และตรวจ MediaStore path/size; Android ไม่ยืนยันให้เป็น unknown; ต้องตรวจการปรากฏใน Gallery และสิทธิ์บน Android หลายรุ่น |
| รายการแอป, แอปหน้าจอ, เปิดและหยุด | มีแล้ว | `backend/providers.cjs`, `backend/fleet.cjs`, `src/main.tsx` | provider ต้องประกาศ capability; Android รายงาน Failure ต้องไม่ขึ้นสำเร็จ; ตรวจผลบน Android local/Agent จริง |
| ล้างข้อมูลและถอนติดตั้งแอป | มีแล้ว | `electron/main.cjs`, `backend/core.cjs`, `tests/core.test.cjs` | สิทธิ์ admin, preview และ dialog ยืนยัน ID/Package; ยกเลิกแล้วไม่มีคำสั่ง; IPC ทั่วไปข้าม dialog ไม่ได้ |
| ส่งออก base/split APK | มีแล้ว | `backend/apk-export.cjs`, `backend/providers.cjs`, `tests/apk-export.test.cjs` | local/Agent ตรวจ ID/connection/สิทธิ์, ขนาดและ SHA-256 ทุกส่วน; STF/iOS/simulator ปิดความสามารถ; ทดสอบ split จริงเพิ่ม |
| คลังคำสั่ง ADB ที่บันทึก | มีบางส่วน | `backend/commands.cjs`, `backend/core.cjs`, `tests/detached.test.cjs` | schema และ capability จำกัด input, เปิด/หยุดแอป, copy/paste keyevent, แผงแจ้งเตือน; ไม่มีคำสั่ง ADB/shell ทั่วไป |
| สคริปต์ tap/swipe/text/wait | มีแล้ว | `backend/script.cjs`, `backend/core.cjs`, `tests/script-limits.test.cjs` | ไม่เกิน 20 ขั้น/ข้อความ 8 KiB/รอรวม 120 วินาที/พร้อมกัน 4; ไม่เริ่มขั้นใหม่หลัง deadline สูงสุด 180 วินาที; สิทธิ์หรือ session หมดต้องหยุด |
| สคริปต์ JavaScript หรือ Android shell ทั่วไป | ยังไม่มี | `backend/script.cjs`, `backend/commands.cjs` รับเฉพาะ action allowlist | หากจะรองรับ ต้องมี sandbox/allowlist, schema, สิทธิ์, deadline และทดสอบคำสั่งไม่อนุญาต; ปัจจุบันไม่มี API นี้ |
| ปรับจำนวน/คุณภาพจอสด แสดง FPS และเฟรมค้าง | มีแล้ว | `backend/media.cjs`, `src/Live.tsx`, `tests/media60.test.cjs` | UI แสดง FPS ที่รับจริงและเหตุผลลดคุณภาพ/เฟรมค้าง; ตรวจ resource budget ใน simulator และวัดบนฮาร์ดแวร์จริง |
| ตัวเลือก 60 fps | มีบางส่วน | `backend/media.cjs`, `tests/media60.test.cjs` | เปิดเฉพาะ local/Agent เมื่อ probe ได้เฟรมต้นทางอย่างน้อย 55 fps ใน 2 วินาทีบน connection นั้น; ยังไม่มีผลวัด 60 fps บนอุปกรณ์จริง |
| ADB key สำหรับบอร์ดไร้จอ | มีแล้ว | `backend/adb-key.cjs`, `src/Preferences.tsx`, `tests/adb-key.test.cjs` | ตรวจ RSA/สิทธิ์/ตำแหน่งนอกรีโปและรีสตาร์ตเมื่อว่าง; แยกพบ key กับ authorization; ต้อง provision public key และตรวจบอร์ดจริง |
| กุญแจ ADB ที่รวมมากับโปรแกรมตามหน้า PhoneFarm | ยังไม่มี | `backend/adb-key.cjs` รับเฉพาะ key ที่ผู้ดูแลเลือก | โปรแกรมไม่แจก private key; ผู้ดูแลต้องใช้กุญแจที่อุปกรณ์อนุญาตแล้วและเก็บนอกรีโป |
| หน้าต่างควบคุมแยก | มีแล้ว | `electron/detached-preload.cjs`, `electron/main.cjs`, `backend/detached.cjs`, `tests/detached.test.cjs` | ทุก input ตรวจ ID/connection/session/สิทธิ์และ capability; UI simulator ผ่าน แต่ Agent/STF จริงยังต้องตรวจ |
| โหมดหน้าต่างลอยทับแอปอื่นหรือ dock ข้างหน้าหลัก | มีบางส่วน | `electron/main.cjs`, `src/main.tsx`, `scripts/diagnostic-ui-check.cjs` | Windows/macOS เปิด always-on-top โดยใช้หน้าต่างแยกเดิมและตรวจใน Electron simulator; ไม่มี dock; Linux ปิดโหมดลอยทับเพราะ window manager อาจไม่รับประกัน |
| คัดลอก/วางและเปิด/ปิดแผงแจ้งเตือน | มีบางส่วน | `backend/providers.cjs`, `backend/fleet.cjs`, `src/main.tsx` | Android keyevent และ `cmd statusbar` เฉพาะ provider ที่รองรับ; ต้องตรวจผลในแอปปลายทางและบน Android จริง |
| วางข้อความจาก clipboard ของคอมโดยตรง | มีบางส่วน | `backend/desktop-clipboard.cjs`, `electron/main.cjs`, `tests/desktop-features.test.cjs`, `scripts/diagnostic-ui-check.cjs` | อ่านใน Electron main เฉพาะเมื่อกด ส่ง text ผ่าน Coordinator และไม่เก็บเนื้อหาใน audit/journal/log; simulator UI ผ่าน แต่ผลในช่องแอป Android/Agent/STF จริงยังไม่ตรวจ จึงไม่ยืนยันการวางที่ปลายทาง |
| อ่าน/กำหนดเนื้อหา clipboard และอ่านรายการ notification | ยังไม่มี | `backend/commands.cjs`, `backend/providers.cjs` ไม่มี action เหล่านี้ | ต้องมี provider API ที่อ่าน/เขียนผลได้จริง พร้อม capability/สิทธิ์/การทดสอบ ก่อนเปลี่ยนสถานะ |
| iOS live media/วิดีโอ, IPA และไฟล์ | ยังไม่มี | `backend/apple.cjs` รองรับทะเบียน ภาพนิ่งและคำสั่งตาม session; `src/main.tsx` ปิดปุ่มที่ไม่มี capability | ไม่ใช้ภาพนิ่งซ้ำเรียกจอสด; ต้องมี pipeline พร้อมการคืนทรัพยากร และเส้นทางตรวจ signing/UDID/ผลติดตั้งหรือส่งไฟล์ที่ทดสอบบน Mac ก่อนเปิด |
| USB throughput ในหน้าโฮสต์ | ยังไม่มีตัวนับ | `backend/resources.cjs` คืน `usbThroughput: null`; `src/usb-throughput.ts` แสดงเหตุผลและแหล่งที่มา | จำนวนอุปกรณ์ USB ไม่ใช่อัตรารับส่ง; จะแสดงตัวเลขเมื่อมี counter ที่ตรวจสอบได้บนระบบปฏิบัติการเป้าหมาย |

ผล `npm test` และ UI acceptance ที่บันทึกไว้เป็น simulator/fixture บน Windows; ดู [รายการตรวจรับ](acceptance.md) และ [งานที่ยังเปิด](remaining-work.md) การทดสอบ Android, Agent, STF, 60 fps, MediaStore และบอร์ดจริงต้องทำแยกโดยได้รับอนุญาต
