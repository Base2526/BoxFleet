# คู่มือผู้ดูแล Box Phone Desktop

## เมื่อ Macro หยุดกลางงานใน 0.3.1

1. เปิด **งานและผลลัพธ์** หาเครื่องจากชื่อและผลของงาน เปิดจำนวนครั้งที่พยายามใต้แต่ละขั้นเพื่อตรวจผู้สั่ง เวลา และ correlation ID
2. ถ้า `text` สำเร็จแต่ `home` พลาด ให้ตรวจหน้าจอเครื่องนั้นแล้วกด **ทำต่อจากขั้นที่พลาด** แอปใช้ขั้นตอนและค่าที่ขยายจาก Macro รุ่นเดิม เครื่องที่ทำสำเร็จไปแล้วคงผลเดิม
3. เมื่อเห็น **ไม่ทราบผล** ให้ตรวจผลบนโทรศัพท์ก่อน หากยังต้องส่งให้ยืนยันเครื่องและขั้นที่แสดง การเริ่ม Macro ใหม่ทั้งชุดจะทำขั้นที่สำเร็จแล้วซ้ำ ตรวจรายการในกล่องยืนยันทุกครั้ง สำหรับงานเก่าที่ไม่มีประวัติรายขั้น ให้เลือกเครื่องและตัดสินใจเริ่มใหม่หลังตรวจผลปลายทาง
4. หากขั้นที่เหลือต้องใช้ไฟล์ ให้เก็บไฟล์ต้นทางชื่อเดิมและเนื้อหาเดิม หรือเลือกไฟล์ใหม่และเริ่มงานใหม่ ตรวจ SHA-256 และขนาดในรายละเอียด ไม่สามารถกู้เนื้อหาไฟล์จากค่า hash ได้
5. หลังปิดแอปกลางงาน ให้เปิดหน้าเดิม เครื่องที่ยังรอส่งขึ้นยกเลิก เครื่องที่กำลังรอผลขึ้นไม่ทราบผล การ logout และคืนเครื่องหยุดคำสั่งค้างของ session เดิม งานตามกำหนดเวลามีผู้สั่งตามรายการ Scheduler ของตัวเอง

**จอสดและ Agent** อัปเดต Coordinator และซอร์ส Agent เป็น 0.3.1 สำหรับภาพสดข้ามโฮสต์ Agent ยืนยัน serial, transport และ connection ทุกครั้งที่เปิดสตรีม ข้อมูลบนจอเป็นเฟรมล่าสุด เมื่อไม่มีเฟรมใหม่เกิน 4 วินาที ตัวนับจะลดลง เวลาของเฟรมยังแสดงอยู่ ภาพ Android ที่ไม่มีการเปลี่ยนแปลงอาจมีอาการเดียวกัน การเช็กสิทธิ์และสถานะอุปกรณ์อยู่ที่การ์ดแยกต่างหาก

**บันทึกหลักฐาน** เปิดการเก็บภาพเมื่อเกิดข้อผิดพลาดและเลือกโฟลเดอร์ที่เขียนได้ ภาพ STF เป็น JPEG ส่วนภาพ ADB และภาพจำลองใช้ชนิดตามข้อมูลที่ได้รับ หน้าแสดงผลแจ้งสาเหตุหากพื้นที่เต็ม รูปเสีย หรือสิทธิ์เดิมสิ้นสุด

**การย้อนรุ่น** ส่งออกข้อมูลเวอร์ชันเดิมและเก็บสำเนาโปรไฟล์ขณะปิดแอปก่อนอัปเกรด เมื่อต้องย้อนรุ่น ให้ปิดแอป เก็บสำเนาข้อมูลล่าสุด แล้วเปิดตัวติดตั้งรุ่นเดิมพร้อมโปรไฟล์ที่สำรองจากรุ่นนั้น การนำเข้าที่ผ่านการตรวจจะสร้างไฟล์สำเนา `.previous` ในโฟลเดอร์ข้อมูล ผู้ดูแลต้องใส่ข้อมูลยืนยันตัวตนของโฮสต์อีกครั้งหลังนำเข้า

ผู้ดูแลที่ใช้ DeviceFarmer STF เลือก **โฮสต์ → เพิ่มโฮสต์ → DeviceFarmer STF** แล้วทำตามขั้นตอนลงชื่อเข้าใช้ จอง และคืนเครื่องในคู่มือรุ่น 0.3.0 [การเตรียมและใช้งาน STF](stf.md)

## ต่อ Android

1. ต่อสายที่รับส่งข้อมูล เปิด Developer options และ USB debugging บนโทรศัพท์ ปลดล็อกแล้วอนุญาตคอมที่ต้องการใช้ เปิดจอรวมและกดรีเฟรช หากขึ้นรออนุญาต ตรวจหน้าจอโทรศัพท์ หากออฟไลน์ ตรวจสาย ขั้วต่อ กำลังจ่ายของ hub และรายการ `adb devices -l` บนคอมที่เสียบเครื่อง
2. สำหรับ Wireless debugging เปิดหน้า **โฮสต์** เลือกคอมที่อยู่เครือข่ายเดียวกับโทรศัพท์ กดจับคู่ด้วยรหัสบน Android ใส่ IP พอร์ตจับคู่ และรหัสหกหลัก เมื่อจับคู่แล้วใช้พอร์ตเชื่อมต่อจากหน้าหลัก Wireless debugging แล้วกดเชื่อมต่อ [คู่มือ Android Debug Bridge](https://developer.android.com/tools/adb#connect-to-a-device-over-wi-fi)
3. ตั้งชื่อ กลุ่ม แท็ก หมายเหตุ และช่อง เช่น กล่อง B ช่อง 07 ในรายละเอียด เมื่อเจอ serial ใหม่ที่พอร์ตเก่า แอปพักการส่ง ตรวจโฮสต์ serial และตำแหน่งจริง แล้วเลือก **จับคู่ทะเบียนเดิม** ในจอรวม หรือยืนยันว่าเป็นเครื่องใหม่ในหน้ารายละเอียด
4. เปิดจอสดโดยใช้ FFmpeg ของโฮสต์ที่เสียบเครื่อง เลือกความกว้าง FPS และบิตเรตที่ตั้งค่า ค่าความกว้างและ FPS ใช้กับภาพที่แสดง ค่า Mbps ใช้กับสตรีม H.264 ต้นทาง ปุ่ม WebM บันทึกเฟรมที่แสดงและให้เลือกไฟล์บนคอมผู้ดูแล
5. สำหรับไทยและ emoji ผู้ดูแลกด **ติดตั้งส่วนเสริม** ในรายละเอียด แล้วกด **ตรวจส่วนเสริม** แตะช่องกรอกในแอปเป้าหมายก่อนส่งข้อความ ส่วนเสริมทำงานเฉพาะเมื่อเรียกผ่าน ADB จึงไม่ต้องเลือกคีย์บอร์ดใหม่ ผลสำเร็จหมายถึงอ่านค่าช่องกลับได้ตรงกับข้อความที่ต้องการ ช่องรหัสผ่านหรือแอปที่ไม่เปิดช่องแก้ไขผ่าน accessibility จะส่งไม่ได้ ถอดด้วย **ถอดส่วนเสริม**
6. APK ที่ใช้ทดสอบรวมอยู่ใน android-helper/prebuilt/box-input.apk และไฟล์ติดตั้ง ซอร์สอยู่ใน android-helper/ ใช้ `bash android-helper/build.sh` เพื่อสร้างใหม่ด้วย Android SDK platform 36, build-tools 36.1.0 และ JDK จากนั้นคัดลอกเฉพาะ APK ไป prebuilt ก่อน package ใหม่ หากเปลี่ยนคีย์ signing ให้ถอดส่วนเสริมเวอร์ชันเดิมก่อน อย่านำไฟล์กุญแจไปไว้ในแพ็กเกจ

## เพิ่มคอมโฮสต์

ติดตั้ง Node และเครื่องมือโทรศัพท์บนคอมที่เสียบอุปกรณ์ ใช้ซอร์สและ lockfile รุ่นเดียวกับ Coordinator รัน `npm ci --omit=dev` เตรียมใบรับรอง TLS ตามชื่อ DNS ของโฮสต์และกุญแจที่อ่านได้เฉพาะบัญชี Agent ตั้งค่าแล้วเริ่มโปรเซส

```sh
export BOX_PHONE_AGENT_BIND=192.168.1.20
export BOX_PHONE_TLS_CERT=/path/to/fullchain.pem
export BOX_PHONE_TLS_KEY=/path/to/private-key.pem
export BOX_PHONE_AGENT_TOKEN="$(openssl rand -hex 32)"
npm run agent
```

เก็บค่า Agent token ในที่จัดเก็บความลับขององค์กร นำ token เดียวกันไปใส่ในหน้า **โฮสต์** พร้อมชื่อและ URL เช่น `https://phones.example.org:4777` หากใช้ CA ภายในให้ตั้ง `NODE_EXTRA_CA_CERTS` เป็นไฟล์ CA ก่อนเปิด Coordinator โปรโตคอล 2 ใช้กับรุ่นนี้ การทดสอบคอมเดียวใช้ loopback HTTP ได้ หลังเปิด Coordinator ใหม่ โฮสต์จะรอให้กรอก token อีกครั้ง

## ต่อ iPhone

ต่อ iPhone กับ Mac เปิด Xcode แล้วปลดล็อกและกด Trust This Computer เมื่อ iPhone ขออนุญาต ตรวจชื่อและสถานะใน Xcode และหน้าอุปกรณ์ของ Box Phone การอ่านทะเบียนใช้ xcdevice ส่วน Simulator ใช้ simctl อ่านเฉพาะเครื่องที่บูตอยู่

การควบคุมเพื่อทดสอบแอปต้องใช้ Xcode และ XCUITest driver ที่รองรับ iOS ของอุปกรณ์ เตรียม Developer Mode เมื่อใช้ development-signed runner ยืนยันหลังรีสตาร์ต เปิด Enable UI Automation และลงนาม WebDriverAgent ด้วยทีมและ provisioning profile ที่รวมเครื่องนั้น เริ่ม Appium บน loopback ของ Mac สร้าง session โดยกำหนด platformName เป็น iOS, automationName เป็น XCUITest และ appium:udid ให้ตรงเครื่อง จากนั้นตั้ง `BOX_PHONE_IOS_SESSIONS` เป็น JSON จับคู่ UDID กับ URL ของ session ก่อนเปิด Agent หรือ Desktop ตัวอย่างรูปแบบ `{"UDID":"http://127.0.0.1:4723/session/SESSION-ID"}` ตัวแอปตรวจ session และ UDID ก่อนแสดงความสามารถเพิ่ม เมื่อ session จบให้สร้าง session ใหม่และปรับค่าบนโฮสต์นั้น [การเปิด Developer Mode ของ Apple](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device) · [การเตรียมอุปกรณ์ของ Appium](https://appium.github.io/appium-xcuitest-driver/latest/getting-started/device-setup/)

| ความสามารถ | Android ผ่าน ADB | iPhone จับคู่แล้ว | iOS Simulator ที่บูต |
|---|---|---|---|
| ทะเบียน ชื่อ รุ่น ระบบ กลุ่ม | ได้ | ตรวจบน iPhone SE รุ่น 3 | ตรวจบน iPhone 17 จำลอง |
| ภาพนิ่ง | screencap | ต้องมี XCUITest session ตรง UDID | simctl ผ่าน |
| ภาพสดและ WebM | ADB ร่วมกับ FFmpeg | ยังไม่มีสตรีม iOS | ยังไม่มีสตรีม iOS |
| แตะ ปัด กดค้าง พิมพ์ Home | ได้ตามสิทธิ์ของแอปและช่องกรอก | มี adapter ต้องยืนยันกับ WDA จริง | ต้องมี XCUITest session |
| เปิดแอป | package name | bundle ID ผ่าน XCUITest | เปิด Settings ผ่าน simctl |
| ติดตั้งแอปและส่งไฟล์ | APK และไฟล์ใน Download | ยังไม่มี IPA และการส่งไฟล์ | ยังไม่มีการติดตั้งผ่าน UI |
| งานผสม | ดูขั้นตอนรายเครื่องใน dry run | แสดงเฉพาะคำสั่งที่ provider รายงาน | แยกป้าย Simulator จาก iPhone |

## บัญชีและการจอง

การเปิดตามปกติใช้บัญชีระบบปฏิบัติการบนคอมผู้ดูแลเป็นผู้ดูแลท้องถิ่น หากต้องใช้งานร่วมกัน กำหนด `BOX_PHONE_OPERATOR_CONFIG` เป็นไฟล์ JSON อ่านได้เฉพาะเจ้าของ ก่อนเริ่มแอป ตัวอย่างโครงสร้างใช้ชื่อ DNS ที่ตรงกับใบรับรองและเวลาหมดอายุ UTC ขององค์กร

```json
{
  "bind": "127.0.0.1", "port": 4780,
  "cert": "/path/to/fullchain.pem", "key": "/path/to/private-key.pem",
  "accounts": [
    {"id":"qa-reader","role":"viewer","token":"REPLACE_WITH_32_OR_MORE_RANDOM_CHARACTERS","expires":"2027-01-01T00:00:00Z"}
  ]
}
```

ใช้หนึ่ง token ต่อคน ผู้ดูอ่านข้อมูลและภาพ ผู้ควบคุมส่ง input จองเครื่องและรัน Macro ผู้ดูแลเพิ่มโฮสต์ จัดการไฟล์ APK และการตั้งค่า หากต้องการเปิด REST ให้เครื่องอื่นเข้าถึง ให้เลือก bind เป็น IP ของ Coordinator และใช้ TLS การจองเก็บตามอายุ session บน Coordinator ที่กำลังรัน หลังรีสตาร์ตให้ตรวจและจองใหม่ จองเครื่องก่อนควบคุมร่วมกัน เมื่อหมดเวลา session งานขั้นถัดไปจะตรวจสิทธิ์อีกครั้ง Agent token เป็น credential ระหว่างบริการ เก็บเฉพาะบน Coordinator และโฮสต์ ห้ามแจกเป็นบัญชีผู้ควบคุม

ตัวอย่าง JavaScript ที่ `scripts/operator-example.mjs` ใช้ HTTPS และ Bearer token จาก environment เพื่อดูรายการและ dry run คำสั่ง ส่ง `POST /v1/batch` หรือ `/v1/macro` ด้วยรายชื่อ UUID ที่ตรวจแล้ว การสั่งหลายเครื่องต้องยืนยัน `confirm: true` ติดตามผลที่ `GET /v1/jobs` การแนบไฟล์ใช้ไฟล์ที่เลือกจากแอปผู้ดูแล

## สำรอง กู้คืน และย้อนรุ่น

ใช้ **ตั้งค่า → ส่งออกข้อมูล** เพื่อสำรองทะเบียน กลุ่ม งาน Macro ตารางเวลา และค่าตั้ง ไฟล์มีข้อความในงานและ Macro จึงควรจัดสิทธิ์ตามผู้ที่เห็นเนื้อหาได้ Token โฮสต์จะต้องกรอกใหม่ หากต้องการไฟล์ส่งให้ทีมสนับสนุนให้เลือก **diagnostics** ซึ่งคัดเฉพาะข้อมูลติดตาม

การนำเข้าตรวจ schema และรหัสซ้ำก่อนเขียน ระหว่างงานกำลังรันให้รอจนเสร็จ แอปสร้างไฟล์ .previous ของฐานเดิม เขียนไฟล์ใหม่แล้วเปลี่ยนชื่อและหยุด schedules ที่นำเข้า หากเลือกผิด ใช้ปุ่มกู้คืนสำเนาก่อนนำเข้า ตรวจรายชื่อและโฮสต์ก่อนเปิดตารางเวลาใหม่

ก่อนอัปเดตให้ส่งออกข้อมูล เก็บแพ็กเกจและซอร์ส Agent รุ่นเดิม พักตาราง รอคิวว่าง ปิด Desktop และ Agent แล้วเปลี่ยนทั้งสองฝั่ง ตรวจรุ่น การเชื่อมต่อ การอ่านภาพ และการสั่งเครื่องทดสอบหนึ่งเครื่องก่อนเปิดตาราง หากต้องย้อนรุ่นให้ปิดทั้งสองฝั่ง ใช้แพ็กเกจและ Agent รุ่นเดิมคู่กันและกู้ข้อมูลสำรองที่สร้างด้วยรุ่นเดิม เมื่อคำสั่งขึ้น **ไม่ทราบผล** ให้ตรวจหน้าจอโทรศัพท์หรือหลักฐานก่อนกดส่งซ้ำเฉพาะเครื่องนั้น

## ทำซ้ำชุดทดสอบอุปกรณ์โดยใช้ข้อมูลชั่วคราว

สคริปต์ device-check.cjs ยอมรับ Android Emulator ที่รายงานชื่อ AVD เป็น BoxPhoneQA เท่านั้น รอบที่บันทึกใช้ system image ชนิด arm64-v8a ของ Android API 37 และ iOS Simulator runtime 26.1 บน Mac แยก ANDROID_AVD_HOME และ CoreSimulator device set ออกจากข้อมูลผู้ใช้ ตัวอย่างใช้พอร์ต 5592 ที่ว่างและ Android SDK ซึ่งติดตั้ง system image ไว้แล้ว

```sh
export ANDROID_AVD_HOME="$(mktemp -d)"
export BOX_PHONE_SIMSET="$(mktemp -d)"
avdmanager create avd --name BoxPhoneQA --package 'system-images;android-37.0;google_apis_playstore_ps16k;arm64-v8a' --device pixel
emulator -avd BoxPhoneQA -port 5592 -no-snapshot -no-window >"$ANDROID_AVD_HOME/qa.log" 2>&1 &
export BOX_QA_EMULATOR=emulator-5592
adb -s "$BOX_QA_EMULATOR" wait-for-device
```

รอให้ `adb -s "$BOX_QA_EMULATOR" shell getprop sys.boot_completed` รายงาน 1 แล้วเตรียมช่องกรอกทดสอบ ส่วนเสริมที่เป็นผลิตภัณฑ์จะถูกติดตั้งผ่าน Agent โดยสคริปต์ ใช้ตำแหน่ง executable จาก DMG หรือ release/mac-arm64

```sh
bash android-helper/build.sh fixture
adb -s "$BOX_QA_EMULATOR" install -r android-helper/build/field-test.apk
qa_ios_id=$(xcrun simctl --set "$BOX_PHONE_SIMSET" create BoxPhoneQA com.apple.CoreSimulator.SimDeviceType.iPhone-17 com.apple.CoreSimulator.SimRuntime.iOS-26-1)
xcrun simctl --set "$BOX_PHONE_SIMSET" boot "$qa_ios_id"
xcrun simctl --set "$BOX_PHONE_SIMSET" bootstatus "$qa_ios_id" -b
BOX_QA_LIVE_MS=195000 node scripts/device-check.cjs 'release/mac-arm64/Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop'
```

เมื่อจบให้ตรวจ `adb -s "$BOX_QA_EMULATOR" emu avd name` ว่าเป็น BoxPhoneQA แล้วใช้ `adb -s "$BOX_QA_EMULATOR" emu kill` ปิดเครื่องทดสอบ ใช้ `xcrun simctl --set "$BOX_PHONE_SIMSET" shutdown "$qa_ios_id"` และ `xcrun simctl --set "$BOX_PHONE_SIMSET" delete "$qa_ios_id"` กับ UDID ที่สร้างในรอบนั้น จากนั้นล้างเฉพาะโฟลเดอร์ชั่วคราวสองแห่งที่สร้างเอง
