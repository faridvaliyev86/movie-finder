package com.moviefinder.cast;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.text.InputType;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends AppCompatActivity {
    private static final int REQUEST_NOTIFICATIONS = 4202;
    public static final String EXTRA_OPEN_REMOTE = "openRemote";
    public static final String EXTRA_ENABLE_ML_SYNC = "enableMlSync";
    public static final String EXTRA_ML_HOST = "mlHost";
    private static final String DEFAULT_UA = LocalStreamProxy.DEFAULT_USER_AGENT;

    private static final String STREAM_SNIFFER_JS =
        "(function(){"
        + "if(window.__mfHooked)return;window.__mfHooked=true;"
        + "function report(u,k){if(typeof u==='string'&&u.indexOf('http')===0&&window.__mfNative){try{window.__mfNative.onMediaUrl(u,k||'video');}catch(e){}}}"
        + "var origFetch=window.fetch;if(origFetch){window.fetch=function(i){try{var u=typeof i==='string'?i:(i&&i.url);report(u,'net');}catch(e){}return origFetch.apply(this,arguments);};}"
        + "var origOpen=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){try{report(u,'net');}catch(e){}return origOpen.apply(this,arguments);};"
        + "function scan(){try{"
        + "document.querySelectorAll('video,source').forEach(function(el){if(el.src)report(el.src,'video');if(el.currentSrc)report(el.currentSrc,'video');});"
        + "document.querySelectorAll('track').forEach(function(tr){if(tr.src)report(tr.src,'sub:'+(tr.label||tr.srclang||'Sub'));});"
        + "}catch(e){}}"
        + "setInterval(scan,1500);scan();"
        + "})();";

    private static final String REZKA_EXTRACT_JS =
        "(function(){"
        + "try{"
        + "var html=document.documentElement?document.documentElement.innerHTML:'';"
        + "var titleText=document.title||'';"
        + "var isChallenge=titleText.indexOf('Проверяем')!==-1||html.indexOf('within.website')!==-1||html.indexOf('cf-browser-verification')!==-1;"
        + "if(isChallenge){window.__mfNative.onRezkaExtract(JSON.stringify({challenge:true,url:location.href}));return;}"
        + "var h1=document.querySelector('h1[itemprop=\"name\"],.b-post__title h1');"
        + "var orig=document.querySelector('.b-post__origtitle');"
        + "var desc=document.querySelector('.b-post__description_text');"
        + "var img=document.querySelector('.b-sidecover img');"
        + "var imdb=document.querySelector('.b-post__info_rates .imdb .bold');"
        + "var kp=document.querySelector('.b-post__info_rates .kp .bold');"
        + "var imdbId='';"
        + "var imdbLink=document.querySelector('.b-post__info_rates .imdb a, a[href*=\"imdb.com/title/tt\"]');"
        + "if(imdbLink){"
        + "  var ih=imdbLink.getAttribute('href')||'';"
        + "  var mid=ih.match(/tt\\d{6,10}/i);"
        + "  if(mid){imdbId=mid[0].toLowerCase();}"
        + "  else{"
        + "    var mh=ih.match(/\\/help\\/([^\\/]+)/);"
        + "    if(mh){try{var dec=atob(decodeURIComponent(mh[1]));var mid2=dec.match(/tt\\d{6,10}/i);if(mid2)imdbId=mid2[0].toLowerCase();}catch(e){}}"
        + "  }"
        + "}"
        + "var idEl=document.querySelector('#send-video-issue,[data-id]');"
        + "var id=idEl?idEl.getAttribute('data-id'):'';"
        + "if(!id){var mId=location.pathname.match(/\\/(\\d+)-/);if(mId)id=mId[1];}"
        + "var translators=[];"
        + "document.querySelectorAll('#translators-list [data-translator_id]').forEach(function(el){"
        + "  var p=el.parentElement;"
        + "  translators.push({"
        + "    id:el.getAttribute('data-translator_id')||'',"
        + "    name:(el.textContent||'').trim(),"
        + "    active:el.classList.contains('active')||!!(p&&p.classList.contains('active')),"
        + "    camrip:el.getAttribute('data-camrip')||'0',"
        + "    ads:el.getAttribute('data-ads')||'0',"
        + "    director:el.getAttribute('data-director')||'0',"
        + "    premium:(el.innerHTML&&/prem/i.test(el.innerHTML))||/prem/i.test(el.className||'')||!!(p&&/prem/i.test(p.className||''))"
        + "  });"
        + "});"
        + "var seasons=[];"
        + "document.querySelectorAll('#simple-seasons-tabs .b-simple_season__item').forEach(function(el){"
        + "  seasons.push({id:el.getAttribute('data-tab_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});"
        + "});"
        + "var episodes=[];"
        + "document.querySelectorAll('#simple-episodes-tabs .b-simple_episode__item').forEach(function(el){"
        + "  episodes.push({season:el.getAttribute('data-season_id')||'',episode:el.getAttribute('data-episode_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});"
        + "});"
        + "var isSeries=seasons.length>0||episodes.length>0||html.indexOf('initCDNSeriesEvents')!==-1;"
        + "var rawStreams='';var rawSubtitles='';var defTransId='';"
        + "if(window.CDNPlayerInfo){rawStreams=CDNPlayerInfo.streams||'';rawSubtitles=CDNPlayerInfo.subtitle||'';}"
        + "var scripts=document.querySelectorAll('script');"
        + "for(var i=0;i<scripts.length;i++){"
        + "  var st=scripts[i].textContent||'';"
        + "  var mi=st.match(/initCDN(?:Movies|Series)Events\\s*\\(\\s*(\\d+)\\s*,\\s*(\\d+)/);"
        + "  if(mi){if(!id)id=mi[1];defTransId=mi[2];}"
        + "  if(!rawStreams){var ms=st.match(/\"streams\"\\s*:\\s*\"([^\"]+)\"/);if(ms)rawStreams=ms[1].replace(/\\\\\\//g,'/');}"
        + "  if(!rawSubtitles){var msub=st.match(/\"subtitle\"\\s*:\\s*\"([^\"]+)\"/);if(msub)rawSubtitles=msub[1].replace(/\\\\\\//g,'/');}"
        + "}"
        + "if(translators.length===0&&defTransId){translators.push({id:defTransId,name:'Default',active:true,camrip:'0',ads:'0',director:'0'});}"
        + "var infoLines=[];"
        + "document.querySelectorAll('.b-post__info tr').forEach(function(tr){"
        + "  var tds=tr.querySelectorAll('td');if(tds.length>=2){"
        + "    var k=(tds[0].textContent||'').trim();var v=(tds[1].textContent||'').replace(/\\s+/g,' ').trim();"
        + "    if(/Год|Страна|Жанр|Время|Режиссер/i.test(k)&&v)infoLines.push(v);"
        + "  }"
        + "});"
        + "var ratingParts=[];"
        + "if(imdb&&imdb.textContent)ratingParts.push('IMDb '+imdb.textContent.trim());"
        + "if(kp&&kp.textContent)ratingParts.push('KP '+kp.textContent.trim());"
        + "window.__mfNative.onRezkaExtract(JSON.stringify({"
        + "  challenge:false,"
        + "  id:id,"
        + "  imdbId:imdbId,"
        + "  url:location.href,"
        + "  title:h1?(h1.textContent||'').trim():titleText,"
        + "  origTitle:orig?(orig.textContent||'').trim():'',"
        + "  posterUrl:img?(img.src||''):'',"
        + "  description:desc?(desc.textContent||'').trim():'',"
        + "  rating:ratingParts.join(' · '),"
        + "  meta:infoLines.slice(0,4).join(' · '),"
        + "  isSeries:isSeries,"
        + "  translators:translators,"
        + "  seasons:seasons,"
        + "  episodes:episodes,"
        + "  rawStreams:rawStreams,"
        + "  rawSubtitles:rawSubtitles"
        + "}));"
        + "}catch(e){window.__mfNative.onRezkaExtract(JSON.stringify({error:String(e)}));}"
        + "})();";

    private final ExecutorService workers = Executors.newFixedThreadPool(6);
    private final ExecutorService probeWorkers = Executors.newFixedThreadPool(10);
    private final ExecutorService mdSyncExecutor = Executors.newSingleThreadExecutor();
    private final java.util.concurrent.atomic.AtomicBoolean seedImportConsumed = new java.util.concurrent.atomic.AtomicBoolean(false);
    private final java.util.Set<String> pendingRezkaAjaxIds = java.util.concurrent.ConcurrentHashMap.newKeySet();
    private final Map<String, StreamDetector.DetectedStream> detectedStreams = new LinkedHashMap<>();
    private final Map<String, String> detectedSubtitles = new LinkedHashMap<>();

    private CastController castController;
    private DlnaController dlnaController;
    private OfflineDownloadManager downloadManager;
    private TvSyncServer tvSyncServer;
    private boolean isTvDevice = false;
    private ActivityResultLauncher<Intent> phonePlayerLauncher;
    private ActivityResultLauncher<String> exportBackupLauncher;
    private ActivityResultLauncher<String[]> importBackupLauncher;
    private ActivityResultLauncher<Intent> pickMdSyncLauncher;
    private ActivityResultLauncher<Intent> voiceSearchLauncher;
    private static final String MD_SYNC_PREFS = "mf_md_sync";
    private static final String KEY_MD_URI = "uri";
    private static final String KEY_MD_NAME = "name";
    private static final String KEY_MD_WRITABLE = "writable";
    private String pendingBackupPayload = "";
    private String pendingPeerSyncPayload = "";
    private String pendingTvHandoffMovieJson = "";
    private String pendingTvHandoffQuery = "";
    private String pendingDeepLinkImdbId = "";
    private boolean pendingOpenRemote = false;
    private boolean pendingEnableMlSync = false;
    private String pendingMlHost = "";
    private long lastBgCastStateEmitMs = 0L;
    private boolean lastBgCastConnected = false;
    private boolean tvEnterDown = false;
    private boolean tvEnterLongPressed = false;
    private boolean tvKeyInFlight = false;
    private String pendingTvDir = null;
    private long pendingTvDirAtMs = 0L;
    private long lastTvDpadAtMs = 0L;
    private final android.os.Handler tvKeyHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable tvKeyWatchdogRunnable = () -> {
        tvKeyInFlight = false;
        drainPendingTvDir();
    };
    private final Runnable tvEnterLongPressRunnable = new Runnable() {
        @Override
        public void run() {
            if (!tvEnterDown || isDestroyed() || activityStopped
                || (siteContainer != null && siteContainer.getVisibility() == View.VISIBLE)) return;
            tvEnterLongPressed = true;
            pendingTvDir = null;
            if (MainActivity.this.uiWebView != null) {
                MainActivity.this.uiWebView.evaluateJavascript("window.__tvKey && window.__tvKey('longpress')", null);
            }
        }
    };

    private void dispatchTvDirToJs(String dir) {
        if (uiWebView == null || isDestroyed() || activityStopped) return;
        if (tvKeyInFlight) {
            pendingTvDir = dir;
            pendingTvDirAtMs = android.os.SystemClock.uptimeMillis();
            return;
        }
        tvKeyInFlight = true;
        tvKeyHandler.removeCallbacks(tvKeyWatchdogRunnable);
        tvKeyHandler.postDelayed(tvKeyWatchdogRunnable, 450L);
        uiWebView.evaluateJavascript(
            "window.__tvKey && window.__tvKey(" + JSONObject.quote(dir) + ")",
            value -> {
                tvKeyHandler.removeCallbacks(tvKeyWatchdogRunnable);
                tvKeyInFlight = false;
                drainPendingTvDir();
            }
        );
    }

    private void drainPendingTvDir() {
        String next = pendingTvDir;
        long atMs = pendingTvDirAtMs;
        pendingTvDir = null;
        if (next == null || isDestroyed() || activityStopped) return;
        if (android.os.SystemClock.uptimeMillis() - atMs > 350L) return;
        dispatchTvDirToJs(next);
    }
    private boolean uiReady = false;
    private boolean activityStopped = false;
    private Boolean lastCastBtnConnected = null;
    private View rootView;
    private String currentThemeMode = "auto";
    private volatile String currentAppLang = "en";
    private WebView uiWebView;
    private WebView siteWebView;
    private LinearLayout siteContainer;
    private EditText urlInput;
    private ProgressBar siteProgress;
    private TextView siteCastStatusBtn;
    private LinearLayout streamBar;
    private TextView streamSummaryText;
    private Button castNowBtn;
    private Button phonePlayBtn;
    private Button qualityPickerBtn;

    private String currentSiteTitle = "";
    private String currentSitePoster = "";
    private String currentSiteUrl = "";
    private String selectedStreamUrl = "";
    private volatile boolean useProxyForCast = true;
    private volatile double nextCastDurationSec = 0.0;
    private String pendingExtractReqId = null;
    private boolean extractAutoHid = false;
    private final android.os.Handler extractHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable pendingChallengeRevealTask = null;
    private CastController.PendingCastRequest pendingUnifiedCast = null;
    private AlertDialog activeTvChooserDialog = null;
    private AlertDialog activeQualityDialog = null;

    @SuppressLint({"SetJavaScriptEnabled", "SourceLockedOrientationActivity"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        isTvDevice = detectTvDevice();
        setVolumeControlStream(android.media.AudioManager.STREAM_MUSIC);
        setRequestedOrientation(isTvDevice
            ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        if (!isTvDevice) {
            requestNotificationPermission();
        }

        FrameLayout root = new FrameLayout(this);
        rootView = root;
        root.setBackgroundColor((isTvDevice || isSystemNightMode()) ? Color.BLACK : Color.parseColor("#F6F6F7"));
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            // targetSdk 35 forces edge-to-edge: the window no longer resizes for the keyboard, so pad
            // for the IME and the camera cutout ourselves or bottom inputs end up under the keyboard.
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return windowInsets;
        });

        phonePlayerLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> handlePhonePlayerResult(result.getData())
        );

        PhonePlayerActivity.setStreamSwitchListener((reqId, action, payloadJson) -> runOnUiThread(() -> {
            if (uiWebView != null) {
                uiWebView.evaluateJavascript(
                    "window.__seamlessPlayerSwitch && window.__seamlessPlayerSwitch("
                        + JSONObject.quote(reqId) + "," + JSONObject.quote(action) + "," + JSONObject.quote(payloadJson) + ")",
                    null
                );
            }
        }));

        exportBackupLauncher = registerForActivityResult(
            new ActivityResultContracts.CreateDocument("application/json"),
            uri -> {
                String payload = pendingBackupPayload;
                pendingBackupPayload = "";
                if (uri == null || payload.isEmpty()) return;
                workers.execute(() -> {
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                        if (os != null) {
                            os.write(payload.getBytes(StandardCharsets.UTF_8));
                            os.flush();
                            emitEventToUi("info", "Backup saved successfully.");
                        }
                    } catch (Exception e) {
                        emitEventToUi("error", "Backup export failed: " + e.getMessage());
                    }
                });
            }
        );

        importBackupLauncher = registerForActivityResult(
            new ActivityResultContracts.OpenDocument(),
            uri -> {
                if (uri == null) return;
                workers.execute(() -> {
                    try (InputStream is = getContentResolver().openInputStream(uri)) {
                        if (is == null) return;
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        byte[] chunk = new byte[8192];
                        int n;
                        int total = 0;
                        while ((n = is.read(chunk)) != -1) {
                            total += n;
                            if (total > 5 * 1024 * 1024) break;
                            buf.write(chunk, 0, n);
                        }
                        String json = buf.toString(StandardCharsets.UTF_8.name());
                        runOnUiThread(() -> {
                            if (uiWebView != null) {
                                uiWebView.evaluateJavascript(
                                    "window.__onBackupImported && window.__onBackupImported(" + JSONObject.quote(json) + ")",
                                    null
                                );
                            }
                        });
                    } catch (Exception e) {
                        emitEventToUi("error", "Backup import failed: " + e.getMessage());
                    }
                });
            }
        );

        pickMdSyncLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                Intent data = result.getData();
                if (result.getResultCode() != RESULT_OK || data == null || data.getData() == null) return;
                Uri uri = data.getData();
                boolean writeGrantOk = false;
                try {
                    getContentResolver().takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    );
                    writeGrantOk = true;
                } catch (Exception ignored) {
                    try {
                        getContentResolver().takePersistableUriPermission(
                            uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                        );
                    } catch (Exception ignored2) {}
                }
                final boolean finalWriteGrant = writeGrantOk;
                mdSyncExecutor.execute(() -> {
                    SharedPreferences sp = getSharedPreferences(MD_SYNC_PREFS, MODE_PRIVATE);
                    String prevUri = sp.getString(KEY_MD_URI, "");
                    if (prevUri != null && !prevUri.isEmpty() && !prevUri.equals(uri.toString())) {
                        try {
                            getContentResolver().releasePersistableUriPermission(
                                Uri.parse(prevUri),
                                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            );
                        } catch (Exception ignored) {}
                    }
                    String name = queryDocumentDisplayName(uri);
                    boolean writable = finalWriteGrant && queryDocumentSupportsWrite(uri);
                    sp.edit()
                        .putString(KEY_MD_URI, uri.toString())
                        .putString(KEY_MD_NAME, name)
                        .putBoolean(KEY_MD_WRITABLE, writable)
                        .apply();
                    String infoJson = buildMdSyncInfoJson();
                    runOnUiThread(() -> {
                        if (uiWebView != null && !isDestroyed()) {
                            uiWebView.evaluateJavascript(
                                "window.__onMdFilePicked && window.__onMdFilePicked(" + JSONObject.quote(infoJson) + ")",
                                null
                            );
                        }
                    });
                });
            }
        );

        voiceSearchLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                Intent data = result.getData();
                if (result.getResultCode() != RESULT_OK || data == null) return;
                ArrayList<String> matches = data.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
                if (matches != null && !matches.isEmpty() && matches.get(0) != null && !matches.get(0).trim().isEmpty()) {
                    String spoken = matches.get(0).trim();
                    runOnUiThread(() -> {
                        if (uiWebView != null && !isDestroyed()) {
                            uiWebView.evaluateJavascript(
                                "window.__onVoiceSearchResult && window.__onVoiceSearchResult(" + JSONObject.quote(spoken) + ")",
                                null
                            );
                        }
                    });
                }
            }
        );

        uiWebView = createUiWebView();
        root.addView(uiWebView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        siteContainer = createSiteBrowserOverlay();
        siteContainer.setVisibility(View.GONE);
        if (siteWebView != null) siteWebView.onPause();
        root.addView(siteContainer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);

        CastController.StateListener castStateListener = new CastController.StateListener() {
            @Override
            public void onStateChanged(JSONObject state) {
                if (!state.optBoolean("connected", false) && dlnaController != null && dlnaController.isConnected()) {
                    return;
                }
                emitStateToUi(state);
            }

            @Override
            public void onCastEvent(String type, String message) {
                emitEventToUi(type, message);
            }
        };

        CastController.StateListener dlnaStateListener = new CastController.StateListener() {
            @Override
            public void onStateChanged(JSONObject state) {
                if (!state.optBoolean("connected", false) && castController != null && castController.isConnected()) {
                    return;
                }
                emitStateToUi(state);
            }

            @Override
            public void onCastEvent(String type, String message) {
                emitEventToUi(type, message);
            }
        };

        if (!isTvDevice) {
            castController = new CastController(this, castStateListener);
            dlnaController = new DlnaController(this, dlnaStateListener);
        }
        downloadManager = OfflineDownloadManager.getInstance(this);
        downloadManager.setListener(this::emitDownloadsToUi);

        tvSyncServer = new TvSyncServer(this, new TvSyncServer.SyncListener() {
            @Override
            public void onSyncPayload(String jsonPayload) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    if (uiReady && uiWebView != null) {
                        uiWebView.evaluateJavascript(
                            "window.__onPeerLibrarySynced && window.__onPeerLibrarySynced(" + JSONObject.quote(jsonPayload) + ")",
                            null
                        );
                    } else {
                        pendingPeerSyncPayload = jsonPayload != null ? jsonPayload : "";
                    }
                });
            }

            @Override
            public void onOpenMovie(String movieJson) {
                if (!isTvDevice) return;
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    if (exitConfirmDialog != null) {
                        try { exitConfirmDialog.dismiss(); } catch (Exception ignored) {}
                        exitConfirmDialog = null;
                    }
                    if (siteContainer != null && siteContainer.getVisibility() == View.VISIBLE) {
                        closeSiteOverlay(false);
                    }
                    PhonePlayerActivity.closeIfActive();
                    try {
                        Intent bringFront = new Intent(MainActivity.this, MainActivity.class);
                        bringFront.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                        startActivity(bringFront);
                    } catch (Exception ignored) {}
                    if (uiReady && uiWebView != null) {
                        uiWebView.postDelayed(() -> {
                            if (!isDestroyed() && uiWebView != null) {
                                uiWebView.evaluateJavascript(
                                    "window.__openTvHandoff && window.__openTvHandoff(" + JSONObject.quote(movieJson) + ")",
                                    null
                                );
                            }
                        }, 180L);
                    } else {
                        pendingTvHandoffMovieJson = movieJson != null ? movieJson : "";
                    }
                });
            }

            @Override
            public void onSearchQuery(String queryText) {
                if (!isTvDevice) return;
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    if (exitConfirmDialog != null) {
                        try { exitConfirmDialog.dismiss(); } catch (Exception ignored) {}
                        exitConfirmDialog = null;
                    }
                    if (siteContainer != null && siteContainer.getVisibility() == View.VISIBLE) {
                        closeSiteOverlay(false);
                    }
                    PhonePlayerActivity.closeIfActive();
                    try {
                        Intent bringFront = new Intent(MainActivity.this, MainActivity.class);
                        bringFront.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                        startActivity(bringFront);
                    } catch (Exception ignored) {}
                    if (uiReady && uiWebView != null) {
                        uiWebView.postDelayed(() -> {
                            if (!isDestroyed() && uiWebView != null) {
                                uiWebView.evaluateJavascript(
                                    "window.__onVoiceSearchResult && window.__onVoiceSearchResult(" + JSONObject.quote(queryText) + ")",
                                    null
                                );
                            }
                        }, 180L);
                    } else {
                        pendingTvHandoffQuery = queryText != null ? queryText : "";
                    }
                });
            }
        }, isTvDevice);
        tvSyncServer.start();

        if (!isTvDevice) StreamProxyService.setRemoteActionHandler(new StreamProxyService.RemoteActionHandler() {
            @Override
            public void onTogglePlayPause() {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.togglePlayPause();
                else if (castController != null) castController.togglePlayPause();
            }

            @Override
            public void onSeekBy(double deltaSec) {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.seekBy(deltaSec);
                else if (castController != null) castController.seekBy(deltaSec);
            }

            @Override
            public void onSeekTo(double sec) {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.seekTo(sec);
                else if (castController != null) castController.seekTo(sec);
            }

            @Override
            public void onStop() {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.stopPlayback();
                else if (castController != null) castController.stopPlayback();
                StreamProxyService.clearGraceAndStop(MainActivity.this);
            }

            @Override
            public void onNextEpisode() {
                runOnUiThread(() -> {
                    if (uiWebView != null) {
                        uiWebView.evaluateJavascript("window.__remoteNextEpisode && window.__remoteNextEpisode()", null);
                    }
                });
            }

            @Override
            public void onAdjustVolume(double delta) {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.adjustVolume(delta);
                else if (castController != null) castController.adjustVolume(delta);
            }

            @Override
            public void onSetVolume(double level) {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.setVolume(level);
                else if (castController != null) castController.setVolume(level);
            }

            @Override
            public void onToggleMute() {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.toggleMute();
                else if (castController != null) castController.toggleMute();
            }
        });

        handleIncomingIntent(getIntent());
        uiWebView.loadUrl(isTvDevice ? "file:///android_asset/index.html?tv=1" : "file:///android_asset/index.html");

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (siteContainer != null && siteContainer.getVisibility() == View.VISIBLE) {
                    if (siteWebView != null && siteWebView.canGoBack()) {
                        siteWebView.goBack();
                        return;
                    }
                    closeSiteOverlay(false);
                    return;
                }
                if (uiWebView != null) {
                    uiWebView.evaluateJavascript("window.__handleBack ? window.__handleBack() : false", value -> {
                        if (!"true".equals(value)) {
                            if (isTvDevice) {
                                confirmExitTvApp();
                            } else {
                                finish();
                            }
                        }
                    });
                } else {
                    if (isTvDevice) confirmExitTvApp();
                    else finish();
                }
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra(EXTRA_ENABLE_ML_SYNC, false)) {
            String hostExtra = intent.getStringExtra(EXTRA_ML_HOST);
            String safeHost = (hostExtra != null && TvSyncServer.isPrivateLanHost(hostExtra.trim()))
                ? hostExtra.trim() : "";
            if (!safeHost.isEmpty()) {
                MlLanClient.saveHost(this, safeHost, "");
            }
            if (uiReady && uiWebView != null) {
                final String h = safeHost;
                runOnUiThread(() -> uiWebView.evaluateJavascript(
                    "window.__enableMlSyncFromIntent && window.__enableMlSyncFromIntent(" + JSONObject.quote(h) + ")",
                    null
                ));
            } else {
                pendingEnableMlSync = true;
                pendingMlHost = safeHost;
            }
        }
        if (intent.getBooleanExtra(EXTRA_OPEN_REMOTE, false)) {
            if (uiReady && uiWebView != null) {
                runOnUiThread(() -> uiWebView.evaluateJavascript("window.__openRemoteTab && window.__openRemoteTab()", null));
            } else {
                pendingOpenRemote = true;
            }
            return;
        }
        if (intent.getData() == null) return;
        String raw = intent.getData().toString();
        Matcher m = Pattern.compile("(tt\\d{5,})", Pattern.CASE_INSENSITIVE).matcher(raw);
        if (m.find()) {
            String imdbId = m.group(1).toLowerCase(java.util.Locale.ROOT);
            if (uiReady && uiWebView != null) {
                runOnUiThread(() -> uiWebView.evaluateJavascript(
                    "window.__openImdbDeepLink && window.__openImdbDeepLink(" + JSONObject.quote(imdbId) + ")",
                    null
                ));
            } else {
                pendingDeepLinkImdbId = imdbId;
            }
        }
    }

    private AlertDialog exitConfirmDialog = null;

    private void confirmExitTvApp() {
        if (isFinishing() || isDestroyed()) return;
        if (exitConfirmDialog != null && exitConfirmDialog.isShowing()) return;
        boolean ru = "ru".equalsIgnoreCase(currentAppLang);
        AlertDialog dialog = new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle(ru ? "Выйти из Movie Finder?" : "Exit Movie Finder?")
            .setMessage(ru ? "Закрыть приложение?" : "Are you sure you want to close the app?")
            .setPositiveButton(ru ? "Остаться" : "Stay", null)
            .setNegativeButton(ru ? "Выйти" : "Exit", (d, w) -> finish())
            .setOnDismissListener(d -> {
                if (exitConfirmDialog == d) exitConfirmDialog = null;
            })
            .create();
        dialog.setOnShowListener(d -> {
            Button stayBtn = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            if (stayBtn != null) stayBtn.requestFocus();
        });
        exitConfirmDialog = dialog;
        try {
            dialog.show();
        } catch (Exception e) {
            exitConfirmDialog = null;
        }
    }

    private boolean detectTvDevice() {
        try {
            android.app.UiModeManager umm = (android.app.UiModeManager) getSystemService(UI_MODE_SERVICE);
            if (umm != null && umm.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        } catch (Exception ignored) {}
        try {
            return getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
        } catch (Exception ignored) {}
        return false;
    }

    private boolean isSystemNightMode() {
        int mask = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return mask != Configuration.UI_MODE_NIGHT_NO;
    }

    private void applyNativeTheme(String mode) {
        String clean = "light".equals(mode) ? "light" : ("dark".equals(mode) ? "dark" : "auto");
        currentThemeMode = clean;
        boolean isDark = isTvDevice || "dark".equals(clean) || ("auto".equals(clean) && isSystemNightMode());
        int bgColor = isDark ? Color.BLACK : Color.parseColor("#F6F6F7");
        int navColor = isDark ? Color.parseColor("#121212") : Color.WHITE;
        if (rootView != null) rootView.setBackgroundColor(bgColor);
        if (uiWebView != null) uiWebView.setBackgroundColor(bgColor);
        try {
            getWindow().setStatusBarColor(bgColor);
            getWindow().setNavigationBarColor(navColor);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
                getWindow(), getWindow().getDecorView()
            );
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!isDark);
                controller.setAppearanceLightNavigationBars(!isDark);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        boolean isDark = (newConfig.uiMode & Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_NO;
        if ("auto".equals(currentThemeMode)) {
            applyNativeTheme("auto");
        }
        if (uiReady && uiWebView != null) {
            uiWebView.evaluateJavascript(
                "window.__onSystemThemeChanged && window.__onSystemThemeChanged(" + isDark + ")", null
            );
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if ("auto".equals(currentThemeMode)) applyNativeTheme("auto");
        if (castController != null) castController.onResume();
        if (uiReady && uiWebView != null) {
            uiWebView.evaluateJavascript("window.__onAppResumed && window.__onAppResumed()", null);
        }
    }

    @Override
    protected void onPause() {
        tvKeyHandler.removeCallbacks(tvEnterLongPressRunnable);
        tvKeyHandler.removeCallbacks(tvKeyWatchdogRunnable);
        tvEnterDown = false;
        tvEnterLongPressed = false;
        tvKeyInFlight = false;
        pendingTvDir = null;
        if (castController != null) castController.onPause();
        super.onPause();
    }

    @Override
    protected void onStart() {
        super.onStart();
        activityStopped = false;
        if (tvSyncServer != null && !isTvDevice) tvSyncServer.setDiscoveryLockHeld(true);
        if (castController != null) castController.setActivityVisible(true);
        if (uiReady && uiWebView != null) {
            uiWebView.evaluateJavascript("window.__onAppVisibility && window.__onAppVisibility(true)", null);
        }
    }

    @Override
    protected void onStop() {
        activityStopped = true;
        if (tvSyncServer != null && !isTvDevice) tvSyncServer.setDiscoveryLockHeld(false);
        if (castController != null) castController.setActivityVisible(false);
        if (uiReady && uiWebView != null) {
            uiWebView.evaluateJavascript("window.__onAppVisibility && window.__onAppVisibility(false)", null);
        }
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        for (String ajaxId : new ArrayList<>(pendingRezkaAjaxIds)) {
            pendingRezkaAjaxIds.remove(ajaxId);
        }
        PhonePlayerActivity.setStreamSwitchListener(null);
        StreamProxyService.setRemoteActionHandler(null);
        if (downloadManager != null) downloadManager.setListener(null);
        extractHandler.removeCallbacksAndMessages(null);
        tvKeyHandler.removeCallbacksAndMessages(null);
        if (activeTvChooserDialog != null) {
            try { activeTvChooserDialog.dismiss(); } catch (Exception ignored) {}
            activeTvChooserDialog = null;
        }
        if (activeQualityDialog != null) {
            try { activeQualityDialog.dismiss(); } catch (Exception ignored) {}
            activeQualityDialog = null;
        }
        if (exitConfirmDialog != null) {
            try { exitConfirmDialog.dismiss(); } catch (Exception ignored) {}
            exitConfirmDialog = null;
        }
        if (castController != null) castController.onDestroy();
        if (dlnaController != null) dlnaController.onDestroy();
        if (tvSyncServer != null) tvSyncServer.stop();
        if (isFinishing()) {
            StreamProxyService.stop(this);
        }
        destroyWebViewSafely(siteWebView, "__mfNative");
        siteWebView = null;
        destroyWebViewSafely(uiWebView, "MovieFinderNative");
        uiWebView = null;
        workers.shutdownNow();
        probeWorkers.shutdownNow();
        mdSyncExecutor.shutdownNow();
        super.onDestroy();
    }

    private static void destroyWebViewSafely(WebView wv, String jsInterfaceName) {
        if (wv == null) return;
        try {
            wv.stopLoading();
            if (jsInterfaceName != null) wv.removeJavascriptInterface(jsInterfaceName);
            wv.loadUrl("about:blank");
            if (wv.getParent() instanceof android.view.ViewGroup) {
                ((android.view.ViewGroup) wv.getParent()).removeView(wv);
            }
            wv.destroy();
        } catch (Exception ignored) {
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int action = event.getAction();
        if ((action == KeyEvent.ACTION_DOWN || action == KeyEvent.ACTION_UP) && isTvDevice && uiWebView != null
            && (siteContainer == null || siteContainer.getVisibility() != View.VISIBLE)) {
            int code = event.getKeyCode();
            String dir = null;
            if (code == KeyEvent.KEYCODE_DPAD_UP) dir = "up";
            else if (code == KeyEvent.KEYCODE_DPAD_DOWN) dir = "down";
            else if (code == KeyEvent.KEYCODE_DPAD_LEFT) dir = "left";
            else if (code == KeyEvent.KEYCODE_DPAD_RIGHT) dir = "right";
            if (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
                if (action == KeyEvent.ACTION_DOWN) {
                    if (event.getRepeatCount() == 0) {
                        tvEnterDown = true;
                        tvEnterLongPressed = false;
                        tvKeyHandler.removeCallbacks(tvEnterLongPressRunnable);
                        tvKeyHandler.postDelayed(tvEnterLongPressRunnable, 480L);
                    }
                } else if (action == KeyEvent.ACTION_UP) {
                    tvKeyHandler.removeCallbacks(tvEnterLongPressRunnable);
                    boolean fireClick = tvEnterDown && !tvEnterLongPressed;
                    tvEnterDown = false;
                    tvEnterLongPressed = false;
                    if (fireClick) {
                        pendingTvDir = null;
                        uiWebView.evaluateJavascript("window.__tvKey && window.__tvKey('enter')", null);
                    }
                }
                return true;
            }
            if (dir != null) {
                if (action == KeyEvent.ACTION_DOWN) {
                    tvKeyHandler.removeCallbacks(tvEnterLongPressRunnable);
                    tvEnterDown = false;
                    tvEnterLongPressed = false;
                    long now = android.os.SystemClock.uptimeMillis();
                    if (event.getRepeatCount() > 0 && (now - lastTvDpadAtMs) < 105L) {
                        return true;
                    }
                    lastTvDpadAtMs = now;
                    dispatchTvDirToJs(dir);
                }
                return true;
            }
        }
        if (!isTvDevice && (action == KeyEvent.ACTION_DOWN || action == KeyEvent.ACTION_UP)) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN) {
                boolean dlnaActive = dlnaController != null && dlnaController.isConnected();
                boolean castActive = !dlnaActive && castController != null && castController.isConnected();
                if (dlnaActive || castActive) {
                    if (action == KeyEvent.ACTION_DOWN) {
                        double delta = code == KeyEvent.KEYCODE_VOLUME_UP ? 0.06 : -0.06;
                        if (dlnaActive) dlnaController.adjustVolume(delta);
                        else castController.adjustVolume(delta);
                    }
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void handlePhonePlayerResult(Intent data) {
        if (data == null) return;
        String action = data.getStringExtra(PhonePlayerActivity.RESULT_ACTION);
        double posSec = data.getDoubleExtra(PhonePlayerActivity.RESULT_POSITION_SEC, 0.0);
        double durSec = data.getDoubleExtra(PhonePlayerActivity.RESULT_DURATION_SEC, 0.0);
        String mediaKey = data.getStringExtra(PhonePlayerActivity.RESULT_MEDIA_KEY);
        int qIdx = data.getIntExtra(PhonePlayerActivity.RESULT_QUALITY_INDEX, 0);
        String trId = data.getStringExtra(PhonePlayerActivity.RESULT_TRANSLATOR_ID);
        int subIdx = data.getIntExtra(PhonePlayerActivity.RESULT_SUBTITLE_INDEX, -1);
        int subOffsetMs = data.getIntExtra(PhonePlayerActivity.RESULT_SUBTITLE_OFFSET_MS, 0);
        String addedSubJson = data.getStringExtra(PhonePlayerActivity.RESULT_ADDED_SUB_JSON);
        boolean completed = data.getBooleanExtra(PhonePlayerActivity.RESULT_COMPLETED, false);
        if (action != null && uiWebView != null) {
            try {
                JSONObject payload = new JSONObject();
                payload.put("positionSec", posSec);
                payload.put("durationSec", durSec);
                payload.put("mediaKey", mediaKey == null ? "" : mediaKey);
                payload.put("index", qIdx);
                payload.put("translatorId", trId == null ? "" : trId);
                payload.put("subtitleIndex", subIdx);
                payload.put("subtitleOffsetMs", subOffsetMs);
                payload.put("addedSubJson", addedSubJson == null ? "" : addedSubJson);
                payload.put("completed", completed);
                String resImdb = data.getStringExtra(PhonePlayerActivity.RESULT_IMDB_ID);
                String resTitle = data.getStringExtra(PhonePlayerActivity.RESULT_TITLE);
                String failedUrl = data.getStringExtra(PhonePlayerActivity.RESULT_FAILED_URL);
                payload.put("imdbId", resImdb == null ? "" : resImdb);
                payload.put("title", resTitle == null ? "" : resTitle);
                payload.put("failedUrl", failedUrl == null ? "" : failedUrl);
                uiWebView.evaluateJavascript(
                    "window.__phonePlayerAction && window.__phonePlayerAction("
                        + JSONObject.quote(action) + "," + JSONObject.quote(payload.toString()) + ")",
                    null
                );
            } catch (Exception ignored) {
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView createUiWebView() {
        WebView wv = new WebView(this);
        wv.setBackgroundColor((isTvDevice || isSystemNightMode()) ? Color.BLACK : Color.parseColor("#F6F6F7"));
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setGeolocationEnabled(false);
        wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("file".equals(uri.getScheme()) && "/android_asset/index.html".equals(uri.getPath())) {
                    return false;
                }
                openSiteOverlay(uri.toString(), "", "");
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                uiReady = true;
                if (pendingOpenRemote) {
                    pendingOpenRemote = false;
                    view.postDelayed(() -> view.evaluateJavascript(
                        "window.__openRemoteTab && window.__openRemoteTab()", null
                    ), 250L);
                }
                if (pendingEnableMlSync) {
                    pendingEnableMlSync = false;
                    final String h = pendingMlHost;
                    pendingMlHost = "";
                    view.postDelayed(() -> view.evaluateJavascript(
                        "window.__enableMlSyncFromIntent && window.__enableMlSyncFromIntent(" + JSONObject.quote(h) + ")",
                        null
                    ), 350L);
                }
                if (!pendingDeepLinkImdbId.isEmpty()) {
                    String id = pendingDeepLinkImdbId;
                    pendingDeepLinkImdbId = "";
                    view.postDelayed(() -> view.evaluateJavascript(
                        "window.__openImdbDeepLink && window.__openImdbDeepLink(" + JSONObject.quote(id) + ")",
                        null
                    ), 300L);
                }
                if (!pendingPeerSyncPayload.isEmpty()) {
                    String payload = pendingPeerSyncPayload;
                    pendingPeerSyncPayload = "";
                    view.postDelayed(() -> view.evaluateJavascript(
                        "window.__onPeerLibrarySynced && window.__onPeerLibrarySynced(" + JSONObject.quote(payload) + ")",
                        null
                    ), 400L);
                }
                if (!pendingTvHandoffMovieJson.isEmpty()) {
                    String mJson = pendingTvHandoffMovieJson;
                    pendingTvHandoffMovieJson = "";
                    view.postDelayed(() -> view.evaluateJavascript(
                        "window.__openTvHandoff && window.__openTvHandoff(" + JSONObject.quote(mJson) + ")",
                        null
                    ), 500L);
                }
                if (!pendingTvHandoffQuery.isEmpty()) {
                    String qText = pendingTvHandoffQuery;
                    pendingTvHandoffQuery = "";
                    view.postDelayed(() -> view.evaluateJavascript(
                        "window.__onVoiceSearchResult && window.__onVoiceSearchResult(" + JSONObject.quote(qText) + ")",
                        null
                    ), 500L);
                }
                consumePendingSeedImport(view);
            }
        });
        wv.addJavascriptInterface(new UiBridge(), "MovieFinderNative");
        return wv;
    }

    private void consumePendingSeedImport(WebView view) {
        File seedFile = new File(getFilesDir(), "pending_seed_import.json");
        if (!seedFile.exists() || !seedFile.isFile()) return;
        if (!seedImportConsumed.compareAndSet(false, true)) return;
        workers.execute(() -> {
            try (InputStream is = new FileInputStream(seedFile)) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                int total = 0;
                while ((n = is.read(chunk)) != -1) {
                    total += n;
                    if (total > 5 * 1024 * 1024) break;
                    buf.write(chunk, 0, n);
                }
                String json = buf.toString(StandardCharsets.UTF_8.name());
                if (json.startsWith("\uFEFF")) json = json.substring(1);
                // Always consume once so a stale or malformed seed file never errors on every launch
                //noinspection ResultOfMethodCallIgnored
                seedFile.delete();
                final String cleanJson = json.trim();
                if (cleanJson.isEmpty()) return;
                runOnUiThread(() -> {
                    if (view != null && !isDestroyed()) {
                        view.postDelayed(() -> {
                            if (!isDestroyed()) {
                                view.evaluateJavascript(
                                    "window.__onBackupImported && (window.__onBackupImported(" + JSONObject.quote(cleanJson) + "), 'OK')",
                                    null
                                );
                            }
                        }, 450L);
                    }
                });
            } catch (Exception e) {
                seedImportConsumed.set(false);
                Log.w("MovieFinder", "Pending seed import failed: " + e.getMessage());
            }
        });
    }

    private String queryDocumentDisplayName(Uri uri) {
        String name = "MOVIES.md";
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String v = c.getString(idx);
                    if (v != null && !v.trim().isEmpty()) name = v.trim();
                }
            }
        } catch (Exception ignored) {}
        return name;
    }

    private boolean queryDocumentSupportsWrite(Uri uri) {
        try (Cursor c = getContentResolver().query(uri, new String[]{DocumentsContract.Document.COLUMN_FLAGS}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS);
                if (idx >= 0) {
                    int flags = c.getInt(idx);
                    return (flags & DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0;
                }
            }
        } catch (Exception ignored) {}
        return true;
    }

    private String buildMdSyncInfoJson() {
        SharedPreferences sp = getSharedPreferences(MD_SYNC_PREFS, MODE_PRIVATE);
        String uriStr = sp.getString(KEY_MD_URI, "");
        String name = sp.getString(KEY_MD_NAME, "");
        boolean writable = sp.getBoolean(KEY_MD_WRITABLE, true);
        boolean linked = uriStr != null && !uriStr.isEmpty();
        try {
            JSONObject obj = new JSONObject();
            obj.put("linked", linked);
            obj.put("name", name != null ? name : "");
            obj.put("writable", writable);
            obj.put("uri", linked ? uriStr : "");
            return obj.toString();
        } catch (Exception e) {
            return "{\"linked\":false,\"name\":\"\",\"writable\":false,\"uri\":\"\"}";
        }
    }

    private String readTextFromUri(Uri uri) throws Exception {
        try (InputStream is = getContentResolver().openInputStream(uri)) {
            if (is == null) throw new Exception("Cannot open file for reading");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            int total = 0;
            while ((n = is.read(chunk)) != -1) {
                total += n;
                if (total > 5 * 1024 * 1024) break;
                buf.write(chunk, 0, n);
            }
            return buf.toString(StandardCharsets.UTF_8.name());
        }
    }

    private void writeTextToUri(Uri uri, String content) throws Exception {
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        Exception firstErr = null;
        boolean wrote = false;
        try (OutputStream os = getContentResolver().openOutputStream(uri, "wt")) {
            if (os != null) {
                os.write(bytes);
                os.flush();
                wrote = true;
            }
        } catch (Exception e) {
            firstErr = e;
        }
        if (!wrote) {
            try (OutputStream os = getContentResolver().openOutputStream(uri, "w")) {
                if (os == null) throw (firstErr != null ? firstErr : new Exception("Cannot open file for writing"));
                if (os instanceof FileOutputStream) {
                    try {
                        ((FileOutputStream) os).getChannel().truncate(0);
                    } catch (Exception ignored) {}
                }
                os.write(bytes);
                os.flush();
                wrote = true;
            }
        }
        if (!wrote) {
            throw (firstErr != null ? firstErr : new Exception("Write failed"));
        }
        // Read back to verify exact content persisted (catches silent truncation failures on "w")
        String readBack = readTextFromUri(uri);
        if (readBack == null || !readBack.equals(content)) {
            throw new Exception("File read-back verification failed (provider may not support truncation)");
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private LinearLayout createSiteBrowserOverlay() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(Color.BLACK);

        // Top navigation bar (Netflix OLED)
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#121212"));
        topBar.setPadding(dp(8), dp(8), dp(8), dp(8));

        TextView closeBtn = makeNavButton("←", v -> closeSiteOverlay(false));
        topBar.addView(closeBtn);

        TextView backBtn = makeNavButton("‹", v -> {
            if (siteWebView != null && siteWebView.canGoBack()) siteWebView.goBack();
        });
        topBar.addView(backBtn);

        TextView fwdBtn = makeNavButton("›", v -> {
            if (siteWebView != null && siteWebView.canGoForward()) siteWebView.goForward();
        });
        topBar.addView(fwdBtn);

        urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setHint("https://rezka.ag/");
        urlInput.setHintTextColor(Color.parseColor("#737373"));
        urlInput.setTextColor(Color.WHITE);
        urlInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        urlInput.setPadding(dp(10), dp(6), dp(10), dp(6));
        GradientDrawable inputBg = new GradientDrawable();
        inputBg.setColor(Color.parseColor("#222222"));
        inputBg.setCornerRadius(dp(6));
        inputBg.setStroke(dp(1), Color.parseColor("#2AFFFFFF"));
        urlInput.setBackground(inputBg);
        urlInput.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                String raw = urlInput.getText().toString().trim();
                if (!raw.isEmpty()) {
                    if (!raw.startsWith("http://") && !raw.startsWith("https://")) {
                        raw = "https://" + raw;
                    }
                    loadSiteUrl(raw);
                }
                return true;
            }
            return false;
        });
        LinearLayout.LayoutParams urlLp = new LinearLayout.LayoutParams(0, dp(36), 1f);
        urlLp.setMargins(dp(4), 0, dp(4), 0);
        topBar.addView(urlInput, urlLp);

        TextView reloadBtn = makeNavButton("↻", v -> {
            if (siteWebView != null) siteWebView.reload();
        });
        topBar.addView(reloadBtn);

        siteCastStatusBtn = makeNavButton("Cast", v -> openUnifiedTvPicker());
        siteCastStatusBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        siteCastStatusBtn.setPadding(dp(10), dp(6), dp(10), dp(6));
        if (isTvDevice) siteCastStatusBtn.setVisibility(View.GONE);
        topBar.addView(siteCastStatusBtn);

        container.addView(topBar, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        siteProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        siteProgress.setMax(100);
        siteProgress.setVisibility(View.GONE);
        container.addView(siteProgress, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(3)
        ));

        // Embedded site WebView
        siteWebView = new WebView(this);
        siteWebView.setBackgroundColor(Color.parseColor("#0A1220"));
        WebSettings ws = siteWebView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setBuiltInZoomControls(true);
        ws.setDisplayZoomControls(false);
        ws.setLayoutAlgorithm(WebSettings.LayoutAlgorithm.TEXT_AUTOSIZING);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setSupportMultipleWindows(false);
        ws.setJavaScriptCanOpenWindowsAutomatically(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setUserAgentString(DEFAULT_UA);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(siteWebView, true);

        siteWebView.addJavascriptInterface(new Object() {
            @JavascriptInterface
            public void onMediaUrl(String url, String kind) {
                if (kind != null && kind.startsWith("sub:")) {
                    registerSubtitle(url, kind.substring(4));
                } else {
                    inspectCandidateUrl(url);
                }
            }

            @JavascriptInterface
            public void onRezkaExtract(String json) {
                runOnUiThread(() -> handleRezkaExtractResult(json));
            }

            @JavascriptInterface
            public void onRezkaAjax(String requestId, boolean ok, String json) {
                if (requestId == null || !pendingRezkaAjaxIds.remove(requestId)) return;
                replyToJs(requestId, ok, json);
                runOnUiThread(MainActivity.this::maybePauseHiddenSiteWebView);
            }
        }, "__mfNative");

        siteWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (newProgress < 100) {
                    siteProgress.setVisibility(View.VISIBLE);
                    siteProgress.setProgress(newProgress);
                } else {
                    siteProgress.setVisibility(View.GONE);
                }
            }

            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null && !title.trim().isEmpty() && currentSiteTitle.isEmpty()) {
                    currentSiteTitle = cleanPageTitle(title);
                }
            }
        });

        siteWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (StreamDetector.isBlockedAdUrl(url)) {
                    return true;
                }
                if (!url.startsWith("http://") && !url.startsWith("https://")) {
                    return true;
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                currentSiteUrl = url;
                if (urlInput != null && !urlInput.hasFocus()) {
                    urlInput.setText(url);
                }
                for (String ajaxId : new ArrayList<>(pendingRezkaAjaxIds)) {
                    if (pendingRezkaAjaxIds.remove(ajaxId)) {
                        replyToJs(ajaxId, false, "Page navigated");
                    }
                }
                clearDetectedStreams();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame() && pendingExtractReqId != null) {
                    String reqId = pendingExtractReqId;
                    pendingExtractReqId = null;
                    extractAutoHid = false;
                    cancelPendingChallengeReveal();
                    String desc = (error != null && error.getDescription() != null)
                        ? error.getDescription().toString() : "Page load failed";
                    replyToJs(reqId, false, desc);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                currentSiteUrl = url;
                if (urlInput != null && !urlInput.hasFocus()) {
                    urlInput.setText(url);
                }
                if (siteContainer != null && siteContainer.getVisibility() == View.VISIBLE) {
                    view.evaluateJavascript(STREAM_SNIFFER_JS, null);
                }
                if (pendingExtractReqId != null) {
                    if (url == null || url.startsWith("chrome-error:") || "about:blank".equals(url)) {
                        String reqId = pendingExtractReqId;
                        pendingExtractReqId = null;
                        extractAutoHid = false;
                        cancelPendingChallengeReveal();
                        replyToJs(reqId, false, "Mirror unreachable");
                        return;
                    }
                    view.postDelayed(() -> {
                        if (pendingExtractReqId != null && siteWebView != null) {
                            siteWebView.evaluateJavascript(REZKA_EXTRACT_JS, null);
                        }
                    }, 350L);
                }
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (StreamDetector.isBlockedAdUrl(url)) {
                    return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                }
                inspectCandidateUrl(url);
                return super.shouldInterceptRequest(view, request);
            }
        });

        container.addView(siteWebView, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        // Bottom Detected Streams bar (Netflix OLED style)
        streamBar = new LinearLayout(this);
        streamBar.setOrientation(LinearLayout.VERTICAL);
        streamBar.setBackgroundColor(Color.parseColor("#121212"));
        streamBar.setPadding(dp(12), dp(10), dp(12), dp(12));

        streamSummaryText = new TextView(this);
        streamSummaryText.setText("Tap Play on the video to detect stream for TV casting");
        streamSummaryText.setTextColor(Color.parseColor("#B3B3B3"));
        streamSummaryText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        streamSummaryText.setSingleLine(true);
        streamSummaryText.setEllipsize(TextUtils.TruncateAt.END);
        streamBar.addView(streamSummaryText);

        LinearLayout actionRow = new LinearLayout(this);
        actionRow.setOrientation(LinearLayout.HORIZONTAL);
        actionRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rowLp.topMargin = dp(8);

        castNowBtn = makeActionButton("▶ Play", true, v -> {
            if ((dlnaController != null && dlnaController.isConnected())
                || (castController != null && castController.isConnected())) {
                castSelectedStream();
            } else {
                playSelectedStreamOnPhone();
            }
        });
        castNowBtn.setEnabled(false);
        castNowBtn.setAlpha(0.45f);
        LinearLayout.LayoutParams castLp = new LinearLayout.LayoutParams(0, dp(40), 1.6f);
        actionRow.addView(castNowBtn, castLp);

        phonePlayBtn = makeActionButton("Phone", false, v -> playSelectedStreamOnPhone());
        phonePlayBtn.setVisibility(View.GONE);
        actionRow.addView(phonePlayBtn);

        qualityPickerBtn = makeActionButton("Quality", false, v -> showQualityPickerDialog());
        qualityPickerBtn.setEnabled(false);
        qualityPickerBtn.setAlpha(0.45f);
        LinearLayout.LayoutParams qualLp = new LinearLayout.LayoutParams(0, dp(40), 0.9f);
        qualLp.leftMargin = dp(8);
        actionRow.addView(qualityPickerBtn, qualLp);

        streamBar.addView(actionRow, rowLp);

        container.addView(streamBar, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        return container;
    }

    private TextView makeNavButton(String label, View.OnClickListener listener) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setGravity(Gravity.CENTER);
        tv.setPadding(dp(9), dp(6), dp(9), dp(6));
        GradientDrawable normalBg = new GradientDrawable();
        normalBg.setColor(Color.parseColor("#222222"));
        normalBg.setCornerRadius(dp(6));
        normalBg.setStroke(dp(1), Color.parseColor("#2AFFFFFF"));
        GradientDrawable focusedBg = new GradientDrawable();
        focusedBg.setColor(Color.WHITE);
        focusedBg.setCornerRadius(dp(6));
        focusedBg.setStroke(dp(2), Color.parseColor("#E50914"));
        android.graphics.drawable.StateListDrawable sld = new android.graphics.drawable.StateListDrawable();
        sld.addState(new int[]{android.R.attr.state_focused}, focusedBg);
        sld.addState(new int[]{}, normalBg);
        tv.setBackground(sld);
        tv.setTextColor(new android.content.res.ColorStateList(
            new int[][]{new int[]{android.R.attr.state_focused}, new int[]{}},
            new int[]{Color.BLACK, Color.WHITE}
        ));
        tv.setFocusable(true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, dp(36)
        );
        lp.setMargins(dp(2), 0, dp(2), 0);
        tv.setLayoutParams(lp);
        tv.setOnClickListener(listener);
        return tv;
    }

    private Button makeActionButton(String label, boolean primary, View.OnClickListener listener) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        btn.setTypeface(Typeface.DEFAULT_BOLD);
        btn.setTextColor(primary ? Color.BLACK : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(primary ? Color.WHITE : Color.parseColor("#262626"));
        bg.setCornerRadius(dp(6));
        btn.setBackground(bg);
        btn.setOnClickListener(listener);
        return btn;
    }

    private void updateSiteCastButton(boolean connected, String deviceName) {
        if (siteCastStatusBtn == null) return;
        if (lastCastBtnConnected != null && lastCastBtnConnected == connected) return;
        lastCastBtnConnected = connected;
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(6));
        if (connected) {
            bg.setColor(Color.parseColor("#E50914"));
            siteCastStatusBtn.setTextColor(Color.WHITE);
            siteCastStatusBtn.setText("TV");
            siteCastStatusBtn.setContentDescription("Connected to " + deviceName);
        } else {
            bg.setColor(Color.parseColor("#222222"));
            bg.setStroke(dp(1), Color.parseColor("#2AFFFFFF"));
            siteCastStatusBtn.setTextColor(Color.WHITE);
            siteCastStatusBtn.setText("Cast");
        }
        siteCastStatusBtn.setBackground(bg);
        refreshStreamBar();
    }

    private void openSiteOverlay(String url, String title, String posterUrl) {
        runOnUiThread(() -> {
            currentSiteTitle = title == null ? "" : title;
            currentSitePoster = posterUrl == null ? "" : posterUrl;
            if (siteWebView != null) siteWebView.onResume();
            siteContainer.setVisibility(View.VISIBLE);
            if (url != null && !url.isEmpty()) {
                loadSiteUrl(url);
            }
        });
    }

    private void closeSiteOverlay(boolean switchToRemote) {
        runOnUiThread(() -> {
            if (pendingExtractReqId != null) {
                String cancelledReq = pendingExtractReqId;
                pendingExtractReqId = null;
                extractAutoHid = false;
                cancelPendingChallengeReveal();
                replyToJs(cancelledReq, false, "Cancelled");
            }
            pauseSiteVideos();
            if (siteWebView != null) siteWebView.onPause();
            siteContainer.setVisibility(View.GONE);
            if (switchToRemote && uiWebView != null) {
                uiWebView.evaluateJavascript("window.__openRemoteTab && window.__openRemoteTab()", null);
            }
        });
    }

    private void loadSiteUrl(String url) {
        clearDetectedStreams();
        currentSiteUrl = url;
        if (urlInput != null) urlInput.setText(url);
        siteWebView.loadUrl(url);
    }

    private void pauseSiteVideos() {
        if (siteWebView != null) {
            siteWebView.evaluateJavascript(
                "document.querySelectorAll('video').forEach(function(v){try{v.pause();}catch(e){}});", null
            );
        }
    }

    private void maybePauseHiddenSiteWebView() {
        if (siteWebView == null || siteContainer == null) return;
        if (siteContainer.getVisibility() == View.VISIBLE) return;
        if (pendingExtractReqId != null || !pendingRezkaAjaxIds.isEmpty()) return;
        try { siteWebView.onPause(); } catch (Exception ignored) {}
    }

    private void clearDetectedStreams() {
        synchronized (detectedStreams) {
            detectedStreams.clear();
            detectedSubtitles.clear();
            selectedStreamUrl = "";
        }
        runOnUiThread(this::refreshStreamBar);
    }

    private void inspectCandidateUrl(String url) {
        if (StreamDetector.isSubtitleUrl(url)) {
            registerSubtitle(url, "Subtitle");
            return;
        }
        StreamDetector.DetectedStream stream = StreamDetector.classifyVideoUrl(url);
        if (stream == null) return;
        boolean changed = false;
        synchronized (detectedStreams) {
            if (!detectedStreams.containsKey(stream.url)) {
                detectedStreams.put(stream.url, stream);
                changed = true;
            }
            if (selectedStreamUrl.isEmpty()) {
                selectedStreamUrl = pickBestStreamUrl();
            } else {
                StreamDetector.DetectedStream current = detectedStreams.get(selectedStreamUrl);
                if (current == null || stream.score > current.score) {
                    selectedStreamUrl = stream.url;
                }
            }
        }
        if (changed) {
            runOnUiThread(this::refreshStreamBar);
        }
    }

    private void registerSubtitle(String url, String label) {
        if (url == null || !url.startsWith("http")) return;
        boolean added = false;
        synchronized (detectedStreams) {
            if (!detectedSubtitles.containsKey(url)) {
                detectedSubtitles.put(url, (label == null || label.isEmpty()) ? "Subtitle" : label);
                added = true;
            }
        }
        if (added) {
            runOnUiThread(this::refreshStreamBar);
        }
    }

    private String pickBestStreamUrl() {
        StreamDetector.DetectedStream best = null;
        for (StreamDetector.DetectedStream s : detectedStreams.values()) {
            if (best == null || s.score > best.score) {
                best = s;
            }
        }
        return best != null ? best.url : "";
    }

    private void refreshStreamBar() {
        StreamDetector.DetectedStream active;
        int count;
        int subCount;
        synchronized (detectedStreams) {
            active = detectedStreams.get(selectedStreamUrl);
            count = detectedStreams.size();
            subCount = detectedSubtitles.size();
        }
        if (castNowBtn == null || streamSummaryText == null) return;
        boolean tvConnected = (dlnaController != null && dlnaController.isConnected())
            || (castController != null && castController.isConnected());
        if (active == null) {
            streamSummaryText.setText(tvConnected
                ? "Tap Play on the video to detect stream for TV casting"
                : "Tap Play on the video to detect stream");
            streamSummaryText.setTextColor(Color.parseColor("#B3B3B3"));
            castNowBtn.setEnabled(false);
            castNowBtn.setAlpha(0.45f);
            castNowBtn.setText(tvConnected ? "Cast to TV" : "▶ Play");
            phonePlayBtn.setEnabled(false);
            phonePlayBtn.setAlpha(0.45f);
            qualityPickerBtn.setEnabled(false);
            qualityPickerBtn.setAlpha(0.45f);
            qualityPickerBtn.setText("Quality");
        } else {
            String subSuffix = subCount > 0 ? (" · " + subCount + " sub" + (subCount > 1 ? "s" : "")) : "";
            streamSummaryText.setText("Ready: " + active.quality + " " + active.format + subSuffix);
            streamSummaryText.setTextColor(Color.parseColor("#46D369"));
            castNowBtn.setEnabled(true);
            castNowBtn.setAlpha(1f);
            castNowBtn.setText((tvConnected ? "Cast " : "▶ Play ") + active.quality);
            phonePlayBtn.setEnabled(true);
            phonePlayBtn.setAlpha(1f);
            qualityPickerBtn.setEnabled(count > 1);
            qualityPickerBtn.setAlpha(count > 1 ? 1f : 0.45f);
            qualityPickerBtn.setText("Streams (" + count + ")");
        }
    }

    private void showQualityPickerDialog() {
        List<StreamDetector.DetectedStream> list;
        synchronized (detectedStreams) {
            list = new ArrayList<>(detectedStreams.values());
        }
        if (list.isEmpty()) return;
        Collections.sort(list, (a, b) -> Integer.compare(b.score, a.score));
        String[] labels = new String[list.size()];
        for (int i = 0; i < list.size(); i++) {
            StreamDetector.DetectedStream s = list.get(i);
            String mark = s.url.equals(selectedStreamUrl) ? "✓ " : "";
            labels[i] = mark + s.quality + " (" + s.format + ")";
        }
        if (activeQualityDialog != null) {
            try { activeQualityDialog.dismiss(); } catch (Exception ignored) {}
            activeQualityDialog = null;
        }
        AlertDialog qDialog = new AlertDialog.Builder(this)
            .setTitle("Choose detected stream")
            .setItems(labels, (dialog, which) -> {
                selectedStreamUrl = list.get(which).url;
                refreshStreamBar();
            })
            .create();
        qDialog.setOnDismissListener(d -> {
            if (activeQualityDialog == qDialog) activeQualityDialog = null;
        });
        activeQualityDialog = qDialog;
        qDialog.show();
    }

    private void castSelectedStream() {
        StreamDetector.DetectedStream active;
        JSONArray subs = new JSONArray();
        synchronized (detectedStreams) {
            active = detectedStreams.get(selectedStreamUrl);
            int idx = 1;
            for (Map.Entry<String, String> entry : detectedSubtitles.entrySet()) {
                try {
                    JSONObject o = new JSONObject();
                    o.put("url", entry.getKey());
                    o.put("label", entry.getValue() + " " + idx++);
                    o.put("lang", "ru");
                    subs.put(o);
                } catch (Exception ignored) {
                }
            }
        }
        if (active == null) return;

        pauseSiteVideos();
        String title = currentSiteTitle.isEmpty() ? cleanPageTitle(siteWebView.getTitle()) : currentSiteTitle;
        String referer = currentSiteUrl;
        String cookie = CookieManager.getInstance().getCookie(currentSiteUrl);

        // Save to watch history in UI WebView
        try {
            JSONObject rec = new JSONObject();
            rec.put("title", title);
            rec.put("pageUrl", currentSiteUrl);
            rec.put("streamUrl", active.url);
            rec.put("posterUrl", currentSitePoster);
            rec.put("quality", active.quality);
            rec.put("referer", referer);
            rec.put("mimeType", active.mimeType);
            uiWebView.evaluateJavascript("window.__recordWatch && window.__recordWatch(" + rec.toString() + ")", null);
        } catch (Exception ignored) {
        }

        CastController.PendingCastRequest req = new CastController.PendingCastRequest(
            active.url, title, active.quality + " " + active.format, currentSitePoster,
            active.mimeType, referer, DEFAULT_UA, cookie, subs.toString(), -1, 0.0, useProxyForCast
        );
        dispatchCastRequest(req);
        closeSiteOverlay(true);
    }

    private void emitStateToUi(JSONObject state) {
        runOnUiThread(() -> {
            boolean connected = state.optBoolean("connected", false);
            String device = state.optString("deviceName", "");
            updateSiteCastButton(connected, device);
            String pState = state.optString("playerState", "IDLE");
            String title = state.optString("title", "");
            if (connected && !title.isEmpty() && !"IDLE".equals(pState)) {
                StreamProxyService.updateRemoteState(
                    this,
                    title,
                    device,
                    state.optString("posterUrl", ""),
                    "PLAYING".equals(pState),
                    (long) (state.optDouble("positionSec", 0.0) * 1000.0),
                    (long) (state.optDouble("durationSec", 0.0) * 1000.0),
                    state.optDouble("volume", 0.5),
                    state.optBoolean("muted", false),
                    state.optBoolean("hasNext", false)
                );
            } else {
                boolean holdingProxy = castController != null && castController.isHoldingProxyForReconnect();
                boolean proxyStreaming = LocalStreamProxy.getInstance().isActivelyStreaming();
                if (StreamProxyService.isRunning()
                    && !holdingProxy
                    && !proxyStreaming
                    && (!connected || ("IDLE".equals(pState) && !StreamProxyService.isInStartupGracePeriod()))) {
                    StreamProxyService.stop(this);
                }
            }
            if (uiWebView != null && !isDestroyed()) {
                boolean emitNow = !activityStopped;
                if (!emitNow) {
                    // Deliver critical Cast updates while screen is locked so resume progress,
                    // 90%-watched marking, TV Auto-Next Episode, and End-of-Media Sleep keep working.
                    String idleReason = state.optString("idleReason", "");
                    long nowMs = System.currentTimeMillis();
                    boolean edge = (connected != lastBgCastConnected) || "FINISHED".equals(idleReason);
                    if (edge || (connected && (nowMs - lastBgCastStateEmitMs) >= 4500L)) {
                        emitNow = true;
                        lastBgCastStateEmitMs = nowMs;
                    }
                }
                lastBgCastConnected = connected;
                if (emitNow) {
                    uiWebView.evaluateJavascript(
                        "window.__onCastState && window.__onCastState(" + state.toString() + ")", null
                    );
                }
            }
        });
    }

    private void emitDownloadsToUi(JSONArray list) {
        runOnUiThread(() -> {
            if (uiWebView != null) {
                uiWebView.evaluateJavascript(
                    "window.__onDownloadsUpdate && window.__onDownloadsUpdate(" + list.toString() + ")", null
                );
            }
        });
    }

    private void emitEventToUi(String type, String message) {
        runOnUiThread(() -> {
            if (uiWebView != null) {
                uiWebView.evaluateJavascript(
                    "window.__onCastEvent && window.__onCastEvent("
                        + JSONObject.quote(type) + "," + JSONObject.quote(message) + ")", null
                );
            }
        });
    }

    private void dispatchCastRequest(CastController.PendingCastRequest req) {
        runOnUiThread(() -> {
            if (dlnaController != null && dlnaController.isConnected()) {
                dlnaController.castMedia(req);
            } else if (castController != null && castController.isConnected()) {
                castController.castMedia(req);
            } else {
                pendingUnifiedCast = req;
                emitEventToUi("info", "Select your TV to start casting...");
                showUnifiedChooserDialog();
            }
        });
    }

    private void openUnifiedTvPicker() {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (dlnaController != null && dlnaController.isConnected()) {
                new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                    .setTitle(dlnaController.getDeviceName() + " (DLNA)")
                    .setItems(new String[]{"Disconnect", "Switch TV"}, (d, which) -> {
                        if (which == 0) {
                            dlnaController.disconnect();
                        } else {
                            dlnaController.disconnect();
                            showUnifiedChooserDialog();
                        }
                    })
                    .show();
                return;
            }
            if (castController != null && castController.isConnected()) {
                castController.openCastPicker();
                return;
            }
            showUnifiedChooserDialog();
        });
    }

    private static final class TvRow {
        final String kind; // reconnect | cast | dlna | castpicker | info
        final String id;
        final String label;
        TvRow(String kind, String id, String label) {
            this.kind = kind;
            this.id = id;
            this.label = label;
        }
    }

    private static final String PREFS_TV_CACHE = "mf_tv_cache";

    private JSONObject readLastTvJson() {
        JSONObject o = new JSONObject();
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_TV_CACHE, MODE_PRIVATE);
            o.put("protocol", sp.getString("last_protocol", ""));
            o.put("name", sp.getString("last_name", ""));
        } catch (Exception ignored) {}
        return o;
    }

    /** Reconnects to the last used TV (Cast route or DLNA device) without the picker. */
    private void reconnectLastTv(boolean openPickerOnFail) {
        runOnUiThread(() -> {
            SharedPreferences sp = getSharedPreferences(PREFS_TV_CACHE, MODE_PRIVATE);
            String protocol = sp.getString("last_protocol", "");
            String name = sp.getString("last_name", "TV");
            CastController.PendingCastRequest req = pendingUnifiedCast;
            pendingUnifiedCast = null;
            if ("dlna".equals(protocol) && dlnaController != null) {
                String loc = sp.getString("last_dlna_location", "");
                emitEventToUi("info", "Reconnecting to " + name + "...");
                dlnaController.quickConnectCachedLocation(loc, () -> {
                    if (castController != null && castController.isConnected()) castController.disconnect();
                    if (req != null) dlnaController.castMedia(req);
                }, () -> {
                    emitEventToUi("error", name + " not found on Wi-Fi. Is the TV on?");
                    if (openPickerOnFail) {
                        pendingUnifiedCast = req;
                        showUnifiedChooserDialog();
                    }
                });
            } else if ("cast".equals(protocol) && castController != null) {
                String routeId = sp.getString("last_cast_route_id", "");
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.disconnect();
                if (castController.connectToRouteId(routeId, req)) {
                    emitEventToUi("info", "Reconnecting to " + name + "...");
                } else {
                    emitEventToUi("error", name + " not found yet. Pick it from the list.");
                    if (openPickerOnFail) {
                        pendingUnifiedCast = req;
                        showUnifiedChooserDialog();
                    }
                }
            } else if (openPickerOnFail) {
                pendingUnifiedCast = req;
                showUnifiedChooserDialog();
            }
        });
    }

    /** Clean live TV scanner dialog: shows active spinner + only currently available TVs on Wi-Fi. */
    private void showUnifiedChooserDialog() {
        if (isFinishing() || isDestroyed()) return;
        List<TvRow> rows = new ArrayList<>();
        List<String> labels = new ArrayList<>();
        List<TvRow> castRows = new ArrayList<>();
        List<TvRow> dlnaRows = new ArrayList<>();
        final boolean[] scanWindowDone = {false};
        final android.os.Handler scanHandler = new android.os.Handler(android.os.Looper.getMainLooper());

        // Hold a Wi-Fi MulticastLock while scanning so Samsung/Android doesn't drop mDNS/SSDP replies
        android.net.wifi.WifiManager.MulticastLock mLock = null;
        try {
            android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wm != null) {
                mLock = wm.createMulticastLock("MovieFinder:TvScan");
                mLock.setReferenceCounted(false);
                mLock.acquire();
            }
        } catch (Exception ignored) {}
        final android.net.wifi.WifiManager.MulticastLock finalMulticastLock = mLock;

        // Custom content layout: live scanning row (spinner + text) + live TV list
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(20), dp(10), dp(20), dp(4));

        LinearLayout scanRow = new LinearLayout(this);
        scanRow.setOrientation(LinearLayout.HORIZONTAL);
        scanRow.setGravity(Gravity.CENTER_VERTICAL);
        scanRow.setPadding(0, dp(4), 0, dp(10));

        ProgressBar scanSpinner = new ProgressBar(this, null, android.R.attr.progressBarStyleSmall);
        scanSpinner.setIndeterminate(true);
        LinearLayout.LayoutParams spLp = new LinearLayout.LayoutParams(dp(18), dp(18));
        spLp.rightMargin = dp(10);
        scanRow.addView(scanSpinner, spLp);

        TextView scanText = new TextView(this);
        scanText.setText("Scanning Wi-Fi for available TVs...");
        scanText.setTextColor(Color.parseColor("#B3B3B3"));
        scanText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        scanRow.addView(scanText);
        content.addView(scanRow);

        TextView emptyText = new TextView(this);
        emptyText.setText("No TVs found. Make sure your TV is on the same Wi-Fi.");
        emptyText.setTextColor(Color.parseColor("#999999"));
        emptyText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        emptyText.setPadding(0, dp(8), 0, dp(12));
        emptyText.setVisibility(View.GONE);
        content.addView(emptyText);

        android.widget.ListView listView = new android.widget.ListView(this);
        listView.setDivider(null);
        android.widget.ArrayAdapter<String> adapter = new android.widget.ArrayAdapter<>(
            this, android.R.layout.simple_list_item_1, labels
        );
        listView.setAdapter(adapter);
        content.addView(listView, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        Runnable rebuild = () -> {
            rows.clear();
            rows.addAll(castRows);
            rows.addAll(dlnaRows);
            labels.clear();
            for (TvRow r : rows) labels.add(r.label);
            adapter.notifyDataSetChanged();
            scanRow.setVisibility(scanWindowDone[0] ? View.GONE : View.VISIBLE);
            emptyText.setVisibility((scanWindowDone[0] && rows.isEmpty()) ? View.VISIBLE : View.GONE);
            listView.setVisibility(rows.isEmpty() ? View.GONE : View.VISIBLE);
        };

        Runnable refreshCast = () -> {
            castRows.clear();
            if (castController == null) return;
            try {
                JSONArray arr = castController.getDiscoveredRoutesJson();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.getJSONObject(i);
                    castRows.add(new TvRow("cast", o.optString("id"),
                        o.optString("name", "Google TV") + "  ·  Google Cast"));
                }
            } catch (Exception ignored) {}
        };
        refreshCast.run();

        androidx.mediarouter.media.MediaRouter router = null;
        androidx.mediarouter.media.MediaRouter.Callback routerCallback = null;
        androidx.mediarouter.media.MediaRouteSelector selector =
            castController != null ? castController.getRouteSelector() : null;
        if (selector != null) {
            try {
                router = androidx.mediarouter.media.MediaRouter.getInstance(this);
                routerCallback = new androidx.mediarouter.media.MediaRouter.Callback() {
                    @Override
                    public void onRouteAdded(@androidx.annotation.NonNull androidx.mediarouter.media.MediaRouter r,
                                             @androidx.annotation.NonNull androidx.mediarouter.media.MediaRouter.RouteInfo route) {
                        refreshCast.run();
                        rebuild.run();
                    }

                    @Override
                    public void onRouteRemoved(@androidx.annotation.NonNull androidx.mediarouter.media.MediaRouter r,
                                               @androidx.annotation.NonNull androidx.mediarouter.media.MediaRouter.RouteInfo route) {
                        refreshCast.run();
                        rebuild.run();
                    }

                    @Override
                    public void onRouteChanged(@androidx.annotation.NonNull androidx.mediarouter.media.MediaRouter r,
                                               @androidx.annotation.NonNull androidx.mediarouter.media.MediaRouter.RouteInfo route) {
                        refreshCast.run();
                        rebuild.run();
                    }
                };
                router.addCallback(selector, routerCallback,
                    androidx.mediarouter.media.MediaRouter.CALLBACK_FLAG_PERFORM_ACTIVE_SCAN
                        | androidx.mediarouter.media.MediaRouter.CALLBACK_FLAG_REQUEST_DISCOVERY);
            } catch (Exception ignored) {
                router = null;
                routerCallback = null;
            }
        }
        rebuild.run();

        final androidx.mediarouter.media.MediaRouter finalRouter = router;
        final androidx.mediarouter.media.MediaRouter.Callback finalCallback = routerCallback;
        AlertDialog dialog = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Connect to TV")
            .setView(content)
            .setNeutralButton("Scan again", null)
            .setNegativeButton("Cancel", (d, w) -> pendingUnifiedCast = null)
            .setOnCancelListener(d -> pendingUnifiedCast = null)
            .create();
        Runnable finishScanTimer = () -> {
            if (isFinishing() || isDestroyed() || !dialog.isShowing()) return;
            scanWindowDone[0] = true;
            refreshCast.run();
            rebuild.run();
        };
        dialog.setOnDismissListener(d -> {
            if (activeTvChooserDialog == dialog) activeTvChooserDialog = null;
            scanHandler.removeCallbacks(finishScanTimer);
            if (finalRouter != null && finalCallback != null) {
                try { finalRouter.removeCallback(finalCallback); } catch (Exception ignored) {}
            }
            if (finalMulticastLock != null && finalMulticastLock.isHeld()) {
                try { finalMulticastLock.release(); } catch (Exception ignored) {}
            }
        });
        if (activeTvChooserDialog != null) {
            try { activeTvChooserDialog.dismiss(); } catch (Exception ignored) {}
        }
        activeTvChooserDialog = dialog;
        try {
            dialog.show();
        } catch (Exception e) {
            activeTvChooserDialog = null;
            scanHandler.removeCallbacks(finishScanTimer);
            if (finalRouter != null && finalCallback != null) {
                try { finalRouter.removeCallback(finalCallback); } catch (Exception ignored) {}
            }
            if (finalMulticastLock != null && finalMulticastLock.isHeld()) {
                try { finalMulticastLock.release(); } catch (Exception ignored) {}
            }
            return;
        }

        Runnable runDlnaScan = () -> {
            if (dlnaController != null) {
                dlnaController.discoverDevices(found -> {
                    if (isFinishing() || isDestroyed() || !dialog.isShowing()) return;
                    dlnaRows.clear();
                    for (DlnaController.DlnaDevice dev : found) {
                        dlnaRows.add(new TvRow("dlna", dev.udn, dev.friendlyName + "  ·  Samsung / DLNA"));
                    }
                    refreshCast.run();
                    rebuild.run();
                });
            }
        };

        Button rescanBtn = dialog.getButton(AlertDialog.BUTTON_NEUTRAL);
        if (rescanBtn != null) {
            rescanBtn.setOnClickListener(v -> {
                scanWindowDone[0] = false;
                dlnaRows.clear();
                refreshCast.run();
                rebuild.run();
                scanHandler.removeCallbacks(finishScanTimer);
                scanHandler.postDelayed(finishScanTimer, 5000L);
                runDlnaScan.run();
            });
        }

        scanHandler.postDelayed(finishScanTimer, 5000L);
        runDlnaScan.run();

        listView.setOnItemClickListener((parent, view, which, id) -> {
            if (which < 0 || which >= rows.size()) return;
            TvRow row = rows.get(which);
            CastController.PendingCastRequest req = pendingUnifiedCast;
            pendingUnifiedCast = null;
            dialog.dismiss();
            if ("cast".equals(row.kind)) {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.disconnect();
                if (castController == null) return;
                boolean direct = castController.connectToRouteId(row.id, req);
                if (!direct) {
                    emitEventToUi("error", "Could not connect to TV. Try scanning again.");
                }
            } else if ("dlna".equals(row.kind) && dlnaController != null) {
                DlnaController.DlnaDevice dev = dlnaController.getKnownDevice(row.id);
                if (dev == null) return;
                if (castController != null && castController.isConnected()) castController.disconnect();
                dlnaController.connect(dev);
                if (req != null) dlnaController.castMedia(req);
            }
        });
    }

    private void cancelPendingChallengeReveal() {
        if (pendingChallengeRevealTask != null) {
            extractHandler.removeCallbacks(pendingChallengeRevealTask);
            pendingChallengeRevealTask = null;
        }
    }

    private void handleRezkaExtractResult(String json) {
        String reqId = pendingExtractReqId;
        if (reqId == null) return;
        try {
            JSONObject obj = new JSONObject(json);
            if (obj.optBoolean("challenge", false)) {
                // Most JS checks (e.g. Anubis) auto-pass in 2-4s without user interaction.
                // Wait silently for 6s before showing the browser overlay so playback never flashes HDRezka.
                if (pendingChallengeRevealTask == null && siteContainer.getVisibility() != View.VISIBLE) {
                    final String waitingReq = reqId;
                    pendingChallengeRevealTask = () -> {
                        pendingChallengeRevealTask = null;
                        if (waitingReq.equals(pendingExtractReqId) && !isFinishing() && !isDestroyed()) {
                            extractAutoHid = true;
                            siteContainer.setVisibility(View.VISIBLE);
                        }
                    };
                    extractHandler.postDelayed(pendingChallengeRevealTask, 6500L);
                }
                return;
            }
            cancelPendingChallengeReveal();
            pendingExtractReqId = null;
            if (extractAutoHid) {
                extractAutoHid = false;
                siteContainer.setVisibility(View.GONE);
            }
            pauseSiteVideos();
            maybePauseHiddenSiteWebView();
            if (obj.has("error")) {
                replyToJs(reqId, false, obj.optString("error", "Extraction failed"));
            } else {
                replyToJs(reqId, true, json);
            }
        } catch (Exception e) {
            cancelPendingChallengeReveal();
            pendingExtractReqId = null;
            replyToJs(reqId, false, "Could not parse movie details");
        }
    }

    private void playSelectedStreamOnPhone() {
        StreamDetector.DetectedStream active;
        synchronized (detectedStreams) {
            active = detectedStreams.get(selectedStreamUrl);
        }
        if (active == null) return;
        pauseSiteVideos();
        String title = currentSiteTitle.isEmpty() ? cleanPageTitle(siteWebView.getTitle()) : currentSiteTitle;
        String cookie = CookieManager.getInstance().getCookie(currentSiteUrl);
        launchPhonePlayer(active.url, "", title, currentSiteUrl, cookie, 0, "[]", "[]", 0, "[]", "", "[]", -1, 0, false, false, currentSiteUrl, "", false, "", "", false, currentAppLang, currentSitePoster);
    }

    private void launchPhonePlayer(
        String url, String fallbackUrl, String title, String referer, String cookie, int resumeMs,
        String qualitiesJson, int qualityIndex,
        String translatorsJson, String translatorId,
        String subtitlesJson, int subtitleIndex, int subtitleOffsetMs,
        boolean hasPrev, boolean hasNext, String mediaKey,
        String imdbId, boolean isSeries, String season, String episode, boolean autoNext
    ) {
        launchPhonePlayer(
            url, fallbackUrl, title, referer, cookie, resumeMs,
            qualitiesJson, "[]", qualityIndex, translatorsJson, translatorId,
            subtitlesJson, subtitleIndex, subtitleOffsetMs,
            hasPrev, hasNext, mediaKey, imdbId, isSeries, season, episode, autoNext, "en", ""
        );
    }

    private void launchPhonePlayer(
        String url, String fallbackUrl, String title, String referer, String cookie, int resumeMs,
        String qualitiesJson, String streamsJson, int qualityIndex,
        String translatorsJson, String translatorId,
        String subtitlesJson, int subtitleIndex, int subtitleOffsetMs,
        boolean hasPrev, boolean hasNext, String mediaKey,
        String imdbId, boolean isSeries, String season, String episode, boolean autoNext, String lang,
        String posterUrl
    ) {
        Intent intent = new Intent(this, PhonePlayerActivity.class);
        intent.putExtra(PhonePlayerActivity.EXTRA_URL, url);
        intent.putExtra(PhonePlayerActivity.EXTRA_FALLBACK_URL, fallbackUrl == null ? "" : fallbackUrl);
        intent.putExtra(PhonePlayerActivity.EXTRA_TITLE, title);
        intent.putExtra(PhonePlayerActivity.EXTRA_REFERER, referer);
        intent.putExtra(PhonePlayerActivity.EXTRA_USER_AGENT, DEFAULT_UA);
        intent.putExtra(PhonePlayerActivity.EXTRA_COOKIE, cookie);
        intent.putExtra(PhonePlayerActivity.EXTRA_RESUME_MS, resumeMs);
        intent.putExtra(PhonePlayerActivity.EXTRA_QUALITIES_JSON, qualitiesJson == null ? "[]" : qualitiesJson);
        intent.putExtra(PhonePlayerActivity.EXTRA_STREAMS_JSON, streamsJson == null ? "[]" : streamsJson);
        intent.putExtra(PhonePlayerActivity.EXTRA_QUALITY_INDEX, qualityIndex);
        intent.putExtra(PhonePlayerActivity.EXTRA_TRANSLATORS_JSON, translatorsJson == null ? "[]" : translatorsJson);
        intent.putExtra(PhonePlayerActivity.EXTRA_TRANSLATOR_ID, translatorId == null ? "" : translatorId);
        intent.putExtra(PhonePlayerActivity.EXTRA_SUBTITLES_JSON, subtitlesJson == null ? "[]" : subtitlesJson);
        intent.putExtra(PhonePlayerActivity.EXTRA_SUBTITLE_INDEX, subtitleIndex);
        intent.putExtra(PhonePlayerActivity.EXTRA_SUBTITLE_OFFSET_MS, subtitleOffsetMs);
        intent.putExtra(PhonePlayerActivity.EXTRA_HAS_PREV, hasPrev);
        intent.putExtra(PhonePlayerActivity.EXTRA_HAS_NEXT, hasNext);
        intent.putExtra(PhonePlayerActivity.EXTRA_MEDIA_KEY, mediaKey == null ? "" : mediaKey);
        intent.putExtra(PhonePlayerActivity.EXTRA_IMDB_ID, imdbId == null ? "" : imdbId);
        intent.putExtra(PhonePlayerActivity.EXTRA_IS_SERIES, isSeries);
        intent.putExtra(PhonePlayerActivity.EXTRA_SEASON, season == null ? "" : season);
        intent.putExtra(PhonePlayerActivity.EXTRA_EPISODE, episode == null ? "" : episode);
        intent.putExtra(PhonePlayerActivity.EXTRA_AUTO_NEXT, autoNext);
        intent.putExtra(PhonePlayerActivity.EXTRA_LANG, lang == null ? "en" : lang);
        intent.putExtra(PhonePlayerActivity.EXTRA_POSTER_URL, posterUrl == null ? "" : posterUrl);
        phonePlayerLauncher.launch(intent);
    }

    private static String cleanPageTitle(String raw) {
        if (raw == null) return "Movie";
        String cleaned = raw.replaceAll("(?i)\\s*[-–|].*?(rezka|смотреть онлайн).*$", "").trim();
        return cleaned.isEmpty() ? raw.trim() : cleaned;
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQUEST_NOTIFICATIONS);
        }
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        );
    }

    private void replyToJs(String requestId, boolean ok, String payload) {
        runOnUiThread(() -> {
            if (uiWebView != null) {
                uiWebView.evaluateJavascript(
                    "window.__nativeReply && window.__nativeReply("
                        + JSONObject.quote(requestId) + "," + ok + "," + JSONObject.quote(payload) + ")", null
                );
            }
        });
    }

    private final class UiBridge {
        @JavascriptInterface
        public boolean isTvMode() {
            return isTvDevice;
        }

        @JavascriptInterface
        public String getTvSyncAddress() {
            return tvSyncServer != null ? tvSyncServer.getDisplayAddress() : TvSyncServer.getLanIpAddress();
        }

        @JavascriptInterface
        public void updateTvLibrarySnapshot(String backupJson) {
            if (tvSyncServer != null) tvSyncServer.setLatestLibraryJson(backupJson);
        }

        @JavascriptInterface
        public void syncLibraryToTv(String requestId, String backupJson, String manualHost) {
            syncLibraryToTvTwoWay(requestId, backupJson, manualHost, false);
        }

        @JavascriptInterface
        public void syncLibraryToTvTwoWay(String requestId, String backupJson, String manualHost, boolean silent) {
            int timeoutMs = silent ? 1400 : 2500;
            String defaultPeerName = isTvDevice ? "Phone" : "Google TV";
            workers.execute(() -> TvSyncServer.twoWaySyncWithPeer(
                MainActivity.this,
                isTvDevice,
                backupJson,
                manualHost,
                timeoutMs,
                (ok, peerName, peerLibJson, err) -> {
                    if (!ok) {
                        replyToJs(requestId, false, err);
                        return;
                    }
                    try {
                        JSONObject res = new JSONObject();
                        res.put("tvName", (peerName == null || peerName.isEmpty()) ? defaultPeerName : peerName);
                        res.put("tvLibraryJson", peerLibJson == null ? "" : peerLibJson);
                        replyToJs(requestId, true, res.toString());
                    } catch (Exception e) {
                        replyToJs(requestId, true, "{\"tvName\":\"" + defaultPeerName + "\",\"tvLibraryJson\":\"\"}");
                    }
                }
            ));
        }

        @JavascriptInterface
        public void openMovieOnTvApp(String requestId, String movieJson) {
            workers.execute(() -> TvSyncServer.openMovieOnTv(
                MainActivity.this,
                movieJson,
                (ok, msg) -> replyToJs(requestId, ok, msg)
            ));
        }

        @JavascriptInterface
        public void sendSearchToTvApp(String requestId, String query) {
            workers.execute(() -> TvSyncServer.sendSearchToTv(
                MainActivity.this,
                query,
                (ok, msg) -> replyToJs(requestId, ok, msg)
            ));
        }

        @JavascriptInterface
        public void syncMlRecommendations(String requestId, String manualHost, String currentEtag) {
            workers.execute(() -> {
                String res = MlLanClient.syncNow(MainActivity.this, manualHost, currentEtag);
                replyToJs(requestId, true, res);
            });
        }

        @JavascriptInterface
        public String getMlSyncInfo() {
            try {
                JSONObject o = new JSONObject();
                o.put("host", MlLanClient.getSavedHost(MainActivity.this));
                o.put("pcName", MlLanClient.getSavedPcName(MainActivity.this));
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void saveMlSyncHost(String host) {
            MlLanClient.saveHost(MainActivity.this, host == null ? "" : host.trim(), "");
        }

        @JavascriptInterface
        public void clearMlSyncHost() {
            MlLanClient.clearSavedHost(MainActivity.this);
        }

        @JavascriptInterface
        public void startVoiceSearch() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    intent.putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT,
                        "ru".equals(currentAppLang) ? "Назовите фильм или сериал" : "Say a movie or TV show");
                    voiceSearchLauncher.launch(intent);
                } catch (Exception e) {
                    emitEventToUi("error", "Voice search is not available on this device.");
                }
            });
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean isDownloadsWifiOnly() {
            return downloadManager != null && downloadManager.isWifiOnly();
        }

        @JavascriptInterface
        public void setDownloadsWifiOnly(boolean on) {
            if (downloadManager != null) downloadManager.setWifiOnly(on);
        }

        /** Smart Play: id of a finished download for this mediaKey, or "" to stream. */
        @JavascriptInterface
        public String findCompletedDownload(String mediaKey) {
            if (downloadManager == null || mediaKey == null || mediaKey.isEmpty()) return "";
            OfflineDownloadManager.DownloadItem it = downloadManager.findCompletedByMediaKey(mediaKey);
            return it == null ? "" : it.id;
        }

        @JavascriptInterface
        public boolean refreshDownloadUrlV2(String id, String newUrl, String referer, String quality) {
            if (downloadManager == null || id == null || newUrl == null || newUrl.isEmpty()) return false;
            String cookie = referer != null && !referer.isEmpty()
                ? CookieManager.getInstance().getCookie(referer) : "";
            return downloadManager.refreshDownloadUrlAndResume(id, newUrl, referer, cookie, quality == null ? "" : quality);
        }

        @JavascriptInterface
        public String getLastTvJson() {
            return readLastTvJson().toString();
        }

        @JavascriptInterface
        public void reconnectLastTv() {
            MainActivity.this.reconnectLastTv(true);
        }

        @JavascriptInterface
        public String getTvSubtitleStyleJson() {
            return castController != null ? castController.getSubtitleStyleJson() : "{}";
        }

        @JavascriptInterface
        public void setTvSubtitleStyle(double fontScale, int colorMode, int bgMode) {
            if (castController != null) castController.setSubtitleStyle((float) fontScale, colorMode, bgMode);
        }

        @JavascriptInterface
        public void setTvPlaybackRate(double rate) {
            if (castController != null && castController.isConnected()) castController.setPlaybackRate(rate);
        }

        @JavascriptInterface
        public void setTvSleepTimer(int mins, boolean endOfMedia) {
            StreamProxyService.setSleepTimer(mins, endOfMedia);
        }

        @JavascriptInterface
        public String getTvSleepTimerJson() {
            return StreamProxyService.getSleepTimerStateJson();
        }

        @JavascriptInterface
        public boolean consumeEndOfMediaSleep() {
            return StreamProxyService.consumeEndOfMediaSleep();
        }

        @JavascriptInterface
        public void setAutoPauseOnCall(boolean enabled) {
            StreamProxyService.setAutoPauseOnCall(MainActivity.this, enabled);
        }

        @JavascriptInterface
        public boolean getAutoPauseOnCall() {
            return getSharedPreferences("mf_proxy_prefs", MODE_PRIVATE).getBoolean("auto_pause_call", false);
        }

        @JavascriptInterface
        public void setAppLang(String lang) {
            currentAppLang = "ru".equalsIgnoreCase(lang) ? "ru" : "en";
        }

        @JavascriptInterface
        public void deliverSeamlessStream(String reqId, String payloadJson) {
            PhonePlayerActivity.deliverSeamlessStream(reqId, payloadJson);
        }

        @JavascriptInterface
        public void updatePlayerTranslators(String translatorsJson, String translatorId) {
            PhonePlayerActivity.updateTranslators(translatorsJson, translatorId);
        }

        @JavascriptInterface
        public boolean isSystemDarkTheme() {
            return isSystemNightMode();
        }

        @JavascriptInterface
        public void setThemeMode(String mode) {
            runOnUiThread(() -> applyNativeTheme(mode));
        }

        @JavascriptInterface
        public void probeStreamDurations(String requestId, String urlsJson, String referer) {
            workers.execute(() -> {
                try {
                    JSONArray arr = new JSONArray(urlsJson == null || urlsJson.isEmpty() ? "[]" : urlsJson);
                    int count = Math.min(arr.length(), 6);
                    final java.util.concurrent.atomic.AtomicLongArray results = new java.util.concurrent.atomic.AtomicLongArray(count);
                    for (int i = 0; i < count; i++) results.set(i, -1L);
                    if (count == 0) {
                        replyToJs(requestId, true, "[]");
                        return;
                    }
                    final String cookie = (referer != null && !referer.isEmpty())
                        ? CookieManager.getInstance().getCookie(referer) : "";
                    CountDownLatch latch = new CountDownLatch(count);
                    List<java.util.concurrent.Future<?>> futures = new ArrayList<>(count);
                    for (int i = 0; i < count; i++) {
                        final int idx = i;
                        final String url = arr.optString(i, "");
                        futures.add(probeWorkers.submit(() -> {
                            try {
                                results.set(idx, Math.round(probeSingleHlsDuration(url, referer, cookie)));
                            } catch (Exception ignored) {
                                results.set(idx, -1L);
                            } finally {
                                latch.countDown();
                            }
                        }));
                    }
                    latch.await(7, TimeUnit.SECONDS);
                    for (java.util.concurrent.Future<?> f : futures) {
                        if (!f.isDone()) f.cancel(true);
                    }
                    JSONArray out = new JSONArray();
                    for (int i = 0; i < count; i++) out.put(results.get(i));
                    Log.d("MovieFinder", "probeStreamDurations(" + count + "): " + out);
                    replyToJs(requestId, true, out.toString());
                } catch (Exception e) {
                    replyToJs(requestId, true, "[]");
                }
            });
        }

        private double probeSingleHlsDuration(String url, String referer, String cookie) {
            if (url == null || !url.startsWith("http")) return -1.0;
            String body = fetchSmallText(url, referer, cookie);
            if (body.isEmpty()) return -1.0;
            double dur = StreamDetector.parseHlsDurationSeconds(body);
            if (dur > 0) return dur;
            String variant = StreamDetector.extractFirstHlsVariantUrl(body, url);
            if (!variant.isEmpty()) {
                String childBody = fetchSmallText(variant, referer, cookie);
                return StreamDetector.parseHlsDurationSeconds(childBody);
            }
            return -1.0;
        }

        private String fetchSmallText(String url, String referer, String cookie) {
            String current = url;
            String initHost = "";
            String refHost = "";
            try { initHost = new URL(url).getHost(); } catch (Exception ignored) {}
            try { if (referer != null && !referer.isEmpty()) refHost = new URL(referer).getHost(); } catch (Exception ignored) {}
            for (int hops = 0; hops < 6; hops++) {
                HttpURLConnection conn = null;
                try {
                    URL reqUrl = new URL(current);
                    String reqHost = reqUrl.getHost();
                    conn = (HttpURLConnection) reqUrl.openConnection();
                    conn.setConnectTimeout(4500);
                    conn.setReadTimeout(4500);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", DEFAULT_UA);
                    if (referer != null && !referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                    if (cookie != null && !cookie.isEmpty() && (sameDomainHost(reqHost, initHost) || sameDomainHost(reqHost, refHost))) {
                        conn.setRequestProperty("Cookie", cookie);
                    }
                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) return "";
                        current = new URL(reqUrl, loc).toString();
                        continue;
                    }
                    if (code < 200 || code >= 300) return "";
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    try (InputStream in = conn.getInputStream()) {
                        byte[] chunk = new byte[8192];
                        int n;
                        int total = 0;
                        while ((n = in.read(chunk)) != -1) {
                            buf.write(chunk, 0, n);
                            total += n;
                            if (total >= 262_144) break;
                        }
                    }
                    return buf.toString(StandardCharsets.UTF_8.name());
                } catch (Exception ignored) {
                    return "";
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
            return "";
        }

        private boolean sameDomainHost(String hostA, String hostB) {
            if (hostA == null || hostB == null || hostA.isEmpty() || hostB.isEmpty()) return false;
            String a = hostA.toLowerCase(java.util.Locale.ROOT);
            String b = hostB.toLowerCase(java.util.Locale.ROOT);
            return a.equals(b) || a.endsWith("." + b) || b.endsWith("." + a);
        }

        @JavascriptInterface
        public void shareMovie(String title, String year, String rating, String overview, String posterUrl, String imdbId) {
            workers.execute(() -> {
                StringBuilder text = new StringBuilder();
                text.append(title == null || title.isEmpty() ? "Movie" : title);
                if (year != null && !year.isEmpty()) text.append(" (").append(year).append(")");
                if (rating != null && !rating.isEmpty()) text.append(" · ").append(rating);
                if (overview != null && !overview.isEmpty()) {
                    String shortPlot = overview.length() > 160 ? (overview.substring(0, 157).trim() + "...") : overview;
                    text.append("\n\n").append(shortPlot);
                }
                if (imdbId != null && !imdbId.isEmpty()) {
                    text.append("\n\nIMDb: https://www.imdb.com/title/").append(imdbId).append("/");
                    text.append("\nOpen in Movie Finder: moviefinder://title/").append(imdbId);
                }

                Uri posterUri = null;
                if (posterUrl != null && posterUrl.startsWith("http")) {
                    HttpURLConnection conn = null;
                    try {
                        File dir = new File(getCacheDir(), "shared");
                        if (!dir.exists()) dir.mkdirs();
                        File imgFile = new File(dir, "share_poster.jpg");
                        conn = (HttpURLConnection) new URL(posterUrl).openConnection();
                        conn.setConnectTimeout(6000);
                        conn.setReadTimeout(8000);
                        conn.setInstanceFollowRedirects(true);
                        if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                            try (InputStream in = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(imgFile)) {
                                byte[] buf = new byte[16 * 1024];
                                int n;
                                while ((n = in.read(buf)) != -1) fos.write(buf, 0, n);
                            }
                            posterUri = FileProvider.getUriForFile(
                                MainActivity.this, getPackageName() + ".fileprovider", imgFile
                            );
                        }
                    } catch (Exception ignored) {
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }

                final Uri finalPosterUri = posterUri;
                final String finalText = text.toString();
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.putExtra(Intent.EXTRA_SUBJECT, title == null ? "Movie Finder" : title);
                    send.putExtra(Intent.EXTRA_TEXT, finalText);
                    if (finalPosterUri != null) {
                        send.setType("image/jpeg");
                        send.putExtra(Intent.EXTRA_STREAM, finalPosterUri);
                        send.setClipData(android.content.ClipData.newRawUri("Poster", finalPosterUri));
                        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } else {
                        send.setType("text/plain");
                    }
                    try {
                        startActivity(Intent.createChooser(send, "Share movie"));
                    } catch (android.content.ActivityNotFoundException ignored) {
                        android.widget.Toast.makeText(MainActivity.this, "No share app available on this device", android.widget.Toast.LENGTH_SHORT).show();
                    }
                });
            });
        }

        @JavascriptInterface
        public void showSoftKeyboard() {
            runOnUiThread(() -> {
                if (uiWebView == null || isFinishing() || isDestroyed()) return;
                try {
                    uiWebView.requestFocus();
                    android.view.inputmethod.InputMethodManager imm =
                        (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.showSoftInput(uiWebView, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void exportBackupJson(String jsonPayload) {
            if (jsonPayload == null || jsonPayload.isEmpty()) return;
            runOnUiThread(() -> {
                pendingBackupPayload = jsonPayload;
                try {
                    exportBackupLauncher.launch("movie-finder-backup.json");
                } catch (android.content.ActivityNotFoundException e) {
                    pendingBackupPayload = "";
                    android.widget.Toast.makeText(MainActivity.this, "File picker unavailable on this device", android.widget.Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void importBackupJson() {
            runOnUiThread(() -> {
                try {
                    importBackupLauncher.launch(new String[]{"application/json", "text/plain", "*/*"});
                } catch (android.content.ActivityNotFoundException e) {
                    android.widget.Toast.makeText(MainActivity.this, "File picker unavailable on this device", android.widget.Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void pickMarkdownSyncFile() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "text/markdown", "text/x-markdown", "text/plain", "application/octet-stream", "*/*"
                });
                intent.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                        | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                );
                try {
                    pickMdSyncLauncher.launch(intent);
                } catch (android.content.ActivityNotFoundException e) {
                    android.widget.Toast.makeText(MainActivity.this, "File picker unavailable on this device", android.widget.Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public String getMarkdownSyncInfoJson() {
            return buildMdSyncInfoJson();
        }

        @JavascriptInterface
        public void unlinkMarkdownSyncFile() {
            SharedPreferences sp = getSharedPreferences(MD_SYNC_PREFS, MODE_PRIVATE);
            final String uriStr = sp.getString(KEY_MD_URI, "");
            sp.edit().clear().apply();
            if (uriStr != null && !uriStr.isEmpty()) {
                mdSyncExecutor.execute(() -> {
                    try {
                        getContentResolver().releasePersistableUriPermission(
                            Uri.parse(uriStr),
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                        );
                    } catch (Exception ignored) {}
                });
            }
        }

        @JavascriptInterface
        public void readMarkdownSyncFile(String requestId) {
            mdSyncExecutor.execute(() -> {
                try {
                    SharedPreferences sp = getSharedPreferences(MD_SYNC_PREFS, MODE_PRIVATE);
                    String uriStr = sp.getString(KEY_MD_URI, "");
                    if (uriStr == null || uriStr.isEmpty()) {
                        replyToJs(requestId, false, "No Markdown file linked.");
                        return;
                    }
                    String text = readTextFromUri(Uri.parse(uriStr));
                    replyToJs(requestId, true, text);
                } catch (Exception e) {
                    replyToJs(requestId, false, e.getMessage() != null ? e.getMessage() : "Read failed");
                }
            });
        }

        @JavascriptInterface
        public void writeMarkdownSyncFile(String requestId, String content) {
            mdSyncExecutor.execute(() -> {
                try {
                    SharedPreferences sp = getSharedPreferences(MD_SYNC_PREFS, MODE_PRIVATE);
                    String uriStr = sp.getString(KEY_MD_URI, "");
                    if (uriStr == null || uriStr.isEmpty()) {
                        replyToJs(requestId, false, "No Markdown file linked.");
                        return;
                    }
                    Uri uri = Uri.parse(uriStr);
                    writeTextToUri(uri, content == null ? "" : content);
                    sp.edit().putBoolean(KEY_MD_WRITABLE, true).apply();
                    replyToJs(requestId, true, "OK");
                } catch (Exception e) {
                    String msg = e.getMessage() != null ? e.getMessage() : "Write failed";
                    String msgLow = msg.toLowerCase(java.util.Locale.ROOT);
                    if (msgLow.contains("read-only") || msgLow.contains("not supported")
                        || msgLow.contains("permission") || msgLow.contains("writable")) {
                        getSharedPreferences(MD_SYNC_PREFS, MODE_PRIVATE).edit().putBoolean(KEY_MD_WRITABLE, false).apply();
                    }
                    replyToJs(requestId, false, msg);
                }
            });
        }

        @JavascriptInterface
        public String getDownloads() {
            return downloadManager != null ? downloadManager.getAllJson().toString() : "[]";
        }

        @JavascriptInterface
        public String startDownload(
            String title, String quality, String mediaKey, String imdbId, String pageUrl,
            String downloadUrl, String referer, String posterUrl, String subtitleLabel, String subtitleUrl
        ) {
            return startDownloadV2(title, quality, mediaKey, imdbId, pageUrl, downloadUrl, referer, posterUrl, subtitleLabel, subtitleUrl, "");
        }

        @JavascriptInterface
        public String startDownloadV2(
            String title, String quality, String mediaKey, String imdbId, String pageUrl,
            String downloadUrl, String referer, String posterUrl, String subtitleLabel, String subtitleUrl,
            String translatorId
        ) {
            if (downloadManager == null || downloadUrl == null || downloadUrl.isEmpty()) return "";
            String cookie = referer != null && !referer.isEmpty()
                ? CookieManager.getInstance().getCookie(referer) : "";
            return downloadManager.startDownload(
                title, quality, mediaKey, imdbId, pageUrl, downloadUrl,
                referer, DEFAULT_UA, cookie, posterUrl, subtitleLabel, subtitleUrl, translatorId
            );
        }

        @JavascriptInterface
        public void pauseDownload(String id) {
            if (downloadManager != null) downloadManager.pauseDownload(id);
        }

        @JavascriptInterface
        public void resumeDownload(String id) {
            if (downloadManager != null) downloadManager.resumeDownload(id);
        }

        @JavascriptInterface
        public void deleteDownload(String id) {
            if (downloadManager != null) downloadManager.deleteDownload(id);
        }

        @JavascriptInterface
        public boolean deleteDownloadByMediaKey(String mediaKey) {
            return downloadManager != null && downloadManager.deleteByMediaKey(mediaKey);
        }

        @JavascriptInterface
        public boolean refreshDownloadUrl(String id, String newUrl, String referer) {
            if (downloadManager == null || id == null || newUrl == null || newUrl.isEmpty()) return false;
            String cookie = referer != null && !referer.isEmpty()
                ? CookieManager.getInstance().getCookie(referer) : "";
            return downloadManager.refreshDownloadUrlAndResume(id, newUrl, referer, cookie);
        }

        @JavascriptInterface
        public String getAllSavedProgressJson() {
            JSONObject out = new JSONObject();
            try {
                Map<String, ?> all = getSharedPreferences(PhonePlayerActivity.PREFS_PROGRESS, MODE_PRIVATE).getAll();
                for (Map.Entry<String, ?> e : all.entrySet()) {
                    String k = e.getKey();
                    if (k != null && k.startsWith("pos_") && e.getValue() instanceof Number) {
                        String mKey = k.substring(4);
                        long pos = ((Number) e.getValue()).longValue();
                        Object durObj = all.get("dur_" + mKey);
                        long dur = durObj instanceof Number ? ((Number) durObj).longValue() : 0L;
                        Object tsObj = all.get("ts_" + mKey);
                        long ts = tsObj instanceof Number ? ((Number) tsObj).longValue() : 0L;
                        JSONObject row = new JSONObject();
                        row.put("pos", pos);
                        row.put("dur", dur);
                        row.put("ts", ts);
                        out.put(mKey, row);
                    }
                }
            } catch (Exception ignored) {
            }
            return out.toString();
        }

        @JavascriptInterface
        public void playOfflineDownload(String id) {
            if (downloadManager == null) return;
            OfflineDownloadManager.DownloadItem item = downloadManager.getItem(id);
            if (item == null) return;
            java.io.File vf = new java.io.File(item.videoPath);
            if (!vf.exists()) {
                emitEventToUi("error", "Downloaded file missing on disk.");
                return;
            }
            String videoUri = vf.toURI().toString();
            String subsJson = "[]";
            int subIdx = -1;
            if (item.subtitlePath != null && !item.subtitlePath.isEmpty()) {
                java.io.File sf = new java.io.File(item.subtitlePath);
                if (sf.exists()) {
                    try {
                        JSONArray arr = new JSONArray();
                        JSONObject o = new JSONObject();
                        o.put("label", item.subtitleLabel.isEmpty() ? "Offline Subtitles" : item.subtitleLabel);
                        o.put("url", sf.toURI().toString());
                        o.put("lang", "en");
                        arr.put(o);
                        subsJson = arr.toString();
                        subIdx = 0;
                    } catch (Exception ignored) {
                    }
                }
            }
            String mKey = item.mediaKey.isEmpty() ? ("offline:" + item.id) : item.mediaKey;
            long savedSec = getSharedPreferences(PhonePlayerActivity.PREFS_PROGRESS, MODE_PRIVATE)
                .getLong("pos_" + mKey, 0L);
            final String finalSubsJson = subsJson;
            final int finalSubIdx = subIdx;
            String localPoster = (item.posterPath != null && !item.posterPath.isEmpty() && new java.io.File(item.posterPath).exists())
                ? new java.io.File(item.posterPath).toURI().toString() : item.posterUrl;
            runOnUiThread(() -> launchPhonePlayer(
                videoUri, "", item.title, "", "", (int) (savedSec * 1000L),
                "[]", "[]", 0, "[]", "", finalSubsJson, finalSubIdx, 0,
                false, false, mKey, item.imdbId, false, "", "", false, currentAppLang, localPoster
            ));
        }

        @JavascriptInterface
        public void castOfflineDownload(String id) {
            if (downloadManager == null) return;
            OfflineDownloadManager.DownloadItem item = downloadManager.getItem(id);
            if (item == null) return;
            java.io.File vf = new java.io.File(item.videoPath);
            if (!vf.exists()) {
                emitEventToUi("error", "Downloaded file missing on disk.");
                return;
            }
            String videoUri = vf.toURI().toString();
            String subsJson = "[]";
            int subIdx = -1;
            if (item.subtitlePath != null && !item.subtitlePath.isEmpty()) {
                java.io.File sf = new java.io.File(item.subtitlePath);
                if (sf.exists()) {
                    try {
                        JSONArray arr = new JSONArray();
                        JSONObject o = new JSONObject();
                        o.put("label", item.subtitleLabel.isEmpty() ? "Offline Subtitles" : item.subtitleLabel);
                        o.put("url", sf.toURI().toString());
                        o.put("lang", "en");
                        arr.put(o);
                        subsJson = arr.toString();
                        subIdx = 0;
                    } catch (Exception ignored) {
                    }
                }
            }
            String mKey = item.mediaKey.isEmpty() ? ("offline:" + item.id) : item.mediaKey;
            long savedSec = getSharedPreferences(PhonePlayerActivity.PREFS_PROGRESS, MODE_PRIVATE)
                .getLong("pos_" + mKey, 0L);
            String localPoster = (item.posterPath != null && !item.posterPath.isEmpty() && new java.io.File(item.posterPath).exists())
                ? new java.io.File(item.posterPath).toURI().toString() : item.posterUrl;
            CastController.PendingCastRequest req = new CastController.PendingCastRequest(
                videoUri, item.title, "Offline · " + item.quality, localPoster,
                item.mimeType, "", DEFAULT_UA, "", subsJson, subIdx, 0, savedSec, true, false
            );
            dispatchCastRequest(req);
        }

        @JavascriptInterface
        public void openYouTubeTrailer(String videoId) {
            if (videoId == null || videoId.trim().isEmpty()) return;
            String cleanId = videoId.trim().replaceAll("[^a-zA-Z0-9_-]", "");
            if (cleanId.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    Intent appIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("vnd.youtube:" + cleanId));
                    startActivity(appIntent);
                } catch (Exception e) {
                    try {
                        Intent webIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=" + cleanId));
                        startActivity(webIntent);
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public long getSavedProgress(String mediaKey) {
            if (mediaKey == null || mediaKey.isEmpty()) return 0L;
            return getSharedPreferences(PhonePlayerActivity.PREFS_PROGRESS, MODE_PRIVATE)
                .getLong("pos_" + mediaKey, 0L);
        }

        @JavascriptInterface
        public void saveProgress(String mediaKey, double posSec, double durSec) {
            saveProgressWithTs(mediaKey, posSec, durSec, (double) System.currentTimeMillis());
        }

        @JavascriptInterface
        public void saveProgressWithTs(String mediaKey, double posSec, double durSec, double tsMs) {
            if (mediaKey == null || mediaKey.isEmpty()) return;
            long p = Math.max(0L, (long) posSec);
            long d = Math.max(0L, (long) durSec);
            long incomingTs = tsMs > 0 ? (long) tsMs : System.currentTimeMillis();
            if (d > 60 && p > d - 15) p = 0L;
            SharedPreferences sp = getSharedPreferences(PhonePlayerActivity.PREFS_PROGRESS, MODE_PRIVATE);
            long existingTs = sp.getLong("ts_" + mediaKey, 0L);
            if (existingTs > 0 && incomingTs > 0 && incomingTs < existingTs) {
                return;
            }
            sp.edit()
                .putLong("pos_" + mediaKey, p)
                .putLong("dur_" + mediaKey, d)
                .putLong("ts_" + mediaKey, incomingTs)
                .apply();
        }

        @JavascriptInterface
        public String getCastState() {
            if (dlnaController != null && dlnaController.isConnected()) {
                return dlnaController.buildStateJson().toString();
            }
            return castController != null ? castController.getCachedStateJson() : "{}";
        }

        @JavascriptInterface
        public void setUseProxy(boolean enabled) {
            useProxyForCast = enabled;
        }

        @JavascriptInterface
        public void openCastPicker() {
            openUnifiedTvPicker();
        }

        @JavascriptInterface
        public void openWebPage(String url, String title, String posterUrl) {
            runOnUiThread(() -> {
                if (pendingExtractReqId != null) {
                    String prevReq = pendingExtractReqId;
                    pendingExtractReqId = null;
                    extractAutoHid = false;
                    cancelPendingChallengeReveal();
                    replyToJs(prevReq, false, "Cancelled");
                } else {
                    extractAutoHid = false;
                    cancelPendingChallengeReveal();
                }
                currentSiteTitle = title == null ? "" : title;
                currentSitePoster = posterUrl == null ? "" : posterUrl;
                if (siteWebView != null) siteWebView.onResume();
                siteContainer.setVisibility(View.VISIBLE);
                if (url != null && !url.isEmpty()) {
                    loadSiteUrl(url);
                }
            });
        }

        @JavascriptInterface
        public void loadKinoGoMovie(String requestId, String imdbId, String title, int year, boolean isSeries) {
            workers.execute(() -> {
                try {
                    String json = KinoGoClient.resolveAndLoad(imdbId, title, year, isSeries);
                    replyToJs(requestId, true, json);
                } catch (Exception e) {
                    replyToJs(requestId, false, e.getMessage() != null ? e.getMessage() : "KinoGo failed");
                }
            });
        }

        @JavascriptInterface
        public void loadRezkaMovie(String requestId, String url) {
            runOnUiThread(() -> {
                if (siteWebView == null || isDestroyed()) {
                    replyToJs(requestId, false, "Browser unavailable");
                    return;
                }
                if (pendingExtractReqId != null && !pendingExtractReqId.equals(requestId)) {
                    replyToJs(pendingExtractReqId, false, "Superseded");
                }
                cancelPendingChallengeReveal();
                pendingExtractReqId = requestId;
                extractAutoHid = false;
                currentSiteUrl = url;
                if (urlInput != null) urlInput.setText(url);
                siteWebView.onResume();
                siteWebView.loadUrl(url);
            });
        }

        @JavascriptInterface
        public void fetchRezkaStreams(
            String requestId, String movieId, String translatorId, boolean isSeries,
            String season, String episode, String camrip, String ads, String director
        ) {
            if (requestId != null && !requestId.isEmpty()) pendingRezkaAjaxIds.add(requestId);
            String action = isSeries ? "get_stream" : "get_movie";
            StringBuilder body = new StringBuilder();
            body.append("id=").append(Uri.encode(movieId))
                .append("&translator_id=").append(Uri.encode(translatorId))
                .append("&action=").append(action);
            if (isSeries) {
                body.append("&season=").append(Uri.encode(season == null || season.isEmpty() ? "1" : season))
                    .append("&episode=").append(Uri.encode(episode == null || episode.isEmpty() ? "1" : episode));
            } else {
                body.append("&is_camrip=").append(Uri.encode(camrip == null ? "0" : camrip))
                    .append("&is_ads=").append(Uri.encode(ads == null ? "0" : ads))
                    .append("&is_director=").append(Uri.encode(director == null ? "0" : director));
            }
            final String formBody = body.toString();
            final String siteRef = (currentSiteUrl != null && currentSiteUrl.startsWith("http"))
                ? currentSiteUrl
                : "https://hdrezka.me/";

            // Perform AJAX POST directly on a background thread so audio/episode switches work
            // reliably even while MainActivity is stopped behind fullscreen PhonePlayerActivity on TV.
            workers.execute(() -> {
                String directResult = fetchRezkaStreamsHttp(siteRef, formBody);
                if (directResult != null) {
                    if (requestId != null) pendingRezkaAjaxIds.remove(requestId);
                    replyToJs(requestId, true, directResult);
                    return;
                }
                // Fallback to siteWebView if the mirror requires active browser JS cookies.
                runOnUiThread(() -> {
                    if (siteWebView == null || isDestroyed()) {
                        if (requestId != null) pendingRezkaAjaxIds.remove(requestId);
                        replyToJs(requestId, false, "Browser unavailable");
                        return;
                    }
                    siteWebView.onResume();
                    String js = "(function(){"
                        + "fetch('/ajax/get_cdn_series/?t='+Date.now(),{"
                        + "  method:'POST',credentials:'include',"
                        + "  headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},"
                        + "  body:" + JSONObject.quote(formBody)
                        + "}).then(function(r){return r.text();}).then(function(txt){"
                        + "  try{"
                        + "    var j=JSON.parse(txt);"
                        + "    var seasons=[];var episodes=[];"
                        + "    if(j.seasons){var d1=document.createElement('div');d1.innerHTML=j.seasons;d1.querySelectorAll('.b-simple_season__item').forEach(function(el){seasons.push({id:el.getAttribute('data-tab_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});});}"
                        + "    if(j.episodes){var d2=document.createElement('div');d2.innerHTML=j.episodes;d2.querySelectorAll('.b-simple_episode__item').forEach(function(el){episodes.push({season:el.getAttribute('data-season_id')||'',episode:el.getAttribute('data-episode_id')||'',name:(el.textContent||'').trim(),active:el.classList.contains('active')});});}"
                        + "    window.__mfNative.onRezkaAjax(" + JSONObject.quote(requestId) + ",true,JSON.stringify({success:!!j.success,message:j.message||'',rawStreams:j.url||'',rawSubtitles:j.subtitle||'',seasons:seasons,episodes:episodes}));"
                        + "  }catch(e){window.__mfNative.onRezkaAjax(" + JSONObject.quote(requestId) + ",false,'Invalid response from rezka');}"
                        + "}).catch(function(e){window.__mfNative.onRezkaAjax(" + JSONObject.quote(requestId) + ",false,String(e));});"
                        + "})();";
                    siteWebView.evaluateJavascript(js, null);
                });
            });
        }

        private String fetchRezkaStreamsHttp(String siteRef, String formBody) {
            HttpURLConnection conn = null;
            try {
                URL base = new URL(siteRef);
                String origin = base.getProtocol() + "://" + base.getAuthority();
                URL ajaxUrl = new URL(origin + "/ajax/get_cdn_series/?t=" + System.currentTimeMillis());
                conn = (HttpURLConnection) ajaxUrl.openConnection();
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(12_000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                conn.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                conn.setRequestProperty("Origin", origin);
                conn.setRequestProperty("Referer", siteRef);
                conn.setRequestProperty("Accept", "application/json, text/javascript, */*; q=0.01");
                conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");
                String cookie = CookieManager.getInstance().getCookie(siteRef);
                if (cookie != null && !cookie.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookie);
                }
                byte[] bytes = formBody.getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) return null;
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                try (InputStream is = conn.getInputStream()) {
                    while ((n = is.read(buf)) != -1 && total < 2 * 1024 * 1024) {
                        bos.write(buf, 0, n);
                        total += n;
                    }
                }
                String txt = bos.toString("UTF-8");
                if (txt == null || txt.isEmpty() || txt.contains("Проверяем") || txt.contains("within.website")) {
                    return null;
                }
                JSONObject j = new JSONObject(txt);
                if (!j.optBoolean("success", false) && j.optString("url", "").isEmpty()) {
                    return null;
                }
                JSONObject out = new JSONObject();
                out.put("success", j.optBoolean("success", false));
                out.put("message", j.optString("message", ""));
                out.put("rawStreams", j.optString("url", ""));
                out.put("rawSubtitles", j.optString("subtitle", ""));
                out.put("seasons", parseRezkaSeasonsHtml(j.optString("seasons", "")));
                out.put("episodes", parseRezkaEpisodesHtml(j.optString("episodes", "")));
                return out.toString();
            } catch (Exception ignored) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        private JSONArray parseRezkaSeasonsHtml(String html) {
            JSONArray arr = new JSONArray();
            if (html == null || html.isEmpty()) return arr;
            Matcher m = Pattern.compile(
                "<li[^>]*class=\"([^\"]*b-simple_season__item[^\"]*)\"[^>]*>(.*?)</li>",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL
            ).matcher(html);
            Pattern idPat = Pattern.compile("data-tab_id=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
            while (m.find()) {
                String tag = m.group(0);
                String cls = m.group(1) != null ? m.group(1) : "";
                String inner = m.group(2) != null ? m.group(2) : "";
                Matcher im = idPat.matcher(tag);
                if (!im.find()) continue;
                try {
                    JSONObject o = new JSONObject();
                    o.put("id", im.group(1));
                    o.put("name", inner.replaceAll("<[^>]+>", " ").replaceAll("\\s+", " ").trim());
                    o.put("active", cls.contains("active"));
                    arr.put(o);
                } catch (Exception ignored) {}
            }
            return arr;
        }

        private JSONArray parseRezkaEpisodesHtml(String html) {
            JSONArray arr = new JSONArray();
            if (html == null || html.isEmpty()) return arr;
            Matcher m = Pattern.compile(
                "<li[^>]*class=\"([^\"]*b-simple_episode__item[^\"]*)\"[^>]*>(.*?)</li>",
                Pattern.CASE_INSENSITIVE | Pattern.DOTALL
            ).matcher(html);
            Pattern sPat = Pattern.compile("data-season_id=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
            Pattern ePat = Pattern.compile("data-episode_id=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);
            while (m.find()) {
                String tag = m.group(0);
                String cls = m.group(1) != null ? m.group(1) : "";
                String inner = m.group(2) != null ? m.group(2) : "";
                Matcher em = ePat.matcher(tag);
                if (!em.find()) continue;
                Matcher sm = sPat.matcher(tag);
                try {
                    JSONObject o = new JSONObject();
                    o.put("season", sm.find() ? sm.group(1) : "");
                    o.put("episode", em.group(1));
                    o.put("name", inner.replaceAll("<[^>]+>", " ").replaceAll("\\s+", " ").trim());
                    o.put("active", cls.contains("active"));
                    arr.put(o);
                } catch (Exception ignored) {}
            }
            return arr;
        }

        @JavascriptInterface
        public void castDirect(
            String streamUrl, String title, String subtitle, String posterUrl,
            String mimeType, String referer, double resumeSec
        ) {
            castWithSubtitles(streamUrl, title, subtitle, posterUrl, mimeType, referer, "[]", -1, resumeSec);
        }

        @JavascriptInterface
        public void castWithSubtitles(
            String streamUrl, String title, String subtitle, String posterUrl,
            String mimeType, String referer, String subtitlesJson, int activeSubtitleIndex, double resumeSec
        ) {
            castWithSubtitlesFull(streamUrl, title, subtitle, posterUrl, mimeType, referer, subtitlesJson, activeSubtitleIndex, 0, resumeSec, false);
        }

        @JavascriptInterface
        public void castWithSubtitlesFull(
            String streamUrl, String title, String subtitle, String posterUrl,
            String mimeType, String referer, String subtitlesJson, int activeSubtitleIndex,
            int subtitleOffsetMs, double resumeSec, boolean hasNext
        ) {
            castWithSubtitlesV2(
                streamUrl, "", title, subtitle, posterUrl, mimeType, referer,
                subtitlesJson, activeSubtitleIndex, subtitleOffsetMs, resumeSec, hasNext
            );
        }

        @JavascriptInterface
        public void setNextCastDuration(double durationSec) {
            nextCastDurationSec = Math.max(0.0, durationSec);
        }

        @JavascriptInterface
        public void castWithSubtitlesV2(
            String streamUrl, String mp4Url, String title, String subtitle, String posterUrl,
            String mimeType, String referer, String subtitlesJson, int activeSubtitleIndex,
            int subtitleOffsetMs, double resumeSec, boolean hasNext
        ) {
            double durSec = nextCastDurationSec;
            nextCastDurationSec = 0.0;
            String cookie = referer != null && !referer.isEmpty()
                ? CookieManager.getInstance().getCookie(referer) : "";
            CastController.PendingCastRequest req = new CastController.PendingCastRequest(
                streamUrl, mp4Url, title, subtitle, posterUrl, mimeType,
                referer, DEFAULT_UA, cookie, subtitlesJson, activeSubtitleIndex,
                subtitleOffsetMs, resumeSec, useProxyForCast, hasNext, durSec
            );
            dispatchCastRequest(req);
        }

        @JavascriptInterface
        public void playOnPhone(String streamUrl, String title, String referer, double resumeSec) {
            playOnPhoneFull(streamUrl, title, referer, resumeSec, "[]", 0, "[]", "", "[]", -1, false, false, referer != null && !referer.isEmpty() ? referer : streamUrl);
        }

        @JavascriptInterface
        public void playOnPhoneFull(
            String streamUrl, String title, String referer, double resumeSec,
            String qualitiesJson, int qualityIndex,
            String translatorsJson, String translatorId,
            String subtitlesJson, int subtitleIndex,
            boolean hasPrev, boolean hasNext, String mediaKey
        ) {
            playOnPhoneV3(streamUrl, "", title, referer, resumeSec, qualitiesJson, qualityIndex,
                translatorsJson, translatorId, subtitlesJson, subtitleIndex, 0,
                hasPrev, hasNext, mediaKey, "", false, "", "", true);
        }

        @JavascriptInterface
        public void playOnPhoneV3(
            String streamUrl, String fallbackUrl, String title, String referer, double resumeSec,
            String qualitiesJson, int qualityIndex,
            String translatorsJson, String translatorId,
            String subtitlesJson, int subtitleIndex, int subtitleOffsetMs,
            boolean hasPrev, boolean hasNext, String mediaKey,
            String imdbId, boolean isSeries, String season, String episode, boolean autoNext
        ) {
            playOnPhoneV4(
                streamUrl, fallbackUrl, title, referer, resumeSec,
                qualitiesJson, "[]", qualityIndex, translatorsJson, translatorId,
                subtitlesJson, subtitleIndex, subtitleOffsetMs,
                hasPrev, hasNext, mediaKey, imdbId, isSeries, season, episode, autoNext, "en"
            );
        }

        @JavascriptInterface
        public void playOnPhoneV4(
            String streamUrl, String fallbackUrl, String title, String referer, double resumeSec,
            String qualitiesJson, String streamsJson, int qualityIndex,
            String translatorsJson, String translatorId,
            String subtitlesJson, int subtitleIndex, int subtitleOffsetMs,
            boolean hasPrev, boolean hasNext, String mediaKey,
            String imdbId, boolean isSeries, String season, String episode, boolean autoNext, String lang
        ) {
            playOnPhoneV5(
                streamUrl, fallbackUrl, title, referer, resumeSec,
                qualitiesJson, streamsJson, qualityIndex, translatorsJson, translatorId,
                subtitlesJson, subtitleIndex, subtitleOffsetMs,
                hasPrev, hasNext, mediaKey, imdbId, isSeries, season, episode, autoNext, lang, ""
            );
        }

        @JavascriptInterface
        public void playOnPhoneV5(
            String streamUrl, String fallbackUrl, String title, String referer, double resumeSec,
            String qualitiesJson, String streamsJson, int qualityIndex,
            String translatorsJson, String translatorId,
            String subtitlesJson, int subtitleIndex, int subtitleOffsetMs,
            boolean hasPrev, boolean hasNext, String mediaKey,
            String imdbId, boolean isSeries, String season, String episode, boolean autoNext, String lang,
            String posterUrl
        ) {
            String cookie = referer != null && !referer.isEmpty()
                ? CookieManager.getInstance().getCookie(referer) : "";
            runOnUiThread(() -> launchPhonePlayer(
                streamUrl, fallbackUrl, title, referer, cookie, (int) (resumeSec * 1000.0),
                qualitiesJson, streamsJson, qualityIndex, translatorsJson, translatorId,
                subtitlesJson, subtitleIndex, subtitleOffsetMs,
                hasPrev, hasNext, mediaKey, imdbId, isSeries, season, episode, autoNext, lang, posterUrl
            ));
        }

        @JavascriptInterface
        public void togglePlayPause() {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.togglePlayPause();
            else if (castController != null) castController.togglePlayPause();
        }

        @JavascriptInterface
        public void stopPlayback() {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.stopPlayback();
            else if (castController != null) castController.stopPlayback();
            StreamProxyService.clearGraceAndStop(MainActivity.this);
        }

        @JavascriptInterface
        public void seekTo(double seconds) {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.seekTo(seconds);
            else if (castController != null) castController.seekTo(seconds);
        }

        @JavascriptInterface
        public void seekBy(double deltaSeconds) {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.seekBy(deltaSeconds);
            else if (castController != null) castController.seekBy(deltaSeconds);
        }

        @JavascriptInterface
        public void setVolume(double level) {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.setVolume(level);
            else if (castController != null) castController.setVolume(level);
        }

        @JavascriptInterface
        public void adjustVolume(double delta) {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.adjustVolume(delta);
            else if (castController != null) castController.adjustVolume(delta);
        }

        @JavascriptInterface
        public void toggleMute() {
            if (dlnaController != null && dlnaController.isConnected()) dlnaController.toggleMute();
            else if (castController != null) castController.toggleMute();
        }

        @JavascriptInterface
        public void setSubtitleTrack(long trackId) {
            if (castController != null && castController.isConnected()) castController.setSubtitleTrack(trackId);
        }

        @JavascriptInterface
        public void disconnectCast() {
            runOnUiThread(() -> {
                if (dlnaController != null && dlnaController.isConnected()) dlnaController.disconnect();
                if (castController != null && castController.isConnected()) castController.disconnect();
            });
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }

        @JavascriptInterface
        public void probeLiveChannels(String requestId, String channelsJson, int minHeight) {
            workers.execute(() -> {
                JSONObject resultMap = new JSONObject();
                try {
                    JSONArray arr = new JSONArray(channelsJson == null ? "[]" : channelsJson);
                    int n = Math.min(arr.length(), 80);
                    List<java.util.concurrent.Future<JSONObject>> futures = new ArrayList<>();
                    final int reqMinH = Math.max(0, minHeight);
                    for (int i = 0; i < n; i++) {
                        JSONObject ch = arr.optJSONObject(i);
                        if (ch == null) continue;
                        final String chId = ch.optString("id", "");
                        final boolean curated = ch.optBoolean("curated", false);
                        final JSONArray streams = ch.optJSONArray("streams");
                        if (chId.isEmpty() || streams == null || streams.length() == 0) continue;
                        futures.add(probeWorkers.submit(() -> {
                            String bestUrl = "";
                            int bestH = -1;
                            int limit = Math.min(streams.length(), 3);
                            for (int sIdx = 0; sIdx < limit; sIdx++) {
                                JSONObject st = streams.optJSONObject(sIdx);
                                if (st == null) continue;
                                String u = st.optString("url", "").trim();
                                if (u.isEmpty()) continue;
                                String ref = st.optString("referer", "");
                                String ua = st.optString("userAgent", "");
                                int hintH = st.optInt("heightHint", 0);
                                int h = probeSingleLiveStream(u, ref, ua, hintH, curated, reqMinH);
                                if (h >= 0) {
                                    if (bestUrl.isEmpty() || h > bestH) {
                                        bestUrl = u;
                                        bestH = h;
                                    }
                                    if (bestH >= 1080) break;
                                }
                            }
                            if (!bestUrl.isEmpty()) {
                                JSONObject item = new JSONObject();
                                item.put("id", chId);
                                item.put("ok", true);
                                item.put("url", bestUrl);
                                item.put("height", bestH);
                                return item;
                            }
                            return null;
                        }));
                    }
                    long deadline = System.currentTimeMillis() + 12_000L;
                    for (int i = 0; i < futures.size(); i++) {
                        java.util.concurrent.Future<JSONObject> f = futures.get(i);
                        long remaining = deadline - System.currentTimeMillis();
                        if (remaining <= 0L) {
                            for (int j = i; j < futures.size(); j++) {
                                java.util.concurrent.Future<JSONObject> pending = futures.get(j);
                                if (pending.isDone() && !pending.isCancelled()) {
                                    try {
                                        JSONObject doneItem = pending.get();
                                        if (doneItem != null) {
                                            resultMap.put(doneItem.optString("id", ""), doneItem);
                                        }
                                    } catch (Exception ignored) {}
                                } else {
                                    pending.cancel(true);
                                }
                            }
                            break;
                        }
                        try {
                            JSONObject item = f.get(remaining, java.util.concurrent.TimeUnit.MILLISECONDS);
                            if (item != null) {
                                resultMap.put(item.optString("id", ""), item);
                            }
                        } catch (java.util.concurrent.TimeoutException te) {
                            f.cancel(true);
                        } catch (Exception ignored) {}
                    }
                    replyToJs(requestId, true, resultMap.toString());
                } catch (Exception e) {
                    replyToJs(requestId, true, resultMap.toString());
                }
            });
        }

        private int probeSingleLiveStream(String urlStr, String referer, String userAgent, int hintH, boolean curated, int minHeight) {
            HttpURLConnection conn = null;
            try {
                if (!urlStr.startsWith("http://") && !urlStr.startsWith("https://")) return -1;
                String current = urlStr;
                int code = -1;
                for (int hops = 0; hops < 4; hops++) {
                    URL reqUrl = new URL(current);
                    conn = (HttpURLConnection) reqUrl.openConnection();
                    conn.setConnectTimeout(2_800);
                    conn.setReadTimeout(3_000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", (userAgent != null && !userAgent.isEmpty()) ? userAgent : DEFAULT_UA);
                    if (referer != null && !referer.isEmpty()) {
                        conn.setRequestProperty("Referer", referer);
                    }
                    code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (loc == null || loc.isEmpty()) return -1;
                        current = new URL(reqUrl, loc).toString();
                        continue;
                    }
                    break;
                }
                if (conn == null || code < 200 || code >= 300) return -1;
                InputStream in = conn.getInputStream();
                if (in == null) return -1;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                int n;
                int total = 0;
                while ((n = in.read(chunk)) != -1) {
                    buf.write(chunk, 0, n);
                    total += n;
                    if (total >= 16 * 1024) break;
                }
                in.close();
                String body = buf.toString(StandardCharsets.UTF_8.name()).trim();
                if (body.isEmpty()) return -1;
                String head = body.substring(0, Math.min(body.length(), 400)).toLowerCase(java.util.Locale.ROOT);
                if (head.startsWith("<!doctype") || head.startsWith("<html") || head.contains("<title>403") || head.contains("<title>404")) {
                    return -1;
                }
                if (body.matches("(?is).*(rtk_block|zabava-block|/blocked/|geo[-_]?block).*")) {
                    return -1;
                }
                boolean isM3u = current.toLowerCase(java.util.Locale.ROOT).contains(".m3u") || body.startsWith("#EXTM3U");
                if (!isM3u) return -1;
                if (!body.contains("#EXTM3U") || body.contains("#EXT-X-ENDLIST")) return -1;

                int maxH = 0;
                Matcher rm = Pattern.compile("RESOLUTION\\s*=\\s*(\\d+)\\s*x\\s*(\\d+)", Pattern.CASE_INSENSITIVE).matcher(body);
                while (rm.find()) {
                    try {
                        int h = Integer.parseInt(rm.group(2));
                        if (h > maxH) maxH = h;
                    } catch (Exception ignored) {}
                }
                if (maxH > 0) {
                    if (minHeight > 0 && maxH < minHeight) return -1;
                    return maxH;
                }
                // Single-variant media playlist: infer height from hint/URL and verify first segment is live
                int inferred = hintH;
                if (inferred <= 0) {
                    String uLow = current.toLowerCase(java.util.Locale.ROOT);
                    if (uLow.contains("1080") || uLow.contains("hdhigh") || uLow.contains("fullhd") || uLow.contains("fhd")) inferred = 1080;
                    else if (uLow.contains("720") || uLow.contains("_hd") || uLow.contains("-hd")) inferred = 720;
                    else if (uLow.contains("576") || uLow.contains("480") || uLow.contains("360") || uLow.contains("_sd")) inferred = 480;
                }
                if (inferred > 0 && minHeight > 0 && inferred < minHeight) return -1;
                if (inferred == 0 && minHeight >= 720 && !curated) return -1;

                String[] lines = body.split("\\r?\\n");
                String firstEntry = "";
                for (String ln : lines) {
                    String t = ln.trim();
                    if (!t.isEmpty() && !t.startsWith("#")) {
                        firstEntry = t;
                        break;
                    }
                }
                if (firstEntry.isEmpty()) return -1;
                HttpURLConnection segConn = null;
                try {
                    String segCurrent = new URL(new URL(current), firstEntry).toString();
                    int sc = -1;
                    for (int hops = 0; hops < 4; hops++) {
                        segConn = (HttpURLConnection) new URL(segCurrent).openConnection();
                        segConn.setRequestMethod("HEAD");
                        segConn.setInstanceFollowRedirects(false);
                        segConn.setConnectTimeout(2_200);
                        segConn.setReadTimeout(2_200);
                        segConn.setRequestProperty("User-Agent", (userAgent != null && !userAgent.isEmpty()) ? userAgent : DEFAULT_UA);
                        if (referer != null && !referer.isEmpty()) segConn.setRequestProperty("Referer", referer);
                        sc = segConn.getResponseCode();
                        if (sc == 301 || sc == 302 || sc == 303 || sc == 307 || sc == 308) {
                            String loc = segConn.getHeaderField("Location");
                            segConn.disconnect();
                            segConn = null;
                            if (loc == null || loc.isEmpty()) return -1;
                            segCurrent = new URL(new URL(segCurrent), loc).toString();
                            continue;
                        }
                        break;
                    }
                    if (sc == 405 || sc == 501 || sc == 403) {
                        if (segConn != null) { segConn.disconnect(); segConn = null; }
                        for (int hops = 0; hops < 4; hops++) {
                            segConn = (HttpURLConnection) new URL(segCurrent).openConnection();
                            segConn.setRequestMethod("GET");
                            segConn.setInstanceFollowRedirects(false);
                            segConn.setConnectTimeout(2_200);
                            segConn.setReadTimeout(2_200);
                            segConn.setRequestProperty("Range", "bytes=0-1");
                            segConn.setRequestProperty("User-Agent", (userAgent != null && !userAgent.isEmpty()) ? userAgent : DEFAULT_UA);
                            if (referer != null && !referer.isEmpty()) segConn.setRequestProperty("Referer", referer);
                            sc = segConn.getResponseCode();
                            if (sc == 301 || sc == 302 || sc == 303 || sc == 307 || sc == 308) {
                                String loc = segConn.getHeaderField("Location");
                                segConn.disconnect();
                                segConn = null;
                                if (loc == null || loc.isEmpty()) return -1;
                                segCurrent = new URL(new URL(segCurrent), loc).toString();
                                continue;
                            }
                            break;
                        }
                    }
                    if (sc < 200 || sc >= 400) return -1;
                } catch (Exception ignored) {
                    return -1;
                } finally {
                    if (segConn != null) segConn.disconnect();
                }
                return inferred > 0 ? inferred : 720;
            } catch (Exception e) {
                return -1;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        @JavascriptInterface
        public void fetchText(String requestId, String url) {
            workers.execute(() -> {
                HttpURLConnection conn = null;
                try {
                    if (!url.startsWith("http://") && !url.startsWith("https://")) {
                        replyToJs(requestId, false, "Only HTTP/HTTPS URLs are supported.");
                        return;
                    }
                    String current = url;
                    int code = -1;
                    for (int hops = 0; hops < 6; hops++) {
                        URL reqUrl = new URL(current);
                        conn = (HttpURLConnection) reqUrl.openConnection();
                        conn.setConnectTimeout(15_000);
                        conn.setReadTimeout(20_000);
                        conn.setInstanceFollowRedirects(false);
                        if (current.contains("wikidata.org")) {
                            conn.setRequestProperty("User-Agent", "MovieFinder/4.0.0 (Android; personal app)");
                            conn.setRequestProperty("Accept", "application/sparql-results+json,application/json");
                        } else if (current.contains(".json") || current.contains("/api/")) {
                            conn.setRequestProperty("User-Agent", DEFAULT_UA);
                            conn.setRequestProperty("Accept", "application/json,*/*;q=0.8");
                        } else {
                            conn.setRequestProperty("User-Agent", DEFAULT_UA);
                            conn.setRequestProperty("Accept", "text/html,application/xhtml+xml,*/*;q=0.8");
                            conn.setRequestProperty("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");
                        }
                        String cookie = CookieManager.getInstance().getCookie(current);
                        if (cookie != null && !cookie.isEmpty()) {
                            conn.setRequestProperty("Cookie", cookie);
                        }
                        code = conn.getResponseCode();
                        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (loc == null || loc.isEmpty()) {
                                replyToJs(requestId, false, "Redirect without Location");
                                return;
                            }
                            current = new URL(reqUrl, loc).toString();
                            if (!current.startsWith("http://") && !current.startsWith("https://")) {
                                replyToJs(requestId, false, "Unsupported redirect scheme");
                                return;
                            }
                            continue;
                        }
                        break;
                    }
                    if (conn == null) {
                        replyToJs(requestId, false, "Too many redirects");
                        return;
                    }
                    InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    if (in != null) {
                        byte[] chunk = new byte[16 * 1024];
                        int n;
                        int total = 0;
                        while ((n = in.read(chunk)) != -1) {
                            total += n;
                            if (total > 3 * 1024 * 1024) break;
                            buf.write(chunk, 0, n);
                        }
                        in.close();
                    }
                    String body = buf.toString(StandardCharsets.UTF_8.name());
                    if (code >= 200 && code < 300) {
                        replyToJs(requestId, true, body);
                    } else {
                        replyToJs(requestId, false, "HTTP " + code);
                    }
                } catch (Exception e) {
                    replyToJs(requestId, false, e.getMessage() != null ? e.getMessage() : "Network error");
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }
    }
}
