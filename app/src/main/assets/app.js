(() => {
  const native = window.MovieFinderNative || null;
  const catalog = window.RezkaCatalog;
  const imdb = window.ImdbEngine;

  const SETTINGS_KEY = 'mf_settings_v1';
  const HISTORY_KEY = 'mf_search_history_v1';
  const CONTINUE_KEY = 'mf_continue_v1';

  const pendingRequests = new Map();
  let reqSeq = 1;
  let toastTimer = null;
  let isSeeking = false;
  let isSlidingVol = false;
  let activeTab = 'find';
  let lastSavedPosTick = 0;

  let lastCastState = {
    connected: false,
    deviceName: '',
    playerState: 'IDLE',
    positionSec: 0,
    durationSec: 0,
    volume: 0.5,
    muted: false,
    title: '',
    subtitle: '',
    posterUrl: '',
    streamUrl: '',
    tracks: [],
    activeTrackId: -1
  };

  let currentMovie = null;

  const els = {
    headerVersion: document.getElementById('headerVersion'),
    appVersion: document.getElementById('appVersion'),
    castHeaderBtn: document.getElementById('castHeaderBtn'),
    castHeaderLabel: document.getElementById('castHeaderLabel'),
    connectedBanner: document.getElementById('connectedBanner'),
    connectedBannerText: document.getElementById('connectedBannerText'),
    bannerDisconnectBtn: document.getElementById('bannerDisconnectBtn'),
    settingsButton: document.getElementById('settingsButton'),
    tabFind: document.getElementById('tabFind'),
    tabWeb: document.getElementById('tabWeb'),
    tabRemote: document.getElementById('tabRemote'),
    remoteLiveDot: document.getElementById('remoteLiveDot'),
    viewFind: document.getElementById('viewFind'),
    viewMovie: document.getElementById('viewMovie'),
    viewRemote: document.getElementById('viewRemote'),
    searchForm: document.getElementById('searchForm'),
    searchInput: document.getElementById('searchInput'),
    searchButton: document.getElementById('searchButton'),
    history: document.getElementById('history'),
    imdbPresets: document.getElementById('imdbPresets'),
    filterTypeBtn: document.getElementById('filterTypeBtn'),
    filterRatingBtn: document.getElementById('filterRatingBtn'),
    filterGenreBtn: document.getElementById('filterGenreBtn'),
    filterYearBtn: document.getElementById('filterYearBtn'),
    filterSortBtn: document.getElementById('filterSortBtn'),
    filterResetBtn: document.getElementById('filterResetBtn'),
    continueSection: document.getElementById('continueSection'),
    continueList: document.getElementById('continueList'),
    resultsTitle: document.getElementById('resultsTitle'),
    resultCount: document.getElementById('resultCount'),
    searchSummary: document.getElementById('searchSummary'),
    results: document.getElementById('results'),
    loadMoreBtn: document.getElementById('loadMoreBtn'),

    // Movie Details
    detailBackdrop: document.getElementById('detailBackdrop'),
    movieOpenWebBtn: document.getElementById('movieOpenWebBtn'),
    detailPoster: document.getElementById('detailPoster'),
    detailPosterPlaceholder: document.getElementById('detailPosterPlaceholder'),
    detailRating: document.getElementById('detailRating'),
    detailTitle: document.getElementById('detailTitle'),
    detailOrigTitle: document.getElementById('detailOrigTitle'),
    detailMeta: document.getElementById('detailMeta'),
    detailDesc: document.getElementById('detailDesc'),
    detailAwards: document.getElementById('detailAwards'),
    detailFacts: document.getElementById('detailFacts'),
    detailStatus: document.getElementById('detailStatus'),
    detailControls: document.getElementById('detailControls'),
    audioPickerBtn: document.getElementById('audioPickerBtn'),
    audioPickerVal: document.getElementById('audioPickerVal'),
    seasonPickerBtn: document.getElementById('seasonPickerBtn'),
    seasonPickerVal: document.getElementById('seasonPickerVal'),
    episodePickerBtn: document.getElementById('episodePickerBtn'),
    episodePickerVal: document.getElementById('episodePickerVal'),
    subPickerBtn: document.getElementById('subPickerBtn'),
    subPickerVal: document.getElementById('subPickerVal'),
    qualityChips: document.getElementById('qualityChips'),
    detailPlayBtn: document.getElementById('detailPlayBtn'),

    // Remote
    remoteEmptyState: document.getElementById('remoteEmptyState'),
    remoteEmptyTitle: document.getElementById('remoteEmptyTitle'),
    remoteEmptySub: document.getElementById('remoteEmptySub'),
    remoteActiveCard: document.getElementById('remoteActiveCard'),
    remotePoster: document.getElementById('remotePoster'),
    remotePosterPlaceholder: document.getElementById('remotePosterPlaceholder'),
    remoteStatePill: document.getElementById('remoteStatePill'),
    remoteTitle: document.getElementById('remoteTitle'),
    remoteSubtitle: document.getElementById('remoteSubtitle'),
    seekSlider: document.getElementById('seekSlider'),
    timeElapsed: document.getElementById('timeElapsed'),
    timeDuration: document.getElementById('timeDuration'),
    btnBack30: document.getElementById('btnBack30'),
    btnBack10: document.getElementById('btnBack10'),
    btnPlayPause: document.getElementById('btnPlayPause'),
    playPauseSvg: document.getElementById('playPauseSvg'),
    btnFwd10: document.getElementById('btnFwd10'),
    btnFwd30: document.getElementById('btnFwd30'),
    remoteEpisodeRow: document.getElementById('remoteEpisodeRow'),
    btnPrevEpisode: document.getElementById('btnPrevEpisode'),
    btnRemoteEpisodePicker: document.getElementById('btnRemoteEpisodePicker'),
    btnNextEpisode: document.getElementById('btnNextEpisode'),
    remoteOptionsRow: document.getElementById('remoteOptionsRow'),
    remoteQualityBtn: document.getElementById('remoteQualityBtn'),
    remoteQualityVal: document.getElementById('remoteQualityVal'),
    remoteAudioBtn: document.getElementById('remoteAudioBtn'),
    remoteAudioVal: document.getElementById('remoteAudioVal'),
    remoteSubBtn: document.getElementById('remoteSubBtn'),
    remoteSubVal: document.getElementById('remoteSubVal'),
    btnMute: document.getElementById('btnMute'),
    volumeSlider: document.getElementById('volumeSlider'),
    volumePct: document.getElementById('volumePct'),
    btnStopCast: document.getElementById('btnStopCast'),
    btnOpenMovieFromRemote: document.getElementById('btnOpenMovieFromRemote'),

    // Mini player, Bottom Sheet & Settings
    miniPlayer: document.getElementById('miniPlayer'),
    miniPlayerInfo: document.getElementById('miniPlayerInfo'),
    miniTitle: document.getElementById('miniTitle'),
    miniMeta: document.getElementById('miniMeta'),
    miniPlayPause: document.getElementById('miniPlayPause'),
    sheetBackdrop: document.getElementById('sheetBackdrop'),
    sheetTitle: document.getElementById('sheetTitle'),
    sheetCloseBtn: document.getElementById('sheetCloseBtn'),
    sheetList: document.getElementById('sheetList'),
    settingsDialog: document.getElementById('settingsDialog'),
    mirrorInput: document.getElementById('mirrorInput'),
    useProxyCheck: document.getElementById('useProxyCheck'),
    customSiteInput: document.getElementById('customSiteInput'),
    openCustomSiteBtn: document.getElementById('openCustomSiteBtn'),
    saveSettings: document.getElementById('saveSettings'),
    toast: document.getElementById('toast')
  };

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return {
        mirror: catalog.normalizeMirror(saved.mirror || catalog.DEFAULT_MIRROR),
        useProxy: saved.useProxy !== false
      };
    } catch (_) {
      return { mirror: catalog.DEFAULT_MIRROR, useProxy: true };
    }
  }

  let settings = loadSettings();

  function saveSettings(next) {
    settings = {
      mirror: catalog.normalizeMirror(next.mirror),
      useProxy: next.useProxy !== false
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    if (native && native.setUseProxy) native.setUseProxy(settings.useProxy);
  }

  function createSvgPathIcon(pathD, size) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'currentColor');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    return svg;
  }

  function showToast(msg) {
    if (!msg) return;
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3000);
  }

  // ---- CUSTOM BOTTOM SHEET PICKER ----

  function openSheet(title, options, currentValue, onSelect) {
    els.sheetTitle.textContent = title;
    els.sheetList.textContent = '';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = String(opt.value) === String(currentValue);
      btn.className = 'sheet-option' + (isSelected ? ' active' : '');
      const lbl = document.createElement('span');
      lbl.textContent = opt.label;
      btn.appendChild(lbl);
      if (isSelected) {
        const chk = document.createElement('span');
        chk.className = 'sheet-check';
        chk.textContent = '✓';
        btn.appendChild(chk);
      }
      btn.addEventListener('click', () => {
        closeSheet();
        onSelect(opt.value, opt);
      });
      els.sheetList.appendChild(btn);
    }
    els.sheetBackdrop.hidden = false;
  }

  function closeSheet() {
    els.sheetBackdrop.hidden = true;
  }

  els.sheetCloseBtn.addEventListener('click', closeSheet);
  els.sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === els.sheetBackdrop) closeSheet();
  });

  // ---- NATIVE BRIDGE ----

  function callNativeAsync(fn) {
    return new Promise((resolve, reject) => {
      const id = 'r' + (reqSeq++);
      pendingRequests.set(id, { resolve, reject });
      fn(id);
    });
  }

  function nativeFetchText(url) {
    if (native && native.fetchText) {
      return callNativeAsync(id => native.fetchText(id, url));
    }
    return fetch(url).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    });
  }

  window.__nativeReply = (id, ok, payload) => {
    const p = pendingRequests.get(id);
    if (!p) return;
    pendingRequests.delete(id);
    if (ok) p.resolve(payload);
    else p.reject(new Error(payload || 'Request failed'));
  };

  window.__onCastState = (state) => {
    if (!state || typeof state !== 'object') return;
    lastCastState = state;
    renderCastState(state);
    if (state.connected && state.streamUrl && state.positionSec > 5) {
      const now = Date.now();
      if (now - lastSavedPosTick > 5000) {
        lastSavedPosTick = now;
        const mKey = getCurrentMediaKey() || state.streamUrl;
        if (native && native.saveProgress) native.saveProgress(mKey, state.positionSec, state.durationSec);
        updateContinuePosition(state.streamUrl, mKey, state.positionSec, state.durationSec);
      }
    }
  };

  window.__onCastEvent = (type, message) => {
    showToast(message);
    if (type === 'casting') switchTab('remote');
  };

  window.__openRemoteTab = () => switchTab('remote');

  window.__handleBack = () => {
    if (!els.sheetBackdrop.hidden) {
      closeSheet();
      return true;
    }
    if (els.settingsDialog.open) {
      els.settingsDialog.close();
      return true;
    }
    if (activeTab === 'movie' || activeTab === 'remote') {
      switchTab('find');
      return true;
    }
    return false;
  };

  // Called when PhonePlayerActivity triggers Cast to TV or Prev/Next episode
  window.__phonePlayerAction = (action, payloadJson) => {
    try {
      const payload = JSON.parse(payloadJson || '{}');
      if (payload.positionSec > 3 && payload.mediaKey) {
        updateContinuePosition('', payload.mediaKey, payload.positionSec, payload.durationSec || 0);
      }
      if (currentMovie && typeof payload.subtitleIndex === 'number' && payload.subtitleIndex >= -1) {
        currentMovie.selectedSubtitleIndex = payload.subtitleIndex;
        renderMovieControls();
      }
      if (action === 'castFromPhone') {
        castCurrentMovie(payload.positionSec || 0);
      } else if (action === 'switchQuality' && currentMovie) {
        currentMovie.selectedQualityIndex = Number(payload.index) || 0;
        renderMovieControls();
        launchCurrentMovieOnPhone(payload.positionSec || 0);
      } else if (action === 'switchAudio' && currentMovie && payload.translatorId) {
        currentMovie.selectedTranslatorId = String(payload.translatorId);
        showToast('Switching audio track...');
        refreshStreamsForSelection('phoneResume', payload.positionSec || 0);
      } else if (action === 'prevEpisode' && currentMovie && currentMovie.isSeries) {
        stepEpisode(-1, 'phone');
      } else if (action === 'nextEpisode' && currentMovie && currentMovie.isSeries) {
        stepEpisode(1, 'phone');
      }
    } catch (_) {}
  };

  window.__recordWatch = (record) => {
    if (!record || !record.title) return;
    const prev = loadContinueList();
    const mKey = record.mediaKey || record.pageUrl || record.streamUrl || '';
    const existing = prev.find(item => (item.mediaKey && item.mediaKey === mKey) || item.pageUrl === record.pageUrl);
    const list = prev.filter(item => !((item.mediaKey && item.mediaKey === mKey) || item.pageUrl === record.pageUrl || item.streamUrl === record.streamUrl));
    list.unshift({
      mediaKey: mKey,
      imdbId: record.imdbId || (existing ? existing.imdbId || '' : ''),
      title: record.title,
      pageUrl: record.pageUrl || '',
      streamUrl: record.streamUrl || '',
      posterUrl: record.posterUrl || '',
      quality: record.quality || '',
      referer: record.referer || '',
      mimeType: record.mimeType || 'application/x-mpegurl',
      isSeries: Boolean(record.isSeries),
      season: record.season || '',
      episode: record.episode || '',
      translatorId: record.translatorId || '',
      positionSec: existing ? (existing.positionSec || 0) : 0,
      durationSec: existing ? (existing.durationSec || 0) : 0,
      updatedAt: Date.now()
    });
    localStorage.setItem(CONTINUE_KEY, JSON.stringify(list.slice(0, 10)));
    renderContinueList();
  };

  function loadContinueList() {
    try { return JSON.parse(localStorage.getItem(CONTINUE_KEY) || '[]'); }
    catch (_) { return []; }
  }

  function updateContinuePosition(streamUrl, mediaKey, positionSec, durationSec) {
    const list = loadContinueList();
    let changed = false;
    for (const item of list) {
      if ((mediaKey && item.mediaKey === mediaKey) || (streamUrl && item.streamUrl === streamUrl) || (mediaKey && item.pageUrl === mediaKey)) {
        item.positionSec = Math.floor(positionSec);
        if (durationSec > 0) item.durationSec = Math.floor(durationSec);
        item.updatedAt = Date.now();
        changed = true;
        break;
      }
    }
    if (changed) {
      localStorage.setItem(CONTINUE_KEY, JSON.stringify(list));
      renderContinueList();
    }
  }

  function getCurrentMediaKey() {
    if (!currentMovie || !currentMovie.url) return '';
    if (currentMovie.isSeries && currentMovie.selectedSeason && currentMovie.selectedEpisode) {
      return currentMovie.url + '#S' + currentMovie.selectedSeason + 'E' + currentMovie.selectedEpisode;
    }
    return currentMovie.url;
  }

  function getSavedResumeSec(mediaKey) {
    if (!mediaKey) return 0;
    if (native && native.getSavedProgress) {
      const p = Number(native.getSavedProgress(mediaKey)) || 0;
      if (p > 3) return p;
    }
    const found = loadContinueList().find(item => item.mediaKey === mediaKey || item.pageUrl === mediaKey);
    return found && found.positionSec > 3 ? found.positionSec : 0;
  }

  function renderContinueList() {
    const list = loadContinueList().slice(0, 10);
    els.continueList.textContent = '';
    els.continueSection.hidden = list.length === 0;
    for (const item of list) {
      const mKey = item.mediaKey || item.pageUrl || item.streamUrl;
      const savedPos = Math.max(item.positionSec || 0, getSavedResumeSec(mKey));
      const dur = item.durationSec || 0;
      const pct = dur > 0 ? Math.min(100, Math.max(4, Math.round((savedPos / dur) * 100))) : (savedPos > 5 ? 18 : 0);

      const card = document.createElement('article');
      card.className = 'cw-card';

      const wrap = document.createElement('div');
      wrap.className = 'cw-poster-wrap';

      if (item.posterUrl) {
        const img = document.createElement('img');
        img.className = 'cw-poster';
        img.src = item.posterUrl;
        img.alt = '';
        img.loading = 'lazy';
        wrap.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'cw-poster-fallback';
        ph.textContent = '▶';
        wrap.appendChild(ph);
      }

      const scrim = document.createElement('div');
      scrim.className = 'cw-scrim';
      wrap.appendChild(scrim);

      const playBadge = document.createElement('button');
      playBadge.type = 'button';
      playBadge.className = 'cw-play-badge';
      playBadge.setAttribute('aria-label', 'Play ' + item.title);
      playBadge.appendChild(createSvgPathIcon('M8 5v14l11-7z', 22));
      wrap.appendChild(playBadge);

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'cw-more-btn';
      moreBtn.setAttribute('aria-label', 'Options');
      moreBtn.textContent = '⋮';
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const opts = [
          { value: 'details', label: 'Open movie details & audio/subtitles' },
          { value: 'remove', label: 'Remove from Continue Watching' }
        ];
        openSheet(item.title, opts, '', (val) => {
          if (val === 'details' && item.pageUrl) {
            openMovieDetails({ title: item.title, url: item.pageUrl, posterUrl: item.posterUrl, meta: '' });
          } else if (val === 'remove') {
            const next = loadContinueList().filter(x => (x.mediaKey || x.pageUrl || x.streamUrl) !== mKey);
            localStorage.setItem(CONTINUE_KEY, JSON.stringify(next));
            if (native && native.saveProgress) native.saveProgress(mKey, 0, 0);
            renderContinueList();
          }
        });
      });
      wrap.appendChild(moreBtn);

      if (savedPos > 5) {
        const timeChip = document.createElement('span');
        timeChip.className = 'cw-time-chip';
        timeChip.textContent = catalog.formatTime(savedPos);
        wrap.appendChild(timeChip);
      }

      if (pct > 0) {
        const track = document.createElement('div');
        track.className = 'cw-progress-track';
        const fill = document.createElement('div');
        fill.className = 'cw-progress-fill';
        fill.style.width = pct + '%';
        track.appendChild(fill);
        wrap.appendChild(track);
      }

      const handleResumeClick = (e) => {
        if (e) e.stopPropagation();
        const ageMs = Date.now() - (Number(item.updatedAt) || 0);
        const isStale = !item.streamUrl || ageMs > 20 * 60 * 1000;
        if (isStale && item.pageUrl) {
          showToast('Refreshing stream for ' + item.title + '...');
          openMovieDetails({
            imdbId: item.imdbId || '',
            title: item.title,
            url: item.pageUrl,
            posterUrl: item.posterUrl,
            type: item.isSeries ? 'series' : 'movie',
            savedSeason: item.season || '',
            savedEpisode: item.episode || '',
            savedTranslatorId: item.translatorId || '',
            meta: '',
            autoPlay: true,
            resumeSec: savedPos
          });
          return;
        }
        if (!item.streamUrl) {
          if (item.pageUrl) openMovieDetails({ title: item.title, url: item.pageUrl, posterUrl: item.posterUrl, meta: '' });
          return;
        }
        showToast(savedPos > 5 ? ('Resuming ' + item.title + ' at ' + catalog.formatTime(savedPos)) : ('Playing ' + item.title));
        if (lastCastState.connected && native && native.castDirect) {
          native.castDirect(
            item.streamUrl, item.title, item.quality || '', item.posterUrl || '',
            item.mimeType || 'application/x-mpegurl', item.referer || '', savedPos
          );
          switchTab('remote');
        } else if (native && native.playOnPhoneFull) {
          native.playOnPhoneFull(
            item.streamUrl, item.title, item.referer || '', savedPos, '[]', 0, '[]', '', '[]', -1, false, false, mKey
          );
        } else if (native && native.playOnPhone) {
          native.playOnPhone(item.streamUrl, item.title, item.referer || '', savedPos);
        }
      };

      playBadge.addEventListener('click', handleResumeClick);
      wrap.addEventListener('click', handleResumeClick);

      card.appendChild(wrap);

      const title = document.createElement('h3');
      title.className = 'cw-title';
      title.textContent = item.title;
      card.appendChild(title);

      els.continueList.appendChild(card);
    }
  }

  function loadHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); }
    catch (_) { return []; }
  }

  function pushHistory(query) {
    const q = query.trim();
    if (!q || /^https?:\/\//i.test(q)) return;
    const list = [q, ...loadHistory().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    renderHistory();
  }

  function renderHistory() {
    const list = loadHistory();
    els.history.textContent = '';
    els.history.hidden = list.length === 0;
    for (const q of list) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = q;
      btn.addEventListener('click', () => {
        els.searchInput.value = q;
        runSearch(q);
      });
      els.history.appendChild(btn);
    }
    if (list.length > 0) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'chip clear-chip';
      clear.textContent = 'Clear';
      clear.addEventListener('click', () => {
        localStorage.removeItem(HISTORY_KEY);
        renderHistory();
      });
      els.history.appendChild(clear);
    }
  }

  function switchTab(tab) {
    if (tab === 'web') {
      openInWebOverlay(settings.mirror + '/', '', '');
      return;
    }
    activeTab = tab;
    els.tabFind.setAttribute('aria-selected', String(tab === 'find' || tab === 'movie'));
    els.tabWeb.setAttribute('aria-selected', 'false');
    els.tabRemote.setAttribute('aria-selected', String(tab === 'remote'));
    els.viewFind.hidden = tab !== 'find';
    els.viewMovie.hidden = tab !== 'movie';
    els.viewRemote.hidden = tab !== 'remote';
    if (tab === 'remote') syncRemoteMovieControls();
    updateMiniPlayerVisibility();
  }

  function openInWebOverlay(url, title, posterUrl) {
    if (native && native.openWebPage) native.openWebPage(url, title || '', posterUrl || '');
    else window.open(url, '_blank');
  }

  // ---- NATIVE MOVIE DETAILS ----

  async function openMovieDetails(item) {
    currentMovie = {
      id: item.id || '',
      imdbId: item.imdbId || '',
      url: item.url || '',
      title: item.title || 'Loading...',
      origTitle: '',
      posterUrl: item.posterUrl || '',
      backdropUrl: item.backdropUrl || item.posterUrl || '',
      meta: item.meta || [item.yearText, Array.isArray(item.genres) ? item.genres.slice(0, 3).join(', ') : ''].filter(Boolean).join(' · '),
      rating: item.ratingText ? ('IMDb ★ ' + item.ratingText) : '',
      description: item.description || '',
      awards: '',
      director: '',
      writer: '',
      cast: '',
      country: '',
      runtime: '',
      budget: '',
      revenue: '',
      isSeries: item.type === 'series' || item.kind === 'Series',
      translators: [],
      selectedTranslatorId: '',
      seasons: [],
      episodes: [],
      selectedSeason: '',
      selectedEpisode: '',
      streams: [],
      selectedQualityIndex: 0,
      subtitles: [],
      selectedSubtitleIndex: -1
    };

    renderMovieHeader();
    els.detailDesc.classList.remove('expanded');
    els.detailControls.hidden = true;
    els.detailStatus.textContent = item.url
      ? 'Loading audio tracks, resolutions & subtitles...'
      : 'Finding streams for "' + currentMovie.title + '"...';
    switchTab('movie');
    window.scrollTo(0, 0);

    // Fetch rich IMDb metadata (director, writer, cast, awards, runtime, country) + Wikidata (budget, box office) in parallel
    if (currentMovie.imdbId) {
      enrichMovieMetadata(currentMovie);
    }

    // If opened from IMDb (no rezka.ag URL yet), resolve on rezka.ag automatically
    if (!currentMovie.url) {
      const resolvedUrl = await resolveOnRezka(item.title, item.year, item.type);
      if (!resolvedUrl) {
        els.detailStatus.textContent = 'Could not auto-match on rezka.ag. Tap "Open on website" or search in Russian.';
        currentMovie.url = catalog.buildSearchUrl(settings.mirror, item.title);
        return;
      }
      currentMovie.url = resolvedUrl;
      els.detailStatus.textContent = 'Loading audio tracks, resolutions & subtitles...';
    }

    if (!native || !native.loadRezkaMovie) {
      openInWebOverlay(currentMovie.url, currentMovie.title, currentMovie.posterUrl);
      return;
    }

    try {
      const rawJson = await callNativeAsync(id => native.loadRezkaMovie(id, currentMovie.url));
      const data = JSON.parse(rawJson);

      currentMovie.id = data.id || currentMovie.id;
      currentMovie.url = data.url || currentMovie.url;
      // Preserve HD IMDb poster/backdrop & IMDb rating if already present
      if (!currentMovie.title || currentMovie.title === 'Loading...') currentMovie.title = data.title || currentMovie.title;
      currentMovie.origTitle = data.origTitle || (data.title && data.title !== currentMovie.title ? data.title : '');
      if (!currentMovie.posterUrl) currentMovie.posterUrl = data.posterUrl || '';
      if (!currentMovie.backdropUrl) currentMovie.backdropUrl = currentMovie.posterUrl;
      if (!currentMovie.rating) currentMovie.rating = data.rating || '';
      if (!currentMovie.meta) currentMovie.meta = data.meta || '';
      if (!currentMovie.description) currentMovie.description = data.description || '';
      currentMovie.isSeries = Boolean(data.isSeries);
      currentMovie.translators = Array.isArray(data.translators) ? data.translators : [];
      currentMovie.seasons = Array.isArray(data.seasons) ? data.seasons : [];
      currentMovie.episodes = Array.isArray(data.episodes) ? data.episodes : [];

      const activeTrans = (item.savedTranslatorId && currentMovie.translators.find(t => String(t.id) === String(item.savedTranslatorId)))
        || currentMovie.translators.find(t => t.active) || currentMovie.translators[0];
      currentMovie.selectedTranslatorId = activeTrans ? activeTrans.id : '';

      const activeSeason = (item.savedSeason && currentMovie.seasons.find(s => String(s.id) === String(item.savedSeason)))
        || currentMovie.seasons.find(s => s.active) || currentMovie.seasons[0];
      currentMovie.selectedSeason = activeSeason ? activeSeason.id : '';

      const seasonEps = getEpisodesForSeason(currentMovie.selectedSeason);
      const activeEp = (item.savedEpisode && seasonEps.find(e => String(e.episode) === String(item.savedEpisode)))
        || seasonEps.find(e => e.active) || seasonEps[0];
      currentMovie.selectedEpisode = activeEp ? activeEp.episode : '';

      currentMovie.streams = catalog.parseStreamsString(data.rawStreams || '');
      currentMovie.subtitles = catalog.parseSubtitlesString(data.rawSubtitles || '');
      currentMovie.selectedQualityIndex = 0;
      currentMovie.selectedSubtitleIndex = -1;

      renderMovieHeader();
      const needRestoreSelection = Boolean(item.savedTranslatorId || item.savedSeason || item.savedEpisode);
      if ((currentMovie.streams.length === 0 || needRestoreSelection) && currentMovie.id && currentMovie.selectedTranslatorId) {
        await refreshStreamsForSelection(item.autoPlay ? (lastCastState.connected ? 'recast' : 'phoneResume') : null, item.resumeSec || 0);
      } else {
        renderMovieControls();
        syncRemoteMovieControls();
        if (item.autoPlay && currentMovie.streams.length > 0) {
          if (lastCastState.connected) castCurrentMovie(item.resumeSec || 0);
          else launchCurrentMovieOnPhone(item.resumeSec || 0);
        }
      }
    } catch (err) {
      els.detailStatus.textContent = 'Could not load streams (' + err.message + '). Tap "Open on website" below.';
    }
  }

  async function enrichMovieMetadata(movieRef) {
    const imdbId = movieRef.imdbId;
    if (!imdbId) return;
    const type = movieRef.isSeries ? 'series' : 'movie';

    // 1. Cinemeta full meta (director, writer, cast, awards, runtime, country, full plot)
    const metaUrl = imdb.buildMetaUrl(type, imdbId);
    if (metaUrl) {
      fetchJsonSafe(metaUrl).then((res) => {
        if (!res || !res.meta || currentMovie !== movieRef) return;
        const m = res.meta;
        if (m.description) movieRef.description = m.description;
        if (m.awards) movieRef.awards = String(m.awards).trim();
        if (Array.isArray(m.director) && m.director.length) movieRef.director = m.director.join(', ');
        if (Array.isArray(m.writer) && m.writer.length) movieRef.writer = m.writer.slice(0, 3).join(', ');
        if (Array.isArray(m.cast) && m.cast.length) movieRef.cast = m.cast.slice(0, 6).join(', ');
        if (m.country) movieRef.country = String(m.country);
        if (m.runtime) movieRef.runtime = String(m.runtime);
        if (m.imdbRating && !movieRef.rating) movieRef.rating = 'IMDb ★ ' + m.imdbRating;
        if (m.background && !movieRef.backdropUrl) movieRef.backdropUrl = m.background;
        const metaParts = [m.releaseInfo || m.year, m.runtime, Array.isArray(m.genres) ? m.genres.slice(0, 3).join(', ') : ''].filter(Boolean);
        if (metaParts.length) movieRef.meta = metaParts.join(' · ');
        renderMovieHeader();
      }).catch(() => {});
    }

    // 2. Wikidata budget & box office (for movies)
    const wdUrl = imdb.buildWikidataFinanceUrl(imdbId);
    if (wdUrl && !movieRef.isSeries) {
      fetchJsonSafe(wdUrl).then((res) => {
        if (!res || !res.results || !Array.isArray(res.results.bindings) || !res.results.bindings.length || currentMovie !== movieRef) return;
        const row = res.results.bindings[0];
        if (row.budget && row.budget.value) movieRef.budget = imdb.formatMoney(row.budget.value);
        if (row.boxOffice && row.boxOffice.value) movieRef.revenue = imdb.formatMoney(row.boxOffice.value);
        renderMovieHeader();
      }).catch(() => {});
    }
  }

  async function resolveOnRezka(title, year, type) {
    const queries = year ? [title + ' ' + year, title] : [title];
    for (const q of queries) {
      try {
        const html = await nativeFetchText(catalog.buildSearchUrl(settings.mirror, q));
        if (catalog.isBotChallenge(html)) continue;
        const hits = catalog.parseRezkaListing(html, settings.mirror);
        const match = imdb.pickBestRezkaMatch(hits, title, year, type);
        if (match && match.url) return match.url;
      } catch (_) {}
    }
    return '';
  }

  function getEpisodesForSeason(seasonId) {
    if (!currentMovie) return [];
    const list = currentMovie.episodes || [];
    if (!seasonId) return list;
    const filtered = list.filter(e => String(e.season) === String(seasonId));
    return filtered.length > 0 ? filtered : list;
  }

  function getSelectedTranslator() {
    if (!currentMovie) return null;
    return currentMovie.translators.find(t => String(t.id) === String(currentMovie.selectedTranslatorId))
      || currentMovie.translators[0] || null;
  }

  async function refreshStreamsForSelection(afterMode, resumeAtSec) {
    if (!currentMovie || !native || !native.fetchRezkaStreams) return;
    const tr = getSelectedTranslator();
    if (!currentMovie.id || !tr) return;

    els.detailStatus.textContent = 'Loading streams...';
    els.detailPlayBtn.disabled = true;

    try {
      const raw = await callNativeAsync(id => native.fetchRezkaStreams(
        id,
        String(currentMovie.id),
        String(tr.id),
        Boolean(currentMovie.isSeries),
        String(currentMovie.selectedSeason || '1'),
        String(currentMovie.selectedEpisode || '1'),
        String(tr.camrip || '0'),
        String(tr.ads || '0'),
        String(tr.director || '0')
      ));
      const res = JSON.parse(raw);
      if (Array.isArray(res.seasons) && res.seasons.length > 0) {
        currentMovie.seasons = res.seasons;
        const activeS = res.seasons.find(s => String(s.id) === String(currentMovie.selectedSeason))
          || res.seasons.find(s => s.active) || res.seasons[0];
        if (activeS) currentMovie.selectedSeason = activeS.id;
      }
      if (Array.isArray(res.episodes) && res.episodes.length > 0) {
        currentMovie.episodes = res.episodes;
        const eps = getEpisodesForSeason(currentMovie.selectedSeason);
        const keep = eps.find(e => String(e.episode) === String(currentMovie.selectedEpisode))
          || eps.find(e => e.active) || eps[0];
        if (keep) currentMovie.selectedEpisode = keep.episode;
      }

      const prevQuality = currentMovie.streams[currentMovie.selectedQualityIndex]?.quality || '';
      currentMovie.streams = catalog.parseStreamsString(res.rawStreams || '');
      currentMovie.subtitles = catalog.parseSubtitlesString(res.rawSubtitles || '');

      const matchIdx = prevQuality ? currentMovie.streams.findIndex(s => s.quality === prevQuality) : -1;
      currentMovie.selectedQualityIndex = matchIdx >= 0 ? matchIdx : 0;
      if (currentMovie.selectedSubtitleIndex >= currentMovie.subtitles.length) {
        currentMovie.selectedSubtitleIndex = -1;
      }

      renderMovieControls();
      syncRemoteMovieControls();

      if (afterMode === 'recast' && currentMovie.streams.length > 0) {
        castCurrentMovie(lastCastState.positionSec || 0);
      } else if (afterMode === 'castFresh' && currentMovie.streams.length > 0) {
        castCurrentMovie(0);
      } else if (afterMode === 'phoneFresh' && currentMovie.streams.length > 0) {
        launchCurrentMovieOnPhone(0);
      } else if (afterMode === 'phoneResume' && currentMovie.streams.length > 0) {
        launchCurrentMovieOnPhone(resumeAtSec || 0);
      }
    } catch (err) {
      els.detailStatus.textContent = 'Failed to load streams: ' + err.message;
      showToast('Could not load stream: ' + err.message);
    } finally {
      els.detailPlayBtn.disabled = false;
    }
  }

  function renderMovieHeader() {
    if (!currentMovie) return;
    els.detailTitle.textContent = currentMovie.title || 'Movie';
    els.detailOrigTitle.textContent = currentMovie.origTitle || '';
    els.detailOrigTitle.hidden = !currentMovie.origTitle;
    els.detailRating.textContent = currentMovie.rating || '';
    els.detailRating.hidden = !currentMovie.rating;
    els.detailMeta.textContent = currentMovie.meta || '';
    els.detailDesc.textContent = currentMovie.description || '';
    els.detailDesc.hidden = !currentMovie.description;

    // Awards ribbon
    if (currentMovie.awards) {
      els.detailAwards.textContent = '🏆 ' + currentMovie.awards;
      els.detailAwards.hidden = false;
    } else {
      els.detailAwards.hidden = true;
    }

    // Rich facts grid (Director, Writer, Cast, Country, Budget, Box Office)
    const facts = [];
    if (currentMovie.director) facts.push({ label: 'Director', value: currentMovie.director, wide: false });
    if (currentMovie.country) facts.push({ label: 'Country', value: currentMovie.country, wide: false });
    if (currentMovie.budget) facts.push({ label: 'Budget', value: currentMovie.budget, wide: false });
    if (currentMovie.revenue) facts.push({ label: 'Box Office', value: currentMovie.revenue, wide: false });
    if (currentMovie.writer && currentMovie.writer !== currentMovie.director) {
      facts.push({ label: 'Writer', value: currentMovie.writer, wide: true });
    }
    if (currentMovie.cast) facts.push({ label: 'Cast', value: currentMovie.cast, wide: true });

    els.detailFacts.textContent = '';
    els.detailFacts.hidden = facts.length === 0;
    for (const f of facts) {
      const cell = document.createElement('div');
      cell.className = 'fact-cell' + (f.wide ? ' wide' : '');
      const lbl = document.createElement('span');
      lbl.className = 'fact-label';
      lbl.textContent = f.label;
      const val = document.createElement('span');
      val.className = 'fact-val';
      val.textContent = f.value;
      cell.appendChild(lbl);
      cell.appendChild(val);
      els.detailFacts.appendChild(cell);
    }
    if (currentMovie.posterUrl) {
      els.detailPoster.src = currentMovie.posterUrl;
      els.detailPoster.hidden = false;
      els.detailPosterPlaceholder.hidden = true;
      const bg = currentMovie.backdropUrl || currentMovie.posterUrl;
      els.detailBackdrop.style.backgroundImage = 'url("' + bg.replace(/"/g, '') + '")';
    } else {
      els.detailPoster.hidden = true;
      els.detailPosterPlaceholder.hidden = false;
      els.detailBackdrop.style.backgroundImage = 'none';
    }
  }

  function renderMovieControls() {
    if (!currentMovie) return;

    // Audio picker pill
    if (currentMovie.translators.length > 1) {
      const tr = getSelectedTranslator();
      els.audioPickerBtn.hidden = false;
      els.audioPickerVal.textContent = tr ? tr.name : 'Default';
    } else {
      els.audioPickerBtn.hidden = true;
    }

    // Series season & episode picker pills
    if (currentMovie.isSeries && (currentMovie.seasons.length > 0 || currentMovie.episodes.length > 0)) {
      const sObj = currentMovie.seasons.find(s => String(s.id) === String(currentMovie.selectedSeason));
      const eps = getEpisodesForSeason(currentMovie.selectedSeason);
      const eObj = eps.find(e => String(e.episode) === String(currentMovie.selectedEpisode));
      els.seasonPickerBtn.hidden = currentMovie.seasons.length === 0;
      els.seasonPickerVal.textContent = sObj ? sObj.name : ('Season ' + currentMovie.selectedSeason);
      els.episodePickerBtn.hidden = eps.length === 0;
      els.episodePickerVal.textContent = eObj ? eObj.name : ('Episode ' + currentMovie.selectedEpisode);
    } else {
      els.seasonPickerBtn.hidden = true;
      els.episodePickerBtn.hidden = true;
    }

    // Subtitles picker pill
    if (currentMovie.subtitles.length > 0) {
      els.subPickerBtn.hidden = false;
      const sub = currentMovie.selectedSubtitleIndex >= 0
        ? currentMovie.subtitles[currentMovie.selectedSubtitleIndex] : null;
      els.subPickerVal.textContent = sub ? sub.label : 'Off';
    } else {
      els.subPickerBtn.hidden = true;
    }

    // Resolution chips
    els.qualityChips.textContent = '';
    for (let i = 0; i < currentMovie.streams.length; i++) {
      const s = currentMovie.streams[i];
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = s.quality;
      chip.setAttribute('aria-pressed', String(i === currentMovie.selectedQualityIndex));
      chip.addEventListener('click', () => {
        currentMovie.selectedQualityIndex = i;
        renderMovieControls();
      });
      els.qualityChips.appendChild(chip);
    }

    if (currentMovie.streams.length > 0) {
      const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
      const tvConnected = Boolean(lastCastState.connected);
      const tvName = lastCastState.deviceName || 'TV';
      const savedSec = getSavedResumeSec(getCurrentMediaKey());
      const verb = savedSec > 5 ? ('Resume ' + catalog.formatTime(savedSec)) : 'Play';
      els.detailControls.hidden = false;
      els.detailPlayBtn.textContent = tvConnected
        ? ('▶ ' + verb + ' on ' + tvName)
        : ('▶ ' + verb + ' · ' + chosen.quality);
      els.detailPlayBtn.disabled = false;
      els.detailStatus.textContent = (tvConnected ? ('Output: ' + tvName) : 'Output: This phone')
        + ' · ' + chosen.quality
        + (currentMovie.subtitles.length > 0 ? (' · ' + currentMovie.subtitles.length + ' subtitle(s)') : '');
    } else {
      els.detailControls.hidden = false;
      els.detailPlayBtn.disabled = true;
      els.detailStatus.textContent = 'No direct stream found. Tap "Open website" above.';
    }
  }

  function buildDisplayTitle() {
    if (!currentMovie) return 'Movie';
    if (currentMovie.isSeries && currentMovie.selectedSeason && currentMovie.selectedEpisode) {
      return currentMovie.title + ' · S' + currentMovie.selectedSeason + 'E' + currentMovie.selectedEpisode;
    }
    return currentMovie.title;
  }

  function castCurrentMovie(resumeSec) {
    if (!currentMovie || currentMovie.streams.length === 0) return;
    const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
    const tr = getSelectedTranslator();
    const displayTitle = buildDisplayTitle();
    const mKey = getCurrentMediaKey();
    const startSec = resumeSec > 0 ? resumeSec : getSavedResumeSec(mKey);
    const subParts = [chosen.quality];
    if (tr && tr.name && tr.name !== 'Default') subParts.push(tr.name);
    const subtitleLine = subParts.join(' · ');

    window.__recordWatch({
      mediaKey: mKey,
      imdbId: currentMovie.imdbId || '',
      title: displayTitle,
      pageUrl: currentMovie.url,
      streamUrl: chosen.url,
      posterUrl: currentMovie.posterUrl,
      quality: chosen.quality,
      referer: currentMovie.url,
      mimeType: chosen.mimeType,
      isSeries: Boolean(currentMovie.isSeries),
      season: currentMovie.selectedSeason || '',
      episode: currentMovie.selectedEpisode || '',
      translatorId: currentMovie.selectedTranslatorId || ''
    });

    if (native && native.castWithSubtitles) {
      native.castWithSubtitles(
        chosen.url, displayTitle, subtitleLine, currentMovie.posterUrl || '',
        chosen.mimeType, currentMovie.url,
        JSON.stringify(currentMovie.subtitles || []),
        currentMovie.selectedSubtitleIndex,
        Number(startSec) || 0
      );
      syncRemoteMovieControls();
      switchTab('remote');
    }
  }

  function launchCurrentMovieOnPhone(resumeSec) {
    if (!currentMovie || currentMovie.streams.length === 0) return;
    const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
    const displayTitle = buildDisplayTitle();
    const mKey = getCurrentMediaKey();
    const startSec = resumeSec > 0 ? resumeSec : getSavedResumeSec(mKey);
    const eps = currentMovie.isSeries ? getEpisodesForSeason(currentMovie.selectedSeason) : [];
    const curIdx = eps.findIndex(e => String(e.episode) === String(currentMovie.selectedEpisode));
    const hasPrev = currentMovie.isSeries && curIdx > 0;
    const hasNext = currentMovie.isSeries && curIdx >= 0 && curIdx + 1 < eps.length;

    window.__recordWatch({
      mediaKey: mKey,
      imdbId: currentMovie.imdbId || '',
      title: displayTitle,
      pageUrl: currentMovie.url,
      streamUrl: chosen.url,
      posterUrl: currentMovie.posterUrl,
      quality: chosen.quality,
      referer: currentMovie.url,
      mimeType: chosen.mimeType,
      isSeries: Boolean(currentMovie.isSeries),
      season: currentMovie.selectedSeason || '',
      episode: currentMovie.selectedEpisode || '',
      translatorId: currentMovie.selectedTranslatorId || ''
    });

    if (native && native.playOnPhoneFull) {
      native.playOnPhoneFull(
        chosen.url,
        displayTitle,
        currentMovie.url,
        Number(startSec) || 0,
        JSON.stringify(currentMovie.streams.map(s => s.quality)),
        currentMovie.selectedQualityIndex,
        JSON.stringify((currentMovie.translators || []).map(t => ({ id: t.id, name: t.name }))),
        String(currentMovie.selectedTranslatorId || ''),
        JSON.stringify(currentMovie.subtitles || []),
        currentMovie.selectedSubtitleIndex,
        hasPrev,
        hasNext,
        mKey
      );
    } else if (native && native.playOnPhone) {
      native.playOnPhone(chosen.url, displayTitle, currentMovie.url, Number(startSec) || 0);
    }
  }

  function stepEpisode(delta, target) {
    if (!currentMovie || !currentMovie.isSeries) return;
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    const curIdx = eps.findIndex(e => String(e.episode) === String(currentMovie.selectedEpisode));
    const nextIdx = curIdx + delta;
    if (nextIdx < 0 || nextIdx >= eps.length) return;
    currentMovie.selectedEpisode = eps[nextIdx].episode;
    showToast('Loading ' + eps[nextIdx].name + '...');
    refreshStreamsForSelection(target === 'phone' ? 'phoneFresh' : 'castFresh');
  }

  function syncRemoteMovieControls() {
    const hasMovie = Boolean(currentMovie && currentMovie.streams.length > 0);
    const hasTracks = Array.isArray(lastCastState.tracks) && lastCastState.tracks.length > 0;

    // Series episode bar
    if (hasMovie && currentMovie.isSeries) {
      const eps = getEpisodesForSeason(currentMovie.selectedSeason);
      const curIdx = eps.findIndex(e => String(e.episode) === String(currentMovie.selectedEpisode));
      els.remoteEpisodeRow.hidden = eps.length === 0;
      els.btnPrevEpisode.disabled = curIdx <= 0;
      els.btnNextEpisode.disabled = curIdx < 0 || curIdx + 1 >= eps.length;
      els.btnRemoteEpisodePicker.textContent = 'S' + (currentMovie.selectedSeason || '1') + ' · E' + (currentMovie.selectedEpisode || '1') + ' ▾';
    } else {
      els.remoteEpisodeRow.hidden = true;
    }

    // Quality / Audio / Subtitles option pills on Remote
    let anyOpt = false;
    if (hasMovie && currentMovie.streams.length > 1) {
      els.remoteQualityBtn.hidden = false;
      els.remoteQualityVal.textContent = (currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0]).quality;
      anyOpt = true;
    } else {
      els.remoteQualityBtn.hidden = true;
    }

    if (hasMovie && currentMovie.translators.length > 1) {
      const tr = getSelectedTranslator();
      els.remoteAudioBtn.hidden = false;
      els.remoteAudioVal.textContent = tr ? tr.name : 'Default';
      anyOpt = true;
    } else {
      els.remoteAudioBtn.hidden = true;
    }

    if (hasTracks || (hasMovie && currentMovie.subtitles.length > 0)) {
      els.remoteSubBtn.hidden = false;
      let activeLabel = 'Off';
      if (hasTracks && lastCastState.activeTrackId > 0) {
        const found = lastCastState.tracks.find(t => Number(t.id) === Number(lastCastState.activeTrackId));
        if (found) activeLabel = found.name;
      } else if (hasMovie && currentMovie.selectedSubtitleIndex >= 0 && currentMovie.subtitles[currentMovie.selectedSubtitleIndex]) {
        activeLabel = currentMovie.subtitles[currentMovie.selectedSubtitleIndex].label;
      }
      els.remoteSubVal.textContent = activeLabel;
      anyOpt = true;
    } else {
      els.remoteSubBtn.hidden = true;
    }

    els.remoteOptionsRow.hidden = !anyOpt;
  }

  // ---- UNIFIED ORGANIC IMDB SEARCH & FILTER ENGINE ----

  const queryState = {
    preset: 'top_movies',
    collection: '', // '' | 'oscar' | 'miniseries' | 'world' | 'bottom'
    query: '',
    type: 'movie',
    sort: 'rating',
    minRating: '8.0',
    genre: '',
    year: '',
    page: 1
  };
  let displayedItems = [];

  const PRESET_CONFIGS = {
    top_movies: { label: '★ IMDb Top Movies', collection: '', type: 'movie', sort: 'rating', minRating: '8.0', genre: '', year: '' },
    top_series: { label: '★ IMDb Top Series', collection: '', type: 'series', sort: 'rating', minRating: '8.0', genre: '', year: '' },
    pop_movies: { label: 'Popular Movies', collection: '', type: 'movie', sort: 'popular', minRating: '', genre: '', year: '' },
    pop_series: { label: 'Popular Series', collection: '', type: 'series', sort: 'popular', minRating: '', genre: '', year: '' },
    best_recent: { label: 'Best of 2025–2026', collection: '', type: 'movie', sort: 'rating', minRating: '7.5', genre: '', year: 'recent2' },
    box_office: { label: 'Box Office & New (2026)', collection: '', type: 'movie', sort: 'popular', minRating: '', genre: '', year: '2026' },
    oscar: { label: '🏆 Oscar Best Picture Winners', collection: 'oscar', type: 'movie', sort: 'rating', minRating: '', genre: '', year: '' },
    miniseries: { label: '🎬 Top Mini-Series', collection: 'miniseries', type: 'series', sort: 'rating', minRating: '', genre: '', year: '' },
    world: { label: '🌍 World Cinema Masterpieces', collection: 'world', type: 'movie', sort: 'rating', minRating: '', genre: '', year: '' },
    classics: { label: 'Top Classics (Before 1990)', collection: '', type: 'movie', sort: 'rating', minRating: '8.0', genre: '', year: 'classic' },
    docs: { label: 'Top Documentaries', collection: '', type: 'movie', sort: 'rating', minRating: '7.5', genre: 'Documentary', year: '' },
    animation: { label: 'Top Animation & Anime', collection: '', type: 'movie', sort: 'rating', minRating: '7.5', genre: 'Animation', year: '' },
    bottom: { label: '💀 IMDb Bottom 100 Cult Classics', collection: 'bottom', type: 'movie', sort: 'popular', minRating: '', genre: '', year: '' }
  };

  function applyPreset(key) {
    const cfg = PRESET_CONFIGS[key];
    if (!cfg) return;
    queryState.preset = key;
    queryState.collection = cfg.collection;
    queryState.query = '';
    els.searchInput.value = '';
    queryState.type = cfg.type;
    queryState.sort = cfg.sort;
    queryState.minRating = cfg.minRating;
    queryState.genre = cfg.genre;
    queryState.year = cfg.year;
    runImdbQuery(false);
  }

  function syncFilterUI() {
    const tObj = imdb.TYPES.find(x => x.value === queryState.type) || imdb.TYPES[0];
    const sObj = imdb.SORTS.find(x => x.value === queryState.sort) || imdb.SORTS[0];
    const rObj = imdb.RATINGS.find(x => x.value === queryState.minRating) || imdb.RATINGS[0];
    const gObj = imdb.GENRES.find(x => x.value === queryState.genre) || imdb.GENRES[0];
    const yObj = imdb.YEARS.find(x => x.value === queryState.year) || imdb.YEARS[0];

    els.filterTypeBtn.textContent = tObj.label + ' ▾';
    els.filterSortBtn.textContent = sObj.label + ' ▾';
    els.filterRatingBtn.textContent = rObj.label + ' ▾';
    els.filterGenreBtn.textContent = gObj.label + ' ▾';
    els.filterYearBtn.textContent = yObj.label + ' ▾';

    els.filterTypeBtn.classList.toggle('active', !queryState.query && !queryState.collection);
    els.filterRatingBtn.classList.toggle('active', Boolean(queryState.minRating));
    els.filterGenreBtn.classList.toggle('active', Boolean(queryState.genre));
    els.filterYearBtn.classList.toggle('active', Boolean(queryState.year));
    els.filterSortBtn.classList.toggle('active', queryState.sort !== 'popular');
    els.filterResetBtn.hidden = !(queryState.query || queryState.collection || queryState.genre || queryState.year || queryState.minRating !== '8.0' || queryState.sort !== 'rating' || queryState.type !== 'movie');

    els.imdbPresets.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(!queryState.query && queryState.preset === btn.dataset.preset));
    });
  }

  function buildHeading() {
    if (queryState.query) return 'Search · "' + queryState.query + '"';
    if (queryState.collection && PRESET_CONFIGS[queryState.collection]) {
      const base = PRESET_CONFIGS[queryState.collection].label;
      const extras = [queryState.genre, queryState.year, queryState.minRating ? ('★ ' + queryState.minRating + '+') : ''].filter(Boolean);
      return extras.length ? (base + ' · ' + extras.join(' · ')) : base;
    }
    if (queryState.preset && PRESET_CONFIGS[queryState.preset]) {
      const cfg = PRESET_CONFIGS[queryState.preset];
      if (queryState.type === cfg.type && queryState.sort === cfg.sort && queryState.minRating === cfg.minRating
        && queryState.genre === cfg.genre && queryState.year === cfg.year) {
        return cfg.label;
      }
    }
    const tObj = imdb.TYPES.find(x => x.value === queryState.type) || imdb.TYPES[0];
    const sObj = imdb.SORTS.find(x => x.value === queryState.sort) || imdb.SORTS[0];
    const parts = [];
    if (queryState.genre) parts.push(queryState.genre);
    parts.push(tObj.label);
    if (queryState.year) {
      const yObj = imdb.YEARS.find(x => x.value === queryState.year);
      parts.push(yObj ? yObj.label : queryState.year);
    }
    if (queryState.minRating) parts.push('★ ' + queryState.minRating + '+');
    if (parts.length === 1) parts.unshift(sObj.label);
    return parts.join(' · ');
  }

  async function fetchJsonSafe(url) {
    try {
      const txt = await nativeFetchText(url);
      return JSON.parse(txt);
    } catch (_) {
      return null;
    }
  }

  async function runImdbQuery(append) {
    if (!append) queryState.page = 1;
    syncFilterUI();
    els.searchButton.disabled = true;
    els.loadMoreBtn.disabled = true;
    els.resultsTitle.textContent = buildHeading();

    if (!append) {
      displayedItems = [];
      els.resultCount.textContent = '';
      els.searchSummary.hidden = false;
      els.searchSummary.textContent = 'Loading from IMDb...';
      els.results.textContent = '';
      els.loadMoreBtn.hidden = true;
    }

    try {
      // Curated IMDb collections (Oscar Winners, Mini-Series, World Cinema, Bottom 100) — filtered organically!
      if (!queryState.query && queryState.collection && imdb.CURATED_COLLECTIONS[queryState.collection]) {
        const baseItems = imdb.CURATED_COLLECTIONS[queryState.collection];
        let filtered = imdb.applyFiltersAndSort(baseItems, queryState);
        if (queryState.collection === 'bottom' && queryState.sort === 'popular') {
          filtered = filtered.slice().sort((a, b) => a.rating - b.rating);
        }
        displayedItems = filtered;
        els.resultCount.textContent = displayedItems.length + (displayedItems.length === 1 ? ' title' : ' titles');
        if (displayedItems.length === 0) {
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = 'No titles in this list match those filters.';
          renderFallbackEmpty('Try clearing Genre, Year, or Min Rating.', '');
        } else {
          renderMovieCards(displayedItems);
        }
        els.loadMoreBtn.hidden = true;
        return;
      }

      // If user typed Cyrillic (Russian), search rezka.ag directly so Russian queries work seamlessly
      if (queryState.query && /[а-яё]/i.test(queryState.query)) {
        const html = await nativeFetchText(catalog.buildSearchUrl(settings.mirror, queryState.query));
        const rezkaItems = catalog.isBotChallenge(html) ? [] : catalog.parseRezkaListing(html, settings.mirror);
        displayedItems = rezkaItems.map(it => ({
          url: it.url,
          title: it.title,
          yearText: '',
          ratingText: '',
          kind: it.kind,
          badge: it.badge,
          meta: it.meta,
          posterUrl: it.posterUrl,
          fallbackPoster: it.posterUrl
        }));
        els.resultCount.textContent = displayedItems.length + ' titles';
        if (displayedItems.length === 0) {
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = 'No titles matched.';
          renderFallbackEmpty('Try searching in English or opening the Browser tab.', catalog.buildSearchUrl(settings.mirror, queryState.query));
        } else {
          renderMovieCards(displayedItems);
        }
        els.loadMoreBtn.hidden = true;
        return;
      }

      const rawItems = [];
      if (queryState.type === 'movie' || queryState.query) {
        const ytsData = await fetchJsonSafe(imdb.buildYtsUrl(queryState));
        if (ytsData && ytsData.data && Array.isArray(ytsData.data.movies)) {
          for (const m of ytsData.data.movies) rawItems.push(imdb.normalizeYtsMovie(m));
        }
      }

      // Always pull Cinemeta for Series, Search, specific recent years (2025/2026), or if YTS returned few matches
      const needCinemeta = queryState.type === 'series'
        || Boolean(queryState.query)
        || queryState.year === 'recent2'
        || queryState.year === '2026'
        || queryState.year === '2025'
        || rawItems.length < 16;

      if (needCinemeta) {
        const urls = imdb.buildCinemetaUrls(queryState);
        // Fetch 2 pages for Series when filtering by rating/decade so the grid stays rich
        if (queryState.type === 'series' && !queryState.query && (queryState.minRating || queryState.year)) {
          const nextSkip = queryState.page * 50;
          const baseFirst = urls[0].replace(/\/skip=\d+/, '').replace(/\.json$/, '');
          urls.push(baseFirst + '/skip=' + nextSkip + '.json');
        }
        const results = await Promise.all(urls.map(fetchJsonSafe));
        for (const res of results) {
          if (res && Array.isArray(res.metas)) {
            for (const m of res.metas) {
              rawItems.push(imdb.normalizeCinemetaItem(m, queryState.type));
            }
          }
        }
      }

      const filtered = imdb.applyFiltersAndSort(rawItems, queryState);
      if (append) {
        const existing = new Set(displayedItems.map(x => x.imdbId || x.title));
        for (const it of filtered) {
          const k = it.imdbId || it.title;
          if (!existing.has(k)) displayedItems.push(it);
        }
      } else {
        displayedItems = filtered;
      }

      els.resultCount.textContent = displayedItems.length + (displayedItems.length === 1 ? ' title' : ' titles');
      if (displayedItems.length === 0) {
        els.searchSummary.hidden = false;
        els.searchSummary.textContent = 'No IMDb titles matched these filters.';
        renderFallbackEmpty('Try lowering Min Rating or clearing Year/Genre.', '');
        els.loadMoreBtn.hidden = true;
      } else {
        renderMovieCards(displayedItems);
        els.loadMoreBtn.hidden = Boolean(queryState.query) || rawItems.length < 20;
      }
    } catch (err) {
      els.searchSummary.hidden = false;
      els.searchSummary.textContent = 'Could not load IMDb catalog: ' + err.message;
      renderFallbackEmpty('Check your connection and try again.', '');
    } finally {
      els.searchButton.disabled = false;
      els.loadMoreBtn.disabled = false;
    }
  }

  async function runSearch(rawQuery) {
    const query = rawQuery.trim();
    if (!query) return;
    if (/^https?:\/\//i.test(query)) {
      openInWebOverlay(query, '', '');
      return;
    }
    pushHistory(query);
    queryState.collection = '';
    queryState.preset = '';
    queryState.query = query;
    await runImdbQuery(false);
  }

  function renderFallbackEmpty(message, webUrl) {
    els.results.textContent = '';
    const box = document.createElement('div');
    box.className = 'empty';
    const p = document.createElement('div');
    p.textContent = message;
    box.appendChild(p);
    if (webUrl) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghost-pill';
      btn.textContent = 'Open in Browser';
      btn.addEventListener('click', () => openInWebOverlay(webUrl, '', ''));
      box.appendChild(btn);
    }
    els.results.appendChild(box);
  }

  function renderMovieCards(items) {
    els.results.textContent = '';
    els.searchSummary.hidden = true;
    for (const item of items) {
      const card = document.createElement('article');
      card.className = 'poster-card';

      const media = document.createElement('div');
      media.className = 'poster-media';

      if (item.posterUrl) {
        const img = document.createElement('img');
        img.className = 'poster-img';
        img.src = item.posterUrl;
        img.alt = '';
        img.loading = 'lazy';
        if (item.fallbackPoster && item.fallbackPoster !== item.posterUrl) {
          img.onerror = () => {
            img.onerror = null;
            img.src = item.fallbackPoster;
          };
        }
        media.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'poster-fallback';
        ph.textContent = '▶';
        media.appendChild(ph);
      }

      const grad = document.createElement('div');
      grad.className = 'poster-gradient';
      media.appendChild(grad);

      const badges = document.createElement('div');
      badges.className = 'poster-badges';
      const kindTag = document.createElement('span');
      kindTag.className = 'kind-tag';
      kindTag.textContent = item.kind || 'Movie';
      badges.appendChild(kindTag);
      if (item.ratingText) {
        const ratingTag = document.createElement('span');
        ratingTag.className = 'ep-tag';
        ratingTag.textContent = '★ ' + item.ratingText;
        badges.appendChild(ratingTag);
      } else if (item.badge) {
        const epTag = document.createElement('span');
        epTag.className = 'ep-tag';
        epTag.textContent = item.badge;
        badges.appendChild(epTag);
      }
      media.appendChild(badges);

      const caption = document.createElement('div');
      caption.className = 'poster-caption';
      const title = document.createElement('h3');
      title.textContent = item.title;
      caption.appendChild(title);
      const subMeta = item.meta || [item.yearText, Array.isArray(item.genres) ? item.genres.slice(0, 2).join(', ') : ''].filter(Boolean).join(' · ');
      if (subMeta) {
        const meta = document.createElement('p');
        meta.textContent = subMeta;
        caption.appendChild(meta);
      }
      media.appendChild(caption);

      card.appendChild(media);
      card.addEventListener('click', () => openMovieDetails(item));
      els.results.appendChild(card);
    }
  }

  // ---- CAST STATE RENDERING ----

  function renderCastState(state) {
    const connected = Boolean(state.connected);
    const playing = state.playerState === 'PLAYING';
    const activeMedia = connected && state.playerState && state.playerState !== 'IDLE' && Boolean(state.title);
    const deviceLabel = state.deviceName || 'Google TV';

    els.castHeaderBtn.classList.toggle('connected', connected);
    els.castHeaderLabel.textContent = connected ? deviceLabel : 'Connect TV';
    els.connectedBanner.hidden = !connected;
    els.connectedBannerText.textContent = 'Connected to ' + deviceLabel;
    els.remoteLiveDot.hidden = !connected;

    els.remoteEmptyState.hidden = activeMedia;
    els.remoteActiveCard.hidden = !activeMedia;
    if (!activeMedia) {
      els.remoteEmptyTitle.textContent = connected ? ('Connected to ' + deviceLabel) : 'Not connected to a TV';
      els.remoteEmptySub.textContent = connected
        ? 'Pick any movie or series from Find — it will play straight on your TV.'
        : 'Tap Connect TV at the top, then pick a movie from Find.';
    }

    els.remoteStatePill.textContent = !activeMedia
      ? 'Ready'
      : state.playerState === 'PLAYING' ? 'Playing'
      : state.playerState === 'PAUSED' ? 'Paused'
      : 'Buffering...';

    els.remoteTitle.textContent = activeMedia ? state.title : '';
    els.remoteSubtitle.textContent = activeMedia ? (state.subtitle || deviceLabel) : '';

    if (activeMedia && state.posterUrl) {
      els.remotePoster.src = state.posterUrl;
      els.remotePoster.hidden = false;
      els.remotePosterPlaceholder.hidden = true;
    } else {
      els.remotePoster.hidden = true;
      els.remotePosterPlaceholder.hidden = false;
    }

    const dur = activeMedia ? Math.max(0, Number(state.durationSec) || 0) : 0;
    const pos = activeMedia ? Math.max(0, Number(state.positionSec) || 0) : 0;
    if (!isSeeking) {
      els.seekSlider.max = dur > 0 ? Math.floor(dur) : 100;
      els.seekSlider.value = dur > 0 ? Math.min(Math.floor(pos), Math.floor(dur)) : 0;
      els.timeElapsed.textContent = catalog.formatTime(pos);
    }
    els.timeDuration.textContent = catalog.formatTime(dur);

    els.playPauseSvg.textContent = '';
    const ppPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    ppPath.setAttribute('d', playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z');
    els.playPauseSvg.appendChild(ppPath);
    els.miniPlayPause.textContent = playing ? '⏸' : '▶';

    const volPct = Math.round((Number(state.volume) || 0) * 100);
    if (!isSlidingVol) els.volumeSlider.value = volPct;
    els.volumePct.textContent = state.muted ? 'Mute' : (volPct + '%');

    if (activeMedia) {
      els.miniTitle.textContent = state.title;
      els.miniMeta.textContent = deviceLabel + ' · ' + catalog.formatTime(pos) + (dur > 0 ? ' / ' + catalog.formatTime(dur) : '');
    }
    if (currentMovie && activeTab === 'movie') renderMovieControls();
    syncRemoteMovieControls();
    updateMiniPlayerVisibility();
  }

  function updateMiniPlayerVisibility() {
    const hasActiveMedia = Boolean(
      lastCastState.connected
      && lastCastState.playerState
      && lastCastState.playerState !== 'IDLE'
      && lastCastState.title
    );
    els.miniPlayer.hidden = !(hasActiveMedia && activeTab !== 'remote');
  }

  // ---- PICKER TRIGGERS ----

  function openAudioSheet(recastOnChange) {
    if (!currentMovie) return;
    openSheet(
      'Audio Track / Voiceover',
      currentMovie.translators.map(t => ({ value: t.id, label: t.name })),
      currentMovie.selectedTranslatorId,
      (val) => {
        currentMovie.selectedTranslatorId = val;
        if (recastOnChange) showToast('Switching audio on TV...');
        refreshStreamsForSelection(recastOnChange ? 'recast' : null);
      }
    );
  }

  function openSeasonSheet() {
    if (!currentMovie) return;
    openSheet(
      'Select Season',
      currentMovie.seasons.map(s => ({ value: s.id, label: s.name })),
      currentMovie.selectedSeason,
      (val) => {
        currentMovie.selectedSeason = val;
        const eps = getEpisodesForSeason(val);
        currentMovie.selectedEpisode = eps[0] ? eps[0].episode : '1';
        refreshStreamsForSelection(null);
      }
    );
  }

  function openEpisodeSheet(castImmediately) {
    if (!currentMovie) return;
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    openSheet(
      'Select Episode',
      eps.map(e => ({ value: e.episode, label: e.name })),
      currentMovie.selectedEpisode,
      (val) => {
        currentMovie.selectedEpisode = val;
        if (castImmediately) showToast('Loading episode on TV...');
        refreshStreamsForSelection(castImmediately ? 'castFresh' : null);
      }
    );
  }

  function openQualitySheetOnRemote() {
    if (!currentMovie) return;
    openSheet(
      'Resolution',
      currentMovie.streams.map((s, idx) => ({ value: String(idx), label: s.quality })),
      String(currentMovie.selectedQualityIndex),
      (val) => {
        currentMovie.selectedQualityIndex = Number(val);
        renderMovieControls();
        showToast('Switching resolution on TV...');
        castCurrentMovie(lastCastState.positionSec || 0);
      }
    );
  }

  function openSubtitlesSheet(isRemote) {
    const tracks = Array.isArray(lastCastState.tracks) ? lastCastState.tracks : [];
    if (isRemote && tracks.length > 0) {
      const opts = [{ value: '-1', label: 'Off' }].concat(
        tracks.map(t => ({ value: String(t.id), label: t.name }))
      );
      openSheet('Subtitles', opts, String(lastCastState.activeTrackId || -1), (val) => {
        if (native) native.setSubtitleTrack(Number(val));
      });
      return;
    }
    if (!currentMovie) return;
    const opts = [{ value: '-1', label: 'Off' }].concat(
      currentMovie.subtitles.map((s, idx) => ({ value: String(idx), label: s.label }))
    );
    openSheet('Subtitles', opts, String(currentMovie.selectedSubtitleIndex), (val) => {
      currentMovie.selectedSubtitleIndex = Number(val);
      renderMovieControls();
      syncRemoteMovieControls();
    });
  }

  // ---- EVENT WIRING ----

  els.castHeaderBtn.addEventListener('click', () => native && native.openCastPicker());
  els.bannerDisconnectBtn.addEventListener('click', () => native && native.disconnectCast());
  els.tabFind.addEventListener('click', () => switchTab('find'));
  els.tabWeb.addEventListener('click', () => switchTab('web'));
  els.tabRemote.addEventListener('click', () => switchTab('remote'));

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(els.searchInput.value);
  });

  els.imdbPresets.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  els.filterTypeBtn.addEventListener('click', () => {
    openSheet('Type', imdb.TYPES, queryState.type, (val) => {
      queryState.collection = '';
      queryState.preset = '';
      queryState.type = val;
      runImdbQuery(false);
    });
  });
  els.filterRatingBtn.addEventListener('click', () => {
    openSheet('Minimum IMDb Rating', imdb.RATINGS, queryState.minRating, (val) => {
      queryState.minRating = val;
      runImdbQuery(false);
    });
  });
  els.filterGenreBtn.addEventListener('click', () => {
    openSheet('Genre', imdb.GENRES, queryState.genre, (val) => {
      queryState.genre = val;
      runImdbQuery(false);
    });
  });
  els.filterYearBtn.addEventListener('click', () => {
    openSheet('Year', imdb.YEARS, queryState.year, (val) => {
      queryState.year = val;
      runImdbQuery(false);
    });
  });
  els.filterSortBtn.addEventListener('click', () => {
    openSheet('Sort by', imdb.SORTS, queryState.sort, (val) => {
      queryState.sort = val;
      runImdbQuery(false);
    });
  });
  els.filterResetBtn.addEventListener('click', () => applyPreset('top_movies'));
  els.loadMoreBtn.addEventListener('click', () => {
    queryState.page += 1;
    runImdbQuery(true);
  });

  // Movie Details
  els.detailDesc.addEventListener('click', () => els.detailDesc.classList.toggle('expanded'));
  els.movieOpenWebBtn.addEventListener('click', () => {
    if (currentMovie) openInWebOverlay(currentMovie.url, currentMovie.title, currentMovie.posterUrl);
  });
  els.audioPickerBtn.addEventListener('click', () => openAudioSheet(false));
  els.seasonPickerBtn.addEventListener('click', () => openSeasonSheet());
  els.episodePickerBtn.addEventListener('click', () => openEpisodeSheet(false));
  els.subPickerBtn.addEventListener('click', () => openSubtitlesSheet(false));
  els.detailPlayBtn.addEventListener('click', () => {
    if (lastCastState.connected) castCurrentMovie(0);
    else launchCurrentMovieOnPhone(0);
  });

  // Remote
  els.btnPlayPause.addEventListener('click', () => native && native.togglePlayPause());
  els.miniPlayPause.addEventListener('click', () => native && native.togglePlayPause());
  els.miniPlayerInfo.addEventListener('click', () => switchTab('remote'));
  els.btnBack30.addEventListener('click', () => native && native.seekBy(-30));
  els.btnBack10.addEventListener('click', () => native && native.seekBy(-10));
  els.btnFwd10.addEventListener('click', () => native && native.seekBy(10));
  els.btnFwd30.addEventListener('click', () => native && native.seekBy(30));
  els.btnPrevEpisode.addEventListener('click', () => stepEpisode(-1, 'tv'));
  els.btnNextEpisode.addEventListener('click', () => stepEpisode(1, 'tv'));
  els.btnRemoteEpisodePicker.addEventListener('click', () => openEpisodeSheet(true));
  els.remoteQualityBtn.addEventListener('click', () => openQualitySheetOnRemote());
  els.remoteAudioBtn.addEventListener('click', () => openAudioSheet(true));
  els.remoteSubBtn.addEventListener('click', () => openSubtitlesSheet(true));
  els.btnStopCast.addEventListener('click', () => native && native.stopPlayback());
  els.btnOpenMovieFromRemote.addEventListener('click', () => switchTab(currentMovie ? 'movie' : 'find'));

  els.seekSlider.addEventListener('input', () => {
    isSeeking = true;
    els.timeElapsed.textContent = catalog.formatTime(els.seekSlider.value);
  });
  els.seekSlider.addEventListener('change', () => {
    isSeeking = false;
    if (native) native.seekTo(Number(els.seekSlider.value));
  });

  els.btnMute.addEventListener('click', () => native && native.toggleMute());
  els.volumeSlider.addEventListener('input', () => {
    isSlidingVol = true;
    els.volumePct.textContent = els.volumeSlider.value + '%';
  });
  els.volumeSlider.addEventListener('change', () => {
    isSlidingVol = false;
    if (native) native.setVolume(Number(els.volumeSlider.value) / 100);
  });

  // Settings
  els.settingsButton.addEventListener('click', () => {
    els.mirrorInput.value = settings.mirror;
    els.useProxyCheck.checked = settings.useProxy;
    els.settingsDialog.showModal();
  });
  els.saveSettings.addEventListener('click', () => {
    saveSettings({
      mirror: els.mirrorInput.value,
      useProxy: els.useProxyCheck.checked
    });
    showToast('Settings saved');
  });
  els.openCustomSiteBtn.addEventListener('click', () => {
    const raw = els.customSiteInput.value.trim();
    if (!raw) return;
    const url = /^https?:\/\//i.test(raw) ? raw : ('https://' + raw);
    els.settingsDialog.close();
    openInWebOverlay(url, '', '');
  });

  // Init
  const version = native && native.getAppVersion ? native.getAppVersion() : '1.3.0';
  els.headerVersion.textContent = 'v' + version;
  els.appVersion.textContent = 'Movie Finder v' + version;
  if (native && native.setUseProxy) native.setUseProxy(settings.useProxy);
  if (native && native.getCastState) {
    try { renderCastState(JSON.parse(native.getCastState())); } catch (_) {}
  }
  renderHistory();
  renderContinueList();
  // Launch straight into IMDb Top Movies with full HD posters & unified filters
  runImdbQuery(false);
})();
