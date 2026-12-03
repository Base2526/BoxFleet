#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
bt="$sdk/build-tools/36.1.0"
jar="$sdk/platforms/android-36/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir -p "$out/classes" "$out/dex" build
javac -source 8 -target 8 -classpath "$jar" -d "$out/classes" src/th/boxphone/input/*.java
"$bt/d8" --min-api 24 --lib "$jar" --output "$out/dex" "$out"/classes/th/boxphone/input/*.class
manifest=AndroidManifest.xml
output=box-input
if [ "${1:-}" = fixture ]; then manifest=field-manifest.xml; output=field-test; fi
"$bt/aapt2" compile --dir res -o "$out/res.zip"
"$bt/aapt2" link -I "$jar" --manifest "$manifest" -o "$out/raw.apk" "$out/res.zip"
(cd "$out/dex" && zip -q "$out/raw.apk" classes.dex)
"$bt/zipalign" -f 4 "$out/raw.apk" "$out/aligned.apk"
if [ ! -f build/local.p12 ]; then
  (umask 077; keytool -genkeypair -keystore build/local.p12 -alias boxinput -storepass localbuild -keypass localbuild -keyalg RSA -keysize 2048 -validity 3650 -dname CN=BoxPhoneLocal)
fi
"$bt/apksigner" sign --ks build/local.p12 --ks-pass pass:localbuild --out "build/$output.apk" "$out/aligned.apk"
