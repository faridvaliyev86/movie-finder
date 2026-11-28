# Repository Guidelines

## Structure
- `app/src/main/java/com/moviefinder/cast/`:
  - `MainActivity.java`: AppCompat host with bundled UI WebView, embedded site browser overlay, ad/popup filter, and stream catcher bar.
  - `CastOptionsProvider.java` & `CastController.java`: Google Cast SDK setup, device picker, media loading, subtitles, and live playback state.
  - `DlnaController.java`: Pure-Java UPnP/DLNA SSDP discovery and SOAP AVTransport/RenderingControl playback & volume control.
  - `LocalStreamProxy.java` & `StreamProxyService.java`: Wi-Fi LAN HTTP proxy (HTTP & local files) for Referer/CORS forwarding, HLS `.m3u8` rewriting, SRT-to-VTT conversion + timing offset, and lock-screen MediaSession TV remote.
  - `OfflineDownloadManager.java` & `DownloadService.java`: Background offline movie/episode + subtitle downloader with HTTP Range resume and local storage management.
  - `StreamDetector.java`: Video/subtitle URL classifier and ad-domain blocker.
  - `PhonePlayerActivity.java`: Fullscreen Media3 ExoPlayer with gestures, zoom, speed, PiP, live subtitles, audio, quality, HLS->MP4 fallback, and episode controls.
- `app/src/main/assets/`: `index.html`, `style.css`, `app.js`, `imdb.js`, and `rezka.js`.
- `tests/rezka.test.js`: Node unit tests for `rezka.js` and `imdb.js`.
- `app/src/test/java/com/moviefinder/cast/`: JUnit tests for `LocalStreamProxy` and `StreamDetector`.

## Commands
- `npm run check` runs JS catalog tests.
- `.\gradlew.bat testDebugUnitTest assembleDebug lintDebug` runs JVM unit tests, builds the debug APK, and runs Android lint.
- `.\scripts\watch-install.ps1 -Once` installs the debug APK over ADB.

## Rules
- Render remote catalog text with `textContent`, never `innerHTML`.
- Keep Gradle caches (`.gradle-home/`) and Android user files (`.android-home/`) inside the repo, git-ignored.
