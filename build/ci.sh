#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK}"
: "${SIGNING_KEYSTORE:?Set SIGNING_KEYSTORE to the release keystore}"
: "${SIGNING_STORE_PASSWORD:?Set the release keystore password}"
: "${SIGNING_KEY_ALIAS:?Set the release signing alias}"
: "${SIGNING_KEY_PASSWORD:?Set the release signing password}"

mkdir -p out
python3 build/pack.py --target web --out out/gradlex-desktop.html
node build/test_app.js out/gradlex-desktop.html
python3 build/pack.py --target apk --out android/app/src/main/assets/index.html

( cd android && gradle :app:assembleRelease --no-daemon )
cp android/app/build/outputs/apk/release/app-release.apk out/gradlex-vocab.apk

build_tools="$ANDROID_HOME/build-tools/34.0.0"
"$build_tools/apksigner" verify --min-sdk-version 24 out/gradlex-vocab.apk
permissions=$("$build_tools/aapt2" dump permissions out/gradlex-vocab.apk)
if [[ "$permissions" == *android.permission.INTERNET* ]]; then
  echo 'APK requests INTERNET permission' >&2
  exit 1
fi

python3 -m zipfile -c out/gradlex-desktop.zip out/gradlex-desktop.html data/ECDICT-LICENSE.txt data/WORDNET-LICENSE.txt
( cd out && sha256sum gradlex-vocab.apk gradlex-desktop.zip > SHA256SUMS.txt )
