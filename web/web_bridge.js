(function () {
  if (window.MovieFinderNative) return;

  const PROGRESS_KEY = 'mf_web_progress_v1';
  const RELAY_STORAGE_KEY = 'mf_web_relay_url';
  const DATAVEX_EMBEDS = [
    'https://api.datavex.ws/embed/imdb/',
    'https://api.stiven-king.com/embed/imdb/',
    'https://api.delivembd.ws/embed/imdb/'
  ];
  const DIRECT_CORS_HOSTS = new Set([
    'v3-cinemeta.strem.io',
    'cinemeta-live.strem.io',
    'live.metahub.space',
    'images.metahub.space',
    'movies-api.accel.li',
    'api.datavex.ws',
    'api.stiven-king.com',
    'api.delivembd.ws',
    'iptv-org.github.io',
    'raw.githubusercontent.com'
  ]);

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

  function ensurePlayerDom() {
    let root = document.getElementById('mfWebPlayer');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'mfWebPlayer';
    root.className = 'mf-web-overlay';
    root.hidden = true;
    root.innerHTML =
      '<div class="mf-web-bar">' +
      '  <button type="button" id="mfWebCloseBtn" class="mf-web-close" aria-label="Close">×</button>' +
      '  <div id="mfWebTitle" class="mf-web-title"></div>' +
      '  <div class="mf-web-controls">' +
      '    <button type="button" id="mfWebPrevBtn" class="mf-web-btn" hidden>Prev</button>' +
      '    <button type="button" id="mfWebNextBtn" class="mf-web-btn" hidden>Next</button>' +
      '    <select id="mfWebAudioSel" class="mf-web-select" aria-label="Audio" hidden></select>' +
      '    <select id="mfWebQualitySel" class="mf-web-select" aria-label="Quality" hidden></select>' +
      '    <select id="mfWebSubSel" class="mf-web-select" aria-label="Subtitles" hidden></select>' +
      '    <button type="button" id="mfWebFsBtn" class="mf-web-btn" aria-label="Fullscreen">⛶</button>' +
      '  </div>' +
      '</div>' +
      '<div class="mf-web-stage">' +
      '  <div id="mfWebStatus" class="mf-web-status" hidden></div>' +
      '  <video id="mfWebVideo" class="mf-web-video" controls playsinline webkit-playsinline x-webkit-airplay="allow"></video>' +
      '</div>' +
      '<div id="mfWebSubBar" class="mf-web-sub-bar" hidden>' +
      '  <span>Sub sync:</span>' +
      '  <button type="button" id="mfWebSubMinus" class="mf-web-btn">-0.5s</button>' +
      '  <span id="mfWebSubOffset">0.0s</span>' +
      '  <button type="button" id="mfWebSubPlus" class="mf-web-btn">+0.5s</button>' +
      '</div>';
    document.body.appendChild(root);

    const video = document.getElementById('mfWebVideo');
    const closeBtn = document.getElementById('mfWebCloseBtn');
    const prevBtn = document.getElementById('mfWebPrevBtn');
    const nextBtn = document.getElementById('mfWebNextBtn');
    const audioSel = document.getElementById('mfWebAudioSel');
    const qualitySel = document.getElementById('mfWebQualitySel');
    const subSel = document.getElementById('mfWebSubSel');
    const fsBtn = document.getElementById('mfWebFsBtn');
    const subMinus = document.getElementById('mfWebSubMinus');
    const subPlus = document.getElementById('mfWebSubPlus');
    const barEl = root.querySelector('.mf-web-bar');
    const subBarEl = document.getElementById('mfWebSubBar');
    const stageEl = root.querySelector('.mf-web-stage');

    let chromeHideTimer = null;
    let selectOpenCount = 0;

    function clearChromeHideTimer() {
      if (chromeHideTimer) {
        clearTimeout(chromeHideTimer);
        chromeHideTimer = null;
      }
    }

    function setChromeVisible(visible, autoHide) {
      clearChromeHideTimer();
      root.classList.toggle('mf-chrome-hidden', !visible);
      if (visible && autoHide && !video.paused && !video.ended && selectOpenCount === 0) {
        chromeHideTimer = setTimeout(() => {
          chromeHideTimer = null;
          if (root.hidden || video.paused || video.ended || selectOpenCount > 0) return;
          root.classList.add('mf-chrome-hidden');
        }, 3200);
      }
    }
    root._setChromeVisible = setChromeVisible;

    function wakeChrome() {
      setChromeVisible(true, true);
    }

    if (stageEl) {
      stageEl.addEventListener('pointerdown', wakeChrome, { passive: true });
      stageEl.addEventListener('mousemove', () => {
        if (!root.hidden) wakeChrome();
      }, { passive: true });
    }
    if (barEl) {
      barEl.addEventListener('pointerdown', wakeChrome, { passive: true });
    }
    if (subBarEl) {
      subBarEl.addEventListener('pointerdown', wakeChrome, { passive: true });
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
        try {
          if (document.fullscreenElement || document.webkitFullscreenElement) {
            if (document.exitFullscreen) document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          } else if (typeof video.webkitEnterFullscreen === 'function') {
            video.webkitEnterFullscreen();
          } else if (root.requestFullscreen) {
            root.requestFullscreen();
          } else if (root.webkitRequestFullscreen) {
            root.webkitRequestFullscreen();
          }
        } catch (_) {}
      });
    }

    let lastSaveTs = 0;
    function flushProgress(completed) {
      if (!playerState || !playerState.mediaKey) return;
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
      const now = Date.now();
      if (now - lastSaveTs >= 5000) {
        lastSaveTs = now;
        flushProgress(false);
      }
    });
    video.addEventListener('playing', () => setChromeVisible(true, true));
    video.addEventListener('play', () => setChromeVisible(true, true));
    video.addEventListener('pause', () => {
      flushProgress(false);
      setChromeVisible(true, false);
    });
    video.addEventListener('webkitendfullscreen', () => {
      flushProgress(false);
      setChromeVisible(true, true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushProgress(false);
    });
    window.addEventListener('pagehide', () => flushProgress(false));
    video.addEventListener('ended', () => {
      flushProgress(true);
      setChromeVisible(true, false);
      if (playerState && playerState.autoNext && playerState.hasNext) {
        triggerPlayerSwitch('nextEpisode', {});
      }
    });
    video.addEventListener('error', () => {
      setChromeVisible(true, false);
      handleVideoPlaybackError();
    });

    closeBtn.addEventListener('click', () => {
      clearChromeHideTimer();
      selectOpenCount = 0;
      flushProgress(false);
      revokeSubBlob();
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch (_) {}
      root.classList.remove('mf-chrome-hidden');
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
        const res = await fetch(sub.url);
        if (!res.ok) return;
        const raw = await res.text();
        const isVtt = /^\s*WEBVTT/i.test(raw);
        const vtt = (isVtt && offsetMs === 0)
          ? raw
          : (window.KinoGoParser ? window.KinoGoParser.convertSubtitlesToVtt(raw, offsetMs) : raw);
        activeSubBlobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
        trackSrc = activeSubBlobUrl;
      } catch (_) {
        return;
      }
    }
    if (!playerState || !trackSrc) return;
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = sub.label || 'Subtitles';
    track.srclang = sub.lang || 'en';
    track.default = true;
    track.src = trackSrc;
    video.appendChild(track);
    setTimeout(() => {
      try {
        if (video.textTracks && video.textTracks[0]) {
          video.textTracks[0].mode = 'showing';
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
    const cleanId = String(imdbId || '').trim().toLowerCase();
    if (!cleanId.startsWith('tt') || !window.KinoGoParser) return '';
    const digits = cleanId.slice(2);
    for (const base of DATAVEX_EMBEDS) {
      for (const cand of [digits, cleanId].filter(Boolean)) {
        try {
          const embedUrl = base + cand;
          const r = await fetch(embedUrl);
          if (!r.ok) continue;
          const parsed = window.KinoGoParser.parseKinoGoEmbedHtml(await r.text(), embedUrl);
          if (!parsed) continue;
          if (parsed.isSeries && Array.isArray(parsed.seasons)) {
            const sObj = parsed.seasons.find(s => String(s.season) === String(season)) || parsed.seasons[0];
            const eObj = sObj && Array.isArray(sObj.episodes)
              ? (sObj.episodes.find(e => String(e.episode) === String(episode)) || sObj.episodes[0])
              : null;
            if (eObj && eObj.hls) return eObj.hls;
          }
          if (parsed.hls) return parsed.hls;
        } catch (_) {}
      }
    }
    return '';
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
        const probe = await fetch(curClean, { method: 'GET' });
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
    showPlayerStatus('Loading...', false);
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
    const onMeta = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      if (st) st.hidden = true;
      selectSafariAudioTrack(video, resolved.audioIdx, resolved.audioName);
      applyResumeSeek();
      video.play().catch(() => {});
    };
    const onCanPlay = () => {
      video.removeEventListener('canplay', onCanPlay);
      if (st) st.hidden = true;
      selectSafariAudioTrack(video, resolved.audioIdx, resolved.audioName);
      applyResumeSeek();
    };
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('canplay', onCanPlay);
    video.src = resolved.url;
    applySubtitles();
    video.load();
    video.play().catch(() => {});
  }

  function syncPlayerControlsUi() {
    if (!playerState) return;
    const titleEl = document.getElementById('mfWebTitle');
    const prevBtn = document.getElementById('mfWebPrevBtn');
    const nextBtn = document.getElementById('mfWebNextBtn');
    const audioSel = document.getElementById('mfWebAudioSel');
    const qualitySel = document.getElementById('mfWebQualitySel');
    const subSel = document.getElementById('mfWebSubSel');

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
      } else {
        subSel.hidden = true;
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
    getAppVersion: function () { return '7.25.9'; },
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

      // Direct browser lookup via IMDb ID (Collaps embeds return Access-Control-Allow-Origin: *).
      const cleanId = String(imdbId || '').trim().toLowerCase();
      if (cleanId.startsWith('tt') && window.KinoGoParser) {
        const digits = cleanId.slice(2);
        for (const base of DATAVEX_EMBEDS) {
          for (const cand of [digits, cleanId].filter(Boolean)) {
            try {
              const embedUrl = base + cand;
              const r = await fetch(embedUrl);
              if (!r.ok) continue;
              const parsed = window.KinoGoParser.parseKinoGoEmbedHtml(await r.text(), embedUrl);
              if (parsed) {
                reply(reqId, true, JSON.stringify(parsed));
                return;
              }
            } catch (_) {}
          }
        }
      }
      reply(reqId, true, '{"found":false}');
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
        season: String(season || ''),
        episode: String(episode || ''),
        autoNext: Boolean(autoNext),
        triedUrls: new Set(),
        freshRefreshTried: false,
        activeRawUrl: ''
      };
      if (!playerState.streams.length) {
        playerState.streams = [{ quality: 'Auto', url: streamUrl, mp4Url: fallbackUrl }];
      }
      root.hidden = false;
      if (typeof root._setChromeVisible === 'function') root._setChromeVisible(true, true);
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
