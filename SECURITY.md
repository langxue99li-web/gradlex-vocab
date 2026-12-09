# 隐私与安全

## 数据保存在设备上

学习进度、错词、收藏、自定义词表和设置存于浏览器或 Android WebView 的本机存储。应用没有账号、统计 SDK、同步或上传功能。清除浏览器站点数据或 Android 应用数据会清除这些记录。

## 离线和发音

- Android APK 不申请 `INTERNET` 权限，WebView 禁止网络资源、外部页面、本机文件访问、调试和可执行弹窗。系统备份已关闭。
- 安卓和电脑版都使用设备提供的离线英语语音。电脑版筛选标记为本机服务的语音，安卓筛选无需网络的英语语音。可以从首页试听。设备需要预先安装英语离线语音。
- HTML 使用脚本 SHA-256 白名单和内容安全策略。策略禁止网络连接、远程脚本、媒体、表单提交和嵌入对象。词条显示前对文本做 HTML 转义。

## 验证分发文件

GitHub Release 附有 `SHA256SUMS.txt`。将校验值与 `Get-FileHash`（Windows）或 `sha256sum` 的结果比对。APK 还可以通过 Android SDK 的 `apksigner verify --print-certs` 验签。

官方 Android 发布证书的 SHA-256 指纹为 `1d54188dde956dae110c9fe3ba7364d7349a41ad48105f15cabd223b541480f3`。
