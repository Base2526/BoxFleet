# งานที่ยังเปิดสำหรับ BoxFleet 0.3.8

## แผนตรวจวิดีโอหลายแพลตฟอร์ม

ซอร์สปัจจุบันมีทะเบียน/CSV, ตัวตนผู้ดูรายเครื่องแบบชื่อภายใน, แผนมีเวลาเริ่ม ระยะห่างรอบ เวลาสิ้นสุดและเลือกเครื่องจากกลุ่ม, preview, ตัวเลือกสร้างคิวรายการรอตรวจครั้งเดียวเมื่อถึงเวลา, ตัวอย่างภาพแบบไม่เก็บ payload, ผลรายรายการ/รายเครื่อง/รายรอบ และรายงาน JSON แต่ **ยังไม่มีการเปิดคอนเทนต์อัตโนมัติ ตัวตรวจเป้าหมาย/การเล่น/จุดจบอัตโนมัติ และการอ่าน Insights** Facebook, Instagram, TikTok, Shopee ทั้งสี่ถูกประกาศว่าไม่รองรับการตรวจอัตโนมัติ ผู้ใช้ต้องเปิดและยืนยันผลด้วยตนเอง ผล `completed` จึงไม่ใช่ผลยืนยันของตัวเล่นหรือยอดแพลตฟอร์ม

งานที่ยังต้องทำเมื่อมีสภาพแวดล้อมและการอนุญาตเฉพาะ: ตรวจ adapter แต่ละแอปบน Android จริงกับบัญชีทดสอบ, หาหลักฐานเป้าหมาย/จุดจบที่เสถียร, ทดลอง [Appium UiAutomator2](https://github.com/appium/appium-uiautomator2-driver) เฉพาะเมื่อ UI tree ให้ข้อมูลที่เชื่อถือได้ (หลายเครื่องต้องกำหนด `udid` และ `systemPort` แยก), ประเมิน [MobileRun](https://github.com/droidrun/mobilerun) และ [MobileAgent](https://github.com/X-PLUG/MobileAgent) ในงานทดลองแยก พร้อมตรวจ license ของโค้ด โมเดล และบริการที่เลือกจริงก่อนรวม, ผูกข้อเสนอ AI ผ่าน Coordinator โดยไม่ให้ AI แตะ ADB/token, เพิ่มหลักฐานภาพเฉพาะจุดแบบ opt-in ที่มีขนาด/จำนวน/อายุ/สิทธิ์จำกัด, อ่าน Insights แบบ read-only ตามสิทธิ์แยกจาก journal และวัด 10 เครื่อง/100 แหล่ง/soak โดยไม่ทำให้ UI หรือ event loop ค้าง งานบน Agent/STF/อุปกรณ์จริงยังไม่มีหลักฐานตรวจรับในรอบนี้

ตารางด้านล่างทบทวนกับซอร์ส BoxFleet 0.3.8; ผล Windows/simulator ที่บันทึกไว้ก่อนระบบ log วินิจฉัยล่าสุดเป็นหลักฐานย้อนหลัง หลักฐาน PhoneFarm รุ่น 0.3.5 ก็ยังคงเป็นบันทึกย้อนหลัง ไม่มีผลใดในตารางนี้เป็นการยืนยันกับฮาร์ดแวร์จริง ดู [เกณฑ์ตรวจรับ](acceptance.md) และ [ตารางเทียบ PhoneFarm](phonefarm-parity.md)

| งาน | สถานะปัจจุบัน | สิ่งที่ต้องตรวจ/ทำต่อ |
| --- | --- | --- |
| Android จริง | มี unit/integration tests และบันทึก UI simulator 14 สถานการณ์ของรอบก่อนเพิ่ม log | ทดสอบ app foreground, clear/uninstall/stop, ส่งไฟล์และ MediaStore บน Android หลายรุ่น โดยได้รับอนุญาตก่อนส่งคำสั่ง |
| อัปเกรดชื่อแอป | BoxFleet คัดลอกโปรไฟล์เดิมเฉพาะครั้งแรกและ Windows installer คง GUID; รอบนี้สร้าง NSIS และรัน executable ที่แตกแพ็กแล้วกับโปรไฟล์ทดสอบ simulator ผ่าน | ยังไม่ติดตั้ง NSIS ทับข้อมูลผู้ใช้จริงหรือทดสอบ signing; โปรไฟล์ Mac และ Linux ต้องตรวจแยก |
| Android helper | Desktop แสดงชื่อ BoxFleet Input แต่ APK ที่รวมยังใช้ชื่อและ package เดิม | ต้องมี signing key และเส้นทางอัปเดตที่ยืนยันได้ก่อนเปลี่ยน APK; ห้ามถือว่าป้ายชื่อ Android เปลี่ยนแล้ว |
| ไฟล์รายช่องหลายไฟล์ | เสร็จฝั่งซอฟต์แวร์: 1–10 ไฟล์ต่อช่อง, preview/hash และผลรายขั้น | ตรวจสายหลุด/โฟลเดอร์ใหญ่/MediaStore บนโทรศัพท์จริง; บาง Android อาจไม่อนุญาต `content query` จึงขึ้น unknown |
| Split APK/Agent/STF export | base/split ผ่าน Android local/Agent พร้อม hash/ขนาด, STF ปิด capability | ตรวจแอปที่มี split และสิทธิ์อ่าน APK จริงข้าม Agent; STF ไม่มีเส้นทางอ่านไฟล์ APK ที่เชื่อถือได้ จึงยังไม่รองรับ |
| ADB key บอร์ดไร้จอ | UI เลือก RSA key นอกรีโปและ restart server หลังตรวจคิวว่าง | ตรวจ ACL และ public key provisioning บนบอร์ดจริง; UI นี้ใช้กับโฮสต์ Desktop local ส่วน Agent ต้องตั้ง key ที่โฮสต์นั้น |
| จอสด 60 fps และหน้าต่างแยก | มี probe เฟรมต้นทาง 55 fps, received FPS, จอแยกผ่าน Coordinator และ resource budget; โหมดลอยทับผ่าน Electron simulator บน Windows และซอร์สเปิดใช้บน macOS | วัด 60 fps, เฟรมค้าง, CPU/RAM และ soak บน Android/Agent จริง; ยังไม่ตรวจหน้าต่างลอยบน macOS; Linux มีเฉพาะหน้าต่างแยกปกติและยังไม่มี dock; STF ไม่มี proof 60 fps |
| Clipboard และ notification | คัดลอก/วางผ่าน Android keyevent; ปุ่มส่งข้อความจาก clipboard คอมอ่านเมื่อกดและส่งผ่าน Coordinator; เปิด/ปิดแผงแจ้งเตือนผ่าน `cmd statusbar` | ต้องตรวจผลข้อความ/แผงในแอปบน Android จริง; ยังไม่มี API ที่ยืนยันการอ่าน/กำหนด clipboard Android หรืออ่านรายการ notification ได้ คีย์ลงนาม prebuilt helper ไม่อยู่ใน checkout จึงปิด capability เหล่านี้ |
| รายละเอียด UI เทียบ PhoneFarm | F2 จบ Macro, หน้าต่างแยกและลอยทับ Windows/macOS, ปุ่มส่งข้อความจาก clipboard คอมผ่าน UI simulator | ยังไม่มี dock; ตรวจ focus/dialog และหน้าต่างลอยทับบน Windows/macOS ที่จะใช้จริง; Linux window manager ไม่รับประกัน always-on-top |
| iOS live/ติดตั้ง/ไฟล์ | มีทะเบียน ภาพนิ่งและ adapter คำสั่งผ่าน Appium session ที่ตรวจ UDID ซ้ำก่อนภาพหรือคำสั่ง | ยังไม่มี iOS live media, บันทึกวิดีโอ, ติดตั้ง IPA หรือส่งไฟล์ iOS ผ่าน UI เพราะยังไม่มีเส้นทางตรวจ signing/UDID/ผลปลายทางที่ทดสอบได้; iPhone จริงต้องมี signed WDA |
| การอัดวิดีโอ | WebM ตรึง connection/session ขณะเขียนและล้าง partial เมื่อยกเลิก/ปิด; MP4 scrcpy ตรึง connection/actor และตรวจไฟล์ไม่ว่างพร้อม header | ยังไม่ตรวจไฟล์ MP4 ด้วย decoder หรือ scrcpy บน Android จริง, พื้นที่เต็มและการปิดแอปในสภาพแวดล้อมจริง; header ไม่รับรองว่าไฟล์เล่นได้ |
| USB throughput | หน้าโฮสต์แสดง **ไม่มีข้อมูลที่ยืนยันได้** พร้อมแหล่งที่มาเมื่อระบบไม่มี counter | `usbThroughput` ยังเป็น null; อย่าใช้จำนวนอุปกรณ์ USB ประมาณอัตรารับส่ง ต้องมีตัวนับระบบปฏิบัติการที่ตรวจสอบได้ก่อนแสดงตัวเลข |
| สคริปต์/คำสั่งขั้นสูง | DSL/API จำกัดที่ทดสอบ deadline ก่อนขั้นถัดไป, 20 ขั้น, 8 KiB, concurrency และสิทธิ์ | คำสั่งที่ส่งแล้วอาจจบหลัง deadline; ไม่มี arbitrary JavaScript/shell โดยตั้งใจ ถ้าต้องเพิ่มคำสั่ง ให้เพิ่ม schema/capability/ผลลัพธ์ใน Coordinator และ provider รายคำสั่ง |
| Log วินิจฉัย | JSON Lines แยก audit/journal, export ตามช่วง, event ฟีเจอร์/scheduler; UI Electron simulator ตรวจ 24 ชั่วโมง/7 วัน/14 วัน, Agent loopback ออฟไลน์, proxy รุ่นเก่าที่ไม่มี endpoint และสิทธิ์ viewer/admin ด้วย TLS fixture; จำกัด response 2 MiB และคง `truncated` จาก Agent | ยังต้องตรวจ Agent รุ่นเก่าที่ติดตั้งจริง, สิทธิ์/พื้นที่ log บน Windows/macOS/Linux, ดิสก์ช้า และระบบจริง; จำนวนเหตุการณ์ที่หมุนก่อนเปิดแอปรอบนี้นับย้อนหลังไม่ได้ |

[ตารางเทียบฟีเจอร์](phonefarm-parity.md) · [ผลตรวจรอบนี้](acceptance.md) · [รายการตรวจรับภาคสนาม](field-acceptance.md)

## บันทึกย้อนหลัง: ข้อจำกัดของรุ่น 0.3.1

| งานที่ยังเปิด | ผลที่มีแล้ว | สิ่งที่ต้องใช้เพื่อยืนยัน |
| --- | --- | --- |
| Android USB ข้าม Linux สองคอมและ Wireless Debugging ภาคสนาม | STF จริงกับ Android Emulator สองเครื่อง สอง provider บน Docker Desktop เครื่องเดียว การจับคู่ไร้สายมี contract test | โทรศัพท์ Android สองเครื่อง โฮสต์และ USB hub/ไฟเลี้ยงจริง อนุญาตการจับคู่บนจอ |
| SSO และ TLS ขององค์กร | ทดสอบ Box Agent/API ด้วย HTTPS และ STF loopback ด้วยบัญชี QA | STF ที่เปิด HTTPS/WSS พร้อมใบรับรอง IdP และบัญชีต่างสิทธิ์จริง |
| ภาพและ input บน iPhone จริง | iPhone SE รุ่น 3 แสดงร่วมในทะเบียน เปิดรายละเอียดและเห็นข้อจำกัดก่อนส่ง Macro | WebDriverAgent ที่ sign กับ UDID และพร้อมทำงานบน iOS ที่ใช้ |
| Soak และกำลังรองรับหน้างาน | วัดตามรายจอใน [แล็บ STF](evidence/0.3.1/stf-lab.json) และ [13 รอบจำลอง](evidence/0.3.1/load.json) | Android จริงหลายรุ่นบนอุปกรณ์เครือข่ายจริง ระยะเวลาหลายชั่วโมง พร้อมสเปกและไฟเลี้ยง |
| การแจกจ่ายนอกเครื่องทดสอบ | DMG arm64 ลงนาม ad hoc ตรวจลายเซ็นและเปิดจาก volume แบบอ่านอย่างเดียว | บัญชี Developer ID และ notarization ของผู้จัดจำหน่าย |

## บันทึกจากรุ่น 0.3.0

| งาน | สิ่งที่ตรวจแล้ว | สิ่งที่ต้องเตรียมเพื่อปิดงาน |
|---|---|---|
| Android จริงบนคนละคอม | STF จริงสอง Linux provider กับ Android Emulator สองเครื่องใน Mac เครื่องเดียว ผ่านการจอง ภาพ คำสั่งและคืนเครื่อง | โทรศัพท์ Android จริงอย่างน้อยสองเครื่อง คอม Linux สองเครื่อง และ USB hub/สายพร้อมข้อมูลกำลังไฟ |
| 200 เครื่องจริงและ soak ระยะยาว | วัดโหลดด้วย Box simulator แยกจากรอบรับ JPEG ของ Android Emulator | เพิ่มโทรศัพท์ตามกำลังไฟและเครือข่าย วัดจำนวนทะเบียน/พร้อมสั่ง/จอที่ได้เฟรมและเวลาที่รันแต่ละรอบ |
| ระบบองค์กร | รุ่นแล็บทดสอบ mock auth ของ STF ด้วยผู้ใช้ STF สองบัญชี กับบทบาทรายผู้สั่งใน Box | URL HTTPS/WSS, reverse proxy, certificates และ IdP ขององค์กร ทดสอบ account mapping และ logout ตามคู่มือ STF |
| สิทธิ์ขณะเปลี่ยนผู้จอง | ทดสอบถอนสิทธิ์จากหน้า API ของ STF ปฏิเสธ input และงานที่รอคิว ส่วนคำสั่งที่ส่งออกแล้วแต่ไม่มีผลอาจขึ้นไม่ทราบผล | STF แยกการตรวจ owner กับการส่ง socket input เป็นคนละขั้น ใช้บัญชีบริการเฉพาะในแต่ละ Coordinator |
| การควบคุม iPhone | เปิดข้อมูล iPhone SE รุ่น 3 ในจอรวมจาก DMG | WDA ที่ลงนามสำหรับ UDID นี้และ Appium session ที่จับคู่แล้ว ปัจจุบันมีหลักฐานเครื่องจริงเฉพาะรายละเอียด |
| แพ็กเกจองค์กร | macOS arm64 ลงนาม ad hoc เปิดตรงจาก DMG และตรวจ codesign | Developer ID และสิทธิ์ notarization สำหรับแจกจ่ายตามนโยบายองค์กร |

[รายการตรวจรับและหลักฐาน](acceptance.md) · [วิธีใช้และข้อจำกัดตาม protocol](stf.md)

## ประวัติงานตรวจรับที่ยังค้างในรุ่น 0.2.0

| สิ่งที่ต้องยืนยัน | สิ่งที่มีและข้อจำกัด | จุดเริ่มตรวจต่อ |
|---|---|---|
| Android USB และ Wireless debugging จริง | มี UI, ADB provider และการทดสอบ transport จำลอง ต้องมีโทรศัพท์ Android ที่ปลดล็อกได้ สายข้อมูล และ hub ที่ระบุกำลังจ่ายได้ | backend/providers.cjs, backend/wireless.cjs และแถวการเชื่อมต่อใน acceptance.md |
| ภาพและการควบคุม iPhone จริง | พบ iPhone SE รุ่น 3 ผ่าน USB มีเพียง capability detail ในอุปกรณ์จริงครั้งนี้ ต้องมี WDA ที่ลงนามและ Appium session ที่ทำงานกับ iOS 27.2.1 ของเครื่อง ตรวจเวอร์ชัน Xcode/driver ก่อนสร้าง session | backend/apple.cjs และขั้นตอน iPhone ใน operations.md |
| iOS live video และการติดตั้ง IPA | รุ่นนี้มีทะเบียนและ adapter ของภาพนิ่ง/คำสั่ง XCUITest ส่วน live และ install ใน UI รองรับ Android | ตารางความสามารถใน operations.md |
| MP4 ผ่าน scrcpy | ไม่พบ scrcpy ใน PATH ของเครื่องทดสอบ เส้นทาง WebM ภายในแอปตรวจด้วย ffprobe | backend/providers.cjs และ scripts/device-check.cjs |
| หลายโฮสต์จริงและ 200 เครื่อง | Mac ทดสอบ M4 10 คอร์ RAM 16 GB ทดสอบ discovery, UI และคิว 2 โฮสต์ผ่าน loopback สำเร็จ จำนวนทะเบียน/พร้อมสั่ง/จอสดวัดใน load-results.json แยกจากการทดสอบสตรีม | scripts/acceptance.cjs และ device-results.json |
| Soak หลายชั่วโมง | เวลาสะสมใน device-results.json เป็นเวลาสตรีมจาก Emulator หลักฐานจอสดบนโทรศัพท์จริงเท่ากับ 0 ชั่วโมง | เริ่มจาก 10 เครื่องและบันทึก trace การหลุดราย host/serial/USB path |
| การแจกจ่าย | DMG arm64 เปิดบน Mac ทดสอบได้ ไม่มี Developer ID/notarization เวอร์ชัน Windows ยังไม่ได้สร้างบน Windows | package.json, npm run package:mac หรือ package:win บน OS เป้าหมาย |

## ใบบันทึกสำหรับทดสอบบนสถานที่จริง

ในแต่ละรอบบันทึกชนิดและจำนวนโฮสต์ CPU/RAM/OS, รุ่น hub และจำนวนวัตต์, controller และจำนวนพอร์ต, รุ่นโทรศัพท์/ระบบ, อัตราเครือข่าย, ความละเอียด FPS และ Mbps แล้วจดทะเบียน N / รับคำสั่ง R / จอสด L แยกกัน เริ่มรอบที่ 10, 40, 100, 200 ทะเบียนตามฮาร์ดแวร์ที่มีจริง ทดสอบ L เป็น 0 แล้วค่อยเพิ่ม วัดเวลาตอบสนอง UI, เวลาเข้าคิว, p50/p95, ผลสำเร็จ/ผิดพลาด/ไม่ทราบผลและผลรวม, CPU/RSS, USB/network และเวลาที่รันจริง

ถอด A ขณะมีคำสั่งรอ เสียบ B ที่ช่องเดิม ตัด Agent หรือสาย LAN ระหว่างรอผล ตรวจว่าไม่มี input ถึงเครื่องทดแทนและเครื่องอื่นทำงานต่อ หลัง reconnect เทียบ UUID, channel, connection generation และ audit ต่อด้วยการเปิดปิดแอปกลางงานและตรวจข้อมูลที่กู้คืนได้ บันทึกเวลาและสาเหตุที่สังเกตได้สำหรับทุกครั้งที่จอหรืออุปกรณ์หลุด
