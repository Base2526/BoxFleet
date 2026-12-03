# รายการตรวจรับภาคสนาม BoxFleet 0.3.6

เอกสารนี้เป็น **รายการที่ยังต้องตรวจ** ไม่ใช่หลักฐานว่าผ่าน ต้องได้รับอนุญาตสำหรับอุปกรณ์ บัญชี และเครือข่ายเป้าหมายก่อนเริ่ม ตรวจในโปรไฟล์แยกพร้อมสำรองข้อมูล แล้วบันทึกผลรอบใหม่ในไฟล์ชื่อใหม่ ระบุรุ่น BoxFleet/Agent, OS, รุ่นอุปกรณ์, เวลา, จำนวนเครื่อง และผลรายเป้าหมาย ห้ามคัด token, private key, pairing code, ข้อความผู้ใช้ หรือข้อมูลอุปกรณ์จริงลงหลักฐานที่ commit

| รายการภาคสนาม | เกณฑ์ที่ต้องยืนยัน | สถานะใน checkout นี้ |
| --- | --- | --- |
| Android หลายรุ่น | ADB authorization, app foreground, Home/Back/text, จอสด, clear/uninstall/stop และผลในแอปปลายทางตาม capability | ยังไม่ตรวจรอบนี้ |
| USB, hub และไฟเลี้ยง | ถอดเสียบสาย, เครื่องใหม่เข้าช่องเดิม, identity/transport เปลี่ยน, กำลังไฟและเสถียรภาพ; คำสั่งเก่าต้องไม่ถึงเครื่องแทน | ยังไม่ตรวจรอบนี้ |
| Agent คนละคอม | TLS/token, discovery, จอง/คืน, งานชุด/Macro/scheduler, ภาพ, reconnect, ผล `unknown` และ correlationId ข้ามโปรเซส | ยังไม่ตรวจรอบนี้; loopback ไม่ใช่คนละคอม |
| STF HTTPS/WSS/SSO | ใบรับรอง, reverse proxy, บัญชี viewer/operator/admin, login, session หมดอายุ, จอง/คืน และสิทธิ์เมื่อเปลี่ยนเจ้าของ | ยังไม่ตรวจรอบนี้ |
| Wireless Debugging | พอร์ตจับคู่กับพอร์ตเชื่อมต่อต้องต่างกัน, ยืนยันบนโทรศัพท์, reconnect และไม่เก็บ pairing code | ยังไม่ตรวจรอบนี้ |
| ADB key บอร์ดไร้จอ | ACL ของ key, public key provisioning, คิวว่างก่อนรีสตาร์ต ADB และสถานะ authorization หลังเปลี่ยน | ยังไม่ตรวจรอบนี้ |
| iPhone พร้อม signed WDA | session ตรง UDID, สิทธิ์/เวลา session, ภาพนิ่งและ input บนเครื่องจริง; จอสด/IPA/ไฟล์ยังปิดอยู่ | ยังไม่ตรวจรอบนี้ |
| ภาพ 60 fps | เฟรมต้นทาง, เฟรมที่ renderer รับ, เฟรมค้าง, CPU/RAM และการหมดอายุ proof เมื่อ connection เปลี่ยน | ยังไม่ตรวจรอบนี้ |
| Gallery/MediaStore | ส่งรูป/วิดีโอรายช่องบน Android หลายรุ่น, แถว MediaStore path/size, การปรากฏใน Gallery และ `unknown` ที่ไม่ replay | ยังไม่ตรวจรอบนี้ |
| APK base/split | สิทธิ์อ่านทุกส่วน, ขนาดและ SHA-256 บน Android local/Agent จริง; STF/iOS ต้องยังปิด capability | ยังไม่ตรวจรอบนี้ |
| MP4/WebM และพื้นที่เต็ม | เครื่องมือ scrcpy/FFmpeg, เริ่ม/หยุด/เปิดไฟล์ด้วย decoder, ตัด connection, พื้นที่เต็มและปิดแอประหว่างอัด | ยังไม่ตรวจรอบนี้ |
| 200 เครื่องและ soak | รายงานจำนวนในทะเบียน/พร้อมรับคำสั่ง/จอที่ได้เฟรมแยกกัน พร้อม p50/p95, CPU/RAM, USB/network และไฟเลี้ยงเป็นเวลาหลายชั่วโมง | ยังไม่ตรวจรอบนี้; 200 เครื่องใน simulator ไม่ใช่ฮาร์ดแวร์ 200 เครื่อง |
| อัปเกรดและแจกจ่าย | สำรองก่อนติดตั้งทับ Box Phone Desktop, เปรียบเทียบข้อมูลก่อน/หลัง, Agent protocol เดิม, Windows signing และ macOS Developer ID/notarization | ยังไม่ตรวจติดตั้งทับข้อมูลผู้ใช้จริง; ตัวติดตั้งยังไม่ลงนาม |
| Log บนระบบใช้งาน | ส่งออกจากบัญชี admin, ปฏิเสธ viewer, Agent รุ่นเก่า/ออฟไลน์, สิทธิ์ไฟล์บนแต่ละ OS และประสิทธิภาพดิสก์ช้า | ยังไม่ตรวจภาคสนาม; UI simulator ผ่าน viewer/admin ด้วย TLS fixture, Agent loopback ออฟไลน์และ proxy จำลอง Agent รุ่นเก่า |

หากคำสั่งไม่มี acknowledgement หลังเริ่มส่ง ให้บันทึกเป็น **ไม่ทราบผล** และตรวจปลายทางก่อนส่งซ้ำ [ผล simulator/fixture](acceptance.md) · [งานที่ยังเปิด](remaining-work.md) · [ขั้นผู้ดูแล](operations.md)
