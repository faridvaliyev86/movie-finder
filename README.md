# Movie Finder

Movie Finder is an Android app for finding movies and series on `rezka.ag` (or any mirror/site) and casting them straight to Google TV / Chromecast with full remote controls.

## Features
- **Find tab** - Search `rezka.ag` or browse New, Films, Series, Cartoons, and Anime, with recent searches and **Continue watching** resume cards.
- **Built-in WebView stream catcher** - Tap any title (or open the **Web** tab for any site) to pick voiceover/season/episode naturally; the app blocks common ad/popup domains, detects `.m3u8` / `.mp4` streams and `.vtt` / `.srt` subtitles automatically, and lights up a one-tap **Cast** bar.
- **Local HTTP stream proxy** - Runs on your phone's Wi-Fi in a foreground service (`StreamProxyService`) so Chromecast gets the required `Referer`, cookies, CORS headers, HLS playlist rewriting, and SRT-to-WebVTT subtitle conversion even with the screen off.
- **Full TV Remote & Lock-Screen Controls** - Play/pause, seek scrubber, -30s / -10s / +10s / +30s, volume slider + mute + hardware volume keys, subtitle track selector, stop/disconnect, persistent mini-player bar, and Android notification controls.
- **Optional phone playback** - Tap **Phone** on any detected stream or Continue Watching card to watch fullscreen on the phone.

## Build and test

Requirements: JDK 17, Android SDK Platform 35 (shared from `../ebook-finder/tools/android/sdk` via `local.properties`), and Node.js.

```powershell
npm run check
.\gradlew.bat assembleDebug lintDebug
```

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`.

## Install over Wi-Fi

After pairing Wireless debugging (`adb pair` + `adb connect`):

```powershell
.\scripts\watch-install.ps1 -Once
```
