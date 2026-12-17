#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
bt="${BUILD_TOOLS:-$sdk/build-tools/35.0.0}"
jar="${ANDROID_JAR:-$sdk/platforms/android-35/android.jar}"
export PATH="$bt:$PATH"
test -f "$jar"
rm -rf build
mkdir -p build/{assets,classes,gen,dex,res/drawable}
cp -R res/. build/res/
cp ../echo-player/build/icon.png build/res/drawable/icon.png
cp -R assets/. build/assets/
cp -R ../echo-player/renderer/hub build/assets/
cp ../echo-player/renderer/{song-info.js,orbit.jpg} build/assets/
cp ../website/{demo*.mp3,mark.png} build/assets/
aapt2 compile --dir build/res -o build/res.zip
aapt2 link -I "$jar" --manifest AndroidManifest.xml --java build/gen -A build/assets -0 mp3 -o build/base.apk build/res.zip
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -classpath "$jar" -d build/classes src/*.java build/gen/local/echoplayer/android/R.java
d8 --min-api 26 --lib "$jar" --output build/dex build/classes/local/echoplayer/android/*.class
(cd build/dex && zip -q ../base.apk classes.dex)
zipalign -f -P 16 4 build/base.apk build/aligned.apk
if [[ -z "${ECHO_KEYSTORE:-}" ]]; then
  ECHO_KEYSTORE=build/debug.p12
  export ECHO_KEY_PASS=android
  keytool -genkeypair -keystore "$ECHO_KEYSTORE" -alias echo -keyalg RSA -keysize 2048 -validity 3650 -storepass:env ECHO_KEY_PASS -dname 'CN=Echo Local Test'
fi
apksigner sign --ks "$ECHO_KEYSTORE" --ks-pass env:ECHO_KEY_PASS --out build/Echo.apk build/aligned.apk
apksigner verify --verbose --print-certs build/Echo.apk
