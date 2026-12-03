# ทำซ้ำแล็บ STF บน Mac Apple Silicon

เครื่องที่ใช้มี Docker Desktop, Chrome, Node, openssl, Xcode, Android SDK Platform Tools, Emulator และ system image arm64 ของ API 37 การทดสอบนี้สร้าง AVD สองตัวและติดตั้งโปรแกรมทดสอบลง AVD ทั้งสองตัว ใช้ชื่อและพอร์ตด้านล่างเมื่อว่าง และรันคำสั่งใน shell เดียวกันจาก root ของ checkout พอร์ต API และจอผูกกับ loopback บัญชี mock เป็นบัญชีทดสอบในฐานข้อมูลใหม่

```sh
umask 077
export BOX_STF_LAB="$(mktemp -d)"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export ANDROID_AVD_HOME="$BOX_STF_LAB/avd"
export BOX_STF_QA_FILE="$BOX_STF_LAB/boxqa.json"
export BOX_STF_EVIDENCE="$BOX_STF_LAB/evidence"
export BOX_STF_TEST_PROVIDER=boxqa-provider-b
mkdir -p "$ANDROID_AVD_HOME" "$BOX_STF_EVIDENCE"
for avd in BoxStfQA BoxStfQB; do
  mkdir "$ANDROID_AVD_HOME/$avd.avd"
  printf 'avd.ini.encoding=UTF-8\npath=%s/%s.avd\ntarget=android-37\n' "$ANDROID_AVD_HOME" "$avd" >"$ANDROID_AVD_HOME/$avd.ini"
  cat >"$ANDROID_AVD_HOME/$avd.avd/config.ini" <<EOF
AvdId=$avd
avd.ini.displayname=$avd
abi.type=arm64-v8a
hw.cpu.arch=arm64
hw.lcd.width=1080
hw.lcd.height=1920
hw.lcd.density=420
hw.ramSize=2048
hw.gpu.enabled=yes
disk.dataPartition.size=2G
image.sysdir.1=system-images/android-37.0/google_apis_playstore_ps16k/arm64-v8a/
target=android-37.0
EOF
done
emulator -avd BoxStfQA -port 5584 -no-snapshot -gpu swiftshader >"$BOX_STF_LAB/a.log" 2>&1 &
emulator -avd BoxStfQB -port 5586 -no-snapshot -gpu swiftshader >"$BOX_STF_LAB/b.log" 2>&1 &
```

รอให้ AVD ทั้งสองบูตเสร็จ เปิด USB debugging เฉพาะใน AVD หากยังไม่เปิด ปุ่ม Allow ที่ขึ้นหลังคำสั่ง adb connect ด้านล่างต้องกดใน AVD ที่เพิ่งสร้าง ตรวจด้วย `adb -s emulator-5584 emu avd name` และ `adb -s emulator-5586 emu avd name` ก่อนสั่งงาน เครื่อง Android จริงและ iPhone ไม่เกี่ยวกับขั้นตอนนี้

```sh
stf_image=devicefarmer/stf@sha256:2f8583210934ffb628ceb75597b57fd594a0679c45ac7938bb02c0eee0c7a46f
adb_image=devicefarmer/adb@sha256:7f11bc6b3a1935d21ceed4f4f6273dc14691db77f3d2ab733ec83c314bafb81f
db_image=rethinkdb@sha256:5cd456603c0a0c74a9a2b1701d9a7dfa4f3e5d11367c686601450b5c858f4a4f
docker network create boxqa-stf
docker run -d --name boxqa-db --network boxqa-stf "$db_image" rethinkdb --bind all --cache-size 96
docker run -d --platform linux/amd64 --name boxqa-adb-a --network boxqa-stf -p 127.0.0.1:17101:17101 -p 127.0.0.1:17500-17515:17500-17515 "$adb_image"
docker run -d --platform linux/amd64 --name boxqa-adb-b --network boxqa-stf -p 127.0.0.1:17600-17610:17600-17610 "$adb_image"
docker exec boxqa-adb-a adb connect host.docker.internal:5585
docker exec boxqa-adb-b adb connect host.docker.internal:5587
docker exec boxqa-adb-a adb devices
docker exec boxqa-adb-b adb devices
docker run -d --name boxqa-stf-a --network container:boxqa-adb-a -e RETHINKDB_PORT_28015_TCP=tcp://boxqa-db:28015 -e STF_ADMIN_EMAIL=admin@example.test "$stf_image" stf local host.docker.internal:5585 --public-ip 127.0.0.1 --port 17101 --provider box-lab-linux --provider-min-port 17500 --provider-max-port 17515 --allow-remote
```

เมื่อ API รับคำขอและ STF แสดง provider เครื่องแรก ให้เปิดเส้นทางจาก provider B ไปยัง message bus และ storage ของแล็บผ่าน Docker network ภายใน จากนั้นเริ่ม provider B แยกจาก A

```sh
docker exec -d boxqa-stf-a node -e 'const net=require("net");for(const [port,target] of [[18114,7114],[18116,7116],[18100,17101]])net.createServer(client=>{const peer=net.connect(target,"127.0.0.1");client.pipe(peer).pipe(client);client.on("error",()=>peer.destroy());peer.on("error",()=>client.destroy())}).listen(port,"0.0.0.0")'
docker run -d --name boxqa-provider-b --network container:boxqa-adb-b "$stf_image" stf provider host.docker.internal:5587 --name box-lab-b --allow-remote --public-ip 127.0.0.1 --min-port 17600 --max-port 17610 --storage-url http://boxqa-adb-a:18100/ --connect-sub tcp://boxqa-adb-a:18114 --connect-push tcp://boxqa-adb-a:18116
node scripts/stf-lab-account.cjs boxqa
node scripts/stf-lab-account.cjs boxother
bash android-helper/build.sh fixture
```

เปิด DMG แบบอ่านอย่างเดียวหรือระบุ executable ใน .app ที่ติดตั้งแล้ว ชุด mixed ต้องมี iPhone ที่จับคู่กับ Mac ด้วย ชุด recovery จะหยุดและเริ่ม provider B พร้อมบังคับปิดเฉพาะ Electron ที่ตัวทดสอบเปิดขึ้นมาใหม่ ใช้ userData และไฟล์ตั้งค่าชั่วคราว

```sh
box_exe="/Applications/Box Phone Desktop.app/Contents/MacOS/Box Phone Desktop"
node scripts/stf-acceptance.cjs "$box_exe"
BOX_STF_SOAK_MS=120000 node scripts/stf-lab-check.cjs
node scripts/stf-static-screen.cjs
node scripts/stf-mixed.cjs "$box_exe"
node scripts/stf-recovery.cjs "$box_exe"
node scripts/acceptance.cjs "$box_exe"
```

ตรวจไฟล์ JSON และ PNG ใน BOX_STF_EVIDENCE ส่วนชุดจำลองเขียน docs/evidence/0.3.1/load.json ใน checkout สำหรับการเก็บทรัพยากรคืนให้ตรวจชื่อ AVD และ container ว่าตรงกับรอบปัจจุบัน ปิดเฉพาะ AVD สองตัวนี้ด้วย `adb -s emulator-5584 emu kill` และ `adb -s emulator-5586 emu kill` ลบเฉพาะ container ที่สร้างในแล็บด้วย `docker rm -fv boxqa-provider-b boxqa-stf-a boxqa-adb-a boxqa-adb-b boxqa-db` แล้วใช้ `docker network rm boxqa-stf` เก็บหลักฐานที่ต้องการก่อนลบ BOX_STF_LAB ซึ่งมี token ทดสอบและข้อมูล AVD
