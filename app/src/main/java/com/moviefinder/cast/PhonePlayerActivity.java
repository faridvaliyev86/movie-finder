package com.moviefinder.cast;

import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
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
import android.widget.VideoView;

import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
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
 * Immersive fullscreen phone video player with Netflix-style dark-glass controls:
 * -10s / Play-Pause / +10s, gold seek bar, live Resolution picker, live Audio track picker,
 * live WebVTT/SRT subtitle renderer, Prev/Next Episode buttons, and Cast-to-TV handoff.
 */
public final class PhonePlayerActivity extends AppCompatActivity {
    public static final String EXTRA_URL = "url";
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
    public static final String EXTRA_HAS_PREV = "hasPrev";
    public static final String EXTRA_HAS_NEXT = "hasNext";
    public static final String EXTRA_MEDIA_KEY = "mediaKey";

    public static final String PREFS_PROGRESS = "mf_playback_progress";
    public static final String RESULT_ACTION = "playerAction";
    public static final String RESULT_POSITION_SEC = "positionSec";
    public static final String RESULT_DURATION_SEC = "durationSec";
    public static final String RESULT_MEDIA_KEY = "mediaKey";
    public static final String RESULT_QUALITY_INDEX = "qualityIndex";
    public static final String RESULT_TRANSLATOR_ID = "translatorId";
    public static final String RESULT_SUBTITLE_INDEX = "subtitleIndex";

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
        SubTrack(String label, String url) {
            this.label = label;
            this.url = url;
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
    private VideoView videoView;
    private ProgressBar spinner;
    private FrameLayout overlay;
    private TextView playPauseBtn;
    private SeekBar seekBar;
    private TextView elapsedText;
    private TextView durationText;
    private TextView subtitleView;
    private TextView subBtn;

    private final List<String> qualities = new ArrayList<>();
    private final List<AudioTrack> audioTracks = new ArrayList<>();
    private final List<SubTrack> subTracks = new ArrayList<>();
    private volatile List<SubtitleCue> activeCues = new ArrayList<>();

    private String mediaKey = "";
    private String refererHeader = "";
    private String uaHeader = "";
    private String cookieHeader = "";
    private int selectedQualityIndex = 0;
    private String selectedTranslatorId = "";
    private int selectedSubtitleIndex = -1;
    private boolean userSeeking = false;
    private boolean overlayVisible = true;
    private int saveTick = 0;

    private final Runnable hideOverlayTask = () -> {
        if (videoView != null && videoView.isPlaying() && !userSeeking) {
            setOverlayVisible(false);
        }
    };

    private final Runnable progressTask = new Runnable() {
        @Override
        public void run() {
            if (videoView != null && !userSeeking) {
                int pos = Math.max(0, videoView.getCurrentPosition());
                int dur = Math.max(0, videoView.getDuration());
                if (dur > 0) {
                    seekBar.setMax(dur);
                    seekBar.setProgress(Math.min(pos, dur));
                    durationText.setText(formatMs(dur));
                }
                elapsedText.setText(formatMs(pos));
                playPauseBtn.setText(videoView.isPlaying() ? "⏸" : "▶");
                updateSubtitleAt(pos);
                if (++saveTick >= 6) {
                    saveTick = 0;
                    persistCurrentPosition();
                }
            }
            handler.postDelayed(this, 300L);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        Intent intent = getIntent();
        String url = intent.getStringExtra(EXTRA_URL);
        String title = intent.getStringExtra(EXTRA_TITLE);
        refererHeader = nonNull(intent.getStringExtra(EXTRA_REFERER));
        uaHeader = nonNull(intent.getStringExtra(EXTRA_USER_AGENT));
        cookieHeader = nonNull(intent.getStringExtra(EXTRA_COOKIE));
        int resumeMs = intent.getIntExtra(EXTRA_RESUME_MS, 0);
        selectedQualityIndex = intent.getIntExtra(EXTRA_QUALITY_INDEX, 0);
        selectedTranslatorId = nonNull(intent.getStringExtra(EXTRA_TRANSLATOR_ID));
        selectedSubtitleIndex = intent.getIntExtra(EXTRA_SUBTITLE_INDEX, -1);
        boolean hasPrev = intent.getBooleanExtra(EXTRA_HAS_PREV, false);
        boolean hasNext = intent.getBooleanExtra(EXTRA_HAS_NEXT, false);
        mediaKey = nonNull(intent.getStringExtra(EXTRA_MEDIA_KEY));
        if (mediaKey.isEmpty()) mediaKey = nonNull(url);

        if (resumeMs <= 3000 && !mediaKey.isEmpty()) {
            long savedPosSec = getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE).getLong("pos_" + mediaKey, 0L);
            if (savedPosSec > 3) {
                resumeMs = (int) (savedPosSec * 1000L);
            }
        }
        final int initialResumeMs = resumeMs;

        parseJsonArrays(
            intent.getStringExtra(EXTRA_QUALITIES_JSON),
            intent.getStringExtra(EXTRA_TRANSLATORS_JSON),
            intent.getStringExtra(EXTRA_SUBTITLES_JSON)
        );

        if (url == null || url.isEmpty()) {
            finish();
            return;
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        videoView = new VideoView(this);
        root.addView(videoView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.CENTER
        ));

        // Live subtitle overlay
        subtitleView = new TextView(this);
        subtitleView.setTextColor(Color.WHITE);
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        subtitleView.setTypeface(Typeface.DEFAULT_BOLD);
        subtitleView.setGravity(Gravity.CENTER);
        subtitleView.setShadowLayer(6f, 0f, 2f, Color.BLACK);
        subtitleView.setBackgroundColor(Color.parseColor("#88000000"));
        subtitleView.setPadding(dp(12), dp(5), dp(12), dp(5));
        subtitleView.setVisibility(View.GONE);
        FrameLayout.LayoutParams subLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
        );
        subLp.bottomMargin = dp(42);
        subLp.leftMargin = dp(24);
        subLp.rightMargin = dp(24);
        root.addView(subtitleView, subLp);

        spinner = new ProgressBar(this);
        root.addView(spinner, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        ));

        View tapLayer = new View(this);
        tapLayer.setOnClickListener(v -> {
            setOverlayVisible(!overlayVisible);
            if (overlayVisible) scheduleAutoHide();
        });
        root.addView(tapLayer, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        overlay = buildControlsOverlay(title, hasPrev, hasNext);
        root.addView(overlay, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        setContentView(root);
        enterImmersiveMode();

        if (selectedSubtitleIndex >= 0 && selectedSubtitleIndex < subTracks.size()) {
            loadSubtitleTrack(selectedSubtitleIndex);
        }

        Map<String, String> headers = new HashMap<>();
        if (!refererHeader.isEmpty()) headers.put("Referer", refererHeader);
        if (!uaHeader.isEmpty()) headers.put("User-Agent", uaHeader);
        if (!cookieHeader.isEmpty()) headers.put("Cookie", cookieHeader);

        videoView.setVideoURI(Uri.parse(url), headers);
        videoView.setOnPreparedListener(mp -> {
            spinner.setVisibility(View.GONE);
            if (initialResumeMs > 3000) {
                videoView.seekTo(initialResumeMs);
            }
            videoView.start();
            playPauseBtn.setText("⏸");
            handler.post(progressTask);
            scheduleAutoHide();
        });
        videoView.setOnCompletionListener(mp -> {
            playPauseBtn.setText("▶");
            setOverlayVisible(true);
        });
        videoView.setOnErrorListener((mp, what, extra) -> {
            spinner.setVisibility(View.GONE);
            Toast.makeText(this, "Could not play this stream on phone (try another resolution).", Toast.LENGTH_LONG).show();
            setOverlayVisible(true);
            return true;
        });
    }

    private void parseJsonArrays(String qJson, String tJson, String sJson) {
        if (qJson != null && !qJson.isEmpty()) {
            try {
                JSONArray arr = new JSONArray(qJson);
                for (int i = 0; i < arr.length(); i++) qualities.add(arr.optString(i, ""));
            } catch (Exception ignored) {}
        }
        if (tJson != null && !tJson.isEmpty()) {
            try {
                JSONArray arr = new JSONArray(tJson);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null) {
                        audioTracks.add(new AudioTrack(o.optString("id", ""), o.optString("name", "Audio")));
                    }
                }
            } catch (Exception ignored) {}
        }
        if (sJson != null && !sJson.isEmpty()) {
            try {
                JSONArray arr = new JSONArray(sJson);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o != null && !o.optString("url", "").isEmpty()) {
                        subTracks.add(new SubTrack(o.optString("label", "Subtitle"), o.optString("url", "")));
                    }
                }
            } catch (Exception ignored) {}
        }
    }

    private FrameLayout buildControlsOverlay(String title, boolean hasPrev, boolean hasNext) {
        FrameLayout layer = new FrameLayout(this);
        layer.setBackgroundColor(Color.parseColor("#77060911"));
        layer.setOnClickListener(v -> setOverlayVisible(false));

        // TOP BAR
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#CC060911"));
        topBar.setPadding(dp(14), dp(26), dp(14), dp(12));

        TextView titleView = new TextView(this);
        titleView.setText((title == null || title.isEmpty()) ? "Playing" : title);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15.5f);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        tlp.setMargins(0, 0, dp(10), 0);
        topBar.addView(titleView, tlp);

        TextView castBtn = makePill("Cast TV", true, v -> finishWithAction("castFromPhone"));
        topBar.addView(castBtn);

        layer.addView(topBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP
        ));

        // CENTER TRANSPORT (-10s, Play/Pause, +10s)
        LinearLayout centerRow = new LinearLayout(this);
        centerRow.setOrientation(LinearLayout.HORIZONTAL);
        centerRow.setGravity(Gravity.CENTER);

        TextView rwBtn = makeCircleButton("-10s", false, v -> {
            seekRelative(-10_000);
            scheduleAutoHide();
        });
        centerRow.addView(rwBtn);

        playPauseBtn = makeCircleButton("⏸", true, v -> {
            if (videoView.isPlaying()) {
                videoView.pause();
                playPauseBtn.setText("▶");
                handler.removeCallbacks(hideOverlayTask);
            } else {
                videoView.start();
                playPauseBtn.setText("⏸");
                scheduleAutoHide();
            }
        });
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(dp(72), dp(72));
        plp.setMargins(dp(26), 0, dp(26), 0);
        centerRow.addView(playPauseBtn, plp);

        TextView ffBtn = makeCircleButton("+10s", false, v -> {
            seekRelative(10_000);
            scheduleAutoHide();
        });
        centerRow.addView(ffBtn);

        layer.addView(centerRow, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        ));

        // BOTTOM BAR: SEEK + OPTIONS (HD, Audio, Subtitles, Prev/Next Episode)
        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setBackgroundColor(Color.parseColor("#D9060911"));
        bottomBar.setPadding(dp(16), dp(10), dp(16), dp(22));

        LinearLayout timeRow = new LinearLayout(this);
        timeRow.setOrientation(LinearLayout.HORIZONTAL);
        timeRow.setGravity(Gravity.CENTER_VERTICAL);

        elapsedText = new TextView(this);
        elapsedText.setText("0:00");
        elapsedText.setTextColor(Color.parseColor("#CBD5E1"));
        elapsedText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        timeRow.addView(elapsedText);

        seekBar = new SeekBar(this);
        seekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar sb, int progress, boolean fromUser) {
                if (fromUser) elapsedText.setText(formatMs(progress));
            }
            @Override
            public void onStartTrackingTouch(SeekBar sb) {
                userSeeking = true;
                handler.removeCallbacks(hideOverlayTask);
            }
            @Override
            public void onStopTrackingTouch(SeekBar sb) {
                userSeeking = false;
                videoView.seekTo(sb.getProgress());
                scheduleAutoHide();
            }
        });
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        slp.setMargins(dp(8), 0, dp(8), 0);
        timeRow.addView(seekBar, slp);

        durationText = new TextView(this);
        durationText.setText("0:00");
        durationText.setTextColor(Color.parseColor("#CBD5E1"));
        durationText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        timeRow.addView(durationText);

        bottomBar.addView(timeRow);

        // Options row (Resolution, Audio Track, Subtitles, Prev/Next Episode)
        LinearLayout optRow = new LinearLayout(this);
        optRow.setOrientation(LinearLayout.HORIZONTAL);
        optRow.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams olp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        olp.topMargin = dp(10);

        if (qualities.size() > 1) {
            String qLabel = (selectedQualityIndex >= 0 && selectedQualityIndex < qualities.size())
                ? qualities.get(selectedQualityIndex) : "HD";
            addSpacedPill(optRow, "HD · " + qLabel, false, v -> showQualityDialog());
        }
        if (audioTracks.size() > 1) {
            String aName = "Audio";
            for (AudioTrack at : audioTracks) {
                if (at.id.equals(selectedTranslatorId)) {
                    aName = at.name.length() > 14 ? at.name.substring(0, 13) + "…" : at.name;
                    break;
                }
            }
            addSpacedPill(optRow, "Audio · " + aName, false, v -> showAudioDialog());
        }
        if (!subTracks.isEmpty()) {
            String sLabel = (selectedSubtitleIndex >= 0 && selectedSubtitleIndex < subTracks.size())
                ? subTracks.get(selectedSubtitleIndex).label : "Off";
            subBtn = addSpacedPill(optRow, "CC · " + sLabel, false, v -> showSubtitleDialog());
        }
        if (hasPrev) {
            addSpacedPill(optRow, "⏮ Prev", false, v -> finishWithAction("prevEpisode"));
        }
        if (hasNext) {
            addSpacedPill(optRow, "Next ⏭", false, v -> finishWithAction("nextEpisode"));
        }

        if (optRow.getChildCount() > 0) {
            bottomBar.addView(optRow, olp);
        }

        layer.addView(bottomBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM
        ));

        return layer;
    }

    private TextView addSpacedPill(LinearLayout row, String text, boolean accent, View.OnClickListener onClick) {
        TextView pill = makePill(text, accent, onClick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        );
        if (row.getChildCount() > 0) lp.leftMargin = dp(8);
        row.addView(pill, lp);
        return pill;
    }

    private TextView makePill(String text, boolean accent, View.OnClickListener onClick) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setTextColor(accent ? Color.parseColor("#101521") : Color.parseColor("#F3F6FB"));
        tv.setPadding(dp(11), dp(7), dp(11), dp(7));
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(10));
        bg.setColor(accent ? Color.parseColor("#F2C15A") : Color.parseColor("#1D2A40"));
        if (!accent) bg.setStroke(dp(1), Color.parseColor("#33FFFFFF"));
        tv.setBackground(bg);
        tv.setOnClickListener(onClick);
        return tv;
    }

    private TextView makeCircleButton(String text, boolean primary, View.OnClickListener onClick) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setGravity(Gravity.CENTER);
        tv.setTypeface(Typeface.DEFAULT_BOLD);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, primary ? 24 : 13);
        tv.setTextColor(primary ? Color.parseColor("#101521") : Color.WHITE);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(primary ? Color.parseColor("#F2C15A") : Color.parseColor("#AA162033"));
        if (!primary) bg.setStroke(dp(1), Color.parseColor("#33FFFFFF"));
        tv.setBackground(bg);
        tv.setLayoutParams(new LinearLayout.LayoutParams(dp(54), dp(54)));
        tv.setOnClickListener(onClick);
        return tv;
    }

    private void showQualityDialog() {
        handler.removeCallbacks(hideOverlayTask);
        String[] items = qualities.toArray(new String[0]);
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Resolution")
            .setSingleChoiceItems(items, selectedQualityIndex, (dialog, which) -> {
                dialog.dismiss();
                if (which != selectedQualityIndex) {
                    selectedQualityIndex = which;
                    finishWithAction("switchQuality");
                } else {
                    scheduleAutoHide();
                }
            })
            .setOnCancelListener(d -> scheduleAutoHide())
            .show();
    }

    private void showAudioDialog() {
        handler.removeCallbacks(hideOverlayTask);
        String[] items = new String[audioTracks.size()];
        int checked = 0;
        for (int i = 0; i < audioTracks.size(); i++) {
            items[i] = audioTracks.get(i).name;
            if (audioTracks.get(i).id.equals(selectedTranslatorId)) checked = i;
        }
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Audio Track / Voiceover")
            .setSingleChoiceItems(items, checked, (dialog, which) -> {
                dialog.dismiss();
                String nextId = audioTracks.get(which).id;
                if (!nextId.equals(selectedTranslatorId)) {
                    selectedTranslatorId = nextId;
                    finishWithAction("switchAudio");
                } else {
                    scheduleAutoHide();
                }
            })
            .setOnCancelListener(d -> scheduleAutoHide())
            .show();
    }

    private void showSubtitleDialog() {
        handler.removeCallbacks(hideOverlayTask);
        String[] items = new String[subTracks.size() + 1];
        items[0] = "Off";
        for (int i = 0; i < subTracks.size(); i++) items[i + 1] = subTracks.get(i).label;
        int checked = selectedSubtitleIndex + 1;
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Subtitles")
            .setSingleChoiceItems(items, checked, (dialog, which) -> {
                dialog.dismiss();
                selectedSubtitleIndex = which - 1;
                if (selectedSubtitleIndex < 0) {
                    activeCues = new ArrayList<>();
                    subtitleView.setVisibility(View.GONE);
                    if (subBtn != null) subBtn.setText("CC · Off");
                } else {
                    if (subBtn != null) subBtn.setText("CC · " + subTracks.get(selectedSubtitleIndex).label);
                    loadSubtitleTrack(selectedSubtitleIndex);
                }
                scheduleAutoHide();
            })
            .setOnCancelListener(d -> scheduleAutoHide())
            .show();
    }

    private void loadSubtitleTrack(int idx) {
        if (idx < 0 || idx >= subTracks.size()) return;
        String subUrl = subTracks.get(idx).url;
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(subUrl).openConnection();
                conn.setConnectTimeout(10_000);
                conn.setReadTimeout(15_000);
                if (!refererHeader.isEmpty()) conn.setRequestProperty("Referer", refererHeader);
                if (!uaHeader.isEmpty()) conn.setRequestProperty("User-Agent", uaHeader);
                if (!cookieHeader.isEmpty()) conn.setRequestProperty("Cookie", cookieHeader);
                InputStream in = conn.getInputStream();
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                while ((n = in.read(chunk)) != -1) buf.write(chunk, 0, n);
                in.close();
                String text = buf.toString(StandardCharsets.UTF_8.name());
                activeCues = parseSubtitles(text);
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    private static List<SubtitleCue> parseSubtitles(String raw) {
        List<SubtitleCue> cues = new ArrayList<>();
        if (raw == null) return cues;
        String[] blocks = raw.replace("\uFEFF", "").replace("\r\n", "\n").split("\n\n+");
        for (String block : blocks) {
            String[] lines = block.trim().split("\n");
            int timeLineIdx = -1;
            Matcher m = null;
            for (int i = 0; i < lines.length; i++) {
                Matcher cand = CUE_TIME.matcher(lines[i]);
                if (cand.find()) {
                    timeLineIdx = i;
                    m = cand;
                    break;
                }
            }
            if (timeLineIdx < 0 || m == null) continue;
            int start = toMs(m.group(1), m.group(2), m.group(3), m.group(4));
            int end = toMs(m.group(5), m.group(6), m.group(7), m.group(8));
            StringBuilder txt = new StringBuilder();
            for (int i = timeLineIdx + 1; i < lines.length; i++) {
                if (txt.length() > 0) txt.append('\n');
                txt.append(lines[i].replaceAll("<[^>]+>", "").trim());
            }
            if (txt.length() > 0) cues.add(new SubtitleCue(start, end, txt.toString()));
        }
        return cues;
    }

    private static int toMs(String h, String m, String s, String ms) {
        int hrs = (h == null || h.isEmpty()) ? 0 : Integer.parseInt(h);
        return ((hrs * 3600 + Integer.parseInt(m) * 60 + Integer.parseInt(s)) * 1000) + Integer.parseInt(ms);
    }

    private void updateSubtitleAt(int posMs) {
        List<SubtitleCue> list = activeCues;
        if (list == null || list.isEmpty()) {
            if (subtitleView.getVisibility() != View.GONE) subtitleView.setVisibility(View.GONE);
            return;
        }
        String found = null;
        for (int i = 0; i < list.size(); i++) {
            SubtitleCue c = list.get(i);
            if (posMs >= c.startMs && posMs <= c.endMs) {
                found = c.text;
                break;
            }
        }
        if (found != null) {
            subtitleView.setText(found);
            subtitleView.setVisibility(View.VISIBLE);
        } else {
            subtitleView.setVisibility(View.GONE);
        }
    }

    private void enterImmersiveMode() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && getWindow().getDecorView() != null) {
                getWindow().setDecorFitsSystemWindows(false);
                WindowInsetsController ctrl = getWindow().getInsetsController();
                if (ctrl != null) {
                    ctrl.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                    ctrl.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void persistCurrentPosition() {
        if (videoView == null || mediaKey == null || mediaKey.isEmpty()) return;
        int posMs = Math.max(0, videoView.getCurrentPosition());
        int durMs = Math.max(0, videoView.getDuration());
        if (posMs < 3000) return;
        long posSec = posMs / 1000L;
        long durSec = durMs > 0 ? durMs / 1000L : 0L;
        if (durSec > 60 && posSec > durSec - 15) posSec = 0L;
        getSharedPreferences(PREFS_PROGRESS, MODE_PRIVATE)
            .edit()
            .putLong("pos_" + mediaKey, posSec)
            .putLong("dur_" + mediaKey, durSec)
            .apply();
    }

    private void finishWithAction(String action) {
        persistCurrentPosition();
        int posMs = videoView != null ? Math.max(0, videoView.getCurrentPosition()) : 0;
        int durMs = videoView != null ? Math.max(0, videoView.getDuration()) : 0;
        Intent data = new Intent();
        data.putExtra(RESULT_ACTION, action);
        data.putExtra(RESULT_POSITION_SEC, posMs / 1000.0);
        data.putExtra(RESULT_DURATION_SEC, durMs > 0 ? durMs / 1000.0 : 0.0);
        data.putExtra(RESULT_MEDIA_KEY, mediaKey);
        data.putExtra(RESULT_QUALITY_INDEX, selectedQualityIndex);
        data.putExtra(RESULT_TRANSLATOR_ID, selectedTranslatorId);
        data.putExtra(RESULT_SUBTITLE_INDEX, selectedSubtitleIndex);
        setResult(RESULT_OK, data);
        super.finish();
    }

    @Override
    public void finish() {
        persistCurrentPosition();
        if (videoView != null && mediaKey != null && !mediaKey.isEmpty()) {
            int posMs = Math.max(0, videoView.getCurrentPosition());
            int durMs = Math.max(0, videoView.getDuration());
            Intent data = new Intent();
            data.putExtra(RESULT_ACTION, "progressUpdate");
            data.putExtra(RESULT_POSITION_SEC, posMs / 1000.0);
            data.putExtra(RESULT_DURATION_SEC, durMs > 0 ? durMs / 1000.0 : 0.0);
            data.putExtra(RESULT_MEDIA_KEY, mediaKey);
            data.putExtra(RESULT_SUBTITLE_INDEX, selectedSubtitleIndex);
            setResult(RESULT_OK, data);
        }
        super.finish();
    }

    private void seekRelative(int deltaMs) {
        if (videoView == null) return;
        int target = Math.max(0, videoView.getCurrentPosition() + deltaMs);
        int dur = videoView.getDuration();
        if (dur > 0) target = Math.min(dur, target);
        videoView.seekTo(target);
        elapsedText.setText(formatMs(target));
    }

    private void setOverlayVisible(boolean visible) {
        overlayVisible = visible;
        if (overlay != null) overlay.setVisibility(visible ? View.VISIBLE : View.GONE);
    }

    private void scheduleAutoHide() {
        handler.removeCallbacks(hideOverlayTask);
        handler.postDelayed(hideOverlayTask, 4000L);
    }

    private static String nonNull(String s) {
        return s == null ? "" : s;
    }

    private static String formatMs(int ms) {
        int totalSec = Math.max(0, ms / 1000);
        int hrs = totalSec / 3600;
        int mins = (totalSec % 3600) / 60;
        int secs = totalSec % 60;
        if (hrs > 0) return String.format(Locale.US, "%d:%02d:%02d", hrs, mins, secs);
        return String.format(Locale.US, "%d:%02d", mins, secs);
    }

    @Override
    protected void onPause() {
        persistCurrentPosition();
        super.onPause();
        handler.removeCallbacks(progressTask);
        handler.removeCallbacks(hideOverlayTask);
        if (videoView != null && videoView.isPlaying()) videoView.pause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        );
    }
}
