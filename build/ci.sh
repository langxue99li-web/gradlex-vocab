#!/usr/bin/env bash
# 在 GitHub Actions (ubuntu) 上完成：打包 → 测试 → 编译 APK → 安全断言 → 发布 Release
# 之所以把逻辑放在这里，是为了让 .github/workflows/build-apk.yml 保持极短，
# 方便在缺少 workflow 权限时手动粘贴。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "==> 1/8 打包网页版"
python3 build/pack.py --target web --out web/index.html

echo "==> 2/8 运行应用逻辑测试"
node build/test_app.js web/index.html

echo "==> 3/8 生成 APK assets"
python3 build/pack.py --target apk --out android/app/src/main/assets/index.html
ls -lh android/app/src/main/assets/index.html

echo "==> 4/8 准备 Gradle"
GRADLE_VER=8.9
if ! command -v gradle >/dev/null 2>&1; then
  curl -fsSL -o /tmp/gradle.zip \
    "https://services.gradle.org/distributions/gradle-${GRADLE_VER}-bin.zip"
  unzip -q /tmp/gradle.zip -d /opt
  export PATH="/opt/gradle-${GRADLE_VER}/bin:$PATH"
fi
gradle --version | head -5

echo "==> 5/8 准备签名密钥"
if [ -n "${SIGNING_KEYSTORE_BASE64:-}" ]; then
  echo "使用仓库 Secrets 中的密钥"
  echo "$SIGNING_KEYSTORE_BASE64" | base64 -d > "$RUNNER_TEMP/release.keystore"
  export SIGNING_KEYSTORE="$RUNNER_TEMP/release.keystore"
  export SIGNING_STORE_PASSWORD="${SIGNING_STORE_PASSWORD:-}"
  export SIGNING_KEY_ALIAS="${SIGNING_KEY_ALIAS:-}"
  export SIGNING_KEY_PASSWORD="${SIGNING_KEY_PASSWORD:-}"
else
  echo "未配置密钥，生成一次性密钥以保证 APK 可安装"
  keytool -genkeypair -v -keystore "$RUNNER_TEMP/release.keystore" \
    -alias hongbaoshu -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass hongbaoshu -keypass hongbaoshu \
    -dname "CN=Hongbaoshu Words, OU=App, O=Personal, L=NA, S=NA, C=CN"
  export SIGNING_KEYSTORE="$RUNNER_TEMP/release.keystore"
  export SIGNING_STORE_PASSWORD=hongbaoshu
  export SIGNING_KEY_ALIAS=hongbaoshu
  export SIGNING_KEY_PASSWORD=hongbaoshu
fi

echo "==> 6/8 编译 release APK"
( cd android && gradle :app:assembleRelease --no-daemon --stacktrace )

mkdir -p out
APK_SRC=$(find android/app/build/outputs/apk/release -name '*.apk' | head -1)
if [ -z "$APK_SRC" ]; then echo "没有找到生成的 APK"; exit 1; fi
cp "$APK_SRC" out/hongbaoshu-words.apk
ls -lh out/

echo "==> 7/8 安全断言：APK 不得申请 INTERNET 权限"
AAPT=$(find "${ANDROID_HOME:-/usr/local/lib/android/sdk}/build-tools" -name aapt2 2>/dev/null | sort | tail -1)
if [ -z "$AAPT" ]; then echo "找不到 aapt2，跳过断言（请人工确认）"; else
  "$AAPT" dump permissions out/hongbaoshu-words.apk | tee /tmp/perms.txt
  if grep -qi "android.permission.INTERNET" /tmp/perms.txt; then
    echo "::error::APK 声明了 INTERNET 权限，安全不变量被破坏，构建终止"
    exit 1
  fi
  echo "OK：APK 不含 INTERNET 权限，无法向外发送任何数据"
fi

echo "==> 8/8 发布 Release"
if [ -n "${GH_TOKEN:-}" ]; then
  gh release view latest --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1 || \
    gh release create latest --repo "$GITHUB_REPOSITORY" \
      --title "红宝书背单词 · 最新构建" \
      --notes "词卡出现即朗读，先问是否认识；点提示看例句。不认识的词进复习并需滚 3 次，认识的滚 1 次。

**下载**：下方 hongbaoshu-words.apk，安装即可（Android 7.0+）。

安全：应用不申请联网权限，学习记录只存本机。"
  gh release upload latest out/hongbaoshu-words.apk \
    --repo "$GITHUB_REPOSITORY" --clobber
  echo "已发布到 Releases"
else
  echo "没有 GH_TOKEN，跳过发布（仅保留 artifact）"
fi
