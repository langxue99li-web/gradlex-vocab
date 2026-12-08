# 安全说明

这个应用存的只有你的背单词进度，但它依然按「**默认不信任、最小权限、零外泄面**」来设计。
下面是具体做了什么、为什么这么做，以及你可以怎么自己验证。

---

## 核心结论

**APK 没有 `INTERNET` 权限。**

Android 的权限模型在系统层面生效：没有这个权限，应用进程根本无法建立网络连接 —— 不是"代码里没写发请求"，而是"系统不允许它发"。因此即使哪天代码被注入，词库、学习记录、甚至你自己的操作习惯，都没有任何通道离开手机。

这是本项目最重要的一条安全属性，CI 里对它有强制断言（见下文"如何验证"）。

---

## Android 侧

| 措施 | 文件 | 作用 |
|---|---|---|
| 不申请 INTERNET | `AndroidManifest.xml` | 系统级禁止联网；同时用 `tools:node="remove"` 防止依赖库把权限合并回来 |
| 关闭备份 | `allowBackup=false`、`fullBackupContent=false` | 词库与进度不进入云备份，避免经由 Google 备份通道外流 |
| 禁止明文流量 | `network_security_config.xml`、`usesCleartextTraffic=false` | 即使误加网络代码也走不通 http |
| 无对外组件 | 只有启动 Activity 是 `exported=true` | 其他 App 无法唤起内部页面、无法读取数据 |
| 关闭 WebView 调试 | `setWebContentsDebuggingEnabled(false)` | 防止通过 chrome://inspect 读取页面内容 |
| 禁用文件访问 | `allowFileAccess=false`、`allowContentAccess=false`、`allowFileAccessFromFileURLs=false`、`allowUniversalAccessFromFileURLs=false` | 页面脚本不能读你手机上的任何文件 |
| 导航白名单 | `shouldOverrideUrlLoading` / `shouldInterceptRequest` | 只允许 `file:///android_asset/`，任何 http(s) 跳转与子资源一律拦截 |
| 受控 JS 桥 | `MainActivity.TtsBridge` | 只暴露一个 `speak(text)`，且入参强制校验（长度 ≤ 40、字符白名单 `[A-Za-z' -]`），不能当任意指令通道 |
| 关闭无关能力 | `databaseEnabled=false`、`geolocationEnabled=false`、`mixedContentMode=NEVER_ALLOW`、禁多窗口、禁弹窗 | 缩小攻击面 |

## 网页侧

| 措施 | 位置 | 作用 |
|---|---|---|
| 输出转义 | `app.js` 的 `esc()` | 所有词条文本经 `& < > " ' \`` 转义后才进 HTML，标签无法闭合 |
| 无内联事件 | `app.js` | 不使用 `onclick="..."` 拼接，改用 `addEventListener` / 属性委托 |
| 无 `eval` / `new Function` | `app.js` | 不执行动态代码 |
| 正则防注入 | `highlight()` / `maskWord()` | 单词拼进正则前先转义元字符，避免正则注入 |
| 收紧 CSP | `build/pack.py` | `default-src 'none'`、`connect-src 'none'`、`object-src 'none'`、`frame-ancestors 'none'`、`base-uri 'none'`；APK 版把 `media-src` 也设为 `none` |
| JSON 安全内联 | `build/pack.py` | 内联数据里 `</` 被转成 `<\/`，`U+2028/2029` 转义，防止提前闭合 `<script>` |
| 本地存储校验 | `app.js` 的 `loadDB()` | 读 `localStorage` 时逐字段校验类型与范围，损坏数据回落默认值 |
| 不加载远程资源 | `shell.html` + CSP | 没有外部 script / css / font / 图片 |

## 关于发音

- **APK**：走 Android 系统 TTS（离线语音包），不联网。设置里"在线发音"选项在 APK 内被隐藏且强制为关闭。
- **网页版**：默认同样是本机语音合成；只有你**主动**切到"在线真人音"时，才会把**单个单词**发给词典音频服务。界面上有明确提示。

## 如何验证

**1. CI 自动断言**（每次构建都会跑）

`.github/workflows/build-apk.yml` 里：

```bash
aapt2 dump permissions "$APK" | grep -qi "android.permission.INTERNET" && exit 1
```

一旦 APK 里出现 INTERNET 权限，构建直接失败，不会发布。

**2. 自己看 APK 的权限**

用任意 APK 分析工具（如 `aapt2 dump permissions app.apk`、APK Analyzer）打开，权限列表应当为空或只有极少数系统默认项，**不应出现 INTERNET**。

更直观的办法：装上后开飞行模式，朗读、学习、测验应全部正常 —— 因为它本来就不需要网络。

**3. 自己看网页侧**

打开 `web/index.html` 后按 F12：
- Network 面板：除了本文件自身，不应有任何请求
- 试着在搜索框输入 `<img src=x onerror=alert(1)>`，应只被当成普通文字，没有任何弹窗

## 已知限制

- "下载 APK 后需要允许安装未知来源应用" 是 Android 的通用机制，与本项目无关。请确认 APK 来自本仓库 Releases。
- 如果你在 CI 里配置了自定义签名密钥，请妥善保管 `SIGNING_KEYSTORE_BASE64` 等 Secrets；未配置时 CI 会生成一次性密钥，重新构建会产生不同签名，升级安装需先卸载旧版。
- 本应用不处理任何账号、密码、支付信息，因此不涉及凭据存储风险。

## 报告问题

如果发现安全问题，请在本仓库开 Issue 说明复现步骤，不要公开可利用的细节。
