package com.moviefinder.cast;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.SensorManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.Rational;
import android.util.TypedValue;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.OrientationEventListener;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fullscreen Netflix-styled Media3 ExoPlayer with seamless in-player quality/audio/episode switching,
 * double-tap +/-10s seek, swipe brightness/volume, pinch-to-zoom, Screen Lock, Sleep Timer,
 * playback speed, Picture-in-Picture, styled live WebVTT/SRT subtitles with quick sync & OpenSubtitles,
 * auto-next episode countdown, EN/RU localization, and Cast-to-TV handoff.
 */
@OptIn(markerClass = UnstableApi.class)
public final class PhonePlayerActivity extends AppCompatActivity {
    public interface StreamSwitchListener {
        void onRequestSwitch(String reqId, String action, String payloadJson);
    }

    private static volatile StreamSwitchListener streamSwitchListener;
    private static volatile PhonePlayerActivity activeInstance;
    private static int switchSeq = 1;

    public static void setStreamSwitchListener(StreamSwitchListener listener) {
        streamSwitchListener = listener;
    }

    public static void deliverSeamlessStream(String reqId, String payloadJson) {
        PhonePlayerActivity inst = activeInstance;
        if (inst != null && !inst.isFinishing() && !inst.isDestroyed()) {
            inst.runOnUiThread(() -> inst.applySeamlessStream(reqId, payloadJson));
        }
    }

    public static void updateTranslators(String translatorsJson, String translatorId) {
        PhonePlayerActivity inst = activeInstance;
        if (inst != null && !inst.isFinishing() && !inst.isDestroyed()) {
            inst.runOnUiThread(() -> inst.applyUpdatedTranslators(translatorsJson, translatorId));
        }
    }

    public static final String EXTRA_URL = "url";
    public static final String EXTRA_FALLBACK_URL = "fallbackUrl";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_REFERER = "referer";
    public static final String EXTRA_USER_AGENT = "userAgent";
    public static final String EXTRA_COOKIE = "cookie";
    public static final String EXTRA_RESUME_MS = "resumeMs";
    public static final String EXTRA_QUALITIES_JSON = "qualitiesJson";
    public static final String EXTRA_STREAMS_JSON = "streamsJson";
    public static final String EXTRA_QUALITY_INDEX = "qualityIndex";
    public static final String EXTRA_TRANSLATORS_JSON = "translatorsJson";
    public static final String EXTRA_TRANSLATOR_ID = "translatorId";
    public static final String EXTRA_SUBTITLES_JSON = "subtitlesJson";
    public static final String EXTRA_SUBTITLE_INDEX = "subtitleIndex";
    public static final String EXTRA_SUBTITLE_OFFSET_MS = "subtitleOffsetMs";
    public static final String EXTRA_HAS_PREV = "hasPrev";
    public static final String EXTRA_HAS_NEXT = "hasNext";
    public static final String EXTRA_MEDIA_KEY = "mediaKey";
    public static final String EXTRA_IMDB_ID = "imdbId";
    public static final String EXTRA_IS_SERIES = "isSeries";
    public static final String EXTRA_SEASON = "season";
    public static final String EXTRA_EPISODE = "episode";
    public static final String EXTRA_AUTO_NEXT = "autoNext";
    public static final String EXTRA_LANG = "lang";
    public static final String EXTRA_POSTER_URL = "posterUrl";

    public static final String PREFS_PROGRESS = "mf_playback_progress";
    public static final String RESULT_ACTION = "playerAction";
    public static final String RESULT_POSITION_SEC = "positionSec";
    public static final String RESULT_DURATION_SEC = "durationSec";
    public static final String RESULT_MEDIA_KEY = "mediaKey";
    public static final String RESULT_QUALITY_INDEX = "qualityIndex";
    public static final String RESULT_TRANSLATOR_ID = "translatorId";
    public static final String RESULT_SUBTITLE_INDEX = "subtitleIndex";
    public static final String RESULT_SUBTITLE_OFFSET_MS = "subtitleOffsetMs";
    public static final String RESULT_ADDED_SUB_JSON = "addedSubJson";
    public static final String RESULT_COMPLETED = "completed";
    public static final String RESULT_IMDB_ID = "imdbId";
    public static final String RESULT_TITLE = "title";
    public static final String RESULT_FAILED_URL = "failedUrl";

    private static final String PREF_SUB_SIZE_SP = "pref_sub_size_sp";
    private static final String PREF_SUB_COLOR = "pref_sub_color";
    private static final String PREF_SUB_BG = "pref_sub_bg";

    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 1.75f, 2.0f};
    private static final int[] SUB_SIZES = {15, 18, 22, 26};
    private static final int[] SUB_SIZES_TV = {18, 22, 26, 30};
    private static final float[] SUB_FONT_SCALES = {0.85f, 1.0f, 1.15f, 1.4f};
    private static final int[] RESIZE_MODES = {
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL
    };

    private static final Pattern CUE_TIME = Pattern.compile(
        "(?:(\\d+):)?(\\d{2}):(\\d{2})[.,](\\d{1,3})\\s*-->\\s*(?:(\\d+):)?(\\d{2}):(\\d{2})[.,](\\d{1,3})"
    );

    static final class SubtitleCue {
        final int startMs;
        final int endMs;
        final String text;
        SubtitleCue(int startMs, int endMs, String text) {
            this.startMs = startMs;
            this.endMs = endMs;
            this.text = text;
        }
    }

    private static final class SubTrack {
        final String label;
        final String url;
        final String lang;
        SubTrack(String label, String url, String lang) {
            this.label = label;
            this.url = url;
            this.lang = lang == null ? "en" : lang;
        }
    }

    private static final class AudioTrack {
        final String id;
        final String name;
        AudioTrack(String id, String name) {
            this.id = id;
            this.name = name;
        }
    }

    private static final class StreamVariant {
        final String quality;
        final String url;
        final String mp4Url;
        StreamVariant(String quality, String url, String mp4Url) {
            this.quality = quality;
            this.url = url;
            this.mp4Url = mp4Url == null ? "" : mp4Url;
        }
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService ioExecutor = Executors.newFixedThreadPool(2);
    private ExoPlayer player;
    private PlayerView playerView;
    private ProgressBar spinner;
    private LinearLayout loadingOverlay;
    private View loadingPulseRing;
    private TextView loadingTitleView;
    private TextView loadingSubView;
    private android.animation.ObjectAnimator loadingPulseAnim;
    private boolean isLoadingOverlayVisible = false;
    private LinearLayout errorOverlay;
    private TextView errorTitleView;
    private TextView errorMsgView;
    private TextView errorRetryBtn;
    private View tvDrawerOpener = null;
    private PhonePlaybackService.PlaybackCommandListener playbackCommandListener;
    private int activeSleepMins = 0;
    private boolean explicitLiveStream = false;
    private boolean liveBehindEdge = false;
    private String failedLiveUrl = "";
    private FrameLayout overlay;
    private ImageView backBtn;
    private TextView titleView;
    private ImageView playPauseBtn;
    private LinearLayout scrubRow;
    private SeekBar seekBar;
    private android.widget.HorizontalScrollView pillsScroll;
    private LinearLayout pillsRow;
    private View lastFocusedPill;
    private TextView elapsedText;
    private TextView durationText;
    private TextView liveBadgeText;
    private TextView subtitleView;
    private TextView prevBtn;
    private TextView nextBtn;
    private TextView qualityBtn;
    private TextView audioBtn;
    private TextView subBtn;
    private TextView subStyleBtn;
    private TextView subMinusBtn;
    private TextView subPlusBtn;
    private TextView speedBtn;
    private TextView zoomBtn;
    private TextView orientLockBtn;
    private TextView sleepBtn;
    private ImageView rotateBtn;
    private TextView unlockBtn;
    private TextView gestureHud;

    // VLC-style sensor auto-rotate (ignores system Auto-rotate OFF) + Orientation Lock toggle
    private OrientationEventListener orientationListener;
    private boolean orientationLocked = false;
    private int lockedOrientationMode = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    private boolean manualOrientationLock = false;
    private int manualTargetBand = -1; // 0=portrait, 1=landscape
    private int currentOrientationBand = 0; // 0=portrait, 1=landscape, 2=reverse-landscape
    private long lastSensorRotateMs = 0L;
    private FrameLayout rootLayout;
    private FrameLayout tvDrawerBackdrop;
    private android.widget.ScrollView tvDrawerScroll;
    private LinearLayout tvDrawerList;
    private TextView tvDrawerTitle;
    private LinearLayout nextUpBanner;
    private TextView nextUpLabel;
    private LinearLayout skipIntroBar;
    private boolean skipIntroDone = false;
    private boolean skipIntroAutoHidden = false;
    private long skipIntroShownAtMs = 0L;
    private volatile long introStartMs = -1L;
    private volatile long introEndMs = -1L;
    private String introFetchedKey = "";
    private final java.util.concurrent.atomic.AtomicInteger introFetchGen = new java.util.concurrent.atomic.AtomicInteger(0);
    private static final long SKIP_INTRO_AUTO_HIDE_MS = 10_000L;
    // Last applied system-bar + display-cutout insets (Android 15 edge-to-edge)
    private int insetTop = 0;
    private int insetRight = 0;
    private int insetBottom = 0;

    private String streamUrl = "";
    private String activeCleanStreamUrl = "";
    private DefaultHttpDataSource.Factory httpDataSourceFactory;
    private int desiredAudioIdx = -1;
    private String desiredAudioName = "";
    private int desiredVideoHeight = 0;
    private String fallbackUrl = "";
    private boolean triedFallback = false;
    private final java.util.Set<Integer> triedStreamIndices = new java.util.HashSet<>();
    private String title = "Movie";
    private String referer = "";
    private String userAgent = "";
    private String cookie = "";
    private String mediaKey = "";
    private String imdbId = "";
    private boolean isSeries = false;
    private boolean isLiveStream = false;
    private String season = "";
    private String episode = "";
    private boolean autoNextEnabled = true;
    private boolean isRu = false;
    private boolean isTvDevice = false;
    private String posterUrl = "";

    private int resumeMs = 0;
    private long pendingInitialSeekMs = 0L;
    private int currentQualityIndex = 0;
    private String currentTranslatorId = "";
    private int currentSubtitleIndex = -1;
    private int subtitleOffsetMs = 0;
    private int subtitleSizeSp = 18;
    private int subtitleColorMode = 0; // 0=White, 1=Yellow
    private int subtitleBgMode = 1; // 0=None, 1=Semi, 2=Solid
    private int resizeModeIndex = 0;
    private float currentSpeed = 1.0f;
    private boolean hasPrev = false;
    private boolean hasNext = false;
    private boolean isSeeking = false;
    private boolean controlsVisible = true;
    private boolean swallowNextCenterKeyUp = false;
    private int openPickerCount = 0;
    private boolean screenLocked = false;
    private boolean speedBoostActive = false;
    private long lastSpeedBoostEndMs = 0L;
    private View gestureTargetView;
    private boolean completedSent = false;
    private boolean inPipMode = false;
    private boolean wasLandscapeBeforePip = false;
    private boolean pendingLandscapeRestoreAfterPip = false;
    private long pipExitGuardUntilMs = 0L;
    private int videoWidth = 16;
    private int videoHeight = 9;
    private String lastAddedSubJson = "";
    private String pendingSwitchReqId = "";
    private AlertDialog activePickerDialog = null;
    private int autoRefreshAttempts = 0;
    private boolean pendingSwitchIsRefresh = false;
    private long lastPlaybackReadyMs = 0L;
    private String lastRefreshFallbackErr = "";

    // Sleep timer state
    private long sleepDeadlineMs = 0L;
    private boolean sleepEndOfVideo = false;
    private boolean activityStopped = false;
    private String lastSubtitleText = "";
    private final Runnable sleepTimerTask = () -> {
        if (sleepDeadlineMs <= 0L) return;
        sleepDeadlineMs = 0L;
        updateSleepButtonLabel();
        if (player != null && player.isPlaying()) player.pause();
        showHud(tr("Sleep timer paused playback", "Таймер сна поставил паузу"));
        setControlsVisible(true);
    };

    private final List<String> qualities = new ArrayList<>();
    private final List<StreamVariant> streams = new ArrayList<>();
    private final List<AudioTrack> translators = new ArrayList<>();
    private final List<SubTrack> subtitles = new ArrayList<>();
    private volatile List<SubtitleCue> activeCues = new ArrayList<>();
    private int lastCueIndex = 0;

    private int autoNextCountdown = 0;
    private boolean autoNextCancelled = false;

    // Touch gesture state
    private AudioManager audioManager;
    private GestureDetector gestureDetector;
    private ScaleGestureDetector scaleGestureDetector;
    private int gestureMode = 0; // 0=none, 1=brightness, 2=volume
    private int lastSeekTapSide = 0; // -1=left, 1=right
    private long lastSeekTapMs = 0L;
    private int accumSeekSec = 0;
    private float touchStartX = 0f;
    private float touchStartY = 0f;
    private float gestureAnchorY = 0f;
    private float startBrightness = 0.5f;
    private float prevWindowBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
    private int startVolume = 5;
    private int maxVolume = 15;
    private float startVolFraction = 0.5f;
    private float startPlayerVolume = 1.0f;
    private int lastAppliedHwVolume = -1;
    private boolean multiTouchUsed = false;
    private boolean volumeTouchedInGesture = false;
    private boolean brightnessTouchedInGesture = false;
    private float pinchScaleAccum = 1.0f;
    private boolean pinchChangedThisGesture = false;

    private final Runnable hideControlsTask = () -> setControlsVisible(false);
    private final Runnable startSpeedBoostTask = this::startSpeedBoost;
    private final Runnable hideUnlockTask = () -> {
        if (unlockBtn != null) unlockBtn.setVisibility(View.GONE);
    };
    private final Runnable hideHudTask = () -> {
        if (gestureHud != null) gestureHud.setVisibility(View.GONE);
    };

    private String tr(String en, String ru) {
        return isRu ? ru : en;
    }

    private final Runnable autoNextTick = new Runnable() {
        @Override
        public void run() {
            if (autoNextCancelled || !hasNext) {
                if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
                return;
            }
            if (autoNextCountdown <= 0) {
                requestEpisodeSwitch("nextEpisode");
                return;
            }
            if (nextUpLabel != null) {
                nextUpLabel.setText(tr("Next episode in " + autoNextCountdown + "s", "След. серия через " + autoNextCountdown + "с"));
            }
            autoNextCountdown--;
            handler.postDelayed(this, 1000L);
        }
    };

    private final Runnable tickTask = new Runnable() {
        @Override
        public void run() {
            if (player != null) {
                boolean liveNow = explicitLiveStream;
                if (liveNow != isLiveStream) {
                    isLiveStream = liveNow;
                    applyLiveStreamUi(liveNow);
                }
                long pos = Math.max(0L, player.getCurrentPosition());
                long dur = Math.max(0L, player.getDuration());
                if (!liveNow && dur > 0 && !isSeeking) {
                    seekBar.setMax((int) dur);
                    seekBar.setProgress((int) Math.min(pos, dur));
                    elapsedText.setText(formatMs((int) pos));
                    durationText.setText(formatMs((int) dur));
                } else if (liveNow) {
                    long liveOffset = player.getCurrentLiveOffset();
                    if (!player.isPlaying()) {
                        if (!liveBehindEdge) {
                            liveBehindEdge = true;
                            updateLiveBadgeStyle();
                        }
                    } else if (liveOffset != C.TIME_UNSET) {
                        boolean behind = liveOffset > 8_000L;
                        boolean caughtUp = liveOffset <= 5_000L;
                        if (behind && !liveBehindEdge) {
                            liveBehindEdge = true;
                            updateLiveBadgeStyle();
                        } else if (caughtUp && liveBehindEdge) {
                            liveBehindEdge = false;
                            updateLiveBadgeStyle();
                        }
                    }
                }
                if (!liveNow && dur > 60_000 && pos >= (long) (dur * 0.90)) {
                    completedSent = true;
                }
                if (!liveNow && hasNext && !autoNextCancelled && !inPipMode && !screenLocked && !sleepEndOfVideo
                    && dur > 90_000 && pos > dur - 25_000 && pos < dur - 500
                    && nextUpBanner != null && nextUpBanner.getVisibility() != View.VISIBLE
                    && autoNextCountdown == 0) {
                    nextUpLabel.setText(isTvDevice
                        ? tr("Up next · Press OK for Next Episode", "Далее · OK — следующая серия")
                        : tr("Up next · Next Episode", "Далее · След. серия"));
                    nextUpBanner.setVisibility(View.VISIBLE);
                }
                if (sleepDeadlineMs > 0L) {
                    long rem = sleepDeadlineMs - System.currentTimeMillis();
                    if (rem <= 0L) {
                        sleepDeadlineMs = 0L;
                        updateSleepButtonLabel();
                        if (player.isPlaying()) player.pause();
                        showHud(tr("Sleep timer paused playback", "Таймер сна поставил паузу"));
                        setControlsVisible(true);
                    } else {
                        updateSleepButtonLabel();
                    }
                }
                updateSubtitleOverlay((int) pos);
                updateSkipIntroVisibility(pos, dur);
                updatePlayPauseLabel();
            }
            if (!activityStopped) {
                handler.postDelayed(this, 250L);
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        readExtras();
        if (streamUrl.isEmpty()) {
            Toast.makeText(this, tr("No stream URL", "Нет ссылки на видео"), Toast.LENGTH_SHORT).show();
            finish();
            return;
        }
        // MainActivity launches via startActivityForResult, so singleTop never reuses an instance
        // sitting in its own PiP task: a second player gets created. Close the old one first
        // (saves its progress, reports it to JS) so only the newly picked title plays.
        PhonePlayerActivity previous = activeInstance;
        if (previous != null && previous != this && !previous.isFinishing() && !previous.isDestroyed()) {
            previous.finishWithAction("closed");
        }
        activeInstance = this;
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        }

        SharedPreferences prefs = getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE);
        isTvDevice = isRunningOnTv();
        loadSavedSubtitleStyle(prefs);
        if (subtitleOffsetMs == 0 && !mediaKey.isEmpty()) {
            subtitleOffsetMs = prefs.getInt("sub_off_" + mediaKey, 0);
        }

        if (isTvDevice) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
        }

        FrameLayout root = buildUi();
        rootLayout = root;
        buildTvSideDrawer(root);
        setContentView(root);
        applySubtitleAppearance();
        enterImmersiveMode();
        if (!isTvDevice) {
            setupOrientationSensor();
        }
        updateRotateButtonLabel();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE) {
                    closeTvSideDrawer();
                    return;
                }
                if (screenLocked) {
                    revealUnlockButton();
                    return;
                }
                if (isTvDevice && controlsVisible) {
                    setControlsVisible(false);
                    return;
                }
                enterPipOrClose();
            }
        });
        initPlayer();
        fetchIntroSegmentForCurrentEpisode(true);
        if (isTvDevice) {
            setControlsVisible(false);
        }
    }

    public static void closeIfActive() {
        PhonePlayerActivity inst = activeInstance;
        if (inst != null && !inst.isFinishing() && !inst.isDestroyed()) {
            inst.runOnUiThread(() -> {
                if (!inst.isFinishing() && !inst.isDestroyed()) {
                    inst.finishWithAction("closed");
                }
            });
        }
    }

    private void buildTvSideDrawer(FrameLayout root) {
        tvDrawerBackdrop = new FrameLayout(this);
        tvDrawerBackdrop.setBackgroundColor(Color.parseColor("#99000000"));
        tvDrawerBackdrop.setVisibility(View.GONE);
        tvDrawerBackdrop.setOnClickListener(v -> closeTvSideDrawer());
        tvDrawerBackdrop.setFocusable(false);

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(20), dp(22), dp(20), dp(22));
        GradientDrawable panelBg = new GradientDrawable();
        panelBg.setColor(Color.parseColor("#F4141418"));
        panelBg.setCornerRadius(dp(16));
        panelBg.setStroke(dp(1), Color.parseColor("#24FFFFFF"));
        panel.setBackground(panelBg);
        panel.setOnClickListener(v -> {});
        panel.setFocusable(false);

        tvDrawerTitle = new TextView(this);
        tvDrawerTitle.setTextColor(Color.WHITE);
        tvDrawerTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        tvDrawerTitle.setTypeface(Typeface.DEFAULT_BOLD);
        tvDrawerTitle.setPadding(dp(4), 0, dp(4), dp(14));
        panel.addView(tvDrawerTitle);

        tvDrawerScroll = new android.widget.ScrollView(this);
        tvDrawerScroll.setVerticalScrollBarEnabled(false);
        tvDrawerScroll.setFocusable(false);
        tvDrawerScroll.setFocusableInTouchMode(false);
        tvDrawerScroll.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        tvDrawerList = new LinearLayout(this);
        tvDrawerList.setOrientation(LinearLayout.VERTICAL);
        tvDrawerList.setFocusable(false);
        tvDrawerList.setFocusableInTouchMode(false);
        tvDrawerScroll.addView(tvDrawerList);
        panel.addView(tvDrawerScroll, new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f
        ));

        FrameLayout.LayoutParams panelLp = new FrameLayout.LayoutParams(
            dp(310), FrameLayout.LayoutParams.MATCH_PARENT, Gravity.END
        );
        panelLp.setMargins(dp(16), dp(20), dp(20), dp(20));
        tvDrawerBackdrop.addView(panel, panelLp);
        root.addView(tvDrawerBackdrop, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));
    }

    private void closeTvSideDrawer() {
        if (tvDrawerBackdrop != null) tvDrawerBackdrop.setVisibility(View.GONE);
        if (overlay != null) overlay.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        if (nextUpBanner != null) nextUpBanner.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        if (skipIntroBar != null) skipIntroBar.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        scheduleHideControls();
        final View restore = tvDrawerOpener;
        tvDrawerOpener = null;
        if (controlsVisible) {
            handler.post(() -> {
                if (isFinishing() || isDestroyed() || !controlsVisible) return;
                if (tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE) return;
                if (restore != null && restore.getVisibility() == View.VISIBLE && restore.isFocusable()) {
                    requestTvFocus(restore);
                } else {
                    focusDefaultPlayerControl();
                }
            });
        }
    }

    private void focusTvDrawerRow(View row) {
        if (row == null || !row.isFocusable()) return;
        row.requestFocus();
        if (tvDrawerScroll != null) {
            tvDrawerScroll.post(() -> {
                if (tvDrawerScroll == null || row.getHeight() <= 0) return;
                int top = row.getTop();
                int bottom = row.getBottom();
                int scrollY = tvDrawerScroll.getScrollY();
                int viewH = tvDrawerScroll.getHeight();
                int pad = dp(16);
                if (viewH <= 0) return;
                if (top - pad < scrollY) {
                    tvDrawerScroll.smoothScrollTo(0, Math.max(0, top - pad));
                } else if (bottom + pad > scrollY + viewH) {
                    tvDrawerScroll.smoothScrollTo(0, Math.max(0, bottom + pad - viewH));
                }
            });
        }
    }

    private interface PickerCallback {
        void onPick(int index);
    }

    private void showPickerMenu(String titleText, String[] items, int selectedIdx, PickerCallback onPick) {
        handler.removeCallbacks(hideControlsTask);
        if (!isTvDevice || tvDrawerBackdrop == null || tvDrawerList == null) {
            if (activePickerDialog != null && activePickerDialog.isShowing()) {
                try { activePickerDialog.dismiss(); } catch (Exception ignored) {}
            }
            openPickerCount++;
            AlertDialog dlg = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(titleText)
                .setItems(items, (d, which) -> {
                    onPick.onPick(which);
                })
                .setOnDismissListener(d -> {
                    if (activePickerDialog == d) activePickerDialog = null;
                    openPickerCount = Math.max(0, openPickerCount - 1);
                    if (openPickerCount == 0) scheduleHideControls();
                })
                .show();
            activePickerDialog = dlg;
            return;
        }
        tvDrawerTitle.setText(titleText);
        tvDrawerList.removeAllViews();
        View initialFocus = null;
        for (int i = 0; i < items.length; i++) {
            final int idx = i;
            TextView row = new TextView(this);
            row.setText(items[i]);
            row.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f);
            row.setTypeface(i == selectedIdx ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            row.setPadding(dp(16), dp(12), dp(16), dp(12));
            row.setFocusable(true);
            row.setFocusableInTouchMode(true);

            GradientDrawable normal = new GradientDrawable();
            normal.setColor(i == selectedIdx ? Color.parseColor("#2AFFFFFF") : Color.parseColor("#10FFFFFF"));
            normal.setCornerRadius(dp(999));

            GradientDrawable focused = new GradientDrawable();
            focused.setColor(Color.WHITE);
            focused.setCornerRadius(dp(999));

            android.graphics.drawable.StateListDrawable sld = new android.graphics.drawable.StateListDrawable();
            sld.addState(new int[]{android.R.attr.state_focused}, focused);
            sld.addState(new int[]{}, normal);
            row.setBackground(sld);
            row.setTextColor(Color.WHITE);
            row.setOnFocusChangeListener((v, hasFocus) -> row.setTextColor(hasFocus ? Color.BLACK : Color.WHITE));
            row.setOnClickListener(v -> {
                closeTvSideDrawer();
                onPick.onPick(idx);
            });

            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            );
            lp.bottomMargin = dp(8);
            tvDrawerList.addView(row, lp);
            if (i == selectedIdx || initialFocus == null) initialFocus = row;
        }
        View curFocus = getCurrentFocus();
        if (tvDrawerOpener == null || (curFocus != null && !isDescendantOf(curFocus, tvDrawerList))) {
            tvDrawerOpener = curFocus;
        }
        if (overlay != null) overlay.setDescendantFocusability(android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        if (nextUpBanner != null) nextUpBanner.setDescendantFocusability(android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        if (skipIntroBar != null) skipIntroBar.setDescendantFocusability(android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        tvDrawerBackdrop.setVisibility(View.VISIBLE);
        tvDrawerBackdrop.bringToFront();
        if (initialFocus != null) {
            final View target = initialFocus;
            target.post(() -> focusTvDrawerRow(target));
        }
    }

    private boolean isRunningOnTv() {
        try {
            android.app.UiModeManager umm = (android.app.UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
            if (umm != null && umm.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) return true;
        } catch (Exception ignored) {}
        try {
            return getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_LEANBACK);
        } catch (Exception ignored) {}
        return false;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        boolean handled = super.dispatchTouchEvent(ev);
        if (!isTvDevice && controlsVisible && !isSeeking && openPickerCount == 0 && !speedBoostActive) {
            int act = ev.getActionMasked();
            if (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL) {
                scheduleHideControls();
            }
        }
        return handled;
    }

    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        int code = event.getKeyCode();
        int action = event.getAction();
        // Never intercept VOLUME_UP / VOLUME_DOWN / VOLUME_MUTE: letting Android TV's WindowManager
        // handle them natively ensures both Bluetooth AVRCP and HDMI-CEC volume work seamlessly.
        // When hardware volume buttons are pressed, restore full ExoPlayer gain so hardware steps have full range.
        if (action == android.view.KeyEvent.ACTION_DOWN
            && (code == android.view.KeyEvent.KEYCODE_VOLUME_UP || code == android.view.KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (player != null && player.getVolume() < 0.999f) {
                player.setVolume(1.0f);
            }
            lastAppliedHwVolume = -1;
            return super.dispatchKeyEvent(event);
        }
        if (action == android.view.KeyEvent.ACTION_UP && swallowNextCenterKeyUp
            && (code == android.view.KeyEvent.KEYCODE_DPAD_CENTER || code == android.view.KeyEvent.KEYCODE_ENTER)) {
            swallowNextCenterKeyUp = false;
            return true;
        }
        if (action == android.view.KeyEvent.ACTION_DOWN) {
            if (swallowNextCenterKeyUp && event.getRepeatCount() > 0
                && (code == android.view.KeyEvent.KEYCODE_DPAD_CENTER || code == android.view.KeyEvent.KEYCODE_ENTER)) {
                return true;
            }
            if (!screenLocked) {
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                    togglePlayPause();
                    showHud(player != null && player.isPlaying() ? tr("Playing", "Воспроизведение") : tr("Paused", "Пауза"));
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_PLAY) {
                    if (player != null) { playOrReplay(); updatePlayPauseLabel(); showHud(tr("Playing", "Воспроизведение")); }
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_PAUSE) {
                    if (player != null) { player.pause(); updatePlayPauseLabel(); showHud(tr("Paused", "Пауза")); }
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_REWIND && !isLiveStream) {
                    seekByMs(-10_000L);
                    showHud("-10s");
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_FAST_FORWARD && !isLiveStream) {
                    seekByMs(10_000L);
                    showHud("+10s");
                    return true;
                }
                if (isLiveStream && (code == android.view.KeyEvent.KEYCODE_CHANNEL_UP || code == android.view.KeyEvent.KEYCODE_CHANNEL_DOWN)) {
                    if (code == android.view.KeyEvent.KEYCODE_CHANNEL_UP && hasNext) {
                        requestEpisodeSwitch("nextEpisode");
                    } else if (code == android.view.KeyEvent.KEYCODE_CHANNEL_DOWN && hasPrev) {
                        requestEpisodeSwitch("prevEpisode");
                    }
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_NEXT && hasNext) {
                    requestEpisodeSwitch("nextEpisode");
                    return true;
                }
                if (code == android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS && hasPrev) {
                    requestEpisodeSwitch("prevEpisode");
                    return true;
                }
            }
            if (isTvDevice && !screenLocked) {
                if (tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE) {
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_LEFT) {
                        closeTvSideDrawer();
                        return true;
                    }
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_UP || code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                        List<View> rows = getVisibleFocusableChildren(tvDrawerList);
                        if (!rows.isEmpty()) {
                            View cur = getCurrentFocus();
                            int idx = rows.indexOf(cur);
                            int nextIdx = idx < 0
                                ? 0
                                : (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN
                                    ? Math.min(rows.size() - 1, idx + 1)
                                    : Math.max(0, idx - 1));
                            focusTvDrawerRow(rows.get(nextIdx));
                        }
                        return true;
                    }
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_CENTER
                        || code == android.view.KeyEvent.KEYCODE_ENTER) {
                        View cur = getCurrentFocus();
                        if (cur != null && isDescendantOf(cur, tvDrawerList)) {
                            swallowNextCenterKeyUp = true;
                            cur.performClick();
                            return true;
                        }
                        List<View> rows = getVisibleFocusableChildren(tvDrawerList);
                        if (!rows.isEmpty()) {
                            focusTvDrawerRow(rows.get(0));
                            return true;
                        }
                    }
                    return true;
                }
                if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE) {
                    return super.dispatchKeyEvent(event);
                }
                if (controlsVisible && !isLiveStream && seekBar != null && seekBar.hasFocus()
                    && (code == android.view.KeyEvent.KEYCODE_DPAD_LEFT || code == android.view.KeyEvent.KEYCODE_DPAD_RIGHT)) {
                    int rep = event.getRepeatCount();
                    long stepMs = rep >= 6 ? 60_000L : (rep >= 2 ? 30_000L : 10_000L);
                    long delta = code == android.view.KeyEvent.KEYCODE_DPAD_LEFT ? -stepMs : stepMs;
                    seekByMs(delta);
                    if (player != null && player.getDuration() > 0) {
                        seekBar.setProgress((int) Math.min(player.getCurrentPosition(), player.getDuration()));
                    }
                    String posStr = player != null ? formatMs((int) Math.max(0L, player.getCurrentPosition())) : "";
                    showHud((delta < 0 ? "« " : "") + (stepMs / 1000L) + "s" + (delta > 0 ? " »" : "") + "  ·  " + posStr);
                    scheduleHideControls();
                    return true;
                }
                if (!controlsVisible) {
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_CENTER || code == android.view.KeyEvent.KEYCODE_ENTER) {
                        if (nextUpBanner != null && nextUpBanner.getVisibility() == View.VISIBLE && hasNext) {
                            handler.removeCallbacks(autoNextTick);
                            nextUpBanner.setVisibility(View.GONE);
                            swallowNextCenterKeyUp = true;
                            requestEpisodeSwitch("nextEpisode");
                            return true;
                        }
                        if (skipIntroBar != null && skipIntroBar.getVisibility() == View.VISIBLE && hasValidIntroSegment()) {
                            swallowNextCenterKeyUp = true;
                            performSkipIntro();
                            return true;
                        }
                        swallowNextCenterKeyUp = true;
                        setControlsVisible(true);
                        focusDefaultPlayerControl();
                        return true;
                    }
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_LEFT) {
                        if (isLiveStream) {
                            if (hasPrev) {
                                requestEpisodeSwitch("prevEpisode");
                            } else {
                                setControlsVisible(true);
                                focusDefaultPlayerControl();
                            }
                            return true;
                        }
                        int rep = event.getRepeatCount();
                        long stepMs = rep >= 6 ? 60_000L : (rep >= 2 ? 30_000L : 10_000L);
                        seekByMs(-stepMs);
                        String posStr = player != null ? formatMs((int) Math.max(0L, player.getCurrentPosition())) : "";
                        showHud("« " + (stepMs / 1000L) + "s  ·  " + posStr);
                        return true;
                    }
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) {
                        if (isLiveStream) {
                            if (hasNext) {
                                requestEpisodeSwitch("nextEpisode");
                            } else {
                                setControlsVisible(true);
                                focusDefaultPlayerControl();
                            }
                            return true;
                        }
                        int rep = event.getRepeatCount();
                        long stepMs = rep >= 6 ? 60_000L : (rep >= 2 ? 30_000L : 10_000L);
                        seekByMs(stepMs);
                        String posStr = player != null ? formatMs((int) Math.max(0L, player.getCurrentPosition())) : "";
                        showHud((stepMs / 1000L) + "s »  ·  " + posStr);
                        return true;
                    }
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_UP
                        || code == android.view.KeyEvent.KEYCODE_DPAD_DOWN
                        || code == android.view.KeyEvent.KEYCODE_MENU) {
                        setControlsVisible(true);
                        if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN && skipIntroBar != null
                            && skipIntroBar.getVisibility() == View.VISIBLE && skipIntroBar.getChildCount() > 0) {
                            requestTvFocus(skipIntroBar.getChildAt(0));
                        } else if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                            if (!focusPreferredPill()) focusDefaultPlayerControl();
                        } else {
                            focusDefaultPlayerControl();
                        }
                        return true;
                    }
                } else {
                    if (code == android.view.KeyEvent.KEYCODE_DPAD_UP
                        || code == android.view.KeyEvent.KEYCODE_DPAD_DOWN
                        || code == android.view.KeyEvent.KEYCODE_DPAD_LEFT
                        || code == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) {
                        if (handleTvOverlayDpad(code)) {
                            scheduleHideControls();
                            return true;
                        }
                    } else if (code == android.view.KeyEvent.KEYCODE_DPAD_CENTER
                        || code == android.view.KeyEvent.KEYCODE_ENTER) {
                        View cur = getCurrentFocus();
                        if (seekBar != null && cur == seekBar) {
                            swallowNextCenterKeyUp = true;
                            togglePlayPause();
                            showHud(player != null && player.isPlaying() ? tr("Playing", "Воспроизведение") : tr("Paused", "Пауза"));
                            scheduleHideControls();
                            return true;
                        }
                        if (isValidPlayerFocus(cur)) {
                            swallowNextCenterKeyUp = true;
                            cur.performClick();
                            scheduleHideControls();
                            return true;
                        }
                        swallowNextCenterKeyUp = true;
                        focusDefaultPlayerControl();
                        scheduleHideControls();
                        return true;
                    }
                    scheduleHideControls();
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private void readExtras() {
        Intent in = getIntent();
        streamUrl = safeStr(in.getStringExtra(EXTRA_URL));
        fallbackUrl = safeStr(in.getStringExtra(EXTRA_FALLBACK_URL));
        title = safeStr(in.getStringExtra(EXTRA_TITLE));
        if (title.isEmpty()) title = "Movie";
        referer = safeStr(in.getStringExtra(EXTRA_REFERER));
        userAgent = safeStr(in.getStringExtra(EXTRA_USER_AGENT));
        cookie = safeStr(in.getStringExtra(EXTRA_COOKIE));
        resumeMs = in.getIntExtra(EXTRA_RESUME_MS, 0);
        currentQualityIndex = in.getIntExtra(EXTRA_QUALITY_INDEX, 0);
        currentTranslatorId = safeStr(in.getStringExtra(EXTRA_TRANSLATOR_ID));
        currentSubtitleIndex = in.getIntExtra(EXTRA_SUBTITLE_INDEX, -1);
        subtitleOffsetMs = in.getIntExtra(EXTRA_SUBTITLE_OFFSET_MS, 0);
        hasPrev = in.getBooleanExtra(EXTRA_HAS_PREV, false);
        hasNext = in.getBooleanExtra(EXTRA_HAS_NEXT, false);
        mediaKey = safeStr(in.getStringExtra(EXTRA_MEDIA_KEY));
        imdbId = safeStr(in.getStringExtra(EXTRA_IMDB_ID));
        isSeries = in.getBooleanExtra(EXTRA_IS_SERIES, false);
        explicitLiveStream = (mediaKey.isEmpty() || mediaKey.startsWith("live_")) && imdbId.isEmpty() && !isSeries;
        isLiveStream = explicitLiveStream;
        season = safeStr(in.getStringExtra(EXTRA_SEASON));
        episode = safeStr(in.getStringExtra(EXTRA_EPISODE));
        autoNextEnabled = in.getBooleanExtra(EXTRA_AUTO_NEXT, true);
        isRu = "ru".equalsIgnoreCase(safeStr(in.getStringExtra(EXTRA_LANG)));
        posterUrl = safeStr(in.getStringExtra(EXTRA_POSTER_URL));

        parseStreamsArray(safeStr(in.getStringExtra(EXTRA_STREAMS_JSON)), safeStr(in.getStringExtra(EXTRA_QUALITIES_JSON)));
        parseTranslatorsArray(safeStr(in.getStringExtra(EXTRA_TRANSLATORS_JSON)));
        parseSubtitlesArray(safeStr(in.getStringExtra(EXTRA_SUBTITLES_JSON)));
    }

    private void parseStreamsArray(String streamsJson, String qualitiesJson) {
        streams.clear();
        qualities.clear();
        if (!streamsJson.isEmpty()) {
            try {
                JSONArray arr = new JSONArray(streamsJson);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    String q = o.optString("quality", "");
                    String u = o.optString("url", "");
                    String mp4 = o.optString("mp4Url", "");
                    if (!q.isEmpty() && !u.isEmpty()) {
                        streams.add(new StreamVariant(q, u, mp4));
                        qualities.add(q);
                    }
                }
            } catch (Exception ignored) {}
        }
        if (qualities.isEmpty() && !qualitiesJson.isEmpty()) {
            try {
                JSONArray qArr = new JSONArray(qualitiesJson);
                for (int i = 0; i < qArr.length(); i++) {
                    String q = qArr.optString(i, "");
                    if (!q.isEmpty()) qualities.add(q);
                }
            } catch (Exception ignored) {}
        }
    }

    private void parseTranslatorsArray(String translatorsJson) {
        translators.clear();
        try {
            JSONArray tArr = new JSONArray(translatorsJson);
            for (int i = 0; i < tArr.length(); i++) {
                JSONObject o = tArr.optJSONObject(i);
                if (o != null && !o.optString("id", "").isEmpty()) {
                    translators.add(new AudioTrack(o.optString("id"), o.optString("name", "Audio " + (i + 1))));
                }
            }
        } catch (Exception ignored) {}
    }

    private void parseSubtitlesArray(String subtitlesJson) {
        subtitles.clear();
        try {
            JSONArray sArr = new JSONArray(subtitlesJson);
            for (int i = 0; i < sArr.length(); i++) {
                JSONObject o = sArr.optJSONObject(i);
                if (o != null && !o.optString("url", "").isEmpty()) {
                    subtitles.add(new SubTrack(
                        o.optString("label", "Subtitle " + (i + 1)),
                        o.optString("url"),
                        o.optString("lang", "en")
                    ));
                }
            }
        } catch (Exception ignored) {}
    }

    @SuppressLint("ClickableViewAccessibility")
    private FrameLayout buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setClipChildren(false);
        root.setClipToPadding(false);

        playerView = new PlayerView(this);
        playerView.setUseController(false);
        playerView.setKeepScreenOn(false);
        playerView.setFocusable(false);
        playerView.setFocusableInTouchMode(false);
        playerView.setDescendantFocusability(android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        playerView.setResizeMode(RESIZE_MODES[resizeModeIndex]);
        root.addView(playerView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.CENTER
        ));

        View gestureLayer = new View(this);
        gestureLayer.setFocusable(false);
        gestureLayer.setFocusableInTouchMode(false);
        setupGestures(gestureLayer);
        root.addView(gestureLayer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        // Live Subtitle overlay
        subtitleView = new TextView(this);
        subtitleView.setTypeface(Typeface.DEFAULT_BOLD);
        subtitleView.setGravity(Gravity.CENTER);
        subtitleView.setPadding(dp(14), dp(6), dp(14), dp(6));
        subtitleView.setShadowLayer(4f, 0f, 2f, Color.BLACK);
        subtitleView.setVisibility(View.GONE);
        FrameLayout.LayoutParams subLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        subLp.bottomMargin = dp(34);
        subLp.leftMargin = dp(20);
        subLp.rightMargin = dp(20);
        root.addView(subtitleView, subLp);

        // Gesture HUD pill (Netflix obsidian + red border accent)
        gestureHud = new TextView(this);
        gestureHud.setTextColor(Color.WHITE);
        gestureHud.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        gestureHud.setTypeface(Typeface.DEFAULT_BOLD);
        gestureHud.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable hudBg = new GradientDrawable();
        hudBg.setColor(Color.parseColor("#DD141414"));
        hudBg.setCornerRadius(dp(8));
        hudBg.setStroke(dp(1), Color.parseColor("#AAFFFFFF"));
        gestureHud.setBackground(hudBg);
        gestureHud.setVisibility(View.GONE);
        FrameLayout.LayoutParams hudLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        );
        hudLp.bottomMargin = dp(86);
        root.addView(gestureHud, hudLp);

        // Screen Unlock button (visible only when locked)
        unlockBtn = makePillButton(tr("Unlock", "Разблокировать"), true, v -> setScreenLocked(false));
        unlockBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_player_unlock, 0, 0, 0);
        unlockBtn.setCompoundDrawablePadding(dp(6));
        unlockBtn.setGravity(Gravity.CENTER_VERTICAL);
        unlockBtn.setVisibility(View.GONE);
        FrameLayout.LayoutParams unlockLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.CENTER_HORIZONTAL
        );
        unlockLp.topMargin = dp(22);
        root.addView(unlockBtn, unlockLp);

        // Auto-next episode floating banner (Netflix OLED style)
        nextUpBanner = new LinearLayout(this);
        nextUpBanner.setOrientation(LinearLayout.HORIZONTAL);
        nextUpBanner.setGravity(Gravity.CENTER_VERTICAL);
        nextUpBanner.setClipChildren(false);
        nextUpBanner.setClipToPadding(false);
        nextUpBanner.setPadding(dp(14), dp(10), dp(10), dp(10));
        GradientDrawable nextBg = new GradientDrawable();
        nextBg.setColor(Color.parseColor("#EB141414"));
        nextBg.setCornerRadius(dp(8));
        nextBg.setStroke(dp(1), Color.parseColor("#88E50914"));
        nextUpBanner.setBackground(nextBg);
        nextUpBanner.setVisibility(View.GONE);

        nextUpLabel = new TextView(this);
        nextUpLabel.setTextColor(Color.WHITE);
        nextUpLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        nextUpLabel.setTypeface(Typeface.DEFAULT_BOLD);
        nextUpLabel.setPadding(0, 0, dp(10), 0);
        nextUpBanner.addView(nextUpLabel);

        TextView nextUpNowBtn = makePillButton(tr("Play Next ▶", "След. ▶"), true, v -> {
            handler.removeCallbacks(autoNextTick);
            nextUpBanner.setVisibility(View.GONE);
            requestEpisodeSwitch("nextEpisode");
        });
        nextUpBanner.addView(nextUpNowBtn);

        ImageView cancelNextBtn = makeIconPillButton(R.drawable.ic_player_close, v -> {
            autoNextCancelled = true;
            handler.removeCallbacks(autoNextTick);
            nextUpBanner.setVisibility(View.GONE);
        });
        LinearLayout.LayoutParams cancelLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cancelLp.leftMargin = dp(6);
        nextUpBanner.addView(cancelNextBtn, cancelLp);

        FrameLayout.LayoutParams nextLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.END
        );
        nextLp.bottomMargin = dp(96);
        nextLp.rightMargin = dp(18);

        buildControlsOverlay(root);
        buildLoadingOverlay(root);
        buildErrorOverlay(root);
        // Add Next Up banner above controls overlay so taps/D-pad work even while controls are shown
        root.addView(nextUpBanner, nextLp);
        buildSkipIntroBar(root);
        applyInsetsToRoot(root);
        setLoadingVisible(true, isLiveStream
            ? tr("Connecting to live channel...", "Подключение к каналу...")
            : tr("Loading video...", "Загрузка видео..."));
        return root;
    }

    private void buildLoadingOverlay(FrameLayout root) {
        loadingOverlay = new LinearLayout(this);
        loadingOverlay.setOrientation(LinearLayout.VERTICAL);
        loadingOverlay.setGravity(Gravity.CENTER);
        loadingOverlay.setPadding(dp(28), dp(22), dp(28), dp(22));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(Color.parseColor("#E6111116"));
        cardBg.setCornerRadius(dp(16));
        cardBg.setStroke(dp(1), Color.parseColor("#2AFFFFFF"));
        loadingOverlay.setBackground(cardBg);
        loadingOverlay.setClickable(false);
        loadingOverlay.setFocusable(false);

        FrameLayout ringBox = new FrameLayout(this);
        loadingPulseRing = new View(this);
        GradientDrawable pulseBg = new GradientDrawable();
        pulseBg.setShape(GradientDrawable.OVAL);
        pulseBg.setColor(Color.TRANSPARENT);
        pulseBg.setStroke(dp(2), Color.parseColor("#B8E50914"));
        loadingPulseRing.setBackground(pulseBg);
        ringBox.addView(loadingPulseRing, new FrameLayout.LayoutParams(dp(58), dp(58), Gravity.CENTER));

        spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        spinner.setIndeterminateTintList(ColorStateList.valueOf(Color.parseColor("#E50914")));
        ringBox.addView(spinner, new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.CENTER));
        loadingOverlay.addView(ringBox, new LinearLayout.LayoutParams(dp(64), dp(64)));

        loadingTitleView = new TextView(this);
        loadingTitleView.setText(title);
        loadingTitleView.setTextColor(Color.WHITE);
        loadingTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        loadingTitleView.setTypeface(Typeface.DEFAULT_BOLD);
        loadingTitleView.setGravity(Gravity.CENTER);
        loadingTitleView.setSingleLine(true);
        loadingTitleView.setEllipsize(TextUtils.TruncateAt.END);
        loadingTitleView.setMaxWidth(dp(260));
        LinearLayout.LayoutParams ltLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        ltLp.topMargin = dp(12);
        loadingOverlay.addView(loadingTitleView, ltLp);

        loadingSubView = new TextView(this);
        loadingSubView.setText(tr("Connecting...", "Подключение..."));
        loadingSubView.setTextColor(Color.parseColor("#B8B8C0"));
        loadingSubView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        loadingSubView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lsLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lsLp.topMargin = dp(4);
        loadingOverlay.addView(loadingSubView, lsLp);

        root.addView(loadingOverlay, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));
    }

    private void buildErrorOverlay(FrameLayout root) {
        errorOverlay = new LinearLayout(this);
        errorOverlay.setOrientation(LinearLayout.VERTICAL);
        errorOverlay.setGravity(Gravity.CENTER);
        errorOverlay.setPadding(dp(28), dp(24), dp(28), dp(24));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#F0141418"));
        bg.setCornerRadius(dp(16));
        bg.setStroke(dp(1), Color.parseColor("#33FFFFFF"));
        errorOverlay.setBackground(bg);
        errorOverlay.setVisibility(View.GONE);
        errorOverlay.setFocusable(false);

        errorTitleView = new TextView(this);
        errorTitleView.setTextColor(Color.WHITE);
        errorTitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        errorTitleView.setTypeface(Typeface.DEFAULT_BOLD);
        errorTitleView.setGravity(Gravity.CENTER);
        errorTitleView.setMaxWidth(dp(340));
        errorOverlay.addView(errorTitleView);

        errorMsgView = new TextView(this);
        errorMsgView.setTextColor(Color.parseColor("#CCCCCC"));
        errorMsgView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        errorMsgView.setGravity(Gravity.CENTER);
        errorMsgView.setMaxWidth(dp(340));
        LinearLayout.LayoutParams emLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        emLp.topMargin = dp(8);
        errorOverlay.addView(errorMsgView, emLp);

        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        btnRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams brLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        brLp.topMargin = dp(18);

        errorRetryBtn = makePillButton(tr("Retry", "Повторить"), true, v -> {
            hideErrorOverlay();
            failedLiveUrl = "";
            triedFallback = false;
            triedStreamIndices.clear();
            triedStreamIndices.add(currentQualityIndex);
            activeCleanStreamUrl = "";
            autoRefreshAttempts = 0;
            long pos = (!isLiveStream && player != null) ? Math.max(0L, player.getCurrentPosition()) : 0L;
            if (!isLiveStream && streamSwitchListener != null) {
                requestStreamRefresh(pos / 1000L, false, tr("Playback failed", "Ошибка воспроизведения"));
                return;
            }
            setLoadingVisible(true, isLiveStream
                ? tr("Reconnecting to channel...", "Переподключение к каналу...")
                : tr("Reloading video...", "Перезагрузка видео..."));
            loadMediaIntoPlayer(streamUrl, pos);
        });
        btnRow.addView(errorRetryBtn);

        TextView errBackBtn = makePillButton(tr("Back", "Назад"), false, v -> finishWithAction("closed"));
        LinearLayout.LayoutParams ebLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        ebLp.leftMargin = dp(12);
        btnRow.addView(errBackBtn, ebLp);

        errorOverlay.addView(btnRow, brLp);
        root.addView(errorOverlay, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));
    }

    private void showErrorOverlay(String msg) {
        if (errorOverlay == null) return;
        if (errorTitleView != null) errorTitleView.setText(title.isEmpty() ? tr("Playback error", "Ошибка воспроизведения") : title);
        if (errorMsgView != null) errorMsgView.setText(msg == null ? "" : msg);
        errorOverlay.setVisibility(View.VISIBLE);
        errorOverlay.bringToFront();
        if (playPauseBtn != null) playPauseBtn.setVisibility(View.INVISIBLE);
        if (isTvDevice && errorRetryBtn != null) {
            errorRetryBtn.post(errorRetryBtn::requestFocus);
        }
    }

    private void hideErrorOverlay() {
        if (errorOverlay != null) errorOverlay.setVisibility(View.GONE);
        if (!isLoadingOverlayVisible && playPauseBtn != null) playPauseBtn.setVisibility(View.VISIBLE);
    }

    private void requestTvFocus(View target) {
        if (target == null || target.getVisibility() != View.VISIBLE || !target.isFocusable()) return;
        target.requestFocus();
        target.post(() -> {
            if (!isFinishing() && !isDestroyed() && target.getVisibility() == View.VISIBLE && !target.hasFocus()) {
                boolean errOpen = errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE;
                boolean drawerOpen = tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE;
                if (drawerOpen || errOpen || controlsVisible) {
                    target.requestFocus();
                }
            }
        });
    }

    private List<View> getVisiblePills() {
        List<View> list = new ArrayList<>();
        if (pillsRow == null) return list;
        for (int i = 0; i < pillsRow.getChildCount(); i++) {
            View child = pillsRow.getChildAt(i);
            if (child != null && child.getVisibility() == View.VISIBLE && child.isFocusable()) {
                list.add(child);
            }
        }
        return list;
    }

    private boolean focusPill(View pill) {
        if (pill == null || pill.getVisibility() != View.VISIBLE || !pill.isFocusable()) return false;
        lastFocusedPill = pill;
        requestTvFocus(pill);
        if (pillsScroll != null) {
            pillsScroll.post(() -> {
                if (pillsScroll == null || pill.getWidth() <= 0) return;
                int left = pill.getLeft();
                int right = pill.getRight();
                int scrollX = pillsScroll.getScrollX();
                int width = pillsScroll.getWidth();
                int pad = dp(24);
                if (width <= 0) return;
                if (left - pad < scrollX) {
                    pillsScroll.smoothScrollTo(Math.max(0, left - pad), 0);
                } else if (right + pad > scrollX + width) {
                    pillsScroll.smoothScrollTo(Math.max(0, right + pad - width), 0);
                }
            });
        }
        return true;
    }

    private boolean focusPreferredPill() {
        List<View> pills = getVisiblePills();
        if (pills.isEmpty()) return false;
        if (lastFocusedPill != null && pills.contains(lastFocusedPill)) {
            return focusPill(lastFocusedPill);
        }
        return focusPill(pills.get(0));
    }

    private boolean isDescendantOf(View view, android.view.ViewGroup parent) {
        if (view == null || parent == null) return false;
        android.view.ViewParent p = view.getParent();
        while (p != null) {
            if (p == parent) return true;
            p = p.getParent();
        }
        return false;
    }

    private List<View> getVisibleFocusableChildren(android.view.ViewGroup group) {
        List<View> list = new ArrayList<>();
        if (group == null || group.getVisibility() != View.VISIBLE) return list;
        for (int i = 0; i < group.getChildCount(); i++) {
            View child = group.getChildAt(i);
            if (child != null && child.getVisibility() == View.VISIBLE && child.isFocusable()) {
                list.add(child);
            }
        }
        return list;
    }

    private boolean isValidPlayerFocus(View v) {
        if (v == null || v.getVisibility() != View.VISIBLE || !v.isShown()) return false;
        if (v == backBtn || v == playPauseBtn || v == seekBar || v == liveBadgeText) return true;
        if (isDescendantOf(v, pillsRow)) return true;
        if (skipIntroBar != null && skipIntroBar.getVisibility() == View.VISIBLE && isDescendantOf(v, skipIntroBar)) return true;
        return nextUpBanner != null && nextUpBanner.getVisibility() == View.VISIBLE && isDescendantOf(v, nextUpBanner);
    }

    private boolean isSeekBarFocusableNow() {
        return !isLiveStream && seekBar != null && seekBar.getVisibility() == View.VISIBLE && seekBar.isFocusable();
    }

    private boolean isLiveBadgeFocusableNow() {
        return isLiveStream && liveBadgeText != null && liveBadgeText.getVisibility() == View.VISIBLE && liveBadgeText.isFocusable();
    }

    private boolean handleTvOverlayDpad(int code) {
        View cur = getCurrentFocus();
        if (!isValidPlayerFocus(cur)) {
            if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                if (!focusPreferredPill()) focusDefaultPlayerControl();
            } else {
                focusDefaultPlayerControl();
            }
            return true;
        }

        if (cur == backBtn) {
            if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                if (playPauseBtn != null && playPauseBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(playPauseBtn);
                } else if (isSeekBarFocusableNow()) {
                    requestTvFocus(seekBar);
                } else if (isLiveBadgeFocusableNow()) {
                    requestTvFocus(liveBadgeText);
                } else {
                    focusPreferredPill();
                }
            }
            return true;
        }

        if (cur == playPauseBtn) {
            if (code == android.view.KeyEvent.KEYCODE_DPAD_UP) {
                if (backBtn != null && backBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(backBtn);
                }
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                if (isSeekBarFocusableNow()) {
                    requestTvFocus(seekBar);
                } else if (isLiveBadgeFocusableNow()) {
                    requestTvFocus(liveBadgeText);
                } else {
                    focusPreferredPill();
                }
            }
            return true;
        }

        if (cur == liveBadgeText) {
            if (code == android.view.KeyEvent.KEYCODE_DPAD_UP) {
                if (playPauseBtn != null && playPauseBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(playPauseBtn);
                } else if (backBtn != null && backBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(backBtn);
                }
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                focusPreferredPill();
            }
            return true;
        }

        if (cur == seekBar) {
            if (code == android.view.KeyEvent.KEYCODE_DPAD_UP) {
                List<View> skipBtns = getVisibleFocusableChildren(skipIntroBar);
                List<View> nextBtns = getVisibleFocusableChildren(nextUpBanner);
                if (!skipBtns.isEmpty()) {
                    requestTvFocus(skipBtns.get(0));
                } else if (!nextBtns.isEmpty()) {
                    requestTvFocus(nextBtns.get(0));
                } else if (playPauseBtn != null && playPauseBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(playPauseBtn);
                } else if (backBtn != null && backBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(backBtn);
                }
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                focusPreferredPill();
            }
            return true;
        }

        if (isDescendantOf(cur, pillsRow)) {
            List<View> pills = getVisiblePills();
            int idx = pills.indexOf(cur);
            if (code == android.view.KeyEvent.KEYCODE_DPAD_LEFT) {
                if (idx > 0) focusPill(pills.get(idx - 1));
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) {
                if (idx >= 0 && idx + 1 < pills.size()) focusPill(pills.get(idx + 1));
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_UP) {
                if (isSeekBarFocusableNow()) {
                    requestTvFocus(seekBar);
                } else if (isLiveBadgeFocusableNow()) {
                    requestTvFocus(liveBadgeText);
                } else {
                    List<View> skipBtns = getVisibleFocusableChildren(skipIntroBar);
                    List<View> nextBtns = getVisibleFocusableChildren(nextUpBanner);
                    if (!skipBtns.isEmpty()) {
                        requestTvFocus(skipBtns.get(0));
                    } else if (!nextBtns.isEmpty()) {
                        requestTvFocus(nextBtns.get(0));
                    } else if (playPauseBtn != null && playPauseBtn.getVisibility() == View.VISIBLE) {
                        requestTvFocus(playPauseBtn);
                    } else if (backBtn != null && backBtn.getVisibility() == View.VISIBLE) {
                        requestTvFocus(backBtn);
                    }
                }
            }
            return true;
        }

        android.view.ViewGroup floatingBar = null;
        if (skipIntroBar != null && skipIntroBar.getVisibility() == View.VISIBLE && isDescendantOf(cur, skipIntroBar)) {
            floatingBar = skipIntroBar;
        } else if (nextUpBanner != null && nextUpBanner.getVisibility() == View.VISIBLE && isDescendantOf(cur, nextUpBanner)) {
            floatingBar = nextUpBanner;
        }
        if (floatingBar != null) {
            List<View> btns = getVisibleFocusableChildren(floatingBar);
            int idx = btns.indexOf(cur);
            if (code == android.view.KeyEvent.KEYCODE_DPAD_LEFT) {
                if (idx > 0) requestTvFocus(btns.get(idx - 1));
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_RIGHT) {
                if (idx >= 0 && idx + 1 < btns.size()) requestTvFocus(btns.get(idx + 1));
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_UP) {
                if (playPauseBtn != null && playPauseBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(playPauseBtn);
                } else if (backBtn != null && backBtn.getVisibility() == View.VISIBLE) {
                    requestTvFocus(backBtn);
                }
            } else if (code == android.view.KeyEvent.KEYCODE_DPAD_DOWN) {
                if (isSeekBarFocusableNow()) {
                    requestTvFocus(seekBar);
                } else {
                    focusPreferredPill();
                }
            }
            return true;
        }

        return false;
    }

    private void focusDefaultPlayerControl() {
        if (errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE && errorRetryBtn != null) {
            requestTvFocus(errorRetryBtn);
            return;
        }
        if (playPauseBtn != null && playPauseBtn.getVisibility() == View.VISIBLE) {
            requestTvFocus(playPauseBtn);
        } else if (isSeekBarFocusableNow()) {
            requestTvFocus(seekBar);
        } else if (!focusPreferredPill() && backBtn != null && backBtn.getVisibility() == View.VISIBLE) {
            requestTvFocus(backBtn);
        }
    }

    private void setLoadingVisible(boolean visible, String statusText) {
        isLoadingOverlayVisible = visible;
        if (visible) hideErrorOverlay();
        if (loadingTitleView != null) {
            loadingTitleView.setText(title);
            loadingTitleView.setVisibility(title.isEmpty() ? View.GONE : View.VISIBLE);
        }
        if (loadingSubView != null && statusText != null && !statusText.isEmpty()) {
            loadingSubView.setText(statusText);
        }
        if (playPauseBtn != null) {
            boolean errShown = errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE;
            playPauseBtn.setVisibility((visible || errShown) ? View.INVISIBLE : View.VISIBLE);
        }
        if (loadingOverlay != null) {
            loadingOverlay.setVisibility(visible ? View.VISIBLE : View.GONE);
        }
        if (visible) {
            if (loadingPulseAnim == null && loadingPulseRing != null) {
                loadingPulseAnim = android.animation.ObjectAnimator.ofPropertyValuesHolder(
                    loadingPulseRing,
                    android.animation.PropertyValuesHolder.ofFloat("scaleX", 0.88f, 1.16f),
                    android.animation.PropertyValuesHolder.ofFloat("scaleY", 0.88f, 1.16f),
                    android.animation.PropertyValuesHolder.ofFloat("alpha", 0.72f, 0.14f)
                );
                loadingPulseAnim.setDuration(900L);
                loadingPulseAnim.setRepeatCount(android.animation.ValueAnimator.INFINITE);
                loadingPulseAnim.setRepeatMode(android.animation.ValueAnimator.REVERSE);
            }
            if (loadingPulseAnim != null && !loadingPulseAnim.isStarted()) {
                loadingPulseAnim.start();
            }
        } else {
            if (loadingPulseAnim != null) loadingPulseAnim.cancel();
            if (isTvDevice && controlsVisible) {
                View cur = getCurrentFocus();
                if (cur == null || !cur.isShown()) {
                    focusDefaultPlayerControl();
                }
            }
        }
    }

    private void buildSkipIntroBar(FrameLayout root) {
        // Skip Intro (series episodes with verified IntroDB timestamps only; auto-hides after 10s).
        // Padding + clipChildren=false prevent the TV focus scale/outline from being clipped.
        skipIntroBar = new LinearLayout(this);
        skipIntroBar.setOrientation(LinearLayout.HORIZONTAL);
        skipIntroBar.setGravity(Gravity.CENTER_VERTICAL);
        skipIntroBar.setClipChildren(false);
        skipIntroBar.setClipToPadding(false);
        skipIntroBar.setPadding(dp(8), dp(8), dp(8), dp(8));
        skipIntroBar.setVisibility(View.GONE);
        TextView skipIntroBtn = makePillButton(tr("Skip intro", "Пропустить заставку"), false, v -> performSkipIntro());
        skipIntroBar.addView(skipIntroBtn);
        ImageView skipIntroCloseBtn = makeIconPillButton(R.drawable.ic_player_close, v -> {
            skipIntroDone = true;
            skipIntroBar.clearFocus();
            skipIntroBar.setVisibility(View.GONE);
        });
        LinearLayout.LayoutParams skipCloseLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        skipCloseLp.leftMargin = dp(6);
        skipIntroBar.addView(skipIntroCloseBtn, skipCloseLp);
        FrameLayout.LayoutParams skipLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.END
        );
        skipLp.bottomMargin = dp(132);
        skipLp.rightMargin = dp(12);
        root.addView(skipIntroBar, skipLp);
    }

    private void buildControlsOverlay(FrameLayout root) {
        // Netflix-style pure black gradient controls overlay (non-clickable so double-tap passes through to gestureLayer)
        overlay = new FrameLayout(this);
        overlay.setFocusable(false);
        overlay.setFocusableInTouchMode(false);
        overlay.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        overlay.setClipChildren(false);
        overlay.setClipToPadding(false);

        // Top gradient bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setClickable(!isTvDevice);
        topBar.setFocusable(false);
        topBar.setFocusableInTouchMode(false);
        topBar.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        topBar.setClipChildren(false);
        topBar.setClipToPadding(false);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(
            dp(isTvDevice ? 28 : 14),
            dp(isTvDevice ? 22 : 14),
            dp(isTvDevice ? 28 : 14),
            dp(18)
        );
        topBar.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.parseColor("#E0000000"), Color.TRANSPARENT}
        ));

        backBtn = makeIconPillButton(R.drawable.ic_player_back, v -> enterPipOrClose());
        topBar.addView(backBtn);

        titleView = new TextView(this);
        titleView.setText(title);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        titleLp.leftMargin = dp(12);
        titleLp.rightMargin = dp(10);
        topBar.addView(titleView, titleLp);

        orientLockBtn = makePillButton(tr("Auto", "Авто"), false, v -> showOrientationPicker());
        orientLockBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_player_orient_auto, 0, 0, 0);
        orientLockBtn.setCompoundDrawablePadding(dp(5));
        orientLockBtn.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams orientLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        orientLp.rightMargin = dp(6);
        if (isTvDevice) orientLockBtn.setVisibility(View.GONE);
        topBar.addView(orientLockBtn, orientLp);

        ImageView lockBtn = makeIconPillButton(R.drawable.ic_player_lock, v -> setScreenLocked(true));
        lockBtn.setContentDescription(tr("Lock screen", "Блокировка экрана"));
        LinearLayout.LayoutParams lockLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lockLp.rightMargin = dp(6);
        if (isTvDevice) lockBtn.setVisibility(View.GONE);
        topBar.addView(lockBtn, lockLp);

        ImageView castBtn = makeIconPillButton(R.drawable.ic_player_cast, v -> finishWithAction("castFromPhone"));
        castBtn.setContentDescription(tr("Cast to TV", "Трансляция на ТВ"));
        if (isTvDevice) castBtn.setVisibility(View.GONE);
        topBar.addView(castBtn);

        overlay.addView(topBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Center Play/Pause circle only (YouTube style — double-tap left/right seeks ±10s anytime)
        playPauseBtn = makeCircleIconButton(R.drawable.ic_media_pause, 72, true, v -> togglePlayPause());
        overlay.addView(playPauseBtn, new FrameLayout.LayoutParams(
            dp(72), dp(72), Gravity.CENTER
        ));

        // Bottom bar: Netflix red scrubber + scrollable pills
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setClickable(!isTvDevice);
        bottomBar.setFocusable(false);
        bottomBar.setFocusableInTouchMode(false);
        bottomBar.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        bottomBar.setClipChildren(false);
        bottomBar.setClipToPadding(false);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setPadding(
            dp(isTvDevice ? 28 : 16),
            dp(22),
            dp(isTvDevice ? 28 : 16),
            dp(isTvDevice ? 28 : 14)
        );
        bottomBar.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[]{Color.parseColor("#E8000000"), Color.TRANSPARENT}
        ));

        scrubRow = new LinearLayout(this);
        scrubRow.setFocusable(false);
        scrubRow.setFocusableInTouchMode(false);
        scrubRow.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        scrubRow.setOrientation(LinearLayout.HORIZONTAL);
        scrubRow.setGravity(Gravity.CENTER_VERTICAL);
        scrubRow.setPadding(dp(8), dp(4), dp(8), dp(4));

        GradientDrawable scrubFocusedBg = new GradientDrawable();
        scrubFocusedBg.setColor(Color.parseColor("#26FFFFFF"));
        scrubFocusedBg.setCornerRadius(dp(10));
        scrubFocusedBg.setStroke(dp(2), Color.WHITE);

        elapsedText = new TextView(this);
        elapsedText.setText("0:00");
        elapsedText.setTextColor(Color.WHITE);
        elapsedText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        scrubRow.addView(elapsedText);

        seekBar = new SeekBar(this);
        seekBar.setMax(100);
        seekBar.setFocusable(true);
        seekBar.setFocusableInTouchMode(isTvDevice);
        ColorStateList redTint = ColorStateList.valueOf(Color.parseColor("#E50914"));
        seekBar.setProgressTintList(redTint);
        seekBar.setThumbTintList(redTint);
        seekBar.setProgressBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#44FFFFFF")));
        seekBar.setOnFocusChangeListener((v, hasFocus) -> {
            seekBar.setThumbTintList(ColorStateList.valueOf(hasFocus ? Color.WHITE : Color.parseColor("#E50914")));
            seekBar.setScaleY(hasFocus ? 1.5f : 1.0f);
            if (scrubRow != null) {
                scrubRow.setBackground(hasFocus ? scrubFocusedBg : null);
            }
        });
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar bar, int progress, boolean fromUser) {
                if (fromUser) elapsedText.setText(formatMs(progress));
            }
            @Override
            public void onStartTrackingTouch(SeekBar bar) {
                isSeeking = true;
                handler.removeCallbacks(hideControlsTask);
            }
            @Override
            public void onStopTrackingTouch(SeekBar bar) {
                isSeeking = false;
                if (player != null) {
                    pendingInitialSeekMs = 0L;
                    player.seekTo(bar.getProgress());
                    syncPlaybackNotification();
                }
                scheduleHideControls();
            }
        });
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        sbLp.leftMargin = dp(10);
        sbLp.rightMargin = dp(10);
        scrubRow.addView(seekBar, sbLp);

        durationText = new TextView(this);
        durationText.setText("0:00");
        durationText.setTextColor(Color.parseColor("#B3B3B3"));
        durationText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        scrubRow.addView(durationText);

        liveBadgeText = new TextView(this);
        liveBadgeText.setTextSize(TypedValue.COMPLEX_UNIT_SP, isTvDevice ? 13f : 12f);
        liveBadgeText.setTypeface(Typeface.DEFAULT_BOLD);
        liveBadgeText.setPadding(dp(12), dp(6), dp(12), dp(6));
        liveBadgeText.setClickable(true);
        liveBadgeText.setFocusable(true);
        liveBadgeText.setFocusableInTouchMode(isTvDevice);
        liveBadgeText.setOnFocusChangeListener((v, hasFocus) -> {
            updateLiveBadgeStyle();
            float sc = (isTvDevice && hasFocus) ? 1.08f : 1.0f;
            liveBadgeText.setScaleX(sc);
            liveBadgeText.setScaleY(sc);
        });
        liveBadgeText.setOnClickListener(v -> {
            jumpToLive();
            scheduleHideControls();
        });
        liveBadgeText.setVisibility(View.GONE);
        updateLiveBadgeStyle();
        scrubRow.addView(liveBadgeText);

        rotateBtn = makeIconPillButton(R.drawable.ic_player_rotate, v -> toggleOrientationManual());
        LinearLayout.LayoutParams rotLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        rotLp.leftMargin = dp(10);
        if (isTvDevice) rotateBtn.setVisibility(View.GONE);
        scrubRow.addView(rotateBtn, rotLp);

        bottomBar.addView(scrubRow);

        pillsScroll = new android.widget.HorizontalScrollView(this);
        pillsScroll.setHorizontalScrollBarEnabled(false);
        pillsScroll.setFocusable(false);
        pillsScroll.setFocusableInTouchMode(false);
        pillsScroll.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        pillsScroll.setClipChildren(false);
        pillsScroll.setClipToPadding(false);
        pillsRow = new LinearLayout(this);
        pillsRow.setFocusable(false);
        pillsRow.setFocusableInTouchMode(false);
        pillsRow.setDescendantFocusability(android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS);
        pillsRow.setClipChildren(false);
        pillsRow.setClipToPadding(false);
        pillsRow.setPadding(dp(2), dp(6), dp(2), dp(6));
        pillsRow.setOrientation(LinearLayout.HORIZONTAL);
        pillsRow.setGravity(Gravity.CENTER_VERTICAL);

        prevBtn = makePillButton(tr("Prev", "Пред."), false, v -> requestEpisodeSwitch("prevEpisode"));
        prevBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_player_prev, 0, 0, 0);
        prevBtn.setCompoundDrawablePadding(dp(4));
        prevBtn.setGravity(Gravity.CENTER_VERTICAL);
        prevBtn.setVisibility(hasPrev ? View.VISIBLE : View.GONE);
        addPillSpacing(pillsRow, prevBtn);

        qualityBtn = makePillButton(getQualityButtonLabel(), false, v -> showQualityPicker());
        qualityBtn.setVisibility(((!isLiveStream && !qualities.isEmpty()) || qualities.size() > 1) ? View.VISIBLE : View.GONE);
        addPillSpacing(pillsRow, qualityBtn);

        audioBtn = makePillButton(tr("Audio", "Озвучка"), false, v -> showAudioPicker());
        audioBtn.setVisibility((!isLiveStream && !translators.isEmpty()) ? View.VISIBLE : View.GONE);
        addPillSpacing(pillsRow, audioBtn);

        subBtn = makePillButton(getSubtitleButtonLabel(), false, v -> showSubtitlePicker());
        addPillSpacing(pillsRow, subBtn);

        subStyleBtn = makePillButton(tr("CC Style", "Стиль суб."), false, v -> showSubtitleStyleDialog());
        addPillSpacing(pillsRow, subStyleBtn);

        subMinusBtn = makePillButton("CC -0.5s", false, v -> nudgeSubtitleOffset(-500));
        subPlusBtn = makePillButton("CC +0.5s", false, v -> nudgeSubtitleOffset(500));
        addPillSpacing(pillsRow, subMinusBtn);
        addPillSpacing(pillsRow, subPlusBtn);
        updateQuickSubSyncVisibility();

        speedBtn = makePillButton("1.0x", false, v -> showSpeedPicker());
        addPillSpacing(pillsRow, speedBtn);

        zoomBtn = makePillButton(getResizeLabel(resizeModeIndex), false, v -> cycleResizeMode());
        addPillSpacing(pillsRow, zoomBtn);

        sleepBtn = makePillButton(tr("Sleep", "Сон"), false, v -> showSleepTimerDialog());
        sleepBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_player_sleep, 0, 0, 0);
        sleepBtn.setCompoundDrawablePadding(dp(5));
        sleepBtn.setGravity(Gravity.CENTER_VERTICAL);
        addPillSpacing(pillsRow, sleepBtn);

        nextBtn = makePillButton(tr("Next", "След."), false, v -> requestEpisodeSwitch("nextEpisode"));
        nextBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, R.drawable.ic_media_next, 0);
        nextBtn.setCompoundDrawablePadding(dp(4));
        nextBtn.setGravity(Gravity.CENTER_VERTICAL);
        nextBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);
        addPillSpacing(pillsRow, nextBtn);

        pillsScroll.addView(pillsRow);
        LinearLayout.LayoutParams prLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        prLp.topMargin = dp(10);
        bottomBar.addView(pillsScroll, prLp);

        overlay.addView(bottomBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        root.addView(overlay, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));
        applyLiveStreamUi(isLiveStream);
    }

    private void applyLiveStreamUi(boolean live) {
        int vodVis = live ? View.GONE : View.VISIBLE;
        if (elapsedText != null) elapsedText.setVisibility(vodVis);
        if (seekBar != null) {
            seekBar.setVisibility(vodVis);
            seekBar.setFocusable(!live);
            seekBar.setFocusableInTouchMode(!live && isTvDevice);
        }
        if (durationText != null) durationText.setVisibility(vodVis);
        if (liveBadgeText != null) {
            liveBadgeText.setVisibility(live ? View.VISIBLE : View.GONE);
            liveBadgeText.setFocusable(live);
            liveBadgeText.setFocusableInTouchMode(live && isTvDevice);
            if (live) updateLiveBadgeStyle();
        }
        if (speedBtn != null) speedBtn.setVisibility(live ? View.GONE : View.VISIBLE);
        if (subBtn != null) subBtn.setVisibility((live && subtitles.isEmpty()) ? View.GONE : View.VISIBLE);
        if (subStyleBtn != null) subStyleBtn.setVisibility((live && subtitles.isEmpty()) ? View.GONE : View.VISIBLE);
        if (prevBtn != null) prevBtn.setText(live ? tr("Prev Ch", "Пред. канал") : tr("Prev", "Пред."));
        if (nextBtn != null) nextBtn.setText(live ? tr("Next Ch", "След. канал") : tr("Next", "След."));
    }

    /**
     * Android 15 (targetSdk 35) draws edge-to-edge, so the front-camera cutout and transient
     * system bars can cover player buttons. Pad the controls overlay (never the video surface)
     * and shift floating pills by the same insets.
     */
    private void applyInsetsToRoot(FrameLayout root) {
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets safe = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            int dt = safe.top - insetTop;
            int dr = safe.right - insetRight;
            int db = safe.bottom - insetBottom;
            insetTop = safe.top;
            insetRight = safe.right;
            insetBottom = safe.bottom;
            if (overlay != null) overlay.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            shiftMargins(unlockBtn, dt, 0, 0);
            shiftMargins(nextUpBanner, 0, dr, db);
            shiftMargins(skipIntroBar, 0, dr, db);
            return windowInsets;
        });
    }

    private static void shiftMargins(View v, int dt, int dr, int db) {
        if (v == null || (dt == 0 && dr == 0 && db == 0)) return;
        if (!(v.getLayoutParams() instanceof FrameLayout.LayoutParams)) return;
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) v.getLayoutParams();
        lp.topMargin += dt;
        lp.rightMargin += dr;
        lp.bottomMargin += db;
        v.setLayoutParams(lp);
    }

    private void setScreenLocked(boolean locked) {
        screenLocked = locked;
        if (locked) {
            stopSpeedBoost();
            setControlsVisible(false);
            if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
            revealUnlockButton();
            showHud(tr("Screen locked", "Экран заблокирован"));
        } else {
            handler.removeCallbacks(hideUnlockTask);
            if (unlockBtn != null) unlockBtn.setVisibility(View.GONE);
            setControlsVisible(true);
            showHud(tr("Screen unlocked", "Экран разблокирован"));
        }
    }

    private void revealUnlockButton() {
        if (unlockBtn == null) return;
        unlockBtn.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideUnlockTask);
        handler.postDelayed(hideUnlockTask, 2800L);
    }

    private void applySubtitleAppearance() {
        if (subtitleView == null) return;
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSizeSp);
        subtitleView.setTextColor(subtitleColorMode == 1 ? Color.parseColor("#FFE047") : Color.WHITE);
        GradientDrawable subBg = new GradientDrawable();
        int bgColor = subtitleBgMode == 0
            ? Color.TRANSPARENT
            : (subtitleBgMode == 2 ? Color.parseColor("#E6000000") : Color.parseColor("#99000000"));
        subBg.setColor(bgColor);
        subBg.setCornerRadius(dp(6));
        subtitleView.setBackground(subBg);
    }

    private void updateQuickSubSyncVisibility() {
        int vis = currentSubtitleIndex >= 0 ? View.VISIBLE : View.GONE;
        if (subMinusBtn != null) subMinusBtn.setVisibility(vis);
        if (subPlusBtn != null) subPlusBtn.setVisibility(vis);
    }

    private void nudgeSubtitleOffset(int deltaMs) {
        subtitleOffsetMs += deltaMs;
        if (!mediaKey.isEmpty()) {
            getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
                .edit().putInt("sub_off_" + mediaKey, subtitleOffsetMs).apply();
        }
        showHud(tr("CC sync: ", "Субтитры: ") + formatOffset(subtitleOffsetMs));
    }

    private void updateSleepButtonLabel() {
        if (sleepBtn == null) return;
        if (sleepEndOfVideo) {
            sleepBtn.setText(tr("End", "До конца"));
        } else if (sleepDeadlineMs > 0L) {
            long mins = Math.max(1L, (sleepDeadlineMs - System.currentTimeMillis() + 59_999L) / 60_000L);
            sleepBtn.setText(mins + (isRu ? "м" : "m"));
        } else {
            sleepBtn.setText(tr("Sleep", "Сон"));
        }
    }

    private void showSleepTimerDialog() {
        handler.removeCallbacks(hideControlsTask);
        String[] labels = {
            tr("Off", "Выкл"),
            tr("15 minutes", "15 минут"),
            tr("30 minutes", "30 минут"),
            tr("45 minutes", "45 минут"),
            tr("60 minutes", "60 минут"),
            tr("End of current video", "В конце видео")
        };
        int[] mins = {0, 15, 30, 45, 60, -1};
        int curSel = 0;
        if (sleepEndOfVideo) {
            curSel = 5;
        } else if (sleepDeadlineMs > System.currentTimeMillis() && activeSleepMins > 0) {
            for (int i = 1; i < mins.length - 1; i++) {
                if (mins[i] == activeSleepMins) { curSel = i; break; }
            }
        }
        showPickerMenu(tr("Sleep Timer", "Таймер сна"), labels, curSel, which -> {
            int m = mins[which];
            activeSleepMins = m;
            handler.removeCallbacks(sleepTimerTask);
            if (m == 0) {
                sleepDeadlineMs = 0L;
                sleepEndOfVideo = false;
                showHud(tr("Sleep timer off", "Таймер сна выкл"));
            } else if (m < 0) {
                sleepDeadlineMs = 0L;
                sleepEndOfVideo = true;
                showHud(tr("Will pause at end of video", "Пауза в конце видео"));
            } else {
                sleepEndOfVideo = false;
                long delayMs = m * 60_000L;
                sleepDeadlineMs = System.currentTimeMillis() + delayMs;
                handler.postDelayed(sleepTimerTask, delayMs);
                showHud(tr("Sleep: ", "Сон: ") + labels[which]);
            }
            updateSleepButtonLabel();
        });
    }

    @SuppressLint("ClickableViewAccessibility")
    private void setupGestures(View target) {
        gestureTargetView = target;
        gestureDetector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(@NonNull MotionEvent e) {
                if (speedBoostActive || (System.currentTimeMillis() - lastSpeedBoostEndMs) < 300L) {
                    return true;
                }
                if (screenLocked) {
                    revealUnlockButton();
                    return true;
                }
                setControlsVisible(!controlsVisible);
                return true;
            }

            @Override
            public boolean onDoubleTap(@NonNull MotionEvent e) {
                handler.removeCallbacks(startSpeedBoostTask);
                if (screenLocked) {
                    revealUnlockButton();
                    return true;
                }
                int w = target.getWidth();
                if (w <= 0) return false;
                long now = System.currentTimeMillis();
                if (e.getX() < w * 0.45f) {
                    if (isLiveStream) return true;
                    accumSeekSec = (lastSeekTapSide == -1 && now - lastSeekTapMs < 1100L) ? (accumSeekSec + 10) : 10;
                    lastSeekTapSide = -1;
                    lastSeekTapMs = now;
                    seekByMs(-10_000);
                    showHud("« " + accumSeekSec + "s");
                    if (controlsVisible) scheduleHideControls();
                } else if (e.getX() > w * 0.55f) {
                    if (isLiveStream) return true;
                    accumSeekSec = (lastSeekTapSide == 1 && now - lastSeekTapMs < 1100L) ? (accumSeekSec + 10) : 10;
                    lastSeekTapSide = 1;
                    lastSeekTapMs = now;
                    seekByMs(10_000);
                    showHud(accumSeekSec + "s »");
                    if (controlsVisible) scheduleHideControls();
                } else {
                    lastSeekTapSide = 0;
                    accumSeekSec = 0;
                    togglePlayPause();
                }
                return true;
            }
        });

        scaleGestureDetector = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScaleBegin(@NonNull ScaleGestureDetector detector) {
                pinchScaleAccum = 1.0f;
                pinchChangedThisGesture = false;
                return true;
            }

            @Override
            public boolean onScale(@NonNull ScaleGestureDetector detector) {
                if (screenLocked || (!isTvDevice && !isCurrentlyLandscape())) return false;
                pinchScaleAccum *= detector.getScaleFactor();
                if (!pinchChangedThisGesture) {
                    if (pinchScaleAccum > 1.15f && resizeModeIndex != 1) {
                        pinchChangedThisGesture = true;
                        setResizeMode(1);
                        return true;
                    } else if (pinchScaleAccum < 0.87f && resizeModeIndex != 0) {
                        pinchChangedThisGesture = true;
                        setResizeMode(0);
                        return true;
                    }
                }
                return true;
            }
        });

        target.setOnTouchListener((v, event) -> {
            scaleGestureDetector.onTouchEvent(event);
            if (screenLocked) {
                gestureDetector.onTouchEvent(event);
                return true;
            }
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_POINTER_DOWN || event.getPointerCount() > 1 || scaleGestureDetector.isInProgress()) {
                multiTouchUsed = true;
                stopSpeedBoost();
                rollbackAccidentalSingleFingerSwipe();
                gestureMode = 0;
                return true;
            }
            if (multiTouchUsed) {
                if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                    multiTouchUsed = false;
                    gestureMode = 0;
                    volumeTouchedInGesture = false;
                    brightnessTouchedInGesture = false;
                    stopSpeedBoost();
                }
                return true;
            }
            gestureDetector.onTouchEvent(event);
            switch (action) {
                case MotionEvent.ACTION_DOWN:
                    touchStartX = event.getX();
                    touchStartY = event.getY();
                    gestureAnchorY = touchStartY;
                    gestureMode = 0;
                    multiTouchUsed = false;
                    volumeTouchedInGesture = false;
                    brightnessTouchedInGesture = false;
                    handler.removeCallbacks(startSpeedBoostTask);
                    if (!isTvDevice && !isLiveStream && !inPipMode && player != null && player.isPlaying()) {
                        int vw = v.getWidth();
                        if (vw > 0 && (touchStartX < vw * 0.45f || touchStartX > vw * 0.55f)) {
                            handler.postDelayed(startSpeedBoostTask, 350L);
                        }
                    }
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    prevWindowBrightness = lp.screenBrightness;
                    startBrightness = lp.screenBrightness >= 0f ? lp.screenBrightness : readSystemBrightnessFraction();
                    if (audioManager != null) {
                        startVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                        lastAppliedHwVolume = startVolume;
                        startPlayerVolume = player != null ? player.getVolume() : 1.0f;
                        startVolFraction = computeCurrentVolumeFraction(startVolume, startPlayerVolume, maxVolume);
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getX() - touchStartX;
                    float dy = touchStartY - event.getY();
                    if (!speedBoostActive && (Math.abs(dx) > dp(18) || Math.abs(dy) > dp(18))) {
                        handler.removeCallbacks(startSpeedBoostTask);
                    }
                    if (speedBoostActive) break;
                    int h = Math.max(1, v.getHeight());
                    int w = Math.max(1, v.getWidth());
                    if (gestureMode == 0 && Math.abs(dy) > dp(22) && Math.abs(dy) > Math.abs(dx) * 1.4f) {
                        if (touchStartX < w * 0.42f) {
                            gestureMode = 1;
                            gestureAnchorY = event.getY();
                        } else if (touchStartX > w * 0.58f) {
                            gestureMode = 2;
                            gestureAnchorY = event.getY();
                        }
                    }
                    float dragSpan = Math.max(dp(240), h * 0.78f);
                    float effectiveDy = gestureAnchorY - event.getY();
                    if (gestureMode == 1) {
                        float delta = effectiveDy / dragSpan;
                        float next = Math.max(0.01f, Math.min(1.0f, startBrightness + delta));
                        WindowManager.LayoutParams wlp = getWindow().getAttributes();
                        wlp.screenBrightness = next;
                        getWindow().setAttributes(wlp);
                        brightnessTouchedInGesture = true;
                        showHud(tr("Brightness ", "Яркость ") + Math.round(next * 100f) + "%");
                    } else if (gestureMode == 2 && audioManager != null) {
                        float delta = effectiveDy / dragSpan;
                        float nextFrac = Math.max(0f, Math.min(1f, startVolFraction + delta));
                        applySmoothVolume(nextFrac);
                        volumeTouchedInGesture = true;
                        showHud(tr("Volume ", "Громкость ") + Math.round(nextFrac * 100f) + "%");
                    }
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    gestureMode = 0;
                    multiTouchUsed = false;
                    volumeTouchedInGesture = false;
                    brightnessTouchedInGesture = false;
                    stopSpeedBoost();
                    break;
            }
            return true;
        });
    }

    private void rollbackAccidentalSingleFingerSwipe() {
        if (volumeTouchedInGesture && audioManager != null) {
            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, startVolume, 0);
            lastAppliedHwVolume = startVolume;
            if (player != null) player.setVolume(startPlayerVolume);
            volumeTouchedInGesture = false;
            handler.removeCallbacks(hideHudTask);
            if (gestureHud != null) gestureHud.setVisibility(View.GONE);
        }
        if (brightnessTouchedInGesture) {
            WindowManager.LayoutParams wlp = getWindow().getAttributes();
            wlp.screenBrightness = prevWindowBrightness;
            getWindow().setAttributes(wlp);
            brightnessTouchedInGesture = false;
            handler.removeCallbacks(hideHudTask);
            if (gestureHud != null) gestureHud.setVisibility(View.GONE);
        }
    }

    private float readSystemBrightnessFraction() {
        try {
            int sysVal = android.provider.Settings.System.getInt(
                getContentResolver(),
                android.provider.Settings.System.SCREEN_BRIGHTNESS,
                128
            );
            return Math.max(0.02f, Math.min(1.0f, sysVal / 255f));
        } catch (Exception ignored) {
            return 0.5f;
        }
    }

    static float computeCurrentVolumeFraction(int hwVolume, float playerGain, int maxVol) {
        int safeMax = Math.max(1, maxVol);
        if (hwVolume <= 0) return 0f;
        float clampedGain = Math.max(0f, Math.min(1f, playerGain));
        return Math.max(0f, Math.min(1f, (hwVolume * clampedGain) / (float) safeMax));
    }

    static float[] computeSmoothVolumeTargets(float fraction, int maxVol) {
        int safeMax = Math.max(1, maxVol);
        float clamped = Math.max(0f, Math.min(1f, fraction));
        float volUnits = clamped * safeMax;
        if (volUnits <= 0.005f) {
            return new float[]{0f, 0f};
        }
        int hwStep = Math.max(1, Math.min(safeMax, (int) Math.ceil(volUnits)));
        float fineGain = Math.max(0f, Math.min(1f, volUnits / (float) hwStep));
        return new float[]{(float) hwStep, fineGain};
    }

    private void applySmoothVolume(float fraction) {
        if (audioManager == null) return;
        float[] targets = computeSmoothVolumeTargets(fraction, maxVolume);
        int hwStep = Math.round(targets[0]);
        float fineGain = targets[1];
        if (hwStep != lastAppliedHwVolume) {
            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, hwStep, 0);
            lastAppliedHwVolume = hwStep;
        }
        if (player != null) {
            player.setVolume(fineGain);
        }
    }

    private void startSpeedBoost() {
        if (isTvDevice || isLiveStream || screenLocked || inPipMode || activityStopped || gestureMode != 0) return;
        if (player == null || !player.isPlaying()) return;
        speedBoostActive = true;
        float boost = currentSpeed < 2.0f ? 2.0f : 2.5f;
        player.setPlaybackParameters(new PlaybackParameters(boost));
        if (gestureTargetView != null) {
            gestureTargetView.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
        }
        if (gestureHud != null) {
            handler.removeCallbacks(hideHudTask);
            gestureHud.setText(String.format(Locale.US, "%.2gx »", boost));
            gestureHud.setVisibility(View.VISIBLE);
        }
    }

    private void stopSpeedBoost() {
        handler.removeCallbacks(startSpeedBoostTask);
        if (!speedBoostActive) return;
        speedBoostActive = false;
        lastSpeedBoostEndMs = System.currentTimeMillis();
        if (player != null) {
            player.setPlaybackParameters(new PlaybackParameters(currentSpeed));
        }
        handler.removeCallbacks(hideHudTask);
        if (gestureHud != null) {
            gestureHud.setVisibility(View.GONE);
        }
        if (controlsVisible) {
            scheduleHideControls();
        }
    }

    private void loadMediaIntoPlayer(String url, long seekPosMs) {
        if (player == null || url == null || url.isEmpty()) return;
        triedFallback = false;
        streamUrl = url;
        desiredAudioIdx = LocalStreamProxy.parseFragmentIntParam(url, "mf_audio", -1);
        desiredAudioName = LocalStreamProxy.parseFragmentStringParam(url, "mf_audio_name");
        desiredVideoHeight = LocalStreamProxy.parseFragmentIntParam(url, "mf_height", 0);
        String cleanUrl = LocalStreamProxy.stripUrlFragment(url);
        int state = player.getPlaybackState();
        if (!cleanUrl.isEmpty() && cleanUrl.equals(activeCleanStreamUrl)
            && state != Player.STATE_IDLE && state != Player.STATE_ENDED) {
            applyDesiredTrackSelections();
            setLoadingVisible(false, null);
            return;
        }
        activeCleanStreamUrl = cleanUrl;
        updateHttpDataSourceHeaders(url);
        player.setTrackSelectionParameters(
            player.getTrackSelectionParameters().buildUpon()
                .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
                .build()
        );
        MediaItem.Builder itemBuilder = new MediaItem.Builder().setUri(Uri.parse(cleanUrl));
        String lower = cleanUrl.toLowerCase(Locale.ROOT);
        if (lower.contains(".m3u8")) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
        } else if (lower.contains(".mpd")) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_MPD);
        }
        pendingInitialSeekMs = (!isLiveStream && seekPosMs > 2500L) ? seekPosMs : 0L;
        player.setMediaItem(itemBuilder.build(), pendingInitialSeekMs > 0L ? pendingInitialSeekMs : C.TIME_UNSET);
        player.setPlaybackParameters(new PlaybackParameters(currentSpeed));
        player.prepare();
        player.setPlayWhenReady(true);
    }

    private static int parseTrailingDigits(String s) {
        if (s == null || s.isEmpty()) return -1;
        int end = s.length();
        int start = end;
        while (start > 0 && Character.isDigit(s.charAt(start - 1))) {
            start--;
        }
        if (start == end) return -1;
        try {
            return Integer.parseInt(s.substring(start, end));
        } catch (NumberFormatException ignored) {
            return -1;
        }
    }

    private static boolean isFailoverAudioGroup(Tracks.Group group) {
        if (group == null || group.length == 0) return false;
        Format f = group.getTrackFormat(0);
        if (f.id != null && f.id.toLowerCase(Locale.ROOT).contains("failover")) return true;
        String gid = group.getMediaTrackGroup().id;
        return gid != null && gid.toLowerCase(Locale.ROOT).contains("failover");
    }

    private static boolean matchesAudioName(Format f, String desiredName) {
        if (f == null || desiredName == null || desiredName.isEmpty()) return false;
        String target = desiredName.trim().toLowerCase(Locale.ROOT);
        if (target.isEmpty()) return false;
        if (f.label != null && f.label.trim().toLowerCase(Locale.ROOT).equals(target)) return true;
        if (f.id != null) {
            String fid = f.id.trim().toLowerCase(Locale.ROOT);
            if (fid.equals(target)) return true;
            int colon = fid.lastIndexOf(':');
            if (colon >= 0 && fid.substring(colon + 1).trim().equals(target)) return true;
        }
        return false;
    }

    private void applyDesiredTrackSelections() {
        if (player == null) return;
        Tracks tracks = player.getCurrentTracks();
        if (tracks == null) return;

        TrackSelectionParameters curParams = player.getTrackSelectionParameters();
        if (desiredAudioIdx < 0 && desiredAudioName.isEmpty() && desiredVideoHeight <= 0 && curParams.overrides.isEmpty()) return;
        TrackSelectionParameters.Builder builder = curParams.buildUpon();
        boolean changed = false;

        if (desiredAudioIdx >= 0 || !desiredAudioName.isEmpty()) {
            List<Tracks.Group> primaryGroups = new ArrayList<>();
            List<Tracks.Group> allAudioGroups = new ArrayList<>();
            boolean hasZeroBasedAudioId = false;
            boolean hasNumericAudioIds = false;
            for (Tracks.Group g : tracks.getGroups()) {
                if (g.getType() != C.TRACK_TYPE_AUDIO || g.length == 0) continue;
                allAudioGroups.add(g);
                if (!isFailoverAudioGroup(g)) primaryGroups.add(g);
                for (int i = 0; i < g.length; i++) {
                    Format f = g.getTrackFormat(i);
                    if (f.id != null) {
                        if ("0".equals(f.id)) hasZeroBasedAudioId = true;
                        if (f.id.matches("\\d+")) hasNumericAudioIds = true;
                    }
                }
            }

            Tracks.Group matchedGroup = null;
            int matchedTrackIdx = -1;
            int bestPriority = 0;

            for (Tracks.Group g : allAudioGroups) {
                boolean isFailover = isFailoverAudioGroup(g);
                for (int i = 0; i < g.length; i++) {
                    if (!g.isTrackSupported(i)) continue;
                    Format f = g.getTrackFormat(i);
                    int prio = 0;
                    if (!desiredAudioName.isEmpty() && matchesAudioName(f, desiredAudioName)) {
                        prio = isFailover ? 5 : 6;
                    } else if (desiredAudioIdx >= 0) {
                        boolean idMatch = false;
                        if (hasZeroBasedAudioId) {
                            idMatch = String.valueOf(desiredAudioIdx).equals(f.id);
                        } else if (!hasNumericAudioIds && f.id != null) {
                            idMatch = parseTrailingDigits(f.id) == desiredAudioIdx;
                        }
                        if (idMatch
                            || parseTrailingDigits(f.language) == desiredAudioIdx
                            || parseTrailingDigits(f.label) == desiredAudioIdx) {
                            prio = isFailover ? 3 : 4;
                        }
                    }
                    if (prio > bestPriority) {
                        bestPriority = prio;
                        matchedGroup = g;
                        matchedTrackIdx = i;
                    }
                }
            }
            if (matchedGroup == null && desiredAudioIdx >= 0) {
                List<Tracks.Group> pool = !primaryGroups.isEmpty() ? primaryGroups : allAudioGroups;
                if (pool.size() == 1 && desiredAudioIdx < pool.get(0).length) {
                    matchedGroup = pool.get(0);
                    matchedTrackIdx = desiredAudioIdx;
                } else if (desiredAudioIdx < pool.size()) {
                    matchedGroup = pool.get(desiredAudioIdx);
                    matchedTrackIdx = 0;
                } else if (!pool.isEmpty() && desiredAudioIdx < pool.get(0).length) {
                    matchedGroup = pool.get(0);
                    matchedTrackIdx = desiredAudioIdx;
                }
            }
            if (matchedGroup != null && matchedTrackIdx >= 0 && matchedTrackIdx < matchedGroup.length) {
                builder.clearOverridesOfType(C.TRACK_TYPE_AUDIO);
                builder.addOverride(new TrackSelectionOverride(matchedGroup.getMediaTrackGroup(), matchedTrackIdx));
                changed = true;
            }
        } else {
            boolean hasAudioOverride = false;
            for (TrackSelectionOverride ov : curParams.overrides.values()) {
                if (ov.getType() == C.TRACK_TYPE_AUDIO) {
                    hasAudioOverride = true;
                    break;
                }
            }
            if (hasAudioOverride) {
                builder.clearOverridesOfType(C.TRACK_TYPE_AUDIO);
                changed = true;
            }
        }

        if (desiredVideoHeight > 0) {
            Tracks.Group bestGroup = null;
            int bestTrackIdx = -1;
            int bestHeight = -1;
            int minDist = Integer.MAX_VALUE;
            for (Tracks.Group g : tracks.getGroups()) {
                if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
                for (int i = 0; i < g.length; i++) {
                    if (!g.isTrackSupported(i)) continue;
                    int h = g.getTrackFormat(i).height;
                    if (h <= 0) continue;
                    int dist = Math.abs(h - desiredVideoHeight);
                    boolean withinCap = h <= desiredVideoHeight + 36;
                    boolean curWithinCap = bestHeight > 0 && bestHeight <= desiredVideoHeight + 36;
                    if (bestTrackIdx < 0
                        || (withinCap && !curWithinCap)
                        || (withinCap == curWithinCap && dist < minDist)) {
                        bestGroup = g;
                        bestTrackIdx = i;
                        bestHeight = h;
                        minDist = dist;
                    }
                }
            }
            if (bestGroup != null && bestTrackIdx >= 0) {
                builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO);
                builder.addOverride(new TrackSelectionOverride(bestGroup.getMediaTrackGroup(), bestTrackIdx));
                changed = true;
            }
        } else {
            boolean hasVideoOverride = false;
            for (TrackSelectionOverride ov : curParams.overrides.values()) {
                if (ov.getType() == C.TRACK_TYPE_VIDEO) {
                    hasVideoOverride = true;
                    break;
                }
            }
            if (hasVideoOverride) {
                builder.clearOverridesOfType(C.TRACK_TYPE_VIDEO);
                changed = true;
            }
        }

        if (changed) {
            TrackSelectionParameters nextParams = builder.build();
            if (!nextParams.equals(curParams)) {
                player.setTrackSelectionParameters(nextParams);
            }
        }
    }

    private void updateHttpDataSourceHeaders(String targetUrl) {
        if (httpDataSourceFactory == null) return;
        String perStreamUa = LocalStreamProxy.parseFragmentStringParam(targetUrl, "mf_ua");
        String activeUa = !perStreamUa.isEmpty() ? perStreamUa : userAgent;
        if (!activeUa.isEmpty()) {
            httpDataSourceFactory.setUserAgent(activeUa);
        }
        String perStreamRef = LocalStreamProxy.parseFragmentStringParam(targetUrl, "mf_ref");
        String activeRef = !perStreamRef.isEmpty() ? perStreamRef : referer;
        Map<String, String> headers = new HashMap<>();
        if (!activeRef.isEmpty()) headers.put("Referer", activeRef);
        if (!cookie.isEmpty() && !activeRef.isEmpty() && targetUrl != null && !targetUrl.isEmpty()) {
            try {
                String streamHost = new URL(LocalStreamProxy.stripUrlFragment(targetUrl)).getHost();
                String refHost = new URL(activeRef).getHost();
                if (sameDomainHost(streamHost, refHost)) {
                    headers.put("Cookie", cookie);
                }
            } catch (Exception ignored) {}
        }
        httpDataSourceFactory.setDefaultRequestProperties(headers);
    }

    private void initPlayer() {
        if (streamUrl.isEmpty()) {
            Toast.makeText(this, tr("No stream URL", "Нет ссылки на видео"), Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        httpDataSourceFactory = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000);
        updateHttpDataSourceHeaders(streamUrl);
        if (!userAgent.isEmpty()) {
            httpDataSourceFactory.setUserAgent(userAgent);
        }

        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, httpDataSourceFactory);
        AudioAttributes audioAttrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        androidx.media3.exoplayer.DefaultRenderersFactory renderersFactory =
            new androidx.media3.exoplayer.DefaultRenderersFactory(this).setEnableDecoderFallback(true);
        androidx.media3.exoplayer.DefaultLoadControl loadControl =
            new androidx.media3.exoplayer.DefaultLoadControl.Builder()
                .setBackBuffer(30_000, true)
                .build();
        player = new ExoPlayer.Builder(this, renderersFactory)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory))
            .setLoadControl(loadControl)
            .setAudioAttributes(audioAttrs, true)
            .setHandleAudioBecomingNoisy(true)
            // Hold CPU + Wi-Fi locks while playing so background / screen-off playback doesn't stutter.
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();
        playerView.setPlayer(player);

        playbackCommandListener = new PhonePlaybackService.PlaybackCommandListener() {
            @Override
            public void onPlay() {
                runOnUiThread(() -> {
                    if (player != null) {
                        playOrReplay();
                        syncPlaybackNotification();
                    }
                });
            }

            @Override
            public void onPause() {
                runOnUiThread(() -> {
                    if (player != null) {
                        player.pause();
                        syncPlaybackNotification();
                    }
                });
            }

            @Override
            public void onTogglePlayPause() {
                runOnUiThread(() -> {
                    togglePlayPause();
                    syncPlaybackNotification();
                });
            }

            @Override
            public void onSeekTo(long posMs) {
                runOnUiThread(() -> {
                    if (player != null) {
                        player.seekTo(Math.max(0L, posMs));
                        syncPlaybackNotification();
                    }
                });
            }

            @Override
            public void onSeekBy(long deltaMs) {
                runOnUiThread(() -> {
                    seekByMs(deltaMs);
                    syncPlaybackNotification();
                });
            }

            @Override
            public void onNextEpisode() {
                runOnUiThread(() -> {
                    if (hasNext) requestEpisodeSwitch("nextEpisode");
                });
            }

            @Override
            public void onStopAndClose() {
                runOnUiThread(() -> finishWithAction("closed"));
            }
        };
        PhonePlaybackService.setCommandListener(playbackCommandListener);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_BUFFERING) {
                    setLoadingVisible(true, isLiveStream
                        ? tr("Connecting to live channel...", "Подключение к каналу...")
                        : tr("Buffering...", "Буферизация..."));
                } else if (state == Player.STATE_READY) {
                    if (!isLiveStream && pendingInitialSeekMs > 2500L && player != null) {
                        long curPos = player.getCurrentPosition();
                        if (curPos < 2500L && player.isCurrentMediaItemSeekable()) {
                            player.seekTo(pendingInitialSeekMs);
                        }
                        pendingInitialSeekMs = 0L;
                    }
                    setLoadingVisible(false, null);
                    failedLiveUrl = "";
                    triedStreamIndices.clear();
                    lastPlaybackReadyMs = System.currentTimeMillis();
                    scheduleHideControls();
                } else if (state == Player.STATE_ENDED) {
                    setLoadingVisible(false, null);
                    completedSent = true;
                    saveCurrentProgress(true);
                    if (sleepEndOfVideo) {
                        sleepEndOfVideo = false;
                        updateSleepButtonLabel();
                        showHud(tr("Sleep timer finished", "Таймер сна завершён"));
                        setControlsVisible(true);
                    } else if (hasNext && autoNextEnabled && !autoNextCancelled && !inPipMode) {
                        autoNextCountdown = 8;
                        nextUpBanner.setVisibility(View.VISIBLE);
                        if (isTvDevice && nextUpBanner != null && nextUpBanner.getChildCount() > 1) {
                            View playNext = nextUpBanner.getChildAt(1);
                            if (playNext != null) playNext.post(playNext::requestFocus);
                        }
                        handler.removeCallbacks(autoNextTick);
                        handler.post(autoNextTick);
                    } else {
                        setControlsVisible(true);
                    }
                }
                updateKeepScreenOn();
                updatePlayPauseLabel();
                syncPlaybackNotification();
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                updateKeepScreenOn();
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                updatePipParams(isPlaying);
                updatePlayPauseLabel();
                syncPlaybackNotification();
                if (isPlaying && controlsVisible) {
                    scheduleHideControls();
                }
            }

            @Override
            public void onTracksChanged(@NonNull Tracks tracks) {
                applyDesiredTrackSelections();
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize size) {
                if (size.width > 0 && size.height > 0) {
                    videoWidth = size.width;
                    videoHeight = size.height;
                    updatePipParams(player != null && player.isPlaying());
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (isLiveStream && error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW && player != null) {
                    jumpToLive();
                    return;
                }
                if (!triedFallback && !fallbackUrl.isEmpty() && !fallbackUrl.equals(streamUrl) && player != null) {
                    long pos = Math.max(Math.max(0L, player.getCurrentPosition()), pendingInitialSeekMs);
                    setLoadingVisible(true, tr("Switching to fallback stream...", "Переход на запасной поток..."));
                    activeCleanStreamUrl = "";
                    loadMediaIntoPlayer(fallbackUrl, pos);
                    triedFallback = true;
                    return;
                }
                if (isLiveStream && streams.size() > 1 && player != null) {
                    triedStreamIndices.add(currentQualityIndex);
                    for (int i = 0; i < streams.size(); i++) {
                        if (i == currentQualityIndex || triedStreamIndices.contains(i)) continue;
                        StreamVariant backup = streams.get(i);
                        if (backup == null || backup.url == null || backup.url.isEmpty()) continue;
                        triedStreamIndices.add(i);
                        currentQualityIndex = i;
                        if (qualityBtn != null) qualityBtn.setText(getQualityButtonLabel());
                        setLoadingVisible(true, tr("Trying backup channel stream...", "Пробуем запасной поток..."));
                        activeCleanStreamUrl = "";
                        loadMediaIntoPlayer(backup.url, 0L);
                        return;
                    }
                }
                if (!isLiveStream && player != null && streamSwitchListener != null) {
                    if (lastPlaybackReadyMs > 0L && (System.currentTimeMillis() - lastPlaybackReadyMs) > 15_000L) {
                        autoRefreshAttempts = 0;
                        lastPlaybackReadyMs = 0L;
                    }
                    if (autoRefreshAttempts < 2 && isHttpRecoverableError(error)) {
                        boolean tryAlt = autoRefreshAttempts >= 1;
                        autoRefreshAttempts++;
                        long posSec = Math.max(Math.max(0L, player.getCurrentPosition()), pendingInitialSeekMs) / 1000L;
                        String errText = tr("Playback failed: ", "Ошибка воспроизведения: ") + formatPlaybackError(error);
                        requestStreamRefresh(posSec, tryAlt, errText);
                        return;
                    }
                }
                setLoadingVisible(false, null);
                if (isLiveStream) {
                    failedLiveUrl = LocalStreamProxy.stripUrlFragment(streamUrl);
                }
                String msg = formatPlaybackError(error);
                android.util.Log.w("PhonePlayer", "Playback error: " + msg, error);
                String toastMsg = isLiveStream
                    ? formatFriendlyLiveError(error)
                    : (tr("Playback failed: ", "Ошибка воспроизведения: ") + msg);
                showErrorOverlay(toastMsg);
                setControlsVisible(true);
                updateKeepScreenOn();
            }
        });

        loadMediaIntoPlayer(streamUrl, resumeMs);

        if (currentSubtitleIndex >= 0 && currentSubtitleIndex < subtitles.size()) {
            loadSubtitleTrack(currentSubtitleIndex);
        }
        syncPlaybackNotification();
        handler.post(tickTask);
    }

    static boolean isHttpRecoverableCode(int code) {
        return code == 401 || code == 403 || code == 404 || code == 410 || code == 416
            || code == 500 || code == 502 || code == 503 || code == 504;
    }

    private static boolean isHttpRecoverableError(PlaybackException error) {
        if (error == null) return false;
        Throwable cause = error.getCause();
        while (cause != null) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                int code = ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
                return isHttpRecoverableCode(code);
            }
            if (cause.getCause() == null) break;
            cause = cause.getCause();
        }
        return error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS
            || error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
            || error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT;
    }

    private void requestStreamRefresh(long resumePosSec, boolean tryAltSource, String fallbackErrMsg) {
        if (streamSwitchListener == null) {
            setLoadingVisible(false, null);
            showErrorOverlay(fallbackErrMsg);
            setControlsVisible(true);
            return;
        }
        String reqId = "sw" + (switchSeq++);
        pendingSwitchReqId = reqId;
        pendingSwitchIsRefresh = true;
        lastPlaybackReadyMs = 0L;
        lastRefreshFallbackErr = fallbackErrMsg == null ? "" : fallbackErrMsg;
        setLoadingVisible(true, tryAltSource
            ? tr("Switching to backup source...", "Переход на запасной источник...")
            : tr("Refreshing stream...", "Обновление потока..."));
        scheduleSwitchTimeout(reqId);
        try {
            JSONObject payload = new JSONObject();
            payload.put("positionSec", Math.max(0L, resumePosSec));
            payload.put("tryAltSource", tryAltSource);
            streamSwitchListener.onRequestSwitch(reqId, "refreshStream", payload.toString());
        } catch (Exception ignored) {
            pendingSwitchIsRefresh = false;
            pendingSwitchReqId = "";
            setLoadingVisible(false, null);
            showErrorOverlay(fallbackErrMsg);
            setControlsVisible(true);
        }
    }

    private String formatFriendlyLiveError(PlaybackException error) {
        if (error != null) {
            Throwable cause = error.getCause();
            while (cause != null) {
                if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                    int code = ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
                    if (code == 401 || code == 403 || code == 404 || code == 410 || code == 451) {
                        return tr(
                            "This channel is offline or blocked by the broadcaster",
                            "Канал сейчас отключён или заблокирован вещателем"
                        );
                    }
                    break;
                }
                if (cause.getCause() == null) break;
                cause = cause.getCause();
            }
        }
        return tr(
            "Channel unavailable right now. Try another channel",
            "Канал сейчас недоступен. Попробуйте другой канал"
        );
    }

    private static String formatPlaybackError(PlaybackException error) {
        if (error == null) return "Stream error";
        String base = error.getMessage() != null && !error.getMessage().isEmpty()
            ? error.getMessage()
            : error.getErrorCodeName();
        Throwable cause = error.getCause();
        while (cause != null) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                int code = ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
                return base + " (HTTP " + code + ")";
            }
            if (cause.getCause() == null) break;
            cause = cause.getCause();
        }
        if (cause != null && cause.getMessage() != null && !cause.getMessage().isEmpty()
            && !cause.getMessage().equals(base)) {
            String detail = cause.getMessage();
            if (detail.length() > 80) detail = detail.substring(0, 80) + "…";
            return base + " (" + detail + ")";
        }
        return base;
    }

    /** Keep the screen awake only while playing or buffering-to-play; off when paused, ended or errored. */
    private void updateKeepScreenOn() {
        if (playerView == null) return;
        boolean keep = false;
        if (player != null && player.getPlayWhenReady() && player.getPlayerError() == null) {
            int st = player.getPlaybackState();
            keep = st == Player.STATE_READY || st == Player.STATE_BUFFERING;
        }
        if (playerView.getKeepScreenOn() != keep) playerView.setKeepScreenOn(keep);
    }

    private void syncPlaybackNotification() {
        if (player == null || isFinishing() || isDestroyed() || (isTvDevice && activityStopped)) return;
        long pos = Math.max(0L, player.getCurrentPosition());
        long dur = Math.max(0L, player.getDuration());
        boolean playing = player.isPlaying();
        String q = (currentQualityIndex >= 0 && currentQualityIndex < qualities.size())
            ? qualities.get(currentQualityIndex) : "";
        String sub = q.isEmpty() ? "Movie Finder" : ("Movie Finder • " + q);
        PhonePlaybackService.updateState(
            this, title, sub, posterUrl, playing, pos, dur, hasNext, currentSpeed
        );
    }

    // ---- SEAMLESS IN-PLAYER SWITCHING (ZERO FLASH BACK TO DETAILS!) ----

    private void switchQualityInPlace(int newIdx) {
        if (newIdx < 0 || newIdx >= streams.size() || player == null) {
            currentQualityIndex = newIdx;
            finishWithAction("switchQuality");
            return;
        }
        StreamVariant v = streams.get(newIdx);
        currentQualityIndex = newIdx;
        autoRefreshAttempts = 0;
        triedStreamIndices.clear();
        triedStreamIndices.add(newIdx);
        long pos = Math.max(0L, player.getCurrentPosition());
        fallbackUrl = v.mp4Url;
        setLoadingVisible(true, isLiveStream
            ? tr("Switching channel stream...", "Переключение потока...")
            : ("HD · " + v.quality));
        if (qualityBtn != null) qualityBtn.setText(getQualityButtonLabel());
        loadMediaIntoPlayer(v.url, pos);
    }

    private void requestSeamlessAudioSwitch(String newTranslatorId, String translatorName) {
        if (streamSwitchListener == null) {
            currentTranslatorId = newTranslatorId;
            finishWithAction("switchAudio");
            return;
        }
        long posSec = player != null ? Math.max(0L, player.getCurrentPosition() / 1000L) : 0L;
        String reqId = "sw" + (switchSeq++);
        pendingSwitchReqId = reqId;
        pendingSwitchIsRefresh = false;
        autoRefreshAttempts = 0;
        setLoadingVisible(true, tr("Switching audio: ", "Озвучка: ") + translatorName);
        scheduleSwitchTimeout(reqId);
        try {
            JSONObject payload = new JSONObject();
            payload.put("translatorId", newTranslatorId);
            payload.put("positionSec", posSec);
            streamSwitchListener.onRequestSwitch(reqId, "switchAudio", payload.toString());
        } catch (Exception ignored) {}
    }

    private void requestEpisodeSwitch(String action) {
        if (streamSwitchListener == null) {
            finishWithAction(action);
            return;
        }
        saveCurrentProgress(completedSent);
        handler.removeCallbacks(autoNextTick);
        if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
        long fromPosSec = player != null ? Math.max(0L, player.getCurrentPosition() / 1000L) : 0L;
        long fromDurSec = player != null && player.getDuration() > 0 ? player.getDuration() / 1000L : 0L;
        String reqId = "sw" + (switchSeq++);
        pendingSwitchReqId = reqId;
        pendingSwitchIsRefresh = false;
        autoRefreshAttempts = 0;
        setLoadingVisible(true, isLiveStream
            ? tr("Switching channel...", "Переключение канала...")
            : tr("Loading episode...", "Загрузка серии..."));
        scheduleSwitchTimeout(reqId);
        try {
            JSONObject payload = new JSONObject();
            payload.put("positionSec", 0);
            // The episode being left (lets JS mark it watched / prompt a rating on in-player switches)
            payload.put("fromMediaKey", mediaKey);
            payload.put("fromImdbId", imdbId);
            payload.put("fromTitle", title);
            payload.put("fromCompleted", completedSent);
            payload.put("fromPositionSec", fromPosSec);
            payload.put("fromDurationSec", fromDurSec);
            streamSwitchListener.onRequestSwitch(reqId, action, payload.toString());
        } catch (Exception ignored) {}
    }

    private void scheduleSwitchTimeout(String reqId) {
        handler.postDelayed(() -> {
            if (!isFinishing() && !isDestroyed() && reqId.equals(pendingSwitchReqId)) {
                boolean wasRefresh = pendingSwitchIsRefresh;
                pendingSwitchIsRefresh = false;
                pendingSwitchReqId = "";
                setLoadingVisible(false, null);
                if (wasRefresh) {
                    showErrorOverlay(lastRefreshFallbackErr.isEmpty()
                        ? tr("Stream refresh timed out", "Не удалось обновить поток")
                        : lastRefreshFallbackErr);
                    setControlsVisible(true);
                } else {
                    Toast.makeText(this, tr("Switch timed out", "Превышено время ожидания"), Toast.LENGTH_SHORT).show();
                }
            }
        }, 18_000L);
    }

    private void applyUpdatedTranslators(String translatorsJson, String translatorId) {
        if (isLiveStream || isFinishing() || isDestroyed()) return;
        parseTranslatorsArray(safeStr(translatorsJson));
        if (translatorId != null && !translatorId.isEmpty()) {
            currentTranslatorId = translatorId;
        }
        if (audioBtn != null) {
            audioBtn.setVisibility((!isLiveStream && !translators.isEmpty()) ? View.VISIBLE : View.GONE);
        }
    }

    private void applySeamlessStream(String reqId, String payloadJson) {
        if (pendingSwitchReqId.isEmpty() || !pendingSwitchReqId.equals(reqId)) return;
        pendingSwitchReqId = "";
        boolean wasRefresh = pendingSwitchIsRefresh;
        pendingSwitchIsRefresh = false;
        try {
            JSONObject p = new JSONObject(payloadJson == null ? "{}" : payloadJson);
            String err = p.optString("error", "");
            if (!err.isEmpty()) {
                setLoadingVisible(false, null);
                if (wasRefresh) {
                    showErrorOverlay(!lastRefreshFallbackErr.isEmpty() ? lastRefreshFallbackErr : err);
                    setControlsVisible(true);
                } else {
                    Toast.makeText(this, err, Toast.LENGTH_SHORT).show();
                }
                return;
            }
            String nextUrl = p.optString("streamUrl", "");
            if (nextUrl.isEmpty()) {
                setLoadingVisible(false, null);
                if (wasRefresh) {
                    showErrorOverlay(!lastRefreshFallbackErr.isEmpty()
                        ? lastRefreshFallbackErr
                        : tr("Playback failed", "Ошибка воспроизведения"));
                    setControlsVisible(true);
                }
                return;
            }
            streamUrl = nextUrl;
            fallbackUrl = p.optString("fallbackUrl", "");
            triedFallback = false;
            triedStreamIndices.clear();
            liveBehindEdge = false;
            if (isLiveStream) updateLiveBadgeStyle();
            if (p.has("referer")) {
                referer = p.optString("referer", "");
            }
            updateHttpDataSourceHeaders(nextUrl);
            String nextTitle = p.optString("title", "");
            if (!nextTitle.isEmpty()) {
                title = nextTitle;
                if (titleView != null) titleView.setText(title);
            }
            if (p.has("streamsJson")) {
                parseStreamsArray(p.optString("streamsJson", "[]"), "[]");
            }
            currentQualityIndex = p.optInt("qualityIndex", 0);
            if (p.has("translatorsJson")) {
                parseTranslatorsArray(p.optString("translatorsJson", "[]"));
                if (audioBtn != null) {
                    audioBtn.setVisibility((!isLiveStream && !translators.isEmpty()) ? View.VISIBLE : View.GONE);
                }
            }
            String prevTranslatorId = currentTranslatorId;
            if (p.has("translatorId")) currentTranslatorId = p.optString("translatorId", currentTranslatorId);
            if (p.has("subtitlesJson")) {
                parseSubtitlesArray(p.optString("subtitlesJson", "[]"));
            }
            currentSubtitleIndex = p.optInt("subtitleIndex", -1);
            hasPrev = p.optBoolean("hasPrev", hasPrev);
            hasNext = p.optBoolean("hasNext", hasNext);
            if (p.has("mediaKey")) {
                String nextMediaKey = p.optString("mediaKey", mediaKey);
                if (!nextMediaKey.equals(mediaKey)) {
                    mediaKey = nextMediaKey;
                    lastAddedSubJson = "";
                    subtitleOffsetMs = mediaKey.isEmpty()
                        ? 0
                        : getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE).getInt("sub_off_" + mediaKey, 0);
                }
            }
            if (p.has("season")) season = p.optString("season", season);
            if (p.has("episode")) episode = p.optString("episode", episode);
            completedSent = false;
            fetchIntroSegmentForCurrentEpisode(false);
            autoNextCancelled = false;
            autoNextCountdown = 0;
            handler.removeCallbacks(autoNextTick);
            if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);

            if (prevBtn != null) prevBtn.setVisibility(hasPrev ? View.VISIBLE : View.GONE);
            if (nextBtn != null) nextBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);
            if (qualityBtn != null) {
                qualityBtn.setVisibility(((!isLiveStream && !qualities.isEmpty()) || qualities.size() > 1) ? View.VISIBLE : View.GONE);
                qualityBtn.setText(getQualityButtonLabel());
            }
            if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
            updateQuickSubSyncVisibility();

            long seekMs = p.optLong("resumeMs", 0L);
            if (tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE) {
                closeTvSideDrawer();
            }
            lastSubtitleText = "";
            loadMediaIntoPlayer(nextUrl, seekMs);
            if (!isLiveStream && !currentTranslatorId.equals(prevTranslatorId)) {
                for (AudioTrack t : translators) {
                    if (t.id.equals(currentTranslatorId)) {
                        showHud(tr("Audio: ", "Озвучка: ") + t.name);
                        break;
                    }
                }
            }

            if (currentSubtitleIndex >= 0 && currentSubtitleIndex < subtitles.size()) {
                loadSubtitleTrack(currentSubtitleIndex);
            } else {
                subtitleLoadGen.incrementAndGet();
                activeCues = new ArrayList<>();
                lastCueIndex = 0;
                if (subtitleView != null) subtitleView.setVisibility(View.GONE);
            }
        } catch (Exception e) {
            setLoadingVisible(false, null);
        }
    }

    private String getQualityButtonLabel() {
        String qLabel = currentQualityIndex >= 0 && currentQualityIndex < qualities.size()
            ? qualities.get(currentQualityIndex) : "HD";
        return "HD · " + qLabel;
    }

    private String getResizeLabel(int idx) {
        if (idx == 1) return tr("Zoom", "Зум");
        if (idx == 2) return tr("Fill", "Заполнить");
        return tr("Fit", "По размеру");
    }

    private void addPillSpacing(LinearLayout row, View pill) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.leftMargin = dp(4);
        lp.rightMargin = dp(4);
        row.addView(pill, lp);
    }

    private TextView makePillButton(String label, boolean primary, View.OnClickListener listener) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(primary ? Color.BLACK : Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, isTvDevice ? 13.5f : 12.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setPadding(dp(isTvDevice ? 15 : 12), dp(isTvDevice ? 8 : 7), dp(isTvDevice ? 15 : 12), dp(isTvDevice ? 8 : 7));
        tv.setFocusable(true);
        tv.setFocusableInTouchMode(isTvDevice);
        GradientDrawable normal = new GradientDrawable();
        normal.setColor(primary ? Color.parseColor("#E6FFFFFF") : Color.parseColor("#CC141414"));
        normal.setCornerRadius(dp(8));
        if (!primary) normal.setStroke(dp(1), Color.parseColor("#55FFFFFF"));
        GradientDrawable focused = new GradientDrawable();
        focused.setColor(Color.WHITE);
        focused.setCornerRadius(dp(8));
        focused.setStroke(dp(2), Color.WHITE);
        android.graphics.drawable.StateListDrawable sld = new android.graphics.drawable.StateListDrawable();
        sld.addState(new int[]{android.R.attr.state_focused}, focused);
        sld.addState(new int[]{}, normal);
        tv.setBackground(sld);
        tv.setOnFocusChangeListener((v, hasFocus) -> {
            if (!primary) {
                int fg = hasFocus ? Color.BLACK : Color.WHITE;
                tv.setTextColor(fg);
                androidx.core.widget.TextViewCompat.setCompoundDrawableTintList(tv, ColorStateList.valueOf(fg));
            }
            float sc = (isTvDevice && hasFocus) ? 1.05f : 1.0f;
            tv.setScaleX(sc);
            tv.setScaleY(sc);
            tv.setElevation(hasFocus ? dp(6) : 0f);
            if (hasFocus && isDescendantOf(v, pillsRow)) {
                lastFocusedPill = v;
            }
        });
        tv.setOnClickListener(v -> {
            listener.onClick(v);
            scheduleHideControls();
        });
        return tv;
    }

    private ImageView makeIconPillButton(int drawableRes, View.OnClickListener listener) {
        ImageView iv = new ImageView(this);
        iv.setImageResource(drawableRes);
        iv.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        iv.setImageTintList(ColorStateList.valueOf(Color.WHITE));
        iv.setPadding(dp(10), dp(7), dp(10), dp(7));
        iv.setFocusable(true);
        iv.setFocusableInTouchMode(isTvDevice);
        GradientDrawable normal = new GradientDrawable();
        normal.setColor(Color.parseColor("#CC141414"));
        normal.setCornerRadius(dp(8));
        normal.setStroke(dp(1), Color.parseColor("#55FFFFFF"));
        GradientDrawable focused = new GradientDrawable();
        focused.setColor(Color.WHITE);
        focused.setCornerRadius(dp(8));
        focused.setStroke(dp(2), Color.WHITE);
        android.graphics.drawable.StateListDrawable sld = new android.graphics.drawable.StateListDrawable();
        sld.addState(new int[]{android.R.attr.state_focused}, focused);
        sld.addState(new int[]{}, normal);
        iv.setBackground(sld);
        iv.setOnFocusChangeListener((v, hasFocus) -> {
            iv.setImageTintList(ColorStateList.valueOf(hasFocus ? Color.BLACK : Color.WHITE));
            float sc = (isTvDevice && hasFocus) ? 1.05f : 1.0f;
            iv.setScaleX(sc);
            iv.setScaleY(sc);
            iv.setElevation(hasFocus ? dp(6) : 0f);
        });
        iv.setOnClickListener(v -> {
            listener.onClick(v);
            scheduleHideControls();
        });
        return iv;
    }

    private ImageView makeCircleIconButton(int drawableRes, int sizeDp, boolean primary, View.OnClickListener listener) {
        ImageView iv = new ImageView(this);
        iv.setImageResource(drawableRes);
        iv.setScaleType(ImageView.ScaleType.CENTER_INSIDE);
        iv.setImageTintList(ColorStateList.valueOf(primary ? Color.BLACK : Color.WHITE));
        int pad = dp(primary ? 18 : 14);
        iv.setPadding(pad, pad, pad, pad);
        iv.setFocusable(true);
        iv.setFocusableInTouchMode(isTvDevice);
        GradientDrawable normal = new GradientDrawable();
        normal.setShape(GradientDrawable.OVAL);
        normal.setColor(primary ? Color.WHITE : Color.parseColor("#99000000"));
        if (!primary) normal.setStroke(dp(1), Color.parseColor("#55FFFFFF"));
        GradientDrawable focused = new GradientDrawable();
        focused.setShape(GradientDrawable.OVAL);
        focused.setColor(Color.WHITE);
        focused.setStroke(dp(4), Color.parseColor("#E50914"));
        android.graphics.drawable.StateListDrawable sld = new android.graphics.drawable.StateListDrawable();
        sld.addState(new int[]{android.R.attr.state_focused}, focused);
        sld.addState(new int[]{}, normal);
        iv.setBackground(sld);
        iv.setOnFocusChangeListener((v, hasFocus) -> {
            if (!primary) {
                iv.setImageTintList(ColorStateList.valueOf(hasFocus ? Color.BLACK : Color.WHITE));
            }
            float sc = (isTvDevice && hasFocus) ? 1.08f : 1.0f;
            iv.setScaleX(sc);
            iv.setScaleY(sc);
        });
        iv.setLayoutParams(new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)));
        iv.setOnClickListener(v -> {
            listener.onClick(v);
            scheduleHideControls();
        });
        return iv;
    }

    private void showHud(String msg) {
        if (gestureHud == null) return;
        gestureHud.setText(msg);
        gestureHud.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideHudTask);
        handler.postDelayed(hideHudTask, 1000L);
    }

    private void playOrReplay() {
        if (player == null) return;
        if (player.getPlaybackState() == Player.STATE_ENDED) {
            player.seekTo(0L);
        }
        player.play();
    }

    private void updateLiveBadgeStyle() {
        if (liveBadgeText == null) return;
        boolean focused = liveBadgeText.hasFocus();
        boolean pausedOrBehind = liveBehindEdge || (player != null && !player.isPlaying());
        liveBadgeText.setText(pausedOrBehind
            ? tr("↻ Go Live", "↻ В эфир")
            : tr("● LIVE", "● ЭФИР"));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(6));
        if (focused) {
            bg.setColor(Color.WHITE);
            bg.setStroke(dp(3), Color.parseColor("#E50914"));
            liveBadgeText.setTextColor(Color.BLACK);
        } else if (pausedOrBehind) {
            bg.setColor(Color.parseColor("#CC1A1A1F"));
            bg.setStroke(dp(1), Color.parseColor("#E50914"));
            liveBadgeText.setTextColor(Color.WHITE);
        } else {
            bg.setColor(Color.parseColor("#E50914"));
            liveBadgeText.setTextColor(Color.WHITE);
        }
        liveBadgeText.setBackground(bg);
    }

    private void jumpToLive() {
        if (!isLiveStream || player == null) return;
        liveBehindEdge = false;
        updateLiveBadgeStyle();
        showHud(tr("Back to live", "Прямой эфир"));
        if (player.getPlaybackState() == Player.STATE_READY
            && player.isCurrentMediaItemLive()
            && player.isCurrentMediaItemSeekable()) {
            player.seekToDefaultPosition();
            player.play();
        } else {
            setLoadingVisible(true, tr("Jumping to live...", "Переход в прямой эфир..."));
            activeCleanStreamUrl = "";
            loadMediaIntoPlayer(streamUrl, 0L);
        }
        updatePlayPauseLabel();
    }

    private void togglePlayPause() {
        if (player == null) return;
        if (player.isPlaying()) {
            player.pause();
            if (isLiveStream) {
                liveBehindEdge = true;
                updateLiveBadgeStyle();
            }
        } else {
            playOrReplay();
            if (isLiveStream) updateLiveBadgeStyle();
        }
        updatePlayPauseLabel();
        if (controlsVisible) scheduleHideControls();
    }

    private void updatePlayPauseLabel() {
        if (playPauseBtn != null && player != null) {
            playPauseBtn.setImageResource(player.isPlaying() ? R.drawable.ic_media_pause : R.drawable.ic_media_play);
        }
    }

    private void seekByMs(long deltaMs) {
        if (player == null) return;
        seekToMs(player.getCurrentPosition() + deltaMs);
    }

    private void seekToMs(long targetMs) {
        if (player == null) return;
        long dur = player.getDuration();
        long target = Math.max(0L, targetMs);
        if (dur > 0) target = Math.min(dur, target);
        pendingInitialSeekMs = 0L;
        player.seekTo(target);
        elapsedText.setText(formatMs((int) target));
        syncPlaybackNotification();
    }

    private boolean hasValidIntroSegment() {
        return isSeries && !isLiveStream && introStartMs >= 0L && introEndMs > introStartMs + 3_000L;
    }

    private void performSkipIntro() {
        if (!hasValidIntroSegment()) return;
        skipIntroDone = true;
        if (skipIntroBar != null) {
            skipIntroBar.clearFocus();
            skipIntroBar.setVisibility(View.GONE);
        }
        seekToMs(introEndMs);
        showHud(tr("Intro skipped", "Заставка пропущена"));
    }

    private void fetchIntroSegmentForCurrentEpisode(boolean forceReset) {
        String key = (isSeries && !isLiveStream) ? (imdbId + ":S" + season + "E" + episode) : "";
        if (!forceReset && !key.isEmpty() && key.equals(introFetchedKey)) {
            return;
        }
        introStartMs = -1L;
        introEndMs = -1L;
        skipIntroDone = false;
        skipIntroAutoHidden = false;
        skipIntroShownAtMs = 0L;
        introFetchedKey = key;
        if (skipIntroBar != null) {
            skipIntroBar.clearFocus();
            skipIntroBar.setVisibility(View.GONE);
        }
        final int gen = introFetchGen.incrementAndGet();
        if (!isSeries || isLiveStream || imdbId.isEmpty() || season.isEmpty() || episode.isEmpty()) {
            return;
        }
        final String reqImdb = imdbId;
        final String reqS = season;
        final String reqE = episode;
        ioExecutor.execute(() -> {
            IntroDbClient.IntroSegment seg = IntroDbClient.fetchIntro(reqImdb, reqS, reqE);
            if (seg != null && gen == introFetchGen.get() && !activityStopped && !isFinishing() && !isDestroyed()) {
                introStartMs = seg.startMs;
                introEndMs = seg.endMs;
            }
        });
    }

    private void setControlsVisible(boolean visible) {
        if (inPipMode || screenLocked) visible = false;
        controlsVisible = visible;
        if (overlay != null) {
            if (isTvDevice) {
                overlay.setVisibility(visible ? View.VISIBLE : View.INVISIBLE);
                overlay.setDescendantFocusability(
                    visible
                        ? android.view.ViewGroup.FOCUS_AFTER_DESCENDANTS
                        : android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS
                );
                if (!visible) {
                    View cur = getCurrentFocus();
                    if (cur != null && isDescendantOf(cur, overlay)) {
                        cur.clearFocus();
                    }
                } else {
                    overlay.post(() -> {
                        if (!isFinishing() && !isDestroyed() && controlsVisible && !isValidPlayerFocus(getCurrentFocus())) {
                            focusDefaultPlayerControl();
                        }
                    });
                }
            } else {
                overlay.setVisibility(visible ? View.VISIBLE : View.GONE);
            }
        }
        handler.removeCallbacks(hideControlsTask);
        if (visible) scheduleHideControls();
        else enterImmersiveMode();
    }

    private void scheduleHideControls() {
        handler.removeCallbacks(hideControlsTask);
        boolean tvDrawerOpen = tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE;
        boolean errShown = errorOverlay != null && errorOverlay.getVisibility() == View.VISIBLE;
        boolean endedOrIdle = player != null && (
            player.getPlaybackState() == Player.STATE_ENDED
                || player.getPlaybackState() == Player.STATE_IDLE
                || player.getPlayerError() != null
        );
        if (controlsVisible && !inPipMode && !screenLocked && !isSeeking && openPickerCount == 0
            && !tvDrawerOpen && !speedBoostActive && !errShown && !endedOrIdle) {
            handler.postDelayed(hideControlsTask, isTvDevice ? 5500L : 5000L);
        }
    }

    private void updateSkipIntroVisibility(long pos, long dur) {
        if (skipIntroBar == null) return;
        boolean inWindow = hasValidIntroSegment() && !skipIntroDone && !inPipMode && !screenLocked
            && pos >= introStartMs && pos < introEndMs - 1_500L
            && (dur <= 0 || introEndMs <= dur + 5_000L);
        if (!inWindow) {
            if (skipIntroBar.getVisibility() != View.GONE) {
                skipIntroBar.clearFocus();
                skipIntroBar.setVisibility(View.GONE);
            }
            if (hasValidIntroSegment() && pos < introStartMs) {
                skipIntroShownAtMs = 0L;
                skipIntroAutoHidden = false;
            }
            return;
        }
        long now = android.os.SystemClock.elapsedRealtime();
        if (skipIntroShownAtMs == 0L) {
            skipIntroShownAtMs = now;
        }
        if (player != null && player.isPlaying() && !skipIntroAutoHidden
            && (now - skipIntroShownAtMs) >= SKIP_INTRO_AUTO_HIDE_MS) {
            skipIntroAutoHidden = true;
        }
        boolean show = !skipIntroAutoHidden || controlsVisible;
        int vis = show ? View.VISIBLE : View.GONE;
        if (skipIntroBar.getVisibility() != vis) {
            if (vis == View.GONE) skipIntroBar.clearFocus();
            skipIntroBar.setVisibility(vis);
        }
    }

    private void cycleResizeMode() {
        setResizeMode((resizeModeIndex + 1) % RESIZE_MODES.length);
    }

    private void setResizeMode(int idx) {
        resizeModeIndex = idx;
        if (playerView != null) {
            boolean forcePortraitFit = !isTvDevice && !isCurrentlyLandscape();
            playerView.setResizeMode(forcePortraitFit ? AspectRatioFrameLayout.RESIZE_MODE_FIT : RESIZE_MODES[idx]);
        }
        if (zoomBtn != null) zoomBtn.setText(getResizeLabel(idx));
        showHud(getResizeLabel(idx));
    }

    private void showSpeedPicker() {
        handler.removeCallbacks(hideControlsTask);
        int checked = 2;
        String[] speedLabels = {
            "0.5x", "0.75x", tr("1.0x (Normal)", "1.0x (Обычная)"), "1.25x", "1.5x", "1.75x", "2.0x"
        };
        for (int i = 0; i < SPEEDS.length; i++) {
            if (Math.abs(SPEEDS[i] - currentSpeed) < 0.01f) checked = i;
        }
        showPickerMenu(tr("Playback Speed", "Скорость"), speedLabels, checked, which -> {
            currentSpeed = SPEEDS[which];
            if (player != null) {
                player.setPlaybackParameters(new PlaybackParameters(currentSpeed));
                syncPlaybackNotification();
            }
            if (speedBtn != null) speedBtn.setText(String.format(Locale.US, "%.2gx", currentSpeed));
            showHud(String.format(Locale.US, "%.2gx", currentSpeed));
        });
    }

    private void showQualityPicker() {
        handler.removeCallbacks(hideControlsTask);
        String[] items = new String[qualities.size()];
        for (int i = 0; i < qualities.size(); i++) {
            items[i] = (i == currentQualityIndex ? "✓ " : "") + qualities.get(i);
        }
        showPickerMenu(tr("Video Quality", "Качество видео"), items, currentQualityIndex, which -> {
            if (which != currentQualityIndex) {
                switchQualityInPlace(which);
            }
        });
    }

    private void showAudioPicker() {
        handler.removeCallbacks(hideControlsTask);
        String[] items = new String[translators.size()];
        int selIdx = -1;
        for (int i = 0; i < translators.size(); i++) {
            AudioTrack t = translators.get(i);
            boolean cur = t.id.equals(currentTranslatorId);
            if (cur) selIdx = i;
            items[i] = (cur ? "✓ " : "") + t.name;
        }
        showPickerMenu(tr("Audio Track / Voiceover", "Озвучка / Аудиодорожка"), items, selIdx, which -> {
            AudioTrack picked = translators.get(which);
            if (!picked.id.equals(currentTranslatorId)) {
                requestSeamlessAudioSwitch(picked.id, picked.name);
            }
        });
    }

    private void showSubtitlePicker() {
        handler.removeCallbacks(hideControlsTask);
        List<String> labels = new ArrayList<>();
        labels.add((currentSubtitleIndex < 0 ? "✓ " : "") + tr("Off", "Выкл"));
        for (int i = 0; i < subtitles.size(); i++) {
            labels.add((i == currentSubtitleIndex ? "✓ " : "") + subtitles.get(i).label);
        }
        final int idxOnline = !imdbId.isEmpty() ? labels.size() : -1;
        if (idxOnline >= 0) labels.add(tr("Find more subtitles online…", "Найти субтитры онлайн…"));
        final int idxSync = labels.size();
        labels.add(tr("Timing sync (", "Синхронизация (") + formatOffset(subtitleOffsetMs) + ")");

        showPickerMenu(tr("Subtitles", "Субтитры"), labels.toArray(new String[0]), currentSubtitleIndex + 1, which -> {
            if (which == 0) {
                subtitleLoadGen.incrementAndGet();
                currentSubtitleIndex = -1;
                activeCues = new ArrayList<>();
                lastCueIndex = 0;
                subtitleView.setVisibility(View.GONE);
                if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
                updateQuickSubSyncVisibility();
            } else if (which <= subtitles.size()) {
                currentSubtitleIndex = which - 1;
                loadSubtitleTrack(currentSubtitleIndex);
                if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
                updateQuickSubSyncVisibility();
            } else if (which == idxOnline) {
                searchOnlineSubtitles();
            } else if (which == idxSync) {
                showSubtitleSyncDialog();
            }
        });
    }

    private int[] activeSubSizeTable() {
        return isTvDevice ? SUB_SIZES_TV : SUB_SIZES;
    }

    private int getCurrentSubSizeIndex() {
        int[] table = activeSubSizeTable();
        int bestIdx = 1;
        int bestDist = Integer.MAX_VALUE;
        for (int i = 0; i < table.length; i++) {
            int d = Math.abs(table[i] - subtitleSizeSp);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        return bestIdx;
    }

    private int fontScaleToSizeIndex(float scale) {
        int bestIdx = 1;
        float bestDist = Float.MAX_VALUE;
        for (int i = 0; i < SUB_FONT_SCALES.length; i++) {
            float d = Math.abs(SUB_FONT_SCALES[i] - scale);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        return bestIdx;
    }

    private void loadSavedSubtitleStyle(SharedPreferences legacyPrefs) {
        SharedPreferences shared = getSharedPreferences(CastController.PREFS_SUB_STYLE, MODE_PRIVATE);
        int[] table = activeSubSizeTable();
        if (shared.contains("fontScale") || shared.contains("colorMode") || shared.contains("bgMode")) {
            float scale = shared.getFloat("fontScale", 1.0f);
            subtitleSizeSp = table[fontScaleToSizeIndex(scale)];
            subtitleColorMode = shared.getInt("colorMode", 0);
            subtitleBgMode = shared.getInt("bgMode", 1);
        } else {
            subtitleSizeSp = legacyPrefs.getInt(PREF_SUB_SIZE_SP, isTvDevice ? 22 : 18);
            subtitleColorMode = legacyPrefs.getInt(PREF_SUB_COLOR, 0);
            subtitleBgMode = legacyPrefs.getInt(PREF_SUB_BG, 1);
        }
    }

    private void saveSharedSubtitleStyle() {
        int sizeIdx = getCurrentSubSizeIndex();
        float fontScale = SUB_FONT_SCALES[Math.max(0, Math.min(SUB_FONT_SCALES.length - 1, sizeIdx))];
        getSharedPreferences(CastController.PREFS_SUB_STYLE, MODE_PRIVATE)
            .edit()
            .putFloat("fontScale", fontScale)
            .putInt("colorMode", subtitleColorMode)
            .putInt("bgMode", subtitleBgMode)
            .apply();
        getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
            .edit()
            .putInt(PREF_SUB_SIZE_SP, subtitleSizeSp)
            .putInt(PREF_SUB_COLOR, subtitleColorMode)
            .putInt(PREF_SUB_BG, subtitleBgMode)
            .apply();
    }

    private void showSubtitleStyleDialog() {
        handler.removeCallbacks(hideControlsTask);
        int curSizeIdx = getCurrentSubSizeIndex();
        String[] opts = {
            (curSizeIdx == 0 ? "✓ " : "") + tr("Size: Small", "Размер: Мелкий"),
            (curSizeIdx == 1 ? "✓ " : "") + tr("Size: Medium", "Размер: Средний"),
            (curSizeIdx == 2 ? "✓ " : "") + tr("Size: Large", "Размер: Крупный"),
            (curSizeIdx == 3 ? "✓ " : "") + tr("Size: Extra Large", "Размер: Очень крупный"),
            (subtitleColorMode == 0 ? "✓ " : "") + tr("Color: White", "Цвет: Белый"),
            (subtitleColorMode == 1 ? "✓ " : "") + tr("Color: Yellow", "Цвет: Жёлтый"),
            (subtitleBgMode == 0 ? "✓ " : "") + tr("Background: Transparent", "Фон: Прозрачный"),
            (subtitleBgMode == 1 ? "✓ " : "") + tr("Background: Semi-dark", "Фон: Полупрозрачный"),
            (subtitleBgMode == 2 ? "✓ " : "") + tr("Background: Solid black", "Фон: Чёрный")
        };
        showPickerMenu(tr("Subtitle Style", "Стиль субтитров"), opts, curSizeIdx, which -> {
            int[] table = activeSubSizeTable();
            if (which >= 0 && which <= 3) subtitleSizeSp = table[which];
            else if (which == 4) subtitleColorMode = 0;
            else if (which == 5) subtitleColorMode = 1;
            else if (which == 6) subtitleBgMode = 0;
            else if (which == 7) subtitleBgMode = 1;
            else if (which == 8) subtitleBgMode = 2;
            applySubtitleAppearance();
            saveSharedSubtitleStyle();
            showHud(tr("Subtitle style saved", "Стиль субтитров сохранён"));
        });
    }

    private void showSubtitleSyncDialog() {
        String[] opts = {
            tr("-2.0s (earlier)", "-2.0с (раньше)"),
            tr("-0.5s (earlier)", "-0.5с (раньше)"),
            tr("Reset (0.0s)", "Сброс (0.0с)"),
            tr("+0.5s (later)", "+0.5с (позже)"),
            tr("+2.0s (later)", "+2.0с (позже)")
        };
        int[] deltas = {-2000, -500, 0, 500, 2000};
        showPickerMenu(tr("Subtitle Sync · ", "Синхронизация · ") + formatOffset(subtitleOffsetMs), opts, 2, which -> {
            if (which == 2) subtitleOffsetMs = 0;
            else subtitleOffsetMs += deltas[which];
            if (!mediaKey.isEmpty()) {
                getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
                    .edit().putInt("sub_off_" + mediaKey, subtitleOffsetMs).apply();
            }
            showHud(tr("Sub sync: ", "Субтитры: ") + formatOffset(subtitleOffsetMs));
        });
    }

    private void searchOnlineSubtitles() {
        Toast.makeText(this, tr("Searching OpenSubtitles...", "Поиск OpenSubtitles..."), Toast.LENGTH_SHORT).show();
        if (ioExecutor.isShutdown()) return;
        try {
        ioExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String path = isSeries && !season.isEmpty() && !episode.isEmpty()
                    ? ("series/" + imdbId + ":" + season + ":" + episode + ".json")
                    : ("movie/" + imdbId + ".json");
                URL u = new URL("https://opensubtitles-v3.strem.io/subtitles/" + path);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(12_000);
                conn.setRequestProperty("User-Agent", "MovieFinder/5.0.0");
                if (conn.getResponseCode() != 200) throw new Exception("HTTP " + conn.getResponseCode());
                String body = readAllUtf8(conn.getInputStream());
                JSONObject json = new JSONObject(body);
                JSONArray arr = json.optJSONArray("subtitles");
                List<SubTrack> found = new ArrayList<>();
                if (arr != null) {
                    Map<String, Integer> perLang = new HashMap<>();
                    for (int i = 0; i < arr.length() && found.size() < 40; i++) {
                        JSONObject s = arr.optJSONObject(i);
                        if (s == null) continue;
                        String subUrl = s.optString("url", "");
                        String lang = s.optString("lang", "eng").toLowerCase(Locale.ROOT);
                        if (subUrl.isEmpty()) continue;
                        int count = perLang.containsKey(lang) ? perLang.get(lang) : 0;
                        if (count >= 4) continue;
                        perLang.put(lang, count + 1);
                        String langName = prettyLang(lang);
                        found.add(new SubTrack(langName + " (Online #" + (count + 1) + ")", subUrl, lang));
                    }
                }
                handler.post(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (found.isEmpty()) {
                        Toast.makeText(this, tr("No online subtitles found.", "Субтитры онлайн не найдены."), Toast.LENGTH_SHORT).show();
                        return;
                    }
                    String[] labels = new String[found.size()];
                    for (int i = 0; i < found.size(); i++) labels[i] = found.get(i).label;
                    showPickerMenu("OpenSubtitles", labels, 0, which -> {
                        SubTrack picked = found.get(which);
                        subtitles.add(picked);
                        currentSubtitleIndex = subtitles.size() - 1;
                        try {
                            JSONObject o = new JSONObject();
                            o.put("label", picked.label);
                            o.put("url", picked.url);
                            o.put("lang", picked.lang);
                            lastAddedSubJson = o.toString();
                        } catch (Exception ignored) {}
                        loadSubtitleTrack(currentSubtitleIndex);
                        if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
                        updateQuickSubSyncVisibility();
                    });
                });
            } catch (Exception e) {
                handler.post(() -> Toast.makeText(this, "OpenSubtitles: " + e.getMessage(), Toast.LENGTH_SHORT).show());
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {}
    }

    private String getSubtitleButtonLabel() {
        if (currentSubtitleIndex >= 0 && currentSubtitleIndex < subtitles.size()) {
            String lbl = subtitles.get(currentSubtitleIndex).label;
            if (lbl.length() > 12) lbl = lbl.substring(0, 12) + "…";
            return "CC · " + lbl;
        }
        return tr("CC", "Субт.");
    }

    private final java.util.concurrent.atomic.AtomicInteger subtitleLoadGen = new java.util.concurrent.atomic.AtomicInteger(0);

    private void loadSubtitleTrack(int index) {
        final int gen = subtitleLoadGen.incrementAndGet();
        if (index < 0 || index >= subtitles.size()) {
            activeCues = new ArrayList<>();
            lastCueIndex = 0;
            subtitleView.setVisibility(View.GONE);
            return;
        }
        SubTrack track = subtitles.get(index);
        showHud("CC · " + track.label);
        if (!ioExecutor.isShutdown()) try {
        ioExecutor.execute(() -> {
            List<SubtitleCue> parsed = new ArrayList<>();
            if (track.url.startsWith("file://")) {
                try (FileInputStream fis = new FileInputStream(new File(URI.create(track.url)))) {
                    parsed = parseSubtitles(LocalStreamProxy.decodeSubtitleBytes(readAllBytes(fis)));
                } catch (Exception ignored) {
                }
            } else {
                String current = track.url;
                boolean externalSub = track.url.contains("strem.io");
                String initHost = "";
                String refHost = "";
                try { initHost = new URL(track.url).getHost(); } catch (Exception ignored) {}
                try { if (!referer.isEmpty()) refHost = new URL(referer).getHost(); } catch (Exception ignored) {}
                for (int hops = 0; hops < 6; hops++) {
                    HttpURLConnection conn = null;
                    try {
                        URL reqUrl = new URL(current);
                        String reqHost = reqUrl.getHost();
                        conn = (HttpURLConnection) reqUrl.openConnection();
                        conn.setConnectTimeout(10_000);
                        conn.setReadTimeout(12_000);
                        conn.setInstanceFollowRedirects(false);
                        if (!userAgent.isEmpty()) conn.setRequestProperty("User-Agent", userAgent);
                        if (!referer.isEmpty() && !externalSub) conn.setRequestProperty("Referer", referer);
                        if (!cookie.isEmpty() && !externalSub
                            && (sameDomainHost(reqHost, initHost) || sameDomainHost(reqHost, refHost))) {
                            conn.setRequestProperty("Cookie", cookie);
                        }
                        int code = conn.getResponseCode();
                        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (loc == null || loc.isEmpty()) break;
                            current = new URL(reqUrl, loc).toString();
                            continue;
                        }
                        if (code >= 200 && code < 300) {
                            // Older Russian .srt files are Windows-1251: decode strict UTF-8, else cp1251
                            parsed = parseSubtitles(LocalStreamProxy.decodeSubtitleBytes(readAllBytes(conn.getInputStream())));
                        }
                        break;
                    } catch (Exception ignored) {
                        break;
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }
            }
            final List<SubtitleCue> finalCues = parsed;
            runOnUiThread(() -> {
                if (subtitleLoadGen.get() == gen && !isFinishing() && !isDestroyed()) {
                    activeCues = finalCues;
                    lastCueIndex = 0;
                    if (finalCues.isEmpty() && subtitleView != null) {
                        subtitleView.setVisibility(View.GONE);
                    }
                }
            });
        });
        } catch (java.util.concurrent.RejectedExecutionException ignored) {}
    }

    private void updateSubtitleOverlay(int posMs) {
        List<SubtitleCue> cues = activeCues;
        if (cues == null || cues.isEmpty()) {
            if (subtitleView.getVisibility() != View.GONE) subtitleView.setVisibility(View.GONE);
            return;
        }
        int adj = posMs - subtitleOffsetMs;
        int n = cues.size();
        String found = null;

        if (lastCueIndex >= 0 && lastCueIndex < n) {
            SubtitleCue cur = cues.get(lastCueIndex);
            if (adj >= cur.startMs && adj <= cur.endMs) {
                found = cur.text;
            } else if (lastCueIndex + 1 < n) {
                SubtitleCue next = cues.get(lastCueIndex + 1);
                if (adj >= next.startMs && adj <= next.endMs) {
                    lastCueIndex++;
                    found = next.text;
                }
            }
        }

        if (found == null) {
            int lo = 0;
            int hi = n - 1;
            int rightmost = -1;
            while (lo <= hi) {
                int mid = (lo + hi) >>> 1;
                if (cues.get(mid).startMs <= adj) {
                    rightmost = mid;
                    lo = mid + 1;
                } else {
                    hi = mid - 1;
                }
            }
            if (rightmost >= 0) {
                int minIdx = Math.max(0, rightmost - 8);
                for (int i = rightmost; i >= minIdx; i--) {
                    SubtitleCue c = cues.get(i);
                    if (adj >= c.startMs && adj <= c.endMs) {
                        lastCueIndex = i;
                        found = c.text;
                        break;
                    }
                }
                if (found == null) {
                    lastCueIndex = rightmost;
                }
            } else {
                lastCueIndex = 0;
            }
        }

        if (found != null && !found.isEmpty()) {
            if (!found.equals(lastSubtitleText)) {
                lastSubtitleText = found;
                subtitleView.setText(found);
            }
            if (subtitleView.getVisibility() != View.VISIBLE) subtitleView.setVisibility(View.VISIBLE);
        } else if (subtitleView.getVisibility() != View.GONE) {
            lastSubtitleText = "";
            subtitleView.setVisibility(View.GONE);
        }
    }

    static List<SubtitleCue> parseSubtitles(String raw) {
        List<SubtitleCue> list = new ArrayList<>();
        if (raw == null || raw.isEmpty()) return list;
        String clean = raw.replace("\uFEFF", "").replace("\r\n", "\n").replace('\r', '\n');
        String[] blocks = clean.split("\n[ \\t]*\n+");
        for (String block : blocks) {
            String[] lines = block.split("\n");
            for (int i = 0; i < lines.length; i++) {
                Matcher m = CUE_TIME.matcher(lines[i]);
                if (m.find()) {
                    int start = toMs(m.group(1), m.group(2), m.group(3), m.group(4));
                    int end = toMs(m.group(5), m.group(6), m.group(7), m.group(8));
                    StringBuilder sb = new StringBuilder();
                    for (int j = i + 1; j < lines.length; j++) {
                        String line = lines[j].replaceAll("<[^>]+>", "").trim();
                        if (!line.isEmpty()) {
                            if (sb.length() > 0) sb.append('\n');
                            sb.append(line);
                        }
                    }
                    if (sb.length() > 0) list.add(new SubtitleCue(start, end, sb.toString()));
                    break;
                }
            }
        }
        list.sort((a, b) -> Integer.compare(a.startMs, b.startMs));
        return list;
    }

    private static int toMs(String h, String m, String s, String ms) {
        int hrs = h == null || h.isEmpty() ? 0 : Integer.parseInt(h);
        int frac = Integer.parseInt(ms);
        if (ms.length() == 1) frac *= 100;
        else if (ms.length() == 2) frac *= 10;
        return ((hrs * 3600) + (Integer.parseInt(m) * 60) + Integer.parseInt(s)) * 1000 + frac;
    }

    private PictureInPictureParams buildPipParams(boolean playing) {
        Rational aspect = new Rational(Math.max(1, videoWidth), Math.max(1, videoHeight));
        float ratio = (float) videoWidth / Math.max(1f, (float) videoHeight);
        if (ratio < 0.5f) aspect = new Rational(1, 2);
        else if (ratio > 2.35f) aspect = new Rational(235, 100);
        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
            .setAspectRatio(aspect);
        if (playerView != null) {
            Rect rect = new Rect();
            if (playerView.getGlobalVisibleRect(rect) && !rect.isEmpty()) {
                builder.setSourceRectHint(rect);
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(!isTvDevice && playing);
        }
        return builder.build();
    }

    private void updatePipParams(boolean playing) {
        try {
            setPictureInPictureParams(buildPipParams(playing));
        } catch (Exception ignored) {
        }
    }

    private boolean canEnterPipAutomatically() {
        return !isTvDevice
            && !inPipMode
            && player != null
            && !completedSent
            && player.getPlaybackState() != Player.STATE_IDLE
            && player.getPlaybackState() != Player.STATE_ENDED
            && getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private void enterPipOrClose() {
        if (canEnterPipAutomatically()) {
            try {
                wasLandscapeBeforePip = isCurrentlyLandscape();
                enterPictureInPictureMode(buildPipParams(player.isPlaying()));
                return;
            } catch (Exception ignored) {
            }
        }
        finishWithAction("closed");
    }

    private void enterPipNow() {
        try {
            wasLandscapeBeforePip = isCurrentlyLandscape();
            enterPictureInPictureMode(buildPipParams(player != null && player.isPlaying()));
        } catch (Exception ignored) {
        }
    }

    /**
     * A new title delivered to the running instance (singleTop reuse, e.g. while in PiP).
     * Saves the old item's progress, then rebuilds the player for the new intent's media.
     * Intents without a URL (notification / lock-screen tap) only bring the player to front.
     */
    @Override
    protected void onNewIntent(@NonNull Intent intent) {
        super.onNewIntent(intent);
        if (safeStr(intent.getStringExtra(EXTRA_URL)).isEmpty()) return;
        saveCurrentProgress(completedSent);
        handler.removeCallbacks(tickTask);
        handler.removeCallbacks(autoNextTick);
        if (player != null) {
            player.release();
            player = null;
        }
        activeCleanStreamUrl = "";
        pendingInitialSeekMs = 0L;
        setIntent(intent);
        readExtras();
        SharedPreferences legacyPrefs = getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE);
        loadSavedSubtitleStyle(legacyPrefs);
        applySubtitleAppearance();
        if (subtitleOffsetMs == 0 && !mediaKey.isEmpty()) {
            subtitleOffsetMs = legacyPrefs.getInt("sub_off_" + mediaKey, 0);
        }
        pendingSwitchReqId = "";
        pendingSwitchIsRefresh = false;
        autoRefreshAttempts = 0;
        lastPlaybackReadyMs = 0L;
        lastRefreshFallbackErr = "";
        triedFallback = false;
        triedStreamIndices.clear();
        if (screenLocked) setScreenLocked(false);
        lastAddedSubJson = "";
        completedSent = false;
        fetchIntroSegmentForCurrentEpisode(true);
        autoNextCancelled = false;
        autoNextCountdown = 0;
        subtitleLoadGen.incrementAndGet();
        activeCues = new ArrayList<>();
        lastCueIndex = 0;
        if (tvDrawerBackdrop != null && tvDrawerBackdrop.getVisibility() == View.VISIBLE) {
            closeTvSideDrawer();
        }
        lastSubtitleText = "";
        if (subtitleView != null) subtitleView.setVisibility(View.GONE);
        if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
        if (skipIntroBar != null) skipIntroBar.setVisibility(View.GONE);
        if (titleView != null) titleView.setText(title);
        if (prevBtn != null) prevBtn.setVisibility(hasPrev ? View.VISIBLE : View.GONE);
        if (nextBtn != null) nextBtn.setVisibility(hasNext ? View.VISIBLE : View.GONE);
        if (qualityBtn != null) {
            qualityBtn.setVisibility(((!isLiveStream && !qualities.isEmpty()) || qualities.size() > 1) ? View.VISIBLE : View.GONE);
            qualityBtn.setText(getQualityButtonLabel());
        }
        if (audioBtn != null) audioBtn.setVisibility((!isLiveStream && !translators.isEmpty()) ? View.VISIBLE : View.GONE);
        liveBehindEdge = false;
        if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
        applyLiveStreamUi(isLiveStream);
        hideErrorOverlay();
        failedLiveUrl = "";
        updateQuickSubSyncVisibility();
        setLoadingVisible(true, isLiveStream
            ? tr("Connecting to live channel...", "Подключение к каналу...")
            : tr("Loading video...", "Загрузка видео..."));
        initPlayer();
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (!isTvDevice && Build.VERSION.SDK_INT < Build.VERSION_CODES.S && player != null && player.isPlaying()) {
            enterPipNow();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, @NonNull Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        inPipMode = isInPictureInPictureMode;
        if (isInPictureInPictureMode) {
            stopSpeedBoost();
            if (overlay != null) overlay.setVisibility(View.GONE);
            if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
            if (skipIntroBar != null) skipIntroBar.setVisibility(View.GONE);
            if (unlockBtn != null) unlockBtn.setVisibility(View.GONE);
            if (subtitleView != null) subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        } else {
            if (getLifecycle().getCurrentState() == androidx.lifecycle.Lifecycle.State.CREATED) {
                finishWithAction("closed");
                return;
            }
            if (subtitleView != null) subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSizeSp);
            if (!isTvDevice) {
                boolean shouldRestoreLandscape = orientationLocked
                    ? (lockedOrientationMode == ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                        || lockedOrientationMode == ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                        || lockedOrientationMode == ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE)
                    : wasLandscapeBeforePip;
                if (shouldRestoreLandscape) {
                    pendingLandscapeRestoreAfterPip = true;
                    pipExitGuardUntilMs = System.currentTimeMillis() + 1400L;
                    restoreLandscapeAfterPip(true);
                    handler.postDelayed(() -> restoreLandscapeAfterPip(false), 120L);
                    handler.postDelayed(() -> restoreLandscapeAfterPip(false), 320L);
                    handler.postDelayed(() -> restoreLandscapeAfterPip(false), 620L);
                    handler.postDelayed(() -> restoreLandscapeAfterPip(false), 980L);
                }
            }
            enterImmersiveMode();
            updateRotateButtonLabel();
            if (controlsVisible) scheduleHideControls();
        }
    }

    private void saveCurrentProgress(boolean completed) {
        if (isLiveStream || mediaKey.isEmpty() || mediaKey.startsWith("live_") || player == null) return;
        long posSec = Math.max(0L, player.getCurrentPosition() / 1000L);
        long durSec = Math.max(0L, player.getDuration() / 1000L);
        if (!completed && ((pendingInitialSeekMs > 2500L && posSec < 3L) || (posSec < 3L && durSec <= 0L))) {
            return;
        }
        if (completed || (durSec > 60 && posSec > durSec - 15)) {
            posSec = 0L;
        }
        getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
            .edit()
            .putLong("pos_" + mediaKey, posSec)
            .putLong("dur_" + mediaKey, durSec)
            .putLong("ts_" + mediaKey, System.currentTimeMillis())
            .putInt("sub_off_" + mediaKey, subtitleOffsetMs)
            .apply();
    }

    private static boolean sameDomainHost(String hostA, String hostB) {
        if (hostA == null || hostB == null || hostA.isEmpty() || hostB.isEmpty()) return false;
        String a = hostA.toLowerCase(Locale.ROOT);
        String b = hostB.toLowerCase(Locale.ROOT);
        return a.equals(b) || a.endsWith("." + b) || b.endsWith("." + a);
    }

    private void finishWithAction(String action) {
        if (activeInstance == this) {
            PhonePlaybackService.setCommandListener(null);
            PhonePlaybackService.stop(this);
        }
        ioExecutor.shutdownNow();
        saveCurrentProgress(completedSent);
        if (player != null) {
            try { player.pause(); } catch (Exception ignored) {}
        }
        double posSec = player != null ? Math.max(0.0, player.getCurrentPosition() / 1000.0) : 0.0;
        double durSec = player != null && player.getDuration() > 0 ? player.getDuration() / 1000.0 : 0.0;
        Intent result = new Intent();
        result.putExtra(RESULT_ACTION, action);
        result.putExtra(RESULT_POSITION_SEC, posSec);
        result.putExtra(RESULT_DURATION_SEC, durSec);
        result.putExtra(RESULT_MEDIA_KEY, mediaKey);
        result.putExtra(RESULT_QUALITY_INDEX, currentQualityIndex);
        result.putExtra(RESULT_TRANSLATOR_ID, currentTranslatorId);
        result.putExtra(RESULT_SUBTITLE_INDEX, currentSubtitleIndex);
        result.putExtra(RESULT_SUBTITLE_OFFSET_MS, subtitleOffsetMs);
        result.putExtra(RESULT_ADDED_SUB_JSON, lastAddedSubJson);
        result.putExtra(RESULT_COMPLETED, completedSent);
        result.putExtra(RESULT_IMDB_ID, imdbId);
        result.putExtra(RESULT_TITLE, title);
        result.putExtra(RESULT_FAILED_URL, failedLiveUrl);
        setResult(RESULT_OK, result);
        finish();
    }

    private boolean isCurrentlyLandscape() {
        return getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
    }

    private boolean isWindowFullscreenLandscape() {
        boolean configLandscape = isCurrentlyLandscape();
        if (rootLayout != null && rootLayout.getWidth() > 0 && rootLayout.getHeight() > 0) {
            return configLandscape && rootLayout.getWidth() > rootLayout.getHeight();
        }
        return configLandscape;
    }

    @SuppressLint("SourceLockedOrientationActivity")
    private void restoreLandscapeAfterPip(boolean forceImmediate) {
        if (isTvDevice || isFinishing() || isDestroyed()) return;
        boolean pipActive = inPipMode || isInPictureInPictureMode();
        if (pipActive || !pendingLandscapeRestoreAfterPip) return;
        long now = System.currentTimeMillis();
        // Do NOT early-clear on the synchronous callback right as PiP ends, because the 16:9 PiP
        // window transiently reports ORIENTATION_LANDSCAPE before OneUI expands it to portrait!
        if (!forceImmediate && now >= pipExitGuardUntilMs - 900L && isWindowFullscreenLandscape()) {
            pendingLandscapeRestoreAfterPip = false;
            wasLandscapeBeforePip = true;
            updateRotateButtonLabel();
            return;
        }
        int targetOrient = (orientationLocked && lockedOrientationMode != ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED)
            ? lockedOrientationMode
            : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        if (!orientationLocked) {
            manualOrientationLock = true;
            manualTargetBand = 1;
        }
        currentOrientationBand = (targetOrient == ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE) ? 2 : 1;
        if (getRequestedOrientation() == targetOrient) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        setRequestedOrientation(targetOrient);
    }

    private int detectCurrentLandscapeOrientation() {
        int rot = android.view.Surface.ROTATION_90;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && getDisplay() != null) {
                rot = getDisplay().getRotation();
            } else if (getWindowManager() != null && getWindowManager().getDefaultDisplay() != null) {
                rot = getWindowManager().getDefaultDisplay().getRotation();
            }
        } catch (Exception ignored) {}
        if (rot == android.view.Surface.ROTATION_270) {
            return ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE;
        }
        return ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
    }

    private void updateOrientLockButton() {
        if (orientLockBtn == null || isTvDevice) return;
        String label;
        if (!orientationLocked) {
            label = tr("Auto", "Авто");
        } else if (lockedOrientationMode == ActivityInfo.SCREEN_ORIENTATION_PORTRAIT) {
            label = tr("Vertical", "Верт.");
        } else {
            label = tr("Horizontal", "Гориз.");
        }
        orientLockBtn.setText(label);
        orientLockBtn.setCompoundDrawablesRelativeWithIntrinsicBounds(
            R.drawable.ic_player_orient_auto, 0, 0, 0
        );
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(6));
        if (orientationLocked) {
            bg.setColor(Color.parseColor("#CC2A0B0D"));
            bg.setStroke(dp(1), Color.parseColor("#E50914"));
        } else {
            bg.setColor(Color.parseColor("#B8141414"));
            bg.setStroke(dp(1), Color.parseColor("#38FFFFFF"));
        }
        orientLockBtn.setBackground(bg);
    }

    private void showOrientationPicker() {
        if (isTvDevice) return;
        String[] items = new String[]{
            tr("Auto", "Авто"),
            tr("Horizontal", "Горизонтально"),
            tr("Vertical", "Вертикально")
        };
        int selectedIdx = 0;
        if (orientationLocked) {
            selectedIdx = (lockedOrientationMode == ActivityInfo.SCREEN_ORIENTATION_PORTRAIT) ? 2 : 1;
        }
        showPickerMenu(tr("Orientation", "Ориентация"), items, selectedIdx, this::applyOrientationChoice);
    }

    @SuppressLint("SourceLockedOrientationActivity")
    private void applyOrientationChoice(int choice) {
        if (isTvDevice) return;
        pendingLandscapeRestoreAfterPip = false;
        manualOrientationLock = false;
        manualTargetBand = -1;
        if (choice == 0) {
            orientationLocked = false;
            lockedOrientationMode = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
            lastSensorRotateMs = 0L;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            showHud(tr("Orientation: Auto", "Ориентация: Авто"));
        } else if (choice == 1) {
            orientationLocked = true;
            lockedOrientationMode = isCurrentlyLandscape()
                ? detectCurrentLandscapeOrientation()
                : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
            currentOrientationBand = (lockedOrientationMode == ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE) ? 2 : 1;
            setRequestedOrientation(lockedOrientationMode);
            showHud(tr("Orientation: Horizontal", "Ориентация: Горизонтально"));
        } else if (choice == 2) {
            orientationLocked = true;
            lockedOrientationMode = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
            currentOrientationBand = 0;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            showHud(tr("Orientation: Vertical", "Ориентация: Вертикально"));
        }
        updateOrientLockButton();
        updateRotateButtonLabel();
        scheduleHideControls();
    }

    private void updateRotateButtonLabel() {
        boolean landscape = isCurrentlyLandscape();
        boolean pipActive = inPipMode || isInPictureInPictureMode();
        if (!pipActive && !pendingLandscapeRestoreAfterPip && System.currentTimeMillis() >= pipExitGuardUntilMs) {
            wasLandscapeBeforePip = landscape;
        }
        if (rotateBtn != null) {
            rotateBtn.setContentDescription(landscape ? "Portrait" : "Landscape");
        }
        if (!isTvDevice) {
            if (zoomBtn != null) {
                zoomBtn.setVisibility(landscape ? View.VISIBLE : View.GONE);
            }
            if (playerView != null && !pipActive) {
                // Never stretch/zoom a horizontal movie across a vertical portrait screen
                playerView.setResizeMode(landscape ? RESIZE_MODES[resizeModeIndex] : AspectRatioFrameLayout.RESIZE_MODE_FIT);
            }
        }
    }

    @SuppressLint("SourceLockedOrientationActivity")
    private void setupOrientationSensor() {
        currentOrientationBand = isCurrentlyLandscape() ? 1 : 0;
        orientationListener = new OrientationEventListener(this, SensorManager.SENSOR_DELAY_NORMAL) {
            @Override
            public void onOrientationChanged(int orientation) {
                if (orientation == OrientationEventListener.ORIENTATION_UNKNOWN) return;
                if (inPipMode || screenLocked || orientationLocked || pendingLandscapeRestoreAfterPip
                    || System.currentTimeMillis() < pipExitGuardUntilMs) return;

                int physicalBand = -1;
                if (orientation >= 330 || orientation <= 30) {
                    physicalBand = 0; // Portrait
                } else if (orientation >= 240 && orientation <= 300) {
                    physicalBand = 1; // Landscape
                } else if (orientation >= 60 && orientation <= 120) {
                    physicalBand = 2; // Reverse landscape
                }
                if (physicalBand < 0) return;

                // Keep manual Rotate override until the phone physically turns to match it
                if (manualOrientationLock) {
                    boolean matched = (manualTargetBand == 0 && physicalBand == 0)
                        || (manualTargetBand == 1 && (physicalBand == 1 || physicalBand == 2));
                    if (matched) {
                        manualOrientationLock = false;
                        manualTargetBand = -1;
                        currentOrientationBand = physicalBand;
                        if (physicalBand == 1) {
                            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                        } else if (physicalBand == 2) {
                            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE);
                        }
                    }
                    return;
                }

                if (physicalBand == currentOrientationBand) return;
                long now = System.currentTimeMillis();
                if (now - lastSensorRotateMs < 450L) return;
                lastSensorRotateMs = now;
                currentOrientationBand = physicalBand;

                if (physicalBand == 0) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                } else if (physicalBand == 1) {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                } else {
                    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE);
                }
                updateRotateButtonLabel();
            }
        };
    }

    @SuppressLint("SourceLockedOrientationActivity")
    private void toggleOrientationManual() {
        pendingLandscapeRestoreAfterPip = false;
        lastSensorRotateMs = System.currentTimeMillis();
        if (orientationLocked) {
            manualOrientationLock = false;
            manualTargetBand = -1;
            if (isCurrentlyLandscape()) {
                lockedOrientationMode = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT;
                currentOrientationBand = 0;
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                showHud(tr("Locked: Vertical", "Заблок.: вертикально"));
            } else {
                lockedOrientationMode = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
                currentOrientationBand = 1;
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
                showHud(tr("Locked: Horizontal", "Заблок.: горизонтально"));
            }
            updateOrientLockButton();
            updateRotateButtonLabel();
            scheduleHideControls();
            return;
        }
        manualOrientationLock = true;
        if (isCurrentlyLandscape()) {
            manualTargetBand = 0;
            currentOrientationBand = 0;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
            showHud(tr("Portrait", "Портрет"));
        } else {
            manualTargetBand = 1;
            currentOrientationBand = 1;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            showHud(tr("Landscape", "Альбомный"));
        }
        updateRotateButtonLabel();
        scheduleHideControls();
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        boolean pipActive = inPipMode || isInPictureInPictureMode();
        if (!pipActive) {
            if (pendingLandscapeRestoreAfterPip) {
                if (newConfig.orientation == Configuration.ORIENTATION_PORTRAIT) {
                    // PiP expand landed in portrait on OneUI — immediately re-force landscape!
                    handler.post(() -> restoreLandscapeAfterPip(true));
                } else if (newConfig.orientation == Configuration.ORIENTATION_LANDSCAPE
                    && newConfig.screenWidthDp > newConfig.screenHeightDp
                    && System.currentTimeMillis() >= pipExitGuardUntilMs - 1050L) {
                    pendingLandscapeRestoreAfterPip = false;
                    wasLandscapeBeforePip = true;
                }
            }
            enterImmersiveMode();
        }
        updateRotateButtonLabel();
    }

    @Override
    protected void onStart() {
        super.onStart();
        activityStopped = false;
        if (player != null) {
            if (playbackCommandListener != null) {
                PhonePlaybackService.setCommandListener(playbackCommandListener);
            }
            handler.removeCallbacks(tickTask);
            handler.post(tickTask);
            if (isTvDevice && !player.isPlaying() && !isLoadingOverlayVisible) {
                setControlsVisible(true);
                focusDefaultPlayerControl();
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!inPipMode) {
            enterImmersiveMode();
        }
        if (orientationListener != null && orientationListener.canDetectOrientation()) {
            orientationListener.enable();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        stopSpeedBoost();
        if (orientationListener != null) {
            orientationListener.disable();
        }
        saveCurrentProgress(completedSent);
        syncPlaybackNotification();
    }

    @Override
    protected void onStop() {
        super.onStop();
        activityStopped = true;
        handler.removeCallbacks(tickTask);
        saveCurrentProgress(completedSent);
        if (isTvDevice) {
            if (player != null) {
                try { player.pause(); } catch (Exception ignored) {}
            }
            if (activeInstance == this) {
                PhonePlaybackService.setCommandListener(null);
                PhonePlaybackService.stop(this);
            }
        } else {
            syncPlaybackNotification();
        }
    }

    @Override
    protected void onDestroy() {
        if (loadingPulseAnim != null) {
            loadingPulseAnim.cancel();
            loadingPulseAnim = null;
        }
        if (activePickerDialog != null && activePickerDialog.isShowing()) {
            try { activePickerDialog.dismiss(); } catch (Exception ignored) {}
            activePickerDialog = null;
        }
        if (activeInstance == this) {
            activeInstance = null;
            PhonePlaybackService.setCommandListener(null);
            PhonePlaybackService.stop(this);
        }
        ioExecutor.shutdownNow();
        if (orientationListener != null) {
            orientationListener.disable();
            orientationListener = null;
        }
        handler.removeCallbacksAndMessages(null);
        if (player != null) {
            player.release();
            player = null;
        }
        activeCleanStreamUrl = "";
        super.onDestroy();
    }

    private void enterImmersiveMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (getWindow() == null || getWindow().getDecorView() == null) return;
            WindowInsetsController ctrl = getWindow().getInsetsController();
            if (ctrl != null) {
                ctrl.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            if (getWindow() == null || getWindow().getDecorView() == null) return;
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            );
        }
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        );
    }

    private static String safeStr(String s) {
        return s == null ? "" : s;
    }

    private static String formatMs(int ms) {
        int totalSec = Math.max(0, ms / 1000);
        int h = totalSec / 3600;
        int m = (totalSec % 3600) / 60;
        int s = totalSec % 60;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%d:%02d", m, s);
    }

    private static String formatOffset(int ms) {
        if (ms == 0) return "0.0s";
        return String.format(Locale.US, "%+.1fs", ms / 1000.0);
    }

    private static String readAllUtf8(InputStream in) throws Exception {
        return new String(readAllBytes(in), StandardCharsets.UTF_8);
    }

    private static byte[] readAllBytes(InputStream in) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int n;
        int total = 0;
        while ((n = in.read(chunk)) != -1) {
            total += n;
            if (total > 4 * 1024 * 1024) break;
            buf.write(chunk, 0, n);
        }
        in.close();
        return buf.toByteArray();
    }

    private static String prettyLang(String code) {
        switch (code) {
            case "eng": case "en": return "English";
            case "rus": case "ru": return "Русский";
            case "tur": case "tr": return "Türkçe";
            case "aze": case "az": return "Azərbaycanca";
            case "spa": case "es": return "Español";
            case "fre": case "fra": case "fr": return "Français";
            case "ger": case "deu": case "de": return "Deutsch";
            case "ita": case "it": return "Italiano";
            case "por": case "pob": case "pt": return "Português";
            case "ara": case "ar": return "العربية";
            case "ukr": case "uk": return "Українська";
            case "jpn": case "ja": return "日本語";
            case "kor": case "ko": return "한국어";
            default: return code.toUpperCase(Locale.ROOT);
        }
    }
}
