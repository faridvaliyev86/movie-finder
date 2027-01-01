(function () {
  if (window.MovieFinderNative) return;

  const PROGRESS_KEY = 'mf_web_progress_v1';
  const RELAY_STORAGE_KEY = 'mf_web_relay_url';
  const SUB_STYLE_KEY = 'mf_web_sub_style_v1';
  const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75];
  const SUB_SIZES = [
    { id: 's', label: 'S', pct: '85%' },
    { id: 'm', label: 'M', pct: '100%' },
    { id: 'l', label: 'L', pct: '122%' },
    { id: 'xl', label: 'XL', pct: '148%' }
  ];
  const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  const PAUSE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
  const DATAVEX_EMBEDS = [
    'https://api.datavex.ws/embed/imdb/',
    'https://api.kinogram.best/embed/imdb/',
    'https://api.embr.ws/embed/imdb/',
    'https://api.stiven-king.com/embed/imdb/',
    'https://api.delivembd.ws/embed/imdb/'
  ];
  const DIRECT_CORS_HOSTS = new Set([
    'faridvaliyev86.github.io',
    'v3-cinemeta.strem.io',
    'cinemeta-live.strem.io',
    'live.metahub.space',
    'images.metahub.space',
    'movies-api.accel.li',
    'api.datavex.ws',
    'api.kinogram.best',
    'api.embr.ws',
    'api.stiven-king.com',
    'api.delivembd.ws',
    'iptv-org.github.io',
    'raw.githubusercontent.com',
    'opensubtitles-v3.strem.io',
    'query.wikidata.org'
  ]);

  let hlsJsPromise = null;
  let activeHlsInstance = null;
  let subLoadSeq = 0;
  let activeMetaListener = null;
  let activeCanPlayListener = null;

  function fetchWithTimeout(url, opts, timeoutMs) {
    const ms = Number(timeoutMs) || 7000;
    if (typeof AbortController !== 'function') return fetch(url, opts);
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, ms);
    const merged = Object.assign({}, opts || {}, { signal: ctrl.signal });
    return fetch(url, merged).finally(() => clearTimeout(timer));
  }

  async function trySingleEmbedMirror(base, digits, cleanId, timeoutMs) {
    let host = base;
    try { host = new URL(base).hostname; } catch (_) {}
    const candidates = digits && digits !== cleanId ? [digits, cleanId] : [cleanId];
    let lastFail = { ok: false, reason: 'not_found', detail: host + ': empty' };
    for (let i = 0; i < candidates.length; i++) {
      const embedUrl = base + candidates[i];
      try {
        const r = await fetchWithTimeout(embedUrl, { credentials: 'omit', cache: 'no-store' }, timeoutMs);
        if (r.ok) {
          const txt = await r.text();
          const parsed = window.KinoGoParser.parseKinoGoEmbedHtml(txt, embedUrl);
          if (parsed) return { ok: true, data: parsed };
          if (window.KinoGoParser.isBlockedEmbedHtml && window.KinoGoParser.isBlockedEmbedHtml(txt)) {
            return { ok: false, reason: 'blocked', detail: host + ': blocked' };
          }
          lastFail = { ok: false, reason: 'not_found', detail: host + ': empty' };
          continue;
        }
        if (r.status === 404 || r.status === 422) {
          lastFail = { ok: false, reason: 'not_found', detail: host + ': HTTP ' + r.status };
          continue;
        }
        return { ok: false, reason: 'network', detail: host + ': HTTP ' + r.status };
      } catch (e) {
        if (e && e.name === 'AbortError') {
          return { ok: false, reason: 'network', detail: host + ': timeout' };
        }
        const msg = (e && e.message) ? String(e.message) : 'network error';
        return { ok: false, reason: 'network', detail: host + ': ' + msg };
      }
    }
    return lastFail;
  }

  function raceEmbedMirrors(imdbId, timeoutMs) {
    const cleanId = String(imdbId || '').trim().toLowerCase();
    if (!cleanId.startsWith('tt') || !window.KinoGoParser) {
      return Promise.resolve({ ok: false, reason: 'not_found', detail: 'invalid id' });
    }
    const digits = cleanId.slice(2);
    const ms = Number(timeoutMs) || 8000;
    return new Promise((resolve) => {
      let settled = false;
      let remaining = DATAVEX_EMBEDS.length;
      const fails = [];
      for (const base of DATAVEX_EMBEDS) {
        trySingleEmbedMirror(base, digits, cleanId, ms).then((res) => {
          if (settled) return;
          if (res && res.ok && res.data) {
            settled = true;
            resolve(res);
            return;
          }
          fails.push(res || { ok: false, reason: 'network', detail: 'network error' });
          remaining -= 1;
          if (remaining === 0) {
            settled = true;
            if (fails.some(f => f.reason === 'blocked')) {
              resolve({ ok: false, reason: 'blocked', detail: 'region/VPN blocked' });
              return;
            }
            if (fails.some(f => f.reason === 'not_found')) {
              resolve({ ok: false, reason: 'not_found', detail: 'not in catalog' });
              return;
            }
            const tags = [];
            for (const f of fails) {
              const parts = String(f.detail || '').split(': ');
              const tag = (parts.length > 1 ? parts.slice(1).join(': ') : String(f.detail || 'network error')).trim();
              if (tag && !tags.includes(tag)) tags.push(tag);
              if (tags.length >= 2) break;
            }
            resolve({ ok: false, reason: 'network', detail: tags.join(', ') || 'network error' });
          }
        });
      }
    });
  }

  function loadHlsJs() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsJsPromise) return hlsJsPromise;
    hlsJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js';
      s.async = true;
      s.onload = () => resolve(window.Hls || null);
      s.onerror = () => {
        hlsJsPromise = null;
        reject(new Error('Failed to load hls.js'));
      };
      document.head.appendChild(s);
    });
    return hlsJsPromise;
  }

  function destroyActiveHls() {
    if (activeHlsInstance) {
      try { activeHlsInstance.destroy(); } catch (_) {}
      activeHlsInstance = null;
    }
  }

  function ensureWebBodyClasses() {
    if (document.body) {
      document.body.classList.add('is-ios', 'is-web');
    }
  }
  if (document.body) {
    ensureWebBodyClasses();
  } else {
    document.addEventListener('DOMContentLoaded', ensureWebBodyClasses, { once: true });
  }

  function getRelayBase() {
    try {
      const qs = new URLSearchParams(window.location.search || '');
      const fromParam = (qs.get('relay') || '').trim();
      if (fromParam && /^https?:\/\//i.test(fromParam)) {
        const clean = fromParam.replace(/\/+$/, '');
        localStorage.setItem(RELAY_STORAGE_KEY, clean);
        return clean;
      }
      const saved = (localStorage.getItem(RELAY_STORAGE_KEY) || '').trim();
      if (saved && /^https?:\/\//i.test(saved)) return saved.replace(/\/+$/, '');
    } catch (_) {}
    return String(window.MF_WEB_RELAY_URL || '').replace(/\/+$/, '');
  }

  function reply(reqId, ok, payload) {
    if (typeof window.__nativeReply === 'function') {
      window.__nativeReply(reqId, ok, payload);
    }
  }

  function loadProgressMap() {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveProgressEntry(mediaKey, posSec, durSec, tsMs) {
    if (!mediaKey) return;
    let pos = Math.max(0, Math.floor(Number(posSec) || 0));
    const dur = Math.max(0, Math.floor(Number(durSec) || 0));
    const ts = Number(tsMs) || Date.now();
    if (dur > 60 && pos > dur - 15) pos = 0;
    const map = loadProgressMap();
    const cur = map[mediaKey];
    if (cur && cur.ts && ts && ts < cur.ts) return;
    map[mediaKey] = { pos, dur, ts };
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function parseJsonSafe(raw, fallback) {
    try {
      const parsed = JSON.parse(String(raw || ''));
      return parsed != null ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function stripFragmentParams(rawUrl) {
    const s = String(rawUrl || '');
    const hashIdx = s.indexOf('#');
    if (hashIdx < 0) return { url: s, audioIdx: -1, audioName: '' };
    const base = s.slice(0, hashIdx);
    const frag = s.slice(hashIdx + 1);
    const params = new URLSearchParams(frag);
    const audioIdxRaw = params.get('mf_audio');
    const audioIdx = audioIdxRaw !== null && audioIdxRaw !== '' ? Number(audioIdxRaw) : -1;
    const audioName = params.get('mf_audio_name') || '';
    return { url: base, audioIdx, audioName };
  }

  function buildMediaUrl(rawUrl, referer, extra = {}) {
    if (!rawUrl) return { url: '', audioIdx: -1, audioName: '' };
    const parts = stripFragmentParams(rawUrl);
    const relay = getRelayBase();
    if (!relay) return parts;
    const u = new URL(relay + '/api/proxy');
    u.searchParams.set('url', parts.url);
    if (referer) u.searchParams.set('ref', referer);
    if (extra.vtt) u.searchParams.set('vtt', '1');
    if (extra.offsetMs) u.searchParams.set('offsetMs', String(extra.offsetMs));
    if (parts.audioIdx >= 0) u.searchParams.set('audioIdx', String(parts.audioIdx));
    if (parts.audioName) u.searchParams.set('audioName', parts.audioName);
    return { url: u.toString(), audioIdx: parts.audioIdx, audioName: parts.audioName };
  }

  function pickPlayableUrl(primaryUrl, fallbackUrl) {
    const p = String(primaryUrl || '').trim();
    const f = String(fallbackUrl || '').trim();
    const pClean = stripFragmentParams(p).url;
    // Safari cannot play MPEG-DASH (.mpd) directly; prefer the HLS fallback when DASH is primary.
    if (f && (/\.mpd(?:$|\?)/i.test(pClean) || p.includes('#mf_height='))) {
      return f;
    }
    return p || f;
  }

  function selectSafariAudioTrack(video, audioIdx, audioName) {
    try {
      const tracks = video && video.audioTracks;
      if (!tracks || tracks.length <= 1) return;
      const targetName = String(audioName || '').trim().toLowerCase();
      let chosen = -1;
      if (targetName) {
        for (let i = 0; i < tracks.length; i++) {
          const label = String(tracks[i].label || '').trim().toLowerCase();
          const lang = String(tracks[i].language || '').trim().toLowerCase();
          if (label && (label === targetName || label.includes(targetName) || targetName.includes(label))) {
            chosen = i;
            break;
          }
          if (lang && ((lang === 'en' && /eng|orig|ориг/i.test(targetName)) || (lang === 'ru' && /рус|rus/i.test(targetName)))) {
            chosen = i;
          }
        }
      }
      if (chosen < 0 && audioIdx >= 0 && audioIdx < tracks.length) {
        chosen = audioIdx;
      }
      if (chosen >= 0) {
        for (let i = 0; i < tracks.length; i++) {
          tracks[i].enabled = i === chosen;
        }
      }
    } catch (_) {}
  }

  // --- Fullscreen Web Player & Trailer Modal ---
  let playerState = null;
  let pendingSwitchResolve = null;
  let lastRezkaUrl = 'https://rezka.ag/';
  let activeSubBlobUrl = '';

  function revokeSubBlob() {
    if (activeSubBlobUrl) {
      try { URL.revokeObjectURL(activeSubBlobUrl); } catch (_) {}
      activeSubBlobUrl = '';
    }
  }

  function formatPlayerTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    const ss = String(r).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function loadSubStyle() {
    try {
      const raw = JSON.parse(localStorage.getItem(SUB_STYLE_KEY) || '{}');
      return {
        size: SUB_SIZES.some(x => x.id === raw.size) ? raw.size : 'm',
        color: raw.color === 'yellow' ? 'yellow' : 'white',
        bg: raw.bg === 'none' ? 'none' : 'box'
      };
    } catch (_) {
      return { size: 'm', color: 'white', bg: 'box' };
    }
  }

  function saveSubStyle(style) {
    try { localStorage.setItem(SUB_STYLE_KEY, JSON.stringify(style)); } catch (_) {}
  }

  function applyCueStyleCss(style) {
    const st = style || loadSubStyle();
    const sizeObj = SUB_SIZES.find(x => x.id === st.size) || SUB_SIZES[1];
    const colorCss = st.color === 'yellow' ? '#ffd54f' : '#ffffff';
    const bgCss = st.bg === 'none' ? 'transparent' : 'rgba(0, 0, 0, 0.72)';
    let tag = document.getElementById('mfWebCueStyle');
    if (!tag) {
      tag = document.createElement('style');
      tag.id = 'mfWebCueStyle';
      document.head.appendChild(tag);
    }
    tag.textContent =
      `#mfWebVideo::cue { font-size: ${sizeObj.pct}; color: ${colorCss}; background-color: ${bgCss}; text-shadow: 0 1px 4px rgba(0,0,0,0.95); }`;
  }

  function tryEnterElementFullscreen(el) {
    if (!el) return;
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) return;
      if (typeof el.requestFullscreen === 'function') {
        const p = el.requestFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        el.webkitRequestFullscreen();
      }
    } catch (_) {}
  }

  function tryExitAnyFullscreen() {
    try {
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        const p = document.exitFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } else if (document.webkitFullscreenElement && typeof document.webkitExitFullscreen === 'function') {
        document.webkitExitFullscreen();
      }
    } catch (_) {}
  }

  function ensurePlayerDom() {
    let root = document.getElementById('mfWebPlayer');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'mfWebPlayer';
    root.className = 'mf-web-overlay mf-chrome-hidden';
    root.hidden = true;
    root.innerHTML =
      '<div class="mf-web-stage">' +
      '  <video id="mfWebVideo" class="mf-web-video" playsinline webkit-playsinline x-webkit-airplay="allow"></video>' +
      '  <div id="mfWebLoader" class="mf-web-loader" hidden><div class="mf-web-spinner"></div></div>' +
      '  <div id="mfWebHud" class="mf-web-hud" hidden></div>' +
      '  <div id="mfWebStatus" class="mf-web-status" hidden></div>' +
      '</div>' +
      '<button type="button" id="mfWebUnlockBtn" class="mf-web-unlock-btn" hidden>🔓 Unlock</button>' +
      '<div class="mf-web-bar">' +
      '  <button type="button" id="mfWebCloseBtn" class="mf-web-close" aria-label="Back">←</button>' +
      '  <div id="mfWebTitle" class="mf-web-title"></div>' +
      '  <button type="button" id="mfWebLockBtn" class="mf-web-btn" aria-label="Lock screen">🔒</button>' +
      '</div>' +
      '<div class="mf-web-center">' +
      '  <button type="button" id="mfWebRewBtn" class="mf-web-center-btn" aria-label="Rewind 10 seconds">-10s</button>' +
      '  <button type="button" id="mfWebPlayBtn" class="mf-web-center-btn mf-web-play-btn" aria-label="Play or pause">' + PAUSE_SVG + '</button>' +
      '  <button type="button" id="mfWebFwdBtn" class="mf-web-center-btn" aria-label="Forward 10 seconds">+10s</button>' +
      '</div>' +
      '<div class="mf-web-bottom">' +
      '  <div id="mfWebSubStyleBar" class="mf-web-sub-bar" hidden>' +
      '    <button type="button" id="mfWebSubSizeBtn" class="mf-web-btn">Size: M</button>' +
      '    <button type="button" id="mfWebSubColorBtn" class="mf-web-btn">Color: White</button>' +
      '    <button type="button" id="mfWebSubBgBtn" class="mf-web-btn">Bg: Box</button>' +
      '  </div>' +
      '  <div id="mfWebSubBar" class="mf-web-sub-bar" hidden>' +
      '    <span>Sub sync:</span>' +
      '    <button type="button" id="mfWebSubMinus" class="mf-web-btn">-0.5s</button>' +
      '    <span id="mfWebSubOffset">0.0s</span>' +
      '    <button type="button" id="mfWebSubPlus" class="mf-web-btn">+0.5s</button>' +
      '  </div>' +
      '  <div id="mfWebLivePill" class="mf-web-live-pill" hidden>● LIVE</div>' +
      '  <div id="mfWebScrubRow" class="mf-web-scrub-row">' +
      '    <span id="mfWebElapsed" class="mf-web-time">0:00</span>' +
      '    <input type="range" id="mfWebSeek" class="mf-web-seek" min="0" max="1000" value="0" aria-label="Seek">' +
      '    <span id="mfWebDuration" class="mf-web-time">0:00</span>' +
      '  </div>' +
      '  <div class="mf-web-pills">' +
      '    <button type="button" id="mfWebPrevBtn" class="mf-web-btn" hidden>Prev</button>' +
      '    <button type="button" id="mfWebNextBtn" class="mf-web-btn" hidden>Next</button>' +
      '    <select id="mfWebAudioSel" class="mf-web-select" aria-label="Audio" hidden></select>' +
      '    <select id="mfWebQualitySel" class="mf-web-select" aria-label="Quality" hidden></select>' +
      '    <select id="mfWebSubSel" class="mf-web-select" aria-label="Subtitles" hidden></select>' +
      '    <button type="button" id="mfWebSubStyleBtn" class="mf-web-btn" hidden>CC Style</button>' +
      '    <button type="button" id="mfWebSpeedBtn" class="mf-web-btn" aria-label="Playback speed">1x</button>' +
      '    <button type="button" id="mfWebZoomBtn" class="mf-web-btn" aria-label="Video fit">Fit</button>' +
      '    <button type="button" id="mfWebMuteBtn" class="mf-web-btn" aria-label="Mute">🔊</button>' +
      '    <button type="button" id="mfWebFsBtn" class="mf-web-btn" aria-label="Fullscreen">⛶</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(root);

    const video = document.getElementById('mfWebVideo');
    const loaderEl = document.getElementById('mfWebLoader');
    const hudEl = document.getElementById('mfWebHud');
    const closeBtn = document.getElementById('mfWebCloseBtn');
    const lockBtn = document.getElementById('mfWebLockBtn');
    const unlockBtn = document.getElementById('mfWebUnlockBtn');
    const rewBtn = document.getElementById('mfWebRewBtn');
    const playBtn = document.getElementById('mfWebPlayBtn');
    const fwdBtn = document.getElementById('mfWebFwdBtn');
    const scrubRow = document.getElementById('mfWebScrubRow');
    const livePill = document.getElementById('mfWebLivePill');
    const elapsedEl = document.getElementById('mfWebElapsed');
    const durationEl = document.getElementById('mfWebDuration');
    const seekInput = document.getElementById('mfWebSeek');
    const prevBtn = document.getElementById('mfWebPrevBtn');
    const nextBtn = document.getElementById('mfWebNextBtn');
    const audioSel = document.getElementById('mfWebAudioSel');
    const qualitySel = document.getElementById('mfWebQualitySel');
    const subSel = document.getElementById('mfWebSubSel');
    const subStyleBtn = document.getElementById('mfWebSubStyleBtn');
    const subStyleBar = document.getElementById('mfWebSubStyleBar');
    const subSizeBtn = document.getElementById('mfWebSubSizeBtn');
    const subColorBtn = document.getElementById('mfWebSubColorBtn');
    const subBgBtn = document.getElementById('mfWebSubBgBtn');
    const speedBtn = document.getElementById('mfWebSpeedBtn');
    const zoomBtn = document.getElementById('mfWebZoomBtn');
    const muteBtn = document.getElementById('mfWebMuteBtn');
    const fsBtn = document.getElementById('mfWebFsBtn');
    const subMinus = document.getElementById('mfWebSubMinus');
    const subPlus = document.getElementById('mfWebSubPlus');
    const barEl = root.querySelector('.mf-web-bar');
    const centerEl = root.querySelector('.mf-web-center');
    const bottomEl = root.querySelector('.mf-web-bottom');
    const stageEl = root.querySelector('.mf-web-stage');

    let chromeHideTimer = null;
    let hudTimer = null;
    let unlockHideTimer = null;
    let selectOpenCount = 0;
    let isScrubbing = false;
    let isLocked = false;
    let speedIndex = 0;
    let lastTapTs = 0;
    let lastTapSide = '';
    let singleTapTimer = null;
    let subStyle = loadSubStyle();
    applyCueStyleCss(subStyle);

    function syncSubStyleUi() {
      const sz = SUB_SIZES.find(x => x.id === subStyle.size) || SUB_SIZES[1];
      if (subSizeBtn) subSizeBtn.textContent = 'Size: ' + sz.label;
      if (subColorBtn) subColorBtn.textContent = 'Color: ' + (subStyle.color === 'yellow' ? 'Yellow' : 'White');
      if (subBgBtn) subBgBtn.textContent = 'Bg: ' + (subStyle.bg === 'none' ? 'None' : 'Box');
      applyCueStyleCss(subStyle);
    }
    syncSubStyleUi();

    function showHud(text) {
      if (!hudEl) return;
      hudEl.textContent = text;
      hudEl.hidden = false;
      if (hudTimer) clearTimeout(hudTimer);
      hudTimer = setTimeout(() => {
        hudTimer = null;
        hudEl.hidden = true;
      }, 650);
    }

    function setLoading(loading) {
      if (loaderEl) loaderEl.hidden = !loading;
    }
    root._setLoading = setLoading;

    function syncPlayPauseIcon() {
      if (!playBtn) return;
      const isPlaying = !video.paused && !video.ended;
      playBtn.innerHTML = isPlaying ? PAUSE_SVG : PLAY_SVG;
      playBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    }

    function syncSeekUi() {
      const dur = Number(video.duration);
      const isLive = !Number.isFinite(dur) || dur <= 0;
      if (playerState && playerState.isLiveStream) {
        if (scrubRow) scrubRow.hidden = true;
        if (livePill) livePill.hidden = false;
        if (rewBtn) rewBtn.hidden = true;
        if (fwdBtn) fwdBtn.hidden = true;
        return;
      }
      if (livePill) livePill.hidden = true;
      if (scrubRow) scrubRow.hidden = false;
      if (rewBtn) rewBtn.hidden = false;
      if (fwdBtn) fwdBtn.hidden = false;
      if (isScrubbing) return;
      const cur = Math.max(0, Number(video.currentTime) || 0);
      const safeDur = isLive ? 0 : dur;
      if (elapsedEl) elapsedEl.textContent = formatPlayerTime(cur);
      if (durationEl) durationEl.textContent = safeDur > 0 ? formatPlayerTime(safeDur) : '--:--';
      const pct = safeDur > 0 ? Math.min(100, Math.max(0, (cur / safeDur) * 100)) : 0;
      if (seekInput) {
        seekInput.value = String(Math.round(pct * 10));
        seekInput.style.setProperty('--slider-progress', pct.toFixed(2) + '%');
        seekInput.setAttribute('aria-valuetext', formatPlayerTime(cur) + ' of ' + formatPlayerTime(safeDur));
      }
    }

    function clearChromeHideTimer() {
      if (chromeHideTimer) {
        clearTimeout(chromeHideTimer);
        chromeHideTimer = null;
      }
    }

    function setChromeVisible(visible, autoHide) {
      clearChromeHideTimer();
      root.classList.toggle('mf-chrome-hidden', !visible);
      if (visible && autoHide && !video.paused && !video.ended && selectOpenCount === 0 && !isScrubbing) {
        chromeHideTimer = setTimeout(() => {
          chromeHideTimer = null;
          if (root.hidden || video.paused || video.ended || selectOpenCount > 0 || isScrubbing) return;
          root.classList.add('mf-chrome-hidden');
        }, 3000);
      }
    }
    root._setChromeVisible = setChromeVisible;

    function isChromeVisible() {
      return !root.classList.contains('mf-chrome-hidden');
    }

    function wakeChrome() {
      if (isLocked) {
        if (unlockBtn) {
          unlockBtn.hidden = false;
          if (unlockHideTimer) clearTimeout(unlockHideTimer);
          unlockHideTimer = setTimeout(() => {
            unlockHideTimer = null;
            if (isLocked) unlockBtn.hidden = true;
          }, 2500);
        }
        return;
      }
      setChromeVisible(true, true);
    }

    function seekBySeconds(delta) {
      const dur = Number(video.duration);
      if (!Number.isFinite(dur) || dur <= 0) return;
      const next = Math.max(0, Math.min(dur - 0.5, (Number(video.currentTime) || 0) + delta));
      try { video.currentTime = next; } catch (_) {}
      syncSeekUi();
      showHud((delta > 0 ? '+' : '') + delta + 's');
    }

    function togglePlayPause() {
      if (video.paused || video.ended) {
        video.play().then(() => {
          syncPlayPauseIcon();
          setChromeVisible(false, false);
        }).catch(() => {
          syncPlayPauseIcon();
          setChromeVisible(true, false);
        });
      } else {
        video.pause();
        syncPlayPauseIcon();
        setChromeVisible(true, false);
      }
    }

    function toggleFullscreen() {
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          tryExitAnyFullscreen();
        } else if (typeof root.requestFullscreen === 'function') {
          const p = root.requestFullscreen();
          if (p && typeof p.catch === 'function') p.catch(() => {
            if (typeof video.webkitEnterFullscreen === 'function') video.webkitEnterFullscreen();
          });
        } else if (typeof root.webkitRequestFullscreen === 'function') {
          root.webkitRequestFullscreen();
        } else if (typeof video.webkitEnterFullscreen === 'function') {
          video.webkitEnterFullscreen();
        }
      } catch (_) {}
    }

    // Tap / click on the video stage: toggle controls (or double-tap left/right +/-10s on touch)
    if (stageEl) {
      stageEl.addEventListener('click', (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('.mf-web-status')) return;
        if (isLocked) {
          wakeChrome();
          return;
        }
        const rect = stageEl.getBoundingClientRect();
        const relX = rect.width > 0 ? ((ev.clientX - rect.left) / rect.width) : 0.5;
        const side = relX < 0.34 ? 'left' : (relX > 0.66 ? 'right' : 'mid');
        const now = Date.now();
        if (side !== 'mid' && side === lastTapSide && (now - lastTapTs) < 300) {
          if (singleTapTimer) {
            clearTimeout(singleTapTimer);
            singleTapTimer = null;
          }
          lastTapTs = 0;
          lastTapSide = '';
          seekBySeconds(side === 'left' ? -10 : 10);
          return;
        }
        lastTapTs = now;
        lastTapSide = side;
        if (singleTapTimer) clearTimeout(singleTapTimer);
        singleTapTimer = setTimeout(() => {
          singleTapTimer = null;
          if (root.hidden || isLocked) return;
          if (isChromeVisible()) {
            setChromeVisible(false, false);
          } else {
            setChromeVisible(true, true);
          }
        }, side === 'mid' ? 0 : 210);
      });

      let lastMouseMoveTs = 0;
      stageEl.addEventListener('pointermove', (ev) => {
        if (root.hidden || isLocked || !ev || ev.pointerType !== 'mouse') return;
        if (playerState && (Date.now() - (playerState.openedAt || 0)) < 700) return;
        const moveDist = Math.abs(ev.movementX || 0) + Math.abs(ev.movementY || 0);
        if (moveDist < 4) return;
        const now = Date.now();
        if (now - lastMouseMoveTs < 180) return;
        lastMouseMoveTs = now;
        setChromeVisible(true, true);
      }, { passive: true });
    }

    [barEl, centerEl, bottomEl].forEach(el => {
      if (!el) return;
      el.addEventListener('pointerdown', () => {
        if (!isLocked) setChromeVisible(true, true);
      }, { passive: true });
    });

    if (rewBtn) rewBtn.addEventListener('click', () => { seekBySeconds(-10); wakeChrome(); });
    if (fwdBtn) fwdBtn.addEventListener('click', () => { seekBySeconds(10); wakeChrome(); });
    if (playBtn) playBtn.addEventListener('click', togglePlayPause);

    if (lockBtn) {
      lockBtn.addEventListener('click', () => {
        isLocked = true;
        root.classList.add('mf-locked');
        setChromeVisible(false, false);
        if (unlockBtn) unlockBtn.hidden = true;
      });
    }
    if (unlockBtn) {
      unlockBtn.addEventListener('click', () => {
        isLocked = false;
        root.classList.remove('mf-locked');
        unlockBtn.hidden = true;
        setChromeVisible(true, true);
      });
    }

    if (seekInput) {
      seekInput.addEventListener('input', () => {
        isScrubbing = true;
        clearChromeHideTimer();
        const dur = Number(video.duration);
        const pct = Math.min(100, Math.max(0, (Number(seekInput.value) || 0) / 10));
        seekInput.style.setProperty('--slider-progress', pct.toFixed(2) + '%');
        if (Number.isFinite(dur) && dur > 0) {
          const target = (pct / 100) * dur;
          if (elapsedEl) elapsedEl.textContent = formatPlayerTime(target);
        }
      });
      const finishSeek = () => {
        if (!isScrubbing) return;
        isScrubbing = false;
        const dur = Number(video.duration);
        const pct = Math.min(100, Math.max(0, (Number(seekInput.value) || 0) / 10));
        if (Number.isFinite(dur) && dur > 0) {
          try { video.currentTime = (pct / 100) * dur; } catch (_) {}
        }
        syncSeekUi();
        setChromeVisible(true, true);
      };
      seekInput.addEventListener('change', finishSeek);
      seekInput.addEventListener('pointerup', finishSeek);
    }

    if (speedBtn) {
      speedBtn.addEventListener('click', () => {
        speedIndex = (speedIndex + 1) % PLAYBACK_SPEEDS.length;
        const rate = PLAYBACK_SPEEDS[speedIndex];
        video.playbackRate = rate;
        speedBtn.textContent = rate + 'x';
        speedBtn.classList.toggle('is-active', rate !== 1);
        wakeChrome();
      });
    }

    if (zoomBtn) {
      zoomBtn.addEventListener('click', () => {
        const covered = root.classList.toggle('mf-video-cover');
        zoomBtn.textContent = covered ? 'Fill' : 'Fit';
        zoomBtn.classList.toggle('is-active', covered);
        wakeChrome();
      });
    }

    if (muteBtn) {
      muteBtn.addEventListener('click', () => {
        video.muted = !video.muted;
        muteBtn.textContent = video.muted ? '🔇' : '🔊';
        wakeChrome();
      });
    }

    if (subStyleBtn && subStyleBar) {
      subStyleBtn.addEventListener('click', () => {
        subStyleBar.hidden = !subStyleBar.hidden;
        subStyleBtn.classList.toggle('is-active', !subStyleBar.hidden);
        wakeChrome();
      });
    }
    if (subSizeBtn) {
      subSizeBtn.addEventListener('click', () => {
        const idx = SUB_SIZES.findIndex(x => x.id === subStyle.size);
        subStyle.size = SUB_SIZES[(idx + 1) % SUB_SIZES.length].id;
        saveSubStyle(subStyle);
        syncSubStyleUi();
        wakeChrome();
      });
    }
    if (subColorBtn) {
      subColorBtn.addEventListener('click', () => {
        subStyle.color = subStyle.color === 'yellow' ? 'white' : 'yellow';
        saveSubStyle(subStyle);
        syncSubStyleUi();
        wakeChrome();
      });
    }
    if (subBgBtn) {
      subBgBtn.addEventListener('click', () => {
        subStyle.bg = subStyle.bg === 'none' ? 'box' : 'none';
        saveSubStyle(subStyle);
        syncSubStyleUi();
        wakeChrome();
      });
    }

    [audioSel, qualitySel, subSel].forEach(sel => {
      if (!sel) return;
      sel.addEventListener('focus', () => {
        selectOpenCount++;
        setChromeVisible(true, false);
      });
      sel.addEventListener('blur', () => {
        selectOpenCount = Math.max(0, selectOpenCount - 1);
        setChromeVisible(true, true);
      });
    });

    if (fsBtn) {
      fsBtn.addEventListener('click', () => {
        toggleFullscreen();
        wakeChrome();
      });
    }

    // Laptop / desktop keyboard shortcuts matching Netflix & YouTube
    document.addEventListener('keydown', (ev) => {
      if (root.hidden) return;
      const tag = ev.target && ev.target.tagName ? ev.target.tagName.toUpperCase() : '';
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (ev.key === ' ' || ev.key === 'k' || ev.key === 'K') {
        ev.preventDefault();
        togglePlayPause();
      } else if (ev.key === 'ArrowLeft' || ev.key === 'j' || ev.key === 'J') {
        ev.preventDefault();
        seekBySeconds(-10);
      } else if (ev.key === 'ArrowRight' || ev.key === 'l' || ev.key === 'L') {
        ev.preventDefault();
        seekBySeconds(10);
      } else if (ev.key === 'f' || ev.key === 'F') {
        ev.preventDefault();
        toggleFullscreen();
      } else if (ev.key === 'm' || ev.key === 'M') {
        ev.preventDefault();
        video.muted = !video.muted;
        if (muteBtn) muteBtn.textContent = video.muted ? '🔇' : '🔊';
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        video.volume = Math.min(1, (video.volume || 1) + 0.1);
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        video.volume = Math.max(0, (video.volume || 1) - 0.1);
      } else if (ev.key === 'Escape' && !document.fullscreenElement && !document.webkitFullscreenElement) {
        ev.preventDefault();
        closeBtn.click();
      }
    });

    let lastSaveTs = 0;
    function flushProgress(completed) {
      if (!playerState || !playerState.mediaKey || playerState.isLiveStream) return;
      const pos = Math.floor(Number(video.currentTime) || 0);
      const dur = Math.floor(Number(video.duration) || 0);
      if (!completed && playerState.pendingResumeSec > 2 && pos < 2) {
        return;
      }
      if (pos > 0 || completed) {
        saveProgressEntry(playerState.mediaKey, completed ? 0 : pos, dur, Date.now());
      }
      if (typeof window.__phonePlayerAction === 'function') {
        window.__phonePlayerAction(
          completed ? 'ended' : 'progress',
          JSON.stringify({
            mediaKey: playerState.mediaKey,
            positionSec: pos,
            durationSec: dur,
            completed: Boolean(completed)
          })
        );
      }
    }

    video.addEventListener('timeupdate', () => {
      syncSeekUi();
      const now = Date.now();
      if (now - lastSaveTs >= 5000) {
        lastSaveTs = now;
        flushProgress(false);
      }
    });
    video.addEventListener('durationchange', syncSeekUi);
    video.addEventListener('loadedmetadata', syncSeekUi);
    video.addEventListener('loadstart', () => setLoading(true));
    video.addEventListener('waiting', () => setLoading(true));
    video.addEventListener('canplay', () => setLoading(false));
    video.addEventListener('playing', () => {
      setLoading(false);
      syncPlayPauseIcon();
      if (playerState && playerState.hideOnFirstPlay) {
        playerState.hideOnFirstPlay = false;
        setChromeVisible(false, false);
      } else if (isChromeVisible()) {
        setChromeVisible(true, true);
      }
    });
    video.addEventListener('play', () => {
      syncPlayPauseIcon();
    });
    video.addEventListener('pause', () => {
      setLoading(false);
      syncPlayPauseIcon();
      flushProgress(false);
      if (!isLocked) setChromeVisible(true, false);
    });
    video.addEventListener('webkitendfullscreen', () => {
      flushProgress(false);
      syncPlayPauseIcon();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushProgress(false);
    });
    window.addEventListener('pagehide', () => flushProgress(false));
    video.addEventListener('ended', () => {
      setLoading(false);
      syncPlayPauseIcon();
      flushProgress(true);
      setChromeVisible(true, false);
      if (playerState && playerState.autoNext && playerState.hasNext) {
        triggerPlayerSwitch('nextEpisode', {});
      }
    });
    video.addEventListener('error', () => {
      setLoading(false);
      syncPlayPauseIcon();
      setChromeVisible(true, false);
      handleVideoPlaybackError();
    });

    closeBtn.addEventListener('click', () => {
      clearChromeHideTimer();
      if (singleTapTimer) { clearTimeout(singleTapTimer); singleTapTimer = null; }
      selectOpenCount = 0;
      isScrubbing = false;
      isLocked = false;
      root.classList.remove('mf-locked', 'mf-video-cover');
      if (unlockBtn) unlockBtn.hidden = true;
      if (subStyleBar) subStyleBar.hidden = true;
      if (subStyleBtn) subStyleBtn.classList.remove('is-active');
      if (zoomBtn) { zoomBtn.textContent = 'Fit'; zoomBtn.classList.remove('is-active'); }
      speedIndex = 0;
      if (speedBtn) { speedBtn.textContent = '1x'; speedBtn.classList.remove('is-active'); }
      video.playbackRate = 1;
      setLoading(false);
      const closingState = playerState;
      flushProgress(false);
      if (closingState && typeof window.__phonePlayerAction === 'function') {
        try {
          window.__phonePlayerAction('closed', JSON.stringify({
            positionSec: Math.floor(Number(video.currentTime) || 0),
            durationSec: Math.floor(Number(video.duration) || 0),
            mediaKey: closingState.mediaKey || ''
          }));
        } catch (_) {}
      }
      subLoadSeq++;
      revokeSubBlob();
      if (activeMetaListener) {
        try { video.removeEventListener('loadedmetadata', activeMetaListener); } catch (_) {}
        activeMetaListener = null;
      }
      if (activeCanPlayListener) {
        try { video.removeEventListener('canplay', activeCanPlayListener); } catch (_) {}
        activeCanPlayListener = null;
      }
      if (activeAudioTrackListener && video.audioTracks && video.audioTracks.removeEventListener) {
        try { video.audioTracks.removeEventListener('addtrack', activeAudioTrackListener); } catch (_) {}
        activeAudioTrackListener = null;
      }
      destroyActiveHls();
      tryExitAnyFullscreen();
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch (_) {}
      root.classList.add('mf-chrome-hidden');
      root.hidden = true;
      playerState = null;
    });

    prevBtn.addEventListener('click', () => triggerPlayerSwitch('prevEpisode', {}));
    nextBtn.addEventListener('click', () => triggerPlayerSwitch('nextEpisode', {}));
    audioSel.addEventListener('change', () => {
      triggerPlayerSwitch('switchAudio', {
        translatorId: audioSel.value,
        positionSec: Math.floor(Number(video.currentTime) || 0)
      });
    });
    qualitySel.addEventListener('change', () => {
      if (!playerState) return;
      const idx = Number(qualitySel.value) || 0;
      const picked = playerState.streams[idx];
      if (!picked) return;
      playerState.qualityIndex = idx;
      const curTime = Math.floor(Number(video.currentTime) || 0);
      loadVideoSource(pickPlayableUrl(picked.url, picked.mp4Url || ''), playerState.referer, curTime);
    });
    subSel.addEventListener('change', () => {
      if (!playerState) return;
      playerState.subtitleIndex = Number(subSel.value);
      applySubtitles();
    });
    function adjustSubOffset(delta) {
      if (!playerState) return;
      playerState.subtitleOffsetMs = (Number(playerState.subtitleOffsetMs) || 0) + delta;
      applySubtitles();
    }
    subMinus.addEventListener('click', () => adjustSubOffset(-500));
    subPlus.addEventListener('click', () => adjustSubOffset(500));
    return root;
  }

  async function applySubtitles() {
    const video = document.getElementById('mfWebVideo');
    const subBar = document.getElementById('mfWebSubBar');
    const subOffEl = document.getElementById('mfWebSubOffset');
    if (!video || !playerState) return;
    const mySubSeq = ++subLoadSeq;
    Array.from(video.querySelectorAll('track')).forEach(t => t.remove());
    revokeSubBlob();
    const idx = Number(playerState.subtitleIndex);
    const sub = idx >= 0 && playerState.subtitles[idx] ? playerState.subtitles[idx] : null;
    if (subBar) subBar.hidden = !sub;
    const offsetMs = Number(playerState.subtitleOffsetMs) || 0;
    if (subOffEl) {
      const sec = offsetMs / 1000;
      subOffEl.textContent = (sec > 0 ? '+' : '') + sec.toFixed(1) + 's';
    }
    if (!sub || !sub.url) return;

    const relay = getRelayBase();
    let trackSrc = '';
    if (relay) {
      trackSrc = buildMediaUrl(sub.url, playerState.referer, { vtt: true, offsetMs }).url;
    } else {
      try {
        const res = await fetchWithTimeout(sub.url, {}, 8000);
        if (mySubSeq !== subLoadSeq) return;
        if (!res.ok) return;
        const raw = await res.text();
        if (mySubSeq !== subLoadSeq) return;
        const isVtt = /^\s*WEBVTT/i.test(raw);
        const vtt = (isVtt && offsetMs === 0)
          ? raw
          : (window.KinoGoParser ? window.KinoGoParser.convertSubtitlesToVtt(raw, offsetMs) : raw);
        const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
        if (mySubSeq !== subLoadSeq || !playerState) {
          try { URL.revokeObjectURL(blobUrl); } catch (_) {}
          return;
        }
        activeSubBlobUrl = blobUrl;
        trackSrc = blobUrl;
      } catch (_) {
        return;
      }
    }
    if (mySubSeq !== subLoadSeq || !playerState || !trackSrc) return;
    Array.from(video.querySelectorAll('track')).forEach(t => t.remove());
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = sub.label || 'Subtitles';
    track.srclang = sub.lang || 'en';
    track.default = true;
    track.src = trackSrc;
    video.appendChild(track);
    setTimeout(() => {
      if (mySubSeq !== subLoadSeq) return;
      try {
        if (track.track) {
          track.track.mode = 'showing';
        }
      } catch (_) {}
    }, 150);
  }

  function showPlayerStatus(message, withRetry) {
    const st = document.getElementById('mfWebStatus');
    if (!st) return;
    st.textContent = '';
    const span = document.createElement('span');
    span.textContent = String(message || '');
    st.appendChild(span);
    if (withRetry && playerState) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mf-web-btn mf-web-retry-btn';
      btn.textContent = 'Retry';
      btn.addEventListener('click', () => {
        if (!playerState) return;
        playerState.triedUrls = new Set();
        playerState.freshRefreshTried = false;
        const cur = playerState.streams[playerState.qualityIndex] || playerState.streams[0];
        const retryUrl = cur ? pickPlayableUrl(cur.url, cur.mp4Url || '') : playerState.activeRawUrl;
        loadVideoSource(retryUrl, playerState.referer, playerState.pendingResumeSec || 0);
      });
      st.appendChild(btn);
    }
    st.hidden = false;
  }

  async function fetchFreshKinoGoHls(imdbId, season, episode) {
    const res = await raceEmbedMirrors(imdbId, 8000);
    if (!res || !res.ok || !res.data) return '';
    const parsed = res.data;
    if (parsed.isSeries && Array.isArray(parsed.seasons)) {
      const sObj = parsed.seasons.find(s => String(s.season) === String(season)) || parsed.seasons[0];
      const eObj = sObj && Array.isArray(sObj.episodes)
        ? (sObj.episodes.find(e => String(e.episode) === String(episode)) || sObj.episodes[0])
        : null;
      if (eObj && eObj.hls) return eObj.hls;
    }
    return parsed.hls || '';
  }

  async function handleVideoPlaybackError() {
    if (!playerState) return;
    const stateRef = playerState;
    const tried = stateRef.triedUrls || (stateRef.triedUrls = new Set());
    const curClean = stripFragmentParams(stateRef.activeRawUrl || '').url;
    if (curClean) tried.add(curClean);

    // 1) Try any other untried HLS / MP4 candidate in the stream list (skip raw .mpd on Safari).
    for (let i = 0; i < stateRef.streams.length; i++) {
      const s = stateRef.streams[i];
      if (!s) continue;
      const cand = pickPlayableUrl(s.url, s.mp4Url || '');
      const clean = stripFragmentParams(cand).url;
      if (!clean || /\.mpd(?:$|\?)/i.test(clean) || tried.has(clean)) continue;
      tried.add(clean);
      stateRef.qualityIndex = i;
      syncPlayerControlsUi();
      loadVideoSource(cand, stateRef.referer, stateRef.pendingResumeSec || 0);
      return;
    }

    // 2) Try refreshing the Collaps embed token once in case the signed URL expired.
    if (!stateRef.freshRefreshTried && stateRef.imdbId) {
      stateRef.freshRefreshTried = true;
      showPlayerStatus('Reconnecting stream...', false);
      const freshHls = await fetchFreshKinoGoHls(stateRef.imdbId, stateRef.season, stateRef.episode);
      if (playerState !== stateRef) return;
      if (freshHls && !tried.has(freshHls)) {
        tried.add(freshHls);
        const origParts = stripFragmentParams(stateRef.activeRawUrl || '');
        const hashParams = [];
        if (origParts.audioIdx >= 0) hashParams.push('mf_audio=' + origParts.audioIdx);
        if (origParts.audioName) hashParams.push('mf_audio_name=' + encodeURIComponent(origParts.audioName));
        const nextUrl = hashParams.length ? (freshHls + '#' + hashParams.join('&')) : freshHls;
        loadVideoSource(nextUrl, stateRef.referer, stateRef.pendingResumeSec || 0);
        return;
      }
    }

    // 3) Check whether the upstream HLS server itself returned HTTP 5xx (e.g. 502 Bad Gateway).
    let httpCode = 0;
    if (curClean && /^https?:\/\//i.test(curClean)) {
      try {
        const probe = await fetchWithTimeout(curClean, { method: 'GET' }, 4000);
        if (!probe.ok) httpCode = probe.status;
      } catch (_) {}
    }
    if (playerState !== stateRef) return;
    if (httpCode >= 500) {
      showPlayerStatus('Video server is temporarily down for Safari (HTTP ' + httpCode + ') - try Retry or another title', true);
    } else {
      showPlayerStatus('Stream unavailable on Safari - try Retry, another audio track, or another title', true);
    }
  }

  let activeAudioTrackListener = null;

  function loadVideoSource(rawUrl, referer, resumeSec) {
    const video = document.getElementById('mfWebVideo');
    const st = document.getElementById('mfWebStatus');
    if (!video) return;
    const resolved = buildMediaUrl(rawUrl, referer);
    const targetSec = Number(resumeSec) || 0;
    if (playerState) {
      playerState.pendingResumeSec = targetSec;
      playerState.activeRawUrl = String(rawUrl || '');
      if (!playerState.triedUrls) playerState.triedUrls = new Set();
      const cleanRaw = stripFragmentParams(rawUrl).url;
      if (cleanRaw) playerState.triedUrls.add(cleanRaw);
    }
    const root = document.getElementById('mfWebPlayer');
    if (root && typeof root._setLoading === 'function') root._setLoading(true);
    if (st) st.hidden = true;
    if (activeAudioTrackListener && video.audioTracks && video.audioTracks.removeEventListener) {
      try { video.audioTracks.removeEventListener('addtrack', activeAudioTrackListener); } catch (_) {}
      activeAudioTrackListener = null;
    }
    if (video.audioTracks && video.audioTracks.addEventListener) {
      activeAudioTrackListener = () => selectSafariAudioTrack(video, resolved.audioIdx, resolved.audioName);
      try { video.audioTracks.addEventListener('addtrack', activeAudioTrackListener); } catch (_) {}
    }
    const applyResumeSeek = () => {
      if (targetSec <= 2) {
        if (playerState) playerState.pendingResumeSec = 0;
        return;
      }
      if (video.duration && targetSec >= video.duration - 10) {
        if (playerState) playerState.pendingResumeSec = 0;
        return;
      }
      if (Math.abs((Number(video.currentTime) || 0) - targetSec) > 2) {
        try {
          video.currentTime = targetSec;
        } catch (_) {}
      }
      if (Math.abs((Number(video.currentTime) || 0) - targetSec) <= 2 && playerState) {
        playerState.pendingResumeSec = 0;
      }
    };
    if (activeMetaListener) {
      try { video.removeEventListener('loadedmetadata', activeMetaListener); } catch (_) {}
      activeMetaListener = null;
    }
    if (activeCanPlayListener) {
      try { video.removeEventListener('canplay', activeCanPlayListener); } catch (_) {}
      activeCanPlayListener = null;
    }
    destroyActiveHls();
    const onMeta = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      if (activeMetaListener === onMeta) activeMetaListener = null;
      if (st) st.hidden = true;
      selectSafariAudioTrack(video, resolved.audioIdx, resolved.audioName);
      applyResumeSeek();
      video.play().catch((err) => {
        if (err && err.name === 'AbortError') return;
        if (root && typeof root._setLoading === 'function') root._setLoading(false);
        if (root && typeof root._setChromeVisible === 'function') root._setChromeVisible(true, false);
      });
    };
    const onCanPlay = () => {
      video.removeEventListener('canplay', onCanPlay);
      if (activeCanPlayListener === onCanPlay) activeCanPlayListener = null;
      if (st) st.hidden = true;
      selectSafariAudioTrack(video, resolved.audioIdx, resolved.audioName);
      applyResumeSeek();
    };
    activeMetaListener = onMeta;
    activeCanPlayListener = onCanPlay;
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('canplay', onCanPlay);
    const rawCleanUrl = stripFragmentParams(rawUrl).url;
    const isM3u8 = /\.m3u8(?:$|\?)/i.test(rawCleanUrl) || /\.m3u8(?:$|\?)/i.test(resolved.url);
    const canNativeHls = Boolean(video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl'));
    const loadStateRef = playerState;
    const loadRawUrl = String(rawUrl || '');
    if (isM3u8 && !canNativeHls) {
      loadHlsJs().then((HlsLib) => {
        if (!playerState || playerState !== loadStateRef || playerState.activeRawUrl !== loadRawUrl) {
          return;
        }
        if (!HlsLib || !HlsLib.isSupported()) {
          video.src = resolved.url;
          video.load();
          video.play().catch((err) => {
            if (err && err.name === 'AbortError') return;
            if (root && typeof root._setLoading === 'function') root._setLoading(false);
            if (root && typeof root._setChromeVisible === 'function') root._setChromeVisible(true, false);
          });
          return;
        }
        destroyActiveHls();
        const hls = new HlsLib({ enableWorker: true });
        activeHlsInstance = hls;
        let netRecovered = false;
        let mediaRecovered = false;
        const applyHlsAudioTrack = () => {
          try {
            const tracks = hls.audioTracks || [];
            if (!tracks.length) return;
            if (resolved.audioIdx >= 0 && resolved.audioIdx < tracks.length) {
              hls.audioTrack = resolved.audioIdx;
              return;
            }
            if (resolved.audioName) {
              const target = String(resolved.audioName).toLowerCase();
              const hit = tracks.findIndex(tr => {
                const nm = String((tr && (tr.name || tr.lang)) || '').toLowerCase();
                return nm && (nm.includes(target) || target.includes(nm));
              });
              if (hit >= 0) hls.audioTrack = hit;
            }
          } catch (_) {}
        };
        hls.on(HlsLib.Events.AUDIO_TRACKS_UPDATED, applyHlsAudioTrack);
        hls.on(HlsLib.Events.MANIFEST_PARSED, () => {
          applyHlsAudioTrack();
          applyResumeSeek();
          video.play().catch((err) => {
            if (err && err.name === 'AbortError') return;
            if (root && typeof root._setLoading === 'function') root._setLoading(false);
            if (root && typeof root._setChromeVisible === 'function') root._setChromeVisible(true, false);
          });
        });
        hls.on(HlsLib.Events.ERROR, (_, errData) => {
          if (!errData || !errData.fatal || activeHlsInstance !== hls) return;
          if (errData.type === HlsLib.ErrorTypes.NETWORK_ERROR && !netRecovered) {
            netRecovered = true;
            try { hls.startLoad(); return; } catch (_) {}
          }
          if (errData.type === HlsLib.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
            mediaRecovered = true;
            try { hls.recoverMediaError(); return; } catch (_) {}
          }
          destroyActiveHls();
          handleVideoPlaybackError();
        });
        hls.loadSource(resolved.url);
        hls.attachMedia(video);
      }).catch(() => {
        if (!playerState || playerState !== loadStateRef || playerState.activeRawUrl !== loadRawUrl) return;
        video.src = resolved.url;
        video.load();
        video.play().catch((err) => {
          if (err && err.name === 'AbortError') return;
          if (root && typeof root._setLoading === 'function') root._setLoading(false);
          if (root && typeof root._setChromeVisible === 'function') root._setChromeVisible(true, false);
        });
      });
      applySubtitles();
      return;
    }
    video.src = resolved.url;
    applySubtitles();
    video.load();
    video.play().catch((err) => {
      if (err && err.name === 'AbortError') return;
      // Autoplay blocked (e.g. mobile Safari without user gesture): show controls so Play button is tappable
      if (root && typeof root._setLoading === 'function') root._setLoading(false);
      if (root && typeof root._setChromeVisible === 'function') root._setChromeVisible(true, false);
    });
  }

  function syncPlayerControlsUi() {
    if (!playerState) return;
    const titleEl = document.getElementById('mfWebTitle');
    const prevBtn = document.getElementById('mfWebPrevBtn');
    const nextBtn = document.getElementById('mfWebNextBtn');
    const audioSel = document.getElementById('mfWebAudioSel');
    const qualitySel = document.getElementById('mfWebQualitySel');
    const subSel = document.getElementById('mfWebSubSel');

    const speedBtnEl = document.getElementById('mfWebSpeedBtn');
    if (speedBtnEl) speedBtnEl.hidden = Boolean(playerState.isLiveStream);

    if (titleEl) titleEl.textContent = playerState.title || '';
    if (prevBtn) prevBtn.hidden = !playerState.hasPrev;
    if (nextBtn) nextBtn.hidden = !playerState.hasNext;

    if (audioSel) {
      audioSel.innerHTML = '';
      if (playerState.translators.length > 1) {
        playerState.translators.forEach(tr => {
          const opt = document.createElement('option');
          opt.value = String(tr.id);
          opt.textContent = tr.name || 'Audio';
          opt.selected = String(tr.id) === String(playerState.translatorId);
          audioSel.appendChild(opt);
        });
        audioSel.hidden = false;
      } else {
        audioSel.hidden = true;
      }
    }

    if (qualitySel) {
      qualitySel.innerHTML = '';
      if (playerState.streams.length > 1) {
        playerState.streams.forEach((s, i) => {
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = s.quality || ('Q' + (i + 1));
          opt.selected = i === playerState.qualityIndex;
          qualitySel.appendChild(opt);
        });
        qualitySel.hidden = false;
      } else {
        qualitySel.hidden = true;
      }
    }

    if (subSel) {
      subSel.innerHTML = '';
      const subStyleBtn = document.getElementById('mfWebSubStyleBtn');
      const subStyleBar = document.getElementById('mfWebSubStyleBar');
      if (playerState.subtitles.length > 0) {
        const off = document.createElement('option');
        off.value = '-1';
        off.textContent = 'CC: Off';
        off.selected = playerState.subtitleIndex < 0;
        subSel.appendChild(off);
        playerState.subtitles.forEach((sub, i) => {
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = sub.label || ('Sub ' + (i + 1));
          opt.selected = i === playerState.subtitleIndex;
          subSel.appendChild(opt);
        });
        subSel.hidden = false;
        if (subStyleBtn) subStyleBtn.hidden = false;
      } else {
        subSel.hidden = true;
        if (subStyleBtn) subStyleBtn.hidden = true;
        if (subStyleBar) subStyleBar.hidden = true;
      }
    }
  }

  function triggerPlayerSwitch(action, extra) {
    if (typeof window.__seamlessPlayerSwitch !== 'function') return;
    const reqId = 'web_sw_' + Date.now();
    const st = document.getElementById('mfWebStatus');
    if (st) {
      st.textContent = 'Switching...';
      st.hidden = false;
    }
    pendingSwitchResolve = reqId;
    window.__seamlessPlayerSwitch(reqId, action, JSON.stringify(extra || {}));
  }

  function openTrailerModal(videoId) {
    const clean = String(videoId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) return;
    let modal = document.getElementById('mfWebTrailer');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'mfWebTrailer';
      modal.className = 'mf-web-overlay';
      modal.innerHTML =
        '<div class="mf-web-bar">' +
        '  <button type="button" id="mfWebTrailerClose" class="mf-web-close" aria-label="Close">×</button>' +
        '  <div class="mf-web-title">Trailer</div>' +
        '  <a id="mfWebTrailerYt" class="mf-web-btn" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;text-decoration:none">YouTube</a>' +
        '</div>' +
        '<div class="mf-web-stage">' +
        '  <iframe id="mfWebTrailerFrame" class="mf-web-iframe" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>' +
        '</div>';
      document.body.appendChild(modal);
      document.getElementById('mfWebTrailerClose').addEventListener('click', () => {
        document.getElementById('mfWebTrailerFrame').src = 'about:blank';
        modal.hidden = true;
      });
    }
    document.getElementById('mfWebTrailerYt').href = 'https://www.youtube.com/watch?v=' + clean;
    document.getElementById('mfWebTrailerFrame').src = 'https://www.youtube-nocookie.com/embed/' + clean + '?autoplay=1&playsinline=1';
    modal.hidden = false;
  }

  window.MovieFinderNative = {
    isWebApp: function () { return true; },
    isIosApp: function () { return true; },
    isTvMode: function () { return false; },
    getAppVersion: function () { return '7.28.4'; },
    isSystemDarkTheme: function () {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    },
    setThemeMode: function () {},
    setAppLang: function () {},
    setUseProxy: function () {},

    getCastState: function () { return '{"connected":false}'; },
    openCastPicker: function () {},
    disconnectCast: function () {},
    getLastTvJson: function () { return '{}'; },
    reconnectLastTv: function () {},
    getTvSyncAddress: function () { return ''; },
    updateTvLibrarySnapshot: function () {},
    syncLibraryToTvTwoWay: function (reqId) { reply(reqId, false, 'Not used in Web App'); },
    openMovieOnTvApp: function (reqId) { reply(reqId, false, 'Not used in Web App'); },
    sendSearchToTvApp: function (reqId) { reply(reqId, false, 'Not used in Web App'); },
    setAutoPauseOnCall: function () {},
    getAutoPauseOnCall: function () { return false; },
    getTvSleepTimerJson: function () { return '{}'; },
    setTvSleepTimer: function () {},
    consumeEndOfMediaSleep: function () { return false; },
    getTvSubtitleStyleJson: function () { return '{}'; },
    setTvSubtitleStyle: function () {},
    setTvPlaybackRate: function () {},
    setNextCastDuration: function () {},
    togglePlayPause: function () {},
    stopPlayback: function () {},
    seekTo: function () {},
    seekBy: function () {},
    setVolume: function () {},
    adjustVolume: function () {},
    toggleMute: function () {},
    setSubtitleTrack: function () {},
    castDirect: function () {},
    castWithSubtitles: function () {},
    castWithSubtitlesFull: function () {},
    castWithSubtitlesV2: function () {},
    castOfflineDownload: function () {},

    fetchText: async function (reqId, url) {
      try {
        const u = new URL(String(url || ''));
        const host = u.hostname.toLowerCase();
        const relay = getRelayBase();
        if (DIRECT_CORS_HOSTS.has(host) || !relay) {
          if (!relay && !DIRECT_CORS_HOSTS.has(host)) {
            reply(reqId, false, 'CORS blocked in direct web mode');
            return;
          }
          const r = await fetch(u.toString());
          if (!r.ok) throw new Error('HTTP ' + r.status);
          reply(reqId, true, await r.text());
          return;
        }
        const r = await fetch(relay + '/api/fetch?url=' + encodeURIComponent(u.toString()));
        const txt = await r.text();
        if (!r.ok) throw new Error(txt || 'HTTP ' + r.status);
        reply(reqId, true, txt);
      } catch (e) {
        reply(reqId, false, (e && e.message) || 'Fetch failed');
      }
    },

    loadRezkaMovie: async function (reqId, url) {
      const relay = getRelayBase();
      if (!relay) {
        reply(reqId, false, 'Direct web mode uses KinoGo streams');
        return;
      }
      try {
        lastRezkaUrl = String(url || lastRezkaUrl);
        const r = await fetch(relay + '/api/rezka/movie?url=' + encodeURIComponent(String(url || '')));
        const txt = await r.text();
        if (!r.ok) throw new Error(txt || 'HTTP ' + r.status);
        const parsed = parseJsonSafe(txt, {});
        if (parsed.challenge) throw new Error('Mirror challenged cloud relay');
        if (parsed.url) lastRezkaUrl = String(parsed.url);
        reply(reqId, true, txt);
      } catch (e) {
        reply(reqId, false, (e && e.message) || 'Failed to load mirror');
      }
    },

    loadKinoGoMovie: async function (reqId, imdbId, title, year, isSeries) {
      const relay = getRelayBase();
      if (relay) {
        try {
          const u = new URL(relay + '/api/kinogo/movie');
          u.searchParams.set('imdbId', String(imdbId || ''));
          u.searchParams.set('title', String(title || ''));
          u.searchParams.set('year', String(Number(year) || 0));
          u.searchParams.set('isSeries', isSeries ? '1' : '0');
          const r = await fetch(u.toString());
          const txt = await r.text();
          if (r.ok) {
            reply(reqId, true, txt);
            return;
          }
        } catch (_) {}
      }

      // Direct browser lookup across all 5 CORS-enabled Collaps mirrors in parallel.
      const res = await raceEmbedMirrors(imdbId, 8000);
      if (res && res.ok && res.data) {
        reply(reqId, true, JSON.stringify(res.data));
        return;
      }
      reply(reqId, true, JSON.stringify({
        found: false,
        reason: (res && res.reason) || 'not_found',
        detail: (res && res.detail) || ''
      }));
    },

    probeLiveChannels: async function (reqId, channelsJson) {
      const resultMap = {};
      try {
        const arr = parseJsonSafe(channelsJson, []);
        const list = Array.isArray(arr) ? arr.slice(0, 60) : [];
        const isHttpsPage = typeof location !== 'undefined' && location.protocol === 'https:';
        const probeVideo = typeof document !== 'undefined' ? document.createElement('video') : null;
        const canNativeHls = Boolean(probeVideo && probeVideo.canPlayType && probeVideo.canPlayType('application/vnd.apple.mpegurl'));
        await Promise.all(list.map(async (ch) => {
          if (!ch || !ch.id || !Array.isArray(ch.streams) || !ch.streams.length) return;
          for (const st of ch.streams.slice(0, 3)) {
            const url = String((st && st.url) || '').trim();
            if (!/^https?:\/\//i.test(url)) continue;
            if (isHttpsPage && !/^https:\/\//i.test(url)) continue;
            const height = Number((st && st.heightHint) || 0) || 720;
            try {
              const resp = await fetchWithTimeout(url, { method: 'GET' }, 3000);
              if (!resp.ok) continue;
              const body = (await resp.text()).slice(0, 4096);
              if (!body.includes('#EXTM3U') || body.includes('#EXT-X-ENDLIST')) continue;
              resultMap[ch.id] = { id: ch.id, ok: true, url, height };
              break;
            } catch (e) {
              // In browsers, cross-origin IPTV CDNs omit CORS headers even when native HLS plays fine.
              const isCorsBlocked = e && e.name === 'TypeError';
              if (isCorsBlocked && canNativeHls && (ch.curated || /^https:.*\.m3u8/i.test(url))) {
                resultMap[ch.id] = { id: ch.id, ok: true, url, height };
                break;
              }
            }
          }
        }));
      } catch (_) {}
      reply(reqId, true, JSON.stringify(resultMap));
    },

    fetchRezkaStreams: async function (reqId, movieId, translatorId, isSeries, season, episode, camrip, ads, director) {
      const relay = getRelayBase();
      if (!relay) {
        reply(reqId, false, 'Rezka streams require relay');
        return;
      }
      try {
        const baseUrl = lastRezkaUrl || 'https://rezka.ag/';
        const r = await fetch(relay + '/api/rezka/streams', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baseUrl,
            movieId,
            translatorId,
            isSeries: Boolean(isSeries),
            season: String(season || ''),
            episode: String(episode || ''),
            camrip: String(camrip || '0'),
            ads: String(ads || '0'),
            director: String(director || '0')
          })
        });
        const txt = await r.text();
        if (!r.ok) throw new Error(txt || 'HTTP ' + r.status);
        reply(reqId, true, txt);
      } catch (e) {
        reply(reqId, false, (e && e.message) || 'Stream fetch failed');
      }
    },

    probeStreamDurations: async function (reqId, urlsJson, referer) {
      const relay = getRelayBase();
      if (!relay) {
        reply(reqId, true, '[]');
        return;
      }
      try {
        const r = await fetch(relay + '/api/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: parseJsonSafe(urlsJson, []), referer: String(referer || '') })
        });
        reply(reqId, true, r.ok ? await r.text() : '[]');
      } catch (_) {
        reply(reqId, true, '[]');
      }
    },

    openWebPage: function (url) {
      if (url) window.open(url, '_blank', 'noopener');
    },
    openYouTubeTrailer: openTrailerModal,
    shareMovie: function (title, year, rating, overview, posterUrl, imdbId) {
      let text = title || 'Movie';
      if (year) text += ' (' + year + ')';
      if (rating) text += ' · ' + rating;
      if (overview) text += '\n\n' + String(overview).slice(0, 160);
      const url = imdbId ? ('https://www.imdb.com/title/' + imdbId + '/') : window.location.href;
      if (navigator.share) {
        navigator.share({ title: title || 'Movie Finder', text, url }).catch(() => {});
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text + '\n' + url).catch(() => {});
      }
    },

    playOnPhone: function (streamUrl, title, referer, resumeSec) {
      this.playOnPhoneV5(streamUrl, '', title, referer, resumeSec, '[]', '[]', 0, '[]', '', '[]', -1, 0, false, false, '', '', false, '', '', true, 'en', '');
    },
    playOnPhoneV5: function (
      streamUrl, fallbackUrl, title, referer, resumeSec,
      qualitiesJson, streamsJson, qualityIndex, translatorsJson, translatorId,
      subtitlesJson, subtitleIndex, subtitleOffsetMs, hasPrev, hasNext,
      mediaKey, imdbId, isSeries, season, episode, autoNext, lang, posterUrl
    ) {
      const root = ensurePlayerDom();
      const isLive = String(mediaKey || '').startsWith('live_');
      playerState = {
        title: String(title || ''),
        referer: String(referer || ''),
        streams: parseJsonSafe(streamsJson, []),
        qualityIndex: Number(qualityIndex) || 0,
        translators: parseJsonSafe(translatorsJson, []),
        translatorId: String(translatorId || ''),
        subtitles: parseJsonSafe(subtitlesJson, []),
        subtitleIndex: Number(subtitleIndex),
        subtitleOffsetMs: Number(subtitleOffsetMs) || 0,
        hasPrev: Boolean(hasPrev),
        hasNext: Boolean(hasNext),
        mediaKey: String(mediaKey || ''),
        imdbId: String(imdbId || ''),
        isSeries: Boolean(isSeries),
        isLiveStream: isLive,
        season: String(season || ''),
        episode: String(episode || ''),
        autoNext: Boolean(autoNext),
        hideOnFirstPlay: true,
        openedAt: Date.now(),
        triedUrls: new Set(),
        freshRefreshTried: false,
        activeRawUrl: ''
      };
      if (!playerState.streams.length) {
        playerState.streams = [{ quality: 'Auto', url: streamUrl, mp4Url: fallbackUrl }];
      }
      root.hidden = false;
      // Open cleanly in fullscreen with controls hidden (same as Android / Netflix / YouTube): tap video to toggle controls
      if (typeof root._setChromeVisible === 'function') root._setChromeVisible(false, false);
      tryEnterElementFullscreen(root);
      syncPlayerControlsUi();
      loadVideoSource(pickPlayableUrl(streamUrl, fallbackUrl), playerState.referer, Number(resumeSec) || 0);
    },

    deliverSeamlessStream: function (reqId, payloadJson) {
      if (!pendingSwitchResolve || reqId !== pendingSwitchResolve || !playerState) return;
      pendingSwitchResolve = null;
      const obj = parseJsonSafe(payloadJson, {});
      if (obj.error) {
        const st = document.getElementById('mfWebStatus');
        if (st) {
          st.textContent = obj.error;
          st.hidden = false;
        }
        return;
      }
      playerState.title = obj.title || playerState.title;
      playerState.referer = obj.referer || playerState.referer;
      playerState.streams = parseJsonSafe(obj.streamsJson, playerState.streams);
      playerState.qualityIndex = Number(obj.qualityIndex) || 0;
      playerState.translators = parseJsonSafe(obj.translatorsJson, playerState.translators);
      playerState.translatorId = String(obj.translatorId || playerState.translatorId);
      playerState.subtitles = parseJsonSafe(obj.subtitlesJson, playerState.subtitles);
      playerState.subtitleIndex = typeof obj.subtitleIndex === 'number' ? obj.subtitleIndex : playerState.subtitleIndex;
      playerState.hasPrev = Boolean(obj.hasPrev);
      playerState.hasNext = Boolean(obj.hasNext);
      playerState.mediaKey = obj.mediaKey || playerState.mediaKey;
      playerState.season = obj.season != null ? String(obj.season) : playerState.season;
      playerState.episode = obj.episode != null ? String(obj.episode) : playerState.episode;
      playerState.triedUrls = new Set();
      playerState.freshRefreshTried = false;
      syncPlayerControlsUi();
      const chosen = pickPlayableUrl(obj.streamUrl, obj.fallbackUrl);
      loadVideoSource(chosen, playerState.referer, (Number(obj.resumeMs) || 0) / 1000);
    },

    updatePlayerTranslators: function (translatorsJson, translatorId) {
      if (!playerState) return;
      playerState.translators = parseJsonSafe(translatorsJson, playerState.translators);
      if (translatorId) playerState.translatorId = String(translatorId);
      syncPlayerControlsUi();
    },

    getSavedProgress: function (mediaKey) {
      const m = loadProgressMap();
      return (m[mediaKey] && Number(m[mediaKey].pos)) || 0;
    },
    saveProgress: function (mediaKey, posSec, durSec) {
      saveProgressEntry(mediaKey, posSec, durSec, Date.now());
    },
    saveProgressWithTs: function (mediaKey, posSec, durSec, tsMs) {
      saveProgressEntry(mediaKey, posSec, durSec, tsMs);
    },
    getAllSavedProgressJson: function () {
      return JSON.stringify(loadProgressMap());
    },

    getDownloads: function () { return '[]'; },
    isDownloadsWifiOnly: function () { return true; },
    setDownloadsWifiOnly: function () {},
    findCompletedDownload: function () { return ''; },
    startDownload: function () { return ''; },
    startDownloadV2: function () { return ''; },
    pauseDownload: function () {},
    resumeDownload: function () {},
    deleteDownload: function () {},
    deleteDownloadByMediaKey: function () { return false; },
    refreshDownloadUrl: function () { return false; },
    refreshDownloadUrlV2: function () { return false; },
    playOfflineDownload: function () {},

    exportBackupJson: function (jsonPayload) {
      const blob = new Blob([String(jsonPayload || '{}')], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'movie-finder-backup.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 500);
    },
    importBackupJson: function () {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        f.text().then(txt => {
          if (typeof window.__onBackupImported === 'function') {
            window.__onBackupImported(txt);
          }
        }).catch(() => {});
      };
      inp.click();
    },
    getMarkdownSyncInfoJson: function () { return '{"linked":false,"writable":false,"name":""}'; },
    pickMarkdownSyncFile: function () {},
    unlinkMarkdownSyncFile: function () {},
    readMarkdownSyncFile: function (reqId) { reply(reqId, false, 'Not used in Web App'); },
    writeMarkdownSyncFile: function (reqId) { reply(reqId, false, 'Not used in Web App'); },
    getMlSyncInfo: function () { return '{}'; },
    saveMlSyncHost: function () {},
    clearMlSyncHost: function () {},
    syncMlRecommendations: function (reqId) { reply(reqId, false, 'Not used in Web App'); }
  };
})();
