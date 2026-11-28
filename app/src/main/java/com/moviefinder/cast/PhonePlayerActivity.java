package com.moviefinder.cast;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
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
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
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
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fullscreen ExoPlayer (Media3) phone video player with Netflix-grade dark-glass controls:
 * double-tap +/-10s seek, swipe brightness/volume, pinch-to-zoom/aspect ratio, playback speed,
 * Picture-in-Picture, live WebVTT/SRT subtitles with size & timing sync + online OpenSubtitles search,
 * resolution/audio switching, auto-next episode countdown, and Cast-to-TV handoff.
 */
@OptIn(markerClass = UnstableApi.class)
public final class PhonePlayerActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_FALLBACK_URL = "fallbackUrl";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_REFERER = "referer";
    public static final String EXTRA_USER_AGENT = "userAgent";
    public static final String EXTRA_COOKIE = "cookie";
    public static final String EXTRA_RESUME_MS = "resumeMs";
    public static final String EXTRA_QUALITIES_JSON = "qualitiesJson";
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

    private static final String PREF_SUB_SIZE_SP = "pref_sub_size_sp";
    private static final float[] SPEEDS = {0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 1.75f, 2.0f};
    private static final String[] SPEED_LABELS = {"0.5x", "0.75x", "1.0x (Normal)", "1.25x", "1.5x", "1.75x", "2.0x"};
    private static final int[] SUB_SIZES = {15, 18, 22, 26};
    private static final String[] SUB_SIZE_LABELS = {"Small", "Medium (Default)", "Large", "Extra Large"};
    private static final int[] RESIZE_MODES = {
        AspectRatioFrameLayout.RESIZE_MODE_FIT,
        AspectRatioFrameLayout.RESIZE_MODE_ZOOM,
        AspectRatioFrameLayout.RESIZE_MODE_FILL
    };
    private static final String[] RESIZE_LABELS = {"Fit", "Zoom", "Fill"};

    private static final Pattern CUE_TIME = Pattern.compile(
        "(?:(\\d+):)?(\\d{2}):(\\d{2})[.,](\\d{3})\\s*-->\\s*(?:(\\d+):)?(\\d{2}):(\\d{2})[.,](\\d{3})"
    );

    private static final class SubtitleCue {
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

    private final Handler handler = new Handler(Looper.getMainLooper());
    private ExoPlayer player;
    private PlayerView playerView;
    private ProgressBar spinner;
    private FrameLayout overlay;
    private TextView playPauseBtn;
    private SeekBar seekBar;
    private TextView elapsedText;
    private TextView durationText;
    private TextView subtitleView;
    private TextView subBtn;
    private TextView speedBtn;
    private TextView zoomBtn;
    private TextView gestureHud;
    private LinearLayout nextUpBanner;
    private TextView nextUpLabel;
    private TextView nextUpNowBtn;

    private String streamUrl = "";
    private String fallbackUrl = "";
    private boolean triedFallback = false;
    private String title = "Movie";
    private String referer = "";
    private String userAgent = "";
    private String cookie = "";
    private String mediaKey = "";
    private String imdbId = "";
    private boolean isSeries = false;
    private String season = "";
    private String episode = "";
    private boolean autoNextEnabled = true;

    private int resumeMs = 0;
    private int currentQualityIndex = 0;
    private String currentTranslatorId = "";
    private int currentSubtitleIndex = -1;
    private int subtitleOffsetMs = 0;
    private int subtitleSizeSp = 18;
    private int resizeModeIndex = 0;
    private float currentSpeed = 1.0f;
    private boolean hasPrev = false;
    private boolean hasNext = false;
    private boolean isSeeking = false;
    private boolean controlsVisible = true;
    private boolean completedSent = false;
    private boolean inPipMode = false;
    private int videoWidth = 16;
    private int videoHeight = 9;
    private String lastAddedSubJson = "";

    private final List<String> qualities = new ArrayList<>();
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
    private float touchStartX = 0f;
    private float touchStartY = 0f;
    private float startBrightness = 0.5f;
    private int startVolume = 5;
    private int maxVolume = 15;

    private final Runnable hideControlsTask = () -> setControlsVisible(false);
    private final Runnable hideHudTask = () -> {
        if (gestureHud != null) gestureHud.setVisibility(View.GONE);
    };

    private final Runnable autoNextTick = new Runnable() {
        @Override
        public void run() {
            if (autoNextCancelled || !hasNext) {
                if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
                return;
            }
            if (autoNextCountdown <= 0) {
                finishWithAction("nextEpisode");
                return;
            }
            if (nextUpLabel != null) {
                nextUpLabel.setText("Next episode in " + autoNextCountdown + "s");
            }
            autoNextCountdown--;
            handler.postDelayed(this, 1000L);
        }
    };

    private final Runnable tickTask = new Runnable() {
        @Override
        public void run() {
            if (player != null) {
                long pos = Math.max(0L, player.getCurrentPosition());
                long dur = Math.max(0L, player.getDuration());
                if (dur > 0 && !isSeeking) {
                    seekBar.setMax((int) dur);
                    seekBar.setProgress((int) Math.min(pos, dur));
                    elapsedText.setText(formatMs((int) pos));
                    durationText.setText(formatMs((int) dur));
                }
                if (dur > 60_000 && pos >= (long) (dur * 0.90)) {
                    completedSent = true;
                }
                // Show quick "Next Episode" prompt during final 25s of a series episode
                if (hasNext && !autoNextCancelled && !inPipMode && dur > 90_000
                    && pos > dur - 25_000 && pos < dur - 500
                    && nextUpBanner != null && nextUpBanner.getVisibility() != View.VISIBLE
                    && autoNextCountdown == 0) {
                    nextUpLabel.setText("Up next · Next Episode");
                    nextUpBanner.setVisibility(View.VISIBLE);
                }
                updateSubtitleOverlay((int) pos);
                updatePlayPauseLabel();
            }
            handler.postDelayed(this, 250L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            maxVolume = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        }

        readExtras();
        SharedPreferences prefs = getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE);
        subtitleSizeSp = prefs.getInt(PREF_SUB_SIZE_SP, 18);
        if (subtitleOffsetMs == 0 && !mediaKey.isEmpty()) {
            subtitleOffsetMs = prefs.getInt("sub_off_" + mediaKey, 0);
        }

        FrameLayout root = buildUi();
        setContentView(root);
        enterImmersiveMode();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                finishWithAction("closed");
            }
        });
        initPlayer();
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
        season = safeStr(in.getStringExtra(EXTRA_SEASON));
        episode = safeStr(in.getStringExtra(EXTRA_EPISODE));
        autoNextEnabled = in.getBooleanExtra(EXTRA_AUTO_NEXT, true);

        try {
            JSONArray qArr = new JSONArray(safeStr(in.getStringExtra(EXTRA_QUALITIES_JSON)));
            for (int i = 0; i < qArr.length(); i++) {
                String q = qArr.optString(i, "");
                if (!q.isEmpty()) qualities.add(q);
            }
        } catch (Exception ignored) {}

        try {
            JSONArray tArr = new JSONArray(safeStr(in.getStringExtra(EXTRA_TRANSLATORS_JSON)));
            for (int i = 0; i < tArr.length(); i++) {
                JSONObject o = tArr.optJSONObject(i);
                if (o != null && !o.optString("id", "").isEmpty()) {
                    translators.add(new AudioTrack(o.optString("id"), o.optString("name", "Audio " + (i + 1))));
                }
            }
        } catch (Exception ignored) {}

        try {
            JSONArray sArr = new JSONArray(safeStr(in.getStringExtra(EXTRA_SUBTITLES_JSON)));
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

        playerView = new PlayerView(this);
        playerView.setUseController(false);
        playerView.setKeepScreenOn(true);
        playerView.setResizeMode(RESIZE_MODES[resizeModeIndex]);
        root.addView(playerView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.CENTER
        ));

        // Gesture capture layer
        View gestureLayer = new View(this);
        setupGestures(gestureLayer);
        root.addView(gestureLayer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT
        ));

        // Live Subtitle overlay
        subtitleView = new TextView(this);
        subtitleView.setTextColor(Color.WHITE);
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSizeSp);
        subtitleView.setTypeface(Typeface.DEFAULT_BOLD);
        subtitleView.setGravity(Gravity.CENTER);
        subtitleView.setPadding(dp(14), dp(6), dp(14), dp(6));
        subtitleView.setShadowLayer(4f, 0f, 2f, Color.BLACK);
        GradientDrawable subBg = new GradientDrawable();
        subBg.setColor(Color.parseColor("#B8000000"));
        subBg.setCornerRadius(dp(8));
        subtitleView.setBackground(subBg);
        subtitleView.setVisibility(View.GONE);
        FrameLayout.LayoutParams subLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        subLp.bottomMargin = dp(34);
        subLp.leftMargin = dp(20);
        subLp.rightMargin = dp(20);
        root.addView(subtitleView, subLp);

        // Gesture HUD pill (brightness / volume / seek / zoom)
        gestureHud = new TextView(this);
        gestureHud.setTextColor(Color.WHITE);
        gestureHud.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        gestureHud.setTypeface(Typeface.DEFAULT_BOLD);
        gestureHud.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable hudBg = new GradientDrawable();
        hudBg.setColor(Color.parseColor("#CC0A1220"));
        hudBg.setCornerRadius(dp(14));
        hudBg.setStroke(dp(1), Color.parseColor("#66F2C15A"));
        gestureHud.setBackground(hudBg);
        gestureHud.setVisibility(View.GONE);
        FrameLayout.LayoutParams hudLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        );
        hudLp.bottomMargin = dp(86);
        root.addView(gestureHud, hudLp);

        // Auto-next episode floating banner
        nextUpBanner = new LinearLayout(this);
        nextUpBanner.setOrientation(LinearLayout.HORIZONTAL);
        nextUpBanner.setGravity(Gravity.CENTER_VERTICAL);
        nextUpBanner.setPadding(dp(14), dp(10), dp(10), dp(10));
        GradientDrawable nextBg = new GradientDrawable();
        nextBg.setColor(Color.parseColor("#E6101828"));
        nextBg.setCornerRadius(dp(14));
        nextBg.setStroke(dp(1), Color.parseColor("#88F2C15A"));
        nextUpBanner.setBackground(nextBg);
        nextUpBanner.setVisibility(View.GONE);

        nextUpLabel = new TextView(this);
        nextUpLabel.setTextColor(Color.WHITE);
        nextUpLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        nextUpLabel.setTypeface(Typeface.DEFAULT_BOLD);
        nextUpLabel.setPadding(0, 0, dp(10), 0);
        nextUpBanner.addView(nextUpLabel);

        nextUpNowBtn = makePillButton("Play Next ▶", true, v -> {
            handler.removeCallbacks(autoNextTick);
            finishWithAction("nextEpisode");
        });
        nextUpBanner.addView(nextUpNowBtn);

        TextView cancelNextBtn = makePillButton("✕", false, v -> {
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
        root.addView(nextUpBanner, nextLp);

        // Loading spinner
        spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        root.addView(spinner, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        // Dark-glass controls overlay
        overlay = new FrameLayout(this);
        overlay.setOnClickListener(v -> setControlsVisible(false));

        // Top gradient bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(14), dp(14), dp(14), dp(18));
        GradientDrawable topGrad = new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{Color.parseColor("#DD060911"), Color.TRANSPARENT}
        );
        topBar.setBackground(topGrad);

        TextView backBtn = makePillButton("←", false, v -> finishWithAction("closed"));
        topBar.addView(backBtn);

        TextView titleView = new TextView(this);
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

        TextView pipBtn = makePillButton("PiP", false, v -> enterPipNow());
        LinearLayout.LayoutParams pipLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        pipLp.rightMargin = dp(8);
        topBar.addView(pipBtn, pipLp);

        TextView castBtn = makePillButton("Cast TV", true, v -> finishWithAction("castFromPhone"));
        topBar.addView(castBtn);

        overlay.addView(topBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // Center transport row: -10s | Play/Pause | +10s
        LinearLayout centerRow = new LinearLayout(this);
        centerRow.setOrientation(LinearLayout.HORIZONTAL);
        centerRow.setGravity(Gravity.CENTER);

        TextView back10 = makeCircleButton("↺ 10", 56, false, v -> seekByMs(-10_000));
        centerRow.addView(back10);

        playPauseBtn = makeCircleButton("⏸", 72, true, v -> togglePlayPause());
        LinearLayout.LayoutParams ppLp = new LinearLayout.LayoutParams(dp(72), dp(72));
        ppLp.leftMargin = dp(28);
        ppLp.rightMargin = dp(28);
        centerRow.addView(playPauseBtn, ppLp);

        TextView fwd10 = makeCircleButton("10 ↻", 56, false, v -> seekByMs(10_000));
        centerRow.addView(fwd10);

        overlay.addView(centerRow, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        // Bottom bar: scrubber + options row
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setPadding(dp(16), dp(22), dp(16), dp(14));
        GradientDrawable botGrad = new GradientDrawable(
            GradientDrawable.Orientation.BOTTOM_TOP,
            new int[]{Color.parseColor("#E6060911"), Color.TRANSPARENT}
        );
        bottomBar.setBackground(botGrad);

        LinearLayout scrubRow = new LinearLayout(this);
        scrubRow.setOrientation(LinearLayout.HORIZONTAL);
        scrubRow.setGravity(Gravity.CENTER_VERTICAL);

        elapsedText = new TextView(this);
        elapsedText.setText("0:00");
        elapsedText.setTextColor(Color.parseColor("#E5ECF5"));
        elapsedText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        scrubRow.addView(elapsedText);

        seekBar = new SeekBar(this);
        seekBar.setMax(100);
        android.content.res.ColorStateList goldTint = android.content.res.ColorStateList.valueOf(Color.parseColor("#F4C45D"));
        seekBar.setProgressTintList(goldTint);
        seekBar.setThumbTintList(goldTint);
        seekBar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#44FFFFFF")));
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
                if (player != null) player.seekTo(bar.getProgress());
                scheduleHideControls();
            }
        });
        LinearLayout.LayoutParams sbLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        sbLp.leftMargin = dp(10);
        sbLp.rightMargin = dp(10);
        scrubRow.addView(seekBar, sbLp);

        durationText = new TextView(this);
        durationText.setText("0:00");
        durationText.setTextColor(Color.parseColor("#9AA9BD"));
        durationText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        scrubRow.addView(durationText);

        bottomBar.addView(scrubRow);

        // Action pills row (wrapped nicely inside a horizontal scroll so small/portrait screens never clip)
        android.widget.HorizontalScrollView pillsScroll = new android.widget.HorizontalScrollView(this);
        pillsScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout pillsRow = new LinearLayout(this);
        pillsRow.setOrientation(LinearLayout.HORIZONTAL);
        pillsRow.setGravity(Gravity.CENTER_VERTICAL);

        if (hasPrev) {
            addPillSpacing(pillsRow, makePillButton("⏮ Prev", false, v -> finishWithAction("prevEpisode")));
        }
        if (qualities.size() > 1) {
            String qLabel = currentQualityIndex >= 0 && currentQualityIndex < qualities.size()
                ? qualities.get(currentQualityIndex) : "HD";
            addPillSpacing(pillsRow, makePillButton("HD · " + qLabel, false, v -> showQualityPicker()));
        }
        if (translators.size() > 1) {
            addPillSpacing(pillsRow, makePillButton("Audio", false, v -> showAudioPicker()));
        }
        subBtn = makePillButton(getSubtitleButtonLabel(), false, v -> showSubtitlePicker());
        addPillSpacing(pillsRow, subBtn);

        speedBtn = makePillButton("1.0x", false, v -> showSpeedPicker());
        addPillSpacing(pillsRow, speedBtn);

        zoomBtn = makePillButton(RESIZE_LABELS[resizeModeIndex], false, v -> cycleResizeMode());
        addPillSpacing(pillsRow, zoomBtn);

        if (hasNext) {
            addPillSpacing(pillsRow, makePillButton("Next ⏭", false, v -> finishWithAction("nextEpisode")));
        }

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

        return root;
    }

    @SuppressLint("ClickableViewAccessibility")
    private void setupGestures(View target) {
        gestureDetector = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onSingleTapConfirmed(@NonNull MotionEvent e) {
                setControlsVisible(!controlsVisible);
                return true;
            }

            @Override
            public boolean onDoubleTap(@NonNull MotionEvent e) {
                int w = target.getWidth();
                if (w <= 0) return false;
                if (e.getX() < w * 0.45f) {
                    seekByMs(-10_000);
                    showHud("« 10s");
                } else if (e.getX() > w * 0.55f) {
                    seekByMs(10_000);
                    showHud("10s »");
                } else {
                    togglePlayPause();
                }
                return true;
            }
        });

        scaleGestureDetector = new ScaleGestureDetector(this, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            @Override
            public boolean onScale(@NonNull ScaleGestureDetector detector) {
                float factor = detector.getScaleFactor();
                if (factor > 1.12f && resizeModeIndex != 1) {
                    setResizeMode(1);
                    return true;
                } else if (factor < 0.88f && resizeModeIndex != 0) {
                    setResizeMode(0);
                    return true;
                }
                return false;
            }
        });

        target.setOnTouchListener((v, event) -> {
            scaleGestureDetector.onTouchEvent(event);
            gestureDetector.onTouchEvent(event);
            if (event.getPointerCount() > 1) {
                gestureMode = 0;
                return true;
            }
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    touchStartX = event.getX();
                    touchStartY = event.getY();
                    gestureMode = 0;
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    startBrightness = lp.screenBrightness < 0f ? 0.5f : lp.screenBrightness;
                    if (audioManager != null) {
                        startVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                    }
                    break;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getX() - touchStartX;
                    float dy = touchStartY - event.getY();
                    int h = Math.max(1, v.getHeight());
                    int w = Math.max(1, v.getWidth());
                    if (gestureMode == 0 && Math.abs(dy) > dp(22) && Math.abs(dy) > Math.abs(dx) * 1.4f) {
                        if (touchStartX < w * 0.42f) gestureMode = 1;
                        else if (touchStartX > w * 0.58f) gestureMode = 2;
                    }
                    if (gestureMode == 1) {
                        float delta = dy / (h * 0.65f);
                        float next = Math.max(0.03f, Math.min(1.0f, startBrightness + delta));
                        WindowManager.LayoutParams wlp = getWindow().getAttributes();
                        wlp.screenBrightness = next;
                        getWindow().setAttributes(wlp);
                        showHud("☀ " + Math.round(next * 100) + "%");
                    } else if (gestureMode == 2 && audioManager != null) {
                        float delta = dy / (h * 0.65f);
                        int nextVol = Math.max(0, Math.min(maxVolume, Math.round(startVolume + delta * maxVolume)));
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, nextVol, 0);
                        int pct = Math.round((nextVol * 100f) / maxVolume);
                        showHud("🔊 " + pct + "%");
                    }
                    break;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    gestureMode = 0;
                    break;
            }
            return true;
        });
    }

    private void initPlayer() {
        if (streamUrl.isEmpty()) {
            Toast.makeText(this, "No stream URL", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        Map<String, String> headers = new HashMap<>();
        if (!referer.isEmpty()) headers.put("Referer", referer);
        if (!cookie.isEmpty()) headers.put("Cookie", cookie);

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setDefaultRequestProperties(headers);
        if (!userAgent.isEmpty()) {
            httpFactory.setUserAgent(userAgent);
        }

        DefaultDataSource.Factory dataSourceFactory = new DefaultDataSource.Factory(this, httpFactory);
        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory))
            .build();
        playerView.setPlayer(player);

        MediaItem.Builder itemBuilder = new MediaItem.Builder().setUri(Uri.parse(streamUrl));
        if (streamUrl.toLowerCase(Locale.ROOT).contains(".m3u8")) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8);
        }
        player.setMediaItem(itemBuilder.build());
        if (resumeMs > 3000) {
            player.seekTo(resumeMs);
        }
        player.setPlayWhenReady(true);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_BUFFERING) {
                    spinner.setVisibility(View.VISIBLE);
                } else if (state == Player.STATE_READY) {
                    spinner.setVisibility(View.GONE);
                    scheduleHideControls();
                } else if (state == Player.STATE_ENDED) {
                    spinner.setVisibility(View.GONE);
                    completedSent = true;
                    saveCurrentProgress(true);
                    if (hasNext && autoNextEnabled && !autoNextCancelled && !inPipMode) {
                        autoNextCountdown = 8;
                        nextUpBanner.setVisibility(View.VISIBLE);
                        handler.removeCallbacks(autoNextTick);
                        handler.post(autoNextTick);
                    } else {
                        setControlsVisible(true);
                    }
                }
                updatePlayPauseLabel();
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                updatePipParams(isPlaying);
                updatePlayPauseLabel();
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
                if (!triedFallback && !fallbackUrl.isEmpty() && !fallbackUrl.equals(streamUrl) && player != null) {
                    triedFallback = true;
                    long pos = Math.max(0L, player.getCurrentPosition());
                    streamUrl = fallbackUrl;
                    showHud("Switching to MP4 stream...");
                    spinner.setVisibility(View.VISIBLE);
                    player.setMediaItem(MediaItem.fromUri(Uri.parse(fallbackUrl)));
                    if (pos > 2000) player.seekTo(pos);
                    player.prepare();
                    player.play();
                    return;
                }
                spinner.setVisibility(View.GONE);
                String msg = error.getMessage() != null ? error.getMessage() : "Stream error";
                Toast.makeText(PhonePlayerActivity.this, "Playback failed: " + msg, Toast.LENGTH_LONG).show();
                setControlsVisible(true);
            }
        });

        player.prepare();

        if (currentSubtitleIndex >= 0 && currentSubtitleIndex < subtitles.size()) {
            loadSubtitleTrack(currentSubtitleIndex);
        }
        handler.post(tickTask);
    }

    private void addPillSpacing(LinearLayout row, View pill) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.leftMargin = dp(4);
        lp.rightMargin = dp(4);
        row.addView(pill, lp);
    }

    private TextView makePillButton(String label, boolean accent, View.OnClickListener listener) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(accent ? Color.parseColor("#101521") : Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setPadding(dp(12), dp(8), dp(12), dp(8));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(accent ? Color.parseColor("#F2C15A") : Color.parseColor("#66162033"));
        bg.setCornerRadius(dp(10));
        if (!accent) bg.setStroke(dp(1), Color.parseColor("#55FFFFFF"));
        tv.setBackground(bg);
        tv.setOnClickListener(v -> {
            scheduleHideControls();
            listener.onClick(v);
        });
        return tv;
    }

    private TextView makeCircleButton(String label, int sizeDp, boolean accent, View.OnClickListener listener) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setGravity(Gravity.CENTER);
        tv.setTextColor(accent ? Color.parseColor("#101521") : Color.WHITE);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, accent ? 24 : 13);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(accent ? Color.parseColor("#F2C15A") : Color.parseColor("#880D1624"));
        if (!accent) bg.setStroke(dp(1), Color.parseColor("#66FFFFFF"));
        tv.setBackground(bg);
        tv.setLayoutParams(new LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)));
        tv.setOnClickListener(v -> {
            scheduleHideControls();
            listener.onClick(v);
        });
        return tv;
    }

    private void showHud(String msg) {
        if (gestureHud == null) return;
        gestureHud.setText(msg);
        gestureHud.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideHudTask);
        handler.postDelayed(hideHudTask, 900L);
    }

    private void togglePlayPause() {
        if (player == null) return;
        if (player.isPlaying()) player.pause();
        else player.play();
        updatePlayPauseLabel();
    }

    private void updatePlayPauseLabel() {
        if (playPauseBtn != null && player != null) {
            playPauseBtn.setText(player.isPlaying() ? "⏸" : "▶");
        }
    }

    private void seekByMs(long deltaMs) {
        if (player == null) return;
        long dur = player.getDuration();
        long target = Math.max(0L, player.getCurrentPosition() + deltaMs);
        if (dur > 0) target = Math.min(dur, target);
        player.seekTo(target);
        elapsedText.setText(formatMs((int) target));
    }

    private void setControlsVisible(boolean visible) {
        if (inPipMode) visible = false;
        controlsVisible = visible;
        if (overlay != null) overlay.setVisibility(visible ? View.VISIBLE : View.GONE);
        handler.removeCallbacks(hideControlsTask);
        if (visible) scheduleHideControls();
        else enterImmersiveMode();
    }

    private void scheduleHideControls() {
        handler.removeCallbacks(hideControlsTask);
        if (controlsVisible && player != null && player.isPlaying() && !isSeeking) {
            handler.postDelayed(hideControlsTask, 3500L);
        }
    }

    private void cycleResizeMode() {
        setResizeMode((resizeModeIndex + 1) % RESIZE_MODES.length);
    }

    private void setResizeMode(int idx) {
        resizeModeIndex = idx;
        if (playerView != null) playerView.setResizeMode(RESIZE_MODES[idx]);
        if (zoomBtn != null) zoomBtn.setText(RESIZE_LABELS[idx]);
        showHud("Aspect: " + RESIZE_LABELS[idx]);
    }

    private void showSpeedPicker() {
        handler.removeCallbacks(hideControlsTask);
        int checked = 2;
        for (int i = 0; i < SPEEDS.length; i++) {
            if (Math.abs(SPEEDS[i] - currentSpeed) < 0.01f) checked = i;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Playback Speed")
            .setSingleChoiceItems(SPEED_LABELS, checked, (dialog, which) -> {
                dialog.dismiss();
                currentSpeed = SPEEDS[which];
                if (player != null) player.setPlaybackParameters(new PlaybackParameters(currentSpeed));
                if (speedBtn != null) speedBtn.setText(String.format(Locale.US, "%.2gx", currentSpeed));
                showHud("Speed " + String.format(Locale.US, "%.2gx", currentSpeed));
                scheduleHideControls();
            })
            .setOnDismissListener(d -> scheduleHideControls())
            .show();
    }

    private void showQualityPicker() {
        handler.removeCallbacks(hideControlsTask);
        String[] items = new String[qualities.size()];
        for (int i = 0; i < qualities.size(); i++) {
            items[i] = (i == currentQualityIndex ? "✓ " : "") + qualities.get(i);
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Resolution")
            .setItems(items, (dialog, which) -> {
                if (which != currentQualityIndex) {
                    currentQualityIndex = which;
                    finishWithAction("switchQuality");
                }
            })
            .setOnDismissListener(d -> scheduleHideControls())
            .show();
    }

    private void showAudioPicker() {
        handler.removeCallbacks(hideControlsTask);
        String[] items = new String[translators.size()];
        for (int i = 0; i < translators.size(); i++) {
            AudioTrack t = translators.get(i);
            items[i] = (t.id.equals(currentTranslatorId) ? "✓ " : "") + t.name;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Audio Track / Voiceover")
            .setItems(items, (dialog, which) -> {
                AudioTrack picked = translators.get(which);
                if (!picked.id.equals(currentTranslatorId)) {
                    currentTranslatorId = picked.id;
                    finishWithAction("switchAudio");
                }
            })
            .setOnDismissListener(d -> scheduleHideControls())
            .show();
    }

    private void showSubtitlePicker() {
        handler.removeCallbacks(hideControlsTask);
        List<String> labels = new ArrayList<>();
        labels.add((currentSubtitleIndex < 0 ? "✓ " : "") + "Off");
        for (int i = 0; i < subtitles.size(); i++) {
            labels.add((i == currentSubtitleIndex ? "✓ " : "") + subtitles.get(i).label);
        }
        final int idxOnline = !imdbId.isEmpty() ? labels.size() : -1;
        if (idxOnline >= 0) labels.add("🔍 Find more subtitles online…");
        final int idxSync = labels.size();
        labels.add("⏱ Timing sync (" + formatOffset(subtitleOffsetMs) + ")");
        final int idxSize = labels.size();
        labels.add("Aa Text size (" + subtitleSizeSp + "sp)");

        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Subtitles")
            .setItems(labels.toArray(new String[0]), (dialog, which) -> {
                if (which == 0) {
                    currentSubtitleIndex = -1;
                    activeCues = new ArrayList<>();
                    subtitleView.setVisibility(View.GONE);
                    if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
                } else if (which <= subtitles.size()) {
                    currentSubtitleIndex = which - 1;
                    loadSubtitleTrack(currentSubtitleIndex);
                    if (subBtn != null) subBtn.setText(getSubtitleButtonLabel());
                } else if (which == idxOnline) {
                    searchOnlineSubtitles();
                } else if (which == idxSync) {
                    showSubtitleSyncDialog();
                } else if (which == idxSize) {
                    showSubtitleSizeDialog();
                }
                scheduleHideControls();
            })
            .setOnDismissListener(d -> scheduleHideControls())
            .show();
    }

    private void showSubtitleSyncDialog() {
        String[] opts = {
            "-2.0s (earlier)", "-0.5s (earlier)", "Reset (0.0s)", "+0.5s (later)", "+2.0s (later)"
        };
        int[] deltas = {-2000, -500, 0, 500, 2000};
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Subtitle Sync · " + formatOffset(subtitleOffsetMs))
            .setItems(opts, (d, which) -> {
                if (which == 2) subtitleOffsetMs = 0;
                else subtitleOffsetMs += deltas[which];
                if (!mediaKey.isEmpty()) {
                    getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
                        .edit().putInt("sub_off_" + mediaKey, subtitleOffsetMs).apply();
                }
                showHud("Sub sync: " + formatOffset(subtitleOffsetMs));
            })
            .show();
    }

    private void showSubtitleSizeDialog() {
        int checked = 1;
        for (int i = 0; i < SUB_SIZES.length; i++) {
            if (SUB_SIZES[i] == subtitleSizeSp) checked = i;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Subtitle Text Size")
            .setSingleChoiceItems(SUB_SIZE_LABELS, checked, (d, which) -> {
                d.dismiss();
                subtitleSizeSp = SUB_SIZES[which];
                subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSizeSp);
                getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
                    .edit().putInt(PREF_SUB_SIZE_SP, subtitleSizeSp).apply();
                showHud("Subtitle size: " + SUB_SIZE_LABELS[which]);
            })
            .show();
    }

    private void searchOnlineSubtitles() {
        Toast.makeText(this, "Searching OpenSubtitles...", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                String path = isSeries && !season.isEmpty() && !episode.isEmpty()
                    ? ("series/" + imdbId + ":" + season + ":" + episode + ".json")
                    : ("movie/" + imdbId + ".json");
                URL u = new URL("https://opensubtitles-v3.strem.io/subtitles/" + path);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(12_000);
                conn.setRequestProperty("User-Agent", "MovieFinder/3.0.0");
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
                        Toast.makeText(this, "No online subtitles found for this title.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    String[] labels = new String[found.size()];
                    for (int i = 0; i < found.size(); i++) labels[i] = found.get(i).label;
                    new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                        .setTitle("Online Subtitles (OpenSubtitles)")
                        .setItems(labels, (d, which) -> {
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
                        })
                        .show();
                });
            } catch (Exception e) {
                handler.post(() -> Toast.makeText(this, "Online subtitles failed: " + e.getMessage(), Toast.LENGTH_SHORT).show());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private String getSubtitleButtonLabel() {
        if (currentSubtitleIndex >= 0 && currentSubtitleIndex < subtitles.size()) {
            String lbl = subtitles.get(currentSubtitleIndex).label;
            if (lbl.length() > 12) lbl = lbl.substring(0, 12) + "…";
            return "CC · " + lbl;
        }
        return "CC";
    }

    private void loadSubtitleTrack(int index) {
        if (index < 0 || index >= subtitles.size()) {
            activeCues = new ArrayList<>();
            subtitleView.setVisibility(View.GONE);
            return;
        }
        SubTrack track = subtitles.get(index);
        Toast.makeText(this, "Loading subtitles: " + track.label, Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            if (track.url.startsWith("file://")) {
                try (FileInputStream fis = new FileInputStream(new File(URI.create(track.url)))) {
                    String text = readAllUtf8(fis);
                    lastCueIndex = 0;
                    activeCues = parseSubtitles(text);
                } catch (Exception ignored) {
                    activeCues = new ArrayList<>();
                }
                return;
            }
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(track.url).openConnection();
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(12_000);
                conn.setInstanceFollowRedirects(true);
                if (!userAgent.isEmpty()) conn.setRequestProperty("User-Agent", userAgent);
                if (!referer.isEmpty() && !track.url.contains("strem.io")) conn.setRequestProperty("Referer", referer);
                if (!cookie.isEmpty() && !track.url.contains("strem.io")) conn.setRequestProperty("Cookie", cookie);
                if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                    String text = readAllUtf8(conn.getInputStream());
                    lastCueIndex = 0;
                    activeCues = parseSubtitles(text);
                }
            } catch (Exception ignored) {
                activeCues = new ArrayList<>();
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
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

        // O(1) fast path around last matched cue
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

        // O(log N) binary search fallback after seeking
        if (found == null) {
            int lo = 0;
            int hi = n - 1;
            while (lo <= hi) {
                int mid = (lo + hi) >>> 1;
                SubtitleCue c = cues.get(mid);
                if (adj < c.startMs) {
                    hi = mid - 1;
                } else if (adj > c.endMs) {
                    lo = mid + 1;
                } else {
                    lastCueIndex = mid;
                    found = c.text;
                    break;
                }
            }
            if (found == null && lo < n) {
                lastCueIndex = Math.max(0, lo - 1);
            }
        }

        if (found != null && !found.isEmpty()) {
            subtitleView.setText(found);
            if (subtitleView.getVisibility() != View.VISIBLE) subtitleView.setVisibility(View.VISIBLE);
        } else if (subtitleView.getVisibility() != View.GONE) {
            subtitleView.setVisibility(View.GONE);
        }
    }

    private static List<SubtitleCue> parseSubtitles(String raw) {
        List<SubtitleCue> list = new ArrayList<>();
        if (raw == null || raw.isEmpty()) return list;
        String clean = raw.replace("\uFEFF", "").replace("\r\n", "\n");
        String[] blocks = clean.split("\n\n+");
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
        return list;
    }

    private static int toMs(String h, String m, String s, String ms) {
        int hrs = h == null || h.isEmpty() ? 0 : Integer.parseInt(h);
        return ((hrs * 3600) + (Integer.parseInt(m) * 60) + Integer.parseInt(s)) * 1000 + Integer.parseInt(ms);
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
            builder.setAutoEnterEnabled(playing);
        }
        return builder.build();
    }

    private void updatePipParams(boolean playing) {
        try {
            setPictureInPictureParams(buildPipParams(playing));
        } catch (Exception ignored) {
        }
    }

    private void enterPipNow() {
        try {
            enterPictureInPictureMode(buildPipParams(player != null && player.isPlaying()));
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && player != null && player.isPlaying()) {
            enterPipNow();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, @NonNull Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        inPipMode = isInPictureInPictureMode;
        if (isInPictureInPictureMode) {
            if (overlay != null) overlay.setVisibility(View.GONE);
            if (nextUpBanner != null) nextUpBanner.setVisibility(View.GONE);
            if (subtitleView != null) subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        } else {
            if (subtitleView != null) subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, subtitleSizeSp);
            enterImmersiveMode();
        }
    }

    private void saveCurrentProgress(boolean completed) {
        if (mediaKey.isEmpty() || player == null) return;
        long posSec = Math.max(0L, player.getCurrentPosition() / 1000L);
        long durSec = Math.max(0L, player.getDuration() / 1000L);
        if (completed || (durSec > 60 && posSec > durSec - 15)) {
            posSec = 0L;
        }
        getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
            .edit()
            .putLong("pos_" + mediaKey, posSec)
            .putLong("dur_" + mediaKey, durSec)
            .putInt("sub_off_" + mediaKey, subtitleOffsetMs)
            .apply();
    }

    private void finishWithAction(String action) {
        saveCurrentProgress(completedSent);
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
        setResult(RESULT_OK, result);
        finish();
    }

    @Override
    protected void onPause() {
        super.onPause();
        saveCurrentProgress(completedSent);
        if (!inPipMode && player != null && player.isPlaying()) {
            player.pause();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null && player.isPlaying()) {
            player.pause();
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(tickTask);
        handler.removeCallbacks(hideControlsTask);
        handler.removeCallbacks(hideHudTask);
        handler.removeCallbacks(autoNextTick);
        if (player != null) {
            player.release();
            player = null;
        }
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
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int n;
        while ((n = in.read(chunk)) != -1) buf.write(chunk, 0, n);
        in.close();
        return buf.toString(StandardCharsets.UTF_8.name());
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
