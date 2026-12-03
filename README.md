# Box Phone Desktop 0.3.0

แอป React, TypeScript และ Electron ภาษาไทยสำหรับจัดทะเบียนและควบคุมโทรศัพท์ที่ต่อกับคอมหลายโฮสต์ จอรวมแสดงสามตัวเลขแยกกัน ได้แก่ เครื่องในทะเบียน เครื่องที่มีคำสั่งอย่างน้อยหนึ่งชนิดพร้อมใช้ และจอสดที่เริ่มรับเฟรมแล้ว การอนุญาตแต่ละคำสั่งขึ้นกับเครื่องปลายทาง

รุ่นนี้เชื่อม **DeviceFarmer STF 3.10.0** จากหน้าโฮสต์ จอ React เดียวกันแสดงเครื่อง STF พร้อมชื่อ provider และเจ้าของ เครื่อง ADB โดยตรง เครื่องผ่าน Box Phone Agent และ iPhone บน Mac เปิดภาพ จอง ส่งคำสั่ง และดูผลรายเครื่องได้ตามสิทธิ์ [คู่มือเชื่อม STF](docs/stf.md) · [วิธีตั้งแล็บสอง provider](docs/stf-lab.md)

## เปิดแอป

บน Mac Apple Silicon เปิด `release/0.3.0/Box Phone Desktop-0.3.0-arm64.dmg` ลากแอปไป Applications แล้วเปิด แพ็กเกจลงนามแบบ ad hoc ไม่มี Developer ID และการ notarize หากนโยบายขององค์กรจำกัดแอปที่เปิดได้ ให้ผู้ดูแลลงนามรุ่นสำหรับแจกจ่าย หรือเปิดจากซอร์สด้านล่าง

ใช้ Node.js 22.18 ขึ้นไปและ npm สำหรับพัฒนา บนโฮสต์ Android ต้องมี Android SDK Platform Tools สำหรับจอสดเส้นทาง ADB ต้องมี FFmpeg บนโฮสต์ที่เสียบโทรศัพท์ ส่วนภาพ Android ผ่าน STF ใช้ WebSocket ของ STF รองรับตัวแปร `ADB_PATH`, `FFMPEG_PATH` และ `SCRCPY_PATH` สำหรับเครื่องมือที่ติดตั้งเอง scrcpy เป็นตัวเลือกสำหรับหน้าต่างแยกและการอัด MP4 บนโฮสต์เครื่องนี้

```sh
npm ci
npm run dev
```

ทดสอบ UI โดยไม่สั่งโทรศัพท์ด้วย `BOX_PHONE_SIMULATOR=12 npm run dev` หากต้องการรักษาทะเบียนการใช้งานจริง ใช้สคริปต์ตรวจรับด้านล่างซึ่งสร้าง userData ชั่วคราวอัตโนมัติ

## ใช้งานตามหน้าจอ

| หน้า | สิ่งที่ทำได้ |
|---|---|
| จอรวม | ดูสถานะ ภาพย่อ หรือจอสด เลือกกลุ่มหรือผลค้นหา ลากหัวการ์ดเพื่อบันทึกลำดับ เปิดรายละเอียด ตรวจรายชื่อก่อนส่งงานเป็นชุด |
| อุปกรณ์ | ค้นชื่อ รุ่น serial ระบบปฏิบัติการ โฮสต์ แท็ก กลุ่ม และตำแหน่ง สร้างกลุ่มและแก้ชื่อ/ช่องจริงที่รายละเอียด |
| รายละเอียดเครื่อง | แตะ กดค้าง ปัด เลื่อน ปุ่มระบบ ส่งข้อความ ติดตั้งส่วนเสริม เปิดแอป ส่งไฟล์ เลือกตำแหน่งบันทึกภาพและวิดีโอ จองเครื่องหรือคืนเครื่อง |
| งานและผลลัพธ์ | ตรวจผลรายเป้าหมาย ดูขั้นที่พลาด ยกเลิกรายการที่ยังไม่ส่ง และเลือกเครื่องเพื่อส่งซ้ำ |
| อัตโนมัติ | บันทึกคำสั่งจากรายละเอียด แก้หรือคัดลอก Macro เรียงขั้นตอน ดู dry run และตั้งรอบเวลา |
| เหตุการณ์ | ดูการเชื่อมต่อและ audit ตามผู้สั่ง รหัสคำสั่ง เครื่อง และเวลา |
| โฮสต์ | เพิ่ม DeviceFarmer STF ทดสอบ token เข้าสู่ระบบควบคุม เพิ่ม Agent ยืนยัน token ใหม่ จับคู่ Android ไร้สาย ดูเวลาที่ตรวจและทรัพยากร |
| ตั้งค่า | ธีม คีย์ลัด ข้อความสำเร็จรูป จังหวะภาพย่อ จำนวนคำสั่งพร้อมกัน โปรไฟล์ภาพ โฟลเดอร์หลัก สำรอง กู้คืน และส่งออก diagnostics |

การทดสอบจริงของรุ่นนี้แยก Android Emulator, iOS Simulator, iPhone จริง และโหลดจำลองไว้ใน [รายการตรวจรับ](docs/acceptance.md) ดู [ภาพจอรวมจากแพ็กเกจ](docs/evidence/dashboard-simulator.png) และ [บันทึกรุ่นและ SHA-256](docs/evidence/release-0.3.json) สำหรับขั้นตอนเตรียมอุปกรณ์ สิทธิ์ และการอัปเดต โปรดดู [คู่มือผู้ดูแล](docs/operations.md)

## ตรวจซ้ำและสร้างแพ็กเกจ

```sh
npm run typecheck
npm run lint
npm test
npm run build
CSC_IDENTITY_AUTO_DISCOVERY=false npm run package:mac -- --config.mac.identity=- --config.mac.hardenedRuntime=false --config.directories.output=release/0.3.0
npm run acceptance -- "release/0.3.0/mac-arm64/Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop"
node scripts/roles-check.cjs "release/0.3.0/mac-arm64/Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop"
```

ชุดตรวจรับเปิด Electron จริง สร้างและล้างไดเรกทอรีชั่วคราว รัน Agent เป็นอีกโปรเซส และเขียนผลไปที่ [ผลโหลดและการเปิดแพ็กเกจ](docs/evidence/load-0.3.json) ตัวอย่างงานสองโฮสต์นี้ใช้ loopback บนคอมเครื่องเดียว ผลจาก [Android Emulator, iOS Simulator และ iPhone](docs/device-results.json) มาจากการทดสอบอุปกรณ์คนละชุด ดู [สถาปัตยกรรม](docs/architecture.md) และ [จุดรับช่วงงาน](docs/checkpoint.md) สำหรับการพัฒนาต่อ
# box-phone
