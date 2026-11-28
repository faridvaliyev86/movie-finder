(() => {
  const native = window.MovieFinderNative || null;
  const catalog = window.RezkaCatalog;
  const imdb = window.ImdbEngine;

  const SETTINGS_KEY = 'mf_settings_v1';
  const HISTORY_KEY = 'mf_search_history_v1';
  const CONTINUE_KEY = 'mf_continue_v1';
  const WATCHLIST_KEY = 'mf_watchlist_v1';
  const WATCHED_KEY = 'mf_watched_v1';
  const RATINGS_KEY = 'mf_ratings_v1';

  const pendingRequests = new Map();
  const jsonCache = new Map();
  const JSON_CACHE_TTL_MS = 10 * 60 * 1000;
  let reqSeq = 1;
  let querySeq = 0;
  let toastTimer = null;
  let isSeeking = false;
  let isSlidingVol = false;
  let activeTab = 'find';
  let lastSavedPosTick = 0;
  let tvAutoNextTimer = null;
  let tvAutoNextSec = 0;
  let lastTvAutoNextKey = '';
  let cachedDownloads = [];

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
    tabDownloads: document.getElementById('tabDownloads'),
    downloadsActiveDot: document.getElementById('downloadsActiveDot'),
    tabWeb: document.getElementById('tabWeb'),
    tabRemote: document.getElementById('tabRemote'),
    remoteLiveDot: document.getElementById('remoteLiveDot'),
    viewFind: document.getElementById('viewFind'),
    viewDownloads: document.getElementById('viewDownloads'),
    downloadsSummary: document.getElementById('downloadsSummary'),
    downloadsList: document.getElementById('downloadsList'),
    viewMovie: document.getElementById('viewMovie'),
    viewRemote: document.getElementById('viewRemote'),
    searchForm: document.getElementById('searchForm'),
    searchInput: document.getElementById('searchInput'),
    searchClearBtn: document.getElementById('searchClearBtn'),
    searchButton: document.getElementById('searchButton'),
    history: document.getElementById('history'),
    imdbPresets: document.getElementById('imdbPresets'),
    watchlistPresetBtn: document.getElementById('watchlistPresetBtn'),
    surpriseMeBtn: document.getElementById('surpriseMeBtn'),
    featuredHero: document.getElementById('featuredHero'),
    featuredBackdrop: document.getElementById('featuredBackdrop'),
    featuredRating: document.getElementById('featuredRating'),
    featuredMeta: document.getElementById('featuredMeta'),
    featuredTitle: document.getElementById('featuredTitle'),
    featuredDesc: document.getElementById('featuredDesc'),
    featuredOpenBtn: document.getElementById('featuredOpenBtn'),
    featuredSaveBtn: document.getElementById('featuredSaveBtn'),
    filterTypeBtn: document.getElementById('filterTypeBtn'),
    filterRatingBtn: document.getElementById('filterRatingBtn'),
    filterGenreBtn: document.getElementById('filterGenreBtn'),
    filterYearBtn: document.getElementById('filterYearBtn'),
    filterSortBtn: document.getElementById('filterSortBtn'),
    filterResetBtn: document.getElementById('filterResetBtn'),
    continueSection: document.getElementById('continueSection'),
    continueList: document.getElementById('continueList'),
    radarSection: document.getElementById('radarSection'),
    radarCount: document.getElementById('radarCount'),
    radarList: document.getElementById('radarList'),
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
    detailWatchlistBtn: document.getElementById('detailWatchlistBtn'),
    detailRateBtn: document.getElementById('detailRateBtn'),
    detailTrailerBtn: document.getElementById('detailTrailerBtn'),
    detailWatchedBtn: document.getElementById('detailWatchedBtn'),
    detailShareBtn: document.getElementById('detailShareBtn'),
    detailMyNote: document.getElementById('detailMyNote'),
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
    detailDownloadBtn: document.getElementById('detailDownloadBtn'),
    episodesSection: document.getElementById('episodesSection'),
    episodesHeading: document.getElementById('episodesHeading'),
    episodesCount: document.getElementById('episodesCount'),
    episodesList: document.getElementById('episodesList'),
    similarSection: document.getElementById('similarSection'),
    similarList: document.getElementById('similarList'),

    // Remote
    remoteNextBanner: document.getElementById('remoteNextBanner'),
    remoteNextText: document.getElementById('remoteNextText'),
    remoteNextPlayBtn: document.getElementById('remoteNextPlayBtn'),
    remoteNextCancelBtn: document.getElementById('remoteNextCancelBtn'),
    remoteEmptyState: document.getElementById('remoteEmptyState'),
    remoteEmptyTitle: document.getElementById('remoteEmptyTitle'),
    remoteEmptySub: document.getElementById('remoteEmptySub'),
    remoteActiveCard: document.getElementById('remoteActiveCard'),
    remoteBackdrop: document.getElementById('remoteBackdrop'),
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
    miniPoster: document.getElementById('miniPoster'),
    miniPlayerInfo: document.getElementById('miniPlayerInfo'),
    miniTitle: document.getElementById('miniTitle'),
    miniMeta: document.getElementById('miniMeta'),
    miniPlayPause: document.getElementById('miniPlayPause'),
    miniProgressFill: document.getElementById('miniProgressFill'),
    sheetBackdrop: document.getElementById('sheetBackdrop'),
    sheetTitle: document.getElementById('sheetTitle'),
    sheetCloseBtn: document.getElementById('sheetCloseBtn'),
    sheetList: document.getElementById('sheetList'),
    settingsDialog: document.getElementById('settingsDialog'),
    prefAudioSelect: document.getElementById('prefAudioSelect'),
    prefQualitySelect: document.getElementById('prefQualitySelect'),
    prefSubSelect: document.getElementById('prefSubSelect'),
    mirrorInput: document.getElementById('mirrorInput'),
    backupMirrorsInput: document.getElementById('backupMirrorsInput'),
    autoNextCheck: document.getElementById('autoNextCheck'),
    useProxyCheck: document.getElementById('useProxyCheck'),
    exportBackupBtn: document.getElementById('exportBackupBtn'),
    importBackupBtn: document.getElementById('importBackupBtn'),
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
        backupMirrors: typeof saved.backupMirrors === 'string'
          ? saved.backupMirrors
          : 'https://hdrezka.ag, https://hdrezka.me',
        useProxy: saved.useProxy !== false,
        autoNext: saved.autoNext !== false,
        prefAudio: saved.prefAudio || 'default',
        prefQuality: saved.prefQuality || 'best',
        prefSub: saved.prefSub || 'off'
      };
    } catch (_) {
      return {
        mirror: catalog.DEFAULT_MIRROR,
        backupMirrors: 'https://hdrezka.ag, https://hdrezka.me',
        useProxy: true,
        autoNext: true,
        prefAudio: 'default',
        prefQuality: 'best',
        prefSub: 'off'
      };
    }
  }

  let settings = loadSettings();

  function saveSettings(next) {
    settings = {
      mirror: catalog.normalizeMirror(next.mirror),
      backupMirrors: String(next.backupMirrors || '').trim(),
      useProxy: next.useProxy !== false,
      autoNext: next.autoNext !== false,
      prefAudio: next.prefAudio || 'default',
      prefQuality: next.prefQuality || 'best',
      prefSub: next.prefSub || 'off'
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    if (native && native.setUseProxy) native.setUseProxy(settings.useProxy);
  }

  // ---- PERSONAL RATINGS, SURPRISE ME & BACKUP ----

  function loadRatingsMap() {
    try { return JSON.parse(localStorage.getItem(RATINGS_KEY) || '{}'); }
    catch (_) { return {}; }
  }

  function getPersonalRating(key) {
    if (!key) return null;
    const entry = loadRatingsMap()[key];
    return entry && entry.score ? entry : null;
  }

  function savePersonalRating(key, score, note) {
    if (!key) return;
    const map = loadRatingsMap();
    if (!score || score <= 0) {
      delete map[key];
    } else {
      map[key] = { score: Number(score), note: String(note || '').trim(), updatedAt: Date.now() };
    }
    localStorage.setItem(RATINGS_KEY, JSON.stringify(map));
  }

  function openRatingSheet() {
    if (!currentMovie) return;
    const key = getTitleKey(currentMovie);
    const existing = getPersonalRating(key);
    const opts = [];
    for (let s = 10; s >= 1; s--) {
      opts.push({ value: String(s), label: '★ ' + s + ' / 10' });
    }
    opts.push({ value: 'note', label: existing && existing.note ? '✎ Edit personal note…' : '✎ Add a short note…' });
    if (existing) opts.push({ value: 'clear', label: '✕ Clear rating' });

    openSheet('Rate ' + currentMovie.title, opts, existing ? String(existing.score) : '', (val) => {
      if (val === 'clear') {
        savePersonalRating(key, 0, '');
        showToast('Rating cleared');
      } else if (val === 'note') {
        const nextNote = window.prompt('Short note for ' + currentMovie.title + ':', existing ? existing.note : '');
        if (nextNote !== null) {
          savePersonalRating(key, existing ? existing.score : 8, nextNote);
          showToast('Note saved');
        }
      } else {
        const sc = Number(val);
        savePersonalRating(key, sc, existing ? existing.note : '');
        setKeyWatched(key, true);
        showToast('Rated ★ ' + sc + '/10');
      }
      renderMovieHeader();
      if (displayedItems.length > 0) renderMovieCards(displayedItems);
    });
  }

  function openSurpriseMe() {
    const unwatchedList = loadWatchlist().filter(x => !isKeyWatched(getTitleKey(x)));
    const opts = [];
    if (unwatchedList.length > 0) {
      opts.push({ value: 'watchlist', label: '♥ Random from My List (' + unwatchedList.length + ' unwatched)' });
    }
    if (displayedItems.length > 0) {
      opts.push({ value: 'grid', label: '★ Random from current list (' + displayedItems.length + ' titles)' });
    }
    opts.push({ value: 'oscar', label: '🏆 Random Oscar Winner' });
    opts.push({ value: 'world', label: '🌍 Random World Cinema Masterpiece' });
    opts.push({ value: 'miniseries', label: '🎬 Random Mini-Series' });

    openSheet('🎲 Surprise Me', opts, '', (val) => {
      let pool = [];
      if (val === 'watchlist') pool = unwatchedList;
      else if (val === 'grid') pool = displayedItems.filter(x => !isKeyWatched(getTitleKey(x)));
      else if (imdb.CURATED_COLLECTIONS[val]) pool = imdb.CURATED_COLLECTIONS[val].filter(x => !isKeyWatched(getTitleKey(x)));
      if (pool.length === 0) {
        pool = (val === 'grid' ? displayedItems : (imdb.CURATED_COLLECTIONS[val] || unwatchedList));
      }
      if (!pool.length) {
        showToast('No titles available to pick from.');
        return;
      }
      const picked = pool[Math.floor(Math.random() * pool.length)];
      showToast('Picked: ' + picked.title);
      openMovieDetails(picked);
    });
  }

  function exportLibraryBackup() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: settings,
      watchlist: loadWatchlist(),
      watched: loadWatchedMap(),
      ratings: loadRatingsMap(),
      continueList: loadContinueList()
    };
    const json = JSON.stringify(payload, null, 2);
    if (native && native.exportBackupJson) {
      native.exportBackupJson(json);
    } else {
      showToast('Backup export requires the Android app.');
    }
  }

  window.__onBackupImported = (rawJson) => {
    try {
      const data = JSON.parse(rawJson || '{}');
      if (!data || typeof data !== 'object') throw new Error('Invalid backup file');
      if (Array.isArray(data.watchlist)) saveWatchlist(data.watchlist);
      if (data.watched && typeof data.watched === 'object') {
        localStorage.setItem(WATCHED_KEY, JSON.stringify(Object.assign(loadWatchedMap(), data.watched)));
      }
      if (data.ratings && typeof data.ratings === 'object') {
        localStorage.setItem(RATINGS_KEY, JSON.stringify(Object.assign(loadRatingsMap(), data.ratings)));
      }
      if (Array.isArray(data.continueList)) {
        localStorage.setItem(CONTINUE_KEY, JSON.stringify(data.continueList.slice(0, 10)));
      }
      if (data.settings && typeof data.settings === 'object') {
        saveSettings(Object.assign({}, settings, data.settings));
      }
      updateWatchlistChipLabel();
      renderContinueList();
      if (displayedItems.length > 0) renderMovieCards(displayedItems);
      loadReleaseRadar();
      showToast('Backup restored (' + loadWatchlist().length + ' saved, ' + Object.keys(loadWatchedMap()).length + ' watched)');
    } catch (e) {
      showToast('Could not import backup: ' + e.message);
    }
  };

  window.__openImdbDeepLink = async (imdbId) => {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return;
    showToast('Opening shared title...');
    let res = await fetchJsonSafe(imdb.buildMetaUrl('movie', imdbId));
    let type = 'movie';
    if (!res || !res.meta || !res.meta.name) {
      res = await fetchJsonSafe(imdb.buildMetaUrl('series', imdbId));
      type = 'series';
    }
    if (res && res.meta && res.meta.name) {
      openMovieDetails(imdb.normalizeCinemetaItem(res.meta, type));
    } else {
      showToast('Could not find IMDb title ' + imdbId);
    }
  };

  // ---- WATCHLIST & WATCHED TRACKING ----

  function getTitleKey(item) {
    if (!item) return '';
    if (item.imdbId && /^tt\d+$/i.test(item.imdbId)) return item.imdbId.toLowerCase();
    if (item.url) return item.url;
    return (String(item.title || '').toLowerCase() + ':' + (item.year || '')).trim();
  }

  function getEpisodeWatchedKey(movie, season, episode) {
    const base = getTitleKey(movie);
    if (!base) return '';
    if (movie && movie.isSeries && season && episode) {
      return base + '#S' + season + 'E' + episode;
    }
    return base;
  }

  function loadWatchlist() {
    try { return JSON.parse(localStorage.getItem(WATCHLIST_KEY) || '[]'); }
    catch (_) { return []; }
  }

  function saveWatchlist(list) {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list.slice(0, 120)));
    updateWatchlistChipLabel();
  }

  function isInWatchlist(item) {
    const k = getTitleKey(item);
    if (!k) return false;
    return loadWatchlist().some(x => x.key === k || (item.imdbId && x.imdbId === item.imdbId));
  }

  function toggleWatchlist(item) {
    const k = getTitleKey(item);
    if (!k) return false;
    const list = loadWatchlist();
    const idx = list.findIndex(x => x.key === k || (item.imdbId && x.imdbId === item.imdbId));
    if (idx >= 0) {
      list.splice(idx, 1);
      saveWatchlist(list);
      showToast('Removed from My List');
      return false;
    }
    list.unshift({
      key: k,
      imdbId: item.imdbId || '',
      url: item.url || '',
      title: item.title || 'Movie',
      year: item.year || 0,
      yearText: item.yearText || (item.year ? String(item.year) : ''),
      rating: item.rating || 0,
      ratingText: item.ratingText || (item.rating > 0 ? Number(item.rating).toFixed(1) : ''),
      genres: Array.isArray(item.genres) ? item.genres : [],
      type: item.type || (item.isSeries ? 'series' : 'movie'),
      kind: (item.type === 'series' || item.isSeries || item.kind === 'Series') ? 'Series' : 'Movie',
      posterUrl: item.posterUrl || '',
      fallbackPoster: item.fallbackPoster || '',
      backdropUrl: item.backdropUrl || item.posterUrl || '',
      description: item.description || '',
      meta: item.meta || '',
      savedAt: Date.now()
    });
    saveWatchlist(list);
    showToast('Saved to My List');
    return true;
  }

  function updateWatchlistChipLabel() {
    if (!els.watchlistPresetBtn) return;
    const count = loadWatchlist().length;
    els.watchlistPresetBtn.textContent = count > 0 ? ('♥ My List (' + count + ')') : '♥ My List';
  }

  function loadWatchedMap() {
    try { return JSON.parse(localStorage.getItem(WATCHED_KEY) || '{}'); }
    catch (_) { return {}; }
  }

  function isKeyWatched(key) {
    if (!key) return false;
    return Boolean(loadWatchedMap()[key]);
  }

  function setKeyWatched(key, watched) {
    if (!key) return;
    const map = loadWatchedMap();
    if (watched) map[key] = Date.now();
    else delete map[key];
    localStorage.setItem(WATCHED_KEY, JSON.stringify(map));
  }

  function formatSubOffset(ms) {
    if (!ms) return '0.0s';
    const sec = ms / 1000;
    return (sec > 0 ? '+' : '') + sec.toFixed(1) + 's';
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

  function cancelTvAutoNext() {
    clearInterval(tvAutoNextTimer);
    tvAutoNextTimer = null;
    tvAutoNextSec = 0;
    if (els.remoteNextBanner) els.remoteNextBanner.hidden = true;
  }

  function hasNextEpisode() {
    if (!currentMovie || !currentMovie.isSeries) return false;
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    const curIdx = eps.findIndex(e => String(e.episode) === String(currentMovie.selectedEpisode));
    return curIdx >= 0 && curIdx + 1 < eps.length;
  }

  function startTvAutoNextCountdown(epKey) {
    if (tvAutoNextTimer || lastTvAutoNextKey === epKey) return;
    lastTvAutoNextKey = epKey;
    tvAutoNextSec = 8;
    els.remoteNextText.textContent = 'Next episode in ' + tvAutoNextSec + 's';
    els.remoteNextBanner.hidden = false;
    tvAutoNextTimer = setInterval(() => {
      tvAutoNextSec -= 1;
      if (tvAutoNextSec <= 0) {
        cancelTvAutoNext();
        stepEpisode(1, 'tv');
      } else {
        els.remoteNextText.textContent = 'Next episode in ' + tvAutoNextSec + 's';
      }
    }, 1000);
  }

  window.__remoteNextEpisode = () => {
    cancelTvAutoNext();
    if (currentMovie && currentMovie.isSeries) stepEpisode(1, 'tv');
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
      if (state.durationSec > 60 && state.positionSec >= state.durationSec * 0.90 && currentMovie) {
        setKeyWatched(getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, currentMovie.selectedEpisode), true);
      }
    }
    if (state.connected && state.playerState === 'PLAYING') {
      cancelTvAutoNext();
    }
    if (state.connected && state.idleReason === 'FINISHED' && currentMovie) {
      const epKey = getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, currentMovie.selectedEpisode);
      setKeyWatched(epKey, true);
      renderMovieHeader();
      if (settings.autoNext && currentMovie.isSeries && hasNextEpisode()) {
        startTvAutoNextCountdown(epKey);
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
    if (activeTab === 'movie' || activeTab === 'remote' || activeTab === 'downloads') {
      switchTab('find');
      return true;
    }
    return false;
  };

  window.__onDownloadsUpdate = (list) => {
    if (!Array.isArray(list)) return;
    cachedDownloads = list;
    renderDownloadsList();
  };

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return '0 B';
    if (b >= 1024 * 1024 * 1024) return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + ' MB';
    if (b >= 1024) return Math.round(b / 1024) + ' KB';
    return b + ' B';
  }

  function refreshDownloadsFromNative() {
    if (native && native.getDownloads) {
      try { cachedDownloads = JSON.parse(native.getDownloads() || '[]'); } catch (_) { cachedDownloads = []; }
    }
    renderDownloadsList();
  }

  function renderDownloadsList() {
    const list = Array.isArray(cachedDownloads) ? cachedDownloads : [];
    const activeCount = list.filter(x => x.status === 'DOWNLOADING').length;
    if (els.downloadsActiveDot) els.downloadsActiveDot.hidden = activeCount === 0;

    let totalBytes = 0;
    for (const d of list) {
      if (d.status === 'COMPLETED' && d.totalBytes > 0) totalBytes += d.totalBytes;
      else if (d.bytesDownloaded > 0 && d.totalBytes > 10000) totalBytes += d.bytesDownloaded;
    }
    els.downloadsSummary.textContent = list.length + ' saved' + (totalBytes > 0 ? (' · ' + formatBytes(totalBytes)) : '');

    els.downloadsList.textContent = '';
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No offline downloads yet. Open any movie or episode and tap "⬇ Save Offline" to watch without internet.';
      els.downloadsList.appendChild(empty);
      return;
    }

    for (const d of list) {
      const card = document.createElement('article');
      card.className = 'dl-card';

      if (d.posterUri) {
        const img = document.createElement('img');
        img.className = 'dl-poster';
        img.src = d.posterUri;
        img.alt = '';
        card.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'dl-poster-fallback';
        ph.textContent = '⬇';
        card.appendChild(ph);
      }

      const body = document.createElement('div');
      body.className = 'dl-body';

      const h3 = document.createElement('h3');
      h3.textContent = d.title;
      body.appendChild(h3);

      const meta = document.createElement('p');
      meta.className = 'dl-meta' + (d.status === 'FAILED' ? ' err' : '');
      const parts = [];
      if (d.quality) parts.push(d.quality);
      if (d.status === 'COMPLETED') {
        parts.push('Ready offline');
        if (d.totalBytes > 0) parts.push(formatBytes(d.totalBytes));
        if (d.subtitleLabel) parts.push('CC: ' + d.subtitleLabel);
      } else if (d.status === 'DOWNLOADING') {
        const sizeInfo = d.totalBytes > 10000
          ? (formatBytes(d.bytesDownloaded) + ' / ' + formatBytes(d.totalBytes))
          : (d.progressPct + '%');
        parts.push('Downloading · ' + d.progressPct + '% · ' + sizeInfo);
      } else if (d.status === 'PAUSED') {
        parts.push('Paused · ' + d.progressPct + '%');
      } else {
        parts.push('Failed' + (d.errorMessage ? ': ' + d.errorMessage : ''));
      }
      meta.textContent = parts.join(' · ');
      body.appendChild(meta);

      if (d.status === 'DOWNLOADING' || d.status === 'PAUSED') {
        const track = document.createElement('div');
        track.className = 'dl-progress-track';
        const fill = document.createElement('div');
        fill.className = 'dl-progress-fill';
        fill.style.width = Math.max(2, Number(d.progressPct) || 0) + '%';
        track.appendChild(fill);
        body.appendChild(track);
      }

      const actions = document.createElement('div');
      actions.className = 'dl-actions';

      if (d.status === 'COMPLETED') {
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'dl-btn primary';
        playBtn.textContent = '▶ Play Offline';
        playBtn.addEventListener('click', () => native && native.playOfflineDownload && native.playOfflineDownload(d.id));
        actions.appendChild(playBtn);

        const castBtn = document.createElement('button');
        castBtn.type = 'button';
        castBtn.className = 'dl-btn';
        castBtn.textContent = 'Cast TV';
        castBtn.addEventListener('click', () => {
          if (native && native.castOfflineDownload) {
            native.castOfflineDownload(d.id);
            if (lastCastState.connected) switchTab('remote');
          }
        });
        actions.appendChild(castBtn);
      } else if (d.status === 'DOWNLOADING') {
        const pauseBtn = document.createElement('button');
        pauseBtn.type = 'button';
        pauseBtn.className = 'dl-btn';
        pauseBtn.textContent = 'Pause';
        pauseBtn.addEventListener('click', () => native && native.pauseDownload && native.pauseDownload(d.id));
        actions.appendChild(pauseBtn);
      } else {
        const resumeBtn = document.createElement('button');
        resumeBtn.type = 'button';
        resumeBtn.className = 'dl-btn primary';
        resumeBtn.textContent = d.status === 'FAILED' ? 'Retry' : 'Resume';
        resumeBtn.addEventListener('click', () => native && native.resumeDownload && native.resumeDownload(d.id));
        actions.appendChild(resumeBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'dl-btn danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => {
        if (native && native.deleteDownload) {
          native.deleteDownload(d.id);
          showToast('Deleted ' + d.title);
        }
      });
      actions.appendChild(delBtn);

      body.appendChild(actions);
      card.appendChild(body);
      els.downloadsList.appendChild(card);
    }
  }

  function openDownloadQualitySheet() {
    if (!currentMovie || !currentMovie.streams.length) return;
    if (!native || !native.startDownload) {
      showToast('Offline downloads are only available in the Android app.');
      return;
    }
    const opts = currentMovie.streams.map((s, idx) => ({
      value: String(idx),
      label: s.quality + (s.mp4Url ? ' (MP4 · resumable)' : ' (HLS)')
    }));
    openSheet('Choose Quality to Save Offline', opts, String(currentMovie.selectedQualityIndex), (val) => {
      const chosen = currentMovie.streams[Number(val)] || currentMovie.streams[0];
      if (!chosen) return;
      const dlUrl = chosen.mp4Url || chosen.hlsUrl || chosen.url;
      const sub = currentMovie.selectedSubtitleIndex >= 0
        ? currentMovie.subtitles[currentMovie.selectedSubtitleIndex] : null;
      const displayTitle = buildDisplayTitle();
      native.startDownload(
        displayTitle,
        chosen.quality,
        getCurrentMediaKey(),
        currentMovie.imdbId || '',
        currentMovie.url || '',
        dlUrl,
        currentMovie.url || '',
        currentMovie.posterUrl || '',
        sub ? sub.label : '',
        sub ? sub.url : ''
      );
      showToast('Downloading ' + displayTitle + ' (' + chosen.quality + ')...');
    });
  }

  // Called when PhonePlayerActivity triggers Cast to TV, Prev/Next episode, or returns state
  window.__phonePlayerAction = (action, payloadJson) => {
    try {
      const payload = JSON.parse(payloadJson || '{}');
      if (payload.positionSec > 3 && payload.mediaKey) {
        updateContinuePosition('', payload.mediaKey, payload.positionSec, payload.durationSec || 0);
      }
      if (payload.completed && currentMovie) {
        setKeyWatched(getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, currentMovie.selectedEpisode), true);
        renderMovieHeader();
        if (displayedItems.length > 0 && activeTab === 'find') renderMovieCards(displayedItems);
      }
      if (currentMovie) {
        if (payload.addedSubJson) {
          try {
            const added = JSON.parse(payload.addedSubJson);
            if (added && added.url && !currentMovie.subtitles.some(s => s.url === added.url)) {
              currentMovie.subtitles.push(added);
            }
          } catch (_) {}
        }
        if (typeof payload.subtitleIndex === 'number' && payload.subtitleIndex >= -1) {
          currentMovie.selectedSubtitleIndex = payload.subtitleIndex;
        }
        if (typeof payload.subtitleOffsetMs === 'number') {
          currentMovie.subtitleOffsetMs = payload.subtitleOffsetMs;
        }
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
        const isStale = !item.streamUrl || ageMs > 20 * 60 * 1000 || /ultra/i.test(item.quality || '');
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
    els.tabDownloads.setAttribute('aria-selected', String(tab === 'downloads'));
    els.tabWeb.setAttribute('aria-selected', 'false');
    els.tabRemote.setAttribute('aria-selected', String(tab === 'remote'));
    els.viewFind.hidden = tab !== 'find';
    els.viewDownloads.hidden = tab !== 'downloads';
    els.viewMovie.hidden = tab !== 'movie';
    els.viewRemote.hidden = tab !== 'remote';
    if (tab === 'remote') syncRemoteMovieControls();
    if (tab === 'downloads') refreshDownloadsFromNative();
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
      ytsId: item.ytsId || 0,
      trailerId: item.trailerId || '',
      url: item.url || '',
      title: item.title || 'Loading...',
      origTitle: '',
      year: item.year || 0,
      yearText: item.yearText || (item.year ? String(item.year) : ''),
      ratingNum: item.rating || 0,
      ratingText: item.ratingText || '',
      genres: Array.isArray(item.genres) ? item.genres.slice() : [],
      posterUrl: item.posterUrl || '',
      backdropUrl: item.backdropUrl || item.posterUrl || '',
      meta: item.meta || [item.yearText, Array.isArray(item.genres) ? item.genres.slice(0, 3).join(', ') : ''].filter(Boolean).join(' · '),
      rating: item.ratingText ? ('IMDb ★ ' + item.ratingText) : '',
      description: item.description || '',
      awards: '',
      directors: [],
      writers: [],
      castList: [],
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
      selectedSubtitleIndex: -1,
      subtitleOffsetMs: 0,
      episodeMetaMap: {}
    };

    els.episodesSection.hidden = true;
    els.episodesList.textContent = '';
    els.similarSection.hidden = true;
    els.similarList.textContent = '';
    renderMovieHeader();
    els.detailDesc.classList.remove('expanded');
    els.detailControls.hidden = true;
    els.detailStatus.textContent = item.url
      ? 'Loading audio tracks, resolutions & subtitles...'
      : 'Finding streams for "' + currentMovie.title + '"...';
    switchTab('movie');
    window.scrollTo(0, 0);

    const movieRef = currentMovie;
    // Fetch rich IMDb metadata (director, writer, cast, awards, trailer, runtime, country) + Wikidata (budget, box office) + More Like This
    if (movieRef.imdbId) {
      enrichMovieMetadata(movieRef);
      loadSimilarTitles(movieRef);
    }

    // If opened from IMDb (no rezka.ag URL yet), resolve on rezka.ag automatically
    if (!movieRef.url) {
      const resolvedUrl = await resolveOnRezka(item.title, item.year, item.type);
      if (currentMovie !== movieRef) return;
      if (!resolvedUrl) {
        els.detailStatus.textContent = 'Could not auto-match on rezka.ag. Tap "Open on website" or search in Russian.';
        movieRef.url = catalog.buildSearchUrl(settings.mirror, item.title);
        return;
      }
      movieRef.url = resolvedUrl;
      els.detailStatus.textContent = 'Loading audio tracks, resolutions & subtitles...';
    }

    if (!native || !native.loadRezkaMovie) {
      openInWebOverlay(movieRef.url, movieRef.title, movieRef.posterUrl);
      return;
    }

    try {
      const rawJson = await callNativeAsync(id => native.loadRezkaMovie(id, movieRef.url));
      if (currentMovie !== movieRef) return;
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

      const prefTrans = !item.savedTranslatorId
        ? imdb.matchPreferredAudio(currentMovie.translators, settings.prefAudio)
        : null;
      const activeTrans = (item.savedTranslatorId && currentMovie.translators.find(t => String(t.id) === String(item.savedTranslatorId)))
        || prefTrans
        || currentMovie.translators.find(t => t.active) || currentMovie.translators[0];
      const switchedByPrefAudio = Boolean(prefTrans && !prefTrans.active);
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
      currentMovie.selectedQualityIndex = imdb.matchPreferredQuality(currentMovie.streams, settings.prefQuality);
      currentMovie.selectedSubtitleIndex = imdb.matchPreferredSubtitle(currentMovie.subtitles, settings.prefSub);

      renderMovieHeader();
      renderRichEpisodesList();
      const needRestoreSelection = Boolean(item.savedTranslatorId || item.savedSeason || item.savedEpisode || switchedByPrefAudio);
      if ((currentMovie.streams.length === 0 || needRestoreSelection) && currentMovie.id && currentMovie.selectedTranslatorId) {
        await refreshStreamsForSelection(item.autoPlay ? (lastCastState.connected ? 'recast' : 'phoneResume') : null, item.resumeSec || 0);
      } else {
        await maybeAutoFetchPreferredSubtitle(currentMovie);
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

    // 1. Cinemeta full meta (director, writer, cast, awards, trailers, runtime, country, full plot)
    const metaUrl = imdb.buildMetaUrl(type, imdbId);
    if (metaUrl) {
      fetchJsonSafe(metaUrl).then((res) => {
        if (!res || !res.meta || currentMovie !== movieRef) return;
        const m = res.meta;
        if (m.description) movieRef.description = m.description;
        if (m.awards) movieRef.awards = String(m.awards).trim();
        if (Array.isArray(m.director) && m.director.length) {
          movieRef.directors = m.director.slice(0, 3);
          movieRef.director = movieRef.directors.join(', ');
        }
        if (Array.isArray(m.writer) && m.writer.length) {
          movieRef.writers = m.writer.slice(0, 3);
          movieRef.writer = movieRef.writers.join(', ');
        }
        if (Array.isArray(m.cast) && m.cast.length) {
          movieRef.castList = m.cast.slice(0, 6);
          movieRef.cast = movieRef.castList.join(', ');
        }
        if (Array.isArray(m.trailers) && m.trailers.length && !movieRef.trailerId) {
          const t = m.trailers.find(x => x && x.source);
          if (t) movieRef.trailerId = String(t.source).trim();
        }
        if (Array.isArray(m.genres) && m.genres.length && movieRef.genres.length === 0) {
          movieRef.genres = m.genres.slice();
          loadSimilarTitles(movieRef);
        }
        if (m.country) movieRef.country = String(m.country);
        if (m.runtime) movieRef.runtime = String(m.runtime);
        if (m.imdbRating && !movieRef.rating) {
          movieRef.rating = 'IMDb ★ ' + m.imdbRating;
          movieRef.ratingText = String(m.imdbRating);
          movieRef.ratingNum = parseFloat(m.imdbRating) || 0;
        }
        if (m.background && !movieRef.backdropUrl) movieRef.backdropUrl = m.background;
        if (Array.isArray(m.videos) && m.videos.length) {
          movieRef.episodeMetaMap = imdb.parseSeriesEpisodes(m);
        }
        const metaParts = [m.releaseInfo || m.year, m.runtime, Array.isArray(m.genres) ? m.genres.slice(0, 3).join(', ') : ''].filter(Boolean);
        if (metaParts.length) movieRef.meta = metaParts.join(' · ');
        renderMovieHeader();
        renderRichEpisodesList();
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

  async function loadSimilarTitles(movieRef) {
    if (!movieRef || movieRef._similarLoaded) return;
    const similar = [];
    const seen = new Set([movieRef.imdbId || '']);

    // For movies: try YTS movie_suggestions first (look up ytsId by imdbId if needed)
    if (!movieRef.isSeries && movieRef.imdbId) {
      let ytsId = movieRef.ytsId;
      if (!ytsId) {
        const lookup = await fetchJsonSafe(imdb.buildYtsLookupByImdbUrl(movieRef.imdbId));
        const first = lookup && lookup.data && Array.isArray(lookup.data.movies) ? lookup.data.movies[0] : null;
        if (first) {
          ytsId = Number(first.id) || 0;
          movieRef.ytsId = ytsId;
          if (!movieRef.trailerId && first.yt_trailer_code) {
            movieRef.trailerId = String(first.yt_trailer_code).trim();
            if (currentMovie === movieRef) renderMovieHeader();
          }
        }
      }
      if (ytsId) {
        const sugg = await fetchJsonSafe(imdb.buildYtsSuggestionsUrl(ytsId));
        if (sugg && sugg.data && Array.isArray(sugg.data.movies)) {
          for (const m of sugg.data.movies) {
            const norm = imdb.normalizeYtsMovie(m);
            if (norm.imdbId && !seen.has(norm.imdbId)) {
              seen.add(norm.imdbId);
              similar.push(norm);
            }
          }
        }
      }
    }

    // Supplement or fallback using primary genre from Cinemeta
    if (similar.length < 8 && Array.isArray(movieRef.genres) && movieRef.genres.length > 0) {
      const type = movieRef.isSeries ? 'series' : 'movie';
      const urls = imdb.buildCinemetaUrls({ type, genre: movieRef.genres[0], sort: 'rating', page: 1 });
      const res = await fetchJsonSafe(urls[0]);
      if (res && Array.isArray(res.metas)) {
        for (const m of res.metas) {
          const norm = imdb.normalizeCinemetaItem(m, type);
          if (norm.imdbId && !seen.has(norm.imdbId)) {
            seen.add(norm.imdbId);
            similar.push(norm);
            if (similar.length >= 12) break;
          }
        }
      }
    }

    if (currentMovie !== movieRef || similar.length === 0) return;
    movieRef._similarLoaded = true;
    els.similarList.textContent = '';
    for (const sim of similar.slice(0, 12)) {
      const card = document.createElement('div');
      card.className = 'similar-card';
      const img = document.createElement('img');
      img.className = 'similar-poster';
      img.src = sim.posterUrl;
      img.alt = '';
      img.loading = 'lazy';
      if (sim.fallbackPoster && sim.fallbackPoster !== sim.posterUrl) {
        img.onerror = () => { img.onerror = null; img.src = sim.fallbackPoster; };
      }
      card.appendChild(img);
      const t = document.createElement('p');
      t.className = 'similar-title';
      t.textContent = sim.title;
      card.appendChild(t);
      const metaText = [sim.yearText, sim.ratingText ? ('★ ' + sim.ratingText) : ''].filter(Boolean).join(' · ');
      if (metaText) {
        const mp = document.createElement('p');
        mp.className = 'similar-meta';
        mp.textContent = metaText;
        card.appendChild(mp);
      }
      card.addEventListener('click', () => openMovieDetails(sim));
      els.similarList.appendChild(card);
    }
    els.similarSection.hidden = false;
  }

  async function openPersonFilmography(personName) {
    const clean = String(personName || '').trim();
    if (!clean) return;
    const seq = ++querySeq;
    switchTab('find');
    window.scrollTo(0, 0);
    queryState.preset = '';
    queryState.collection = '';
    queryState.query = '';
    els.searchInput.value = '';
    if (els.searchClearBtn) els.searchClearBtn.hidden = true;
    syncFilterUI();
    els.resultsTitle.textContent = 'Filmography · ' + clean;
    els.resultCount.textContent = '';
    els.searchSummary.hidden = false;
    els.searchSummary.textContent = 'Loading movies & series for ' + clean + '...';
    renderSkeletonCards(6);
    els.loadMoreBtn.hidden = true;

    try {
      const suggest = await fetchJsonSafe(imdb.buildImdbPersonSuggestUrl(clean));
      if (seq !== querySeq) return;
      const nmId = imdb.extractPersonNmId(suggest, clean);
      let items = [];
      if (nmId) {
        const wd = await fetchJsonSafe(imdb.buildWikidataFilmographyUrl(nmId));
        if (seq !== querySeq) return;
        items = imdb.parseWikidataFilmography(wd);
      }
      displayedItems = items;
      els.resultCount.textContent = items.length + (items.length === 1 ? ' title' : ' titles');
      if (items.length === 0) {
        els.searchSummary.textContent = 'Could not load filmography for ' + clean + '.';
        renderFallbackEmpty('Try searching the title directly in the search bar.', '');
      } else {
        renderMovieCards(items);
      }
    } catch (err) {
      if (seq !== querySeq) return;
      els.searchSummary.textContent = 'Filmography lookup failed: ' + err.message;
      renderFallbackEmpty('Check your connection and try again.', '');
    }
  }

  async function maybeAutoFetchPreferredSubtitle(movieRef) {
    if (!movieRef || !settings.prefSub || settings.prefSub === 'off') return;
    if (movieRef.selectedSubtitleIndex >= 0 || !movieRef.imdbId) return;
    const url = imdb.buildOpenSubtitlesUrl(
      movieRef.isSeries ? 'series' : 'movie',
      movieRef.imdbId,
      movieRef.selectedSeason,
      movieRef.selectedEpisode
    );
    const json = await fetchJsonSafe(url);
    if (currentMovie !== movieRef) return;
    const online = imdb.parseOpenSubtitlesResponse(json);
    const matchIdx = imdb.matchPreferredSubtitle(online, settings.prefSub);
    if (matchIdx >= 0) {
      const picked = online[matchIdx];
      let idx = movieRef.subtitles.findIndex(x => x.url === picked.url);
      if (idx < 0) {
        movieRef.subtitles.push(picked);
        idx = movieRef.subtitles.length - 1;
      }
      movieRef.selectedSubtitleIndex = idx;
    }
  }

  function renderRichEpisodesList() {
    if (!currentMovie || !currentMovie.isSeries) {
      els.episodesSection.hidden = true;
      return;
    }
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    if (!eps.length) {
      els.episodesSection.hidden = true;
      return;
    }
    const metaMap = currentMovie.episodeMetaMap || {};
    const seasonNum = currentMovie.selectedSeason || '1';
    els.episodesHeading.textContent = 'Season ' + seasonNum + ' Episodes';
    els.episodesCount.textContent = eps.length + (eps.length === 1 ? ' episode' : ' episodes');
    els.episodesList.textContent = '';

    for (const ep of eps) {
      const m = metaMap[seasonNum + ':' + ep.episode] || null;
      const isActive = String(ep.episode) === String(currentMovie.selectedEpisode);
      const watched = isKeyWatched(getEpisodeWatchedKey(currentMovie, seasonNum, ep.episode));

      const card = document.createElement('div');
      card.className = 'ep-card' + (isActive ? ' active' : '');

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'ep-thumb-wrap';
      if (m && m.thumbnail) {
        const img = document.createElement('img');
        img.className = 'ep-thumb';
        img.src = m.thumbnail;
        img.alt = '';
        img.loading = 'lazy';
        thumbWrap.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'ep-thumb-fallback';
        ph.textContent = 'E' + ep.episode;
        thumbWrap.appendChild(ph);
      }
      if (watched) {
        const dot = document.createElement('span');
        dot.className = 'ep-watched-dot';
        dot.textContent = '✓';
        thumbWrap.appendChild(dot);
      }
      card.appendChild(thumbWrap);

      const body = document.createElement('div');
      body.className = 'ep-body';
      const titleRow = document.createElement('div');
      titleRow.className = 'ep-title-row';
      const strong = document.createElement('strong');
      strong.textContent = 'E' + ep.episode + ' · ' + ((m && m.name) ? m.name : ep.name);
      titleRow.appendChild(strong);
      if (m && m.released) {
        const dt = document.createElement('span');
        dt.className = 'ep-date';
        dt.textContent = m.released;
        titleRow.appendChild(dt);
      }
      body.appendChild(titleRow);

      if (m && m.overview) {
        const ov = document.createElement('p');
        ov.className = 'ep-overview';
        ov.textContent = m.overview;
        body.appendChild(ov);
      }
      card.appendChild(body);

      card.addEventListener('click', () => {
        currentMovie.selectedEpisode = ep.episode;
        renderRichEpisodesList();
        renderMovieHeader();
        refreshStreamsForSelection(null);
      });
      els.episodesList.appendChild(card);
    }
    els.episodesSection.hidden = false;
  }

  async function loadReleaseRadar() {
    const candidates = [];
    const seen = new Set();
    const pushSeries = (item) => {
      if (!item || !item.imdbId || !/^tt\d+$/i.test(item.imdbId)) return;
      if (!(item.isSeries || item.type === 'series' || item.kind === 'Series')) return;
      if (seen.has(item.imdbId)) return;
      seen.add(item.imdbId);
      candidates.push(item);
    };
    for (const c of loadContinueList()) pushSeries(c);
    for (const w of loadWatchlist()) pushSeries(w);

    if (candidates.length === 0) {
      els.radarSection.hidden = true;
      return;
    }

    const recentCards = [];
    const results = await Promise.all(
      candidates.slice(0, 8).map(async (s) => {
        const res = await fetchJsonSafe(imdb.buildMetaUrl('series', s.imdbId));
        return { series: s, meta: res && res.meta ? res.meta : null };
      })
    );
    for (const entry of results) {
      if (!entry.meta) continue;
      const eps = imdb.getRecentEpisodes(entry.meta, Date.now(), 45);
      if (eps.length > 0) {
        recentCards.push({ series: entry.series, meta: entry.meta, ep: eps[0] });
      }
    }
    recentCards.sort((a, b) => b.ep.releasedMs - a.ep.releasedMs);

    els.radarList.textContent = '';
    els.radarSection.hidden = recentCards.length === 0;
    els.radarCount.textContent = recentCards.length + ' recent';

    for (const item of recentCards) {
      const card = document.createElement('article');
      card.className = 'radar-card';

      const wrap = document.createElement('div');
      wrap.className = 'radar-thumb-wrap';
      const thumbUrl = item.ep.thumbnail || item.series.backdropUrl || item.series.posterUrl;
      if (thumbUrl) {
        const img = document.createElement('img');
        img.className = 'radar-thumb';
        img.src = thumbUrl;
        img.alt = '';
        img.loading = 'lazy';
        wrap.appendChild(img);
      }
      const badge = document.createElement('span');
      badge.className = 'radar-badge';
      badge.textContent = 'S' + item.ep.season + ' · E' + item.ep.episode;
      wrap.appendChild(badge);
      if (item.ep.released) {
        const dt = document.createElement('span');
        dt.className = 'radar-date';
        dt.textContent = item.ep.released;
        wrap.appendChild(dt);
      }
      card.appendChild(wrap);

      const info = document.createElement('div');
      info.className = 'radar-info';
      const st = document.createElement('strong');
      st.textContent = item.meta.name || item.series.title;
      info.appendChild(st);
      const sm = document.createElement('small');
      sm.textContent = item.ep.name;
      info.appendChild(sm);
      card.appendChild(info);

      card.addEventListener('click', () => {
        openMovieDetails({
          imdbId: item.series.imdbId,
          title: item.meta.name || item.series.title,
          url: item.series.pageUrl || item.series.url || '',
          posterUrl: item.series.posterUrl || imdb.hdPosterUrl(item.series.imdbId, ''),
          backdropUrl: item.series.backdropUrl || imdb.hdBackdropUrl(item.series.imdbId, ''),
          type: 'series',
          savedSeason: String(item.ep.season),
          savedEpisode: String(item.ep.episode)
        });
      });
      els.radarList.appendChild(card);
    }
  }

  async function resolveOnRezka(title, year, type) {
    const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
    const queries = year ? [title + ' ' + year, title] : [title];
    for (let mi = 0; mi < mirrors.length; mi++) {
      const m = mirrors[mi];
      let mirrorReachable = false;
      for (const q of queries) {
        try {
          const html = await nativeFetchText(catalog.buildSearchUrl(m, q));
          if (catalog.isBotChallenge(html)) continue;
          mirrorReachable = true;
          const hits = catalog.parseRezkaListing(html, m);
          const match = imdb.pickBestRezkaMatch(hits, title, year, type);
          if (match && match.url) {
            if (mi > 0) showToast('Using backup mirror: ' + m.replace(/^https?:\/\//, ''));
            return match.url;
          }
        } catch (_) {}
      }
      if (mirrorReachable) break;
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
      currentMovie.selectedQualityIndex = matchIdx >= 0
        ? matchIdx
        : imdb.matchPreferredQuality(currentMovie.streams, settings.prefQuality);
      if (currentMovie.selectedSubtitleIndex >= currentMovie.subtitles.length || currentMovie.selectedSubtitleIndex < 0) {
        currentMovie.selectedSubtitleIndex = imdb.matchPreferredSubtitle(currentMovie.subtitles, settings.prefSub);
      }
      await maybeAutoFetchPreferredSubtitle(currentMovie);

      renderRichEpisodesList();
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

    // Watchlist, Rate, Trailer & Watched buttons
    const saved = isInWatchlist(currentMovie);
    els.detailWatchlistBtn.textContent = saved ? '♥ In My List' : '+ My List';
    els.detailWatchlistBtn.classList.toggle('saved', saved);

    const myRate = getPersonalRating(getTitleKey(currentMovie));
    els.detailRateBtn.textContent = myRate ? ('★ ' + myRate.score + '/10') : '★ Rate';
    els.detailRateBtn.classList.toggle('active', Boolean(myRate));
    if (myRate && myRate.note) {
      els.detailMyNote.textContent = 'My note: ' + myRate.note;
      els.detailMyNote.hidden = false;
    } else {
      els.detailMyNote.hidden = true;
    }

    els.detailTrailerBtn.hidden = !currentMovie.trailerId;

    const wKey = getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, currentMovie.selectedEpisode);
    const watched = isKeyWatched(wKey);
    els.detailWatchedBtn.textContent = watched ? '✓ Watched' : '✓ Watch';
    els.detailWatchedBtn.classList.toggle('active', watched);

    // Rich facts grid (clickable Director/Writer/Cast chips + Country, Budget, Box Office)
    const facts = [];
    if (currentMovie.directors && currentMovie.directors.length) {
      facts.push({ label: 'Director', people: currentMovie.directors, wide: false });
    } else if (currentMovie.director) {
      facts.push({ label: 'Director', value: currentMovie.director, wide: false });
    }
    if (currentMovie.country) facts.push({ label: 'Country', value: currentMovie.country, wide: false });
    if (currentMovie.budget) facts.push({ label: 'Budget', value: currentMovie.budget, wide: false });
    if (currentMovie.revenue) facts.push({ label: 'Box Office', value: currentMovie.revenue, wide: false });
    if (currentMovie.writers && currentMovie.writers.length && currentMovie.writer !== currentMovie.director) {
      facts.push({ label: 'Writer', people: currentMovie.writers, wide: true });
    }
    if (currentMovie.castList && currentMovie.castList.length) {
      facts.push({ label: 'Cast', people: currentMovie.castList, wide: true });
    } else if (currentMovie.cast) {
      facts.push({ label: 'Cast', value: currentMovie.cast, wide: true });
    }

    els.detailFacts.textContent = '';
    els.detailFacts.hidden = facts.length === 0;
    for (const f of facts) {
      const cell = document.createElement('div');
      cell.className = 'fact-cell' + (f.wide ? ' wide' : '');
      const lbl = document.createElement('span');
      lbl.className = 'fact-label';
      lbl.textContent = f.label;
      cell.appendChild(lbl);
      if (Array.isArray(f.people)) {
        const wrap = document.createElement('div');
        wrap.className = 'person-chip-wrap';
        for (const name of f.people) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'person-chip';
          btn.textContent = name;
          btn.addEventListener('click', () => openPersonFilmography(name));
          wrap.appendChild(btn);
        }
        cell.appendChild(wrap);
      } else {
        const val = document.createElement('span');
        val.className = 'fact-val';
        val.textContent = f.value;
        cell.appendChild(val);
      }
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

    // Subtitles picker pill (always available when streams exist or imdbId can search OpenSubtitles)
    if (currentMovie.subtitles.length > 0 || currentMovie.imdbId || currentMovie.streams.length > 0) {
      els.subPickerBtn.hidden = false;
      const sub = currentMovie.selectedSubtitleIndex >= 0
        ? currentMovie.subtitles[currentMovie.selectedSubtitleIndex] : null;
      const off = currentMovie.subtitleOffsetMs ? (' · ' + formatSubOffset(currentMovie.subtitleOffsetMs)) : '';
      els.subPickerVal.textContent = sub ? (sub.label + off) : 'Off (or Find Online)';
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
      els.detailDownloadBtn.disabled = false;
      els.detailStatus.textContent = (tvConnected ? ('Output: ' + tvName) : 'Output: This phone')
        + ' · ' + chosen.quality
        + (currentMovie.subtitles.length > 0 ? (' · ' + currentMovie.subtitles.length + ' subtitle(s)') : '');
    } else {
      els.detailControls.hidden = false;
      els.detailPlayBtn.disabled = true;
      els.detailDownloadBtn.disabled = true;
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

    if (native && native.castWithSubtitlesFull) {
      native.castWithSubtitlesFull(
        chosen.url, displayTitle, subtitleLine, currentMovie.posterUrl || '',
        chosen.mimeType, currentMovie.url,
        JSON.stringify(currentMovie.subtitles || []),
        currentMovie.selectedSubtitleIndex,
        Number(currentMovie.subtitleOffsetMs) || 0,
        Number(startSec) || 0,
        hasNextEpisode()
      );
      syncRemoteMovieControls();
      switchTab('remote');
    } else if (native && native.castWithSubtitles) {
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

    if (native && native.playOnPhoneV3) {
      native.playOnPhoneV3(
        chosen.url,
        chosen.mp4Url || '',
        displayTitle,
        currentMovie.url,
        Number(startSec) || 0,
        JSON.stringify(currentMovie.streams.map(s => s.quality)),
        currentMovie.selectedQualityIndex,
        JSON.stringify((currentMovie.translators || []).map(t => ({ id: t.id, name: t.name }))),
        String(currentMovie.selectedTranslatorId || ''),
        JSON.stringify(currentMovie.subtitles || []),
        currentMovie.selectedSubtitleIndex,
        Number(currentMovie.subtitleOffsetMs) || 0,
        hasPrev,
        hasNext,
        mKey,
        String(currentMovie.imdbId || ''),
        Boolean(currentMovie.isSeries),
        String(currentMovie.selectedSeason || ''),
        String(currentMovie.selectedEpisode || ''),
        Boolean(settings.autoNext)
      );
    } else if (native && native.playOnPhoneFull) {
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

    if (hasTracks || hasMovie) {
      els.remoteSubBtn.hidden = false;
      let activeLabel = 'Off';
      if (hasTracks && lastCastState.activeTrackId > 0) {
        const found = lastCastState.tracks.find(t => Number(t.id) === Number(lastCastState.activeTrackId));
        if (found) activeLabel = found.name;
      } else if (hasMovie && currentMovie.selectedSubtitleIndex >= 0 && currentMovie.subtitles[currentMovie.selectedSubtitleIndex]) {
        activeLabel = currentMovie.subtitles[currentMovie.selectedSubtitleIndex].label;
      }
      if (hasMovie && currentMovie.subtitleOffsetMs) {
        activeLabel += ' (' + formatSubOffset(currentMovie.subtitleOffsetMs) + ')';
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
  let featuredItem = null;

  function setSliderFill(slider) {
    if (!slider) return;
    const min = Number(slider.min) || 0;
    const max = Number(slider.max) || 100;
    const val = Number(slider.value) || 0;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    slider.style.setProperty('--pct', pct.toFixed(1) + '%');
  }

  function renderFeaturedHero(items) {
    if (!els.featuredHero) return;
    if (queryState.query || queryState.collection === 'watchlist' || !Array.isArray(items) || items.length === 0) {
      featuredItem = null;
      els.featuredHero.hidden = true;
      return;
    }
    const pick = items.find(x => x && x.imdbId && (x.backdropUrl || x.posterUrl)) || items[0];
    if (!pick) {
      featuredItem = null;
      els.featuredHero.hidden = true;
      return;
    }
    featuredItem = pick;
    const bg = pick.backdropUrl || pick.posterUrl || '';
    els.featuredBackdrop.src = bg;
    if (pick.posterUrl && pick.posterUrl !== bg) {
      els.featuredBackdrop.onerror = () => {
        els.featuredBackdrop.onerror = null;
        els.featuredBackdrop.src = pick.posterUrl;
      };
    }
    els.featuredRating.textContent = pick.ratingText ? ('★ ' + pick.ratingText) : (pick.kind || 'Movie');
    els.featuredMeta.textContent = [pick.yearText, Array.isArray(pick.genres) ? pick.genres.slice(0, 2).join(' · ') : ''].filter(Boolean).join(' · ');
    els.featuredTitle.textContent = pick.title;
    els.featuredDesc.textContent = pick.description || 'Tap to view trailer, cast, subtitles & HD streams.';
    const saved = isInWatchlist(pick);
    els.featuredSaveBtn.textContent = saved ? '♥ In My List' : '+ My List';
    els.featuredSaveBtn.classList.toggle('saved', saved);
    els.featuredHero.hidden = false;
  }

  const PRESET_CONFIGS = {
    top_movies: { label: '★ IMDb Top Movies', collection: '', type: 'movie', sort: 'rating', minRating: '8.0', genre: '', year: '' },
    top_series: { label: '★ IMDb Top Series', collection: '', type: 'series', sort: 'rating', minRating: '8.0', genre: '', year: '' },
    watchlist: { label: '♥ My List', collection: 'watchlist', type: '', sort: 'popular', minRating: '', genre: '', year: '' },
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
    if (els.searchClearBtn) els.searchClearBtn.hidden = true;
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
    if (!url) return null;
    const cached = jsonCache.get(url);
    if (cached && (Date.now() - cached.ts) < JSON_CACHE_TTL_MS) {
      return cached.data;
    }
    try {
      const txt = await nativeFetchText(url);
      const data = JSON.parse(txt);
      if (data && jsonCache.size >= 80) {
        const firstKey = jsonCache.keys().next().value;
        if (firstKey !== undefined) jsonCache.delete(firstKey);
      }
      if (data) jsonCache.set(url, { ts: Date.now(), data });
      return data;
    } catch (_) {
      return null;
    }
  }

  function renderSkeletonCards(count) {
    if (els.featuredHero) els.featuredHero.hidden = true;
    els.results.textContent = '';
    for (let i = 0; i < count; i++) {
      const sk = document.createElement('div');
      sk.className = 'skeleton-card';
      sk.setAttribute('aria-hidden', 'true');
      els.results.appendChild(sk);
    }
  }

  async function runImdbQuery(append) {
    const seq = ++querySeq;
    if (!append) queryState.page = 1;
    syncFilterUI();
    els.searchButton.disabled = true;
    els.loadMoreBtn.disabled = true;
    els.resultsTitle.textContent = buildHeading();

    if (!append) {
      displayedItems = [];
      els.resultCount.textContent = '';
      els.searchSummary.hidden = true;
      renderSkeletonCards(6);
      els.loadMoreBtn.hidden = true;
    }

    try {
      // Saved Watchlist ("My List")
      if (!queryState.query && queryState.collection === 'watchlist') {
        const saved = loadWatchlist();
        const filtered = (queryState.genre || queryState.year || queryState.minRating || queryState.type)
          ? imdb.applyFiltersAndSort(saved, queryState)
          : saved;
        displayedItems = filtered;
        els.resultCount.textContent = displayedItems.length + (displayedItems.length === 1 ? ' title' : ' titles');
        if (displayedItems.length === 0) {
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = saved.length === 0
            ? 'Your list is empty. Tap the ♡ icon on any poster to save it for later.'
            : 'No saved titles match those filters.';
          renderFallbackEmpty(saved.length === 0 ? 'Save movies and series to watch later.' : 'Try clearing filters.', '');
        } else {
          renderMovieCards(displayedItems);
        }
        els.loadMoreBtn.hidden = true;
        return;
      }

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
        if (seq !== querySeq) return;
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
        if (seq !== querySeq) return;
        for (const res of results) {
          if (res && Array.isArray(res.metas)) {
            for (const m of res.metas) {
              rawItems.push(imdb.normalizeCinemetaItem(m, queryState.type));
            }
          }
        }
      }

      if (seq !== querySeq) return;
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
      if (seq !== querySeq) return;
      els.searchSummary.hidden = false;
      els.searchSummary.textContent = 'Could not load IMDb catalog: ' + err.message;
      renderFallbackEmpty('Check your connection and try again.', '');
    } finally {
      if (seq === querySeq) {
        els.searchButton.disabled = false;
        els.loadMoreBtn.disabled = false;
      }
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
    renderFeaturedHero(items);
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
      if (isKeyWatched(getTitleKey(item))) {
        const wTag = document.createElement('span');
        wTag.className = 'watched-tag';
        wTag.textContent = '✓';
        badges.appendChild(wTag);
      }
      const myR = getPersonalRating(getTitleKey(item));
      if (myR) {
        const rTag = document.createElement('span');
        rTag.className = 'my-rating-tag';
        rTag.textContent = '★' + myR.score;
        badges.appendChild(rTag);
      }
      media.appendChild(badges);

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      const savedNow = isInWatchlist(item);
      saveBtn.className = 'poster-save-btn' + (savedNow ? ' saved' : '');
      saveBtn.setAttribute('aria-label', savedNow ? 'Remove from My List' : 'Save to My List');
      saveBtn.textContent = savedNow ? '♥' : '♡';
      saveBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nowSaved = toggleWatchlist(item);
        saveBtn.classList.toggle('saved', nowSaved);
        saveBtn.textContent = nowSaved ? '♥' : '♡';
        if (queryState.collection === 'watchlist') runImdbQuery(false);
      });
      media.appendChild(saveBtn);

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
      if (els.remoteBackdrop) {
        els.remoteBackdrop.style.backgroundImage = 'url("' + state.posterUrl.replace(/"/g, '') + '")';
      }
      if (els.miniPoster) {
        els.miniPoster.src = state.posterUrl;
        els.miniPoster.hidden = false;
      }
    } else {
      els.remotePoster.hidden = true;
      els.remotePosterPlaceholder.hidden = false;
      if (els.remoteBackdrop) els.remoteBackdrop.style.backgroundImage = 'none';
      if (els.miniPoster) els.miniPoster.hidden = true;
    }

    const dur = activeMedia ? Math.max(0, Number(state.durationSec) || 0) : 0;
    const pos = activeMedia ? Math.max(0, Number(state.positionSec) || 0) : 0;
    if (!isSeeking) {
      els.seekSlider.max = dur > 0 ? Math.floor(dur) : 100;
      els.seekSlider.value = dur > 0 ? Math.min(Math.floor(pos), Math.floor(dur)) : 0;
      setSliderFill(els.seekSlider);
      els.timeElapsed.textContent = catalog.formatTime(pos);
    }
    els.timeDuration.textContent = catalog.formatTime(dur);
    if (els.miniProgressFill) {
      const miniPct = dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0;
      els.miniProgressFill.style.width = miniPct.toFixed(1) + '%';
    }

    els.playPauseSvg.textContent = '';
    const ppPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    ppPath.setAttribute('d', playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z');
    els.playPauseSvg.appendChild(ppPath);
    els.miniPlayPause.textContent = playing ? '⏸' : '▶';

    const volPct = Math.round((Number(state.volume) || 0) * 100);
    if (!isSlidingVol) {
      els.volumeSlider.value = volPct;
      setSliderFill(els.volumeSlider);
    }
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
      eps.map(e => {
        const watched = isKeyWatched(getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, e.episode));
        return { value: e.episode, label: (watched ? '✓ ' : '') + e.name };
      }),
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

  async function openOnlineSubtitlesSheet(isRemote) {
    if (!currentMovie || !currentMovie.imdbId) {
      showToast('No IMDb ID available for online subtitle lookup.');
      return;
    }
    showToast('Searching OpenSubtitles...');
    const url = imdb.buildOpenSubtitlesUrl(
      currentMovie.isSeries ? 'series' : 'movie',
      currentMovie.imdbId,
      currentMovie.selectedSeason,
      currentMovie.selectedEpisode
    );
    const json = await fetchJsonSafe(url);
    const found = imdb.parseOpenSubtitlesResponse(json);
    if (!found.length) {
      showToast('No online subtitles found for this title.');
      return;
    }
    openSheet(
      'Online Subtitles (OpenSubtitles)',
      found.map((s, idx) => ({ value: String(idx), label: s.label })),
      '',
      (val) => {
        const picked = found[Number(val)];
        if (!picked || !currentMovie) return;
        let idx = currentMovie.subtitles.findIndex(x => x.url === picked.url);
        if (idx < 0) {
          currentMovie.subtitles.push(picked);
          idx = currentMovie.subtitles.length - 1;
        }
        currentMovie.selectedSubtitleIndex = idx;
        renderMovieControls();
        syncRemoteMovieControls();
        showToast('Selected: ' + picked.label);
        if (isRemote && lastCastState.connected) {
          castCurrentMovie(lastCastState.positionSec || 0);
        }
      }
    );
  }

  function openSubtitleSyncSheet(isRemote) {
    if (!currentMovie) return;
    const opts = [
      { value: '-2000', label: '-2.0s (earlier)' },
      { value: '-500', label: '-0.5s (earlier)' },
      { value: 'reset', label: 'Reset (0.0s)' },
      { value: '500', label: '+0.5s (later)' },
      { value: '2000', label: '+2.0s (later)' }
    ];
    openSheet('Subtitle Sync · ' + formatSubOffset(currentMovie.subtitleOffsetMs), opts, '', (val) => {
      if (val === 'reset') currentMovie.subtitleOffsetMs = 0;
      else currentMovie.subtitleOffsetMs = (currentMovie.subtitleOffsetMs || 0) + Number(val);
      renderMovieControls();
      syncRemoteMovieControls();
      showToast('Subtitle sync: ' + formatSubOffset(currentMovie.subtitleOffsetMs));
      if (isRemote && lastCastState.connected && currentMovie.selectedSubtitleIndex >= 0) {
        castCurrentMovie(lastCastState.positionSec || 0);
      }
    });
  }

  function openSubtitlesSheet(isRemote) {
    const tracks = Array.isArray(lastCastState.tracks) ? lastCastState.tracks : [];
    const hasMovie = Boolean(currentMovie);
    const opts = [{ value: '-1', label: 'Off' }];
    let currentVal = '-1';

    if (isRemote && tracks.length > 0) {
      for (const t of tracks) opts.push({ value: 'track:' + t.id, label: t.name });
      currentVal = lastCastState.activeTrackId > 0 ? ('track:' + lastCastState.activeTrackId) : '-1';
    } else if (hasMovie) {
      for (let i = 0; i < currentMovie.subtitles.length; i++) {
        opts.push({ value: 'idx:' + i, label: currentMovie.subtitles[i].label });
      }
      currentVal = currentMovie.selectedSubtitleIndex >= 0 ? ('idx:' + currentMovie.selectedSubtitleIndex) : '-1';
    }

    if (hasMovie && currentMovie.imdbId) {
      opts.push({ value: '__online__', label: '🔍 Find more subtitles online…' });
    }
    if (hasMovie) {
      opts.push({ value: '__sync__', label: '⏱ Timing sync (' + formatSubOffset(currentMovie.subtitleOffsetMs) + ')' });
    }

    openSheet('Subtitles', opts, currentVal, (val) => {
      if (val === '__online__') {
        openOnlineSubtitlesSheet(isRemote);
        return;
      }
      if (val === '__sync__') {
        openSubtitleSyncSheet(isRemote);
        return;
      }
      if (val === '-1') {
        if (isRemote && native) native.setSubtitleTrack(-1);
        if (currentMovie) currentMovie.selectedSubtitleIndex = -1;
      } else if (val.startsWith('track:')) {
        if (native) native.setSubtitleTrack(Number(val.slice(6)));
      } else if (val.startsWith('idx:') && currentMovie) {
        currentMovie.selectedSubtitleIndex = Number(val.slice(4));
        if (isRemote && lastCastState.connected) {
          castCurrentMovie(lastCastState.positionSec || 0);
        }
      }
      renderMovieControls();
      syncRemoteMovieControls();
    });
  }

  // ---- EVENT WIRING ----

  els.castHeaderBtn.addEventListener('click', () => native && native.openCastPicker());
  els.bannerDisconnectBtn.addEventListener('click', () => native && native.disconnectCast());
  els.tabFind.addEventListener('click', () => switchTab('find'));
  els.tabDownloads.addEventListener('click', () => switchTab('downloads'));
  els.tabWeb.addEventListener('click', () => switchTab('web'));
  els.tabRemote.addEventListener('click', () => switchTab('remote'));

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(els.searchInput.value);
  });
  els.searchInput.addEventListener('input', () => {
    els.searchClearBtn.hidden = !els.searchInput.value.trim();
  });
  els.searchClearBtn.addEventListener('click', () => {
    els.searchInput.value = '';
    els.searchClearBtn.hidden = true;
    applyPreset('top_movies');
  });

  els.featuredHero.addEventListener('click', () => {
    if (featuredItem) openMovieDetails(featuredItem);
  });
  els.featuredOpenBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (featuredItem) openMovieDetails(featuredItem);
  });
  els.featuredSaveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!featuredItem) return;
    const saved = toggleWatchlist(featuredItem);
    els.featuredSaveBtn.textContent = saved ? '♥ In My List' : '+ My List';
    els.featuredSaveBtn.classList.toggle('saved', saved);
    if (displayedItems.length > 0) renderMovieCards(displayedItems);
  });

  els.imdbPresets.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });
  els.surpriseMeBtn.addEventListener('click', () => openSurpriseMe());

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
  els.detailWatchlistBtn.addEventListener('click', () => {
    if (!currentMovie) return;
    toggleWatchlist({
      imdbId: currentMovie.imdbId,
      url: currentMovie.url,
      title: currentMovie.title,
      year: currentMovie.year,
      yearText: currentMovie.yearText,
      rating: currentMovie.ratingNum,
      ratingText: currentMovie.ratingText,
      genres: currentMovie.genres,
      type: currentMovie.isSeries ? 'series' : 'movie',
      kind: currentMovie.isSeries ? 'Series' : 'Movie',
      posterUrl: currentMovie.posterUrl,
      backdropUrl: currentMovie.backdropUrl,
      description: currentMovie.description,
      meta: currentMovie.meta
    });
    renderMovieHeader();
  });
  els.detailRateBtn.addEventListener('click', () => openRatingSheet());
  els.detailShareBtn.addEventListener('click', () => {
    if (!currentMovie) return;
    if (native && native.shareMovie) {
      native.shareMovie(
        currentMovie.title || 'Movie',
        currentMovie.yearText || '',
        currentMovie.rating || '',
        currentMovie.description || '',
        currentMovie.posterUrl || '',
        currentMovie.imdbId || ''
      );
    } else {
      showToast('Share is available in the Android app.');
    }
  });
  els.detailTrailerBtn.addEventListener('click', () => {
    if (!currentMovie || !currentMovie.trailerId) return;
    if (native && native.openYouTubeTrailer) native.openYouTubeTrailer(currentMovie.trailerId);
    else window.open('https://www.youtube.com/watch?v=' + encodeURIComponent(currentMovie.trailerId), '_blank');
  });
  els.detailWatchedBtn.addEventListener('click', () => {
    if (!currentMovie) return;
    const key = getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, currentMovie.selectedEpisode);
    const next = !isKeyWatched(key);
    setKeyWatched(key, next);
    renderMovieHeader();
    showToast(next ? 'Marked as watched' : 'Marked as unwatched');
  });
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
  els.detailDownloadBtn.addEventListener('click', () => openDownloadQualitySheet());

  // Remote
  els.remoteNextPlayBtn.addEventListener('click', () => {
    cancelTvAutoNext();
    stepEpisode(1, 'tv');
  });
  els.remoteNextCancelBtn.addEventListener('click', () => cancelTvAutoNext());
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
    setSliderFill(els.seekSlider);
    els.timeElapsed.textContent = catalog.formatTime(els.seekSlider.value);
  });
  els.seekSlider.addEventListener('change', () => {
    isSeeking = false;
    setSliderFill(els.seekSlider);
    if (native) native.seekTo(Number(els.seekSlider.value));
  });

  els.btnMute.addEventListener('click', () => native && native.toggleMute());
  els.volumeSlider.addEventListener('input', () => {
    isSlidingVol = true;
    setSliderFill(els.volumeSlider);
    els.volumePct.textContent = els.volumeSlider.value + '%';
  });
  els.volumeSlider.addEventListener('change', () => {
    isSlidingVol = false;
    setSliderFill(els.volumeSlider);
    if (native) native.setVolume(Number(els.volumeSlider.value) / 100);
  });

  // Settings
  els.settingsButton.addEventListener('click', () => {
    els.prefAudioSelect.value = settings.prefAudio;
    els.prefQualitySelect.value = settings.prefQuality;
    els.prefSubSelect.value = settings.prefSub;
    els.mirrorInput.value = settings.mirror;
    els.backupMirrorsInput.value = settings.backupMirrors;
    els.autoNextCheck.checked = settings.autoNext;
    els.useProxyCheck.checked = settings.useProxy;
    els.settingsDialog.showModal();
  });
  els.saveSettings.addEventListener('click', () => {
    saveSettings({
      prefAudio: els.prefAudioSelect.value,
      prefQuality: els.prefQualitySelect.value,
      prefSub: els.prefSubSelect.value,
      mirror: els.mirrorInput.value,
      backupMirrors: els.backupMirrorsInput.value,
      autoNext: els.autoNextCheck.checked,
      useProxy: els.useProxyCheck.checked
    });
    showToast('Settings saved');
  });
  els.exportBackupBtn.addEventListener('click', () => exportLibraryBackup());
  els.importBackupBtn.addEventListener('click', () => {
    if (native && native.importBackupJson) native.importBackupJson();
    else showToast('Backup import requires the Android app.');
  });
  els.openCustomSiteBtn.addEventListener('click', () => {
    const raw = els.customSiteInput.value.trim();
    if (!raw) return;
    const url = /^https?:\/\//i.test(raw) ? raw : ('https://' + raw);
    els.settingsDialog.close();
    openInWebOverlay(url, '', '');
  });

  // Init
  const version = native && native.getAppVersion ? native.getAppVersion() : '3.3.1';
  els.headerVersion.textContent = 'v' + version;
  els.appVersion.textContent = 'Movie Finder v' + version;
  setSliderFill(els.seekSlider);
  setSliderFill(els.volumeSlider);
  if (native && native.setUseProxy) native.setUseProxy(settings.useProxy);
  if (native && native.getCastState) {
    try { renderCastState(JSON.parse(native.getCastState())); } catch (_) {}
  }
  updateWatchlistChipLabel();
  refreshDownloadsFromNative();
  renderHistory();
  renderContinueList();
  loadReleaseRadar();
  // Launch straight into IMDb Top Movies with full HD posters & unified filters
  runImdbQuery(false);
})();
