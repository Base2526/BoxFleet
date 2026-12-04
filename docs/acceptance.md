# ตรวจรับ BoxFleet 0.3.8

## เกณฑ์ตรวจแผนวิดีโอแบบมีผู้ใช้ยืนยัน

ซอร์สปัจจุบันมีหน้า **ตรวจวิดีโอ** ชุด `tests/video-qa.test.cjs` ครอบคลุม simulator/fixture: URL ปลอมโดเมนและ query, CSV ผิด/ซ้ำและการเขียนล้มเหลว, การแยกงาน 10 เครื่อง, เวลาเริ่ม/ระยะห่างรอบ, scheduler สร้างคิวครั้งเดียวโดยไม่ส่ง input, การเปิดใหม่ไม่สร้างซ้ำ, สิทธิ์ผู้สร้างหมด, binding เปลี่ยนเป็น `unknown`, ยกเลิกขณะรอภาพ และ Live ที่ยังไม่ครบเวลา `tests/agent.test.cjs` ตรวจ correlationId ของภาพผ่าน Agent loopback; `node scripts/video-qa-ui-check.cjs` เปิด Electron ด้วย simulator และโปรไฟล์แยก ตรวจทะเบียน แผน ผล และ JSON export ผ่าน UI ผลการรันจริงของรอบงานต้องบันทึกแยกจากรายการความครอบคลุมนี้ ชุดดังกล่าว **ไม่ได้ยืนยันว่าแอป Facebook, Instagram, TikTok หรือ Shopee ทำงานบนเครื่องจริง**

ก่อนรับรองการใช้จริงต้องตรวจแยกบน Android ที่ได้รับอนุญาต: เปิดถูกแหล่งและวิดีโอ, ผู้ดูเห็นจุดจบ, Live เฝ้าดูตามเวลา, login หมดอายุ/MFA/CAPTCHA, โฆษณา, ภาพค้าง, เครือข่ายหรือ USB หลุด, Agent ต่างโฮสต์, STF session, งานคู่ขนาน 1–2 เครื่องก่อนขยายเป็น 10 เครื่อง และทะเบียนราว 100 แหล่ง/การรันหลายชั่วโมง ต้องบันทึกผลรอบใหม่ในไฟล์หลักฐานชื่อใหม่ ห้ามใช้ผล simulator เป็นผลโทรศัพท์จริง

ความหมายผล: `completed` = ผู้ใช้ยืนยันว่าเห็นจุดจบของวิดีโอปกติ; `monitored` = ผู้ใช้ยืนยันการเฝ้าดู Live หลังเวลาขั้นต่ำ; `failed` = พบปัญหาพร้อม reason code; `unknown` = หลักฐานไม่พอหรือ binding เปลี่ยน ทั้งหมดเป็นผลบนเครื่อง ไม่รับรองยอดที่แพลตฟอร์มรายงาน ตัวตรวจจุดจบอัตโนมัติและ Insights ยังปิด/ไม่มีในซอร์สนี้

## บันทึกย้อนหลัง: รอบ Windows/Electron simulator และ loopback ก่อนแผนตรวจวิดีโอ

รอบนี้ใช้โปรไฟล์ Electron ชั่วคราว, `BOXFLEET_SIMULATOR` และ BoxFleet Agent แยกโปรเซสบน loopback เท่านั้น ไม่ได้สั่งโทรศัพท์ บอร์ด Agent/STF ในเครือข่ายจริง หรือรันขั้นภาคสนาม ผลนี้ไม่แทนหลักฐานฮาร์ดแวร์ [รายการตรวจรับภาคสนามที่ยังเปิด](field-acceptance.md)

| จุดตรวจ | หลักฐานที่รันในรอบนี้ | ขอบเขต |
| --- | --- | --- |
| F2, หน้าต่างลอยทับ, clipboard คอม | `tests/desktop-features.test.cjs` ตรวจ shortcut, สิทธิ์/connection และไม่มีข้อความในฐานข้อมูล; `node scripts/diagnostic-ui-check.cjs` คลิก UI จริงและตรวจ `isAlwaysOnTop()` | Electron Windows simulator; clipboard เป็น fixture ใน main process ไม่อ่าน clipboard ผู้ใช้; ไม่ยืนยันการวางในแอป Android จริง |
| WebM/MP4 | `tests/recordings.test.cjs` ตรวจ connection/session/actor, ไฟล์ว่าง/header, การทิ้ง partial และการคืนทรัพยากร; `node scripts/diagnostic-ui-check.cjs` อัด WebM ผ่าน Electron simulator UI และตรวจ header ของไฟล์ | fixture filesystem, provider จำลอง และ UI simulator; ยังไม่ตรวจ decoder, scrcpy, พื้นที่เต็มหรือ app shutdown บนอุปกรณ์จริง |
| iPhone session | `tests/apple-presence.test.cjs` ตรวจ UDID ซ้ำก่อนภาพนิ่งและคำสั่งหลัง discovery | mock Appium; ไม่มี signed WDA หรือ iPhone ที่ได้รับอนุญาตในรอบนี้ |
| USB throughput | `tests/desktop-features.test.cjs` ตรวจว่า null แสดง **ไม่มีข้อมูลที่ยืนยันได้** และแหล่งที่มา | ไม่ได้วัดอัตรารับส่ง USB จริง |
| Log วินิจฉัยผ่าน Electron UI | `node scripts/diagnostic-ui-check.cjs` และ `node scripts/diagnostic-ui-check.cjs release/win-unpacked/BoxFleet.exe` เลือก 24 ชั่วโมง/7 วัน/14 วัน ส่งออก schema version 1, ตรวจฟิลด์/การคัด clipboard, Agent loopback ที่ดับก่อนส่งออก และ proxy ที่จำลองทั้ง `truncated` ที่นับจำนวนไม่ได้กับ Agent รุ่นเก่าไม่มี `/v1/diagnostic`; `scripts/diagnostic-auth-ui-check.cjs` ตรวจ viewer ถูกปฏิเสธ, ปุ่มปิด, logout ล้างสถานะ UI และ admin ส่งออกได้ | ซอร์สและ executable Windows ที่แตกแพ็กแล้วผ่านทั้งสองสคริปต์ด้วย fixture ชั่วคราว ยังไม่ตรวจ Agent รุ่นเก่าที่ติดตั้งจริง, ดิสก์ช้า หรือระบบปฏิบัติการอื่น |
| Android/Agent/STF, ไฟล์รายช่อง, APK, 60 fps, scheduler, backup/import/restore และ wireless | ชุด Node เดิมตรวจด้วย simulator/fixture/loopback ตามแถวถัดไป; รอบนี้ไม่ได้ส่งคำสั่งไปอุปกรณ์จริง | ผล simulator ไม่ยืนยัน Gallery, 60 fps, hub, STF HTTPS/WSS/SSO หรือโทรศัพท์จริง |
| แพ็กเกจ Windows และโปรไฟล์ทดสอบ | `npm run package:win` สร้าง NSIS 0.3.6 และ `BOX_QA_FLOW_ONLY=1 npm run acceptance -- release/win-unpacked/BoxFleet.exe` ผ่าน UI simulator/profiling รุ่นเดิมในโปรไฟล์ชั่วคราว | ตัวติดตั้งไม่ลงนาม ไม่ได้เรียก NSIS เพื่อติดตั้งทับข้อมูลผู้ใช้จริง; ผลนี้ยืนยันเฉพาะ executable ที่แตกแพ็กแล้ว |

รอบแก้การรวมหลักฐาน Agent นี้ `npm run typecheck`, `npm run lint`, `npm run build` และ `npm run package:win` ผ่าน ชุดเต็ม `npm test` ผ่าน **122/122** เมื่อกำหนด `ADB_PATH` เป็น Android SDK ที่ติดตั้งในเครื่องและเพิ่ม OpenSSL จาก Git for Windows ใน PATH เฉพาะคำสั่ง; PATH เริ่มต้นยังไม่พบเครื่องมือทั้งสอง เพิ่ม `tests/diagnostic-evidence.test.cjs` สำหรับการตัดเหตุการณ์ล่าสุด, `truncated` ที่นับจำนวนไม่ได้, การคัดข้อมูลและเพดาน response การทดสอบใช้ simulator/fixture/loopback ไม่มีคำสั่งไปโทรศัพท์จริง

## เกณฑ์ตรวจ log วินิจฉัยในซอร์สปัจจุบัน

ระบบ log อยู่ใน `backend/diagnostic-log.cjs`, `backend/core.cjs`, `backend/agent-server.cjs`, `backend/operator.cjs` และ `electron/main.cjs` การทดสอบ Node ในตารางตรวจพฤติกรรมซอฟต์แวร์ด้วยไฟล์ชั่วคราว, simulator และ Agent บน loopback; ยังไม่ยืนยันการทำงานบน Agent/STF หรือโทรศัพท์จริงในเครือข่ายภาคสนาม `scripts/acceptance.cjs` ตรวจ UI โฮสต์/ตั้งค่าและงานจำลอง ส่วน `scripts/diagnostic-ui-check.cjs` กับ `scripts/diagnostic-auth-ui-check.cjs` ตรวจการส่งออก log ผ่าน Electron UI แยกต่างหาก

| จุดตรวจ | วิธีตรวจในซอร์สปัจจุบัน | ขอบเขต |
| --- | --- | --- |
| schema, ข้อมูลอ่อนไหว, ขนาด/อายุไฟล์ และ export | `tests/diagnostic-log.test.cjs` ตรวจ allowlist, การแทนรหัส, การหมุน/เก็บกวาดด้วยเพดานทดสอบ, การตัดเหตุการณ์ล่าสุด, จำนวนที่ทราบว่าสูญหาย, marker รอบก่อน, คิวเต็มและ timer ระหว่างระบายคิว; ค่าใช้งานจริงในซอร์สคือ 2 MiB × 5 ไฟล์ | fixture บน filesystem ทดสอบ; ดิสก์จริงที่ช้ามากยังอาจบล็อก event loop ในการเขียน synchronous แต่ละชุด |
| วงจรคำสั่งและ scheduler | `tests/diagnostic-log.test.cjs` กับ `tests/core.test.cjs` ตรวจ audit/journal ไม่เปลี่ยนเมื่อ log เขียนไม่ได้, `unknown` ไม่ถูกส่งซ้ำ และ `SCHEDULE_DUE` ถึงผลสุดท้าย/ข้ามรอบ/ปิด schedule | simulator; ไม่ใช่ผลบนอุปกรณ์จริง |
| Agent แยกโปรเซส | `tests/agent.test.cjs` เปิด Agent ผ่าน loopback ตรวจ `/v1/diagnostic` ต้องมี token, เชื่อมคำสั่ง/จอสดด้วย `correlationId` และไม่ส่ง pairing code ในหลักฐาน | Agent จำลอง; wireless pairing ที่ทดสอบเป็นเส้นทางปฏิเสธของ simulator |
| REST Operator และ renderer | `tests/operator.test.cjs` ตรวจผลฟีเจอร์กับสิทธิ์ผ่าน HTTPS fixture; `tests/diagnostic-log.test.cjs` ตรวจว่า preload ไม่มีตัวเขียน log arbitrary และ export อยู่หลังสิทธิ์ admin | ไม่ใช่การตรวจบัญชี/TLS องค์กรหรือ UI Electron แบบครบเส้นทาง |

ตรวจซอฟต์แวร์ด้วย `npm run typecheck`, `npm run lint`, `npm test` และ `npm run build` ตาม [README](../README.md) โดย `npm test` ต้องมี ADB และ OpenSSL ใน `PATH`; สคริปต์ `diagnostic-auth-ui-check.cjs` ต้องมี OpenSSL ใน PATH หรือกำหนด `OPENSSL_PATH` เป็น executable ที่ติดตั้งในเครื่อง ตรวจ UI ส่งออกด้วยโปรไฟล์ simulator แยกจากข้อมูลใช้งานจริง: เปิด **ตั้งค่า → ข้อมูลและการสำรอง**, เลือกช่วง 24 ชั่วโมง/7 วัน/14 วัน, ส่งออกไปชื่อไฟล์ใหม่, ตรวจ `schemaVersion: 1`, `truncated`, `truncatedCount`, `lostEventsKnown`, `agentEvidence` และการคัดข้อมูล ทดสอบ Agent ออฟไลน์แล้วตรวจ `agentSourcesUnavailable` โดยไม่สั่งโทรศัพท์จริง ห้ามนับการตรวจขั้นนี้เป็นหลักฐานฮาร์ดแวร์; หากบันทึกผลตรวจรับรอบใหม่ให้ใช้ `BOX_QA_OUTPUT` และชื่อหลักฐานใหม่ ไม่เขียนทับผลเก่า

## บันทึกย้อนหลัง: Windows และ simulator รอบหน้าโฮสต์/ตั้งค่า

รอบเปลี่ยนชื่อทดสอบบน Windows x64 ด้วย simulator และโปรไฟล์ทดสอบแยก ไม่ได้สั่งโทรศัพท์หรือบอร์ดจริง ผลในตารางนี้บันทึกก่อนเพิ่มระบบ log วินิจฉัยล่าสุด จึงไม่ใช่ผลตรวจชุดทดสอบหรือ UI log ของซอร์สปัจจุบัน

| รายการ | ผลที่รันจริง | ขอบเขตและหลักฐาน |
| --- | --- | --- |
| `npm run typecheck`, `npm run lint`, `npm run build` | ผ่าน | ซอร์ส 0.3.6 ณ รอบที่บันทึกผล |
| `npm test` | ผ่าน 93/93 | รวม `tests/host-status.test.cjs` สำหรับสถานะ ADB/โฮสต์ และชุดทดสอบเดิม; ต้องมี ADB path และ OpenSSL ใน `PATH` |
| `npm run acceptance` | ผ่าน UI flow 1 และโหลด 13 สถานการณ์ | [ผล BoxFleet simulator รอบหน้าโฮสต์/ตั้งค่า](evidence/boxfleet-hosts-settings-2026-12-03-verified.json); ตรวจฟอร์มเพิ่ม Agent ผ่าน loopback, สถานะโฮสต์, หมวดตั้งค่า, ค่าเดิมและโปรไฟล์, ปุ่ม Wi‑Fi/ADB key ใน simulator, เมนูย่อ/ขยายที่ 1280×800, 1920×1080 และ 920×700 โดยไม่มีปุ่มทับกัน |
| `npm run package:win` รอบก่อนหน้า | ผ่านสำหรับซอร์สก่อนปรับหน้าโฮสต์/ตั้งค่า | `release/BoxFleet Setup 0.3.6.exe` ในหลักฐานรอบก่อนมีไอคอน F; [ผลตรวจแพ็กเกจรอบก่อน](evidence/boxfleet-icon-verification-package-2026-12-03.json) ไม่ใช่ผลตรวจ UI รอบนี้ |
| เปิดแอปที่แพ็กเกจจากโปรไฟล์รุ่นเดิมแล้วเปิดซ้ำ | ผ่านบนโปรไฟล์ทดสอบ | ค่าธีมและเมนูเดิมถูกคัดลอกครั้งแรก ค่าใหม่คงอยู่หลังเปิดซ้ำ และไฟล์เดิมไม่เปลี่ยน; packaged UI flow รันซ้ำผ่าน; ยังไม่ได้รันตัวติดตั้งทับแอปของผู้ใช้จริง |

ตัวติดตั้ง Windows ยังไม่ลงนาม และยังไม่ได้ทดสอบการติดตั้งทับรุ่นเก่าบนเครื่องผู้ใช้จริง การเปลี่ยนชื่อไม่ใช่หลักฐานตรวจ Android, Agent/STF หรือบอร์ดจริง ขั้นตอนอัปเกรดอยู่ใน [คู่มือผู้ดูแล](operations.md)

## บันทึกย้อนหลัง: ฟีเจอร์ PhoneFarm ในซอร์ส 0.3.5 (Windows, simulator)

ตารางนี้สรุปหลักฐานที่บันทึกไว้เมื่อ 2026-12-03 จากการรันซอฟต์แวร์ใน Windows ไม่ใช่ผลตรวจโทรศัพท์หรือบอร์ดจริง เมื่อรันตรวจรับรอบใหม่ ให้ใช้ `BOX_QA_OUTPUT` เป็นชื่อไฟล์ใหม่; `scripts/acceptance.cjs` เปิด Electron กับ simulator และสร้างไฟล์แบบไม่ทับไฟล์เดิม

| รายการ | ผลที่ตรวจจริง | ขอบเขต |
| --- | --- | --- |
| `npm run typecheck`, `npm run lint`, `npm run build` | ผ่าน | Windows, ซอร์ส 0.3.5 ใน working tree |
| `npm test` | ผ่าน 85/85 | กำหนด `ADB_PATH` และ OpenSSL ใน `PATH`; ชุดทดสอบใช้ simulator/fixture ไม่สั่งโทรศัพท์จริง |
| `BOX_QA_FLOW_ONLY=1 npm run acceptance` | ผ่าน | Electron + simulator: จอว่าง, กลุ่ม, ภาพ, Home, งาน, รีสตาร์ต, สลับ A→B ระหว่างเฟรมช้า, หน้าต่างควบคุมแยก, สคริปต์จำกัด, ไฟล์สองไฟล์ต่อช่อง, ปุ่มที่ simulator ทำไม่ได้ถูกปิด และ dialog ยกเลิกแล้ว audit ไม่มีคำสั่ง |
| `npm run acceptance` โดยตั้ง `BOX_QA_OUTPUT` | ผ่าน 14 สถานการณ์ (UI flow 1 + โหลด 13) | [ผล simulator รอบพัฒนานี้](evidence/phonefarm-simulator-2026-12-03-parity-verified.json): ทะเบียน 10/40/100/200, พร้อม/ออฟไลน์/จองโดยผู้อื่น และจอสด 8 จอ; Windows ไม่รองรับ SIGSTOP/SIGCONT จึงไม่ได้ตรวจหยุด/กลับมาของ Agent ในขั้นนี้ |
| ไฟล์รายช่อง | ผ่าน `tests/slot-files.test.cjs` | หลายไฟล์/ช่อง, hash, สลับลำดับค้นพบ/ช่อง/connection, สายเปลี่ยนกลางคิว, สิทธิ์หมด, pause/cancel และ unknown ที่ยืนยันก่อน retry |
| APK, MediaStore, key, จอแยก, 60 fps และสคริปต์ | ผ่าน `tests/apk-export.test.cjs`, `tests/adb-key.test.cjs`, `tests/detached.test.cjs`, `tests/media60.test.cjs`, `tests/script-limits.test.cjs` | ทดสอบ contract/fixture และข้อห้าม ไม่ใช่การส่งออกจาก Android หรือการวัด 60 fps จริง |

ยังต้องตรวจบน Android/ฮาร์ดแวร์จริง: app foreground และผล clear/uninstall/stop, base/split APK local/Agent กับขนาดจริง, MediaStore บน Android หลายรุ่น, provisioning และเปลี่ยน ADB key ของบอร์ดไร้จอ, clipboard copy/paste ในแอปปลายทาง, notification shade, หน้าต่างแยกบน Agent/STF จริง, การวัดเฟรมต้นทาง 60 fps และ soak หลายจอ, การหลุดสายระหว่างโอน ห้ามนับผล simulator เป็นการรับรองฮาร์ดแวร์

เกณฑ์ตรวจรับฟีเจอร์แต่ละรายการและหลักฐานซอร์สอยู่ใน [ตารางเทียบ PhoneFarm](phonefarm-parity.md) ส่วนรายการที่ยังเปิดอยู่ใน [งานที่ยังเปิด](remaining-work.md) การทดสอบอุปกรณ์จริงต้องได้รับอนุญาตแยกต่างหาก

# ตรวจรับ Box Phone Desktop 0.3.5

รอบ 0.3.5 เพิ่มการตรวจจอรวมและหน้าโฟกัสที่ 1280×800 และ 1440×900 กับข้อมูลจำลอง 0, 1, 4 และ 12 เครื่อง ตรวจการเลื่อน การแสดงสถานะ ผลคำสั่งรายเครื่อง และการสลับ A→B ขณะภาพ A มาช้า ผลอยู่ใน [บันทึกหลังแก้](evidence/0.3.5/after.json), [ขั้นตอนโฟกัส](evidence/0.3.5/focus-flow.txt), [ภาพจอรวม](evidence/0.3.5/after-grid.png) และ [ภาพหน้าโฟกัส](evidence/0.3.5/after-focus.png) มี [บันทึกการเปิดภาพหนึ่งเครื่อง](evidence/0.3.5/xiaomi.json) แยกจากกรณีจำลอง

ชุดทดสอบ Node ใน [บันทึกผล](evidence/0.3.5/tests.txt) ผ่าน 60 กรณี บันทึกนี้ไม่ได้ยืนยันแพ็กเกจ Windows, การควบคุม iPhone จริง หรือการใช้งานหลายโฮสต์บนฮาร์ดแวร์จริง

# ตรวจรับ Box Phone Desktop 0.3.2

| ความสามารถ | วิธีตรวจ | หลักฐาน |
| --- | --- | --- |
| ตรวจการเชื่อมต่อ iPhone | ตรวจผลทะเบียน Xcode เทียบกับ USB และ CoreDevice บน Mac ตรวจการแสดงผลจาก DMG | [ผลจากแพ็กเกจ](evidence/0.3.2/iphone-status.json) |
| แยกการดูรายละเอียดกับการควบคุม | ทดสอบเครื่องที่เคยจับคู่ เครื่องเสียบสาย เครือข่าย เครื่องจำลอง และ XCUITest session ที่ยืนยันได้หรือหมดอายุ | [regression tests](../tests/apple-presence.test.cjs) |

# ตรวจรับ Box Phone Desktop 0.3.1

ตรวจบน macOS arm64 ด้วยโปรไฟล์ชั่วคราว คอลัมน์ “ผ่านบน simulator” ระบุชนิดของระบบในหลักฐานแต่ละแถว โดยเฉพาะเมื่อใช้ DeviceFarmer STF และ Android Emulator จริง

| ความสามารถ | หน้าจอ | เกณฑ์และวิธีตรวจ | ผล | หลักฐานและขอบเขต |
| --- | --- | --- | --- | --- |
| ทำต่อจากขั้นที่พลาด | งานและผลลัพธ์ | A ส่ง text สำเร็จและ Home พลาด กดทำต่อขั้น 2 และตรวจลำดับกับ B | ผ่านบน simulator | [DMG กับ Agent fixture](evidence/0.3.1/macro-retry-ui.json) |
| การส่งที่ไม่ทราบผลและการคลิกซ้อน | งานและผลลัพธ์ | ต้องยืนยัน UUID และขั้นเดิม งานลูกหนึ่งงานต่อเป้าหมาย | ผ่านบน simulator | [regression tests](../tests/release031.test.cjs) |
| กู้คืนหลังปิดแอปกลางงาน | งานและผลลัพธ์ | ฆ่า process ขณะ A รอคิว B รอเวลา C รอคำตอบ D ได้ผล ยืนยัน cancelled/cancelled/unknown/succeeded | ผ่านบน simulator | [SIGKILL และบันทึกจาก provider](evidence/0.3.1/journal-crash.json) |
| พื้นที่บันทึกเต็ม | งานและผลลัพธ์ | ก่อนส่งต้องไม่มี input หลังส่งต้องขึ้นไม่ทราบผล เก็บภาพไม่สำเร็จแจ้งเหตุผล | ผ่านบน simulator | [core tests](../tests/core.test.cjs) และ [file fixtures](../tests/release031.test.cjs) |
| Preview/สิทธิ์และข้อความรายเครื่อง | งานกลุ่ม / Macro / REST | แสดงเจ้าของทั้งสองระบบ แยก viewer/operator/admin และค่าต่อ UUID ตรวจผู้ใช้สอง session | ผ่านบน simulator | [ผลจาก DMG และ HTTPS Agent](evidence/0.3.1/roles.json) |
| คืนเครื่องหรือ logout กลางคิว | รายละเอียด / โฮสต์ | คำสั่งที่ยังไม่ส่งของ A หยุด B ทำต่อได้ ตรวจการคืนทั้งที่ Box และ STF | ผ่านบน simulator | [ทดสอบสิทธิ์](../tests/release031.test.cjs) และ [STF recovery](evidence/0.3.1/stf-recovery.json) |
| ตรวจ UUID และ transport เมื่อเปิด/อ่านภาพ | จอรวม / รายละเอียด | สลับ A→B ขณะภาพ A มาช้าและเปลี่ยน transport ตอนเปิด ปฏิเสธ Agent ที่ยืนยันเส้นทางไม่ได้ | ผ่านบน simulator | [UI flow](evidence/0.3.1/load.json) และ [Agent contract](../tests/release031.test.cjs) |
| พิกัดหมุน ลาก แตะ กดค้าง และล้อเมาส์ | รายละเอียด | ตรวจสี่มุมและกลางผ่านขอบภาพ ทดสอบ wheel ทุกมุมหมุน และอ่าน gesture จาก Android สองแนวจอ | ผ่านบน simulator | [พิกัดบน Android Emulator ผ่าน STF](evidence/0.3.1/stf-lab.json) และ [geometry](../tests/coordinates.test.cjs) |
| ส่งไฟล์/APK ข้ามโฮสต์ | งานกลุ่ม / Macro | เปลี่ยนเนื้อหาระหว่าง A กับ B ต้องถูกปฏิเสธก่อนส่ง เทียบ SHA-256 จาก Android | ผ่านบน simulator | [file regression](../tests/release031.test.cjs) และ [hash บน Android](evidence/0.3.1/stf-lab.json) |
| หลักฐานภาพ | งานและผลลัพธ์ | ถอดรหัส JPEG/PNG ตรวจ SVG ตรวจ hash/เวลา/UUID ปฏิเสธรูปเสียและการจองที่หมดอายุ | ผ่านบน simulator | [ทดสอบภาพและดิสก์](../tests/release031.test.cjs) และ [JPEG หลังขั้นที่พลาดบน STF](evidence/0.3.1/failed-step.jpeg) |
| การนับเฟรมและปิดสตรีม | จอรวม | หยุดหนึ่งแหล่งโดยคง socket ตรวจ stale เฉพาะจอนั้น แล้วตรวจการคืน slot หลังปิด | ผ่านบน simulator | [สอง STF streams](evidence/0.3.1/stf-lab.json) และ [Box simulator 8→4→8](evidence/0.3.1/load.json) |
| จอ Android ที่ภาพนิ่ง | รายละเอียด | เปรียบเทียบ hash ภาพ Android ตอนต้นและท้าย 6.48 วินาที ระหว่างนั้น STF ส่งเฟรมเดียว เครื่องยังรับ Home ได้ ตัวนับสิ้นรอบเป็นศูนย์ | ผ่านบน simulator | [ภาพนิ่งจริงบน Emulator](evidence/0.3.1/static-screen.json) |
| การตั้งค่าภาพและ timeout | จอรวม / งานกลุ่ม | ตรวจข้อความ size/on ที่ screen WebSocket, จำกัด 4 ต่อ provider, จับ timeout ก่อนส่งและส่งแล้วขาดคำตอบ | ผ่านบน simulator | [STF protocol tests](../tests/stf.test.cjs) และ [Home ถึง Emulator](evidence/0.3.1/stf-lab.json) |
| เวลาตรวจทะเบียนก่อนส่ง | งานกลุ่ม / Macro | preview 200 UUID เทียบ 0.3.0 กับ 0.3.1 รวม 5 รอบต่อรุ่น | ผ่านบน simulator | [จำนวนครั้งที่อ่านและเวลา](evidence/0.3.1/preview.json) |
| ความจุและการตอบสนอง | จอรวม / งานกลุ่ม | สองงานพร้อมกัน สองโฮสต์ 10/40/100/200 รายการ รอบพร้อม ออฟไลน์ และถูกจอง แยกเวลา render กับช่วงเฟรมต้นทางที่สังเกตได้ | ผ่านบน simulator | [ผลรายเครื่องและการใช้ทรัพยากร](evidence/0.3.1/load.json) |
| ทะเบียนและการย้อนรุ่น | การตั้งค่า / อุปกรณ์ | สร้างโปรไฟล์ชั่วคราวด้วยโค้ดของแต่ละรุ่น ตรวจชื่อ กลุ่ม แท็ก ช่อง หมายเหตุ ประวัติ ผังที่รุ่นนั้นเก็บ นำเข้าผิดและกู้เดิม | ผ่านบน simulator | [0.1.0/0.2.0/0.3.0](evidence/0.3.1/migration.json) |
| การเปิดและปิดหน้าต่าง Mac | หน้าหลัก | ปิดหน้าต่างสุดท้าย รอ callback แล้วเปิดใหม่ 3 รอบจาก DMG | ผ่านบน simulator | [main process errors](evidence/0.3.1/window.json) |
| จอง ดูภาพ ส่ง Home และคืนเครื่อง | โฮสต์ / จอรวม | ทำจาก DMG อ่าน foreground จาก Android และอ่านเจ้าของจาก STF หลังคืน | ผ่านบน simulator | [STF 3.10.0 สอง provider](evidence/0.3.1/stf-ui.json) |
| หยุด provider ตัดเครือข่าย ถอน token | โฮสต์ / งานและผลลัพธ์ | เครื่องอื่นทำต่อและคิวเก่าไม่ได้รับอนุญาต เปิดใหม่แล้วกู้ reservation เดิม | ผ่านบน simulator | [แล็บพร้อม DMG](evidence/0.3.1/stf-recovery.json) |
| Android โดยตรงร่วมกับ STF | กลุ่ม / Macro | ยืนยันเส้นทางหลักและรัน Home ในสองเส้นทาง | ผ่านบน simulator | [ADB และ STF Emulator](evidence/0.3.1/stf-mixed.json) |
| ตรวจพบ iPhone และเปิดรายละเอียด | จอรวม / อุปกรณ์ | ตรวจรายชื่อร่วมกับ Android สร้างกลุ่ม ดูรุ่น iOS แยก capability | ผ่านบนเครื่องจริง | [iPhone SE รุ่น 3 บน Mac](evidence/0.3.1/stf-mixed.json) |
| ควบคุม iPhone จริง | รายละเอียด | ส่ง input ผ่าน WDA ที่ sign และผูกกับเครื่อง | ติดข้อจำกัด | เครื่องที่ตรวจได้รองรับรายละเอียด บัญชี/เซสชัน WDA ยังขาด |
| ควบคุม Android จริงข้ามสองคอม | โฮสต์ / จอรวม | ใช้ลินุกซ์แยกเครื่องและโทรศัพท์ USB จริง | ติดข้อจำกัด | แล็บใช้สอง Linux provider บน Mac เครื่องเดียว |
| การจับคู่ Wireless Debugging | โฮสต์ | ตรวจรหัสจับคู่ทาง stdin และข้อผิดพลาด | ผ่านบน simulator | [wireless contract](../tests/acceptance.test.cjs) การกดยืนยันบนโทรศัพท์จริงยังต้องทดสอบ |
| Scheduler และ diagnostics | Macro / ระบบ | ตรวจงานซ้อน รอบที่เริ่มแล้ว และการตัดข้อมูลลับก่อนส่งออก | ผ่านบน simulator | [Scheduler](../tests/core.test.cjs) และ [diagnostics](../tests/acceptance.test.cjs) |

**ผลวัดจาก DMG** ในรอบจำลองที่เปิด 8 จอ มีทะเบียน 200 เครื่อง ส่ง Home ได้ 200 เครื่องและได้ผลครบ 200/200 เอาต์พุตเก็บเวลาแต่ละเป้าหมายไว้ด้วย เวลาตั้งแต่ส่งจนจบ p50/p95 เท่ากับ 43/63 ms และเวลารอคิว p95 เท่ากับ 1,073 ms รอบเดียวกันวัดจาก input ในช่องค้นหาจน DOM ของ React เปลี่ยนได้ 82 ms ค่าระยะเฟรมจาก renderer และจากแต่ละแหล่งภาพอยู่คนละฟิลด์ของรายงาน กลุ่มทดสอบออฟไลน์มีเครื่อง offline จริงในสถานะจำลอง 2 รายต่อรอบ และกลุ่มถูกจองใช้ session HTTPS แยกต่างหาก [ผลวัด 13 รอบ](evidence/0.3.1/load.json)

ผลทดสอบโปรแกรม 56 กรณีและการเปรียบเทียบรุ่นเก่าอยู่ใน [บันทึก regression](evidence/0.3.1/regressions.json) การตรวจไฟล์ติดตั้ง ลายเซ็น และเนื้อหาใน app.asar อยู่ใน [บันทึกรุ่น](evidence/0.3.1/release.json)

## หลักฐานรุ่น 0.3.0 และรุ่นก่อนหน้า

เปิดแอปที่เมานต์จาก DMG แบบอ่านอย่างเดียวบน Mac M4, macOS 26.1 arm64, RAM 16 GB ใช้โปรไฟล์ชั่วคราวและบัญชี STF ระดับผู้ใช้สองบัญชี STF 3.10.0 ทำงานจริงบน Linux สอง provider ใน Docker Desktop บน Mac เครื่องเดียว ปลายทาง Android เป็น Emulator API 37 สองเครื่อง ส่วน iPhone SE รุ่น 3 ต่อกับ Mac จริง สถานะ “ผ่านบน simulator” ในตารางระบุชนิดของปลายทางและวิธีตรวจในแถวเดียวกัน

จำนวนสามค่าตามลำดับคือ เครื่องในทะเบียน / เครื่องที่ส่งคำสั่งที่ระบุได้ / จอที่ได้รับเฟรมพร้อมกัน แล็บ STF วัด Home ได้ **2 / 2 / 2** ขณะถือสิทธิ์ครบ รอบจอผสมก่อนจองวัด **5 / 1 / 0** เพราะพบ Android สองเครื่องผ่านสองเส้นทางและมี iPhone อีกเครื่อง ชุดโหลด Box simulator เปิดภาพจำลองได้ **200 / 200 / 8** ในรอบพร้อมครบ หลักฐานด้านล่างแยกการวัดทั้งสามชุด

| ความสามารถ | หน้า | เกณฑ์ผ่าน วิธีทดสอบและระบบที่ใช้ | ผล | หลักฐานและข้อจำกัด |
|---|---|---|---|---|
| เพิ่ม STF และตรวจบัญชี | โฮสต์ | ใช้ URL และ token ทดสอบก่อนบันทึก เข้าสู่ระบบด้วยบัญชีตรงกันใน DMG | ผ่านบน simulator | [UI จริง + STF](evidence/stf-ui.json), [วิธีทำ](stf.md) |
| URL ใบรับรองและ token | โฮสต์ | contract แยก URL ไม่ปลอดภัย, TLS และ 401 ทดลองถอน token จริงและยืนยันใหม่ | ผ่านบน simulator | [contract](../tests/stf.test.cjs), [การกู้คืน](evidence/stf-recovery.json) |
| ตรวจพบและระบุที่อยู่ | จอรวม | อ่าน provider ของแต่ละ Android จาก STF แล้วค้นและเปิดการ์ด | ผ่านบน simulator | [ภาพทะเบียน](evidence/stf-inventory.png) |
| จองเครื่อง | รายละเอียด | จองจาก React และอ่าน owner จาก STF API ด้วยบัญชีระดับ user | ผ่านบน simulator | [แพ็กเกจ](evidence/stf-ui.json) |
| ผู้อื่นจองเครื่อง | รายละเอียด | บัญชีที่สองจองจาก STF โดยตรง Box ปฏิเสธการควบคุมเครื่องนั้น | ผ่านบน simulator | [ทดสอบกับ STF](evidence/stf-lab.json) |
| แยกผู้สั่งใน Box | รายละเอียด / API / Macro | ผู้ดูและผู้ควบคุมอีก session ถูกปฏิเสธ ตรวจบทบาทข้าม HTTPS Agent และ API | ผ่านบน simulator | [แล็บ](evidence/stf-lab.json), [สิทธิ์ของแพ็กเกจ](evidence/access-0.3.json) |
| ภาพนิ่ง | รายละเอียด | ขอภาพผ่าน IPC ตรวจ JPEG signature และจำนวนไบต์จาก STF | ผ่านบน simulator | [screenshotBytes](evidence/stf-ui.json) |
| ภาพสด | จอรวม / รายละเอียด | เปิด JPEG WebSocket สอง provider รอภาพใน React ทั้งคู่ บันทึกเวลาเฟรมแรกและคืน handle เมื่อปิด | ผ่านบน simulator | [ภาพจาก DMG](evidence/stf-two-providers.png), [soak](evidence/stf-lab.json) |
| แตะ | รายละเอียด | ส่ง tap ผ่าน Socket.IO ที่ผูกกับเครื่อง รับผล tx จาก worker | ผ่านบน simulator | [การทดสอบท่าทาง](evidence/stf-lab.json) |
| กดค้าง | รายละเอียด | ส่ง long-press บน Android และรับผลการทำงาน | ผ่านบน simulator | [แล็บ Android](evidence/stf-lab.json) |
| ปัด | รายละเอียด | ส่ง swipe ที่ normalize แล้วและรับผลการทำงาน | ผ่านบน simulator | [แล็บ Android](evidence/stf-lab.json) |
| พิกัดและเฟรมที่มาช้า | รายละเอียด | ตรวจสี่มุมและกึ่งกลางหลังหมุนและมีขอบว่าง หน่วงเฟรม A ขณะเลือก B ตรวจภาพและปลายทาง | ผ่านบน simulator | [พิกัด](../tests/coordinates.test.cjs), [UI จำลอง](evidence/load-0.3.json) |
| Home | รายละเอียด / จอรวม | เปิด Settings แล้วกด Home จาก React อ่าน topResumedActivity จาก Android ยืนยัน launcher | ผ่านบน simulator | [ผลและเวลาคำสั่ง](evidence/stf-ui.json) |
| เปิดแอป | รายละเอียด | เปิด package Settings ใน Android Emulator ผ่าน provider ที่สอง | ผ่านบน simulator | [แล็บ Android](evidence/stf-lab.json) |
| ข้อความไทยและ emoji | รายละเอียด | ส่ง “ทดสอบ กำลังพิมพ์ 123 😊” อ่านค่าจาก UI hierarchy ของช่องกรอกจริง และตรวจการปฏิเสธช่องรหัสผ่าน | ผ่านบน simulator | [ผลตรวจ](evidence/stf-lab.json), [ตัวทดสอบ](../scripts/stf-lab-check.cjs) |
| ติดตั้ง APK | รายละเอียด / งานชุด | ส่ง helper และ APK ทดสอบผ่าน STF Storage ตรวจ SHA-256 ของ APK ที่ติดตั้งจริง | ผ่านบน simulator | [คำยืนยันการติดตั้งที่ใช้ทดสอบ](../scripts/stf-lab-check.cjs), [ผลแล็บ](evidence/stf-lab.json) |
| ส่งไฟล์ | รายละเอียด / งานชุด | เลือกไฟล์ไบนารี ตรวจขนาดและ SHA-256 ใน Android Downloads แล้วลบไฟล์ทดสอบ | ผ่านบน simulator | [digest ที่อ่านตรวจ](evidence/stf-lab.json) |
| งานสอง provider | จอรวม / งานและผลลัพธ์ | เลือกสองการ์ด ยืนยัน Home ตรวจผลแยกสอง UUID พร้อม correlation ID | ผ่านบน simulator | [งานชุด](evidence/stf-ui.json) |
| Macro และ dry run ผสม | อัตโนมัติ | กลุ่ม STF, ADB, Apple แสดงความสามารถก่อนส่ง ไม่มีการจองหรือ input ระหว่าง dry run จากนั้นรัน Macro Home บน Android ผ่าน ADB และ STF อย่างละเครื่อง ได้ผลสำเร็จสองรายการ | ผ่านบน simulator | [กลุ่มผสมและ Apple จริง](evidence/stf-mixed.json), [contract](../tests/acceptance.test.cjs) |
| คืนเครื่อง | รายละเอียด | คืนทั้งสองผ่าน React และยืนยันกับ STF API เครื่องเดิมไม่มี owner | ผ่านบน simulator | [UI](evidence/stf-ui.json) |
| ถอน/เปลี่ยนสิทธิ์ระหว่างงาน | รายละเอียด / งานและผลลัพธ์ | ถอนการจองภายนอก A ปฏิเสธ input ขณะที่ B ยังทำงาน ทดสอบคิวที่ถือ grant เก่า | ผ่านบน simulator | [STF จริง](evidence/stf-lab.json), [คิว](../tests/stf.test.cjs) |
| provider หยุดและเริ่มใหม่ | โฮสต์ / งานและผลลัพธ์ | หยุด Linux provider B ขณะมีคำสั่งรอ A ยังทำงาน B กลับมาได้ UUID เดิมและ connection ID ใหม่ | ผ่านบน simulator | [ทดสอบ process จริง](evidence/stf-recovery.json) |
| เครือข่ายขาด | โฮสต์ / จอรวม | ตัด proxy ระหว่าง Box กับ STF ตรวจสถานะ offline ไม่มีการสลับเส้นทาง และคืนเฉพาะสิทธิ์เดิม | ผ่านบน simulator | [การกู้คืน](evidence/stf-recovery.json) |
| ผลไม่ทราบและ retry | งานและผลลัพธ์ | ตัดการตอบกลับ Socket.IO ขณะที่ Home ไปถึง Android แล้ว อ่าน launcher จากเครื่องและผลไม่ทราบจาก Box ทดสอบปิดแอปกลางงานด้วย | ผ่านบน simulator | [Android ที่ได้รับ Home](evidence/stf-lab.json), [contract](../tests/stf.test.cjs), [DMG](evidence/stf-recovery.json) |
| ปิดแอปกลางงาน | งานและผลลัพธ์ / โฮสต์ | SIGKILL แอปที่เปิดจาก DMG เปิดซ้ำด้วย profile เดิม reauthenticate แล้วตรวจการคืน reservation ที่ตรงกัน | ผ่านบน simulator | [DMG](evidence/stf-recovery.json) |
| ยืนยันเส้นทางหลัก | รายละเอียด | เชื่อมอุปกรณ์เดียวทั้ง ADB และ STF ผู้ดูแลเลือก alias กับเส้นทางหลัก ส่วนอีกเส้นทางหยุดรับคำสั่ง | ผ่านบน simulator | [แล็บผสม](evidence/stf-mixed.json) |
| serial ซ้ำหรือเปลี่ยนเครื่องในพอร์ต | ทะเบียน / คิว | ทดสอบแยก UUID และพักอุปกรณ์กำกวม งานค้างไม่ตามไปยังการเชื่อมต่อใหม่ | ผ่านบน simulator | [STF](../tests/stf.test.cjs), [transport](../tests/acceptance.test.cjs), [ข้อจำกัด serial ภายใน STF](stf.md) |
| สำรอง/นำเข้า/ย้อนรุ่น | ตั้งค่า | นำเข้าข้อมูลเดิมและคืนข้อมูลก่อนเปลี่ยน ตรวจกรณีผิดรูปแบบหรือเขียนไม่ได้ ไม่ส่งออกข้อมูลรับรอง STF | ผ่านบน simulator | [ข้อมูลเดิม](../tests/core.test.cjs), [STF](../tests/stf.test.cjs), [คู่มือผู้ดูแล](operations.md) |
| iPhone ในกลุ่มเดียว | จอรวม / รายละเอียด | อ่านชื่อรุ่นและ iOS ด้วย Apple provider ค้นหากลุ่มผสมและเปิดรายละเอียดบน Mac | ผ่านบนเครื่องจริง | [iPhone SE รุ่น 3](evidence/stf-mixed.json) |
| ควบคุม iPhone จริง | รายละเอียด | ต้องมี Appium กับ signed WDA ที่ผูก UDID ของเครื่อง | ติดข้อจำกัด | รอบนี้ iPhone รายงาน capability detail |
| โหลดและการนับผล | จอรวม / งานและผลลัพธ์ | Box simulator ที่ 10, 40, 100, 200 ครบ / ออฟไลน์บางเครื่อง / ถูกจองบางเครื่อง เทียบผลกับจำนวนเป้าหมาย | ผ่านบน simulator | [แยกรายรอบ](evidence/load-0.3.json), [baseline 0.2](evidence/baseline-0.2.json) |
| ทรัพยากรและ soak | จอรวม | เก็บเวลาระหว่างเปิดสองจอและเวลาของเฟรม ดู working set ของ Electron กับทรัพยากร Linux container ระหว่างแสดงภาพ | ผ่านบน simulator | [Electron](evidence/stf-ui.json), [Docker](evidence/stf-host-metrics.json), [120 วินาที](evidence/stf-lab.json) |
| ปิดหน้าต่างและเปิดใหม่บน Mac | จอรวม / Dock | เปิดด้วยโปรไฟล์ชั่วคราว สั่ง refresh ปิดหน้าต่างระหว่างรอการแจ้งเตือน ทิ้งไว้ให้ระบบตรวจเครื่อง เปิดใหม่และตรวจว่า React ได้รับข้อมูล ทำซ้ำ 3 รอบจาก DMG และ 3 รอบจาก Applications | ผ่านบนเครื่องจริง | [เทียบ 0.1.0 กับ 0.3.0 บน Mac](evidence/window-lifecycle-macos.json) ใช้อุปกรณ์จำลองสองเครื่อง |
| ติดตั้งบน Mac | Finder | ตรวจ hdiutil/codesign เปิดแอปจาก DMG ที่ mount read-only ทดสอบครบตั้งแต่เพิ่มโฮสต์จนคืนเครื่อง | ผ่านบนเครื่องจริง | [ข้อมูลรุ่นและ SHA-256](evidence/release-0.3.json) |
| ฮาร์ดแวร์ Android ข้ามคอมกายภาพ | จอรวม | ต้องมี Android และ USB host จริงอย่างน้อยสองชุด | ติดข้อจำกัด | [เงื่อนไขทดสอบหน้างาน](remaining-work.md) |

[วิธีสร้างแล็บและคำสั่งทดสอบ](stf-lab.md) · [สถาปัตยกรรม](architecture.md) · [งานที่ยังต้องวัด](remaining-work.md)

## ประวัติการตรวจรับ Box Phone Desktop 0.2.0

[ภาพจอรวมจากแอปที่ติดตั้ง](evidence/dashboard-simulator.png) · [รุ่น ลายพิมพ์ SHA-256 รายชื่อเทสต์ และสุขภาพโฮสต์](release-check.json)

ตรวจบน macOS 26.1 arm64, Apple M4 10 คอร์, RAM 16 GB, ADB 37.0.1 และ Xcode 26.1.1 เริ่มจากชุดทดสอบเดิม 11 รายการและเปิดแอป 0.1.0 สำเร็จ ข้อมูลทดสอบใช้ Electron userData, Android AVD และ CoreSimulator device set ชั่วคราว สถานะผ่านบน simulator ครอบคลุม provider จำลอง, contract test หรือ emulator ตามหลักฐานในแต่ละแถว สถานะผ่านบนเครื่องจริงระบุโทรศัพท์หรือคอมที่ทดสอบโดยตรง

## หลักฐานและวิธีรันซ้ำ

- **Core** ใช้ `npm test` ดู tests/core.test.cjs สำหรับทะเบียน งาน คิว การกู้คืนและ scheduler
- **Contract** ใช้ `npm test` ดู tests/acceptance.test.cjs, tests/operator.test.cjs, tests/agent.test.cjs และ tests/coordinates.test.cjs สำหรับกรณีล้มเหลวและสิทธิ์
- **Desktop** ใช้ `npm run acceptance -- "/path/to/Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop"` ดู scripts/acceptance.cjs และ [ผลรันแพ็กเกจและโหลด](load-results.json)
- **Device** ใช้ scripts/device-check.cjs กับ AVD ชั่วคราวชื่อ BoxPhoneQA ซึ่งติดตั้ง field-test.apk และ iOS Simulator ที่บูตอยู่ กำหนด BOX_QA_EMULATOR เป็น serial ของ AVD และ BOX_PHONE_SIMSET เป็นไดเรกทอรี simulator ส่งพาธ executable ที่ต้องการตรวจเป็นอาร์กิวเมนต์แรก ตัวทดสอบส่งคำสั่งไปยัง Android Emulator และ iOS Simulator ส่วน iPhone จริงอ่านเฉพาะข้อมูล [ผลอุปกรณ์](device-results.json)
- **สิทธิ์บนแพ็กเกจ** ใช้ `node scripts/roles-check.cjs "/path/to/Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop"` ทดสอบบัญชีแยกกันและ Agent HTTPS ด้วย CA ชั่วคราว [ผลการทดสอบสิทธิ์](access-results.json)
- **แพ็กเกจ** ใช้ `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` และ `CSC_IDENTITY_AUTO_DISCOVERY=false npm run package:mac` ตรวจด้วย hdiutil verify แล้วเปิด .app จาก DMG ที่เมานต์แบบอ่านอย่างเดียว

## การเชื่อมต่อและทะเบียน

| ความสามารถ | หน้า | เกณฑ์ผ่านและวิธีทดสอบ | หลักฐานและสิ่งที่ยังต้องตรวจ | สถานะ |
|---|---|---|---|---|
| ตรวจหา Android | จอรวม | พบ ADB transport และเลือกจากทะเบียนได้ | Device ตรวจ Android Emulator API 37 | ผ่านบน simulator |
| ถอดเสียบและอนุญาต USB | โฮสต์ | ปลดล็อก ยอมรับ RSA ถอดสายเสียบใหม่ในช่องเดิม | ไม่มีโทรศัพท์ Android จริงและ hub ที่ใช้วัดในรอบนี้ | ติดข้อจำกัด |
| จับคู่ Wireless debugging | โฮสต์ | ใช้พอร์ตจับคู่และส่งรหัสเฉพาะทาง stdin | Contract ตรวจ argument และช่องส่งรหัส ต้องทดสอบเครือข่ายกับโทรศัพท์ | ติดข้อจำกัด |
| เชื่อมต่อหลังจับคู่ | โฮสต์ | ใช้พอร์ต connection แยกและแสดงผล ADB | มีเส้นทาง local/Agent รอ Android จริง | ติดข้อจำกัด |
| UUID / serial เปลี่ยน | จอรวม → เครื่องที่เลือกและทะเบียน | ทะเบียนเดิมกลับมา ชื่อและประวัติ serial อยู่ครบหลังยืนยัน | Core เปลี่ยน serial ที่พอร์ตเดิมและตรวจ history | ผ่านบน simulator |
| กักเครื่องกำกวม | รายละเอียด | ส่ง A ที่ถูกแทนไม่ได้จนยืนยัน ส่วน B สำเร็จ | Core และ Contract ตรวจ queue และ transport หลังสลับเครื่อง | ผ่านบน simulator |
| ค้นและกรอง | จอรวม / อุปกรณ์ | กรองกลุ่มหรือคำค้นหลายคำแล้วเปิดถูกเครื่อง | Desktop กรองกลุ่ม Device ค้นชื่อโฮสต์และ serial | ผ่านบน simulator |
| ข้อมูลรายเครื่อง | รายละเอียด | ตั้งชื่อ กลุ่ม แท็ก หมายเหตุ ช่อง แล้วโหลดโปรไฟล์เดิม | Desktop เปิดใหม่ตรวจกลุ่ม Core ตรวจชื่อ แท็ก หมายเหตุและช่อง | ผ่านบน simulator |
| ข้อมูลหลายเครื่อง | จอรวม → เครื่องที่เลือก | เพิ่มแท็กหรือเปลี่ยนกลุ่มตามรายชื่อ | Desktop เพิ่มแท็กให้สี่เครื่องแล้วตรวจค่าราย UUID | ผ่านบน simulator |
| หมายเลขกล่องกับพอร์ต | รายละเอียด | หลังเสียบกลับตำแหน่งจริงตรง USB path | ทะเบียนจำลองผ่าน ต้องยืนยันผังบน hub จริง | ติดข้อจำกัด |
| ค่าที่อ่านได้และเวลา | รายละเอียด | อ่านรุ่น แบตเตอรี่ พื้นที่ IP ความละเอียด เวลา และแยกศูนย์จากค่าว่าง | Android detail ผ่าน ADB ใน Device รอบอ่านเบื้องหลังสูงสุดสองเครื่องต่อรอบ | ผ่านบน simulator |
| ข้อมูลเดิมและนำเข้า | ตั้งค่า | นำเข้าข้อมูลเดิมแล้วส่งคำสั่งได้ รหัสเดิมยังอยู่ | Core นำเข้าข้อมูลที่ขาด audit และ platform | ผ่านบน simulator |
| กู้คืนเมื่อนำเข้าผิด | ตั้งค่า | รูปแบบผิดหรือ ENOSPC ต้องไม่ทับไฟล์เดิม | Contract เทียบไฟล์และหน่วยความจำ Core เทียบ .previous | ผ่านบน simulator |

## จอรวมและควบคุมเครื่องเดียว

| ความสามารถ | หน้า | เกณฑ์ผ่านและวิธีทดสอบ | หลักฐานและสิ่งที่ยังต้องตรวจ | สถานะ |
|---|---|---|---|---|
| โหมดเฉพาะสถานะ | จอรวม | เปลี่ยนโหมดแล้วไม่ขอภาพย่อ | Desktop ใช้โหมดนี้สลับโฟกัส | ผ่านบน simulator |
| ภาพย่อเฉพาะหน้าที่เปิด | จอรวม | เปิดหน้า แสดงการ์ดสูงสุด 12 รายการและปล่อยภาพหน้าเก่า | Desktop ทดสอบหลายขนาดทะเบียน | ผ่านบน simulator |
| สตรีมจากโฮสต์ | รายละเอียด / การ์ด | ได้เฟรมลำดับเพิ่ม ปิดแล้วหยุด process | Device อ่านสตรีม Android ผ่าน Agent อีกโปรเซสบน loopback | ผ่านบน simulator |
| ภาพค้าง | รายละเอียด | ถ้า sequence ไม่เพิ่มเกิน 4 วินาที ให้เห็นเวลาล่าสุดและสถานะค้าง | UI ใช้เวลาของเฟรมจากโฮสต์ ความคลาดเคลื่อนนาฬิกาโฮสต์ต้องตรวจภาคสนาม | ผ่านบน simulator |
| ขนาด FPS และบิตเรต | ตั้งค่า | กำหนด encoder bitrate และตัวกรอง fps/scale | Device เปิดโปรไฟล์ 360 px, 5 FPS, 2 Mbps อัตราจริงขึ้นกับภาพต้นทาง | ผ่านบน simulator |
| จำกัดจอสดต่อโฮสต์ | การ์ด | สี่ session ต่อโฮสต์ จอที่ห้าถูกปฏิเสธและเปิดแทนช่องที่ปิดได้ | Contract และ Desktop เปิดการ์ดสดจำลองแปดใบในสองโฮสต์พร้อมกับงานชุด | ผ่านบน simulator |
| ผังและการเรียง | จอรวม / ตั้งค่า | ลากหัวการ์ดแล้วเปิดโปรไฟล์เดิม ได้ลำดับเดิม | Core ตรวจลำดับ UUID หลังผ่านการส่งออกและนำเข้า | ผ่านบน simulator |
| หมุนและเต็มจอ | รายละเอียด | หมุน 90 องศาและพิกัดยังอ้างภาพต้นทาง กดเต็มจอแล้วออกได้ | Contract พิกัดทั้งสี่ทิศ | ผ่านบน simulator |
| เฟรมเก่าหลังเปลี่ยนโฟกัส | รายละเอียด | หน่วงเฟรม A เปิด B แล้วตรวจภาพ ชื่อ และ audit ของ tap | Desktop ตรวจ serial ในภาพและเป้าหมายคำสั่ง | ผ่านบน simulator |
| ภาพนิ่ง | รายละเอียด | screenshot เป็นภาพ PNG ที่อ่านได้ | Device ตรวจ simctl และ ADB | ผ่านบน simulator |
| อัด WebM ในแอป | รายละเอียด | เลือกปลายทาง หยุด และอ่าน codec/ขนาดด้วย ffprobe | Device ตรวจผ่าน Electron dialog ที่คืนพาธทดสอบ | ผ่านบน simulator |
| อัด MP4 ด้วย scrcpy | รายละเอียด | เริ่ม หยุด และเล่นไฟล์ MP4 ได้ | ไม่มี scrcpy บนโฮสต์นี้ ใช้ WebM เป็นเส้นทางที่ทดสอบ | ติดข้อจำกัด |
| แตะ กดค้าง ปัด เลื่อน | รายละเอียด | พิกัดสี่มุมและกลางในภาพแนวตั้ง/นอนและมีขอบว่าง | Contract กับ Desktop ทดสอบ tap ยังต้องวัดความแม่นยำบนเครื่องจริง | ผ่านบน simulator |
| ปุ่มระบบและคีย์ลัด | รายละเอียด | สั่งผ่าน UI/คีย์ลัดแล้วมีผลตรงเครื่อง | Device ส่ง Home/Recent ซ้ำระหว่างทดสอบสตรีม | ผ่านบน simulator |
| Unicode / วางข้อความ | รายละเอียด | พิมพ์ไทย อังกฤษ ตัวเลขและ emoji แล้วอ่านจากช่องเป้าหมาย | Device ตรวจ XML ตรงกับข้อความที่ส่ง และทดสอบช่องรหัสผ่านปฏิเสธ | ผ่านบน simulator |
| ติดตั้ง/ตรวจ/ถอดส่วนเสริม | รายละเอียด | APK ติดตั้งแล้วใช้ instrumentation ได้ ถอดตามคำสั่งผู้ดูแล | Device ติดตั้ง APK ผ่าน Agent และอ่านค่าที่กรอก | ผ่านบน simulator |
| เปิดแอป | รายละเอียด | เปิด package หรือ bundle ID ที่เลือก | Device เปิด Settings บน iOS Simulator | ผ่านบน simulator |
| ส่งไฟล์และติดตั้ง APK | รายละเอียด | ไบต์ที่เครื่องได้รับตรงกับไฟล์ที่เลือก | Device ส่งไฟล์และ APK ผ่าน Agent ตรวจเนื้อหาใน Download | ผ่านบน simulator |
| ข้อความใช้บ่อย | รายละเอียด / ตั้งค่า | เก็บข้อความแล้วเลือกกลับมากรอก | Core นำข้อมูลที่มีข้อความสำเร็จรูปกลับเข้าและตรวจค่าหลังนำเข้า | ผ่านบน simulator |

## งานชุดและ Macro

| ความสามารถ | หน้า | เกณฑ์ผ่านและวิธีทดสอบ | หลักฐานและสิ่งที่ยังต้องตรวจ | สถานะ |
|---|---|---|---|---|
| เลือกกลุ่ม / ผลค้นหา | จอรวม | จำนวนและชื่อเป้าหมายตรงก่อนยืนยัน | Desktop กรองกลุ่ม เลือกทั้งหมด และตรวจผล Home | ผ่านบน simulator |
| ซิงก์จากเครื่องหลัก | รายละเอียด | tap/swipe เป็นสัดส่วน text/ปุ่มระบบส่งไปตามรายชื่อ | Contract ตรวจการแปลงพิกัด ต้องตรวจผังแอปต่างรุ่นบนอุปกรณ์จริง | ผ่านบน simulator |
| เลือกองค์ประกอบ UI | จอรวม | พบหนึ่งองค์ประกอบจึงแตะ ไม่มีหรือซ้ำต้องรายงานต่อเครื่อง | Contract ตรวจ XML hierarchy | ผ่านบน simulator |
| ค่าต่างรายเครื่อง | จอรวม | หนึ่งบรรทัดต่อเป้าหมาย จับคู่ค่ากับ UUID | คำสั่งเก็บ values ตาม UUID สำหรับ retry | ผ่านบน simulator |
| APK และไฟล์เป็นชุด | จอรวม | Agent ได้เนื้อหาจริงพร้อมตรวจ SHA-256 | Contract และ Device ทดสอบการส่งจริงผ่าน Agent ไป Emulator จำกัดไฟล์ไม่เกิน 32 MiB | ผ่านบน simulator |
| จับภาพเป็นชุด | จอรวม | เลือกโฟลเดอร์และได้ผลสำเร็จ/พลาดรายเครื่อง | Desktop ยืนยันรายชื่อแล้วตรวจไฟล์ภาพสี่ไฟล์ที่บันทึกลงโฟลเดอร์ชั่วคราว | ผ่านบน simulator |
| คิวข้ามงาน | งาน | จำกัด global/host/device เมื่อเริ่มอย่างน้อยสองงาน | Core, Contract และ Desktop ทดสอบสองงานพร้อมกัน Core ตรวจเพดานรวม 3 และเพดานต่อโฮสต์ 2 | ผ่านบน simulator |
| Delay / timeout / cancel | งาน | หน่วงตามค่า จำกัดเวลารอ และยกเลิกเป้าหมายที่ยังไม่ส่ง | Core cancel และ Contract unknown | ผ่านบน simulator |
| Retry เลือกรายเครื่อง | งาน | ไม่ส่งซ้ำสถานะ unknown โดยอัตโนมัติ | Contract จำลอง response หายและ Core retry เฉพาะเครื่องที่พลาด | ผ่านบน simulator |
| บันทึก Macro | รายละเอียด / อัตโนมัติ | บันทึกจากการใช้จริง ปรับขั้นตอนแล้วเล่นซ้ำ | Desktop บันทึก Home จาก modal เรียง Back ขึ้นก่อน แล้วรันกับสี่เครื่อง | ผ่านบน simulator |
| แก้ เรียง เวอร์ชัน ต้นแบบ | อัตโนมัติ | เปลี่ยนลำดับ บันทึกรุ่นใหม่ เปิดรุ่นเดิมเป็นสำเนา | saveMacro เก็บ history การแก้ Macro จะพักตารางที่ผูกรุ่นเดิม | ผ่านบน simulator |
| Wait / condition / branch / ตัวแปร | อัตโนมัติ | ขยายขั้นตอนตาม platform/model/serial/state/location ก่อนรัน | Contract ตรวจค่าที่แทนในสาขาที่เลือก | ผ่านบน simulator |
| Dry run และงานผสม | อัตโนมัติ | เห็นเป้าหมาย ขั้นตอน ค่าจริงและความสามารถโดยไม่มี input | Desktop เทียบจำนวน audit ก่อนและหลัง dry run แล้วตรวจผล replay อีกครั้ง | ผ่านบน simulator |
| Retry policy และหลักฐาน | อัตโนมัติ / งาน | retry เฉพาะคำสั่งที่อนุญาต เมื่อไม่ทราบผลให้หยุด | เก็บ step, actor, macro version และภาพถ้าเปิด captureFailures | ผ่านบน simulator |
| Scheduler | อัตโนมัติ | เมื่อข้ามรอบรันรอบเดียว ห้ามซ้อนงานเดิม และพักเมื่อเปลี่ยนรุ่น | Core จำลองเวลาที่พลาดและเรียก tick พร้อมกัน | ผ่านบน simulator |
| REST และ JavaScript | API | preview และส่งงานภายใต้บัญชีเดียวกับ desktop | Contract เรียก TLS REST ด้วยบัญชีและ token หมดอายุ ดู scripts/operator-example.mjs | ผ่านบน simulator |

## สุขภาพ การเข้าถึง iPhone และแพ็กเกจ

| ความสามารถ | หน้า | เกณฑ์ผ่านและวิธีทดสอบ | หลักฐานและสิ่งที่ยังต้องตรวจ | สถานะ |
|---|---|---|---|---|
| CPU / RAM / USB / network | โฮสต์ | เวลาที่ตรวจและหน่วยชัดเจน ไม่มีข้อมูลใช้ null | macOS os.cpus, RSS, netstat และ ioreg ให้จำนวน USB และไบต์เครือข่าย | ผ่านบนเครื่องจริง |
| GPU utilization | โฮสต์ | อ่านค่า GPU ของ Apple Silicon พร้อมแหล่งและหน่วย | ตรวจค่า Device Utilization % จาก ioreg AGXAccelerator ใน release-check.json | ผ่านบนเครื่องจริง |
| USB throughput | โฮสต์ | วัดอัตราที่ controller รายงาน | มีจำนวนอุปกรณ์จาก ioreg รุ่นนี้ไม่มีตัวนับไบต์ต่อวินาทีของ USB | ติดข้อจำกัด |
| correlation และ diagnostics | เหตุการณ์ / ตั้งค่า | ค้นคำสั่งด้วย ID และไม่มี token, pairing code, clipboard, text | Contract ทดสอบ payload ที่ใส่ข้อความจำเพาะ | ผ่านบน simulator |
| Agent version / rollback | โฮสต์ | ปฏิเสธ protocol ต่างรุ่น และย้อนทั้ง Agent และ Desktop | handshake โปรโตคอล 2 และคู่มือ operations.md | ผ่านบน simulator |
| Agent / network หลุด | โฮสต์ / งาน | เมื่อขาดคำตอบขึ้น unknown แล้วตรวจสอบก่อนส่งซ้ำ | ทดสอบหยุดโปรเซส Agent จริงบน loopback สั่งเครื่อง local ระหว่างขาดการเชื่อมต่อ เริ่ม Agent ใหม่แล้ว UUID/ตำแหน่งยังอยู่ | ผ่านบน simulator |
| แอปปิดกลางงาน | งาน | เปิดใหม่ได้ interrupted และแยกเป้าหมายที่ผลไม่แน่นอน | Core ทดสอบข้อมูลค้างขณะเริ่มระบบ | ผ่านบน simulator |
| พื้นที่เก็บไม่พอ | ตั้งค่า / งาน | ไม่ทับฐานเดิมและรายงานการเขียนล้มเหลว | Contract จำลอง ENOSPC ในการนำเข้า Core ฉีด ENOSPC ก่อนและหลังส่ง input แล้วตรวจจำนวนคำสั่งที่ถึงเครื่อง | ผ่านบน simulator |
| ธีม คีย์ลัด โปรไฟล์ โฟลเดอร์ | ตั้งค่า | บันทึกและใช้ค่าหลังเปิดโปรไฟล์เดิม | JsonStore และ Desktop การตั้งค่าไปยัง UI และ pipeline จริง | ผ่านบน simulator |
| สิทธิ์สามบทบาท | เข้าสู่ระบบ / API | viewer สั่งโดยตรงไม่ได้ ตรวจสิทธิ์ก่อนส่งจาก UI, API, Macro | Contract ทดสอบ REST 403 และ roles-check ทดสอบ viewer เรียก IPC ตรง 6 ช่องทาง | ผ่านบน simulator |
| จองเครื่องและ session หมดอายุ | รายละเอียด / API | คนอื่นควบคุมเครื่องที่จองไม่ได้ token หมดอายุเป็น 401 | roles-check ตรวจผู้ดูแลส่งข้ามการจองของ operator บน Agent ไม่ได้ Contract ตรวจ token หมดอายุ | ผ่านบน simulator |
| TLS / Agent token | โฮสต์ / API | ปฏิเสธ token ผิดและบังคับ TLS นอก loopback | roles-check เปิด DMG ติดต่อ Agent HTTPS และทดสอบ operator REST แยกใน Contract | ผ่านบน simulator |
| ทะเบียน iPhone | อุปกรณ์ / จอรวม | อ่านชื่อ รุ่น สถานะและระบบของ iPhone ที่เสียบ Mac | Device พบ iPhone SE รุ่น 3 iOS 27.2.1 พร้อมความสามารถอ่านรายละเอียด | ผ่านบนเครื่องจริง |
| ภาพและเปิดแอป iOS Simulator | รายละเอียด | ตรวจ PNG และเปิด Settings บนเครื่องจำลองจริงของ Xcode | Device ใช้ simulator iOS 26.1 | ผ่านบน simulator |
| ควบคุม iPhone ด้วย XCUITest | รายละเอียด | session ตรง UDID และคำสั่งสำเร็จบน iPhone จริง | มี adapter และ contract test ยังไม่มี WDA ที่ provision และรันกับ iPhone เครื่องนี้ | ติดข้อจำกัด |
| โหลดหลายโฮสต์ | งาน / จอรวม | 10, 40, 100, 200 รายการ พร้อมครบและเสียสองเครื่อง ได้ผลครบ | Desktop ทดสอบเก้ารอบ รวมรอบทะเบียน 200 / รับคำสั่ง 200 / จอสดจำลอง 8 ดู load-results.json | ผ่านบน simulator |
| ฮาร์ดแวร์หลายเครื่องและ soak | จอรวม | วัดสามตัวเลขบนฮาร์ดแวร์ที่ใช้จริง พร้อมเวลาทดสอบและไฟเลี้ยง | ไม่มีชุด Android จริง 200 เครื่องและ hub การวัดสตรีมระยะสั้นอยู่ใน device-results.json | ติดข้อจำกัด |
| DMG macOS | ทุกหน้า | ตรวจ image แล้วเปิด executable จากแพ็กเกจ | macOS 26.1 arm64, ไม่มี Developer ID และ notarization | ผ่านบนเครื่องจริง |

| ความสามารถเพิ่มเติม | หน้า | เกณฑ์ผ่านและวิธีทดสอบ | หลักฐานและสิ่งที่ยังขาด | สถานะ |
|---|---|---|---|---|
| จอสด iPhone | รายละเอียด | เปิดสตรีมและปิดโดยคืนทรัพยากร | ยังไม่มี iOS media pipeline ในรุ่นนี้ | ยังขาด |
| ติดตั้งแอป iPhone | รายละเอียด | ตรวจ signing ของแอป ทดสอบติดตั้งบน UDID ที่เลือก | รุ่นนี้มีการติดตั้ง APK ส่วน IPA ไม่มีใน provider | ยังขาด |
| ฮาร์ดแวร์และซอฟต์แวร์ Windows | แพ็กเกจ | ติดตั้ง เปิด และตรวจ Android จริงบน Windows | สภาพแวดล้อมตรวจรับรอบนี้เป็น macOS arm64 | ติดข้อจำกัด |

เวลาเข้าคิววัดตั้งแต่ Coordinator รับงานชุดจนเป้าหมายได้สิทธิ์ส่ง p50/p95 ของคำสั่งนับจากเริ่มส่งจนบันทึกผล หน่วยเป็น ms ส่วน searchResponseMs รวมเวลาที่ Playwright กรอกคำค้นและรอการ์ดที่ตรงใน DOM ค่า coordinatorRssMiB เป็นหน่วยความจำของโปรเซสหลัก เฟรมจำลองสร้างด้วย SVG และเฟรม Android Emulator มาจาก H.264 ผ่าน FFmpeg ต้องอ่านผลสองชุดแยกกัน

## ผลวัดของไฟล์ส่งมอบ

| ทะเบียน | รับคำสั่งได้ | จอสดจำลอง | จำนวนเป้าหมาย | ส่งถึงคิวอุปกรณ์ | สำเร็จ | ผิดพลาด | p50 / p95 คำสั่ง (ms) | p95 รอคิว (ms) | ค้นหาบน UI (ms) | RSS หลัก (MiB) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 10 | 0 | 10 | 10 | 10 | 0 | 23 / 25 | 24.8 | 114 | 189 |
| 10 | 8 | 0 | 10 | 8 | 8 | 2 | 24 / 25 | 3.3 | 114 | 189 |
| 40 | 40 | 0 | 40 | 40 | 40 | 0 | 22 / 27 | 99.1 | 103 | 194 |
| 40 | 38 | 0 | 40 | 38 | 38 | 2 | 23 / 30 | 103.4 | 104 | 194 |
| 100 | 100 | 0 | 100 | 100 | 100 | 0 | 23 / 29 | 272.8 | 111 | 205 |
| 100 | 98 | 0 | 100 | 98 | 98 | 2 | 24 / 30 | 269.6 | 111 | 222 |
| 200 | 200 | 0 | 200 | 200 | 200 | 0 | 26 / 35 | 639.3 | 115 | 243 |
| 200 | 198 | 0 | 200 | 198 | 198 | 2 | 31 / 43 | 743.1 | 101 | 241 |
| 200 | 200 | 8 | 200 | 200 | 200 | 0 | 25 / 33 | 597.5 | 103 | 284 |

รอบผสมบนโฮสต์ local ก่อนเพิ่ม Agent มีทะเบียน 3 เครื่อง มีคำสั่งเปิดแอปให้ใช้ 2 เครื่อง รอบสตรีมเปิดพร้อมกัน 1 จอจาก Android Emulator ที่โฮสต์ Agent และตรวจจอ local แยกอีกครั้ง iPhone จริงมีทะเบียน 1 เครื่อง พร้อมคำสั่งควบคุม 0 เครื่อง จอสดจริง 0 จอ

รอบสตรีม Android Emulator วัดได้ 195.18 วินาที (0.0542 ชั่วโมง) ตรวจพบ 346 เฟรม ช่วงระหว่างการอ่านที่ได้เฟรมใหม่ยาวสุด 2.467 วินาที มี 1 ครั้งหลังเริ่มที่อ่านแล้วไม่มีเฟรมใหม่ ไม่มีการยืนยันว่าเกิด USB หลุดในรอบนี้ การทดสอบสตรีมบนโทรศัพท์จริงวัดได้ 0 ชั่วโมง วิดีโอตัวอย่าง WebM จาก UI ตรวจด้วย ffprobe ได้ VP8 ขนาด 540 × 960 พิกเซล

DMG มีขนาด 123,698,040 ไบต์ ตรวจเนื้อหาที่บิลด์กับซอร์สและ dist รวม 23 ไฟล์ รวมถึง APK ของส่วนเสริมแยกอีกหนึ่งไฟล์ SHA-256 ของ DMG คือ `d961c4d6f1fa702e269886ed19e84624ebdb72a35f6c06e5c0ffe8635aaf8b58`
