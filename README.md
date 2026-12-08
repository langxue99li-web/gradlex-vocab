# 研词阶

离线考研英语词卡，支持间隔复习、四选一、看释义拼写、听写、错词本和收藏。电脑版还可打印带答案的首字母词汇练习。学习数据留在本机，详情见 [隐私与安全](SECURITY.md)。

## 下载

打开 [GitHub Releases](https://github.com/langxue99li-web/gradlex-vocab/releases/latest)。

- **Android 7.0 及以上** 下载 `gradlex-vocab.apk`，在手机上打开安装。系统提示时，允许当前安装来源。发音使用设备已安装的英语离线语音。
- **电脑** 下载 `gradlex-desktop.zip` 并解压，用浏览器打开 `gradlex-desktop.html`。HTML 包含完整词库，无需搭建服务器。学习进度保存在当前浏览器，建议在同一浏览器中从同一路径打开。

学习页按 `1` 选择不认识，按 `2` 选择认识，按 `3` 重听。认识的词记一次，不认识的词记三次后进入复习。短释义可点击计数，长释义需要滚到底再回顶。

## 词库与许可

公开版收录 [ECDICT](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) `ecdict.csv` 中全部 4,801 个带 `ky` 标签的词条。保留中文释义、可用的英文释义、音标与词形变化，按词频分为 49 个单元。词库采用 MIT 许可，见 [ECDICT 许可](data/ECDICT-LICENSE.txt)。

## 构建

```bash
python build/pack.py --target web --out web/index.html
node build/test_app.js web/index.html
python build/pack.py --target apk --out android/app/src/main/assets/index.html
```

Android 构建需要 JDK 17、Gradle 8.9、Android SDK 34 和 Build Tools 34.0.0。运行 `bash build/ci.sh` 可生成桌面 ZIP、签名 APK 和 SHA-256 校验文件。正式版本使用同一发布密钥，以便覆盖安装和保留学习进度。构建通过环境变量 `SIGNING_KEYSTORE`、`SIGNING_STORE_PASSWORD`、`SIGNING_KEY_ALIAS` 和 `SIGNING_KEY_PASSWORD` 读取签名配置。
