# Repository Guidelines

## Structure
- `app/src/main/java/com/moviefinder/cast/`:
  - `MainActivity.java`: AppCompat host for Phone and Google TV with bundled UI WebView, JS bridge, deep links, ad/popup filter, and stream catcher overlay.
  - `CastOptionsProvider.java` & `CastController.java`: Google Cast SDK setup, device picker, media loading, subtitles, volume/mute, and live playback state.
  - `DlnaController.java`: Pure-Java UPnP/DLNA SSDP discovery and SOAP AVTransport/RenderingControl playback & volume control.
  - `LocalStreamProxy.java` & `StreamProxyService.java`: Wi-Fi LAN HTTP proxy (HTTP & local files) with HLS lookahead prefetch, segment retry, Referer/CORS forwarding, HLS `.m3u8` rewriting, SRT-to-VTT conversion + timing offset, and lock-screen MediaSession TV remote.
  - `TvSyncServer.java`: Symmetric direct Wi-Fi LAN two-way sync server & peer discovery between Phone and Google TV (TCP 48291 / UDP 48292, no PC or cloud required).
  - `KinoGoClient.java`: Secondary streaming provider (`lv.kinogo.ec` / Collaps embeds) for movies and series, including multi-audio English/Original tracks.
  - `MlLanClient.java`: Optional Wi-Fi LAN client pulling personalized ML recommendations from the PC watcher (`ml/watch_and_serve.py`).
  - `OfflineDownloadManager.java` & `DownloadService.java`: Background offline movie/episode + subtitle downloader with HTTP Range resume and local storage management.
  - `StreamDetector.java`: Video/subtitle URL classifier and ad-domain blocker.
  - `PhonePlayerActivity.java` & `PhonePlaybackService.java`: Fullscreen Media3 ExoPlayer (Phone & TV) with gestures, 2x hold speed, auto-rotation + lock, PiP, live subtitles, unified audio switching, quality, HLS->MP4 fallback, episode controls, and lock-screen MediaSession controls.
- `app/src/main/assets/`: `index.html`, `style.css` (imports `tokens.css`, `components.css`, `screens.css`, `tv.css`), `app.js`, `imdb.js`, `imdb_charts.js`, `rezka.js`, `storage.js`, `mdsync.js`, `i18n.js`, `tv.js`, and `logo-m.png`.
- `ml/`: Local Python ML recommender (`enrich.py`, `train_and_rank.py`, `watch_and_serve.py`, `build_imdb_charts.py`, `start_hidden.vbs`, `install_autostart.ps1`).
- `DESIGN_SYSTEM.md`: Standardized Netflix-inspired tokens (`--nf-*`), UI primitives (`.nf-*`), and screen layout rules.
- `tests/rezka.test.js`: Node unit tests for `rezka.js`, `imdb.js`, `i18n.js`, `mdsync.js`, and `storage.js`.
- `app/src/test/java/com/moviefinder/cast/`: JUnit tests for `LocalStreamProxy`, `KinoGoClient`, `StreamDetector`, `TvSyncServer`, and offline download/media helpers.

## Commands
- `npm run check` runs JS catalog and storage unit tests.
- `.\gradlew.bat testDebugUnitTest assembleDebug lintDebug` runs JVM unit tests, builds the debug APK, and runs Android lint.
- `.\scripts\watch-install.ps1 -Once` installs the debug APK over ADB.
- Always install new builds on both phone and TV without asking first, then copy the APK to `D:\Google Drive\Life OS\Library\Tech\Software\APKs` as `Movie Finder v<version>.apk` and move the older one to the Recycle Bin.

## Rules
- `.github/workflows/update-imdb-charts.yml` commits new IMDb charts to main every Monday; pull before you start.
- IMDb ratings refresh weekly (`imdb.js`, `app.js`). Never mix them with the user's own 1-10 ratings.
- Follow `DESIGN_SYSTEM.md`: compose all UI from `--nf-*` tokens in `tokens.css` and `.nf-*` primitives in `components.css`. Keep primary Play/Download CTAs above the fold on Details.
- Render remote catalog text with `textContent`, never `innerHTML`.
- Keep Gradle caches (`.gradle-home/`) and Android user files (`.android-home/`) inside the repo, git-ignored.
