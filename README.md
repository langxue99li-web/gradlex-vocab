# 红宝书 · 背单词 (Hongbaoshu Words)

把《红宝书·考研英语词汇》整理成一个可离线使用的背单词应用：网页版单文件，以及 Android APK。

> **下载 APK**：打开本仓库右侧 **Releases**，点最新版本里的 `hongbaoshu-words.apk` 即可下载安装（Android 7.0 及以上）。

---

## 功能

**词卡先出声，再问你认不认识**

- 单词一出现就自动朗读，不用点任何东西
- 先只显示单词和音标，问「这个词你认识吗？」
- 点 **💡 提示** 才展开例句（句中该词已挖空，不剧透答案）

**认识的滚 1 次，不认识的滚 3 次**

| 你的回答 | 需要滚几次 | 结果 |
|---|---|---|
| 认识 | 1 次 | 按间隔重复排到以后 |
| 不认识 | 3 次 | **立刻**进入复习队列，从第 1 档重新开始 |

「滚」= 从卡片顶部滑到底、再滑回顶部算一次；内容不足一屏时改为点一下释义区。

**其他**

- 间隔重复：10 分钟 → 1 → 2 → 4 → 7 → 15 → 30 → 60 → 120 天
- 四选一测验、按单元浏览、按英文或中文搜索
- 详情页含音标、全部词性释义、例句、词组、词形变化、同义词、派生词、词源、柯林斯释义
- 每日新词上限 5–150 可调；学习进度存在本机，关掉再开继续
- 深色模式、手机适配；键盘：`1` 不认识 / `2` 认识 / `3` 再听

## 词库

| 分类 | 词数 |
|---|---|
| 必考词（Unit 1–26） | 1,662 |
| 基础词（Unit 1–30） | 2,176 |
| 超纲词（Unit 31） | 1,027 |
| **合计** | **4,865** |

中文释义 100%、音标 99.6%（英美分列）、例句 99.7%（原句 + 翻译）。

## 安全设计

本项目按「**零可外泄面**」设计，详见 [SECURITY.md](SECURITY.md)：

- APK **不申请 `INTERNET` 权限**，应用在系统层面就没有联网能力，词库和学习记录无法外发
- 发音走系统自带 TTS（离线），不请求任何网络音频
- 关闭备份、禁用明文流量、只有一个导出的启动页
- 页面侧：严格转义 + 收紧的 CSP + 禁用 `eval` / 内联 `onclick`，词条内容无法注入脚本
- CI 中自动断言 APK 不含 `INTERNET` 权限，违反则构建失败

## 目录结构

```
.
├── data/words.json                 # 4,865 词条数据（唯一数据源）
├── web/
│   ├── shell.html                  # 页面骨架与样式
│   ├── app.js                      # 应用逻辑
│   └── index.html                  # 构建产物：单文件网页版
├── android/                        # WebView 容器工程
│   └── app/src/main/
│       ├── java/com/hongbaoshu/words/MainActivity.kt
│       ├── assets/index.html       # 构建产物：打进 APK
│       └── res/...
├── build/
│   ├── pack.py                     # 打包：data + shell + app → 单文件 HTML
│   └── test_app.js                 # 应用逻辑测试（59 项）
└── .github/workflows/build-apk.yml # 自动构建 APK 并发布到 Releases
```

## 本地使用

**网页版**：直接用浏览器打开 `web/index.html`。

**重新构建**：

```bash
python build/pack.py --target web --out web/index.html
python build/pack.py --target apk --out android/app/src/main/assets/index.html
node build/test_app.js web/index.html
```

**构建 APK**（需要 JDK 17 + Android SDK）：

```bash
cd android && gradle :app:assembleRelease
```

推送到 `main` 分支或打 `v*` 标签时，GitHub Actions 会自动构建并发布 APK 到 Releases。

## 数据来源

`data/words.json` 由红宝书 PDF 逐页 OCR 后与权威词典交叉校订整理而成：

- 原 PDF 是纯扫描件（无文字层），用 Windows OCR 识别 442 页
- 扫描件大量出现 `m→rn`、`m→n`、`i/l→l`、`c→e` 之类误识，导致 203 个词形损坏
- 用「中文释义反查英文 + OCR 混淆代价模型 + 词频校验」交叉定位，203 个全部还原
  （`consclence→conscience`、`smcere→sincere`、`qmz→quiz`、`gneve→grieve` …）
- 合并去重后 4,865 个唯一词条，无重复、无空释义

## 声明

本项目仅供个人学习使用，词书内容版权归原出版社所有。请勿用于商业用途。
