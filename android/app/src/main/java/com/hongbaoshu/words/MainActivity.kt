package com.hongbaoshu.words

import android.annotation.SuppressLint
import android.os.Build
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import java.util.Locale

/**
 * 单页 WebView 容器。
 *
 * 安全措施：
 *  1. 只允许加载打包在 assets 里的 index.html，任何 http/https 导航一律拦截。
 *  2. 关闭 allowFileAccess / allowContentAccess，禁止 JS 读取本机文件。
 *  3. 关闭数据库、地理位置；不允许混合内容。
 *  4. 只注入一个受控的 JS 接口（speak），入参做长度与字符白名单校验。
 *  5. 应用本身没有 INTERNET 权限，从根上无法外发数据。
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingWord: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        initTts()

        webView = findViewById(R.id.webview)
        webView.setBackgroundColor(getColor(R.color.app_bg))

        // 全部使用显式 setter：WebSettings 有些项没有 getter，属性写法会编译失败
        with(webView.settings) {
            setJavaScriptEnabled(true)              // 应用自身的脚本需要
            setDomStorageEnabled(true)              // localStorage 保存学习进度
            setAllowFileAccess(false)               // 禁止 JS 读本地文件
            setAllowContentAccess(false)
            setAllowFileAccessFromFileURLs(false)
            setAllowUniversalAccessFromFileURLs(false)
            setDatabaseEnabled(false)
            setGeolocationEnabled(false)
            setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW)
            setCacheMode(WebSettings.LOAD_NO_CACHE)
            setMediaPlaybackRequiresUserGesture(false)  // 允许自动发音
            setJavaScriptCanOpenWindowsAutomatically(false)
            setSupportMultipleWindows(false)
            setTextZoom(100)
            setUseWideViewPort(true)
            setLoadWithOverviewMode(true)
            setBuiltInZoomControls(false)
            setDisplayZoomControls(false)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // 明确禁止通过 WebView 调试协议读取页面内容
            WebView.setWebContentsDebuggingEnabled(false)
        }

        webView.addJavascriptInterface(TtsBridge(), "AndroidTTS")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                // 拦截所有外部跳转，只允许应用自身页面
                val url = request?.url?.toString() ?: return true
                return !url.startsWith("file:///android_asset/")
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url?.toString() ?: return null
                // 只放行本地 assets；其余（http/https 等）一律阻断
                if (!url.startsWith("file:///android_asset/")) {
                    return WebResourceResponse("text/plain", "utf-8", null)
                }
                return null
            }
        }

        webView.loadUrl("file:///android_asset/index.html")
    }

    private fun initTts() {
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val engine = tts ?: return@TextToSpeech
                val voice = engine.voices.orEmpty().filter {
                    it.locale.language == "en" && !it.isNetworkConnectionRequired
                }.minByOrNull { if (it.locale == Locale.US) 0 else 1 }
                ttsReady = voice != null && engine.setVoice(voice) == TextToSpeech.SUCCESS
                if (ttsReady) {
                    engine.setSpeechRate(0.88f)
                    pendingWord?.let(::speakWord)
                }
                pendingWord = null
            }
        }
    }

    /** 受控接口：只做"把单词念出来"这一件事 */
    inner class TtsBridge {
        @JavascriptInterface
        fun speak(text: String?) {
            val w = (text ?: "").trim()
            // 入参校验：长度上限 + 字符白名单，防止被当成任意指令
            if (w.isEmpty() || w.length > 40) return
            if (!w.matches(Regex("^[A-Za-z][A-Za-z' -]*$"))) return
            runOnUiThread {
                if (ttsReady) speakWord(w) else pendingWord = w
            }
        }
    }

    private fun speakWord(word: String) {
        tts?.speak(word, TextToSpeech.QUEUE_FLUSH, null, word)
    }

    override fun onPause() {
        pendingWord = null
        super.onPause()
        webView.onPause()
        tts?.stop()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onDestroy() {
        tts?.stop()
        tts?.shutdown()
        tts = null
        webView.destroy()
        super.onDestroy()
    }
}
