# 研词阶

离线考研英语词卡，支持间隔复习、四选一、看释义拼写、听写、错词本和收藏。支持 WordNet 例句填空、可点击的派生词与反义词、自定义词表和待复习词练习。电脑版可打印带答案的首字母练习或例句填空。学习数据留在本机，详情见 [隐私与安全](SECURITY.md)。

## 下载

打开 [最新版](https://github.com/langxue99li-web/gradlex-vocab/releases/latest) 下载。之前发布的安装包可在 [全部版本](https://github.com/langxue99li-web/gradlex-vocab/releases) 中找到，每版的新增功能和修复见 [更新日志](CHANGELOG.md)。

- **Android 7.0 及以上** 下载 `gradlex-vocab.apk`，在手机上打开安装。系统提示时，允许当前安装来源。发音使用设备已安装的英语离线语音。
- **电脑** 下载 `gradlex-desktop.zip` 并解压，用浏览器打开 `gradlex-desktop.html`。HTML 包含完整词库，无需搭建服务器。学习进度保存在当前浏览器，建议在同一浏览器中从同一路径打开。

学习页按 `1` 选择不认识，按 `2` 选择认识，按 `3` 重听。认识的词记一次，不认识的词记三次后进入复习。短释义可点击计数，长释义需要滚到底再回顶。

## 词库与许可

公开版有 7,254 个词条，包含 [ECDICT](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) 的 4,801 个考研标记词和 2,453 个常用补充词。补充词来自 ECDICT 的四六级标签及 BNC 词频前 3,000 名，按词形去重。中文释义、英文释义、音标和词形变化沿用 ECDICT，见 [ECDICT 许可](data/ECDICT-LICENSE.txt)。

例句、派生关系和反义关系来自 [Princeton WordNet 3.0](https://wordnet.princeton.edu/)，见 [WordNet 许可](data/WORDNET-LICENSE.txt)。例句填空只从包含可挖空词形的条目出题。

在词库页展开「导入自定义词表」，每行输入一个词，或从表格粘贴英文和中文释义两列。词库中没有的单词必须附释义。导入上限 500 词，数据保存在本机。测验范围选「自定义」即可只练导入词。

## 构建

需要重新生成公开词库时，运行 `python build/build_wordlist.py ecdict.csv wordnet.zip`，其中 `wordnet.zip` 为包含原始 `wordnet/data.*` 文件的 WordNet 3.0 ZIP。

```bash
python build/pack.py --target web --out web/index.html
node build/test_app.js web/index.html
python build/pack.py --target apk --out android/app/src/main/assets/index.html
```

Android 构建需要 JDK 17、Gradle 8.9、Android SDK 34 和 Build Tools 34.0.0。运行 `bash build/ci.sh` 可生成桌面 ZIP、签名 APK 和 SHA-256 校验文件。正式版本使用同一发布密钥，以便覆盖安装和保留学习进度。构建通过环境变量 `SIGNING_KEYSTORE`、`SIGNING_STORE_PASSWORD`、`SIGNING_KEY_ALIAS` 和 `SIGNING_KEY_PASSWORD` 读取签名配置。
