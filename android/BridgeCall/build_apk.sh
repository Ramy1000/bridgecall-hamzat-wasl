#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="${SDK}/build-tools/35.0.0"
PLATFORM_JAR="${SDK}/platforms/android-35/android.jar"

APP_DIR="${ROOT_DIR}/app/src/main"
BUILD_DIR="${ROOT_DIR}/build"
DIST_DIR="${ROOT_DIR}/../dist"
KEYSTORE="${ROOT_DIR}/debug.keystore"

echo "==> Cleaning build directories"
rm -rf "${BUILD_DIR}"
mkdir -p "${BUILD_DIR}/compiled_res" "${BUILD_DIR}/gen" "${BUILD_DIR}/classes" "${BUILD_DIR}/dex" "${DIST_DIR}"

echo "==> [1/6] Compiling resources with aapt2"
"${BUILD_TOOLS}/aapt2" compile --dir "${APP_DIR}/res" -o "${BUILD_DIR}/compiled_res/res.zip"

echo "==> [2/6] Linking resources and manifest"
"${BUILD_TOOLS}/aapt2" link \
  -o "${BUILD_DIR}/unsigned.apk" \
  -I "${PLATFORM_JAR}" \
  --manifest "${APP_DIR}/AndroidManifest.xml" \
  --java "${BUILD_DIR}/gen" \
  -A "${APP_DIR}/assets" \
  --auto-add-overlay \
  "${BUILD_DIR}/compiled_res/res.zip"

echo "==> [3/6] Compiling Java sources (JDK 17 bytecode for Android D8)"
find "${APP_DIR}/java" "${BUILD_DIR}/gen" -name "*.java" > "${BUILD_DIR}/sources.txt"
javac --release 17 -cp "${PLATFORM_JAR}" -d "${BUILD_DIR}/classes" @"${BUILD_DIR}/sources.txt"

echo "==> [4/6] Converting bytecode to DEX with d8"
find "${BUILD_DIR}/classes" -name "*.class" > "${BUILD_DIR}/classes.txt"
"${BUILD_TOOLS}/d8" --lib "${PLATFORM_JAR}" --min-api 26 --output "${BUILD_DIR}/dex" @"${BUILD_DIR}/classes.txt"

echo "==> [5/6] Adding classes.dex and aligning APK"
cp "${BUILD_DIR}/unsigned.apk" "${BUILD_DIR}/with_dex.apk"
(cd "${BUILD_DIR}/dex" && zip -u "${BUILD_DIR}/with_dex.apk" classes.dex)
"${BUILD_TOOLS}/zipalign" -f -p 4 "${BUILD_DIR}/with_dex.apk" "${BUILD_DIR}/aligned.apk"

if [ ! -f "${KEYSTORE}" ]; then
  echo "==> Generating debug signing keystore"
  keytool -genkeypair -v \
    -keystore "${KEYSTORE}" \
    -storepass android \
    -alias androiddebugkey \
    -keypass android \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=BridgeCall,OU=Dev,O=BridgeCall,L=Cairo,S=Cairo,C=EG"
fi

echo "==> [6/6] Signing APK with apksigner"
OUT_APK="${DIST_DIR}/BridgeCall-android.apk"
"${BUILD_TOOLS}/apksigner" sign \
  --ks "${KEYSTORE}" \
  --ks-pass pass:android \
  --ks-key-alias androiddebugkey \
  --key-pass pass:android \
  --out "${OUT_APK}" \
  "${BUILD_DIR}/aligned.apk"

echo "==> Verifying signature and APK metadata"
"${BUILD_TOOLS}/apksigner" verify --verbose "${OUT_APK}" > "${BUILD_DIR}/verify.txt"
head -n 12 "${BUILD_DIR}/verify.txt"
"${BUILD_TOOLS}/aapt2" dump badging "${OUT_APK}" > "${BUILD_DIR}/badging.txt"
head -n 15 "${BUILD_DIR}/badging.txt"
ls -lh "${OUT_APK}"
echo "SUCCESS: Built ${OUT_APK}"
