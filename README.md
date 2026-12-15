# Movie Finder

Universal Android Phone & Google TV app for discovering movies and series (IMDb catalog + personalized recommendations) and watching on Phone, Google TV, Chromecast, or DLNA TVs with seamless audio/subtitle controls and direct Phone <-> TV sync.

## Features
- **Universal Phone & Google TV UI** - Netflix-style OLED dark/light theme, official IMDb lists, genre rails, personalized **Picked for You** recommendations, **Continue Watching**, **Watch History**, and press-and-hold 1-10 rating menu on both Phone and TV.
- **Unified Streaming Sources** - Automatically resolves HDRezka and KinoGo streams with standardized `Language (Studio)` audio track labels, smart preferred-audio matching, and one-tap switching across sources.
- **Casting & Local Stream Proxy** - Google Cast & DLNA support backed by a foreground LAN stream proxy (`StreamProxyService` + `LocalStreamProxy`) with HLS lookahead buffering, automatic segment retries, Referer/CORS forwarding, SRT-to-WebVTT conversion, and lock-screen controls.
- **Direct Phone <-> TV Sync (No PC Needed)** - Both Phone and Google TV run a lightweight LAN sync server (`TvSyncServer`) that keeps Continue Watching, Watch History, My List, and ratings in sync automatically over Wi-Fi.
- **Native Fullscreen Player & Offline Downloads** - Media3 ExoPlayer with gestures, 2x long-press speed, auto-rotation + orientation lock, automatic Picture-in-Picture, live subtitle styling/timing, and background offline downloads.

## Build and test

Requirements: JDK 17, Android SDK Platform 35 (configured in `local.properties`), and Node.js.

```powershell
npm run check
.\gradlew.bat testDebugUnitTest assembleDebug lintDebug
```

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`.

## Install over Wi-Fi

After pairing Wireless debugging (`adb pair` + `adb connect`):

```powershell
.\scripts\watch-install.ps1 -Once
```
