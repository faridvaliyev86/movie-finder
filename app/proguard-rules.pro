# Keep WebView @JavascriptInterface methods and Cast OptionsProvider for R8 release builds
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep public class com.moviefinder.cast.CastOptionsProvider { *; }
-keep class com.moviefinder.cast.PhonePlayerActivity$* { *; }
-dontwarn com.google.android.gms.cast.**
