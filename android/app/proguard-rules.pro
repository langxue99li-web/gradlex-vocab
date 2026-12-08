# --- WebView JavaScript 桥：必须保留，否则混淆后 @JavascriptInterface 失效 ---
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.hongbaoshu.words.** { *; }

# 保留行号，便于定位崩溃
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
