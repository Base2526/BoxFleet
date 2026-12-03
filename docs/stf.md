# DeviceFarmer STF กับ BoxFleet

เส้นทางนี้เริ่มตรวจในรุ่น 0.3.1 หลักฐานแล็บเดิมยังคงชื่อแอปในเวลาที่สร้างไว้ ส่วน UI และ Agent ปัจจุบันใช้ชื่อ BoxFleet โดยไม่เปลี่ยนโปรโตคอล STF

STF 3.10.0 ใช้ reservation ID และ device channel เพื่อคืนเฉพาะการจองเดิม รุ่น 0.3.1 ยุติ input ที่ยังไม่ส่งทันที และตรวจจากทะเบียน STF ว่าการจองเดิมสิ้นสุดก่อนรายงานผลสำเร็จ เฟรมสดใช้ WebSocket ของ STF ความกว้างส่งเป็น `size` ส่วน FPS ที่ตั้งในแอปกำหนดรอบอ่าน บิตเรต JPEG กำหนดโดย STF

หน้ารายละเอียดและหน้าผลลัพธ์ใช้เจ้าของทั้งใน Box และใน STF คำสั่งกลุ่มใช้เวลาเริ่มส่งและเวลาตอบกลับแยกรายเครื่อง ดูผลบน Android Emulator สอง provider และการคืน ownership ใน [ผลจากแพ็กเกจ](evidence/0.3.1/stf-ui.json)

## เตรียมระบบ

Electron ทำงานบน Mac เครื่องของผู้ดูแล ส่วน STF API, ฐาน RethinkDB และ Android provider ทำงานบน Linux ผู้ให้บริการแต่ละตัวต้องมีชื่อเฉพาะภายในระบบ STF และมีเพียงผู้ให้บริการที่ได้รับมอบหมายเข้าถึง ADB ของโฮสต์นั้น ตั้ง reverse proxy ให้ HTTPS และเส้นทาง Socket.IO ที่ /socket.io/ ไปถึง websocket unit กำหนด screen-ws-url-pattern ให้หน้าจอทุกตัวมี WSS ผ่านชื่อ DNS เดียวกับ URL หลักของระบบ ตัวอย่างรูปแบบคือ `wss://farm.example.org/screen/<%= serial %>/` โดยต้องตั้ง reverse proxy ให้เลือก provider และพอร์ตของ serial ตาม deployment จริง ลิงก์ภาพที่ STF ส่งกลับใน device.display.url ต้องใช้ได้จากคอมผู้ดูแล

ใช้บัญชี STF ระดับ user แยกสำหรับ BoxFleet แต่ละ Coordinator ให้บัญชีเห็นเฉพาะกลุ่มที่ต้องดูแล สร้าง access token จาก Settings → Keys ของ STF ใช้ระบบยืนยันตัวตนขององค์กรและใบรับรองที่ Mac เชื่อถือ โหมด auth-mock และ HTTP บน 127.0.0.1 ใช้กับแล็บแยกในชุดทดสอบนี้ [การติดตั้ง STF](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/doc/DEPLOYMENT.md) · [STF API](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/doc/API.md)

## ใช้งานจาก Mac

1. เปิด **โฮสต์ → เพิ่มโฮสต์** เลือก **DeviceFarmer STF** ใส่ชื่อ URL หลัก และ access token กด **ทดสอบการเชื่อมต่อ STF** เพื่อเห็นจำนวน Android ที่บัญชีมองเห็น แล้วกด **เชื่อมต่อโฮสต์**
2. กด **เข้าสู่ระบบควบคุม STF** และลงชื่อเข้าใช้งาน STF ด้วยบัญชีเดียวกับ token หน้าต่างนี้ใช้เฉพาะยืนยันตัวตน หลังยืนยันแล้วกลับมาทำงานจากจอ React ของ BoxFleet บัญชี STF ระดับ admin มีสิทธิ์ควบคุมเครื่องของคนอื่นใน STF จึงใช้บัญชีระดับ user สำหรับช่องทาง input
3. เปิด **จอรวม** ค้นด้วยชื่อ provider หรือ serial เปิดการ์ด ดูแหล่งอุปกรณ์ สถานะ เจ้าของ ตำแหน่งกล่องและช่อง จากนั้นกด **จอง 15 นาที** และ **จอสดในแอป** ถ้าผู้อื่นจองอยู่ ให้เจ้าของเดิมคืนเครื่องใน STF เมื่อเปิดหลายเครื่องให้ดูชื่อ provider ก่อนยืนยันเป้าหมาย
4. กด Home หรือเลือกท่าทางแล้วแตะภาพ ดูผลจากการ์ด **งานและผลลัพธ์** และ **เหตุการณ์** หากขาดการตอบรับหลังส่ง ให้ตรวจบนโทรศัพท์ก่อนยืนยันส่งซ้ำ กด **คืนเครื่อง** เมื่อเสร็จ
5. สำหรับข้อความไทยและ emoji ให้ผู้ดูแลกด **ติดตั้งส่วนเสริม** ก่อน แล้วเลือกช่องกรอกที่แก้ไขได้ BoxFleet ตรวจค่าและตำแหน่งเลือกก่อนวาง และอ่านค่าหลังวางผ่าน FocusProbe ช่องรหัสผ่านจะถูกปฏิเสธ เครื่องที่รับไฟล์ต้องใช้ Android 10 ขึ้นไป เข้าถึง URL ของ STF Storage และเชื่อถือ TLS ของระบบได้ ส่วนเสริมตรวจความยาวและ SHA-256 ก่อนเผยแพร่ไฟล์ใน Downloads ระบบอาจเติมเลขท้ายชื่อหากมีไฟล์ชื่อนั้นอยู่แล้ว
6. สำหรับ APK แอปตรวจ package name ก่อนใช้ STF ติดตั้ง และตรวจ SHA-256 ของ base APK บน Android รองรับไฟล์เดี่ยวขนาดสูงสุด 32 MiB การติดตั้งทับ APK ต่างรุ่นที่มีอยู่ต้องจัดการแยกบนโฮสต์เพื่อรักษาข้อมูลเดิม การเก็บและล้าง blob ที่อัปโหลดเป็นไปตามนโยบายของ STF Storage การคืนเครื่องอาจล้างแอปที่ติดตั้งระหว่างจองตามค่า cleanup ของ provider
7. ใช้หน้า **อุปกรณ์** ตั้งกลุ่มรวม Android และ iPhone ได้ หาก serial เดียวกันมีหลายเส้นทาง ให้ตรวจตำแหน่งจริงแล้วเลือก **ใช้เส้นทางนี้เป็นหลัก** หรือยืนยันว่าเป็นคนละเครื่อง หากโทรศัพท์เดียวกันมี serial ต่างกันระหว่าง ADB และ STF ให้เลือกสองการ์ด เปิด **เครื่องที่เลือกและทะเบียน** แล้วระบุเส้นทางหลัก
8. บัญชี STF เป็นบัญชีบริการร่วมของ Coordinator แต่ละคนใน BoxFleet ยังต้องเข้าสู่ระบบตามการตั้งค่า operator ขององค์กร การจองของ BoxFleet ผูกกับผู้สั่ง และการจองของ STF ผูกกับบัญชีบริการ หมายเลขการจองและ runtime channel บุคคลภายนอกที่เปิดหน้า STF จะเห็นชื่อบัญชีบริการ ส่วนประวัติ BoxFleet ระบุผู้สั่งรายคน หลีกเลี่ยงการแจก token หรือใช้บัญชีบริการเดียวกันจากหลาย Coordinator
9. หลังเปิดแอปใหม่ ให้กรอก token ที่หน้าโฮสต์เดิมและกด **ใส่ token ใหม่** แล้วเข้าสู่ระบบควบคุมอีกครั้ง แอปเก็บรายการการจองค้างในข้อมูลภายในเพื่อขอคืนเฉพาะการจองเดิมเมื่อเห็นสถานะตรงกัน การหมดอายุบน STF เป็นทางกู้คืนเมื่อ Mac กลับมาเชื่อมไม่ได้
10. การสำรองและย้อนรุ่นใช้ **ตั้งค่า → ส่งออกข้อมูล** ก่อนอัปเกรด เก็บแพ็กเกจและข้อมูลสำรองจากรุ่นที่จะย้อนกลับ คืนเครื่องและรอคิวว่างก่อนย้อนรุ่น นำเข้าข้อมูลที่ตรงกับรุ่นนั้น ข้อมูลรับรองและสถานะการจองชั่วคราวอยู่คนละส่วนกับไฟล์ส่งออก [คู่มือผู้ดูแล](operations.md)

เมื่อ STF login, การจอง หรือจอสดติดขัด ให้ตรวจผลในหน้า **เหตุการณ์** และ **งานและผลลัพธ์** ก่อน ผู้ดูแลส่งออก log วินิจฉัยตามช่วงจาก **ตั้งค่า → ข้อมูลและการสำรอง** แล้วใช้ `correlationId` เชื่อมคำสั่งกับ audit/journal; `FEATURE_RESULT` บอกชื่อฟีเจอร์และขั้นล่าสุดที่ตรวจได้ Log นี้ไม่เก็บ token หรือ cookie และไม่ใช้ตัดสินส่งคำสั่งที่เป็น **ไม่ทราบผล** ซ้ำเอง [วิธีไล่ปัญหาและขอบเขตหลักฐาน](operations.md#log-วินิจฉัยและการไล่ปัญหา)

## Interface ที่ตรวจจากซอร์สและระบบที่รัน

ใช้ STF 3.10.0 จาก commit `dcd2890d9ad46480083c3bc06e536df71d661ac0` และ Docker Linux arm64 image `devicefarmer/stf@sha256:2f8583210934ffb628ceb75597b57fd594a0679c45ac7938bb02c0eee0c7a46f` ทั้งสอง provider ใช้ binary ชุดเดียวกัน ใน image มี adbkit 4.2.1, minicap-prebuilt 2.7.4, minitouch-prebuilt 1.3.3, stfservice-prebuilt 2.6.0 และ Socket.IO 4.8.4 Electron ใช้ socket.io-client 4.8.4 และ ws 8.23.1

| ความสามารถ | Interface | เงื่อนไขและหลักฐานสำเร็จ |
|---|---|---|
| ตรวจบัญชีและทะเบียน | Bearer GET /api/v1/user และ /api/v1/devices | รับบัญชีและ Android จริงจาก API รวม provider.name, channel, present, ready, status และ owner |
| เชื่อมช่องทางควบคุม | ลงชื่อเข้า STF ผ่าน browser session แล้วเปิด Socket.IO | backend ตรวจ email ของ session จาก REST ให้ตรงกับ token ก่อนเปิด socket |
| ขอจอง | POST /api/v1/user/devices พร้อม serial, timeout และ usage=manual | ได้ owner.reservationId และ deviceChannel แล้วอ่าน owned device ยืนยันซ้ำ |
| พร้อมรับคำสั่ง | GET /api/v1/user/devices/{serial} | ตรวจ actor, อายุการจอง, provider, owner, reservationId และ channel ก่อนส่งหลังออกจากคิว |
| คืนเครื่อง | DELETE /api/v1/user/devices/{serial} พร้อม reservationId และ deviceChannel | ปิดสตรีมในเครื่องทันทีและตรวจว่า STF คืน owner เป็น null |
| จอสดและภาพนิ่ง | WebSocket ที่ display.url ส่ง size และ on แล้วรับ binary JPEG | อ่านได้หลังจอง ภาพนิ่งรอ JPEG หนึ่งเฟรม จอสดส่งเฟรมล่าสุดเข้าหน้า React โดยมีเวลาและ sequence จำกัด 4 ต่อ provider และ 8 ต่อระบบ STF |
| แตะ ปัด กดค้าง เปิดแอปและปุ่มระบบ | Socket.IO shell.command เฉพาะคำสั่งที่ adapter สร้าง | ตรวจ channel และ serial จัด tx.progress และ tx.done ตาม seq และตรวจผลสำเร็จของคำสั่งบน Android |
| ข้อความ | Socket.IO clipboard.paste ร่วมกับ instrumentation | ตรวจค่าในช่องปลายทาง ปฏิเสธช่องที่อ่านไม่ได้ และแสดงไม่ทราบผลเมื่อส่งแล้วแต่ยืนยันค่าไม่ได้ |
| ติดตั้ง APK | POST /s/upload/apk, GET manifest, Socket.IO device.install | ผู้ดูแลเลือกไฟล์บน Mac และตรวจ SHA-256 จาก package ที่ติดตั้งบน Android |
| ส่งไฟล์ | POST /s/upload/blob และ instrumentation ReceiveFile | Android อ่าน blob ชั่วคราวผ่านเครือข่ายแล้วตรวจ SHA-256 ก่อนเผยแพร่ใน Downloads |
| iPhone | Apple provider บน Mac | Xcode ตรวจทะเบียน ส่วนภาพและ input ของ iPhone ต้องมี WDA session ตรง UDID |

Socket.IO และช่องภาพใช้โปรโตคอลที่ตรวจจาก commit นี้ การอัปเกรด STF ควรตรวจตารางนี้ซ้ำ โดยเฉพาะ conditional release, manual reservation และการส่ง tx.done สลับกับ tx.progress ฟังก์ชัน REST remoteConnect มีใน STF แต่ BoxFleet รุ่นนี้ส่ง input ผ่าน Socket.IO ของ STF จึงไม่เปิด ADB transport ใหม่บน Mac สำหรับเครื่องของ STF [Swagger ที่ใช้รัน](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/lib/units/api/swagger/api_v1.yaml) · [การควบคุมของ STF](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/res/app/src/core/control.ts) · [ช่องส่งภาพ Android](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/lib/units/device/plugins/screen/stream.ts)

## ขอบเขตที่ต้องทดสอบก่อนใช้งานองค์กร

แล็บใช้ provider สองตัวใน Linux containers คนละ network namespace และ Android Emulator สองตัวบน Mac M4 เครื่องเดียว ช่วงทดสอบใช้ HTTP/WS บน loopback ในระบบองค์กรต้องตรวจ HTTPS/WSS, SSO และ reverse proxy กับ DNS จริง ค่าความละเอียดและจังหวะการอ่านภาพใน BoxFleet ใช้กับภาพ STF ได้ตามขนาดที่ provider ยอมรับ ส่วนอัตราบิตต้นทางอยู่ที่ provider ของ STF

STF เก็บทะเบียนโดยมี serial เป็นตัวระบุภายในหนึ่ง instance หากฮาร์ดแวร์หลายตัวส่ง serial ซ้ำจน STF เองแยกไม่ได้ ให้แยก instance ของ STF และเพิ่มเป็นคนละโฮสต์ BoxFleet แยก UUID ตาม instance, provider name และ serial เมื่อ provider หรือ runtime เปลี่ยน คำสั่งที่เข้าคิวไว้จะหยุด ชื่อ provider ต้องมีความหมายคงที่ตามสถานที่ติดตั้ง

การส่ง input มีการตรวจสิทธิ์สองฝั่ง แต่ REST read และ Socket.IO emit เป็นคนละ operation โปรโตคอลคำสั่งทั่วไปของ STF ไม่รับ expected reservation ID จาก client ในธุรกรรมเดียวกัน จึงต้องใช้บัญชี STF เฉพาะ Coordinator และทดสอบการสลับ owner เมื่อเปลี่ยนรุ่น upstream

iOS provider ของ STF commit นี้ใช้ Linux ที่มี USB pairing และ tunnel สำหรับ runtime และใช้ Mac/Xcode เพื่อ build/sign WebDriverAgent การใช้งาน iPhone ใน BoxFleet รอบนี้คง Apple provider บน Mac ไม่มีการย้าย USB หรือเปลี่ยน signing ของโทรศัพท์ที่ต่ออยู่ [STF iOS provider](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/doc/ios-provider.md)
