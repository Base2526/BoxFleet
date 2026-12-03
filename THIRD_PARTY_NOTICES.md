# Third party tools

Box Phone 0.3.1 interoperates with a separately deployed [DeviceFarmer STF](https://github.com/DeviceFarmer/stf/tree/dcd2890d9ad46480083c3bc06e536df71d661ac0), distributed under [Apache-2.0](https://github.com/DeviceFarmer/stf/blob/dcd2890d9ad46480083c3bc06e536df71d661ac0/LICENSE). Its authenticated event transport uses [socket.io-client](https://github.com/socketio/socket.io) (MIT), and its JPEG screen transport uses [ws](https://github.com/websockets/ws) (MIT). Versions are pinned in package-lock.json. The Linux STF distribution and its adbkit dependency run on the STF hosts.

BoxFleet calls external `adb` and `scrcpy` executables installed by the operator. Neither executable is bundled in this repository or the generated desktop package.

- Android SDK Platform Tools (ADB): install from [Android Developers](https://developer.android.com/tools/releases/platform-tools) and review Google's SDK License Agreement there.
- scrcpy: [Genymobile/scrcpy](https://github.com/Genymobile/scrcpy), licensed under [Apache License 2.0](https://github.com/Genymobile/scrcpy/blob/master/LICENSE). The video recording and mirroring CLI commands follow the project's [recording documentation](https://github.com/Genymobile/scrcpy/blob/master/doc/recording.md).

Failure evidence validation uses jpeg-js 0.4.4 (BSD-3-Clause) and pngjs 7.0.0 (MIT). Their license texts are included in the packaged npm modules.

The Electron distribution includes Chromium license notices in its packaged resources. npm dependency licenses remain available in their respective package metadata.

Embedded Android video uses the administrator’s FFmpeg executable. The BoxFleet installer includes the existing Android helper APK from android-helper/; its Android package and installed label retain the former Box Phone Input name for signing and device compatibility. Its private signing key stays outside the distribution. Apple device discovery calls the Xcode tools installed on each Mac host. Testing with a separately managed Appium XCUITest session uses the session URL configured for that device.
