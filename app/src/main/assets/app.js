(() => {
  const native = window.MovieFinderNative || null;
  const catalog = window.RezkaCatalog;
  const imdb = window.ImdbEngine;
  const i18n = window.AppI18n;
  const store = window.LibraryStore;
  const mdSync = window.MarkdownSync;
  const iptv = window.IptvEngine || null;
  const t = (key, vars) => (i18n ? i18n.t(key, vars) : key);

  const SETTINGS_KEY = store ? store.KEYS.SETTINGS : 'mf_settings_v1';
  const HISTORY_KEY = store ? store.KEYS.SEARCH_HISTORY : 'mf_search_history_v1';
  const CONTINUE_KEY = store ? store.KEYS.CONTINUE : 'mf_continue_v1';
  const CONTINUE_DISMISSED_KEY = store ? store.KEYS.CONTINUE_DISMISSED : 'mf_continue_dismissed_v1';
  const WATCH_HISTORY_KEY = store ? store.KEYS.WATCH_HISTORY : 'mf_watch_history_v1';
  const WATCHLIST_KEY = store ? store.KEYS.WATCHLIST : 'mf_watchlist_v1';
  const CUSTOM_LISTS_KEY = store ? store.KEYS.CUSTOM_LISTS : 'mf_custom_lists_v1';
  const WATCHED_KEY = store ? store.KEYS.WATCHED : 'mf_watched_v1';
  const RATINGS_KEY = store ? store.KEYS.RATINGS : 'mf_ratings_v1';

  const historyUiState = { sort: 'newest', type: 'all', query: '' };
  const myListState = { filter: 'all' }; // 'all' | 'unwatched' | 'movie' | 'series' | 'list:<id>'
  let activeSheetCancel = null;
  let searchDebounceTimer = null;
  let historyFilterTimer = null;
  let remoteSleepDeadlineMs = 0;
  let remoteSleepTimer = null;
  let mdSyncQueue = Promise.resolve();
  let streamReqSeq = 0;
  let cachedDefaultPopular = [];
  let cachedRadarCards = [];

  const formatTitleCount = (n) => (i18n && i18n.formatCount ? i18n.formatCount(n, 'title') : t(n === 1 ? 'titleSingular' : 'titlePlural', { n }));
  const formatEpisodeCount = (n) => (i18n && i18n.formatCount ? i18n.formatCount(n, 'episode') : t(n === 1 ? 'episodeSingular' : 'episodePlural', { n }));

  const pendingRequests = new Map();
  const jsonCache = new Map();
  const JSON_CACHE_TTL_MS = 10 * 60 * 1000;
  let reqSeq = 1;
  let querySeq = 0;
  let searchSeq = 0;
  let canLoadMoreCatalog = false;
  let isLoadingMoreCatalog = false;
  let infiniteObserver = null;
  let consecutiveEmptyAppendPages = 0;
  let zeroVisibleAppendPages = 0;
  let toastTimer = null;
  let isSeeking = false;
  let activeTab = 'find';
  let prevTab = 'find';
  let activeDetailTab = 'similar';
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
  let castMovie = null;

  function getRemoteMovie() {
    return castMovie || currentMovie;
  }

  function getSelectedTranslatorFor(movie) {
    if (!movie || !Array.isArray(movie.translators)) return null;
    return movie.translators.find(tr => String(tr.id) === String(movie.selectedTranslatorId)) || movie.translators[0] || null;
  }

  function getEpisodesForSeasonOf(movie, seasonId) {
    if (!movie || !Array.isArray(movie.episodes)) return [];
    return movie.episodes.filter(e => !seasonId || String(e.season) === String(seasonId));
  }

  function getMediaKeyFor(movie) {
    if (!movie || !movie.url) return '';
    if (movie.isSeries && movie.selectedSeason && movie.selectedEpisode) {
      return movie.url + '#S' + movie.selectedSeason + 'E' + movie.selectedEpisode;
    }
    return movie.url;
  }

  function adoptCastMovieAsCurrent() {
    if (castMovie && !castMovie._offline && currentMovie !== castMovie) {
      currentMovie = castMovie;
      renderMovieHeader();
      renderRichEpisodesList();
      renderMovieControls();
    }
  }

  const els = {
    topbar: document.getElementById('topbar'),
    topbarTitle: document.getElementById('topbarTitle'),
    openSearchBtn: document.getElementById('openSearchBtn'),
    appVersion: document.getElementById('appVersion'),
    castHeaderBtn: document.getElementById('castHeaderBtn'),
    connectedBanner: document.getElementById('connectedBanner'),
    connectedBannerText: document.getElementById('connectedBannerText'),
    bannerDisconnectBtn: document.getElementById('bannerDisconnectBtn'),
    settingsButton: document.getElementById('settingsButton'),
    tabFind: document.getElementById('tabFind'),
    tabLive: document.getElementById('tabLive'),
    tabHistory: document.getElementById('tabHistory'),
    tabDownloads: document.getElementById('tabDownloads'),
    downloadsActiveDot: document.getElementById('downloadsActiveDot'),
    tabRemote: document.getElementById('tabRemote'),
    remoteLiveDot: document.getElementById('remoteLiveDot'),
    viewFind: document.getElementById('viewFind'),
    viewSearch: document.getElementById('viewSearch'),
    viewHistory: document.getElementById('viewHistory'),
    watchHistoryCount: document.getElementById('watchHistoryCount'),
    clearWatchHistoryBtn: document.getElementById('clearWatchHistoryBtn'),
    historyFilterInput: document.getElementById('historyFilterInput'),
    historyFilterClearBtn: document.getElementById('historyFilterClearBtn'),
    historyControlsRow: document.getElementById('historyControlsRow'),
    historySortBtn: document.getElementById('historySortBtn'),
    historySwipeHint: document.getElementById('historySwipeHint'),
    watchHistoryList: document.getElementById('watchHistoryList'),
    viewDownloads: document.getElementById('viewDownloads'),
    downloadsSummary: document.getElementById('downloadsSummary'),
    downloadsList: document.getElementById('downloadsList'),
    viewMovie: document.getElementById('viewMovie'),
    viewRemote: document.getElementById('viewRemote'),
    viewLive: document.getElementById('viewLive'),
    liveSearchInput: document.getElementById('liveSearchInput'),
    liveCheckBtn: document.getElementById('liveCheckBtn'),
    liveCustomUrlBtn: document.getElementById('liveCustomUrlBtn'),
    liveCategoriesRow: document.getElementById('liveCategoriesRow'),
    liveStatusMsg: document.getElementById('liveStatusMsg'),
    liveChannelGrid: document.getElementById('liveChannelGrid'),
    liveLoadingOverlay: document.getElementById('liveLoadingOverlay'),
    liveLoadingTitle: document.getElementById('liveLoadingTitle'),
    liveLoadingSub: document.getElementById('liveLoadingSub'),

    // Home nav pills, filters & hero
    homeNavPills: document.getElementById('homeNavPills'),
    pillMovies: document.getElementById('pillMovies'),
    pillSeries: document.getElementById('pillSeries'),
    pillKids: document.getElementById('pillKids'),
    watchlistPresetBtn: document.getElementById('watchlistPresetBtn'),
    filtersRow: document.getElementById('filtersRow'),
    wifiOnlyDlCheck: document.getElementById('wifiOnlyDlCheck'),
    autoPauseCallCheck: document.getElementById('autoPauseCallCheck'),
    settingsAdvancedToggle: document.getElementById('settingsAdvancedToggle'),
    settingsAdvancedBody: document.getElementById('settingsAdvancedBody'),
    openRatingsBrowserBtn: document.getElementById('openRatingsBrowserBtn'),
    remoteReconnectBtn: document.getElementById('remoteReconnectBtn'),
    btnRemoteMore: document.getElementById('btnRemoteMore'),
    remoteQueueRow: document.getElementById('remoteQueueRow'),
    remoteQueueVal: document.getElementById('remoteQueueVal'),
    filterRuntimeBtn: document.getElementById('filterRuntimeBtn'),
    markSeasonWatchedBtn: document.getElementById('markSeasonWatchedBtn'),
    franchiseSection: document.getElementById('franchiseSection'),
    franchiseList: document.getElementById('franchiseList'),
    myListFiltersRow: document.getElementById('myListFiltersRow'),
    surpriseMeBtn: document.getElementById('surpriseMeBtn'),
    featuredHero: document.getElementById('featuredHero'),
    featuredBackdrop: document.getElementById('featuredBackdrop'),
    featuredRating: document.getElementById('featuredRating'),
    featuredMeta: document.getElementById('featuredMeta'),
    featuredTitle: document.getElementById('featuredTitle'),
    featuredPlayBtn: document.getElementById('featuredPlayBtn'),
    featuredPlayLabel: document.getElementById('featuredPlayLabel'),
    featuredProgress: document.getElementById('featuredProgress'),
    featuredProgressFill: document.getElementById('featuredProgressFill'),
    featuredDetailsBtn: document.getElementById('featuredDetailsBtn'),
    featuredSaveBtn: document.getElementById('featuredSaveBtn'),
    filterRatingBtn: document.getElementById('filterRatingBtn'),
    filterGenreBtn: document.getElementById('filterGenreBtn'),
    filterYearBtn: document.getElementById('filterYearBtn'),
    filterSortBtn: document.getElementById('filterSortBtn'),
    filterResetBtn: document.getElementById('filterResetBtn'),
    homeHideWatchedIconBtn: document.getElementById('homeHideWatchedIconBtn'),
    continueSection: document.getElementById('continueSection'),
    continueSeeAllBtn: document.getElementById('continueSeeAllBtn'),
    continueList: document.getElementById('continueList'),
    forYouSection: document.getElementById('forYouSection'),
    forYouSubtitle: document.getElementById('forYouSubtitle'),
    forYouList: document.getElementById('forYouList'),
    radarSection: document.getElementById('radarSection'),
    radarCount: document.getElementById('radarCount'),
    radarList: document.getElementById('radarList'),
    homeRailsContainer: document.getElementById('homeRailsContainer'),
    mainResultsSection: document.getElementById('mainResultsSection'),
    resultsTitle: document.getElementById('resultsTitle'),
    resultCount: document.getElementById('resultCount'),
    searchSummary: document.getElementById('searchSummary'),
    results: document.getElementById('results'),
    loadMoreBtn: document.getElementById('loadMoreBtn'),

    // Dedicated Search view
    searchBackBtn: document.getElementById('searchBackBtn'),
    searchForm: document.getElementById('searchForm'),
    searchInput: document.getElementById('searchInput'),
    searchClearBtn: document.getElementById('searchClearBtn'),
    history: document.getElementById('history'),
    searchResultsTitle: document.getElementById('searchResultsTitle'),
    searchResultCount: document.getElementById('searchResultCount'),
    searchHideWatchedBtn: document.getElementById('searchHideWatchedBtn'),
    searchStatusMsg: document.getElementById('searchStatusMsg'),
    searchResults: document.getElementById('searchResults'),

    // Movie Details
    detailBackdrop: document.getElementById('detailBackdrop'),
    detailBackBtn: document.getElementById('detailBackBtn'),
    detailCastBtn: document.getElementById('detailCastBtn'),
    detailTrailerBtn: document.getElementById('detailTrailerBtn'),
    detailRating: document.getElementById('detailRating'),
    detailHdBadge: document.getElementById('detailHdBadge'),
    detailCcBadge: document.getElementById('detailCcBadge'),
    detailTitle: document.getElementById('detailTitle'),
    detailOrigTitle: document.getElementById('detailOrigTitle'),
    detailMeta: document.getElementById('detailMeta'),
    detailPlayBtn: document.getElementById('detailPlayBtn'),
    detailPlayLabel: document.getElementById('detailPlayLabel'),
    detailDownloadBtn: document.getElementById('detailDownloadBtn'),
    detailStreamBar: document.getElementById('detailStreamBar'),
    qualityPickerBtn: document.getElementById('qualityPickerBtn'),
    audioPickerBtn: document.getElementById('audioPickerBtn'),
    subPickerBtn: document.getElementById('subPickerBtn'),
    seasonPickerBtn: document.getElementById('seasonPickerBtn'),
    episodePickerBtn: document.getElementById('episodePickerBtn'),
    mirrorSwitchBtn: document.getElementById('mirrorSwitchBtn'),
    detailStatus: document.getElementById('detailStatus'),
    detailDesc: document.getElementById('detailDesc'),
    detailCreditsInline: document.getElementById('detailCreditsInline'),
    detailMyNote: document.getElementById('detailMyNote'),
    detailWatchlistBtn: document.getElementById('detailWatchlistBtn'),
    detailWatchlistSvg: document.getElementById('detailWatchlistSvg'),
    detailWatchlistLabel: document.getElementById('detailWatchlistLabel'),
    detailRateBtn: document.getElementById('detailRateBtn'),
    detailRateLabel: document.getElementById('detailRateLabel'),
    detailShareBtn: document.getElementById('detailShareBtn'),
    detailTabEpisodes: document.getElementById('detailTabEpisodes'),
    detailTabSimilar: document.getElementById('detailTabSimilar'),
    detailTabInfo: document.getElementById('detailTabInfo'),
    detailPanelEpisodes: document.getElementById('detailPanelEpisodes'),
    detailPanelSimilar: document.getElementById('detailPanelSimilar'),
    detailPanelInfo: document.getElementById('detailPanelInfo'),
    episodesSeasonBtn: document.getElementById('episodesSeasonBtn'),
    episodesCount: document.getElementById('episodesCount'),
    episodesList: document.getElementById('episodesList'),
    similarList: document.getElementById('similarList'),
    detailAwards: document.getElementById('detailAwards'),
    detailFacts: document.getElementById('detailFacts'),
    movieOpenWebBtn: document.getElementById('movieOpenWebBtn'),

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
    btnRemoteSeasonPicker: document.getElementById('btnRemoteSeasonPicker'),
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
    btnVolDown: document.getElementById('btnVolDown'),
    btnVolUp: document.getElementById('btnVolUp'),
    btnStopCast: document.getElementById('btnStopCast'),
    btnRemoteSleep: document.getElementById('btnRemoteSleep'),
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
    themeModeSelect: document.getElementById('themeModeSelect'),
    kidsAgeSelect: document.getElementById('kidsAgeSelect'),
    appLangSelect: document.getElementById('appLangSelect'),
    prefAudioSelect: document.getElementById('prefAudioSelect'),
    prefQualitySelect: document.getElementById('prefQualitySelect'),
    prefSubSelect: document.getElementById('prefSubSelect'),
    mirrorInput: document.getElementById('mirrorInput'),
    backupMirrorsInput: document.getElementById('backupMirrorsInput'),
    autoNextCheck: document.getElementById('autoNextCheck'),
    autoCleanDlCheck: document.getElementById('autoCleanDlCheck'),
    exportBackupBtn: document.getElementById('exportBackupBtn'),
    importBackupBtn: document.getElementById('importBackupBtn'),
    mdSyncEnabledCheck: document.getElementById('mdSyncEnabledCheck'),
    mdSyncControls: document.getElementById('mdSyncControls'),
    mdSyncStatusText: document.getElementById('mdSyncStatusText'),
    mdSyncPickBtn: document.getElementById('mdSyncPickBtn'),
    mdSyncImportBtn: document.getElementById('mdSyncImportBtn'),
    mdSyncUnlinkBtn: document.getElementById('mdSyncUnlinkBtn'),
    mlSyncEnabledCheck: document.getElementById('mlSyncEnabledCheck'),
    mlSyncControls: document.getElementById('mlSyncControls'),
    mlSyncStatusText: document.getElementById('mlSyncStatusText'),
    mlSyncNowBtn: document.getElementById('mlSyncNowBtn'),
    mlSyncHostBtn: document.getElementById('mlSyncHostBtn'),
    inputDialog: document.getElementById('inputDialog'),
    inputDialogForm: document.getElementById('inputDialogForm'),
    inputDialogTitle: document.getElementById('inputDialogTitle'),
    inputDialogField: document.getElementById('inputDialogField'),
    inputDialogCloseBtn: document.getElementById('inputDialogCloseBtn'),
    inputDialogCancelBtn: document.getElementById('inputDialogCancelBtn'),
    inputDialogSubmitBtn: document.getElementById('inputDialogSubmitBtn'),
    toast: document.getElementById('toast')
  };

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      const lang = saved.lang === 'ru' ? 'ru' : 'en';
      return {
        mirror: catalog.normalizeMirror(saved.mirror || catalog.DEFAULT_MIRROR),
        backupMirrors: typeof saved.backupMirrors === 'string'
          ? saved.backupMirrors
          : 'https://hdrezka.ag, https://hdrezka.me',
        useProxy: true,
        autoNext: saved.autoNext !== false,
        autoCleanDownloads: Boolean(saved.autoCleanDownloads),
        smartOffline: true,
        ratePrompt: true,
        hideWatched: Boolean(saved.hideWatched),
        mdSyncEnabled: Boolean(saved.mdSyncEnabled),
        mlSyncEnabled: Boolean(saved.mlSyncEnabled),
        prefAudio: (saved.prefAudio === 'original' || saved.prefAudio === 'russian')
          ? saved.prefAudio
          : imdb.defaultPrefAudioForLang(lang),
        prefQuality: saved.prefQuality || 'best',
        prefSub: saved.prefSub || 'off',
        kidsAge: ['6', '9', '12', '0'].includes(String(saved.kidsAge || '')) ? String(saved.kidsAge) : '9',
        theme: (saved.theme === 'light' || saved.theme === 'dark') ? saved.theme : 'auto',
        lang: lang
      };
    } catch (_) {
      return {
        mirror: catalog.DEFAULT_MIRROR,
        backupMirrors: 'https://hdrezka.ag, https://hdrezka.me',
        useProxy: true,
        autoNext: true,
        autoCleanDownloads: false,
        smartOffline: true,
        ratePrompt: true,
        hideWatched: false,
        mdSyncEnabled: false,
        mlSyncEnabled: false,
        prefAudio: imdb.defaultPrefAudioForLang('en'),
        prefQuality: 'best',
        prefSub: 'off',
        kidsAge: '9',
        theme: 'auto',
        lang: 'en'
      };
    }
  }

  let settings = loadSettings();

  function applyTheme(mode, systemDarkOverride) {
    const clean = (mode === 'light' || mode === 'dark') ? mode : 'auto';
    let isDark = true;
    const tvNow = (document.body && document.body.classList.contains('is-tv'))
      || Boolean((native && native.isTvMode && native.isTvMode()) || /[?&]tv=1/.test(location.search));
    if (tvNow) {
      isDark = true;
    } else if (clean === 'light') {
      isDark = false;
    } else if (clean === 'dark') {
      isDark = true;
    } else if (typeof systemDarkOverride === 'boolean') {
      isDark = systemDarkOverride;
    } else if (native && typeof native.isSystemDarkTheme === 'function') {
      isDark = Boolean(native.isSystemDarkTheme());
    } else if (window.matchMedia) {
      isDark = !window.matchMedia('(prefers-color-scheme: light)').matches;
    }
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isDark ? '#000000' : '#f6f6f7');
    if (native && native.setThemeMode) native.setThemeMode(tvNow ? 'dark' : clean);
  }

  window.__onSystemThemeChanged = (isDark) => {
    if (settings.theme === 'auto') {
      applyTheme('auto', Boolean(isDark));
    }
  };

  if (window.matchMedia) {
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', (e) => {
        if (settings.theme === 'auto') applyTheme('auto', e.matches);
      });
    } catch (_) {}
  }

  function applyLanguage(lang, skipDynamicRefresh) {
    if (i18n) i18n.setLang(lang);
    const activeLang = i18n ? i18n.getLang() : 'en';
    document.documentElement.lang = activeLang;
    if (native && native.setAppLang) native.setAppLang(activeLang);
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const k = el.getAttribute('data-i18n-placeholder');
      if (k) el.setAttribute('placeholder', t(k));
    });
    if (skipDynamicRefresh) return;
    updateWatchlistChipLabel();
    syncFilterUI();
    updateRemoteSleepBtn();
    if (!queryState.person) els.resultsTitle.textContent = buildHeading();
    if (els.topbarTitle) {
      els.topbarTitle.textContent = activeTab === 'downloads'
        ? t('downloadsTitle')
        : activeTab === 'live'
          ? t('liveTitle')
          : activeTab === 'history'
            ? t('historyTitle')
            : activeTab === 'remote'
              ? t('remoteTitle')
              : t('appTitle');
    }
    if (activeTab === 'live') {
      renderLiveCategoryChips();
      renderLiveChannels();
    }
    renderDownloadsList();
    renderWatchHistory();
    renderCastState(lastCastState);
    renderHistory();
    if (els.radarCount && cachedRadarCards.length > 0) {
      els.radarCount.textContent = t('recentCount', { n: cachedRadarCards.length });
    }
    if (displayedItems.length > 0 && els.resultCount) {
      els.resultCount.textContent = formatTitleCount(els.results.children.length || displayedItems.length);
    }
    if (activeTab === 'search' && lastSearchItems.length > 0 && els.searchResultCount) {
      els.searchResultCount.textContent = formatTitleCount(lastSearchItems.length);
    }
    if (featuredItem) renderFeaturedHero(displayedItems);
    if (currentMovie) {
      renderMovieHeader();
      renderMovieControls();
      renderRichEpisodesList();
    }
  }

  function saveSettings(next) {
    const prevLang = settings.lang;
    const lang = next.lang === 'ru' ? 'ru' : 'en';
    settings = {
      mirror: catalog.normalizeMirror(next.mirror),
      backupMirrors: String(next.backupMirrors || '').trim(),
      useProxy: next.useProxy !== false,
      autoNext: next.autoNext !== false,
      autoCleanDownloads: Boolean(next.autoCleanDownloads),
      smartOffline: next.smartOffline !== false,
      ratePrompt: next.ratePrompt !== false,
      hideWatched: Boolean(next.hideWatched),
      mdSyncEnabled: Boolean(next.mdSyncEnabled),
      mlSyncEnabled: Boolean(next.mlSyncEnabled),
      prefAudio: (next.prefAudio === 'original' || next.prefAudio === 'russian')
        ? next.prefAudio
        : imdb.defaultPrefAudioForLang(lang),
      prefQuality: next.prefQuality || 'best',
      prefSub: next.prefSub || 'off',
      kidsAge: ['6', '9', '12', '0'].includes(String(next.kidsAge != null ? next.kidsAge : (settings.kidsAge || '9')))
        ? String(next.kidsAge != null ? next.kidsAge : (settings.kidsAge || '9'))
        : '9',
      theme: (next.theme === 'light' || next.theme === 'dark') ? next.theme : 'auto',
      lang: lang
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    if (native && native.setUseProxy) native.setUseProxy(settings.useProxy);
    applyTheme(settings.theme);
    if (settings.lang !== prevLang) applyLanguage(settings.lang, false);
  }

  // ---- PERSONAL RATINGS, MARKDOWN SYNC, SURPRISE ME & BACKUP ----

  let cachedRatingsMap = null;
  let cachedWatchedMap = null;
  let cachedTitleIndex = null;

  function invalidateLibraryCaches() {
    cachedRatingsMap = null;
    cachedWatchedMap = null;
    cachedTitleIndex = null;
  }

  function loadRatingsMap() {
    if (cachedRatingsMap) return cachedRatingsMap;
    try { cachedRatingsMap = JSON.parse(localStorage.getItem(RATINGS_KEY) || '{}'); }
    catch (_) { cachedRatingsMap = {}; }
    return cachedRatingsMap;
  }

  function getRatingTitleIndex() {
    if (cachedTitleIndex) return cachedTitleIndex;
    cachedTitleIndex = mdSync
      ? mdSync.buildTitleYearIndex(loadRatingsMap())
      : { byNameYear: new Set(), byNameOnly: new Set() };
    return cachedTitleIndex;
  }

  function getPersonalRating(key, item) {
    const map = loadRatingsMap();
    if (key) {
      const entry = map[key];
      if (entry && entry.score) return entry;
    }
    if (item && mdSync) {
      const hit = mdSync.findRatingForItem(item, map, getRatingTitleIndex());
      if (hit && hit.entry && hit.entry.score) return hit.entry;
    }
    return null;
  }

  function isItemWatched(item) {
    if (!item) return false;
    const key = getTitleKey(item);
    const wMap = loadWatchedMap();
    if (key && wMap[key]) return true;
    if (!mdSync) return false;
    const hit = getRatingTitleIndex().find(item);
    if (hit && wMap[hit.key]) return true;
    return false;
  }

  let cachedMlWatchedSet = null;
  function getMlWatchedIdSet() {
    if (cachedMlWatchedSet !== null) return cachedMlWatchedSet;
    const ml = getActiveMlData();
    const s = new Set();
    if (ml && Array.isArray(ml.watchedIds)) {
      for (const id of ml.watchedIds) {
        if (id) s.add(String(id).toLowerCase());
      }
    }
    cachedMlWatchedSet = s;
    return s;
  }

  function isItemSeen(item) {
    if (!item) return false;
    if (isItemWatched(item)) return true;
    if (getPersonalRating(getTitleKey(item), item)) return true;
    const iid = String(item.imdbId || '').toLowerCase();
    if (iid && getMlWatchedIdSet().has(iid)) return true;
    return false;
  }

  function setItemWatched(item, watched) {
    if (!item) return;
    const key = getTitleKey(item);
    const map = Object.assign({}, loadWatchedMap());
    const hit = mdSync ? getRatingTitleIndex().find(item) : null;
    if (watched) {
      const now = Date.now();
      if (key) map[key] = now;
      if (hit && hit.key && hit.key !== key) map[hit.key] = now;
      removeFromWatchlist(item);
    } else {
      if (key) delete map[key];
      if (hit && hit.key) delete map[hit.key];
    }
    localStorage.setItem(WATCHED_KEY, JSON.stringify(map));
    invalidateLibraryCaches();
    scheduleSilentTvSync();
  }

  function enqueueMdSync(taskFn) {
    const next = mdSyncQueue.then(taskFn, taskFn);
    mdSyncQueue = next.catch(() => {});
    return next;
  }

  function getMdSyncInfo() {
    if (!native || !native.getMarkdownSyncInfoJson) {
      return { linked: false, name: '', writable: false, uri: '' };
    }
    try { return JSON.parse(native.getMarkdownSyncInfoJson() || '{}'); }
    catch (_) { return { linked: false, name: '', writable: false, uri: '' }; }
  }

  function refreshMdSyncUi() {
    const enabled = Boolean(settings.mdSyncEnabled);
    if (els.mdSyncEnabledCheck) els.mdSyncEnabledCheck.checked = enabled;
    if (els.mdSyncControls) els.mdSyncControls.hidden = !enabled;
    if (!enabled) return;
    const info = getMdSyncInfo();
    if (els.mdSyncStatusText) {
      if (!info.linked) {
        els.mdSyncStatusText.textContent = t('mdSyncNotLinked');
      } else if (info.writable === false) {
        els.mdSyncStatusText.textContent = t('mdSyncLinkedReadOnly', { name: info.name || 'MOVIES.md' });
      } else {
        els.mdSyncStatusText.textContent = t('mdSyncLinkedWritable', { name: info.name || 'MOVIES.md' });
      }
    }
    if (els.mdSyncImportBtn) els.mdSyncImportBtn.hidden = !info.linked;
    if (els.mdSyncUnlinkBtn) els.mdSyncUnlinkBtn.hidden = !info.linked;
  }

  function importFromLinkedMarkdown(showSuccessToast) {
    return enqueueMdSync(async () => {
      if (!mdSync || !native || !native.readMarkdownSyncFile) return 0;
      const info = getMdSyncInfo();
      if (!info.linked) return 0;
      try {
        const mdText = await callNativeAsync(id => native.readMarkdownSyncFile(id));
        const rows = mdSync.parseMoviesMarkdown(mdText);
        const rMap = Object.assign({}, loadRatingsMap());
        const wMap = Object.assign({}, loadWatchedMap());
        const rTombstones = loadSyncTombstones(RATINGS_REMOVED_KEY);
        const idx = mdSync.buildTitleYearIndex(rMap);
        let imported = 0;

        for (const row of rows) {
          const ts = row.ratedOn ? Date.parse(row.ratedOn + 'T12:00:00Z') : Date.now();
          const updatedAt = Number.isFinite(ts) ? ts : Date.now();
          const existingHit = idx.find({
            title: row.title,
            origTitle: row.russianTitle,
            year: row.year,
            type: row.type
          });
          const key = existingHit
            ? existingHit.key
            : ((row.type === 'series' ? 'series:' : '') + row.title.toLowerCase() + ':' + (row.year || ''));
          const delTs = Number(rTombstones[String(key).toLowerCase()]) || 0;
          if (delTs > 0 && delTs >= updatedAt) continue;
          const prev = rMap[key] || {};
          rMap[key] = Object.assign({}, prev, {
            score: row.score,
            note: prev.note || '',
            title: prev.title || row.title,
            origTitle: row.title,
            russianTitle: row.russianTitle || prev.russianTitle || '',
            imdbId: prev.imdbId || '',
            ytsId: Number(prev.ytsId) || 0,
            year: row.year || prev.year || 0,
            genres: (prev.genres && prev.genres.length) ? prev.genres : (row.genre ? [row.genre] : []),
            type: row.type || prev.type || 'movie',
            ratedOn: row.ratedOn || prev.ratedOn || '',
            kinopoiskId: row.kinopoiskId || prev.kinopoiskId || '',
            updatedAt
          });
          wMap[key] = Math.max(Number(wMap[key]) || 0, updatedAt);
          imported++;
        }

        localStorage.setItem(RATINGS_KEY, JSON.stringify(rMap));
        localStorage.setItem(WATCHED_KEY, JSON.stringify(wMap));
        invalidateLibraryCaches();
        loadPersonalizedRecommendations();
        if (displayedItems.length > 0) renderMovieCards(displayedItems);
        renderHomeRails();
        if (currentMovie) renderMovieHeader();
        if (showSuccessToast) {
          showToast(t('toastMdImported', { n: imported, name: info.name || 'MOVIES.md' }));
        }
        return imported;
      } catch (e) {
        if (showSuccessToast) showToast(t('toastMdSyncError', { err: e.message || 'Read error' }));
        return 0;
      }
    });
  }

  function syncSingleRatingToMarkdown(metaItem, score) {
    return enqueueMdSync(async () => {
      if (!settings.mdSyncEnabled || !mdSync || !native || !native.readMarkdownSyncFile || !native.writeMarkdownSyncFile) {
        return;
      }
      const info = getMdSyncInfo();
      if (!info.linked || !metaItem || !(metaItem.enTitle || metaItem.title)) return;
      try {
        const currentText = await callNativeAsync(id => native.readMarkdownSyncFile(id));
        const res = mdSync.upsertRatingInMarkdown(currentText, {
          enTitle: metaItem.enTitle || '',
          title: metaItem.enTitle || metaItem.title,
          origTitle: metaItem.origTitle || '',
          russianTitle: metaItem.russianTitle || metaItem.ruTitle || '',
          year: Number(metaItem.year) || 0,
          type: metaItem.type || (metaItem.isSeries ? 'series' : 'movie'),
          genres: metaItem.genres || [],
          ratedOn: metaItem.ratedOn || '',
          score: Number(score) || 0
        });
        if (res.action === 'noop') return;
        await callNativeAsync(id => native.writeMarkdownSyncFile(id, res.text));
        refreshMdSyncUi();
        showToast(t('toastMdSynced', { name: info.name || 'MOVIES.md' }));
      } catch (e) {
        refreshMdSyncUi();
        const msg = String((e && e.message) || '');
        if (/read-only|not supported|permission|writable/i.test(msg)) {
          showToast(t('toastMdReadOnly', { name: info.name || 'MOVIES.md' }));
        } else {
          // Probably offline (Drive file not reachable): keep it and retry on next launch.
          queuePendingMdRating(metaItem, score);
          showToast(t('toastMdQueued'));
        }
      }
    });
  }

  window.__onMdFilePicked = (infoJson) => {
    try {
      const info = JSON.parse(infoJson || '{}');
      if (info && info.linked && !settings.mdSyncEnabled) {
        saveSettings(Object.assign({}, settings, { mdSyncEnabled: true }));
      }
    } catch (_) {}
    refreshMdSyncUi();
    importFromLinkedMarkdown(true);
  };

  // ---- OPTIONAL PERSONAL ML SYNC (PC ON HOME WI-FI, DISABLED BY DEFAULT) ----
  const ML_CACHE_KEY = 'mf_ml_recs_v1';
  let cachedMlStore = null;
  let mlSyncInFlight = false;
  let mlLastSyncOnline = false;

  function loadMlStore() {
    if (cachedMlStore !== null) return cachedMlStore;
    try {
      const raw = localStorage.getItem(ML_CACHE_KEY);
      cachedMlStore = raw ? (JSON.parse(raw) || {}) : {};
    } catch (_) {
      cachedMlStore = {};
    }
    return cachedMlStore;
  }

  function saveMlStore(store) {
    cachedMlStore = store || {};
    cachedMlWatchedSet = null;
    try {
      localStorage.setItem(ML_CACHE_KEY, JSON.stringify(cachedMlStore));
    } catch (_) {}
  }

  function getActiveMlData() {
    if (!settings.mlSyncEnabled) return null;
    const store = loadMlStore();
    const d = store && store.data;
    if (!d || (!Array.isArray(d.movies) && !Array.isArray(d.series))) return null;
    return d;
  }

  function refreshMlSyncUi() {
    const enabled = Boolean(settings.mlSyncEnabled);
    if (els.mlSyncEnabledCheck) els.mlSyncEnabledCheck.checked = enabled;
    if (els.mlSyncControls) els.mlSyncControls.hidden = !enabled;
    if (!els.mlSyncStatusText) return;
    const store = loadMlStore();
    const count = store && store.data && Number(store.data.trainedOnCount) ? Number(store.data.trainedOnCount) : 0;
    const pcName = (store && store.pcName) || 'PC';
    if (count > 0 && mlLastSyncOnline) {
      els.mlSyncStatusText.textContent = t('mlSyncSynced', { pc: pcName, n: count });
    } else if (count > 0) {
      els.mlSyncStatusText.textContent = t('mlSyncCachedOffline', { n: count });
    } else {
      els.mlSyncStatusText.textContent = t('mlSyncWaiting');
    }
  }

  function refreshAllMlDrivenSections() {
    cachedMlWatchedSet = null;
    genreRailCache.clear();
    sessionHeroPicks.clear();
    loadPersonalizedRecommendations();
    renderHomeRails();
    if (displayedItems.length > 0 && (isDefaultHomeView() || isDefaultSeriesView())) {
      renderFeaturedHero(displayedItems);
    }
  }

  async function syncMlRecommendationsFromPc(interactive, manualHostOverride) {
    if (!settings.mlSyncEnabled) return false;
    if (!native || !native.syncMlRecommendations) {
      if (interactive) showToast(t('toastAndroidOnly'));
      return false;
    }
    if (mlSyncInFlight) return false;
    mlSyncInFlight = true;
    try {
      const store = loadMlStore();
      const etag = (store && store.etag) || '';
      const manualHost = typeof manualHostOverride === 'string' ? manualHostOverride.trim() : '';
      const rawRes = await callNativeAsync(id => native.syncMlRecommendations(id, manualHost, etag));
      const res = JSON.parse(rawRes || '{}');
      if (!res || !res.ok) {
        mlLastSyncOnline = false;
        refreshMlSyncUi();
        if (interactive) showToast(t('toastMlOffline'));
        return false;
      }
      mlLastSyncOnline = true;
      if (res.status === 'updated' && res.data) {
        saveMlStore({
          etag: res.etag || '',
          host: res.host || '',
          pcName: res.pcName || 'PC',
          syncedAt: Date.now(),
          data: res.data
        });
        refreshMlSyncUi();
        refreshAllMlDrivenSections();
        if (interactive) {
          showToast(t('toastMlSynced', { n: res.data.trainedOnCount || 0 }));
        }
        return true;
      }
      // status === 'unchanged'
      if (res.pcName || res.host) {
        saveMlStore(Object.assign({}, store, {
          etag: res.etag || store.etag || '',
          host: res.host || store.host || '',
          pcName: res.pcName || store.pcName || 'PC',
          syncedAt: Date.now()
        }));
      }
      refreshMlSyncUi();
      if (interactive) showToast(t('toastMlUpToDate'));
      return true;
    } catch (_) {
      mlLastSyncOnline = false;
      refreshMlSyncUi();
      if (interactive) showToast(t('toastMlOffline'));
      return false;
    } finally {
      mlSyncInFlight = false;
    }
  }

  window.__enableMlSyncFromIntent = (host) => {
    if (!settings.mlSyncEnabled) {
      saveSettings(Object.assign({}, settings, { mlSyncEnabled: true }));
    }
    if (host && native && native.saveMlSyncHost) {
      native.saveMlSyncHost(host);
    }
    refreshMlSyncUi();
    syncMlRecommendationsFromPc(false, host || '');
  };

  function extractYearFromText(text) {
    const ym = String(text || '').match(/\b(19\d\d|20\d\d)\b/);
    return ym ? Number(ym[1]) : 0;
  }

  function savePersonalRating(key, score, note, metaItem, skipMdSync) {
    if (!key) return;
    const map = Object.assign({}, loadRatingsMap());
    const existingHit = (!map[key] && metaItem && mdSync) ? mdSync.findRatingForItem(metaItem, map, getRatingTitleIndex()) : null;
    const targetKey = existingHit ? existingHit.key : key;
    const prev = map[targetKey] || map[key] || {};
    const m = metaItem || {};
    const mergedForMd = {
      enTitle: m.enTitle || '',
      title: m.enTitle || m.title || prev.title || '',
      origTitle: m.origTitle || prev.origTitle || m.title || '',
      russianTitle: m.russianTitle || m.ruTitle || prev.russianTitle || '',
      year: Number(m.year || prev.year) || extractYearFromText(m.yearText || m.meta || '') || 0,
      genres: (Array.isArray(m.genres) && m.genres.length) ? m.genres.slice(0, 4) : (prev.genres || []),
      type: m.type || (m.isSeries ? 'series' : (prev.type || 'movie')),
      isSeries: Boolean(m.isSeries || m.type === 'series' || prev.type === 'series'),
      ratedOn: prev.ratedOn || (mdSync ? mdSync.todayIsoDate() : '')
    };
    if (!score || score <= 0) {
      const wMap = Object.assign({}, loadWatchedMap());
      if (wMap[targetKey] || wMap[key]) {
        delete wMap[targetKey];
        delete wMap[key];
        localStorage.setItem(WATCHED_KEY, JSON.stringify(wMap));
        recordSyncTombstone(WATCHED_REMOVED_KEY, key);
        if (targetKey && targetKey !== key) recordSyncTombstone(WATCHED_REMOVED_KEY, targetKey);
      }
      delete map[targetKey];
      delete map[key];
    } else {
      map[key] = {
        score: Number(score),
        note: String(note || '').trim(),
        title: mergedForMd.title,
        origTitle: mergedForMd.origTitle,
        russianTitle: mergedForMd.russianTitle,
        imdbId: m.imdbId || prev.imdbId || '',
        ytsId: Number(m.ytsId || prev.ytsId) || 0,
        year: mergedForMd.year,
        genres: mergedForMd.genres,
        type: mergedForMd.type,
        ratedOn: prev.ratedOn || (mdSync ? mdSync.todayIsoDate() : ''),
        kinopoiskId: m.kinopoiskId || prev.kinopoiskId || '',
        updatedAt: Date.now()
      };
      if (targetKey !== key) {
        delete map[targetKey];
        // Also migrate watched entry so old title:year key isn't orphaned
        const wMap = Object.assign({}, loadWatchedMap());
        if (wMap[targetKey]) {
          wMap[key] = Math.max(Number(wMap[key]) || 0, Number(wMap[targetKey]) || 0);
          delete wMap[targetKey];
          localStorage.setItem(WATCHED_KEY, JSON.stringify(wMap));
        }
      }
    }
    localStorage.setItem(RATINGS_KEY, JSON.stringify(map));
    if (!score || score <= 0) {
      recordSyncTombstone(RATINGS_REMOVED_KEY, key);
      if (targetKey && targetKey !== key) recordSyncTombstone(RATINGS_REMOVED_KEY, targetKey);
    } else {
      clearSyncTombstone(RATINGS_REMOVED_KEY, key);
    }
    invalidateLibraryCaches();
    scheduleSilentTvSync();
    if (getActiveMlData()) {
      genreRailCache.clear();
      sessionHeroPicks.clear();
      renderHomeRails();
    }
    loadPersonalizedRecommendations();
    if (!skipMdSync && (mergedForMd.enTitle || mergedForMd.title) && settings.mdSyncEnabled) {
      if (!mergedForMd.year && m.imdbId) {
        // Without a year MOVIES.md can't tell remakes apart (Dune 1984 vs 2021); look it up first.
        fetchJsonSafe(imdb.buildMetaUrl(mergedForMd.isSeries ? 'series' : 'movie', m.imdbId)).then((json) => {
          const meta = json && json.meta ? json.meta : null;
          const y = meta ? extractYearFromText(meta.releaseInfo || meta.year || '') : 0;
          if (y) {
            mergedForMd.year = y;
            const fresh = Object.assign({}, loadRatingsMap());
            if (fresh[key] && !fresh[key].year) {
              fresh[key].year = y;
              localStorage.setItem(RATINGS_KEY, JSON.stringify(fresh));
              invalidateLibraryCaches();
            }
          }
          syncSingleRatingToMarkdown(mergedForMd, score);
        }).catch(() => syncSingleRatingToMarkdown(mergedForMd, score));
      } else {
        syncSingleRatingToMarkdown(mergedForMd, score);
      }
    }
  }

  let activeInputSubmit = null;

  function openInputModal(title, placeholder, initialValue, onSubmit) {
    if (!els.inputDialog || !els.inputDialogField) return;
    if (window.TvNav) window.TvNav.rememberFocus();
    activeInputSubmit = typeof onSubmit === 'function' ? onSubmit : null;
    els.inputDialogTitle.textContent = title || '';
    els.inputDialogField.placeholder = placeholder || '';
    els.inputDialogField.value = initialValue || '';
    els.inputDialog.showModal();
    if (window.TvNav && document.body && document.body.classList.contains('is-tv')) {
      window.TvNav.focusFirst(els.inputDialog);
    } else {
      setTimeout(() => {
        try {
          els.inputDialogField.focus();
          els.inputDialogField.select();
        } catch (_) {}
      }, 30);
    }
  }

  function closeInputModal() {
    activeInputSubmit = null;
    if (els.inputDialog && els.inputDialog.open) els.inputDialog.close();
    if (window.TvNav) window.TvNav.restoreFocus();
  }

  if (els.inputDialogForm) {
    els.inputDialogForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = els.inputDialogField.value;
      const cb = activeInputSubmit;
      closeInputModal();
      if (cb) cb(val);
    });
  }
  if (els.inputDialogCloseBtn) els.inputDialogCloseBtn.addEventListener('click', closeInputModal);
  if (els.inputDialogCancelBtn) els.inputDialogCancelBtn.addEventListener('click', closeInputModal);
  if (els.inputDialog) {
    els.inputDialog.addEventListener('click', (e) => {
      if (e.target === els.inputDialog) closeInputModal();
    });
  }

  // itemArg: rate something other than the open Details title (e.g. the post-watch prompt).
  function openRatingSheet(itemArg) {
    const movie = itemArg || currentMovie;
    if (!movie) return;
    const key = getTitleKey(movie);
    const existing = getPersonalRating(key, movie);
    if (window.TvNav) window.TvNav.rememberFocus();
    activeSheetCancel = null;
    els.sheetTitle.textContent = t('sheetRate', { title: movie.title });
    els.sheetList.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'nf-rate-grid';
    for (let s = 1; s <= 10; s++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nf-rate-cell' + (existing && Number(existing.score) === s ? ' active' : '');
      btn.textContent = String(s);
      btn.addEventListener('click', () => {
        els.sheetBackdrop.hidden = true;
        savePersonalRating(key, s, existing ? existing.note : '', movie);
        setKeyWatched(key, true);
        showToast(t('toastRated', { s }));
        if (movie === currentMovie) renderMovieHeader();
        if (displayedItems.length > 0 && !isDefaultHomeView() && !isDefaultSeriesView() && !isDefaultKidsView()) renderMovieCards(displayedItems);
        renderHomeRails();
        if (lastSearchItems.length > 0) renderSearchGrid(lastSearchItems);
        if (window.TvNav) window.TvNav.restoreFocus();
      });
      grid.appendChild(btn);
    }
    els.sheetList.appendChild(grid);

    const actions = document.createElement('div');
    actions.className = 'nf-rate-actions';

    const noteBtn = document.createElement('button');
    noteBtn.type = 'button';
    noteBtn.className = 'nf-sheet-option';
    noteBtn.textContent = existing && existing.note ? t('optEditNote') : t('optAddNote');
    noteBtn.addEventListener('click', () => {
      els.sheetBackdrop.hidden = true;
      if (!existing || !existing.score) {
        showToast(t('toastRateFirstForNote'));
        if (window.TvNav) window.TvNav.restoreFocus();
        return;
      }
      openInputModal(
        t('notePromptTitle', { title: movie.title }),
        t('notePromptPlaceholder'),
        existing.note || '',
        (nextNote) => {
          savePersonalRating(key, existing.score, nextNote, movie, true);
          showToast(t('toastNoteSaved'));
          if (movie === currentMovie) renderMovieHeader();
          if (displayedItems.length > 0) renderMovieCards(displayedItems);
        }
      );
    });
    actions.appendChild(noteBtn);

    if (existing) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'nf-sheet-option';
      clearBtn.textContent = t('optClearRating');
      clearBtn.addEventListener('click', () => {
        els.sheetBackdrop.hidden = true;
        savePersonalRating(key, 0, '', movie);
        showToast(t('toastRatingCleared'));
        if (movie === currentMovie) renderMovieHeader();
        if (displayedItems.length > 0 && !isDefaultHomeView() && !isDefaultSeriesView() && !isDefaultKidsView()) renderMovieCards(displayedItems);
        renderHomeRails();
        if (lastSearchItems.length > 0) renderSearchGrid(lastSearchItems);
        if (window.TvNav) window.TvNav.restoreFocus();
      });
      actions.appendChild(clearBtn);
    }

    els.sheetList.appendChild(actions);
    els.sheetBackdrop.hidden = false;
    if (window.TvNav) window.TvNav.focusFirst(els.sheetBackdrop);
  }

  function openSurpriseMe() {
    const ni = loadNotInterested();
    const wantSeries = queryState.scope === 'series';
    const wantMovies = queryState.scope === 'movies';
    const wantKids = queryState.scope === 'kids';
    const matchesScope = (x) => wantKids
      ? (imdb.isAllowedForKidsAge ? imdb.isAllowedForKidsAge(x, settings.kidsAge) : false)
      : (wantSeries ? isSeriesItem(x) : (wantMovies ? !isSeriesItem(x) : true));

    // When Personal ML sync is active, roll from top 45 unwatched ML picks for this tab first (never on Kids).
    if (!wantKids && getActiveMlData()) {
      const mlPool = getMlItemsForCurrentLibrary(wantSeries ? 'series' : (wantMovies ? 'movie' : ''))
        .filter(x => matchesScope(x) && !isItemSeen(x) && !ni[getTitleKey(x)])
        .slice(0, 45);
      if (mlPool.length > 0) {
        const picked = mlPool[Math.floor(Math.random() * mlPool.length)];
        openMovieDetails(picked);
        return;
      }
    }

    const seen = new Set();
    const rawPool = [];
    const pushAll = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const it of arr) {
        if (!it || !it.title) continue;
        const k = it.imdbId || getTitleKey(it);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        rawPool.push(it);
      }
    };
    if (wantKids) {
      pushAll(imdb.KIDS_COLLECTION);
      pushAll(displayedItems);
    } else {
      pushAll(displayedItems);
      pushAll(forYouItems);
      pushAll(cachedDefaultPopular);
      pushAll(loadWatchlist());
      if (typeof genreRailCache !== 'undefined') {
        for (const arr of genreRailCache.values()) pushAll(arr);
      }
      for (const colKey of Object.keys(imdb.CURATED_COLLECTIONS || {})) {
        if (colKey === 'bottom') continue;
        pushAll(imdb.CURATED_COLLECTIONS[colKey]);
      }
    }
    let pool = rawPool.filter(x =>
      matchesScope(x)
      && (Number(x.rating) || 0) >= 7.0
      && !isItemWatched(x)
      && !ni[getTitleKey(x)]
    );
    if (!pool.length) {
      pool = rawPool.filter(x => matchesScope(x) && (Number(x.rating) || 0) >= 7.0);
    }
    if (!pool.length) {
      pool = rawPool.filter(x => (Number(x.rating) || 0) >= 7.0);
    }
    if (!pool.length) {
      showToast(t('toastNoTitles'));
      return;
    }
    const picked = pool[Math.floor(Math.random() * pool.length)];
    openMovieDetails(picked);
  }

  const WATCHLIST_REMOVED_KEY = 'mf_watchlist_removed_v1';
  const HISTORY_REMOVED_KEY = 'mf_history_removed_v1';
  const RATINGS_REMOVED_KEY = 'mf_ratings_removed_v1';
  const WATCHED_REMOVED_KEY = 'mf_watched_removed_v1';

  function loadSyncTombstones(storageKey) {
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveSyncTombstones(storageKey, map) {
    try {
      const entries = Object.entries(map || {})
        .filter(([, v]) => Number(v) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 600);
      const out = {};
      for (const [k, v] of entries) out[k] = Number(v);
      localStorage.setItem(storageKey, JSON.stringify(out));
    } catch (_) {}
  }

  function recordSyncTombstone(storageKey, key, tsMs) {
    const k = String(key || '').trim().toLowerCase();
    if (!k) return;
    const map = loadSyncTombstones(storageKey);
    const ts = Math.max(Date.now(), Number(tsMs) || 0);
    if (ts > (Number(map[k]) || 0)) {
      map[k] = ts;
      saveSyncTombstones(storageKey, map);
    }
  }

  function clearSyncTombstone(storageKey, key) {
    const k = String(key || '').trim().toLowerCase();
    if (!k) return;
    const map = loadSyncTombstones(storageKey);
    if (map[k]) {
      delete map[k];
      saveSyncTombstones(storageKey, map);
    }
  }

  function mergeTombstoneMaps(localMap, incomingMap) {
    const out = Object.assign({}, localMap || {});
    if (incomingMap && typeof incomingMap === 'object') {
      for (const [k, v] of Object.entries(incomingMap)) {
        const ts = Number(v) || 0;
        if (ts > (Number(out[k]) || 0)) out[k] = ts;
      }
    }
    return out;
  }

  function buildLibraryBackupJson() {
    syncNativeProgressToLibrary();
    let playbackProgress = {};
    if (native && native.getAllSavedProgressJson) {
      try { playbackProgress = JSON.parse(native.getAllSavedProgressJson() || '{}') || {}; } catch (_) {}
    }
    const payload = {
      version: 5,
      exportedAt: new Date().toISOString(),
      settings: settings,
      watchlist: loadWatchlist(),
      watchlistRemoved: loadSyncTombstones(WATCHLIST_REMOVED_KEY),
      customLists: loadCustomLists(),
      watched: loadWatchedMap(),
      watchedRemoved: loadSyncTombstones(WATCHED_REMOVED_KEY),
      ratings: loadRatingsMap(),
      ratingsRemoved: loadSyncTombstones(RATINGS_REMOVED_KEY),
      continueList: loadContinueList(),
      continueDismissed: loadContinueDismissed(),
      watchHistory: loadWatchHistory(),
      historyRemoved: loadSyncTombstones(HISTORY_REMOVED_KEY),
      playbackProgress: playbackProgress
    };
    return JSON.stringify(payload, null, 2);
  }

  function loadContinueDismissed() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CONTINUE_DISMISSED_KEY) || '{}');
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveContinueDismissed(map) {
    try {
      const entries = Object.entries(map || {})
        .filter(([, v]) => Number(v) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]))
        .slice(0, 200);
      const out = {};
      for (const [k, v] of entries) out[k] = Number(v);
      localStorage.setItem(CONTINUE_DISMISSED_KEY, JSON.stringify(out));
    } catch (_) {}
  }

  function recordContinueDismissed(item, tsMs) {
    if (!item || !store || !store.continueIdentityKey) return;
    const k = store.continueIdentityKey(item);
    if (!k) return;
    const map = loadContinueDismissed();
    const ts = Math.max(Date.now(), Number(tsMs) || 0);
    if (ts > (Number(map[k]) || 0)) {
      map[k] = ts;
      saveContinueDismissed(map);
    }
  }

  let silentTvSyncTimer = null;
  function scheduleSilentTvSync() {
    if (document.body && document.body.classList.contains('is-ios')) return;
    pushTvSnapshotToNative();
    if (silentTvSyncTimer) clearTimeout(silentTvSyncTimer);
    silentTvSyncTimer = setTimeout(() => {
      silentTvSyncTimer = null;
      syncLibraryToTvNow(true);
    }, 1800);
  }

  function exportLibraryBackup() {
    const json = buildLibraryBackupJson();
    if (native && native.exportBackupJson) {
      native.exportBackupJson(json);
    } else {
      showToast(t('toastAndroidOnly'));
    }
  }

  function pushTvSnapshotToNative() {
    if (native && native.updateTvLibrarySnapshot) {
      try { native.updateTvLibrarySnapshot(buildLibraryBackupJson()); } catch (_) {}
    }
  }

  function playbackIdentityKey(it) {
    if (!it || typeof it !== 'object') return '';
    const iid = String(it.imdbId || '').trim().toLowerCase();
    const titleNorm = String(it.title || '').toLowerCase().replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ').trim();
    const base = iid || titleNorm || String(it.pageUrl || it.mediaKey || '').toLowerCase();
    if (!base) return '';
    const isSer = Boolean(it.isSeries || it.type === 'series' || (it.season && it.episode));
    if (isSer && it.season && it.episode) {
      return base + '#s' + it.season + 'e' + it.episode;
    }
    return base;
  }

  function itemProgressTs(it) {
    return Math.max(Number(it && it.updatedAt) || 0, Number(it && it.watchedAt) || 0);
  }

  function saveNativeProgressMirrorSafe(mediaKey, posSec, durSec, tsMs) {
    if (!mediaKey || !native) return;
    if (native.saveProgressWithTs) {
      native.saveProgressWithTs(mediaKey, Number(posSec) || 0, Number(durSec) || 0, Number(tsMs) || Date.now());
    } else if (native.saveProgress) {
      native.saveProgress(mediaKey, Number(posSec) || 0, Number(durSec) || 0);
    }
  }

  function mergePlaybackState(incomingContinue, incomingHistory, incomingProgress, incomingDismissed, incomingHistoryRemoved) {
    let changed = false;
    // 1. Merge native playbackProgress map (keyed by mediaKey) using newest timestamp
    let localProgress = {};
    if (native && native.getAllSavedProgressJson) {
      try { localProgress = JSON.parse(native.getAllSavedProgressJson() || '{}') || {}; } catch (_) {}
    }
    if (incomingProgress && typeof incomingProgress === 'object') {
      for (const [mKey, inc] of Object.entries(incomingProgress)) {
        if (!mKey || !inc || typeof inc !== 'object') continue;
        const incPos = Math.max(0, Math.floor(Number(inc.pos) || 0));
        const incDur = Math.max(0, Math.floor(Number(inc.dur) || 0));
        const incTs = Math.max(0, Math.floor(Number(inc.ts) || 0));
        const loc = localProgress[mKey];
        const locPos = loc ? Math.max(0, Math.floor(Number(loc.pos) || 0)) : 0;
        const locTs = loc ? Math.max(0, Math.floor(Number(loc.ts) || 0)) : 0;
        const incWins = !loc
          || (incTs > locTs)
          || (incTs === locTs && incPos > locPos);
        if (incWins && (incPos > 0 || (incTs > locTs && locPos > 0))) {
          saveNativeProgressMirrorSafe(mKey, incPos, incDur, incTs || Date.now());
          localProgress[mKey] = { pos: incPos, dur: incDur, ts: incTs };
          changed = true;
        }
      }
    }

    // 2. Commutative, tombstone-aware Continue Watching merge (1 card per movie/show, identical on TV & Phone)
    if (store && store.mergeContinueWatchingLists
      && (Array.isArray(incomingContinue) || (incomingDismissed && typeof incomingDismissed === 'object') || (incomingProgress && typeof incomingProgress === 'object'))) {
      const localList = loadContinueList();
      const localDismissed = loadContinueDismissed();
      const prevJson = JSON.stringify(localList);
      const prevDismissedJson = JSON.stringify(localDismissed);
      const merged = store.mergeContinueWatchingLists(
        localList,
        Array.isArray(incomingContinue) ? incomingContinue : [],
        localDismissed,
        incomingDismissed || {},
        localProgress
      );
      for (const up of merged.progressUpdates) {
        saveNativeProgressMirrorSafe(up.mediaKey, up.pos, up.dur, up.ts);
      }
      const nextJson = JSON.stringify(merged.list);
      const nextDismissedJson = JSON.stringify(merged.dismissed);
      if (nextJson !== prevJson) {
        localStorage.setItem(CONTINUE_KEY, nextJson);
        changed = true;
      }
      if (nextDismissedJson !== prevDismissedJson) {
        saveContinueDismissed(merged.dismissed);
        changed = true;
      }
    }

    // 3. Merge watchHistory by canonical cross-source identity, preserving counts/dates/tombstones up to 500 items
    const histTombstones = mergeTombstoneMaps(loadSyncTombstones(HISTORY_REMOVED_KEY), incomingHistoryRemoved);
    saveSyncTombstones(HISTORY_REMOVED_KEY, histTombstones);
    if ((Array.isArray(incomingHistory) && incomingHistory.length > 0) || (incomingHistoryRemoved && Object.keys(incomingHistoryRemoved).length > 0)) {
      const localHist = loadWatchHistory();
      const byKey = new Map();
      const histKeyFor = (it) => (store && store.watchHistoryIdentityKey ? store.watchHistoryIdentityKey(it) : playbackIdentityKey(it));
      const addHist = (it, isIncoming) => {
        if (!it || typeof it !== 'object') return;
        const idKey = histKeyFor(it);
        if (!idKey) return;
        const curTs = itemProgressTs(it);
        const delTs = Number(histTombstones[idKey.toLowerCase()]) || 0;
        if (delTs > 0 && delTs >= curTs) return;
        const prev = byKey.get(idKey);
        if (!prev) {
          byKey.set(idKey, Object.assign({}, it));
          if (isIncoming) changed = true;
          return;
        }
        const prevTs = itemProgressTs(prev);
        const prevPos = Math.floor(Number(prev.positionSec) || 0);
        const curPos = Math.floor(Number(it.positionSec) || 0);
        const maxCount = Math.max(Number(prev.watchCount) || 1, Number(it.watchCount) || 1);
        const minFirst = Math.min(Number(prev.firstWatchedAt) || prevTs || Infinity, Number(it.firstWatchedAt) || curTs || Infinity);
        const maxDur = Math.max(Number(it.durationSec) || 0, Number(prev.durationSec) || 0);
        if ((curTs > prevTs) || (curTs === prevTs && curPos > prevPos)) {
          byKey.set(idKey, Object.assign({}, prev, it, {
            durationSec: maxDur,
            watchCount: maxCount,
            firstWatchedAt: Number.isFinite(minFirst) ? minFirst : curTs
          }));
          changed = true;
        } else {
          prev.durationSec = maxDur;
          prev.watchCount = maxCount;
          if (Number.isFinite(minFirst)) prev.firstWatchedAt = minFirst;
        }
      };
      for (const it of localHist) addHist(it, false);
      if (Array.isArray(incomingHistory)) {
        for (const it of incomingHistory) addHist(it, true);
      }
      const mergedHist = Array.from(byKey.values())
        .sort((a, b) => itemProgressTs(b) - itemProgressTs(a))
        .slice(0, 500);
      if (JSON.stringify(mergedHist) !== JSON.stringify(localHist)) {
        saveWatchHistory(mergedHist);
        changed = true;
      }
    }

    if (changed) {
      syncNativeProgressToLibrary();
      renderContinueList();
      if (activeTab === 'history') renderWatchHistory();
    }
    return changed;
  }

  function mergeIncomingTvLibrary(tvLibJson) {
    if (!tvLibJson || tvLibJson.length < 4) return 0;
    try {
      const data = JSON.parse(tvLibJson);
      if (!data || typeof data !== 'object') return 0;
      let newRatings = 0;
      let uiDirty = false;
      const ratingsTombstones = mergeTombstoneMaps(loadSyncTombstones(RATINGS_REMOVED_KEY), data.ratingsRemoved);
      saveSyncTombstones(RATINGS_REMOVED_KEY, ratingsTombstones);
      const watchedTombstones = mergeTombstoneMaps(loadSyncTombstones(WATCHED_REMOVED_KEY), data.watchedRemoved);
      saveSyncTombstones(WATCHED_REMOVED_KEY, watchedTombstones);
      if (data.watched && typeof data.watched === 'object') {
        const curW = loadWatchedMap();
        const nextW = Object.assign({}, curW);
        for (const [k, ts] of Object.entries(data.watched)) {
          const lowK = String(k).toLowerCase();
          const delTs = Math.max(Number(ratingsTombstones[lowK]) || 0, Number(watchedTombstones[lowK]) || 0);
          if (delTs > 0 && delTs >= (Number(ts) || 0)) continue;
          if ((Number(ts) || 0) > (Number(nextW[k]) || 0)) {
            nextW[k] = ts;
            uiDirty = true;
          }
        }
        for (const [k, delTs] of Object.entries(ratingsTombstones)) {
          if (nextW[k] && delTs >= (Number(nextW[k]) || 0)) {
            delete nextW[k];
            uiDirty = true;
          }
        }
        for (const [k, delTs] of Object.entries(watchedTombstones)) {
          if (nextW[k] && delTs >= (Number(nextW[k]) || 0)) {
            delete nextW[k];
            uiDirty = true;
          }
        }
        localStorage.setItem(WATCHED_KEY, JSON.stringify(nextW));
      }
      if (data.ratings && typeof data.ratings === 'object') {
        const cur = loadRatingsMap();
        const merged = Object.assign({}, cur);
        const idx = mdSync ? mdSync.buildTitleYearIndex(merged) : null;
        for (const [k, val] of Object.entries(data.ratings)) {
          if (!val || typeof val !== 'object') continue;
          const delTs = Number(ratingsTombstones[String(k).toLowerCase()]) || 0;
          if (delTs > 0 && delTs >= (Number(val.updatedAt) || 0)) continue;
          const dupHit = (!merged[k] && mdSync && idx) ? mdSync.findRatingForItem(val, merged, idx) : null;
          const prev = merged[k] || (dupHit ? dupHit.entry : null);
          if (!prev || (Number(val.updatedAt) || 0) > (Number(prev.updatedAt) || 0)) {
            if (dupHit && dupHit.key && dupHit.key !== k) {
              delete merged[dupHit.key];
            }
            merged[k] = val;
            newRatings++;
            uiDirty = true;
            if (settings.mdSyncEnabled && val.title && val.score) {
              const entryIsSeries = val.type === 'series' || Boolean(val.isSeries);
              syncSingleRatingToMarkdown({
                title: val.title,
                year: val.year || '',
                imdbId: val.imdbId || '',
                type: entryIsSeries ? 'series' : 'movie',
                isSeries: entryIsSeries,
                genres: Array.isArray(val.genres) ? val.genres : [],
                russianTitle: val.russianTitle || ''
              }, Number(val.score));
            }
          }
        }
        for (const [k, delTs] of Object.entries(ratingsTombstones)) {
          if (merged[k] && delTs >= (Number(merged[k].updatedAt) || 0)) {
            delete merged[k];
            uiDirty = true;
          }
        }
        localStorage.setItem(RATINGS_KEY, JSON.stringify(merged));
      }
      invalidateLibraryCaches();
      const wlTombstones = mergeTombstoneMaps(loadSyncTombstones(WATCHLIST_REMOVED_KEY), data.watchlistRemoved);
      saveSyncTombstones(WATCHLIST_REMOVED_KEY, wlTombstones);
      if (Array.isArray(data.watchlist) || (data.watchlistRemoved && Object.keys(data.watchlistRemoved).length > 0)) {
        const existing = loadWatchlist();
        const combined = [];
        const seen = new Set();
        const considerWl = (it) => {
          if (!it || typeof it !== 'object') return;
          const k = String(it.key || it.imdbId || '').trim();
          const lowK = k.toLowerCase();
          if (!k || seen.has(lowK)) return;
          const addedTs = Number(it.addedAt || it.savedAt) || 0;
          const delTs = Number(wlTombstones[lowK]) || (it.imdbId ? Number(wlTombstones[String(it.imdbId).toLowerCase()]) || 0 : 0);
          if (delTs > 0 && delTs >= addedTs) return;
          if (isItemWatched(it)) return;
          seen.add(lowK);
          combined.push(it);
        };
        existing.forEach(considerWl);
        if (Array.isArray(data.watchlist)) data.watchlist.forEach(considerWl);
        if (JSON.stringify(combined) !== JSON.stringify(existing)) {
          saveWatchlist(combined);
          uiDirty = true;
        }
      }
      if (Array.isArray(data.customLists) && data.customLists.length > 0) {
        const existingCl = loadCustomLists();
        const byId = new Map(existingCl.map(c => [c.id, c]));
        let clChanged = false;
        for (const cl of data.customLists) {
          if (cl && cl.id && !byId.has(cl.id)) {
            byId.set(cl.id, cl);
            clChanged = true;
          }
        }
        if (clChanged) {
          saveCustomLists(Array.from(byId.values()));
          uiDirty = true;
        }
      }
      // Merge peer's latest Continue Watching, Watch History, tombstones & native playback progress (newest timestamp wins!)
      const playbackChanged = mergePlaybackState(
        data.continueList,
        data.watchHistory,
        data.playbackProgress,
        data.continueDismissed,
        data.historyRemoved
      );
      invalidateLibraryCaches();
      pruneWatchedFromWatchlist();
      pushTvSnapshotToNative();
      updateWatchlistChipLabel();
      renderContinueList();
      if (activeTab === 'history') renderWatchHistory();
      if (uiDirty) {
        renderHomeRails();
        renderForYouRail();
        if (queryState.scope === 'watchlist') runImdbQuery(false);
        else if (displayedItems.length > 0 && !isDefaultHomeView() && !isDefaultSeriesView() && !isDefaultKidsView()) renderMovieCards(displayedItems);
      }
      if (currentMovie && (uiDirty || playbackChanged)) renderMovieHeader();
      return newRatings;
    } catch (_) {
      return 0;
    }
  }

  window.__onPeerLibrarySynced = (rawJson) => {
    mergeIncomingTvLibrary(rawJson);
  };

  let tvSyncInFlight = false;
  function syncLibraryToTvNow(silent) {
    if (!native || !native.syncLibraryToTvTwoWay) {
      if (!silent) showToast(t('toastAndroidOnly'));
      return;
    }
    if (tvSyncInFlight) return;
    tvSyncInFlight = true;
    if (!silent) showToast(t('tvSyncing'));
    const json = buildLibraryBackupJson();
    const reqId = 'tvs' + (++reqSeq);
    new Promise((resolve, reject) => {
      pendingRequests.set(reqId, { resolve, reject });
      native.syncLibraryToTvTwoWay(reqId, json, '', Boolean(silent));
      setTimeout(() => {
        if (pendingRequests.has(reqId)) {
          pendingRequests.delete(reqId);
          reject(new Error('Timeout'));
        }
      }, silent ? 6000 : 12000);
    }).then((raw) => {
      tvSyncInFlight = false;
      let tvName = 'Google TV';
      let tvLib = '';
      try {
        const parsed = JSON.parse(raw || '{}');
        if (parsed.tvName) tvName = parsed.tvName;
        if (parsed.tvLibraryJson) tvLib = parsed.tvLibraryJson;
      } catch (_) {}
      const mergedRatings = mergeIncomingTvLibrary(tvLib);
      if (!silent) {
        showToast(t('tvSyncTwoWayDone', { name: tvName }));
      } else if (mergedRatings > 0) {
        showToast(t('tvSyncTwoWayDone', { name: tvName }));
      }
    }).catch((err) => {
      tvSyncInFlight = false;
      if (!silent) {
        showToast(t('tvSyncFailed', { err: err && err.message ? err.message : String(err) }));
      }
    });
  }

  function openCurrentMovieOnTvApp() {
    if (!currentMovie) return;
    if (!native || !native.openMovieOnTvApp) {
      showToast(t('toastAndroidOnly'));
      return;
    }
    showToast(t('openingOnTvApp'));
    const payload = JSON.stringify({
      imdbId: currentMovie.imdbId || '',
      title: currentMovie.title || '',
      origTitle: currentMovie.origTitle || '',
      yearText: currentMovie.yearText || '',
      posterUrl: currentMovie.posterUrl || '',
      backdropUrl: currentMovie.backdropUrl || '',
      type: currentMovie.isSeries ? 'series' : 'movie',
      isSeries: Boolean(currentMovie.isSeries),
      ratingText: currentMovie.ratingText || '',
      autoPlay: true
    });
    const reqId = 'tvo' + (++reqSeq);
    new Promise((resolve, reject) => {
      pendingRequests.set(reqId, { resolve, reject });
      native.openMovieOnTvApp(reqId, payload);
      setTimeout(() => {
        if (pendingRequests.has(reqId)) {
          pendingRequests.delete(reqId);
          reject(new Error('Timeout'));
        }
      }, 8000);
    }).then((msg) => {
      showToast(msg || 'Opening on Google TV');
    }).catch((err) => {
      showToast(t('tvSyncFailed', { err: err && err.message ? err.message : String(err) }));
    });
  }

  window.__openTvHandoff = (rawJson) => {
    try {
      const m = JSON.parse(rawJson || '{}');
      if (!m || (!m.imdbId && !m.title)) return;
      openMovieDetails(Object.assign({}, m, { autoPlay: true }));
    } catch (_) {}
  };

  window.__onVoiceSearchResult = (text) => {
    const q = String(text || '').trim();
    if (!q || !els.searchInput) return;
    switchTab('search');
    els.searchInput.value = q;
    if (els.searchClearBtn) els.searchClearBtn.hidden = false;
    if (els.searchForm) els.searchForm.dispatchEvent(new Event('submit', { cancelable: true }));
  };

  window.__onBackupImported = (rawJson) => {
    try {
      const cleaned = String(rawJson || '').replace(/^\uFEFF/, '').trim();
      if (!cleaned) return;
      const data = JSON.parse(cleaned);
      if (!data || typeof data !== 'object') throw new Error('Invalid backup file');
      if (Array.isArray(data.customLists)) saveCustomLists(data.customLists);
      const rTombstones = mergeTombstoneMaps(loadSyncTombstones(RATINGS_REMOVED_KEY), data.ratingsRemoved);
      saveSyncTombstones(RATINGS_REMOVED_KEY, rTombstones);
      const wTombstones = mergeTombstoneMaps(loadSyncTombstones(WATCHED_REMOVED_KEY), data.watchedRemoved);
      saveSyncTombstones(WATCHED_REMOVED_KEY, wTombstones);
      const wlTombstones = mergeTombstoneMaps(loadSyncTombstones(WATCHLIST_REMOVED_KEY), data.watchlistRemoved);
      saveSyncTombstones(WATCHLIST_REMOVED_KEY, wlTombstones);
      const histTombstones = mergeTombstoneMaps(loadSyncTombstones(HISTORY_REMOVED_KEY), data.historyRemoved);
      saveSyncTombstones(HISTORY_REMOVED_KEY, histTombstones);
      if (data.watched && typeof data.watched === 'object') {
        const nextW = Object.assign({}, loadWatchedMap());
        for (const [k, ts] of Object.entries(data.watched)) {
          const lowK = String(k).toLowerCase();
          const delTs = Math.max(Number(rTombstones[lowK]) || 0, Number(wTombstones[lowK]) || 0);
          if (delTs > 0 && delTs >= (Number(ts) || 0)) continue;
          if ((Number(ts) || 0) > (Number(nextW[k]) || 0)) nextW[k] = ts;
        }
        for (const [k, delTs] of Object.entries(wTombstones)) {
          if (nextW[k] && delTs >= (Number(nextW[k]) || 0)) delete nextW[k];
        }
        localStorage.setItem(WATCHED_KEY, JSON.stringify(nextW));
      }
      if (data.ratings && typeof data.ratings === 'object') {
        const nextR = Object.assign({}, loadRatingsMap());
        for (const [k, val] of Object.entries(data.ratings)) {
          if (!val || typeof val !== 'object') continue;
          const lowK = String(k).toLowerCase();
          const delTs = Number(rTombstones[lowK]) || 0;
          if (delTs > 0 && delTs >= (Number(val.updatedAt) || 0)) continue;
          const prev = nextR[k];
          if (!prev || (Number(val.updatedAt) || 0) > (Number(prev.updatedAt) || 0)) {
            nextR[k] = val;
          }
        }
        for (const [k, delTs] of Object.entries(rTombstones)) {
          if (nextR[k] && delTs >= (Number(nextR[k].updatedAt) || 0)) delete nextR[k];
        }
        localStorage.setItem(RATINGS_KEY, JSON.stringify(nextR));
      }
      if (Array.isArray(data.watchlist)) {
        const mergedWl = [];
        const seenWl = new Set();
        const addWl = (it) => {
          if (!it || typeof it !== 'object') return;
          const k = String(it.key || it.imdbId || '').trim();
          const lowK = k.toLowerCase();
          if (!k || seenWl.has(lowK)) return;
          const addedTs = Number(it.addedAt || it.savedAt) || 0;
          const delTs = Number(wlTombstones[lowK]) || (it.imdbId ? Number(wlTombstones[String(it.imdbId).toLowerCase()]) || 0 : 0);
          if (delTs > 0 && delTs >= addedTs) return;
          seenWl.add(lowK);
          mergedWl.push(it);
        };
        loadWatchlist().forEach(addWl);
        data.watchlist.forEach(addWl);
        saveWatchlist(mergedWl);
      }
      invalidateLibraryCaches();
      pruneWatchedFromWatchlist();
      // Merge continueList, watchHistory, tombstones & playbackProgress by newest timestamp (never overwrite newer TV progress!)
      mergePlaybackState(data.continueList, data.watchHistory, data.playbackProgress, data.continueDismissed);
      pushTvSnapshotToNative();
      if (data.settings && typeof data.settings === 'object') {
        saveSettings(Object.assign({}, settings, data.settings));
      }
      updateWatchlistChipLabel();
      renderContinueList();
      renderWatchHistory();
      loadPersonalizedRecommendations();
      renderHomeRails();
      if (displayedItems.length > 0) renderMovieCards(displayedItems);
      if (currentMovie) renderMovieHeader();
      loadReleaseRadar();
      showToast(t('toastBackupRestored', { saved: loadWatchlist().length, watched: Object.keys(loadWatchedMap()).length }));
    } catch (e) {
      showToast(t('toastBackupImportErr', { err: e.message }));
    }
  };

  window.__openImdbDeepLink = async (imdbId) => {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return;
    showToast(t('toastOpeningShared'));
    let res = await fetchJsonSafe(imdb.buildMetaUrl('movie', imdbId));
    let type = 'movie';
    if (!res || !res.meta || !res.meta.name) {
      res = await fetchJsonSafe(imdb.buildMetaUrl('series', imdbId));
      type = 'series';
    }
    if (res && res.meta && res.meta.name) {
      openMovieDetails(imdb.normalizeCinemetaItem(res.meta, type));
    } else {
      showToast(t('toastImdbNotFound', { id: imdbId }));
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
    try {
      const arr = JSON.parse(localStorage.getItem(WATCHLIST_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function pruneWatchedFromWatchlist() {
    const list = loadWatchlist();
    if (!list.length) return list;
    const cleaned = list.filter(x => x && !isItemWatched(x));
    if (cleaned.length !== list.length) {
      saveWatchlist(cleaned);
    }
    return cleaned;
  }

  function saveWatchlist(list) {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list.slice(0, 120)));
    updateWatchlistChipLabel();
  }

  // ---- CUSTOM LISTS (PLAYLISTS) ----

  function loadCustomLists() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_LISTS_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveCustomLists(lists) {
    localStorage.setItem(CUSTOM_LISTS_KEY, JSON.stringify((Array.isArray(lists) ? lists : []).slice(0, 30)));
  }

  function createCustomListPrompt(itemToAdd) {
    openInputModal(t('newListModalTitle'), t('newListPlaceholder'), '', (raw) => {
      const name = String(raw || '').trim();
      if (!name) return;
      const lists = loadCustomLists();
      const id = 'cl_' + Date.now();
      const entry = { id, name, items: [] };
      if (itemToAdd) {
        entry.items.push(normalizeSavedItem(itemToAdd));
      }
      lists.push(entry);
      saveCustomLists(lists);
      showToast(t('toastListCreated', { name }));
      if (queryState.scope === 'watchlist') runImdbQuery(false);
    });
  }

  function normalizeSavedItem(item) {
    return store ? store.normalizeSavedItem(item) : {
      key: getTitleKey(item),
      imdbId: item.imdbId || '',
      url: item.url || '',
      title: item.title || 'Movie',
      year: item.year || 0,
      yearText: item.yearText || (item.year ? String(item.year) : ''),
      rating: item.rating || item.ratingNum || 0,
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
    };
  }

  function openCustomListPicker(item) {
    const lists = loadCustomLists();
    const k = getTitleKey(item);
    const opts = lists.map(l => {
      const has = (l.items || []).some(x => x.key === k || (item.imdbId && x.imdbId === item.imdbId));
      return { value: 'toggle:' + l.id, label: (has ? '✓ ' : '+ ') + l.name + ' (' + (l.items ? l.items.length : 0) + ')' };
    });
    opts.push({ value: '__new__', label: t('newListBtn') });
    openSheet(t('quickCustomList'), opts, '', (val) => {
      if (val === '__new__') {
        createCustomListPrompt(item);
        return;
      }
      if (val.startsWith('toggle:')) {
        const lid = val.slice(7);
        const all = loadCustomLists();
        const target = all.find(x => x.id === lid);
        if (!target) return;
        target.items = Array.isArray(target.items) ? target.items : [];
        const idx = target.items.findIndex(x => x.key === k || (item.imdbId && x.imdbId === item.imdbId));
        if (idx >= 0) {
          target.items.splice(idx, 1);
          showToast(t('toastRemovedFromList', { name: target.name }));
        } else {
          target.items.unshift(normalizeSavedItem(item));
          showToast(t('toastAddedToList', { name: target.name }));
        }
        saveCustomLists(all);
        if (queryState.scope === 'watchlist') runImdbQuery(false);
      }
    });
  }

  function renderMyListFiltersRow() {
    if (!els.myListFiltersRow) return;
    els.myListFiltersRow.hidden = true;
    els.myListFiltersRow.textContent = '';
  }

  function isInWatchlist(item) {
    const k = getTitleKey(item);
    if (!k) return false;
    return loadWatchlist().some(x => x.key === k || (item.imdbId && x.imdbId === item.imdbId));
  }

  function removeFromWatchlist(itemOrKey) {
    if (!itemOrKey) return false;
    const k = typeof itemOrKey === 'string' ? itemOrKey : getTitleKey(itemOrKey);
    const imdb = typeof itemOrKey === 'object' ? (itemOrKey.imdbId || '') : '';
    if (!k && !imdb) return false;
    const list = loadWatchlist();
    const filtered = list.filter(x => !(
      (k && x.key === k)
      || (imdb && x.imdbId === imdb)
      || (k && x.imdbId && ('imdb:' + x.imdbId) === k)
    ));
    if (filtered.length === list.length) return false;
    saveWatchlist(filtered);
    return true;
  }

  function toggleWatchlist(item) {
    const k = getTitleKey(item);
    if (!k) return false;
    const list = loadWatchlist();
    const idx = list.findIndex(x => x.key === k || (item.imdbId && x.imdbId === item.imdbId));
    if (idx >= 0) {
      list.splice(idx, 1);
      saveWatchlist(list);
      recordSyncTombstone(WATCHLIST_REMOVED_KEY, k);
      if (item.imdbId) recordSyncTombstone(WATCHLIST_REMOVED_KEY, item.imdbId);
      scheduleSilentTvSync();
      showToast(t('toastRemovedList'));
      return false;
    }
    const entry = Object.assign(normalizeSavedItem(item), { addedAt: Date.now() });
    list.unshift(entry);
    saveWatchlist(list);
    clearSyncTombstone(WATCHLIST_REMOVED_KEY, k);
    if (item.imdbId) clearSyncTombstone(WATCHLIST_REMOVED_KEY, item.imdbId);
    scheduleSilentTvSync();
    showToast(t('toastAddedList'));
    return true;
  }

  function updateWatchlistChipLabel() {
    if (!els.watchlistPresetBtn) return;
    const count = loadWatchlist().length;
    els.watchlistPresetBtn.textContent = count > 0
      ? t('scopeMyListCount', { n: count })
      : t('scopeMyList');
  }

  function loadWatchedMap() {
    if (cachedWatchedMap) return cachedWatchedMap;
    try { cachedWatchedMap = JSON.parse(localStorage.getItem(WATCHED_KEY) || '{}'); }
    catch (_) { cachedWatchedMap = {}; }
    return cachedWatchedMap;
  }

  function isKeyWatched(key) {
    if (!key) return false;
    return Boolean(loadWatchedMap()[key]);
  }

  function setKeyWatched(key, watched) {
    if (!key) return;
    const map = Object.assign({}, loadWatchedMap());
    if (watched) {
      map[key] = Date.now();
      clearSyncTombstone(WATCHED_REMOVED_KEY, key);
      if (!/#s\d+e\d+$/i.test(key)) {
        removeFromWatchlist(key);
      }
    } else {
      delete map[key];
      recordSyncTombstone(WATCHED_REMOVED_KEY, key);
    }
    localStorage.setItem(WATCHED_KEY, JSON.stringify(map));
    invalidateLibraryCaches();
    scheduleSilentTvSync();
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

  function openSheet(title, options, currentValue, onSelect, onCancel) {
    activeSheetCancel = typeof onCancel === 'function' ? onCancel : null;
    els.sheetTitle.textContent = title;
    els.sheetList.textContent = '';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = String(opt.value) === String(currentValue);
      btn.className = 'nf-sheet-option' + (isSelected ? ' active' : '');
      const lbl = document.createElement('span');
      lbl.textContent = opt.label;
      btn.appendChild(lbl);
      if (isSelected) {
        const chk = document.createElement('span');
        chk.className = 'nf-sheet-check';
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '13');
        svg.setAttribute('height', '13');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '3');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        const poly = document.createElementNS(ns, 'polyline');
        poly.setAttribute('points', '20 6 9 17 4 12');
        svg.appendChild(poly);
        chk.appendChild(svg);
        btn.appendChild(chk);
      }
      btn.addEventListener('click', () => {
        const tabBefore = activeTab;
        const personBefore = queryState.person;
        activeSheetCancel = null;
        els.sheetBackdrop.hidden = true;
        onSelect(opt.value, opt);
        if (window.TvNav && activeTab === tabBefore && queryState.person === personBefore && els.sheetBackdrop.hidden
          && (!els.settingsDialog || !els.settingsDialog.open)
          && (!els.inputDialog || !els.inputDialog.open)) {
          window.TvNav.restoreFocus();
        }
      });
      els.sheetList.appendChild(btn);
    }
    if (window.TvNav) window.TvNav.rememberFocus();
    els.sheetBackdrop.hidden = false;
    if (window.TvNav) window.TvNav.focusFirst(els.sheetBackdrop);
  }

  function closeSheet() {
    els.sheetBackdrop.hidden = true;
    const cancelCb = activeSheetCancel;
    activeSheetCancel = null;
    if (cancelCb) cancelCb();
    if (window.TvNav) window.TvNav.restoreFocus();
  }

  els.sheetCloseBtn.addEventListener('click', closeSheet);
  els.sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === els.sheetBackdrop) closeSheet();
  });

  // ---- NATIVE BRIDGE ----

  function callNativeAsync(fn, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = 'r' + (reqSeq++);
      const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 40000;
      const timer = setTimeout(() => {
        if (!pendingRequests.has(id)) return;
        pendingRequests.delete(id);
        reject(new Error('Request timed out'));
      }, ms);
      pendingRequests.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      try {
        fn(id);
      } catch (err) {
        clearTimeout(timer);
        pendingRequests.delete(id);
        reject(err);
      }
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

  // Next/previous episode, crossing season boundaries (S1 finale -> S2E1, S2E1 <- S1 finale).
  function getAdjacentEpisode(movie, delta) {
    if (!movie || !movie.isSeries) return null;
    const eps = getEpisodesForSeasonOf(movie, movie.selectedSeason);
    const curIdx = eps.findIndex(e => String(e.episode) === String(movie.selectedEpisode));
    if (curIdx < 0) return null;
    const nextIdx = curIdx + delta;
    if (nextIdx >= 0 && nextIdx < eps.length) {
      return { season: String(movie.selectedSeason || ''), episode: String(eps[nextIdx].episode), name: eps[nextIdx].name || '', crossSeason: false };
    }
    const seasons = Array.isArray(movie.seasons) ? movie.seasons : [];
    const sIdx = seasons.findIndex(s => String(s.id) === String(movie.selectedSeason));
    const ns = sIdx >= 0 ? seasons[sIdx + delta] : null;
    if (!ns) return null;
    const nEps = getEpisodesForSeasonOf(movie, ns.id);
    const target = delta > 0 ? nEps[0] : nEps[nEps.length - 1];
    if (!target && delta < 0) return null;
    return {
      season: String(ns.id),
      episode: target ? String(target.episode) : '1',
      name: target ? (target.name || '') : (ns.name || ''),
      crossSeason: true
    };
  }

  function hasNextEpisode(movieArg) {
    return Boolean(getAdjacentEpisode(movieArg || getRemoteMovie(), 1));
  }

  let tvAutoNextAction = null;

  // onDone: what to start when the countdown ends (default: next episode).
  function startTvAutoNextCountdown(epKey, onDone) {
    if (tvAutoNextTimer || lastTvAutoNextKey === epKey) return;
    lastTvAutoNextKey = epKey;
    tvAutoNextSec = 8;
    tvAutoNextAction = typeof onDone === 'function' ? onDone : (() => stepEpisode(1, 'tv'));
    const label = () => (onDone ? t('queueNextIn', { s: tvAutoNextSec }) : t('nextEpisodeIn', { s: tvAutoNextSec }));
    els.remoteNextText.textContent = label();
    els.remoteNextBanner.hidden = false;
    tvAutoNextTimer = setInterval(() => {
      tvAutoNextSec -= 1;
      if (tvAutoNextSec <= 0) {
        const act = tvAutoNextAction;
        cancelTvAutoNext();
        if (act) act();
      } else {
        els.remoteNextText.textContent = label();
      }
    }, 1000);
  }

  window.__remoteNextEpisode = () => {
    cancelTvAutoNext();
    const rm = getRemoteMovie();
    if (rm && rm.isSeries) stepEpisode(1, 'tv');
  };

  let hydratingCastUrl = '';

  async function hydrateCurrentMovieForCastState(state) {
    if (!state || !state.connected || !state.title || castMovie || !native || !native.loadRezkaMovie) return;
    const pool = loadContinueList().concat(loadWatchHistory());
    const match = pool.find(x => x && x.pageUrl && (
      (state.streamUrl && x.streamUrl === state.streamUrl)
      || (x.title && x.title === state.title)
    ));
    if (!match || !match.pageUrl || hydratingCastUrl === match.pageUrl) return;
    hydratingCastUrl = match.pageUrl;
    try {
      const rawJson = await callNativeAsync(id => native.loadRezkaMovie(id, match.pageUrl));
      if (castMovie) return;
      const data = JSON.parse(rawJson || '{}');
      const seasons = Array.isArray(data.seasons) ? data.seasons : [];
      const episodes = Array.isArray(data.episodes) ? data.episodes : [];
      const translators = Array.isArray(data.translators) ? data.translators : [];
      const defaultTrans = translators.find(tr => tr.active) || translators[0];
      const activeTrans = (match.translatorId && translators.find(tr => String(tr.id) === String(match.translatorId)))
        || defaultTrans;
      const defaultSeason = seasons.find(s => s.active) || seasons[0];
      const activeSeason = (match.season && seasons.find(s => String(s.id) === String(match.season)))
        || defaultSeason;
      const selSeason = activeSeason ? activeSeason.id : (match.season || '');
      const seasonEps = selSeason ? episodes.filter(e => String(e.season) === String(selSeason)) : episodes;
      const defaultEp = seasonEps.find(e => e.active) || seasonEps[0];
      const activeEp = (match.episode && seasonEps.find(e => String(e.episode) === String(match.episode)))
        || defaultEp;
      const selEpisode = activeEp ? activeEp.episode : (match.episode || '');
      let streams = catalog.parseStreamsString(data.rawStreams || '');
      let subtitles = catalog.parseSubtitlesString(data.rawSubtitles || '');
      let nextSeasons = seasons;
      let nextEpisodes = episodes;

      const isSeriesHydrated = Boolean(data.isSeries || match.isSeries || seasons.length > 0 || episodes.length > 0);
      const selectionDiffers = Boolean(
        (activeTrans && defaultTrans && String(activeTrans.id) !== String(defaultTrans.id))
        || (isSeriesHydrated && match.season && defaultSeason && String(match.season) !== String(defaultSeason.id))
        || (isSeriesHydrated && match.episode && defaultEp && String(match.episode) !== String(defaultEp.episode))
      );
      if ((selectionDiffers || streams.length === 0) && data.id && activeTrans && native.fetchRezkaStreams) {
        try {
          const epRaw = await callNativeAsync(id => native.fetchRezkaStreams(
            id,
            String(data.id),
            String(activeTrans.id),
            isSeriesHydrated,
            String(selSeason || '1'),
            String(selEpisode || '1'),
            String(activeTrans.camrip || '0'),
            String(activeTrans.ads || '0'),
            String(activeTrans.director || '0')
          ));
          const epRes = JSON.parse(epRaw || '{}');
          if (Array.isArray(epRes.seasons) && epRes.seasons.length > 0) nextSeasons = epRes.seasons;
          if (Array.isArray(epRes.episodes) && epRes.episodes.length > 0) nextEpisodes = epRes.episodes;
          const parsedStreams = catalog.parseStreamsString(epRes.rawStreams || '');
          if (parsedStreams.length > 0) streams = parsedStreams;
          const parsedSubs = catalog.parseSubtitlesString(epRes.rawSubtitles || '');
          if (parsedSubs.length > 0) subtitles = parsedSubs;
        } catch (_) {}
      }

      if (castMovie) return;
      const cleanTitle = String(match.title || data.title || 'Movie').replace(/\s*·\s*S\d+E\d+$/i, '').trim();
      const hydrated = {
        id: data.id || '',
        imdbId: match.imdbId || '',
        ytsId: 0,
        trailerId: '',
        url: data.url || match.pageUrl,
        title: cleanTitle || data.title || 'Movie',
        enTitle: cleanTitle || data.origTitle || '',
        ruTitle: (data.title && /[а-яё]/i.test(data.title)) ? data.title : '',
        origTitle: data.origTitle || '',
        year: 0,
        yearText: '',
        ratingNum: 0,
        ratingText: '',
        genres: [],
        posterUrl: match.posterUrl || data.posterUrl || '',
        backdropUrl: match.posterUrl || data.posterUrl || '',
        meta: data.meta || '',
        rating: data.rating || '',
        description: data.description || '',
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
        isSeries: isSeriesHydrated,
        translators,
        selectedTranslatorId: activeTrans ? activeTrans.id : '',
        seasons: nextSeasons,
        episodes: nextEpisodes,
        selectedSeason: selSeason,
        selectedEpisode: selEpisode,
        streams,
        selectedQualityIndex: imdb.matchPreferredQuality(streams, settings.prefQuality),
        subtitles,
        selectedSubtitleIndex: imdb.matchPreferredSubtitle(subtitles, settings.prefSub),
        subtitleOffsetMs: 0,
        episodeMetaMap: {},
        _tabUserPicked: false,
        _triedMirrors: new Set(),
        _autoMirrorTried: false,
        allStubsWarning: false,
        // The TV keeps playing the URL it got before the restart; freshly fetched streams differ.
        _castStreamUrls: state.streamUrl ? [state.streamUrl] : []
      };
      castMovie = hydrated;
      if (!currentMovie) {
        currentMovie = hydrated;
        renderMovieHeader();
        renderRichEpisodesList();
        renderMovieControls();
        if (hydrated.imdbId) {
          enrichMovieMetadata(hydrated);
          loadSimilarTitles(hydrated);
        }
      }
      syncRemoteMovieControls();
    } catch (_) {
    } finally {
      if (hydratingCastUrl === match.pageUrl) hydratingCastUrl = '';
    }
  }

  window.__onCastState = (state) => {
    if (!state || typeof state !== 'object') return;
    const wasConnected = Boolean(lastCastState && lastCastState.connected);
    lastCastState = state;
    if (wasConnected && !state.connected) {
      clearRemoteSleep();
      cancelTvAutoNext();
      lastTvAutoNextKey = '';
      castMovie = null;
      scheduleSilentTvSync();
    }
    if (state.connected && state.title && !castMovie) {
      hydrateCurrentMovieForCastState(state);
    }
    renderCastState(state);
    const activeCastMovie = getRemoteMovie();
    const streamMatchesCurrent = Boolean(
      activeCastMovie
      && state.streamUrl
      && (
        (Array.isArray(activeCastMovie._castStreamUrls) && activeCastMovie._castStreamUrls.includes(state.streamUrl))
        || ((activeCastMovie._offline || activeCastMovie._castingOffline) && /^file:/i.test(state.streamUrl))
        || (Array.isArray(activeCastMovie.streams)
          && activeCastMovie.streams.some(s => s && (s.url === state.streamUrl || s.mp4Url === state.streamUrl)))
      )
    );
    if (state.connected && state.streamUrl && state.positionSec > 5) {
      const now = Date.now();
      if (now - lastSavedPosTick > 5000) {
        lastSavedPosTick = now;
        const mKey = (streamMatchesCurrent ? getMediaKeyFor(activeCastMovie) : '') || state.streamUrl;
        if (native && native.saveProgress) native.saveProgress(mKey, state.positionSec, state.durationSec);
        updateContinuePosition(state.streamUrl, mKey, state.positionSec, state.durationSec);
      }
      if (state.durationSec > 60 && state.positionSec >= state.durationSec * 0.90 && streamMatchesCurrent) {
        const wKey = getEpisodeWatchedKey(activeCastMovie, activeCastMovie.selectedSeason, activeCastMovie.selectedEpisode);
        if (!isKeyWatched(wKey)) {
          setKeyWatched(wKey, true);
          maybeAutoCleanWatchedDownload(getMediaKeyFor(activeCastMovie));
        }
      }
    }
    if (state.connected && state.playerState === 'PLAYING') {
      cancelTvAutoNext();
    }
    if (state.connected && state.idleReason === 'FINISHED' && streamMatchesCurrent) {
      const epKey = getEpisodeWatchedKey(activeCastMovie, activeCastMovie.selectedSeason, activeCastMovie.selectedEpisode);
      if (!isKeyWatched(epKey)) {
        setKeyWatched(epKey, true);
        if (currentMovie === activeCastMovie) {
          renderMovieHeader();
          renderRichEpisodesList();
        }
      }
      if (lastTvAutoNextKey === epKey) return;
      if (native && native.consumeEndOfMediaSleep && native.consumeEndOfMediaSleep()) {
        lastTvAutoNextKey = epKey;
        if (native.stopPlayback) native.stopPlayback();
        updateRemoteSleepBtn();
        showToast(t('sleepEndedToast'));
        return;
      }
      if (settings.autoNext && activeCastMovie.isSeries && hasNextEpisode(activeCastMovie)) {
        startTvAutoNextCountdown(epKey);
      } else if (loadTvQueue().length > 0) {
        startTvAutoNextCountdown(epKey, playNextFromTvQueue);
      } else if (!activeCastMovie.isSeries) {
        lastTvAutoNextKey = epKey;
        maybePromptRating(activeCastMovie);
      }
    }
  };

  window.__onCastEvent = (type, message) => {
    showToast(message);
    if (type === 'casting') switchTab('remote');
  };

  window.__openRemoteTab = () => switchTab('remote');

  let syncTvSidebarState = () => {};

  window.__handleBack = () => {
    const tvExitDlg = document.getElementById('tvExitDialog');
    if (tvExitDlg && tvExitDlg.open) {
      tvExitDlg.close();
      return true;
    }
    const tvSelDlg = document.getElementById('tvSelectDialog');
    if (tvSelDlg && tvSelDlg.open) {
      tvSelDlg.close();
      return true;
    }
    if (els.liveLoadingOverlay && !els.liveLoadingOverlay.hidden) {
      liveState.launchSeq = (liveState.launchSeq || 0) + 1;
      liveState.launchInFlight = false;
      hideLiveLoading();
      return true;
    }
    if (els.inputDialog && els.inputDialog.open) {
      closeInputModal();
      return true;
    }
    if (!els.sheetBackdrop.hidden) {
      closeSheet();
      return true;
    }
    if (els.settingsDialog.open) {
      els.settingsDialog.close();
      return true;
    }
    if (activeTab === 'movie') {
      const targetTab = (prevTab === 'search' || prevTab === 'downloads' || prevTab === 'history' || prevTab === 'remote' || prevTab === 'live') ? prevTab : 'find';
      switchTab(targetTab, { skipTvFocus: true });
      const fb = targetTab === 'search'
        ? els.viewSearch
        : (targetTab === 'history' ? els.viewHistory : (targetTab === 'live' ? els.viewLive : els.viewFind));
      if (window.TvNav) window.TvNav.restoreFocus(fb);
      return true;
    }
    if (activeTab === 'search' || activeTab === 'history' || activeTab === 'remote' || activeTab === 'downloads' || activeTab === 'live') {
      if (activeTab === 'search') {
        if (searchDebounceTimer) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        searchSeq++;
      }
      switchTab('find');
      return true;
    }
    if (activeTab === 'find' && queryState.person) {
      queryState.person = '';
      queryState.personKind = '';
      if (els.filtersRow) els.filtersRow.hidden = false;
      selectScope(queryState.scope === 'series' ? 'series' : (queryState.scope === 'kids' ? 'kids' : 'movies'));
      if (window.TvNav) window.TvNav.focusFirst(els.viewFind);
      return true;
    }
    // On TV Home: first Back jumps to left sidebar, second Back opens Exit confirmation modal
    if (document.body && document.body.classList.contains('is-tv')) {
      if (window.TvNav && !window.TvNav.isInSidebar() && window.TvNav.focusSidebar()) {
        return true;
      }
      if (typeof openTvExitDialog === 'function' && openTvExitDialog()) {
        return true;
      }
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
    els.downloadsSummary.textContent = t('savedSummary', { n: list.length }) + (totalBytes > 0 ? (' · ' + formatBytes(totalBytes)) : '');

    els.downloadsList.textContent = '';
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nf-empty';
      empty.textContent = t('downloadsEmpty');
      els.downloadsList.appendChild(empty);
      return;
    }

    for (const d of list) {
      const card = document.createElement('article');
      card.className = 'dl-card';
      card.addEventListener('click', () => {
        const epMatch = String(d.mediaKey || '').match(/#S(\d+)E(\d+)$/i);
        const cleanTitle = String(d.title || 'Movie').replace(/\s*·\s*S\d+E\d+$/i, '').trim();
        openMovieDetails({
          imdbId: d.imdbId || '',
          url: d.pageUrl || '',
          title: cleanTitle || d.title || 'Movie',
          posterUrl: d.posterUrl || d.posterUri || '',
          type: epMatch ? 'series' : 'movie',
          savedSeason: epMatch ? epMatch[1] : '',
          savedEpisode: epMatch ? epMatch[2] : ''
        });
      });

      if (d.posterUri) {
        const img = document.createElement('img');
        img.className = 'dl-poster';
        img.src = d.posterUri;
        img.alt = '';
        card.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'dl-poster-fallback';
        ph.textContent = 'DL';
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
        parts.push(t('readyOffline'));
        if (d.totalBytes > 0) parts.push(formatBytes(d.totalBytes));
        if (d.subtitleLabel) parts.push('CC: ' + d.subtitleLabel);
      } else if (d.status === 'DOWNLOADING') {
        const sizeInfo = d.totalBytes > 10000
          ? (formatBytes(d.bytesDownloaded) + ' / ' + formatBytes(d.totalBytes))
          : (d.progressPct + '%');
        parts.push(t('downloadingPct', { pct: d.progressPct, size: sizeInfo }));
      } else if (d.status === 'PAUSED') {
        parts.push(t('pausedPct', { pct: d.progressPct }));
        // "Waiting for Wi-Fi", "Waiting for network", "Low storage - paused"
        if (d.pauseReason && d.pauseReason !== 'user') parts.push(t('dlPause_' + d.pauseReason) || d.errorMessage || '');
      } else {
        parts.push(t('failedMsg') + (d.errorMessage ? ': ' + d.errorMessage : ''));
      }
      meta.textContent = parts.join(' · ');
      body.appendChild(meta);

      if (d.status === 'DOWNLOADING' || d.status === 'PAUSED') {
        const track = document.createElement('div');
        track.className = 'nf-progress';
        const fill = document.createElement('div');
        fill.className = 'nf-progress-fill';
        fill.style.width = Math.max(2, Number(d.progressPct) || 0) + '%';
        track.appendChild(fill);
        body.appendChild(track);
      }

      const actions = document.createElement('div');
      actions.className = 'dl-actions';

      if (d.status === 'COMPLETED') {
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'nf-btn nf-btn--xs nf-btn--white';
        playBtn.textContent = t('playOffline');
        playBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (native && native.playOfflineDownload) native.playOfflineDownload(d.id);
        });
        actions.appendChild(playBtn);

        const castBtn = document.createElement('button');
        castBtn.type = 'button';
        castBtn.className = 'nf-btn nf-btn--xs nf-btn--dark' + (document.body.classList.contains('is-ios') ? ' ios-hide' : '');
        castBtn.textContent = t('castTv');
        castBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (native && native.castOfflineDownload) {
            castOfflineItem(d);
            if (lastCastState.connected) switchTab('remote');
          }
        });
        actions.appendChild(castBtn);
      } else if (d.status === 'DOWNLOADING') {
        const pauseBtn = document.createElement('button');
        pauseBtn.type = 'button';
        pauseBtn.className = 'nf-btn nf-btn--xs nf-btn--dark';
        pauseBtn.textContent = t('pause');
        pauseBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (native && native.pauseDownload) native.pauseDownload(d.id);
        });
        actions.appendChild(pauseBtn);
      } else {
        const resumeBtn = document.createElement('button');
        resumeBtn.type = 'button';
        resumeBtn.className = 'nf-btn nf-btn--xs nf-btn--white';
        resumeBtn.textContent = d.status === 'FAILED' ? t('retry') : t('resume');
        resumeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (native && native.resumeDownload) native.resumeDownload(d.id);
        });
        actions.appendChild(resumeBtn);

        if (d.status === 'FAILED' && d.pageUrl && native && native.refreshDownloadUrl) {
          const refreshBtn = document.createElement('button');
          refreshBtn.type = 'button';
          refreshBtn.className = 'nf-btn nf-btn--xs nf-btn--dark';
          refreshBtn.textContent = t('refreshLinkBtn');
          refreshBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            refreshExpiredDownload(d);
          });
          actions.appendChild(refreshBtn);
        }
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'nf-btn nf-btn--xs nf-btn--danger';
      delBtn.textContent = t('delete');
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (native && native.deleteDownload) {
          native.deleteDownload(d.id);
          showToast(t('toastDeleted', { title: d.title }));
        }
      });
      actions.appendChild(delBtn);

      body.appendChild(actions);
      card.appendChild(body);
      els.downloadsList.appendChild(card);
    }
  }

  // Casts a finished download and gives the Remote its own controls, so it never shows the
  // previously cast movie's audio/episode pickers.
  function castOfflineItem(d) {
    if (!d || !native || !native.castOfflineDownload) return;
    const epMatch = String(d.mediaKey || '').match(/#S(\d+)E(\d+)$/i);
    castMovie = {
      id: '', imdbId: d.imdbId || '', url: d.pageUrl || '',
      title: String(d.title || 'Movie').replace(/\s*·\s*S\d+E\d+$/i, '').trim(),
      posterUrl: d.posterUrl || d.posterUri || '',
      isSeries: Boolean(epMatch),
      translators: [], selectedTranslatorId: '', seasons: [], episodes: [],
      selectedSeason: epMatch ? epMatch[1] : '', selectedEpisode: epMatch ? epMatch[2] : '',
      streams: [], selectedQualityIndex: 0, subtitles: [], selectedSubtitleIndex: -1, subtitleOffsetMs: 0,
      episodeMetaMap: {}, _triedMirrors: new Set(), _offline: true, _castStreamUrls: []
    };
    lastTvAutoNextKey = '';
    cancelTvAutoNext();
    native.castOfflineDownload(d.id);
    syncRemoteMovieControls();
  }

  function findSavedTranslatorForMediaKey(mediaKey) {
    if (!mediaKey) return '';
    const pool = loadContinueList().concat(loadWatchHistory());
    const hit = pool.find(x => x && x.mediaKey === mediaKey && x.translatorId);
    return hit ? String(hit.translatorId) : '';
  }

  async function refreshExpiredDownload(d) {
    if (!d || !d.pageUrl || !native || !native.loadRezkaMovie || !native.refreshDownloadUrl) return;
    showToast(t('toastRefreshingLink', { title: d.title }));
    try {
      const rawJson = await callNativeAsync(id => native.loadRezkaMovie(id, d.pageUrl));
      const data = JSON.parse(rawJson || '{}');
      let streams = catalog.parseStreamsString(data.rawStreams || '');
      const epMatch = String(d.mediaKey || '').match(/#S(\d+)E(\d+)$/i);
      const translators = Array.isArray(data.translators) ? data.translators : [];
      // Same audio track as the partial file, or the bytes we append won't belong to it.
      const savedTrId = String(d.translatorId || '') || findSavedTranslatorForMediaKey(d.mediaKey);
      const savedTr = savedTrId ? translators.find(x => String(x.id) === savedTrId) : null;
      const defaultTr = translators.find(x => x.active) || translators[0];
      const tr = savedTr || defaultTr;
      const needsFetch = epMatch || (savedTr && defaultTr && String(savedTr.id) !== String(defaultTr.id));
      if (needsFetch && data.id && tr && native.fetchRezkaStreams) {
        const epRaw = await callNativeAsync(id => native.fetchRezkaStreams(
          id, String(data.id), String(tr.id), Boolean(epMatch), epMatch ? epMatch[1] : '1', epMatch ? epMatch[2] : '1',
          String(tr.camrip || '0'), String(tr.ads || '0'), String(tr.director || '0')
        ));
        const epRes = JSON.parse(epRaw || '{}');
        const epStreams = catalog.parseStreamsString(epRes.rawStreams || '');
        if (epStreams.length) streams = epStreams;
      }
      if (!streams.length) throw new Error('No streams');
      // Never swap in a different quality: native keeps the partial file only when it is the same file.
      const picked = streams.find(s => s.quality === d.quality) || (d.quality ? null : streams[0]);
      if (!picked) throw new Error('Quality gone');
      const freshUrl = picked.mp4Url || picked.hlsUrl || picked.url;
      const refreshed = native.refreshDownloadUrlV2
        ? native.refreshDownloadUrlV2(d.id, freshUrl, d.pageUrl, picked.quality || '')
        : native.refreshDownloadUrl(d.id, freshUrl, d.pageUrl);
      if (freshUrl && refreshed) {
        showToast(t('toastLinkRefreshed'));
      } else {
        showToast(t('toastLinkRefreshFailed'));
      }
    } catch (_) {
      showToast(t('toastLinkRefreshFailed'));
    }
  }

  function maybeAutoCleanWatchedDownload(mediaKey) {
    if (!settings.autoCleanDownloads || !mediaKey || !native || !native.deleteDownloadByMediaKey) return;
    try {
      if (native.deleteDownloadByMediaKey(mediaKey)) {
        showToast(t('toastAutoCleanedDl'));
      }
    } catch (_) {}
  }

  function syncNativeProgressToLibrary() {
    if (!store || !native || !native.getAllSavedProgressJson) return;
    try {
      const progressMap = JSON.parse(native.getAllSavedProgressJson() || '{}');
      const cont = loadContinueList();
      const hist = loadWatchHistory();
      const res = store.syncNativeProgressIntoLists(cont, hist, progressMap);
      let prunedFinished = false;
      for (let i = cont.length - 1; i >= 0; i--) {
        const it = cont[i];
        if (it && !it.upNext && isFinishedPosition(it.positionSec, it.durationSec)) {
          if (!advanceFinishedContinueItem(it)) {
            recordContinueDismissed(it, Number(it.updatedAt) || Date.now());
            cont.splice(i, 1);
          }
          prunedFinished = true;
        }
      }
      if (res.continueChanged || prunedFinished) {
        localStorage.setItem(CONTINUE_KEY, JSON.stringify(cont));
        renderContinueList();
        pushTvSnapshotToNative();
      }
      if (res.historyChanged) {
        saveWatchHistory(hist);
        if (activeTab === 'history') renderWatchHistory();
      }
      for (const mKey of res.completedKeys) {
        maybeAutoCleanWatchedDownload(mKey);
      }
    } catch (_) {}
  }

  let lastResumeTvSyncMs = 0;
  window.__onAppResumed = () => {
    syncNativeProgressToLibrary();
    refreshDownloadsFromNative();
    if (document.body && document.body.classList.contains('is-ios')) return;
    pushTvSnapshotToNative();
    if (Date.now() - lastResumeTvSyncMs > 8000) {
      lastResumeTvSyncMs = Date.now();
      setTimeout(() => syncLibraryToTvNow(true), 600);
    }
  };

  function openDownloadQualitySheet() {
    if (!currentMovie || !currentMovie.streams.length) return;
    if (currentMovie.provider === 'kinogo') {
      showToast(t('kinogoNoDownload'));
      return;
    }
    if (!native || !native.startDownload) {
      showToast(t('toastAndroidOnly'));
      return;
    }
    const eps = currentMovie.isSeries ? getEpisodesForSeason(currentMovie.selectedSeason) : [];
    const curIdx = eps.findIndex(e => String(e.episode) === String(currentMovie.selectedEpisode));
    if (currentMovie.isSeries && eps.length > 1) {
      const nextCount = Math.min(3, Math.max(1, eps.length - Math.max(0, curIdx)));
      const scopeOpts = [
        { value: 'single', label: t('dlThisEpisode', { s: currentMovie.selectedSeason || '1', e: currentMovie.selectedEpisode || '1' }) }
      ];
      if (nextCount > 1) {
        scopeOpts.push({ value: 'next3', label: t('dlNext3', { n: nextCount }) });
      }
      scopeOpts.push({ value: 'season', label: t('dlWholeSeason', { s: currentMovie.selectedSeason || '1', n: eps.length }) });
      openSheet(t('dlScopeTitle'), scopeOpts, 'single', (scopeVal) => {
        pickQualityAndDownload(scopeVal, eps, Math.max(0, curIdx));
      });
      return;
    }
    pickQualityAndDownload('single', [], 0);
  }

  function pickQualityAndDownload(scopeVal, eps, startIdx) {
    if (!currentMovie || !currentMovie.streams.length) return;
    const opts = currentMovie.streams.map((s, idx) => ({
      value: String(idx),
      label: s.quality + (s.mp4Url ? (' ' + t('mp4Resumable')) : ' (HLS)')
    }));
    openSheet(t('sheetDownloadQuality'), opts, String(currentMovie.selectedQualityIndex), (val) => {
      const chosen = currentMovie.streams[Number(val)] || currentMovie.streams[0];
      if (!chosen) return;
      if (scopeVal === 'single') {
        const dlUrl = chosen.mp4Url || chosen.hlsUrl || chosen.url;
        const sub = currentMovie.selectedSubtitleIndex >= 0
          ? currentMovie.subtitles[currentMovie.selectedSubtitleIndex] : null;
        const displayTitle = buildDisplayTitle();
        const trId = String(currentMovie.selectedTranslatorId || '');
        if (native.startDownloadV2) {
          native.startDownloadV2(
            displayTitle, chosen.quality, getCurrentMediaKey(),
            currentMovie.imdbId || '', currentMovie.url || '',
            dlUrl, currentMovie.url || '', currentMovie.posterUrl || '',
            sub ? sub.label : '', sub ? sub.url : '', trId
          );
        } else {
          native.startDownload(
            displayTitle, chosen.quality, getCurrentMediaKey(),
            currentMovie.imdbId || '', currentMovie.url || '',
            dlUrl, currentMovie.url || '', currentMovie.posterUrl || '',
            sub ? sub.label : '', sub ? sub.url : ''
          );
        }
        showToast(t('toastDownloading', { title: displayTitle, q: chosen.quality }));
      } else {
        const batch = scopeVal === 'next3' ? eps.slice(startIdx, startIdx + 3) : eps.slice();
        queueBatchEpisodeDownloads(currentMovie, batch, chosen.quality);
      }
    });
  }

  async function queueBatchEpisodeDownloads(movieRef, episodesToQueue, targetQuality) {
    if (!movieRef || !episodesToQueue.length || !native || !native.fetchRezkaStreams) return;
    const tr = movieRef.translators.find(x => String(x.id) === String(movieRef.selectedTranslatorId)) || movieRef.translators[0];
    if (!movieRef.id || !tr) return;
    const snap = {
      id: String(movieRef.id),
      imdbId: movieRef.imdbId || '',
      url: movieRef.url || '',
      title: movieRef.title || 'Series',
      posterUrl: movieRef.posterUrl || '',
      season: String(movieRef.selectedSeason || '1'),
      tr: { id: String(tr.id), camrip: String(tr.camrip || '0'), ads: String(tr.ads || '0'), director: String(tr.director || '0') }
    };
    let queued = 0;
    for (const ep of episodesToQueue) {
      try {
        const raw = await callNativeAsync(id => native.fetchRezkaStreams(
          id, snap.id, snap.tr.id, true,
          snap.season, String(ep.episode),
          snap.tr.camrip, snap.tr.ads, snap.tr.director
        ));
        const res = JSON.parse(raw || '{}');
        const streams = catalog.parseStreamsString(res.rawStreams || '');
        if (!streams.length) continue;
        const picked = streams.find(s => s.quality === targetQuality) || streams[0];
        const subs = catalog.parseSubtitlesString(res.rawSubtitles || '');
        const subIdx = imdb.matchPreferredSubtitle(subs, settings.prefSub);
        const sub = subIdx >= 0 ? subs[subIdx] : null;
        const epTitle = snap.title + ' · S' + snap.season + 'E' + ep.episode;
        const mKey = snap.url + '#S' + snap.season + 'E' + ep.episode;
        if (native.startDownloadV2) {
          native.startDownloadV2(
            epTitle, picked.quality, mKey,
            snap.imdbId, snap.url,
            picked.mp4Url || picked.hlsUrl || picked.url,
            snap.url, snap.posterUrl,
            sub ? sub.label : '', sub ? sub.url : '', snap.tr.id
          );
        } else {
          native.startDownload(
            epTitle, picked.quality, mKey,
            snap.imdbId, snap.url,
            picked.mp4Url || picked.hlsUrl || picked.url,
            snap.url, snap.posterUrl,
            sub ? sub.label : '', sub ? sub.url : ''
          );
        }
        queued++;
      } catch (_) {}
    }
    if (queued > 0) showToast(t('toastBatchQueued', { n: queued }));
  }

  // Seamless in-player Audio / Episode switch (NEVER closes PhonePlayerActivity!)
  window.__seamlessPlayerSwitch = async (reqId, action, payloadJson) => {
    const deliver = (obj) => {
      if (native && native.deliverSeamlessStream) {
        native.deliverSeamlessStream(reqId, JSON.stringify(obj));
      }
    };
    try {
      const payload = JSON.parse(payloadJson || '{}');
      if (liveState && liveState.activeChannel && (action === 'nextEpisode' || action === 'prevEpisode')) {
        await handleSeamlessLiveChannelSwitch(action === 'nextEpisode' ? 1 : -1, deliver);
        return;
      }
      if (!currentMovie) {
        deliver({ error: 'No active title' });
        return;
      }
      let resumeSec = Number(payload.positionSec) || 0;
      let switchedViaUnified = false;
      if (action === 'switchAudio' && payload.translatorId) {
        const val = String(payload.translatorId);
        if (val.startsWith('kinogo:') || val.startsWith('rezka:')) {
          await selectUnifiedAudioOption(currentMovie, val, { seamless: true });
          switchedViaUnified = true;
        } else {
          currentMovie.selectedTranslatorId = val;
          rememberShowAudio(currentMovie);
        }
      } else if ((action === 'prevEpisode' || action === 'nextEpisode') && currentMovie.isSeries) {
        const adj = getAdjacentEpisode(currentMovie, action === 'nextEpisode' ? 1 : -1);
        if (!adj) {
          deliver({ error: 'No more episodes' });
          return;
        }
        currentMovie.selectedSeason = adj.season;
        currentMovie.selectedEpisode = adj.episode;
        if (adj.crossSeason) renderRichEpisodesList();
        resumeSec = 0;
      } else if (action === 'refreshStream') {
        const tryAlt = Boolean(payload.tryAltSource);
        if (currentMovie.provider === 'kinogo') {
          if (tryAlt && currentMovie._rezkaSnapshot && Array.isArray(currentMovie._rezkaSnapshot.translators)
            && currentMovie._rezkaSnapshot.translators.length > 0) {
            await selectUnifiedAudioOption(currentMovie, 'rezka:' + currentMovie._rezkaSnapshot.translators[0].id, { seamless: true });
            switchedViaUnified = true;
          } else {
            currentMovie._kinogoAltData = null;
            currentMovie._kinogoData = null;
            currentMovie._kinogoTried = false;
            const kgOk = await tryLoadFromKinoGo(currentMovie, {
              savedTranslatorId: currentMovie.selectedTranslatorId,
              savedSeason: currentMovie.selectedSeason,
              savedEpisode: currentMovie.selectedEpisode
            }, { rejectCamrip: true });
            if (!kgOk) {
              currentMovie.isLoadingStreams = false;
              deliver({ error: t('noDirectStream') });
              return;
            }
            switchedViaUnified = true;
          }
        } else if (tryAlt) {
          currentMovie._kinogoTried = false;
          currentMovie._kinogoAltData = null;
          const ok = await tryLoadFromKinoGo(currentMovie, {
            savedSeason: currentMovie.selectedSeason,
            savedEpisode: currentMovie.selectedEpisode
          }, { rejectCamrip: true });
          if (ok) {
            switchedViaUnified = true;
          } else if (!currentMovie._autoMirrorTried) {
            const switched = await tryNextBackupMirrorForMovie(currentMovie, {
              savedTranslatorId: currentMovie.selectedTranslatorId,
              savedSeason: currentMovie.selectedSeason,
              savedEpisode: currentMovie.selectedEpisode
            });
            if (switched) switchedViaUnified = true;
          }
        }
      }
      if (!switchedViaUnified) {
        await refreshStreamsForSelection(null, 0);
      }
      if (!currentMovie || !currentMovie.streams.length) {
        deliver({ error: t('noDirectStream') });
        return;
      }
      const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
      const mKey = getCurrentMediaKey();
      const displayTitle = buildDisplayTitle();
      const streamRef = currentMovie.streamReferer || currentMovie.url;
      window.__recordWatch({
        mediaKey: mKey,
        imdbId: currentMovie.imdbId || '',
        title: displayTitle,
        pageUrl: currentMovie.url,
        streamUrl: chosen.url,
        posterUrl: currentMovie.posterUrl,
        quality: chosen.quality,
        referer: streamRef,
        mimeType: chosen.mimeType,
        isSeries: Boolean(currentMovie.isSeries),
        season: currentMovie.selectedSeason || '',
        episode: currentMovie.selectedEpisode || '',
        translatorId: currentMovie.selectedTranslatorId || ''
      });
      const unifiedAudio = getUnifiedAudioOptions(currentMovie);
      deliver({
        streamUrl: chosen.url,
        fallbackUrl: chosen.mp4Url || '',
        referer: streamRef,
        title: displayTitle,
        streamsJson: JSON.stringify(currentMovie.streams.map(s => ({ quality: s.quality, url: s.url, mp4Url: s.mp4Url || '' }))),
        qualityIndex: currentMovie.selectedQualityIndex,
        translatorsJson: JSON.stringify(unifiedAudio.map(o => ({ id: o.value, name: o.label }))),
        translatorId: String(currentMovie.selectedTranslatorId || ''),
        subtitlesJson: JSON.stringify(currentMovie.subtitles || []),
        subtitleIndex: currentMovie.selectedSubtitleIndex,
        hasPrev: Boolean(getAdjacentEpisode(currentMovie, -1)),
        hasNext: Boolean(getAdjacentEpisode(currentMovie, 1)),
        mediaKey: mKey,
        season: String(currentMovie.selectedSeason || ''),
        episode: String(currentMovie.selectedEpisode || ''),
        resumeMs: Math.round(resumeSec * 1000)
      });
    } catch (e) {
      deliver({ error: e.message || 'Switch failed' });
    }
  };

  // Called when PhonePlayerActivity triggers Cast to TV, Prev/Next episode, or returns state
  window.__phonePlayerAction = (action, payloadJson) => {
    try {
      const payload = JSON.parse(payloadJson || '{}');
      if (action === 'closed' && liveState) {
        liveState.activeChannel = null;
      }
      if (payload.failedUrl && typeof markLiveHealth === 'function') {
        markLiveHealth(payload.failedUrl, 'dead');
        if (liveState && liveState.verifiedBySource) {
          for (const entry of liveState.verifiedBySource.values()) {
            if (entry && Array.isArray(entry.channels)) {
              entry.channels = entry.channels.filter(c => !(c.streams && c.streams.every(s => liveState.healthMap[s.url] === 'dead')));
            }
          }
        }
        if (activeTab === 'live') renderLiveChannels();
      }
      if (payload.positionSec >= 1 && payload.mediaKey) {
        updateContinuePosition('', payload.mediaKey, payload.positionSec, payload.durationSec || 0);
        scheduleSilentTvSync();
      }
      if (payload.completed) {
        if (payload.mediaKey && currentMovie && !currentMovie.isSeries && getMediaKeyFor(currentMovie) === payload.mediaKey) {
          setTimeout(() => maybePromptRating(currentMovie), 400);
        }
        if (payload.mediaKey) maybeAutoCleanWatchedDownload(payload.mediaKey);
        let markedKey = '';
        if (payload.mediaKey) {
          const histMatch = loadContinueList().concat(loadWatchHistory())
            .find(x => x && (x.mediaKey === payload.mediaKey || x.pageUrl === payload.mediaKey));
          if (histMatch) {
            const base = histMatch.imdbId ? histMatch.imdbId.toLowerCase() : (histMatch.pageUrl || '');
            if (base) {
              markedKey = (histMatch.isSeries && histMatch.season && histMatch.episode)
                ? (base + '#S' + histMatch.season + 'E' + histMatch.episode)
                : base;
            }
          } else if (Array.isArray(cachedDownloads)) {
            const dlMatch = cachedDownloads.find(d => d && (d.mediaKey === payload.mediaKey || d.pageUrl === payload.mediaKey));
            if (dlMatch) {
              const base = dlMatch.imdbId ? dlMatch.imdbId.toLowerCase() : (dlMatch.pageUrl || '');
              const epMatch = String(dlMatch.mediaKey || '').match(/#S(\d+)E(\d+)$/i);
              if (base) {
                markedKey = epMatch ? (base + '#S' + epMatch[1] + 'E' + epMatch[2]) : base;
              }
            }
          }
        }
        if (!markedKey && currentMovie && (!payload.mediaKey || payload.mediaKey === getCurrentMediaKey())) {
          markedKey = getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, currentMovie.selectedEpisode);
        }
        if (markedKey) {
          setKeyWatched(markedKey, true);
          if (currentMovie) {
            renderMovieHeader();
            renderRichEpisodesList();
          }
          if (displayedItems.length > 0) renderMovieCards(displayedItems);
          renderHomeRails();
          renderForYouRail();
        }
      }
      if (currentMovie && (!payload.mediaKey || payload.mediaKey === getCurrentMediaKey())) {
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
        showToast(t('toastSwitchingAudio'));
        selectUnifiedAudioOption(currentMovie, String(payload.translatorId), { seamless: false }).then((ok) => {
          if (ok && currentMovie) launchCurrentMovieOnPhone(payload.positionSec || 0);
        });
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
    const isSeriesRec = Boolean(record.isSeries || /#s\d+e\d+$/i.test(mKey));
    const recBaseKey = (store && store.continueIdentityKey) ? store.continueIdentityKey(record) : '';
    const existingSameMedia = prev.find(item => item.mediaKey && item.mediaKey === mKey);
    const existingByPage = record.pageUrl ? prev.find(item => item.pageUrl === record.pageUrl) : null;
    const existingByIdentity = recBaseKey && store && store.continueIdentityKey
      ? prev.find(item => store.continueIdentityKey(item) === recBaseKey)
      : null;
    const sameSeriesEpisode = isSeriesRec && existingByIdentity
      && String(existingByIdentity.season || '') === String(record.season || '')
      && String(existingByIdentity.episode || '') === String(record.episode || '');
    const progressSource = existingSameMedia || (!isSeriesRec ? (existingByPage || existingByIdentity) : (sameSeriesEpisode ? existingByIdentity : null));
    const list = prev.filter(item => !(
      (item.mediaKey && item.mediaKey === mKey)
      || (record.pageUrl && item.pageUrl === record.pageUrl)
      || (record.streamUrl && item.streamUrl === record.streamUrl)
      || (recBaseKey && store && store.continueIdentityKey && store.continueIdentityKey(item) === recBaseKey)
    ));
    const nowTs = Date.now();
    const nextItem = {
      mediaKey: mKey,
      imdbId: record.imdbId || (progressSource && progressSource.imdbId) || (existingByPage && existingByPage.imdbId) || (existingByIdentity && existingByIdentity.imdbId) || '',
      title: record.title,
      pageUrl: record.pageUrl || '',
      streamUrl: record.streamUrl || '',
      posterUrl: record.posterUrl || (existingByIdentity && existingByIdentity.posterUrl) || '',
      quality: record.quality || '',
      referer: record.referer || '',
      mimeType: record.mimeType || 'application/x-mpegurl',
      isSeries: isSeriesRec,
      season: record.season || '',
      episode: record.episode || '',
      translatorId: record.translatorId || '',
      positionSec: progressSource ? (progressSource.positionSec || 0) : 0,
      durationSec: progressSource ? (progressSource.durationSec || 0) : 0,
      updatedAt: nowTs
    };
    list.unshift(nextItem);
    localStorage.setItem(CONTINUE_KEY, JSON.stringify(list.slice(0, 10)));
    if (recBaseKey) {
      const dm = loadContinueDismissed();
      if (dm[recBaseKey] && dm[recBaseKey] < nowTs) {
        delete dm[recBaseKey];
        saveContinueDismissed(dm);
      }
    }
    recordWatchHistoryEntry(record, mKey, progressSource);
    renderContinueList();
    scheduleSilentTvSync();
  };

  function loadContinueList() {
    try { return JSON.parse(localStorage.getItem(CONTINUE_KEY) || '[]'); }
    catch (_) { return []; }
  }

  // ---- DEDICATED FULL WATCH HISTORY (YOUTUBE-STYLE) ----

  function loadWatchHistory() {
    try {
      const raw = localStorage.getItem(WATCH_HISTORY_KEY);
      if (raw === null) {
        // One-time seed from Continue Watching so existing history is preserved
        const seeded = loadContinueList().map((c, idx) => Object.assign({
          id: 'h_seed_' + idx + '_' + (c.updatedAt || Date.now()),
          watchedAt: c.updatedAt || Date.now(),
          firstWatchedAt: c.updatedAt || Date.now(),
          watchCount: 1
        }, c));
        if (seeded.length > 0) saveWatchHistory(seeded);
        return seeded;
      }
      const parsed = JSON.parse(raw || '[]');
      if (!Array.isArray(parsed)) return [];
      if (store && store.dedupeWatchHistory) {
        const deduped = store.dedupeWatchHistory(parsed);
        if (deduped.length !== parsed.length) {
          saveWatchHistory(deduped);
        }
        return deduped;
      }
      return parsed;
    } catch (_) {
      return [];
    }
  }

  function saveWatchHistory(list) {
    localStorage.setItem(WATCH_HISTORY_KEY, JSON.stringify((Array.isArray(list) ? list : []).slice(0, 500)));
  }

  function recordWatchHistoryEntry(record, mKey, continueExisting) {
    const now = Date.now();
    const list = loadWatchHistory();
    const isSeriesRec = Boolean(record.isSeries || /#s\d+e\d+$/i.test(mKey));
    const recHistKey = (store && store.watchHistoryIdentityKey)
      ? store.watchHistoryIdentityKey(Object.assign({}, record, { mediaKey: mKey, isSeries: isSeriesRec }))
      : '';
    const existingIdx = list.findIndex(item => (
      (item.mediaKey && item.mediaKey === mKey)
      || (!isSeriesRec && record.pageUrl && item.pageUrl === record.pageUrl)
      || (recHistKey && store && store.watchHistoryIdentityKey && store.watchHistoryIdentityKey(item) === recHistKey)
    ));
    const prev = existingIdx >= 0 ? list[existingIdx] : null;
    if (existingIdx >= 0) list.splice(existingIdx, 1);

    const prevWatchedAt = prev ? (Number(prev.watchedAt || prev.updatedAt) || 0) : 0;
    const prevCount = prev ? (Number(prev.watchCount) || 1) : 0;
    const nextCount = prev ? ((now - prevWatchedAt > 10 * 60 * 1000) ? (prevCount + 1) : prevCount) : 1;

    list.unshift({
      id: (prev && prev.id) || ('h_' + now + '_' + Math.random().toString(36).slice(2, 7)),
      mediaKey: mKey,
      imdbId: record.imdbId || (prev && prev.imdbId) || (continueExisting && continueExisting.imdbId) || '',
      title: record.title,
      pageUrl: record.pageUrl || (prev && prev.pageUrl) || '',
      streamUrl: record.streamUrl || '',
      posterUrl: record.posterUrl || (prev && prev.posterUrl) || '',
      quality: record.quality || '',
      referer: record.referer || '',
      mimeType: record.mimeType || 'application/x-mpegurl',
      isSeries: isSeriesRec,
      season: record.season || '',
      episode: record.episode || '',
      translatorId: record.translatorId || '',
      positionSec: prev ? (prev.positionSec || 0) : (continueExisting ? (continueExisting.positionSec || 0) : 0),
      durationSec: prev ? (prev.durationSec || 0) : (continueExisting ? (continueExisting.durationSec || 0) : 0),
      watchedAt: now,
      firstWatchedAt: (prev && prev.firstWatchedAt) || now,
      watchCount: nextCount
    });
    saveWatchHistory(list);
    if (activeTab === 'history') renderWatchHistory();
  }

  function updateWatchHistoryPosition(streamUrl, mediaKey, positionSec, durationSec) {
    const list = loadWatchHistory();
    let changed = false;
    for (const item of list) {
      if ((mediaKey && item.mediaKey === mediaKey) || (streamUrl && item.streamUrl === streamUrl) || (mediaKey && item.pageUrl === mediaKey)) {
        item.positionSec = Math.floor(positionSec);
        if (durationSec > 0) item.durationSec = Math.floor(durationSec);
        item.watchedAt = Date.now();
        changed = true;
        break;
      }
    }
    if (changed) {
      saveWatchHistory(list);
      if (activeTab === 'history') renderWatchHistory();
    }
  }

  function removeWatchHistoryItem(id) {
    const cur = loadWatchHistory();
    const removed = cur.find(x => x.id === id);
    if (removed) {
      const hKey = (store && store.watchHistoryIdentityKey) ? store.watchHistoryIdentityKey(removed) : playbackIdentityKey(removed);
      if (hKey) recordSyncTombstone(HISTORY_REMOVED_KEY, hKey);
    }
    const next = cur.filter(x => x.id !== id);
    saveWatchHistory(next);
    renderWatchHistory();
    scheduleSilentTvSync();
    showToast(t('toastHistoryRemoved'));
  }

  function formatWatchedDateTime(ts) {
    const d = new Date(Number(ts) || Date.now());
    const bucket = catalog.getHistoryDateBucket(d.getTime(), Date.now());
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const timeStr = hh + ':' + mm;
    if (bucket === 'today') return t('historyBucketToday') + ', ' + timeStr;
    if (bucket === 'yesterday') return t('historyBucketYesterday') + ', ' + timeStr;
    try {
      const locale = settings.lang === 'ru' ? 'ru-RU' : 'en-US';
      const dateStr = d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
      return dateStr + ', ' + timeStr;
    } catch (_) {
      return d.toISOString().slice(0, 10) + ', ' + timeStr;
    }
  }

  function openHistoryItem(item, autoPlay) {
    const cleanTitle = String(item.title || 'Movie').replace(/\s*·\s*S\d+E\d+$/i, '').trim();
    const wasStub = Number(item.durationSec) > 0 && Number(item.durationSec) <= 125;
    let savedPos = wasStub ? 0 : Math.max(item.positionSec || 0, getSavedResumeSec(item.mediaKey || item.pageUrl));
    // "Watch again" on a finished title starts from the beginning, not the last second of the credits.
    if (isFinishedPosition(savedPos, item.durationSec)) savedPos = 0;
    openMovieDetails({
      imdbId: item.imdbId || '',
      title: cleanTitle || item.title || 'Movie',
      url: item.pageUrl || '',
      posterUrl: item.posterUrl || '',
      type: item.isSeries ? 'series' : 'movie',
      savedSeason: item.season || '',
      savedEpisode: item.episode || '',
      savedTranslatorId: wasStub ? '' : (item.translatorId || ''),
      meta: '',
      autoPlay: Boolean(autoPlay),
      resumeSec: autoPlay ? savedPos : undefined
    });
  }

  function confirmRemoveHistoryItem(item, onCancelSnapBack) {
    openSheet(
      t('confirmRemoveTitle'),
      [
        { value: 'remove', label: t('confirmRemoveBtn', { title: item.title }) },
        { value: 'cancel', label: t('cancel') }
      ],
      '',
      (val) => {
        if (val === 'remove') removeWatchHistoryItem(item.id);
        else if (onCancelSnapBack) onCancelSnapBack();
      },
      onCancelSnapBack
    );
  }

  function attachSwipeRightToRemove(card, bgEl, item) {
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let lock = null;
    let swiped = false;

    const snapBack = () => {
      card.classList.add('is-snapping');
      card.style.transform = 'translateX(0px)';
      bgEl.style.opacity = '0';
      setTimeout(() => card.classList.remove('is-snapping'), 240);
    };

    card.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      dx = 0;
      lock = null;
      swiped = false;
      card.classList.remove('is-snapping');
    }, { passive: true });

    card.addEventListener('touchmove', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      const curX = e.touches[0].clientX - startX;
      const curY = e.touches[0].clientY - startY;
      if (lock === null) {
        if (Math.abs(curY) > 10 && Math.abs(curY) >= Math.abs(curX)) {
          lock = 'v';
          return;
        }
        if (curX > 10 && curX > Math.abs(curY) * 1.2) {
          lock = 'h';
        } else {
          return;
        }
      }
      if (lock === 'h') {
        e.preventDefault();
        swiped = true;
        dx = Math.max(0, Math.min(140, curX));
        card.style.transform = 'translateX(' + dx + 'px)';
        bgEl.style.opacity = String(Math.min(1, dx / 72));
      }
    }, { passive: false });

    const finishSwipe = () => {
      if (lock !== 'h') return;
      lock = null;
      if (dx >= 84) {
        card.classList.add('is-snapping');
        card.style.transform = 'translateX(96px)';
        bgEl.style.opacity = '1';
        confirmRemoveHistoryItem(item, snapBack);
      } else {
        snapBack();
      }
      setTimeout(() => { swiped = false; }, 120);
    };

    card.addEventListener('touchend', finishSwipe, { passive: true });
    card.addEventListener('touchcancel', snapBack, { passive: true });
    card.addEventListener('click', (e) => {
      if (swiped) {
        e.stopPropagation();
        return;
      }
      openHistoryItem(item, false);
    });
  }

  function getHistorySortLabel(sort) {
    if (sort === 'oldest') return t('historySortOldest');
    if (sort === 'title') return t('historySortTitle');
    if (sort === 'most_watched') return t('historySortMost');
    return t('historySortNewest');
  }

  function renderWatchHistory() {
    if (!els.watchHistoryList) return;
    const all = loadWatchHistory();
    const items = catalog.sortAndFilterWatchHistory(all, historyUiState);

    els.watchHistoryCount.textContent = t('historyCountLabel', { n: all.length });
    els.clearWatchHistoryBtn.hidden = all.length === 0;
    els.historySwipeHint.hidden = items.length === 0;
    els.historySortBtn.textContent = getHistorySortLabel(historyUiState.sort) + ' ▾';
    els.historyControlsRow.querySelectorAll('[data-htype]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(historyUiState.type === btn.dataset.htype));
    });

    els.watchHistoryList.textContent = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'nf-empty';
      empty.textContent = all.length === 0 ? t('historyEmpty') : t('historyEmptyFiltered');
      els.watchHistoryList.appendChild(empty);
      return;
    }

    const useDateGroups = historyUiState.sort === 'newest' || historyUiState.sort === 'oldest';
    const nowMs = Date.now();
    const bucketNames = {
      today: t('historyBucketToday'),
      yesterday: t('historyBucketYesterday'),
      week: t('historyBucketWeek'),
      older: t('historyBucketOlder')
    };
    let lastBucket = '';

    let progressMap = {};
    if (native && native.getAllSavedProgressJson) {
      try { progressMap = JSON.parse(native.getAllSavedProgressJson() || '{}'); } catch (_) {}
    }
    const fastResumePos = (mKey) => {
      const entry = mKey ? progressMap[mKey] : null;
      const p = entry && typeof entry === 'object' ? Number(entry.pos) || 0 : 0;
      return p > 3 ? p : 0;
    };

    for (const item of items) {
      if (useDateGroups) {
        const b = catalog.getHistoryDateBucket(item.watchedAt || item.updatedAt, nowMs);
        if (b !== lastBucket) {
          lastBucket = b;
          const head = document.createElement('div');
          head.className = 'hist-date-head';
          head.textContent = bucketNames[b] || bucketNames.older;
          els.watchHistoryList.appendChild(head);
        }
      }

      const wrap = document.createElement('div');
      wrap.className = 'hist-swipe-wrap';

      const bg = document.createElement('div');
      bg.className = 'hist-swipe-bg';
      bg.setAttribute('aria-hidden', 'true');
      bg.textContent = '✕ ' + t('historyRemove');
      wrap.appendChild(bg);

      const card = document.createElement('article');
      card.className = 'hist-card';

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'hist-thumb-wrap';
      if (item.posterUrl) {
        const img = document.createElement('img');
        img.className = 'hist-thumb';
        img.src = item.posterUrl;
        img.alt = '';
        img.loading = 'lazy';
        thumbWrap.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'hist-thumb-fallback';
        ph.textContent = '▶';
        thumbWrap.appendChild(ph);
      }

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'hist-play-badge';
      playBtn.setAttribute('aria-label', t('historyWatchAgain'));
      const playCirc = document.createElement('span');
      playCirc.className = 'hist-play-circle';
      playCirc.appendChild(createSvgPathIcon('M8 5v14l11-7z', 14));
      playBtn.appendChild(playCirc);
      playBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openHistoryItem(item, true);
      });
      thumbWrap.appendChild(playBtn);

      const mKey = item.mediaKey || item.pageUrl || item.streamUrl;
      const savedPos = Math.max(item.positionSec || 0, fastResumePos(mKey));
      const dur = Number(item.durationSec) || 0;
      const pct = dur > 0 ? Math.min(100, Math.max(4, Math.round((savedPos / dur) * 100))) : (savedPos > 5 ? 16 : 0);
      if (pct > 0) {
        const track = document.createElement('div');
        track.className = 'nf-progress';
        const fill = document.createElement('div');
        fill.className = 'nf-progress-fill';
        fill.style.width = pct + '%';
        track.appendChild(fill);
        thumbWrap.appendChild(track);
      }
      card.appendChild(thumbWrap);

      const body = document.createElement('div');
      body.className = 'hist-body';

      const title = document.createElement('h3');
      title.className = 'hist-title';
      title.textContent = item.title;
      body.appendChild(title);

      const timeEl = document.createElement('p');
      timeEl.className = 'hist-time';
      timeEl.textContent = formatWatchedDateTime(item.watchedAt || item.updatedAt);
      body.appendChild(timeEl);

      const metaParts = [];
      if (dur > 60 && savedPos >= dur * 0.90) {
        metaParts.push(t('historyFinished'));
      } else if (savedPos > 5) {
        metaParts.push(catalog.formatTime(savedPos) + (dur > 0 ? (' / ' + catalog.formatTime(dur)) : ''));
      }
      if (item.quality) metaParts.push(item.quality);
      if ((Number(item.watchCount) || 1) > 1) {
        metaParts.push(t('historyWatchedTimes', { n: item.watchCount }));
      }
      if (metaParts.length > 0) {
        const metaEl = document.createElement('p');
        metaEl.className = 'hist-meta-line';
        metaEl.textContent = metaParts.join(' · ');
        body.appendChild(metaEl);
      }
      card.appendChild(body);

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'cw-more-btn';
      moreBtn.setAttribute('aria-label', 'Options');
      moreBtn.textContent = '⋮';
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openSheet(item.title, [
          { value: 'play', label: t('historyWatchAgain') },
          { value: 'details', label: t('historyOpenDetails') },
          { value: 'remove', label: t('historyRemoveItem') }
        ], '', (val) => {
          if (val === 'play') openHistoryItem(item, true);
          else if (val === 'details') openHistoryItem(item, false);
          else if (val === 'remove') confirmRemoveHistoryItem(item, null);
        });
      });
      card.appendChild(moreBtn);
      card.__tvLongPressFn = () => moreBtn.click();

      attachSwipeRightToRemove(card, bg, item);
      wrap.appendChild(card);
      els.watchHistoryList.appendChild(wrap);
    }
  }

  // Same threshold the players use to mark a title watched.
  function isFinishedPosition(positionSec, durationSec) {
    const d = Number(durationSec) || 0;
    return d > 60 && (Number(positionSec) || 0) >= d * 0.9;
  }

  // Finished episode -> the card becomes "Up Next" for the following episode; finished movie -> card removed.
  function advanceFinishedContinueItem(item) {
    if (item.isSeries && item.pageUrl) {
      const ctx = [castMovie, currentMovie].find(m => m && m.url === item.pageUrl
        && String(m.selectedSeason) === String(item.season) && String(m.selectedEpisode) === String(item.episode));
      const adj = ctx ? getAdjacentEpisode(ctx, 1) : null;
      if (adj) {
        const baseTitle = String(item.title || '').replace(/\s*·\s*S\d+E\d+$/i, '').trim();
        item.season = adj.season;
        item.episode = adj.episode;
        item.mediaKey = item.pageUrl + '#S' + adj.season + 'E' + adj.episode;
        item.title = baseTitle + ' · S' + adj.season + 'E' + adj.episode;
        item.streamUrl = '';
        item.positionSec = 0;
        item.durationSec = 0;
        item.upNext = true;
        item.updatedAt = Date.now();
        return true;
      }
    }
    return false;
  }

  function updateContinuePosition(streamUrl, mediaKey, positionSec, durationSec) {
    updateWatchHistoryPosition(streamUrl, mediaKey, positionSec, durationSec);
    let list = loadContinueList();
    let changed = false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if ((mediaKey && item.mediaKey === mediaKey) || (streamUrl && item.streamUrl === streamUrl) || (mediaKey && item.pageUrl === mediaKey)) {
        if (isFinishedPosition(positionSec, durationSec)) {
          if (!advanceFinishedContinueItem(item)) {
            recordContinueDismissed(item, Date.now());
            list.splice(i, 1);
          }
        } else {
          item.positionSec = Math.floor(positionSec);
          if (durationSec > 0) item.durationSec = Math.floor(durationSec);
          item.upNext = false;
          item.updatedAt = Date.now();
        }
        changed = true;
        break;
      }
    }
    if (changed) {
      localStorage.setItem(CONTINUE_KEY, JSON.stringify(list));
      renderContinueList();
      pushTvSnapshotToNative();
    }
  }

  function getCurrentMediaKey() {
    if (!currentMovie || !currentMovie.url) return '';
    if (currentMovie.isSeries && currentMovie.selectedSeason && currentMovie.selectedEpisode) {
      return currentMovie.url + '#S' + currentMovie.selectedSeason + 'E' + currentMovie.selectedEpisode;
    }
    return currentMovie.url;
  }

  function getSavedResumeSec(mediaKey, movieOverride) {
    if (!mediaKey && !movieOverride && !currentMovie) return 0;
    const meta = movieOverride || currentMovie || null;
    let progressMap = {};
    if (native && native.getSavedProgress && mediaKey) {
      const p = Number(native.getSavedProgress(mediaKey)) || 0;
      if (p > 3) return p;
    }
    if (native && native.getAllSavedProgressJson) {
      try { progressMap = JSON.parse(native.getAllSavedProgressJson() || '{}') || {}; } catch (_) {}
    }
    if (store && store.findSavedResumeSec) {
      return store.findSavedResumeSec(mediaKey, meta, progressMap, loadContinueList(), loadWatchHistory());
    }
    const pathKey = String(mediaKey || '').replace(/^https?:\/\/[^/]+/i, '');
    const found = loadContinueList().find(item =>
      item.mediaKey === mediaKey
      || item.pageUrl === mediaKey
      || (pathKey && String(item.mediaKey || '').replace(/^https?:\/\/[^/]+/i, '') === pathKey)
    );
    if (!found || isFinishedPosition(found.positionSec, found.durationSec)) return 0;
    return found.positionSec > 3 ? found.positionSec : 0;
  }

  function renderContinueList() {
    // Older builds left finished movies here at 100%; hide them.
    // On the main Home view, show BOTH Movies & TV Shows so recently watched series (e.g. Louie)
    // appear immediately; on TV Shows tab, filter to TV Shows only.
    const onMovies = isDefaultHomeView();
    const onSeries = isDefaultSeriesView();
    const list = loadContinueList()
      .filter(x => x && (x.upNext || !isFinishedPosition(x.positionSec, x.durationSec)))
      .filter(x => onSeries ? isSeriesItem(x) : onMovies)
      .slice(0, 10);
    els.continueList.textContent = '';
    els.continueSection.hidden = (!onMovies && !onSeries) || list.length === 0;
    if (els.continueSection.hidden) {
      if (onMovies || onSeries) renderFeaturedHero(displayedItems);
      return;
    }
    let progressMap = {};
    if (native && native.getAllSavedProgressJson) {
      try { progressMap = JSON.parse(native.getAllSavedProgressJson() || '{}'); } catch (_) {}
    }
    const fastResumePos = (mKey) => {
      const entry = mKey ? progressMap[mKey] : null;
      const p = entry && typeof entry === 'object' ? Number(entry.pos) || 0 : 0;
      return p > 3 ? p : 0;
    };
    for (const item of list) {
      const mKey = item.mediaKey || item.pageUrl || item.streamUrl;
      let savedPos = item.upNext ? 0 : Math.max(item.positionSec || 0, fastResumePos(mKey));
      const dur = item.durationSec || 0;
      if (isFinishedPosition(savedPos, dur)) savedPos = 0;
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
      playBadge.appendChild(createSvgPathIcon('M8 5v14l11-7z', 20));
      wrap.appendChild(playBadge);

      const cleanTitle = String(item.title || 'Movie').replace(/\s*·\s*S\d+E\d+$/i, '').trim();
      const handleResumeClick = (e) => {
        if (e) e.stopPropagation();
        const wasStub = Number(item.durationSec) > 0 && Number(item.durationSec) <= 125;
        if (item.pageUrl || item.imdbId || cleanTitle) {
          showToast(savedPos > 5 && !wasStub
            ? t('toastResumingAt', { title: item.title, time: catalog.formatTime(savedPos) })
            : t('toastRefreshingStream', { title: item.title }));
          openMovieDetails({
            imdbId: item.imdbId || '',
            title: cleanTitle || item.title,
            url: item.pageUrl || '',
            posterUrl: item.posterUrl,
            type: item.isSeries ? 'series' : 'movie',
            savedSeason: item.season || '',
            savedEpisode: item.episode || '',
            savedTranslatorId: wasStub ? '' : (item.translatorId || ''),
            meta: '',
            autoPlay: true,
            resumeSec: wasStub ? 0 : savedPos
          });
          return;
        }
        if (!item.streamUrl) return;
        showToast(savedPos > 5
          ? t('toastResumingAt', { title: item.title, time: catalog.formatTime(savedPos) })
          : t('toastPlayingTitle', { title: item.title }));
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
      card.addEventListener('click', handleResumeClick);
      card.appendChild(wrap);

      const track = document.createElement('div');
      track.className = 'nf-progress';
      const fill = document.createElement('div');
      fill.className = 'nf-progress-fill';
      fill.style.width = (pct > 0 ? pct : 6) + '%';
      track.appendChild(fill);
      card.appendChild(track);

      const footer = document.createElement('div');
      footer.className = 'cw-footer';

      const timeChip = document.createElement('span');
      timeChip.className = 'cw-time-chip';
      timeChip.textContent = item.upNext
        ? t('upNextLabel', { ep: 'S' + item.season + 'E' + item.episode })
        : savedPos > 5
          ? (catalog.formatTime(savedPos) + ' · ' + item.title)
          : item.title;
      footer.appendChild(timeChip);

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'cw-more-btn';
      moreBtn.setAttribute('aria-label', 'Options');
      moreBtn.textContent = '⋮';
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const opts = [
          { value: 'details', label: t('optDetailsAndEps') },
          { value: 'remove', label: t('optRemoveRow') }
        ];
        openSheet(item.title, opts, '', (val) => {
          if (val === 'details' && item.pageUrl) {
            openMovieDetails({
              imdbId: item.imdbId || '',
              title: cleanTitle || item.title,
              url: item.pageUrl,
              posterUrl: item.posterUrl,
              type: item.isSeries ? 'series' : 'movie',
              savedSeason: item.season || '',
              savedEpisode: item.episode || '',
              savedTranslatorId: item.translatorId || '',
              meta: ''
            });
          } else if (val === 'remove') {
            const nowTs = Date.now();
            recordContinueDismissed(item, nowTs);
            const dropKey = (store && store.continueIdentityKey) ? store.continueIdentityKey(item) : '';
            const next = loadContinueList().filter(x => {
              if ((x.mediaKey || x.pageUrl || x.streamUrl) === mKey) return false;
              if (dropKey && store && store.continueIdentityKey && store.continueIdentityKey(x) === dropKey) return false;
              return true;
            });
            localStorage.setItem(CONTINUE_KEY, JSON.stringify(next));
            saveNativeProgressMirrorSafe(mKey, 0, 0, nowTs);
            renderContinueList();
            scheduleSilentTvSync();
          }
        });
      });
      footer.appendChild(moreBtn);
      card.__tvLongPressFn = () => moreBtn.click();
      card.appendChild(footer);

      els.continueList.appendChild(card);
    }
    if (onMovies || onSeries) renderFeaturedHero(displayedItems);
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
      btn.className = 'nf-pill nf-pill--subtle';
      btn.textContent = q;
      btn.addEventListener('click', () => {
        els.searchInput.value = q;
        els.searchClearBtn.hidden = false;
        runSearch(q);
      });
      els.history.appendChild(btn);
    }
    if (list.length > 0) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'nf-pill nf-pill--subtle';
      clear.textContent = t('clear');
      clear.addEventListener('click', () => {
        localStorage.removeItem(HISTORY_KEY);
        renderHistory();
      });
      els.history.appendChild(clear);
    }
  }

  function renderSearchGrid(items) {
    lastSearchItems = Array.isArray(items) ? items : [];
    const hasQuery = Boolean(els.searchInput && els.searchInput.value.trim());
    const visible = (!hasQuery && settings.hideWatched)
      ? lastSearchItems.filter(x => !isItemSeen(x))
      : lastSearchItems;
    els.searchResultCount.textContent = visible.length ? formatTitleCount(visible.length) : '';
    els.searchResults.textContent = '';
    if (lastSearchItems.length > 0 && visible.length === 0 && !hasQuery && settings.hideWatched) {
      renderAllWatchedEmpty(lastSearchItems.length, els.searchResults);
      return;
    }
    for (let idx = 0; idx < visible.length; idx++) {
      els.searchResults.appendChild(createPosterTile(visible[idx], '', { eagerRating: idx < 18 }));
    }
  }

  function renderSearchTopSuggestions() {
    els.searchResultsTitle.textContent = t('topSearches');
    els.searchStatusMsg.hidden = true;
    const rawPool = cachedDefaultPopular.length > 0 ? cachedDefaultPopular : displayedItems;
    const pool = (queryState.scope === 'kids' && imdb.filterKidsItems)
      ? imdb.filterKidsItems(rawPool, settings.kidsAge)
      : rawPool;
    renderSearchGrid(pool.slice(0, 18));
  }

  function switchTab(tab, opts) {
    const skipTvFocus = Boolean(opts && opts.skipTvFocus);
    if (tab === activeTab) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (tab === 'movie' && activeTab !== 'movie') {
      prevTab = activeTab;
    }
    activeTab = tab;
    if (els.topbar) {
      els.topbar.hidden = (tab === 'movie' || tab === 'search');
    }
    if (els.topbarTitle) {
      els.topbarTitle.textContent = tab === 'downloads'
        ? t('downloadsTitle')
        : tab === 'live'
          ? t('liveTitle')
          : tab === 'history'
            ? t('historyTitle')
            : tab === 'remote'
              ? t('remoteTitle')
              : t('appTitle');
    }
    els.tabFind.setAttribute('aria-selected', String(tab === 'find' || tab === 'movie' || tab === 'search'));
    if (els.tabLive) els.tabLive.setAttribute('aria-selected', String(tab === 'live'));
    els.tabHistory.setAttribute('aria-selected', String(tab === 'history'));
    els.tabDownloads.setAttribute('aria-selected', String(tab === 'downloads'));
    els.tabRemote.setAttribute('aria-selected', String(tab === 'remote'));
    els.viewFind.hidden = tab !== 'find';
    if (els.viewLive) els.viewLive.hidden = tab !== 'live';
    els.viewSearch.hidden = tab !== 'search';
    els.viewHistory.hidden = tab !== 'history';
    els.viewDownloads.hidden = tab !== 'downloads';
    els.viewMovie.hidden = tab !== 'movie';
    els.viewRemote.hidden = tab !== 'remote';
    const tvNow = document.body && document.body.classList.contains('is-tv');
    if (tab === 'search') {
      renderHistory();
      // Only pop the keyboard on phone for a fresh search; on TV wait for OK on searchInput.
      if (!els.searchInput.value.trim()) {
        renderSearchTopSuggestions();
        if (!tvNow) setTimeout(() => { try { els.searchInput.focus(); } catch (_) {} }, 40);
      }
    }
    if (tab === 'live') openLiveTvTab();
    if (tab === 'history') renderWatchHistory();
    if (tab === 'remote') syncRemoteMovieControls();
    if (tab === 'downloads') refreshDownloadsFromNative();
    syncTvSidebarState();
    if (!skipTvFocus && window.TvNav) {
      if (tab === 'movie') window.TvNav.focusFirst(els.viewMovie);
      else if (tab === 'live') window.TvNav.focusFirst(els.viewLive);
      else if (tab === 'history') window.TvNav.focusFirst(els.viewHistory);
      else if (tab === 'search') window.TvNav.focusFirst(els.viewSearch);
      else if (tab === 'find' && !window.TvNav.isInSidebar()) window.TvNav.focusFirst(els.viewFind);
    }
    updateMiniPlayerVisibility();
  }

  function openInWebOverlay(url, title, posterUrl) {
    if (native && native.openWebPage) native.openWebPage(url, title || '', posterUrl || '');
    else window.open(url, '_blank');
  }

  // ---- NATIVE MOVIE DETAILS ----

  function selectDetailTab(tabName) {
    activeDetailTab = tabName;
    els.detailTabEpisodes.setAttribute('aria-selected', String(tabName === 'episodes'));
    els.detailTabSimilar.setAttribute('aria-selected', String(tabName === 'similar'));
    els.detailTabInfo.setAttribute('aria-selected', String(tabName === 'info'));
    els.detailPanelEpisodes.hidden = tabName !== 'episodes';
    els.detailPanelSimilar.hidden = tabName !== 'similar';
    els.detailPanelInfo.hidden = tabName !== 'info';
  }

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
      episodeMetaMap: {},
      _tabUserPicked: false,
      _triedMirrors: new Set(),
      _autoMirrorTried: false,
      provider: 'rezka',
      streamReferer: '',
      _kinogoData: null,
      _kinogoTried: false,
      _kinogoAltData: null,
      _kinogoAltTried: false,
      _kinogoAltPromise: null,
      _rezkaSnapshot: null,
      allStubsWarning: false,
      camripOnly: false
    };

    els.episodesList.textContent = '';
    els.similarList.textContent = '';
    els.detailTabEpisodes.hidden = !currentMovie.isSeries;
    selectDetailTab(currentMovie.isSeries ? 'episodes' : 'similar');
    els.detailCastBtn.classList.toggle('connected', Boolean(lastCastState.connected));
    els.detailPlayBtn.disabled = false;
    els.detailDownloadBtn.disabled = true;
    els.detailPlayLabel.textContent = t('play');
    els.detailHdBadge.hidden = true;
    els.detailCcBadge.hidden = true;
    els.detailStreamBar.hidden = true;
    renderMovieHeader();
    els.detailDesc.classList.remove('expanded');
    els.detailStatus.hidden = true;
    els.detailStatus.textContent = item.url
      ? t('loadingStreams')
      : t('findingStreams', { title: currentMovie.title });
    if (window.TvNav) window.TvNav.rememberFocus();
    switchTab('movie');
    window.scrollTo(0, 0);

    const movieRef = currentMovie;
    // Fetch rich IMDb metadata (director, writer, cast, awards, trailer, runtime, country) + Wikidata (budget, box office) + More Like This
    if (els.franchiseSection) els.franchiseSection.hidden = true;
    if (movieRef.imdbId) {
      enrichMovieMetadata(movieRef);
      loadSimilarTitles(movieRef);
      if (!movieRef.isSeries) loadFranchiseStrip(movieRef);
    }

    movieRef.isLoadingStreams = true;
    // If resuming a title previously loaded from KinoGo, open directly on KinoGo unless it's a CAMrip.
    if (movieRef.url && /datavex\.ws|kinogo\.ec/i.test(movieRef.url)) {
      const kgLoaded = await tryLoadFromKinoGo(movieRef, item, { rejectCamrip: true });
      if (kgLoaded) return;
      if (currentMovie !== movieRef) return;
      movieRef.url = '';
    }
    // If opened from IMDb (no rezka.ag URL yet), resolve on rezka.ag automatically
    if (!movieRef.url) {
      const resolvedUrl = await resolveOnRezka(item.title, item.year, item.type, item.genres);
      if (currentMovie !== movieRef) return;
      if (!resolvedUrl) {
        if (await tryLoadFromKinoGo(movieRef, item, { rejectCamrip: true })) return;
        if (currentMovie !== movieRef) return;
        movieRef.isLoadingStreams = false;
        els.detailPlayLabel.textContent = movieRef.camripOnly ? t('notOutInHdYet') : t('streamUnavailable');
        els.detailStatus.hidden = false;
        els.detailStatus.textContent = getUnavailableStreamMessage(movieRef);
        movieRef.url = catalog.buildSearchUrl(settings.mirror, item.title);
        renderMovieControls();
        return;
      }
      movieRef.url = resolvedUrl;
      movieRef._autoResolved = true;
      els.detailStatus.textContent = t('loadingStreams');
    }
    try {
      const u = new URL(movieRef.url);
      movieRef._triedMirrors.add(u.origin);
    } catch (_) {}

    if (!native || !native.loadRezkaMovie) {
      openInWebOverlay(movieRef.url, movieRef.title, movieRef.posterUrl);
      return;
    }

    await loadAndProbeCurrentMovieUrl(movieRef, item);
  }

  async function loadAndProbeCurrentMovieUrl(movieRef, item) {
    movieRef.isLoadingStreams = true;
    try {
      const rawJson = await callNativeAsync(id => native.loadRezkaMovie(id, movieRef.url));
      if (currentMovie !== movieRef) return;
      const data = JSON.parse(rawJson);
      // A dead mirror renders an empty page: no id, no audio tracks, no streams.
      if (!data.id && !(Array.isArray(data.translators) && data.translators.length) && !data.rawStreams) {
        throw new Error('Mirror returned an empty page');
      }

      if (movieRef.imdbId && imdb.isRezkaPageMatchingTarget) {
        const targetInfo = {
          imdbId: movieRef.imdbId,
          title: movieRef.enTitle || movieRef.title,
          year: movieRef.year,
          type: movieRef.isSeries ? 'series' : 'movie'
        };
        if (!imdb.isRezkaPageMatchingTarget(targetInfo, data)) {
          if (!movieRef._autoResolved && !movieRef._reResolvedAfterMismatch) {
            movieRef._reResolvedAfterMismatch = true;
            movieRef._autoResolved = true;
            const freshUrl = await resolveOnRezka(targetInfo.title, targetInfo.year, targetInfo.type, movieRef.genres);
            if (currentMovie !== movieRef) return;
            if (freshUrl && freshUrl !== movieRef.url) {
              movieRef.url = freshUrl;
              await loadAndProbeCurrentMovieUrl(movieRef, Object.assign({}, item, { savedTranslatorId: '' }));
              return;
            }
          }
          if (!movieRef._kinogoTried && await tryLoadFromKinoGo(movieRef, item, { rejectCamrip: true })) return;
          if (currentMovie !== movieRef) return;
          movieRef.isLoadingStreams = false;
          movieRef.streams = [];
          movieRef.translators = [];
          movieRef.url = catalog.buildSearchUrl(settings.mirror, targetInfo.title);
          els.detailPlayLabel.textContent = movieRef.camripOnly ? t('notOutInHdYet') : t('streamUnavailable');
          els.detailStatus.hidden = false;
          els.detailStatus.textContent = movieRef.camripOnly ? t('camripOnlyMsg') : t('couldNotAutoMatch');
          renderMovieControls();
          syncRemoteMovieControls();
          return;
        }
      }

      currentMovie.id = data.id || currentMovie.id;
      currentMovie.url = data.url || currentMovie.url;
      try {
        currentMovie._triedMirrors.add(new URL(currentMovie.url).origin);
      } catch (_) {}
      // Keep English and Russian titles cleanly separated so EN mode doesn't show Russian subtitle clutter
      if (data.title && /[а-яё]/i.test(data.title)) {
        currentMovie.ruTitle = data.title;
      }
      if (!currentMovie.enTitle) {
        currentMovie.enTitle = (currentMovie.title && !/[а-яё]/i.test(currentMovie.title) && currentMovie.title !== 'Loading...')
          ? currentMovie.title
          : (data.origTitle || '');
      }
      if (!currentMovie.title || currentMovie.title === 'Loading...') {
        currentMovie.title = (settings.lang === 'ru' && currentMovie.ruTitle)
          ? currentMovie.ruTitle
          : (currentMovie.enTitle || data.title || currentMovie.title);
      }
      currentMovie.origTitle = data.origTitle || '';
      if (!currentMovie.posterUrl) currentMovie.posterUrl = data.posterUrl || '';
      if (!currentMovie.backdropUrl) currentMovie.backdropUrl = currentMovie.posterUrl;
      if (!currentMovie.rating) currentMovie.rating = data.rating || '';
      if (!currentMovie.meta) currentMovie.meta = data.meta || '';
      if (!currentMovie.year && currentMovie.meta) {
        const ym = String(currentMovie.meta).match(/\b(19\d\d|20\d\d)\b/);
        if (ym) {
          currentMovie.year = Number(ym[1]) || 0;
          if (!currentMovie.yearText) currentMovie.yearText = ym[1];
        }
      }
      if (!currentMovie.description) currentMovie.description = data.description || '';
      currentMovie.isSeries = Boolean(data.isSeries);
      currentMovie.translators = Array.isArray(data.translators) ? data.translators : [];
      currentMovie.seasons = Array.isArray(data.seasons) ? data.seasons : [];
      currentMovie.episodes = Array.isArray(data.episodes) ? data.episodes : [];
      currentMovie.allStubsWarning = false;

      const showPref = data.isSeries ? getShowPrefs(currentMovie) : null;
      const showTrans = (!item.savedTranslatorId && showPref && showPref.audio)
        ? currentMovie.translators.find(tr => tr.name === showPref.audio)
        : null;
      const prefAudioMatch = imdb.matchPreferredAudio(currentMovie.translators, settings.prefAudio);
      const prefTrans = !item.savedTranslatorId
        ? (showTrans || prefAudioMatch)
        : null;

      const hasAnyRezkaSource = currentMovie.translators.length > 0 || Boolean(data.rawStreams && String(data.rawStreams).trim());

      // If the user explicitly wants Original (or Russian) audio and HDRezka lacks it completely,
      // check KinoGo before settling on the wrong language on HDRezka (even when reopening from
      // Continue Watching / History where the only previously available HDRezka dub was saved).
      if (hasAnyRezkaSource && settings.prefAudio && settings.prefAudio !== 'default'
        && !prefAudioMatch
        && !movieRef._kinogoTried && native && native.loadKinoGoMovie) {
        const kgItem = Object.assign({}, item, { savedTranslatorId: '' });
        const kgHasPref = await tryLoadFromKinoGo(movieRef, kgItem, {
          requirePreferredAudio: settings.prefAudio,
          rejectCamrip: true
        });
        if (kgHasPref) return;
        if (currentMovie !== movieRef) return;
      }
      const isCamTr = tr => Boolean(imdb.isCamripTranslator ? imdb.isCamripTranslator(tr) : (String(tr && tr.camrip || '0') === '1'));
      const rezkaAllCamrip = currentMovie.translators.length > 0 && currentMovie.translators.every(isCamTr);
      if (rezkaAllCamrip) {
        currentMovie.camripOnly = true;
        currentMovie.translators = [];
        currentMovie.streams = [];
      }
      const freeTrs = currentMovie.translators.filter(t => !t.premium);
      const freeCleanTrs = freeTrs.filter(t => String(t.ads || '0') !== '1' && !isCamTr(t));
      const bestDefaultPool = freeCleanTrs.length > 0 ? freeCleanTrs : (freeTrs.length > 0 ? freeTrs : currentMovie.translators);
      const savedTrans = item.savedTranslatorId
        ? currentMovie.translators.find(t => String(t.id) === String(item.savedTranslatorId))
        : null;
      // If a previously saved track was a CAMrip/VIP stub and a clean HD track now exists, upgrade automatically.
      const keepSavedTrans = savedTrans && (!isCamTr(savedTrans) || freeCleanTrs.length === 0) && (!savedTrans.premium || freeTrs.length === 0)
        ? savedTrans
        : null;
      const activeTrans = keepSavedTrans
        || prefTrans
        || bestDefaultPool.find(t => t.active)
        || bestDefaultPool[0]
        || currentMovie.translators.find(t => t.active)
        || currentMovie.translators[0];
      const switchedByPrefAudio = Boolean(activeTrans && !activeTrans.active);
      currentMovie.selectedTranslatorId = activeTrans ? activeTrans.id : '';

      const activeSeason = (item.savedSeason && currentMovie.seasons.find(s => String(s.id) === String(item.savedSeason)))
        || currentMovie.seasons.find(s => s.active) || currentMovie.seasons[0];
      currentMovie.selectedSeason = activeSeason ? activeSeason.id : '';
      // The page lists seasons of the site's default dub. A season that only exists in the saved or
      // preferred audio track (e.g. Original English) isn't there yet: keep it, and let the stream
      // refresh below load that track's season/episode list.
      const switchingTrack = Boolean(activeTrans && !activeTrans.active);
      const keepSavedSeason = Boolean(item.savedSeason && switchingTrack
        && !currentMovie.seasons.some(s => String(s.id) === String(item.savedSeason)));
      if (keepSavedSeason) currentMovie.selectedSeason = String(item.savedSeason);

      const seasonEps = getEpisodesForSeason(currentMovie.selectedSeason);
      const activeEp = (item.savedEpisode && seasonEps.find(e => String(e.episode) === String(item.savedEpisode)))
        || seasonEps.find(e => e.active) || seasonEps[0];
      currentMovie.selectedEpisode = activeEp ? activeEp.episode : '';
      if (item.savedEpisode && switchingTrack && (keepSavedSeason || !activeEp || String(activeEp.episode) !== String(item.savedEpisode))) {
        currentMovie.selectedEpisode = String(item.savedEpisode);
      }

      currentMovie.streams = rezkaAllCamrip ? [] : catalog.parseStreamsString(data.rawStreams || '');
      currentMovie.subtitles = catalog.parseSubtitlesString(data.rawSubtitles || '');
      currentMovie.selectedQualityIndex = imdb.matchPreferredQuality(currentMovie.streams, settings.prefQuality);
      currentMovie.selectedSubtitleIndex = imdb.matchPreferredSubtitle(currentMovie.subtitles, settings.prefSub);
      applyShowSubtitlePref(currentMovie);

      renderMovieHeader();
      renderRichEpisodesList();
      renderMovieControls();
      syncRemoteMovieControls();
      // Quietly check KinoGo in the background if HDRezka lacks Original/English audio,
      // so the Audio menu can surface Eng.Original (KinoGo) in one tap without touching Source.
      if (hasAnyRezkaSource && currentMovie.provider === 'rezka'
        && !imdb.matchPreferredAudio(currentMovie.translators, 'original')
        && !currentMovie._kinogoAltData && !currentMovie._kinogoAltTried
        && native && native.loadKinoGoMovie) {
        prefetchKinoGoAudioTracks(currentMovie);
      }
      const needRestoreSelection = Boolean(item.savedTranslatorId || item.savedSeason || item.savedEpisode || switchedByPrefAudio);
      const explicitResumeSec = typeof item.resumeSec === 'number' ? item.resumeSec : undefined;
      const wantAutoPlay = Boolean(item.autoPlay || movieRef.autoPlay);
      if ((currentMovie.streams.length === 0 || needRestoreSelection) && currentMovie.id && currentMovie.selectedTranslatorId) {
        if (wantAutoPlay) movieRef.autoPlay = false;
        await refreshStreamsForSelection(wantAutoPlay ? (lastCastState.connected ? 'castResume' : 'phoneResume') : null, explicitResumeSec);
      } else if (currentMovie.streams.length === 0) {
        // HDRezka "Coming Soon" / CAMrip-only pages have no HD streams.
        // Fall back to KinoGo for HD first, then try backup mirrors if not CAMrip-only.
        if (!movieRef._kinogoTried) {
          const kgOk = await tryLoadFromKinoGo(movieRef, item, { rejectCamrip: true });
          if (kgOk) return;
          if (currentMovie !== movieRef) return;
        }
        if (!movieRef.camripOnly && !movieRef._autoMirrorTried) {
          const switched = await tryNextBackupMirrorForMovie(movieRef, item);
          if (switched) return;
          if (currentMovie !== movieRef) return;
        }
        movieRef.isLoadingStreams = false;
        renderMovieControls();
        syncRemoteMovieControls();
      } else {
        const mySeq = ++streamReqSeq;
        const probeOutcome = await verifyStreamsNotStubs(currentMovie, new Set(), mySeq);
        if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
        const wantAutoPlayNow = Boolean(item.autoPlay || movieRef.autoPlay);
        if (probeOutcome === 'retryTranslator') {
          if (wantAutoPlayNow) movieRef.autoPlay = false;
          await refreshStreamsForSelection(
            wantAutoPlayNow ? (lastCastState.connected ? 'castResume' : 'phoneResume') : null,
            explicitResumeSec,
            new Set([String(activeTrans ? activeTrans.id : '')])
          );
          return;
        }
        if (probeOutcome === 'allStubs' && !movieRef._autoMirrorTried) {
          const switched = await tryNextBackupMirrorForMovie(movieRef, item);
          if (switched) return;
        }
        if (probeOutcome === 'allStubs' && !movieRef._kinogoTried) {
          const kgOk = await tryLoadFromKinoGo(movieRef, item, { expectedSeq: mySeq });
          if (kgOk) return;
        }
        await maybeAutoFetchPreferredSubtitle(currentMovie);
        if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
        movieRef.isLoadingStreams = false;
        renderMovieControls();
        syncRemoteMovieControls();
        const shouldAutoPlay = Boolean(item.autoPlay || movieRef.autoPlay);
        if (shouldAutoPlay && currentMovie.streams.length > 0 && probeOutcome !== 'allStubs') {
          movieRef.autoPlay = false;
          const rSec = typeof item.resumeSec === 'number' ? item.resumeSec : undefined;
          if (lastCastState.connected) castCurrentMovie(rSec);
          else launchCurrentMovieOnPhone(rSec);
        }
      }
    } catch (err) {
      if (currentMovie !== movieRef) return;
      try { movieRef._triedMirrors.add(new URL(movieRef.url).origin); } catch (_) {}
      if (await tryNextBackupMirrorForMovie(movieRef, item)) return;
      if (currentMovie !== movieRef) return;
      if (!movieRef._kinogoTried && await tryLoadFromKinoGo(movieRef, item)) return;
      if (currentMovie !== movieRef) return;
      movieRef.isLoadingStreams = false;
      renderMovieControls();
      els.detailStatus.hidden = false;
      els.detailStatus.textContent = t('couldNotLoadStreams', { err: err.message });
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
        if (m.releaseInfo) movieRef.releaseInfo = String(m.releaseInfo);
        if (!movieRef.year) {
          const yNum = extractYearFromText(m.releaseInfo || m.year || '');
          if (yNum) {
            movieRef.year = yNum;
            if (!movieRef.yearText) movieRef.yearText = String(yNum);
          }
        }
        if (m.imdbRating) {
          movieRef.rating = 'IMDb ★ ' + m.imdbRating;
          movieRef.ratingText = String(m.imdbRating);
          movieRef.ratingNum = parseFloat(m.imdbRating) || 0;
        }
        if (m.background && !movieRef.backdropUrl) movieRef.backdropUrl = m.background;
        if (Array.isArray(m.videos) && m.videos.length) {
          movieRef.episodeMetaMap = imdb.parseSeriesEpisodes(m);
        }
        const metaParts = [
          m.releaseInfo || m.year,
          movieRef.isSeries ? '' : m.runtime,
          Array.isArray(m.genres) ? m.genres.slice(0, 3).join(', ') : ''
        ].filter(Boolean);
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

    const finalSimilar = (queryState.scope === 'kids' && imdb.filterKidsItems)
      ? imdb.filterKidsItems(similar, settings.kidsAge)
      : similar;
    if (currentMovie !== movieRef || finalSimilar.length === 0) return;
    movieRef._similarLoaded = true;
    els.similarList.textContent = '';
    for (const sim of finalSimilar.slice(0, 12)) {
      els.similarList.appendChild(createPosterTile(sim));
    }
  }

  async function openPersonFilmography(personName) {
    const clean = String(personName || '').trim();
    if (!clean) return;
    const seq = ++querySeq;
    canLoadMoreCatalog = false;
    isLoadingMoreCatalog = false;
    switchTab('find');
    window.scrollTo(0, 0);
    queryState.scope = queryState.scope === 'kids' ? 'kids' : 'movies';
    queryState.collectionKey = '';
    queryState.collection = '';
    queryState.query = '';
    queryState.person = clean;
    queryState.personKind = 'person';
    syncTvSidebarState();
    syncFilterUI();
    if (els.filtersRow) els.filtersRow.hidden = true;
    if (els.featuredHero) els.featuredHero.hidden = true;
    if (els.homeRailsContainer) els.homeRailsContainer.hidden = true;
    if (els.mainResultsSection) els.mainResultsSection.hidden = false;
    if (els.forYouSection) els.forYouSection.hidden = true;
    if (els.continueSection) els.continueSection.hidden = true;
    if (els.radarSection) els.radarSection.hidden = true;
    els.resultsTitle.textContent = t('filmographyPrefix', { name: clean });
    els.resultCount.textContent = '';
    els.searchSummary.hidden = false;
    els.searchSummary.textContent = t('loadingFilmography', { name: clean });
    renderSkeletonCards(9);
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
      if (queryState.scope === 'kids' && imdb.filterKidsItems) {
        items = imdb.filterKidsItems(items, settings.kidsAge);
      }
      displayedItems = items;
      els.resultCount.textContent = formatTitleCount(items.length);
      if (items.length === 0) {
        els.searchSummary.textContent = t('filmographyEmpty', { name: clean });
        renderFallbackEmpty(t('filmographyEmptyHint'), '');
      } else {
        renderMovieCards(items);
      }
    } catch (err) {
      if (seq !== querySeq) return;
      els.searchSummary.textContent = t('filmographyFailed', { err: err.message });
      renderFallbackEmpty(t('checkConnectionHint'), '');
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
      els.detailTabEpisodes.hidden = true;
      if (activeDetailTab === 'episodes') selectDetailTab('similar');
      return;
    }
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    if (!eps.length) {
      els.detailTabEpisodes.hidden = true;
      if (activeDetailTab === 'episodes') selectDetailTab('similar');
      return;
    }
    els.detailTabEpisodes.hidden = false;
    if (!currentMovie._tabUserPicked && activeDetailTab !== 'episodes') {
      selectDetailTab('episodes');
    }

    const metaMap = currentMovie.episodeMetaMap || {};
    const seasonNum = currentMovie.selectedSeason || '1';
    const sObj = currentMovie.seasons.find(s => String(s.id) === String(seasonNum));
    els.episodesSeasonBtn.textContent = (sObj ? sObj.name : t('seasonN', { n: seasonNum })) + (currentMovie.seasons.length > 1 ? ' ▾' : '');
    els.episodesSeasonBtn.disabled = currentMovie.seasons.length <= 1;
    let watchedInSeason = 0;
    for (const ep of eps) {
      if (isKeyWatched(getEpisodeWatchedKey(currentMovie, seasonNum, ep.episode))) watchedInSeason++;
    }
    const baseEpCount = formatEpisodeCount(eps.length);
    els.episodesCount.textContent = watchedInSeason > 0
      ? (baseEpCount + ' · ' + t('watchedProgress', { done: watchedInSeason, total: eps.length }))
      : baseEpCount;
    els.episodesList.textContent = '';

    for (const ep of eps) {
      const m = metaMap[seasonNum + ':' + ep.episode] || null;
      const isActive = String(ep.episode) === String(currentMovie.selectedEpisode);
      const watched = isKeyWatched(getEpisodeWatchedKey(currentMovie, seasonNum, ep.episode));

      const card = document.createElement('div');
      card.className = 'ep-card' + (isActive ? ' active' : '');

      const topRow = document.createElement('div');
      topRow.className = 'ep-card-top';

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

      const playOv = document.createElement('div');
      playOv.className = 'ep-play-overlay';
      const playCirc = document.createElement('div');
      playCirc.className = 'ep-play-circle';
      playCirc.appendChild(createSvgPathIcon('M8 5v14l11-7z', 14));
      playOv.appendChild(playCirc);
      thumbWrap.appendChild(playOv);

      if (watched) {
        const dot = document.createElement('span');
        dot.className = 'ep-watched-dot';
        dot.textContent = '✓';
        thumbWrap.appendChild(dot);
      }
      topRow.appendChild(thumbWrap);

      const headInfo = document.createElement('div');
      headInfo.className = 'ep-head-info';
      const strong = document.createElement('strong');
      strong.textContent = ep.episode + '. ' + ((m && m.name) ? m.name : ep.name);
      headInfo.appendChild(strong);
      if (m && m.released) {
        const dt = document.createElement('span');
        dt.className = 'ep-date';
        dt.textContent = m.released;
        headInfo.appendChild(dt);
      }
      topRow.appendChild(headInfo);
      card.appendChild(topRow);

      if (m && m.overview) {
        const ov = document.createElement('p');
        ov.className = 'ep-overview';
        ov.textContent = m.overview;
        card.appendChild(ov);
      }

      card.dataset.ep = String(ep.episode);
      card.addEventListener('click', () => {
        const pickedEp = String(ep.episode);
        currentMovie.selectedEpisode = ep.episode;
        renderRichEpisodesList();
        renderMovieHeader();
        if (isTvMode && window.TvNav) {
          const nextCard = els.episodesList.querySelector('.ep-card[data-ep="' + CSS.escape(pickedEp) + '"]');
          if (nextCard) window.TvNav.focusElement(nextCard, false);
        }
        refreshStreamsForSelection(lastCastState.connected ? 'castResume' : 'phoneResume');
      });
      els.episodesList.appendChild(card);
    }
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
    cachedRadarCards = recentCards;

    els.radarList.textContent = '';
    els.radarSection.hidden = !isDefaultSeriesView() || recentCards.length === 0;
    els.radarCount.textContent = t('recentCount', { n: recentCards.length });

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

      const radarMovieObj = {
        imdbId: item.series.imdbId,
        title: item.meta.name || item.series.title,
        url: item.series.pageUrl || item.series.url || '',
        posterUrl: item.series.posterUrl || imdb.hdPosterUrl(item.series.imdbId, ''),
        backdropUrl: item.series.backdropUrl || imdb.hdBackdropUrl(item.series.imdbId, ''),
        type: 'series',
        savedSeason: String(item.ep.season),
        savedEpisode: String(item.ep.episode)
      };
      card.__tvItem = radarMovieObj;
      card.addEventListener('click', () => {
        openMovieDetails(radarMovieObj);
      });
      els.radarList.appendChild(card);
    }
  }

  async function resolveOnRezkaOnMirror(mirror, title, year, type, genres) {
    const queries = year
      ? [{ q: title, hasYear: false }, { q: title + ' ' + year, hasYear: true }]
      : [{ q: title, hasYear: false }];
    for (const entry of queries) {
      try {
        const html = await nativeFetchText(catalog.buildSearchUrl(mirror, entry.q));
        if (catalog.isBotChallenge(html)) continue;
        const hits = catalog.parseRezkaListing(html, mirror);
        const match = imdb.pickBestRezkaMatch(hits, title, year, type, genres, { queryHasYear: entry.hasYear });
        if (match && match.url) return match.url;
      } catch (_) {}
    }
    return '';
  }

  async function tryNextBackupMirrorForMovie(movieRef, item) {
    if (!movieRef) return false;
    movieRef._autoMirrorTried = true;
    const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
    const untried = mirrors.filter(m => !movieRef._triedMirrors.has(m));
    if (!untried.length) return false;
    let path = '';
    try {
      const u = new URL(movieRef.url);
      if (/\.html?$/i.test(u.pathname)) path = u.pathname;
    } catch (_) {}
    // Keep the saved audio/season/episode when we land on another mirror.
    const nextItem = Object.assign({}, item || {}, {
      savedTranslatorId: (item && item.savedTranslatorId) || movieRef.selectedTranslatorId || '',
      savedSeason: (item && item.savedSeason) || movieRef.selectedSeason || '',
      savedEpisode: (item && item.savedEpisode) || movieRef.selectedEpisode || ''
    });
    for (const m of untried) {
      movieRef._triedMirrors.add(m);
      const host = m.replace(/^https?:\/\//, '');
      els.detailStatus.hidden = false;
      els.detailStatus.textContent = t('tryingBackupMirror', { host });
      // Rezka mirrors share URL paths, so try the same page first and only search when that fails.
      let resolved = path ? (m.replace(/\/+$/, '') + path) : '';
      if (!resolved) {
        resolved = await resolveOnRezkaOnMirror(m, movieRef.enTitle || movieRef.title, movieRef.year,
          movieRef.isSeries ? 'series' : 'movie', movieRef.genres);
      }
      if (currentMovie !== movieRef) return true;
      if (resolved) {
        movieRef.url = resolved;
        movieRef.stubNotice = '';
        await loadAndProbeCurrentMovieUrl(movieRef, nextItem);
        return true;
      }
    }
    return false;
  }

  function applyKinoGoSelection(movieRef, opts) {
    const kg = movieRef && movieRef._kinogoData;
    if (!kg) return false;
    const options = opts || {};
    let src = kg;
    if (kg.isSeries && Array.isArray(kg.seasons) && kg.seasons.length > 0) {
      movieRef.isSeries = true;
      movieRef.seasons = kg.seasons.map((s, idx) => ({
        id: String(s.season),
        name: (settings.lang === 'ru' ? 'Сезон ' : 'Season ') + s.season,
        active: idx === 0
      }));
      movieRef.episodes = [];
      for (const s of kg.seasons) {
        for (const ep of (s.episodes || [])) {
          movieRef.episodes.push({
            season: String(s.season),
            episode: String(ep.episode),
            name: ep.title || ((settings.lang === 'ru' ? 'Серия ' : 'Episode ') + ep.episode),
            active: false
          });
        }
      }
      const targetS = String(options.savedSeason || movieRef.selectedSeason || kg.seasons[0].season);
      const exactSeason = kg.seasons.find(s => String(s.season) === targetS);
      if (options.requireExactEpisode && !exactSeason) return false;
      const seasonObj = exactSeason || kg.seasons[0];
      movieRef.selectedSeason = String(seasonObj.season);
      const eps = seasonObj.episodes || [];
      const targetE = String(options.savedEpisode || movieRef.selectedEpisode || (eps[0] ? eps[0].episode : '1'));
      const exactEp = eps.find(e => String(e.episode) === targetE);
      if (options.requireExactEpisode && !exactEp) return false;
      const epObj = exactEp || eps[0];
      if (!epObj) return false;
      movieRef.selectedEpisode = String(epObj.episode);
      src = epObj;
    }

    const prevAudioObj = (options.keepTranslator && Array.isArray(movieRef.translators))
      ? movieRef.translators.find(tr => String(tr.id) === String(movieRef.selectedTranslatorId || ''))
      : null;
    const prevAudioName = prevAudioObj ? String(prevAudioObj.name || '') : '';

    const rawAudio = Array.isArray(src.audioNames) && src.audioNames.length > 0
      ? src.audioNames
      : ['Default'];
    movieRef.translators = rawAudio.map((name, idx) => ({
      id: String(idx),
      name: String(name || ('Audio ' + (idx + 1))),
      active: idx === 0,
      camrip: '0',
      ads: '0',
      director: '0'
    }));

    const wantTransId = options.keepTranslator
      ? String(movieRef.selectedTranslatorId || '')
      : String(options.savedTranslatorId || '');
    const showPref = movieRef.isSeries ? getShowPrefs(movieRef) : null;
    const showTrans = (!wantTransId && showPref && showPref.audio)
      ? movieRef.translators.find(tr => tr.name === showPref.audio)
      : null;
    const prefTrans = !wantTransId
      ? (showTrans || imdb.matchPreferredAudio(movieRef.translators, settings.prefAudio))
      : null;
    const keepByName = (options.keepTranslator && prevAudioName)
      ? movieRef.translators.find(tr => tr.name === prevAudioName)
      : null;
    const activeTrans = keepByName
      || (wantTransId && movieRef.translators.find(tr => String(tr.id) === wantTransId))
      || prefTrans
      || movieRef.translators[0];
    const audioIdx = activeTrans ? Math.max(0, parseInt(activeTrans.id, 10) || 0) : 0;
    const audioNameEnc = activeTrans && activeTrans.name ? ('&mf_audio_name=' + encodeURIComponent(activeTrans.name)) : '';
    movieRef.selectedTranslatorId = String(audioIdx);

    const prevQuality = options.prevQuality || '';
    const dash = String(src.dash || '').trim();
    const hls = String(src.hls || '').trim();
    const hlsFrag = hls ? (hls + '#mf_audio=' + audioIdx + audioNameEnc) : '';
    const parsedQuals = Array.isArray(kg.qualities)
      ? kg.qualities.map(Number).filter(n => Number.isFinite(n) && n >= 720 && n <= 2160).sort((a, b) => b - a)
      : [];
    const maxQ = parsedQuals[0] || 0;
    const activeIsCam = Boolean(kg.isCamrip
      || (imdb.isCamripTranslator && imdb.isCamripTranslator(activeTrans)));
    const camSuffix = activeIsCam ? ' (CAM)' : '';
    const streams = [];
    if (dash) {
      const qList = parsedQuals.length > 0 ? parsedQuals : [1080, 720, 480];
      for (const q of qList) {
        streams.push({
          quality: q + 'p' + (activeIsCam ? ' (CAM)' : ''),
          url: dash + '#mf_audio=' + audioIdx + audioNameEnc + '&mf_height=' + q,
          hlsUrl: hlsFrag,
          mp4Url: hlsFrag,
          mimeType: 'application/dash+xml',
          isPremium: false,
          isCamrip: activeIsCam
        });
      }
    } else if (hls) {
      const hlsLabel = (maxQ > 0 ? (maxQ + 'p') : 'Auto') + camSuffix;
      streams.push({
        quality: hlsLabel,
        url: hlsFrag,
        hlsUrl: hlsFrag,
        mp4Url: '',
        mimeType: 'application/vnd.apple.mpegurl',
        isPremium: false,
        isCamrip: activeIsCam
      });
    }
    movieRef.streams = streams;
    const matchQ = prevQuality ? streams.findIndex(s => s.quality === prevQuality) : -1;
    movieRef.selectedQualityIndex = matchQ >= 0
      ? matchQ
      : imdb.matchPreferredQuality(streams, settings.prefQuality);

    const prevSub = (movieRef.selectedSubtitleIndex >= 0 && movieRef.subtitles && movieRef.subtitles[movieRef.selectedSubtitleIndex])
      ? movieRef.subtitles[movieRef.selectedSubtitleIndex] : null;
    const ccList = Array.isArray(src.cc) ? src.cc : [];
    movieRef.subtitles = ccList
      .filter(c => c && c.url)
      .map(c => ({
        label: String(c.name || 'Subtitles').trim(),
        url: String(c.url).trim(),
        lang: catalog.guessLangCode(String(c.name || ''))
      }));
    let nextSubIdx = -1;
    if (prevSub) {
      nextSubIdx = movieRef.subtitles.findIndex(s =>
        (prevSub.lang && s.lang && s.lang === prevSub.lang)
        || (prevSub.label && s.label && s.label.toLowerCase() === prevSub.label.toLowerCase())
      );
    }
    if (nextSubIdx < 0) {
      nextSubIdx = imdb.matchPreferredSubtitle(movieRef.subtitles, settings.prefSub);
    }
    movieRef.selectedSubtitleIndex = nextSubIdx;
    applyShowSubtitlePref(movieRef);
    return streams.length > 0;
  }

  function getKinoGoCandidateAudioNames(kg, item) {
    if (!kg) return [];
    if (kg.isSeries && Array.isArray(kg.seasons) && kg.seasons.length > 0) {
      const targetS = String((item && item.savedSeason) || '');
      const seasonObj = targetS ? kg.seasons.find(s => String(s.season) === targetS) : kg.seasons[0];
      if (!seasonObj) return [];
      const eps = seasonObj.episodes || [];
      const targetE = String((item && item.savedEpisode) || '');
      const epObj = targetE ? eps.find(e => String(e.episode) === targetE) : eps[0];
      return (epObj && Array.isArray(epObj.audioNames)) ? epObj.audioNames : [];
    }
    return Array.isArray(kg.audioNames) ? kg.audioNames : [];
  }

  function snapshotRezkaState(movieRef) {
    if (!movieRef || movieRef.provider !== 'rezka') return;
    if (!movieRef.id || String(movieRef.id).startsWith('kinogo_')) return;
    if (!Array.isArray(movieRef.translators) || movieRef.translators.length === 0) return;
    movieRef._rezkaSnapshot = {
      id: movieRef.id,
      url: movieRef.url,
      streamReferer: movieRef.streamReferer || '',
      isSeries: Boolean(movieRef.isSeries),
      translators: movieRef.translators.map(tr => Object.assign({}, tr)),
      seasons: (movieRef.seasons || []).map(s => Object.assign({}, s)),
      episodes: (movieRef.episodes || []).map(e => Object.assign({}, e))
    };
  }

  function prefetchKinoGoAudioTracks(movieRef) {
    if (!movieRef || !native || !native.loadKinoGoMovie) return Promise.resolve(null);
    if (movieRef._kinogoAltData) return Promise.resolve(movieRef._kinogoAltData);
    if (movieRef._kinogoAltPromise) return movieRef._kinogoAltPromise;
    movieRef._kinogoAltTried = true;
    movieRef._kinogoAltPromise = (async () => {
      try {
        const raw = await callNativeAsync(id => native.loadKinoGoMovie(
          id,
          String(movieRef.imdbId || ''),
          String(movieRef.enTitle || movieRef.title || ''),
          Number(movieRef.year) || 0,
          Boolean(movieRef.isSeries)
        ));
        const data = JSON.parse(raw || '{}');
        if (data && data.found) {
          movieRef._kinogoAltData = data;
          if (currentMovie === movieRef) {
            renderMovieControls();
            syncRemoteMovieControls();
            if (native && native.updatePlayerTranslators) {
              try {
                const unified = getUnifiedAudioOptions(movieRef).map(o => ({ id: o.value, name: o.label }));
                native.updatePlayerTranslators(JSON.stringify(unified), String(movieRef.selectedTranslatorId || ''));
              } catch (_) {}
            }
          }
          return data;
        }
      } catch (_) {}
      return null;
    })();
    return movieRef._kinogoAltPromise;
  }

  function getUnifiedAudioOptions(movieRef) {
    if (!movieRef) return [];
    const fmt = (raw) => imdb.formatAudioTrackName(raw, settings.lang);
    const allTrs = Array.isArray(movieRef.translators) ? movieRef.translators : [];
    const isCamTr = tr => Boolean(imdb.isCamripTranslator && imdb.isCamripTranslator(tr));
    const freeTrs = allTrs.filter(tr => !tr.premium);
    const nonCamTrs = freeTrs.filter(tr => !isCamTr(tr));
    const usableTrs = nonCamTrs.length > 0 ? nonCamTrs : (freeTrs.length > 0 ? freeTrs : allTrs);
    const base = usableTrs.map(tr => ({
      value: String(tr.id),
      label: fmt(tr.name)
    }));
    const seenLower = new Set(base.map(o => String(o.label || '').trim().toLowerCase()));

    if (movieRef.provider === 'rezka' && movieRef._kinogoAltData && !movieRef._kinogoAltData.isCamrip) {
      const kgNames = getKinoGoCandidateAudioNames(movieRef._kinogoAltData, {
        savedSeason: movieRef.selectedSeason,
        savedEpisode: movieRef.selectedEpisode
      });
      const rezkaHasOrig = Boolean(imdb.matchPreferredAudio(movieRef.translators || [], 'original'));
      const kgOrig = [];
      const kgOther = [];
      kgNames.forEach((rawName, idx) => {
        const name = String(rawName || '').trim();
        if (!name || name.toLowerCase() === 'default') return;
        const formatted = fmt(name);
        const lower = formatted.toLowerCase();
        const isOrig = /оригинал|original|eng|субтитр/i.test(name);
        if ((isOrig && !rezkaHasOrig && !seenLower.has(lower)) || !seenLower.has(lower)) {
          seenLower.add(lower);
          const entry = { value: 'kinogo:' + idx, label: formatted };
          if (isOrig) kgOrig.push(entry);
          else kgOther.push(entry);
        }
      });
      return base.concat(kgOrig, kgOther);
    }

    if (movieRef.provider === 'kinogo' && movieRef._rezkaSnapshot && Array.isArray(movieRef._rezkaSnapshot.translators)) {
      const extras = [];
      for (const tr of movieRef._rezkaSnapshot.translators) {
        const name = String(tr && tr.name || '').trim();
        if (!name) continue;
        const formatted = fmt(name);
        const lower = formatted.toLowerCase();
        if (seenLower.has(lower)) continue;
        seenLower.add(lower);
        extras.push({ value: 'rezka:' + tr.id, label: formatted });
      }
      return base.concat(extras);
    }

    return base;
  }

  async function selectUnifiedAudioOption(movieRef, val, opts) {
    if (!movieRef) return false;
    const options = opts || {};
    const strVal = String(val || '');
    if (strVal.startsWith('kinogo:')) {
      const kgIdx = strVal.slice('kinogo:'.length);
      snapshotRezkaState(movieRef);
      let data = movieRef._kinogoAltData || movieRef._kinogoData;
      if (!data && native && native.loadKinoGoMovie) {
        data = await prefetchKinoGoAudioTracks(movieRef);
      }
      if (!data || !data.found || currentMovie !== movieRef) return false;
      movieRef.provider = 'kinogo';
      movieRef.streamReferer = data.referer || 'https://api.datavex.ws/';
      movieRef._kinogoData = data;
      movieRef._kinogoAltData = data;
      movieRef.url = data.pageUrl || movieRef.url || 'https://lv.kinogo.ec/';
      movieRef.id = 'kinogo_' + (movieRef.imdbId || movieRef.title || '1');
      movieRef.stubNotice = '';
      movieRef.allStubsWarning = false;
      const ok = applyKinoGoSelection(movieRef, {
        savedTranslatorId: kgIdx,
        savedSeason: movieRef.selectedSeason,
        savedEpisode: movieRef.selectedEpisode,
        requireExactEpisode: Boolean(movieRef.isSeries && movieRef.selectedSeason && movieRef.selectedEpisode)
      });
      if (!ok) {
        const snap = movieRef._rezkaSnapshot;
        if (snap) {
          movieRef.provider = 'rezka';
          movieRef.id = snap.id;
          movieRef.url = snap.url;
          movieRef.streamReferer = snap.streamReferer || '';
          movieRef.isSeries = snap.isSeries;
          movieRef.translators = snap.translators.map(tr => Object.assign({}, tr));
          movieRef.seasons = snap.seasons.map(s => Object.assign({}, s));
          movieRef.episodes = snap.episodes.map(e => Object.assign({}, e));
        }
        return false;
      }
      rememberShowAudio(movieRef);
      await maybeAutoFetchPreferredSubtitle(movieRef);
      if (currentMovie !== movieRef) return false;
      movieRef.isLoadingStreams = false;
      renderMovieHeader();
      renderRichEpisodesList();
      renderMovieControls();
      syncRemoteMovieControls();
      if (options.recastOnChange) {
        const resumePos = (lastCastState && lastCastState.connected && lastCastState.positionSec > 2)
          ? lastCastState.positionSec : 0;
        castCurrentMovie(resumePos);
      }
      return true;
    }

    if (strVal.startsWith('rezka:') && movieRef._rezkaSnapshot) {
      const rezkaId = strVal.slice('rezka:'.length);
      const snap = movieRef._rezkaSnapshot;
      movieRef.provider = 'rezka';
      movieRef.id = snap.id;
      movieRef.url = snap.url;
      movieRef.streamReferer = snap.streamReferer || '';
      movieRef.isSeries = snap.isSeries;
      movieRef.translators = snap.translators.map(tr => Object.assign({}, tr));
      movieRef.seasons = snap.seasons.map(s => Object.assign({}, s));
      movieRef.episodes = snap.episodes.map(e => Object.assign({}, e));
      movieRef.selectedTranslatorId = rezkaId;
      rememberShowAudio(movieRef);
      renderMovieHeader();
      renderRichEpisodesList();
      renderMovieControls();
      syncRemoteMovieControls();
      await refreshStreamsForSelection(options.recastOnChange ? 'recast' : null, options.seamless ? 0 : undefined);
      return Boolean(movieRef.streams && movieRef.streams.length > 0);
    }

    movieRef.selectedTranslatorId = strVal;
    rememberShowAudio(movieRef);
    await refreshStreamsForSelection(options.recastOnChange ? 'recast' : null, options.seamless ? 0 : undefined);
    return Boolean(movieRef.streams && movieRef.streams.length > 0);
  }

  async function tryLoadFromKinoGo(movieRef, item, opts) {
    if (!movieRef || !native || !native.loadKinoGoMovie) return false;
    const options = opts || {};
    const rejectCamrip = options.rejectCamrip !== false;
    const isFiltered = Boolean(options.requirePreferredAudio);
    if (!isFiltered) movieRef._kinogoTried = true;
    const mySeq = options.expectedSeq ? options.expectedSeq : ++streamReqSeq;
    movieRef.isLoadingStreams = true;
    try {
      let data = movieRef._kinogoAltData;
      if (!data) {
        const raw = await callNativeAsync(id => native.loadKinoGoMovie(
          id,
          String(movieRef.imdbId || ''),
          String(movieRef.enTitle || movieRef.title || ''),
          Number(movieRef.year) || 0,
          Boolean(movieRef.isSeries)
        ));
        if (currentMovie !== movieRef || mySeq !== streamReqSeq) return true;
        data = JSON.parse(raw || '{}');
      }
      if (!data || !data.found) {
        movieRef._kinogoTried = true;
        if (!options.requirePreferredAudio) {
          movieRef._kinogoFailReason = (data && data.reason) || '';
          movieRef._kinogoFailDetail = (data && data.detail) || '';
        }
        return false;
      }
      movieRef._kinogoAltData = data;
      movieRef._kinogoAltTried = true;

      if (rejectCamrip) {
        const kgIsCam = Boolean(data.isCamrip);
        if (kgIsCam) {
          if (!options.requirePreferredAudio) {
            movieRef.camripOnly = true;
          }
          return false;
        }
      }

      if (options.requirePreferredAudio) {
        const audioNames = getKinoGoCandidateAudioNames(data, item);
        const tempTranslators = audioNames.map((name, idx) => ({ id: String(idx), name: String(name || '') }));
        if (!imdb.matchPreferredAudio(tempTranslators, options.requirePreferredAudio)) {
          return false;
        }
      }
      movieRef._kinogoTried = true;

      snapshotRezkaState(movieRef);
      movieRef.provider = 'kinogo';
      movieRef.streamReferer = data.referer || 'https://api.datavex.ws/';
      movieRef._kinogoData = data;
      movieRef.url = data.pageUrl || movieRef.url || ('https://lv.kinogo.ec/');
      movieRef.id = 'kinogo_' + (movieRef.imdbId || movieRef.title || '1');
      movieRef.stubNotice = '';
      movieRef.allStubsWarning = false;
      if (data.title && /[а-яё]/i.test(data.title) && !movieRef.ruTitle) {
        movieRef.ruTitle = data.title;
      }

      const ok = applyKinoGoSelection(movieRef, {
        savedTranslatorId: item && item.savedTranslatorId,
        savedSeason: item && item.savedSeason,
        savedEpisode: item && item.savedEpisode
      });
      if (!ok) {
        if (movieRef._rezkaSnapshot) {
          const snap = movieRef._rezkaSnapshot;
          movieRef.provider = 'rezka';
          movieRef.id = snap.id;
          movieRef.url = snap.url;
          movieRef.streamReferer = snap.streamReferer || '';
          movieRef.isSeries = Boolean(snap.isSeries);
          movieRef.translators = snap.translators.map(tr => Object.assign({}, tr));
          movieRef.seasons = (snap.seasons || []).map(s => Object.assign({}, s));
          movieRef.episodes = (snap.episodes || []).map(e => Object.assign({}, e));
        }
        movieRef.isLoadingStreams = false;
        return false;
      }

      await maybeAutoFetchPreferredSubtitle(movieRef);
      if (currentMovie !== movieRef || mySeq !== streamReqSeq) return true;

      movieRef.isLoadingStreams = false;
      renderMovieHeader();
      renderRichEpisodesList();
      renderMovieControls();
      syncRemoteMovieControls();

      const shouldAutoPlay = Boolean((item && item.autoPlay) || movieRef.autoPlay);
      if (shouldAutoPlay && movieRef.streams.length > 0) {
        movieRef.autoPlay = false;
        const rSec = item && typeof item.resumeSec === 'number' ? item.resumeSec : undefined;
        if (lastCastState.connected) castCurrentMovie(rSec);
        else launchCurrentMovieOnPhone(rSec);
      }
      return true;
    } catch (_) {
      movieRef.isLoadingStreams = false;
      return false;
    }
  }

  function openMirrorSwitchSheet() {
    if (!currentMovie) return;
    const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
    let currentOrigin = currentMovie.provider === 'kinogo' ? 'kinogo' : '';
    if (!currentOrigin) {
      try { currentOrigin = new URL(currentMovie.url).origin; } catch (_) {}
    }
    const opts = mirrors.map(m => ({ value: m, label: m.replace(/^https?:\/\//, '') }));
    if (native && native.loadKinoGoMovie) {
      opts.push({ value: 'kinogo', label: t('kinogoSourceLabel') });
    }
    openSheet(t('sheetSwitchMirror'), opts, currentOrigin, async (chosenMirror) => {
      if (!currentMovie) return;
      const movieRef = currentMovie;
      if (chosenMirror === 'kinogo') {
        showToast(t('tryingKinoGo'));
        els.detailStatus.hidden = false;
        els.detailStatus.textContent = t('tryingKinoGo');
        els.detailPlayBtn.disabled = true;
        const ok = await tryLoadFromKinoGo(movieRef, {
          savedSeason: movieRef.selectedSeason,
          savedEpisode: movieRef.selectedEpisode
        });
        if (currentMovie !== movieRef) return;
        if (ok) {
          showToast(t('toastLoadedKinoGo'));
        } else {
          movieRef.isLoadingStreams = false;
          showToast(t('couldNotAutoMatch'));
          renderMovieControls();
        }
        return;
      }
      const host = chosenMirror.replace(/^https?:\/\//, '');
      showToast(t('tryingBackupMirror', { host }));
      els.detailStatus.hidden = false;
      els.detailStatus.textContent = t('tryingBackupMirror', { host });
      els.detailPlayBtn.disabled = true;
      const resolved = await resolveOnRezkaOnMirror(
        chosenMirror,
        movieRef.enTitle || movieRef.title,
        movieRef.year,
        movieRef.isSeries ? 'series' : 'movie',
        movieRef.genres
      );
      if (currentMovie !== movieRef) return;
      if (!resolved) {
        showToast(t('couldNotAutoMatch'));
        renderMovieControls();
        return;
      }
      movieRef.provider = 'rezka';
      movieRef.streamReferer = '';
      movieRef._kinogoData = null;
      movieRef.url = resolved;
      movieRef.stubNotice = '';
      movieRef._autoMirrorTried = true;
      movieRef._kinogoTried = true;
      await loadAndProbeCurrentMovieUrl(movieRef, {
        savedSeason: movieRef.selectedSeason,
        savedEpisode: movieRef.selectedEpisode
      });
    });
  }

  async function resolveOnRezka(title, year, type, genres) {
    const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
    const queries = year
      ? [{ q: title, hasYear: false }, { q: title + ' ' + year, hasYear: true }]
      : [{ q: title, hasYear: false }];
    for (let mi = 0; mi < mirrors.length; mi++) {
      const m = mirrors[mi];
      let mirrorReachable = false;
      for (const entry of queries) {
        try {
          const html = await nativeFetchText(catalog.buildSearchUrl(m, entry.q));
          if (catalog.isBotChallenge(html)) continue;
          const looksLikeRezka = html.includes('b-content') || html.includes('b-header') || html.includes('hdrezka');
          if (!looksLikeRezka) continue;
          mirrorReachable = true;
          const hits = catalog.parseRezkaListing(html, m);
          const match = imdb.pickBestRezkaMatch(hits, title, year, type, genres, { queryHasYear: entry.hasYear });
          if (match && match.url) {
            if (mi > 0) showToast(t('toastBackupMirror', { host: m.replace(/^https?:\/\//, '') }));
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

  function pickNextUntriedTranslator(movieRef, triedSet) {
    const list = (movieRef.translators || []).filter(t => t && !triedSet.has(String(t.id)));
    if (!list.length) return null;
    const isCamTr = tr => Boolean(imdb.isCamripTranslator ? imdb.isCamripTranslator(tr) : (String(tr && tr.camrip || '0') === '1'));
    const free = list.filter(t => !t.premium);
    const freeClean = free.filter(t => String(t.ads || '0') !== '1' && !isCamTr(t));
    const pool = freeClean.length > 0 ? freeClean : (free.length > 0 ? free : list);
    const prefMatch = imdb.matchPreferredAudio(pool, settings.prefAudio);
    if (prefMatch) return prefMatch;
    const active = pool.find(t => t.active);
    if (active) return active;
    return pool[0];
  }

  async function verifyStreamsNotStubs(movieRef, triedTranslators, expectedSeq) {
    if (!movieRef || !movieRef.streams.length || !native || !native.probeStreamDurations) return 'ok';
    const probeUrls = movieRef.streams.slice(0, 6).map(s => s.hlsUrl || s.url);
    els.detailStatus.hidden = false;
    els.detailStatus.textContent = t('verifyingStream');
    let durations = [];
    try {
      const raw = await callNativeAsync(id => native.probeStreamDurations(id, JSON.stringify(probeUrls), movieRef.url || ''));
      if (currentMovie !== movieRef || (expectedSeq && expectedSeq !== streamReqSeq)) return 'aborted';
      durations = JSON.parse(raw || '[]');
    } catch (_) {
      return 'ok';
    }
    if (currentMovie !== movieRef || (expectedSeq && expectedSeq !== streamReqSeq)) return 'aborted';
    const res = catalog.applyDurationProbe(movieRef.streams, durations);
    movieRef.streams = res.streams;
    movieRef.selectedQualityIndex = imdb.matchPreferredQuality(movieRef.streams, settings.prefQuality);

    if (res.droppedStubs > 0) {
      const chosen = movieRef.streams[movieRef.selectedQualityIndex] || movieRef.streams[0];
      movieRef.stubNotice = t('skippedStubQuality', { q: chosen ? chosen.quality : '' });
      return 'ok';
    }
    if (res.allStubs) {
      const tried = triedTranslators instanceof Set ? triedTranslators : new Set();
      tried.add(String(movieRef.selectedTranslatorId || ''));
      if (tried.size < 6) {
        const nextTr = pickNextUntriedTranslator(movieRef, tried);
        if (nextTr) {
          movieRef.selectedTranslatorId = nextTr.id;
          movieRef.stubNotice = t('switchedStubAudio', { name: nextTr.name });
          els.detailStatus.hidden = false;
          els.detailStatus.textContent = t('skippedStubTrying', { name: nextTr.name });
          return 'retryTranslator';
        }
      }
      movieRef.allStubsWarning = true;
      movieRef.stubNotice = t('onlyStubWarning');
      return 'allStubs';
    }
    movieRef.allStubsWarning = false;
    return 'ok';
  }

  async function refreshStreamsForSelection(afterMode, resumeAtSec, triedTranslators) {
    if (!currentMovie) return;
    const movieRef = currentMovie;
    if (movieRef.provider === 'kinogo' && movieRef._kinogoData) {
      const mySeq = ++streamReqSeq;
      const prevQuality = movieRef.streams[movieRef.selectedQualityIndex]?.quality || '';
      applyKinoGoSelection(movieRef, {
        keepTranslator: true,
        prevQuality
      });
      await maybeAutoFetchPreferredSubtitle(movieRef);
      if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
      movieRef.isLoadingStreams = false;
      renderRichEpisodesList();
      renderMovieControls();
      syncRemoteMovieControls();
      if (movieRef.streams.length > 0) {
        if (afterMode === 'recast') castCurrentMovie(lastCastState.positionSec || 0, { exactResume: true });
        else if (afterMode === 'castResume') castCurrentMovie(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
        else if (afterMode === 'castFresh') castCurrentMovie(0, { forceStartOver: true });
        else if (afterMode === 'phoneFresh') launchCurrentMovieOnPhone(0, { forceStartOver: true });
        else if (afterMode === 'phoneResume') launchCurrentMovieOnPhone(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
        else if (!afterMode && movieRef.autoPlay) {
          movieRef.autoPlay = false;
          if (lastCastState.connected) castCurrentMovie(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
          else launchCurrentMovieOnPhone(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
        }
      }
      return;
    }
    if (!native || !native.fetchRezkaStreams) return;
    const tr = getSelectedTranslator();
    if (!movieRef.id || !tr) return;
    const tried = triedTranslators instanceof Set ? triedTranslators : new Set();
    const mySeq = ++streamReqSeq;
    const prevQuality = movieRef.streams[movieRef.selectedQualityIndex]?.quality || '';
    movieRef.streams = [];
    movieRef.isLoadingStreams = true;

    els.detailStatus.hidden = true;
    els.detailStatus.textContent = tried.size > 0
      ? t('tryingTranslator', { name: tr.name })
      : t('loadingStreams');
    els.detailPlayBtn.disabled = false;
    els.detailDownloadBtn.disabled = true;
    els.detailPlayLabel.textContent = t('play');

    try {
      const raw = await callNativeAsync(id => native.fetchRezkaStreams(
        id,
        String(movieRef.id),
        String(tr.id),
        Boolean(movieRef.isSeries),
        String(movieRef.selectedSeason || '1'),
        String(movieRef.selectedEpisode || '1'),
        String(tr.camrip || '0'),
        String(tr.ads || '0'),
        String(tr.director || '0')
      ));
      if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
      const res = JSON.parse(raw);
      if (Array.isArray(res.seasons) && res.seasons.length > 0) {
        movieRef.seasons = res.seasons;
        const activeS = res.seasons.find(s => String(s.id) === String(movieRef.selectedSeason))
          || res.seasons.find(s => s.active) || res.seasons[0];
        if (activeS) movieRef.selectedSeason = activeS.id;
      }
      if (Array.isArray(res.episodes) && res.episodes.length > 0) {
        movieRef.episodes = res.episodes;
        const eps = getEpisodesForSeason(movieRef.selectedSeason);
        const keep = eps.find(e => String(e.episode) === String(movieRef.selectedEpisode))
          || eps.find(e => e.active) || eps[0];
        if (keep) movieRef.selectedEpisode = keep.episode;
      }

      const prevSub = (movieRef.selectedSubtitleIndex >= 0 && movieRef.subtitles[movieRef.selectedSubtitleIndex])
        ? movieRef.subtitles[movieRef.selectedSubtitleIndex] : null;
      movieRef.streams = catalog.parseStreamsString(res.rawStreams || '');
      movieRef.subtitles = catalog.parseSubtitlesString(res.rawSubtitles || '');
      if (tried.size === 0) movieRef.stubNotice = '';

      const matchIdx = prevQuality ? movieRef.streams.findIndex(s => s.quality === prevQuality) : -1;
      movieRef.selectedQualityIndex = matchIdx >= 0
        ? matchIdx
        : imdb.matchPreferredQuality(movieRef.streams, settings.prefQuality);
      let nextSubIdx = -1;
      if (prevSub) {
        nextSubIdx = movieRef.subtitles.findIndex(s =>
          (prevSub.lang && s.lang && s.lang === prevSub.lang)
          || (prevSub.label && s.label && s.label.toLowerCase() === prevSub.label.toLowerCase())
        );
      }
      if (nextSubIdx < 0) {
        nextSubIdx = imdb.matchPreferredSubtitle(movieRef.subtitles, settings.prefSub);
      }
      movieRef.selectedSubtitleIndex = nextSubIdx;

      if (movieRef.streams.length === 0) {
        tried.add(String(tr.id));
        if (tried.size < 6) {
          const nextTr = pickNextUntriedTranslator(movieRef, tried);
          if (nextTr) {
            movieRef.selectedTranslatorId = nextTr.id;
            return await refreshStreamsForSelection(afterMode, resumeAtSec, tried);
          }
        }
        if (!movieRef._autoMirrorTried) {
          const switched = await tryNextBackupMirrorForMovie(movieRef, {
            savedSeason: movieRef.selectedSeason,
            savedEpisode: movieRef.selectedEpisode,
            autoPlay: Boolean(afterMode),
            resumeSec: resumeAtSec
          });
          if (switched) return;
          if (currentMovie !== movieRef) return;
        }
        if (!movieRef._kinogoTried) {
          const kgOk = await tryLoadFromKinoGo(movieRef, {
            savedSeason: movieRef.selectedSeason,
            savedEpisode: movieRef.selectedEpisode,
            autoPlay: Boolean(afterMode),
            resumeSec: resumeAtSec
          }, { expectedSeq: mySeq });
          if (kgOk) return;
          if (currentMovie !== movieRef) return;
        }
      }

      const probeOutcome = await verifyStreamsNotStubs(movieRef, tried, mySeq);
      if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
      if (probeOutcome === 'retryTranslator') {
        if (settings.prefAudio && settings.prefAudio !== 'default'
          && !movieRef._kinogoTried && native && native.loadKinoGoMovie) {
          const nextTrObj = movieRef.translators.find(t => String(t.id) === String(movieRef.selectedTranslatorId));
          const nextMatchesPref = nextTrObj && Boolean(imdb.matchPreferredAudio([nextTrObj], settings.prefAudio));
          if (!nextMatchesPref) {
            const kgOk = await tryLoadFromKinoGo(movieRef, {
              savedSeason: movieRef.selectedSeason,
              savedEpisode: movieRef.selectedEpisode,
              autoPlay: Boolean(afterMode),
              resumeSec: resumeAtSec
            }, { requirePreferredAudio: settings.prefAudio, expectedSeq: mySeq });
            if (kgOk) return;
            if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
          }
        }
        tried.add(String(tr.id));
        return await refreshStreamsForSelection(afterMode, resumeAtSec, tried);
      }
      if (probeOutcome === 'allStubs' && !movieRef._autoMirrorTried) {
        const switched = await tryNextBackupMirrorForMovie(movieRef, {
          savedSeason: movieRef.selectedSeason,
          savedEpisode: movieRef.selectedEpisode,
          autoPlay: Boolean(afterMode),
          resumeSec: resumeAtSec
        });
        if (switched) return;
      }
      if (probeOutcome === 'allStubs' && !movieRef._kinogoTried) {
        const kgOk = await tryLoadFromKinoGo(movieRef, {
          savedSeason: movieRef.selectedSeason,
          savedEpisode: movieRef.selectedEpisode,
          autoPlay: Boolean(afterMode),
          resumeSec: resumeAtSec
        }, { expectedSeq: mySeq });
        if (kgOk) return;
      }

      await maybeAutoFetchPreferredSubtitle(movieRef);
      if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;

      movieRef.isLoadingStreams = false;
      renderRichEpisodesList();
      renderMovieControls();
      syncRemoteMovieControls();

      if (probeOutcome !== 'allStubs') {
        if (afterMode === 'recast' && movieRef.streams.length > 0) {
          castCurrentMovie(lastCastState.positionSec || 0, { exactResume: true });
        } else if (afterMode === 'castResume' && movieRef.streams.length > 0) {
          castCurrentMovie(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
        } else if (afterMode === 'castFresh' && movieRef.streams.length > 0) {
          castCurrentMovie(0, { forceStartOver: true });
        } else if (afterMode === 'phoneFresh' && movieRef.streams.length > 0) {
          launchCurrentMovieOnPhone(0, { forceStartOver: true });
        } else if (afterMode === 'phoneResume' && movieRef.streams.length > 0) {
          launchCurrentMovieOnPhone(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
        } else if (!afterMode && movieRef.autoPlay && movieRef.streams.length > 0) {
          movieRef.autoPlay = false;
          if (lastCastState.connected) castCurrentMovie(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
          else launchCurrentMovieOnPhone(typeof resumeAtSec === 'number' ? resumeAtSec : undefined);
        }
      }
    } catch (err) {
      if (currentMovie !== movieRef || mySeq !== streamReqSeq) return;
      movieRef.isLoadingStreams = false;
      els.detailStatus.hidden = false;
      els.detailStatus.textContent = t('loadingStreamsFailed', { err: err.message });
      els.detailPlayLabel.textContent = t('streamError');
      showToast(t('toastStreamError', { err: err.message }));
    } finally {
      if (currentMovie === movieRef && mySeq === streamReqSeq) {
        movieRef.isLoadingStreams = false;
        const hasStreams = Boolean(currentMovie && currentMovie.streams.length > 0);
        els.detailPlayBtn.disabled = !hasStreams;
        els.detailDownloadBtn.disabled = !hasStreams;
      }
    }
  }

  function getMovieSeasonCount(movie) {
    if (!movie || !movie.isSeries) return 0;
    const nums = new Set();
    if (Array.isArray(movie.seasons)) {
      for (const s of movie.seasons) {
        const n = parseInt(String((s && s.id) || ''), 10);
        if (n > 0) nums.add(n);
      }
    }
    if (movie.episodeMetaMap && typeof movie.episodeMetaMap === 'object') {
      for (const k of Object.keys(movie.episodeMetaMap)) {
        const m = String(k).match(/^(\d+):/);
        if (m && Number(m[1]) > 0) nums.add(Number(m[1]));
      }
    }
    return nums.size || (Array.isArray(movie.seasons) ? movie.seasons.length : 0);
  }

  function formatDetailMetaLine(movie) {
    if (!movie) return '';
    const genresStr = Array.isArray(movie.genres) && movie.genres.length
      ? movie.genres.slice(0, 3).map(g => (i18n ? i18n.translateGenre(g, g) : g)).join(', ')
      : '';
    if (movie.isSeries) {
      const yr = movie.releaseInfo || movie.yearText || (movie.year ? String(movie.year) : '');
      const sCount = getMovieSeasonCount(movie);
      const seasonLbl = sCount > 0 && i18n && i18n.formatCount ? i18n.formatCount(sCount, 'season') : '';
      const parts = [yr, seasonLbl, genresStr].filter(Boolean);
      if (parts.length > 0) return parts.join(' · ');
    } else if (settings.lang === 'ru' && genresStr) {
      const yr = movie.releaseInfo || movie.yearText || (movie.year ? String(movie.year) : '');
      const rt = movie.runtime ? String(movie.runtime) : (movie.runtimeMin ? (movie.runtimeMin + ' мин') : '');
      const parts = [yr, rt, genresStr].filter(Boolean);
      if (parts.length > 0) return parts.join(' · ');
    }
    return movie.meta || '';
  }

  function safeCssBgUrl(rawUrl) {
    const u = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(u)) return '';
    return u.replace(/["'\\()\r\n]/g, '');
  }

  function renderMovieHeader() {
    if (!currentMovie) return;
    const isRu = settings.lang === 'ru';
    const primaryTitle = isRu
      ? (currentMovie.ruTitle || currentMovie.title || 'Movie')
      : (currentMovie.enTitle || currentMovie.title || 'Movie');
    const secondaryTitle = isRu
      ? ((currentMovie.enTitle && currentMovie.enTitle !== primaryTitle) ? currentMovie.enTitle : '')
      : ((currentMovie.origTitle && currentMovie.origTitle !== primaryTitle && !/[а-яё]/i.test(currentMovie.origTitle)) ? currentMovie.origTitle : '');

    els.detailTitle.textContent = primaryTitle;
    els.detailOrigTitle.textContent = secondaryTitle;
    els.detailOrigTitle.hidden = !secondaryTitle;
    els.detailRating.textContent = currentMovie.rating || '';
    els.detailRating.hidden = !currentMovie.rating;
    els.detailMeta.textContent = formatDetailMetaLine(currentMovie);
    els.detailDesc.textContent = currentMovie.description || '';
    els.detailDesc.hidden = !currentMovie.description;

    // Inline Netflix-style Starring & Director summary right below synopsis
    els.detailCreditsInline.textContent = '';
    const hasCast = currentMovie.castList && currentMovie.castList.length > 0;
    const hasDir = currentMovie.directors && currentMovie.directors.length > 0;
    if (hasCast || hasDir) {
      if (hasCast) {
        const line = document.createElement('div');
        const lbl = document.createElement('strong');
        lbl.textContent = t('starring');
        line.appendChild(lbl);
        line.appendChild(document.createTextNode(currentMovie.castList.slice(0, 4).join(', ')));
        els.detailCreditsInline.appendChild(line);
      }
      if (hasDir) {
        const line = document.createElement('div');
        const lbl = document.createElement('strong');
        lbl.textContent = t('director');
        line.appendChild(lbl);
        line.appendChild(document.createTextNode(currentMovie.directors.join(', ')));
        els.detailCreditsInline.appendChild(line);
      }
      els.detailCreditsInline.hidden = false;
    } else {
      els.detailCreditsInline.hidden = true;
    }

    // Awards ribbon (in Details tab)
    if (currentMovie.awards) {
      els.detailAwards.textContent = currentMovie.awards;
      els.detailAwards.hidden = false;
    } else {
      els.detailAwards.hidden = true;
    }

    // Netflix Icon-over-Label Action Bar states
    const saved = isInWatchlist(currentMovie);
    els.detailWatchlistLabel.textContent = saved ? t('inMyList') : t('myList');
    els.detailWatchlistBtn.classList.toggle('is-active', saved);
    els.detailWatchlistSvg.textContent = '';
    const wlPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    wlPath.setAttribute('d', saved ? 'M20 6 9 17l-5-5' : 'M12 5v14M5 12h14');
    els.detailWatchlistSvg.appendChild(wlPath);

    const myRate = getPersonalRating(getTitleKey(currentMovie), currentMovie);
    els.detailRateLabel.textContent = myRate ? ('★ ' + myRate.score) : t('rate');
    els.detailRateBtn.classList.toggle('is-active', Boolean(myRate));
    if (myRate && myRate.note) {
      els.detailMyNote.textContent = t('myNotePrefix') + myRate.note;
      els.detailMyNote.hidden = false;
    } else {
      els.detailMyNote.hidden = true;
    }

    els.detailTrailerBtn.hidden = !currentMovie.trailerId;

    // Rich facts grid in Details tab (clickable Director/Writer/Cast chips + Country, Budget, Box Office)
    const facts = [];
    if (currentMovie.directors && currentMovie.directors.length) {
      facts.push({ label: t('factDirector'), people: currentMovie.directors, wide: false });
    } else if (currentMovie.director) {
      facts.push({ label: t('factDirector'), value: currentMovie.director, wide: false });
    }
    if (currentMovie.country) facts.push({ label: t('factCountry'), value: currentMovie.country, wide: false });
    if (currentMovie.budget) facts.push({ label: t('factBudget'), value: currentMovie.budget, wide: false });
    if (currentMovie.revenue) facts.push({ label: t('factBoxOffice'), value: currentMovie.revenue, wide: false });
    if (currentMovie.writers && currentMovie.writers.length && currentMovie.writer !== currentMovie.director) {
      facts.push({ label: t('factWriter'), people: currentMovie.writers, wide: true });
    }
    if (currentMovie.castList && currentMovie.castList.length) {
      facts.push({ label: t('factCast'), people: currentMovie.castList, wide: true });
    } else if (currentMovie.cast) {
      facts.push({ label: t('factCast'), value: currentMovie.cast, wide: true });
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

    // 16:9 Widescreen Backdrop
    const bg = currentMovie.backdropUrl || currentMovie.posterUrl;
    if (bg) {
      const safeBg = safeCssBgUrl(bg);
      els.detailBackdrop.style.backgroundImage = safeBg ? ('url("' + safeBg + '")') : 'none';
    } else {
      els.detailBackdrop.style.backgroundImage = 'none';
    }
  }

  function renderMovieControls() {
    if (!currentMovie) return;
    let visiblePills = 0;

    // Quality pill
    if (currentMovie.streams.length > 0) {
      const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
      els.qualityPickerBtn.hidden = false;
      els.qualityPickerBtn.textContent = chosen.quality + (currentMovie.streams.length > 1 ? ' ▾' : '');
      els.qualityPickerBtn.disabled = currentMovie.streams.length <= 1;
      visiblePills++;

      const qNum = parseInt(chosen.quality, 10) || 0;
      els.detailHdBadge.textContent = qNum >= 1080 ? 'HD' : chosen.quality;
      els.detailHdBadge.hidden = false;
    } else {
      els.qualityPickerBtn.hidden = true;
      els.detailHdBadge.hidden = true;
    }

    // Audio picker pill (standardized Language (Studio), merged across HDRezka & KinoGo)
    const unifiedAudio = currentMovie.streams.length > 0 ? getUnifiedAudioOptions(currentMovie) : [];
    if (unifiedAudio.length > 1) {
      const tr = getSelectedTranslator();
      els.audioPickerBtn.hidden = false;
      els.audioPickerBtn.textContent = (tr ? imdb.formatAudioTrackName(tr.name, settings.lang) : t('audioLbl')) + ' ▾';
      visiblePills++;
    } else {
      els.audioPickerBtn.hidden = true;
    }

    // Subtitles picker pill
    if (currentMovie.streams.length > 0 || currentMovie.subtitles.length > 0) {
      els.subPickerBtn.hidden = false;
      const sub = currentMovie.selectedSubtitleIndex >= 0
        ? currentMovie.subtitles[currentMovie.selectedSubtitleIndex] : null;
      const off = currentMovie.subtitleOffsetMs ? (' ' + formatSubOffset(currentMovie.subtitleOffsetMs)) : '';
      els.subPickerBtn.textContent = t('subLbl') + ': ' + (sub ? (sub.label + off) : t('off')) + ' ▾';
      els.detailCcBadge.hidden = currentMovie.subtitles.length === 0;
      visiblePills++;
    } else {
      els.subPickerBtn.hidden = true;
      els.detailCcBadge.hidden = true;
    }

    // Series season & episode picker pills
    if (currentMovie.isSeries && (currentMovie.seasons.length > 0 || currentMovie.episodes.length > 0)) {
      const sObj = currentMovie.seasons.find(s => String(s.id) === String(currentMovie.selectedSeason));
      const eps = getEpisodesForSeason(currentMovie.selectedSeason);
      if (currentMovie.seasons.length > 0) {
        els.seasonPickerBtn.hidden = false;
        els.seasonPickerBtn.textContent = (sObj ? sObj.name : t('seasonN', { n: currentMovie.selectedSeason })) + ' ▾';
        visiblePills++;
      } else {
        els.seasonPickerBtn.hidden = true;
      }
      if (eps.length > 0) {
        els.episodePickerBtn.hidden = false;
        els.episodePickerBtn.textContent = t('epShort', { n: currentMovie.selectedEpisode }) + ' ▾';
        visiblePills++;
      } else {
        els.episodePickerBtn.hidden = true;
      }
    } else {
      els.seasonPickerBtn.hidden = true;
      els.episodePickerBtn.hidden = true;
    }

    // Source switcher removed from Details: auto-failover and unified Audio handle sources invisibly.
    if (els.mirrorSwitchBtn) {
      els.mirrorSwitchBtn.hidden = true;
    }

    els.detailStreamBar.hidden = visiblePills === 0;

    if (currentMovie.isLoadingStreams) {
      els.detailPlayLabel.textContent = t('play');
      els.detailPlayBtn.disabled = false;
      els.detailDownloadBtn.disabled = true;
      els.detailStatus.hidden = true;
    } else if (currentMovie.streams.length > 0) {
      const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
      const tvConnected = Boolean(lastCastState.connected);
      const tvName = lastCastState.deviceName || 'TV';
      const savedSec = getSavedResumeSec(getCurrentMediaKey());
      const epPrefix = currentMovie.isSeries && currentMovie.selectedSeason && currentMovie.selectedEpisode
        ? ('S' + currentMovie.selectedSeason + ':E' + currentMovie.selectedEpisode + ' · ')
        : '';
      const verb = savedSec > 5 ? t('resumeAt', { time: catalog.formatTime(savedSec) }) : t('play');
      els.detailPlayLabel.textContent = tvConnected
        ? t('resumeOnTv', { verb: verb, tv: tvName })
        : (epPrefix + verb);
      els.detailPlayBtn.disabled = false;
      els.detailDownloadBtn.disabled = currentMovie.provider === 'kinogo';
      if (tvConnected) {
        els.detailStatus.hidden = false;
        els.detailStatus.textContent = t('castingTo', { tv: tvName, q: chosen.quality });
      } else if (currentMovie.stubNotice) {
        els.detailStatus.hidden = false;
        els.detailStatus.textContent = currentMovie.stubNotice;
      } else {
        els.detailStatus.hidden = true;
      }
    } else {
      const playWasFocused = isTvMode && els.detailPlayBtn.classList.contains('tv-focus');
      els.detailPlayLabel.textContent = currentMovie.camripOnly ? t('notOutInHdYet') : t('streamUnavailable');
      els.detailPlayBtn.disabled = true;
      els.detailDownloadBtn.disabled = true;
      els.detailStatus.hidden = false;
      els.detailStatus.textContent = getUnavailableStreamMessage(currentMovie);
      if (playWasFocused && window.TvNav) {
        window.TvNav.focusElement(els.detailWatchlistBtn || els.detailBackBtn);
      }
    }
  }

  function getUnavailableStreamMessage(movieRef) {
    if (movieRef && movieRef.camripOnly) return t('camripOnlyMsg');
    if (movieRef && movieRef._kinogoFailReason === 'blocked') return t('streamRegionBlocked');
    if (movieRef && movieRef._kinogoFailReason === 'network') {
      return t('streamNetworkBlocked', { detail: movieRef._kinogoFailDetail || 'network error' });
    }
    if (isWebMode) return t('noDirectStreamWeb');
    return t('noDirectStream');
  }

  function buildDisplayTitle() {
    if (!currentMovie) return 'Movie';
    if (currentMovie.isSeries && currentMovie.selectedSeason && currentMovie.selectedEpisode) {
      return currentMovie.title + ' · S' + currentMovie.selectedSeason + 'E' + currentMovie.selectedEpisode;
    }
    return currentMovie.title;
  }

  function resolveStartSec(mKey, resumeSec, opts) {
    if (opts && opts.forceStartOver) return 0;
    if (opts && opts.exactResume && typeof resumeSec === 'number') return Math.max(0, resumeSec);
    if (typeof resumeSec === 'number' && resumeSec > 3) return resumeSec;
    return getSavedResumeSec(mKey, currentMovie);
  }

  function castCurrentMovie(resumeSec, opts) {
    if (!currentMovie) return;
    if (trySmartOfflinePlay('tv')) return;
    if (currentMovie.streams.length === 0) return;
    currentMovie._castingOffline = false;
    castMovie = currentMovie;
    lastTvAutoNextKey = '';
    const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
    // Remember exactly what the TV was given, so later state updates match this title even after
    // the stream list is refreshed (rezka links are signed and change on every fetch).
    currentMovie._castStreamUrls = [chosen.url, chosen.mp4Url || ''].filter(Boolean);
    const tr = getSelectedTranslator();
    const displayTitle = buildDisplayTitle();
    const mKey = getCurrentMediaKey();
    const startSec = resolveStartSec(mKey, resumeSec, opts);
    const subParts = [chosen.quality];
    if (tr && tr.name && tr.name !== 'Default') subParts.push(tr.name);
    const subtitleLine = subParts.join(' · ');

    const castUrl = (currentMovie.provider === 'kinogo' && chosen.hlsUrl) ? chosen.hlsUrl : chosen.url;
    const castFallback = currentMovie.provider === 'kinogo' ? '' : (chosen.mp4Url || '');
    const castMime = (currentMovie.provider === 'kinogo' && chosen.hlsUrl) ? 'application/vnd.apple.mpegurl' : chosen.mimeType;
    const streamRef = currentMovie.streamReferer || currentMovie.url;

    window.__recordWatch({
      mediaKey: mKey,
      imdbId: currentMovie.imdbId || '',
      title: displayTitle,
      pageUrl: currentMovie.url,
      streamUrl: castUrl,
      posterUrl: currentMovie.posterUrl,
      quality: chosen.quality,
      referer: streamRef,
      mimeType: castMime,
      isSeries: Boolean(currentMovie.isSeries),
      season: currentMovie.selectedSeason || '',
      episode: currentMovie.selectedEpisode || '',
      translatorId: currentMovie.selectedTranslatorId || ''
    });

    if (native && native.castWithSubtitlesV2) {
      if (native.setNextCastDuration) {
        native.setNextCastDuration(Number(chosen.durationSec) || 0);
      }
      native.castWithSubtitlesV2(
        castUrl, castFallback, displayTitle, subtitleLine, currentMovie.posterUrl || '',
        castMime, streamRef,
        JSON.stringify(currentMovie.subtitles || []),
        currentMovie.selectedSubtitleIndex,
        Number(currentMovie.subtitleOffsetMs) || 0,
        Number(startSec) || 0,
        hasNextEpisode()
      );
      syncRemoteMovieControls();
      switchTab('remote');
    } else if (native && native.castWithSubtitlesFull) {
      native.castWithSubtitlesFull(
        castUrl, displayTitle, subtitleLine, currentMovie.posterUrl || '',
        castMime, streamRef,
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
        castUrl, displayTitle, subtitleLine, currentMovie.posterUrl || '',
        castMime, streamRef,
        JSON.stringify(currentMovie.subtitles || []),
        currentMovie.selectedSubtitleIndex,
        Number(startSec) || 0
      );
      syncRemoteMovieControls();
      switchTab('remote');
    }
  }

  function launchCurrentMovieOnPhone(resumeSec, opts) {
    if (!currentMovie) return;
    if (liveState) liveState.activeChannel = null;
    if (trySmartOfflinePlay('phone')) return;
    if (currentMovie.streams.length === 0) return;
    const chosen = currentMovie.streams[currentMovie.selectedQualityIndex] || currentMovie.streams[0];
    const displayTitle = buildDisplayTitle();
    const mKey = getCurrentMediaKey();
    const startSec = resolveStartSec(mKey, resumeSec, opts);
    const hasPrev = Boolean(getAdjacentEpisode(currentMovie, -1));
    const hasNext = Boolean(getAdjacentEpisode(currentMovie, 1));
    const streamRef = currentMovie.streamReferer || currentMovie.url;

    window.__recordWatch({
      mediaKey: mKey,
      imdbId: currentMovie.imdbId || '',
      title: displayTitle,
      pageUrl: currentMovie.url,
      streamUrl: chosen.url,
      posterUrl: currentMovie.posterUrl,
      quality: chosen.quality,
      referer: streamRef,
      mimeType: chosen.mimeType,
      isSeries: Boolean(currentMovie.isSeries),
      season: currentMovie.selectedSeason || '',
      episode: currentMovie.selectedEpisode || '',
      translatorId: currentMovie.selectedTranslatorId || ''
    });

    if (native && native.playOnPhoneV5) {
      native.playOnPhoneV5(
        chosen.url,
        chosen.mp4Url || '',
        displayTitle,
        streamRef,
        Number(startSec) || 0,
        JSON.stringify(currentMovie.streams.map(s => s.quality)),
        JSON.stringify(currentMovie.streams.map(s => ({ quality: s.quality, url: s.url, mp4Url: s.mp4Url || '' }))),
        currentMovie.selectedQualityIndex,
        JSON.stringify(getUnifiedAudioOptions(currentMovie).map(o => ({ id: o.value, name: o.label }))),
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
        Boolean(settings.autoNext),
        String(settings.lang || 'en'),
        String(currentMovie.posterUrl || '')
      );
    } else if (native && native.playOnPhoneV4) {
      native.playOnPhoneV4(
        chosen.url,
        chosen.mp4Url || '',
        displayTitle,
        currentMovie.url,
        Number(startSec) || 0,
        JSON.stringify(currentMovie.streams.map(s => s.quality)),
        JSON.stringify(currentMovie.streams.map(s => ({ quality: s.quality, url: s.url, mp4Url: s.mp4Url || '' }))),
        currentMovie.selectedQualityIndex,
        JSON.stringify(getUnifiedAudioOptions(currentMovie).map(o => ({ id: o.value, name: o.label }))),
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
        Boolean(settings.autoNext),
        String(settings.lang || 'en')
      );
    } else if (native && native.playOnPhoneV3) {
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
    if (target === 'tv') adoptCastMovieAsCurrent();
    if (!currentMovie || !currentMovie.isSeries) return;
    const adj = getAdjacentEpisode(currentMovie, delta);
    if (!adj) return;
    currentMovie.selectedSeason = adj.season;
    currentMovie.selectedEpisode = adj.episode;
    renderMovieHeader();
    if (adj.crossSeason) renderRichEpisodesList();
    showToast(t('toastLoadingTitle', { title: adj.name || ('S' + adj.season + 'E' + adj.episode) }));
    refreshStreamsForSelection(target === 'phone' ? 'phoneFresh' : 'castFresh');
  }

  function syncRemoteMovieControls() {
    const rm = getRemoteMovie();
    const hasMovie = Boolean(rm && rm.streams.length > 0);
    const hasSeries = Boolean(
      rm
      && rm.isSeries
      && (rm.seasons.length > 0 || rm.episodes.length > 0)
    );
    const hasTracks = Array.isArray(lastCastState.tracks) && lastCastState.tracks.length > 0;

    // Series season & episode bar (stays visible even while refreshing streams)
    if (hasSeries) {
      const eps = getEpisodesForSeasonOf(rm, rm.selectedSeason);
      const curIdx = eps.findIndex(e => String(e.episode) === String(rm.selectedEpisode));
      const hasMultiSeasons = rm.seasons.length > 1;
      els.remoteEpisodeRow.hidden = eps.length === 0 && !hasMultiSeasons;
      els.btnPrevEpisode.disabled = curIdx < 0 || !getAdjacentEpisode(rm, -1);
      els.btnNextEpisode.disabled = curIdx < 0 || !getAdjacentEpisode(rm, 1);
      if (els.btnRemoteSeasonPicker) {
        els.btnRemoteSeasonPicker.hidden = !hasMultiSeasons;
        els.btnRemoteSeasonPicker.textContent = 'S' + (rm.selectedSeason || '1') + ' ▾';
      }
      els.btnRemoteEpisodePicker.textContent = hasMultiSeasons
        ? ('E' + (rm.selectedEpisode || '1') + ' ▾')
        : ('S' + (rm.selectedSeason || '1') + ' · E' + (rm.selectedEpisode || '1') + ' ▾');
    } else {
      els.remoteEpisodeRow.hidden = true;
    }

    // Quality / Audio / Subtitles option pills on Remote
    let anyOpt = false;
    if (hasMovie && rm.streams.length > 1) {
      els.remoteQualityBtn.hidden = false;
      els.remoteQualityVal.textContent = (rm.streams[rm.selectedQualityIndex] || rm.streams[0]).quality;
      anyOpt = true;
    } else {
      els.remoteQualityBtn.hidden = true;
    }

    if (hasMovie && getUnifiedAudioOptions(rm).length > 1) {
      const tr = getSelectedTranslatorFor(rm);
      els.remoteAudioBtn.hidden = false;
      els.remoteAudioVal.textContent = tr ? imdb.formatAudioTrackName(tr.name, settings.lang) : t('audioDefaultShort');
      anyOpt = true;
    } else {
      els.remoteAudioBtn.hidden = true;
    }

    if (hasTracks || hasMovie) {
      els.remoteSubBtn.hidden = false;
      let activeLabel = t('off');
      if (hasTracks) {
        if (lastCastState.activeTrackId > 0) {
          const found = lastCastState.tracks.find(tr => Number(tr.id) === Number(lastCastState.activeTrackId));
          if (found) activeLabel = found.name;
        }
      } else if (hasMovie && rm.selectedSubtitleIndex >= 0 && rm.subtitles[rm.selectedSubtitleIndex]) {
        activeLabel = rm.subtitles[rm.selectedSubtitleIndex].label;
      }
      if (hasMovie && rm.subtitleOffsetMs && activeLabel !== t('off')) {
        activeLabel += ' (' + formatSubOffset(rm.subtitleOffsetMs) + ')';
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
    scope: 'movies', // 'movies' | 'series' | 'watchlist' | 'collection'
    collectionKey: '', // '' | 'forYou' | 'oscar' | 'miniseries' | 'world' | 'classics' | 'recent' | 'bottom'
    collection: '', // '' | 'watchlist' | 'forYou' | 'oscar' | 'miniseries' | 'world' | 'bottom'
    query: '',
    person: '', // set while a special list (filmography, My Ratings) is shown
    runtime: '', // '' | 'short' | 'mid' | 'long'
    type: 'movie',
    sort: 'popular',
    minRating: '',
    genre: '',
    year: '',
    page: 1
  };
  let displayedItems = [];
  let featuredItem = null;
  let forYouItems = [];
  let lastForYouProfile = null;
  let lastSearchItems = [];
  let forYouSeq = 0;

  function setSliderFill(slider) {
    if (!slider) return;
    const min = Number(slider.min) || 0;
    const max = Number(slider.max) || 100;
    const val = Number(slider.value) || 0;
    const pct = max > min ? Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100)) : 0;
    slider.style.setProperty('--pct', pct.toFixed(1) + '%');
  }

  const sessionHeroPicks = new Map();

  function buildHeroItemFromContinue(hit) {
    const item = hit.item || {};
    const cleanTitle = String(item.title || 'Movie').replace(/\s*·\s*S\d+E\d+$/i, '').trim();
    const wasStub = Number(hit.durationSec) > 0 && Number(hit.durationSec) <= 125;
    let backdropUrl = item.backdropUrl || '';
    let posterUrl = item.posterUrl || '';
    const matchPool = [].concat(
      Array.isArray(displayedItems) ? displayedItems : [],
      Array.isArray(cachedDefaultPopular) ? cachedDefaultPopular : []
    );
    const metaHit = matchPool.find(x => x && (
      (item.imdbId && x.imdbId === item.imdbId)
      || (cleanTitle && String(x.title || '').toLowerCase() === cleanTitle.toLowerCase())
    ));
    if (metaHit) {
      if (!backdropUrl && metaHit.backdropUrl) backdropUrl = metaHit.backdropUrl;
      if (!posterUrl && metaHit.posterUrl) posterUrl = metaHit.posterUrl;
    }
    const mKey = item.mediaKey || item.pageUrl || item.streamUrl || '';
    return {
      imdbId: item.imdbId || '',
      title: cleanTitle || item.title || 'Movie',
      url: item.pageUrl || '',
      posterUrl,
      backdropUrl,
      type: hit.isSeries ? 'series' : 'movie',
      isSeries: hit.isSeries,
      kind: hit.isSeries ? 'Series' : 'Movie',
      savedSeason: item.season || '',
      savedEpisode: item.episode || '',
      savedTranslatorId: wasStub ? '' : (item.translatorId || ''),
      resumeSec: wasStub ? 0 : hit.positionSec,
      _continueHero: {
        positionSec: wasStub ? 0 : hit.positionSec,
        durationSec: hit.durationSec,
        upNext: Boolean(hit.upNext),
        season: item.season || '',
        episode: item.episode || '',
        streamUrl: item.streamUrl || '',
        quality: item.quality || '',
        mimeType: item.mimeType || 'application/x-mpegurl',
        referer: item.referer || '',
        mediaKey: mKey
      }
    };
  }

  function renderFeaturedHero(items) {
    if (!els.featuredHero) return;
    if (queryState.query || queryState.person || queryState.scope === 'watchlist') {
      featuredItem = null;
      els.featuredHero.hidden = true;
      return;
    }
    let pick = null;
    if (Array.isArray(items) && items.length === 1) {
      // Explicit preview (e.g. TV remote focusing a specific poster)
      pick = items[0];
    } else if ((isDefaultHomeView() || isDefaultSeriesView()) && store && store.pickContinueHeroItem) {
      let progressMap = {};
      if (native && native.getAllSavedProgressJson) {
        try { progressMap = JSON.parse(native.getAllSavedProgressJson() || '{}'); } catch (_) {}
      }
      const contHit = store.pickContinueHeroItem(loadContinueList(), progressMap, {
        seriesOnly: isDefaultSeriesView()
      });
      if (contHit) {
        pick = buildHeroItemFromContinue(contHit);
      }
    }
    if (!pick) {
      if (!Array.isArray(items) || items.length === 0) {
        featuredItem = null;
        els.featuredHero.hidden = true;
        return;
      }
      const scopeKey = [queryState.scope, queryState.collectionKey, queryState.genre, queryState.year].join('|');
      // When Personal ML sync is active on default Home/TV Shows, feature from top 12 unwatched ML picks.
      const onDefaultTab = isDefaultHomeView() || isDefaultSeriesView();
      const mlHeroSource = (onDefaultTab && getActiveMlData())
        ? getMlItemsForCurrentLibrary(isDefaultSeriesView() ? 'series' : 'movie')
            .filter(x => x && x.imdbId && (x.posterUrl || x.backdropUrl))
            .slice(0, 12)
        : [];
      const candidateItems = mlHeroSource.length > 0 ? mlHeroSource : items;
      const rememberedId = sessionHeroPicks.get(scopeKey);
      if (rememberedId) {
        pick = candidateItems.find(x => x && (x.imdbId === rememberedId || getTitleKey(x) === rememberedId)) || null;
      }
      if (!pick) {
        const withArt = candidateItems.filter(x => x && x.imdbId && (x.posterUrl || x.backdropUrl));
        const topPool = withArt.slice(0, 18);
        const unwatchedPool = topPool.filter(x => !isItemWatched(x));
        const pool = unwatchedPool.length > 0 ? unwatchedPool : (topPool.length > 0 ? topPool : candidateItems);
        pick = pool[Math.floor(Math.random() * pool.length)] || candidateItems[0];
        if (pick) sessionHeroPicks.set(scopeKey, pick.imdbId || getTitleKey(pick));
      }
    }
    if (!pick) {
      featuredItem = null;
      els.featuredHero.hidden = true;
      return;
    }
    featuredItem = pick;
    // TV & tablets/desktops use 16:9 HD widescreen backdrop; Phone uses HD large portrait poster
    const tvModeNow = document.body && document.body.classList.contains('is-tv');
    const wideHero = tvModeNow || window.innerWidth >= 720;
    const upgradeUrl = (u, kind) => {
      const s = String(u || '').trim();
      if (!s) return '';
      if (kind === 'bg') {
        if (tvModeNow) {
          return s.replace(/\/background\/(small|large)\//i, '/background/medium/')
            .replace(/_V1_[^.]*\./i, '_V1_UX960_.');
        }
        return s.replace(/\/background\/(small|medium)\//i, '/background/large/')
          .replace(/_V1_[^.]*\./i, '_V1_UX1600_.');
      }
      return s.replace(/\/poster\/(small|medium)\//i, '/poster/large/')
        .replace(/_V1_[^.]*\./i, '_V1_UX1000_.');
    };
    const hdBg = pick.imdbId
      ? ('https://images.metahub.space/background/' + (tvModeNow ? 'medium/' : 'large/') + pick.imdbId + '/img')
      : upgradeUrl(pick.backdropUrl, 'bg');
    const hdPoster = pick.imdbId
      ? ('https://images.metahub.space/poster/' + (tvModeNow ? 'medium/' : 'large/') + pick.imdbId + '/img')
      : upgradeUrl(pick.posterUrl, 'poster');
    const heroImg = wideHero
      ? (upgradeUrl(pick.backdropUrl, 'bg') || hdBg || hdPoster || '')
      : (hdPoster || upgradeUrl(pick.posterUrl, 'poster') || hdBg || '');
    els.featuredBackdrop.decoding = 'async';
    els.featuredBackdrop.src = heroImg;
    const fallbackImg = wideHero
      ? (hdPoster && hdPoster !== heroImg ? hdPoster : (pick.posterUrl || ''))
      : ((pick.posterUrl && pick.posterUrl !== heroImg)
        ? pick.posterUrl
        : (hdBg && hdBg !== heroImg ? hdBg : ''));
    els.featuredBackdrop.onerror = fallbackImg ? () => {
      els.featuredBackdrop.onerror = null;
      els.featuredBackdrop.src = fallbackImg;
    } : null;

    if (pick._continueHero) {
      const ch = pick._continueHero;
      els.featuredRating.classList.remove('nf-badge--imdb');
      els.featuredRating.classList.add('nf-badge--continue');
      els.featuredRating.textContent = t('continueWatching');
      const metaParts = [];
      if (ch.upNext && ch.season && ch.episode) {
        metaParts.push(t('upNextLabel', { ep: 'S' + ch.season + 'E' + ch.episode }));
      } else {
        if (pick.isSeries && ch.season && ch.episode) {
          metaParts.push('S' + ch.season + 'E' + ch.episode);
        }
        if (ch.positionSec > 5 && ch.durationSec > 0) {
          metaParts.push(catalog.formatTime(ch.positionSec) + ' / ' + catalog.formatTime(ch.durationSec));
        } else if (ch.positionSec > 5) {
          metaParts.push(catalog.formatTime(ch.positionSec));
        }
      }
      els.featuredMeta.textContent = metaParts.join(' · ');
      if (els.featuredPlayLabel) els.featuredPlayLabel.textContent = t('resume');
      if (els.featuredProgress && els.featuredProgressFill) {
        const pct = ch.durationSec > 0
          ? Math.min(100, Math.max(4, Math.round((ch.positionSec / ch.durationSec) * 100)))
          : (ch.positionSec > 5 ? 18 : 0);
        if (pct > 0 && !(ch.upNext && ch.positionSec === 0)) {
          els.featuredProgressFill.style.width = pct + '%';
          els.featuredProgress.hidden = false;
        } else {
          els.featuredProgress.hidden = true;
        }
      }
    } else {
      els.featuredRating.classList.remove('nf-badge--continue');
      els.featuredRating.classList.add('nf-badge--imdb');
      els.featuredRating.textContent = pick.ratingText ? ('IMDb ★ ' + pick.ratingText) : (pick.kind || 'Movie');
      els.featuredMeta.textContent = [pick.yearText, Array.isArray(pick.genres) ? pick.genres.slice(0, 3).map(g => i18n ? i18n.translateGenre(g, g) : g).join(' · ') : ''].filter(Boolean).join(' · ');
      if (els.featuredPlayLabel) els.featuredPlayLabel.textContent = t('play');
      if (els.featuredProgress) els.featuredProgress.hidden = true;
    }

    els.featuredTitle.textContent = pick.title;
    const saved = isInWatchlist(pick);
    els.featuredSaveBtn.textContent = saved ? t('myListSaved') : t('myListAdd');
    els.featuredHero.hidden = false;
  }

  // Collections — personalized "Picked for You" + curated IMDb collections
  const COLLECTION_CONFIGS = {
    forYou: { i18nKey: 'col_forYou', shortKey: 'col_forYou_short', collection: 'forYou', type: '', sort: 'popular', minRating: '', genre: '', year: '' },
    oscar: { i18nKey: 'col_oscar', shortKey: 'col_oscar_short', collection: 'oscar', type: 'movie', sort: 'rating', minRating: '', genre: '', year: '' },
    miniseries: { i18nKey: 'col_miniseries', shortKey: 'col_miniseries_short', collection: 'miniseries', type: 'series', sort: 'rating', minRating: '', genre: '', year: '' },
    world: { i18nKey: 'col_world', shortKey: 'col_world_short', collection: 'world', type: 'movie', sort: 'rating', minRating: '', genre: '', year: '' },
    recent: { i18nKey: 'col_recent', shortKey: 'col_recent_short', collection: '', type: 'movie', sort: 'rating', minRating: '7.5', genre: '', year: 'recent2' },
    classics: { i18nKey: 'col_classics', shortKey: 'col_classics_short', collection: '', type: 'movie', sort: 'rating', minRating: '8.0', genre: '', year: 'classic' },
    bottom: { i18nKey: 'col_bottom', shortKey: 'col_bottom_short', collection: 'bottom', type: 'movie', sort: 'popular', minRating: '', genre: '', year: '' }
  };

  function selectScope(scope) {
    queryState.scope = scope;
    queryState.runtime = '';
    queryState.collectionKey = '';
    queryState.query = '';
    queryState.genre = '';
    queryState.year = '';
    if (scope === 'watchlist') {
      queryState.collection = 'watchlist';
      queryState.type = '';
      queryState.minRating = '';
      queryState.sort = 'popular';
    } else if (scope === 'kids') {
      queryState.collection = '';
      queryState.type = '';
      queryState.minRating = '';
      queryState.sort = 'popular';
    } else if (scope === 'series') {
      queryState.collection = '';
      queryState.type = 'series';
      queryState.minRating = '';
      queryState.sort = 'popular';
    } else {
      queryState.scope = 'movies';
      queryState.collection = '';
      queryState.type = 'movie';
      queryState.minRating = '';
      queryState.sort = 'popular';
    }
    syncTvSidebarState();
    runImdbQuery(false);
  }

  function selectCollection(key) {
    const cfg = COLLECTION_CONFIGS[key];
    if (!cfg) return;
    queryState.scope = 'collection';
    queryState.runtime = '';
    queryState.collectionKey = key;
    queryState.collection = cfg.collection;
    queryState.query = '';
    queryState.type = cfg.type;
    queryState.sort = cfg.sort;
    queryState.minRating = cfg.minRating;
    queryState.genre = cfg.genre;
    queryState.year = cfg.year;
    if (activeTab !== 'find') switchTab('find');
    runImdbQuery(false);
  }

  function isSeriesItem(item) {
    if (!item) return false;
    if (item.type === 'series' || item.isSeries === true || item.kind === 'Series') return true;
    if (item.season || item.episode || /#S\d+E\d+$/i.test(String(item.mediaKey || ''))) return true;
    return false;
  }

  function isDefaultHomeView() {
    return queryState.scope === 'movies'
      && !queryState.person
      && !queryState.runtime
      && !queryState.query
      && !queryState.genre
      && !queryState.year
      && !queryState.minRating
      && queryState.sort === 'popular';
  }

  function isDefaultSeriesView() {
    return queryState.scope === 'series'
      && !queryState.person
      && !queryState.runtime
      && !queryState.query
      && !queryState.genre
      && !queryState.year
      && !queryState.minRating
      && queryState.sort === 'popular';
  }

  function isDefaultKidsView() {
    return queryState.scope === 'kids'
      && !queryState.person
      && !queryState.runtime
      && !queryState.query
      && !queryState.genre
      && !queryState.year
      && !queryState.minRating
      && queryState.sort === 'popular';
  }

  function syncHideWatchedButtons() {
    const active = Boolean(settings.hideWatched);
    if (els.homeHideWatchedIconBtn) {
      els.homeHideWatchedIconBtn.setAttribute('aria-pressed', String(active));
      const label = t('hideWatchedBtn');
      els.homeHideWatchedIconBtn.textContent = label;
      els.homeHideWatchedIconBtn.setAttribute('aria-label', label);
      els.homeHideWatchedIconBtn.setAttribute('title', label);
    }
    if (els.searchHideWatchedBtn) {
      els.searchHideWatchedBtn.setAttribute('aria-pressed', String(active));
    }
    if (els.hideWatchedCheck) {
      els.hideWatchedCheck.checked = active;
    }
  }

  function toggleHideWatched() {
    const next = !settings.hideWatched;
    saveSettings(Object.assign({}, settings, { hideWatched: next }));
    syncHideWatchedButtons();
    showToast(next ? t('toastHideWatchedOn') : t('toastHideWatchedOff'));
    if (displayedItems.length > 0 && queryState.scope !== 'watchlist') {
      renderMovieCards(displayedItems);
      if (next && !queryState.query && !queryState.person && queryState.scope !== 'collection' && !els.loadMoreBtn.hidden && !isLoadingMoreCatalog && queryState.page < 3) {
        const visCount = displayedItems.filter(x => !isItemSeen(x)).length;
        if (visCount < 12) {
          queryState.page += 1;
          runImdbQuery(true);
        }
      }
    }
    renderHomeRails();
    renderForYouRail();
    if (activeTab === 'search' && lastSearchItems.length > 0) {
      renderSearchGrid(lastSearchItems);
    }
  }

  function syncFilterUI() {
    const gLabel = queryState.genre
      ? (i18n ? i18n.translateGenre(queryState.genre) : queryState.genre)
      : t('filterGenreShort');
    const yObj = imdb.YEARS.find(x => x.value === queryState.year) || imdb.YEARS[0];
    const yLabel = queryState.year
      ? (i18n ? i18n.translateYear(queryState.year, yObj.label) : yObj.label)
      : t('filterYearShort');
    const rObj = imdb.RATINGS.find(x => x.value === queryState.minRating) || imdb.RATINGS[0];
    const rLabel = queryState.minRating
      ? (i18n ? i18n.translateRating(queryState.minRating, rObj.label) : rObj.label)
      : t('filterRatingShort');
    const sObj = imdb.SORTS.find(x => x.value === queryState.sort) || imdb.SORTS[0];
    const sLabel = i18n ? i18n.translateSort(queryState.sort, sObj.label) : sObj.label;

    els.filterGenreBtn.textContent = gLabel + ' ▾';
    els.filterYearBtn.textContent = yLabel + ' ▾';
    els.filterRatingBtn.textContent = rLabel + ' ▾';
    els.filterSortBtn.textContent = sLabel + ' ▾';
    if (els.filterRuntimeBtn) {
      els.filterRuntimeBtn.textContent = (queryState.runtime ? t('runtime_' + queryState.runtime) : t('filterRuntimeShort')) + ' ▾';
      els.filterRuntimeBtn.classList.toggle('is-active', Boolean(queryState.runtime));
    }

    const defaultRating = queryState.scope === 'collection'
      ? (COLLECTION_CONFIGS[queryState.collectionKey]?.minRating || '')
      : '';
    const defaultYear = queryState.scope === 'collection'
      ? (COLLECTION_CONFIGS[queryState.collectionKey]?.year || '')
      : '';
    const defaultSort = queryState.scope === 'collection'
      ? (COLLECTION_CONFIGS[queryState.collectionKey]?.sort || 'popular')
      : 'popular';

    els.filterGenreBtn.classList.toggle('is-active', Boolean(queryState.genre));
    els.filterYearBtn.classList.toggle('is-active', Boolean(queryState.year));
    els.filterRatingBtn.classList.toggle('is-active', Boolean(queryState.minRating));
    els.filterSortBtn.classList.toggle('is-active', queryState.sort !== defaultSort);

    els.filterResetBtn.hidden = !(
      queryState.genre
      || queryState.runtime
      || queryState.year !== defaultYear
      || queryState.minRating !== defaultRating
      || queryState.sort !== defaultSort
    );

    // Row 1: Clear mutually exclusive Scope highlight
    els.homeNavPills.querySelectorAll('[data-scope]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(queryState.scope === btn.dataset.scope));
    });

    // Hide Refine row on My List so My List stays clean
    els.filtersRow.hidden = queryState.scope === 'watchlist' || Boolean(queryState.person);
    if (els.mainResultsSection) {
      els.mainResultsSection.hidden = isDefaultHomeView() || isDefaultSeriesView() || isDefaultKidsView();
    }
    syncHideWatchedButtons();
    renderMyListFiltersRow();
    renderContinueList();
    if (els.radarSection) els.radarSection.hidden = !isDefaultSeriesView() || cachedRadarCards.length === 0;
    renderForYouRail();
    renderHomeRails();
  }

  function getMlRecommendations(excludeKeys, excludeTitles, onlyType) {
    const ml = getActiveMlData();
    if (!ml) return [];
    const combined = onlyType === 'movie'
      ? (ml.movies || [])
      : (onlyType === 'series' ? (ml.series || []) : [...(ml.movies || []), ...(ml.series || [])]);
    const out = [];
    const seen = new Set();
    for (const r of combined) {
      if (!r || !r.id || !r.title) continue;
      const idLow = String(r.id).toLowerCase();
      if (seen.has(idLow)) continue;
      const norm = imdb.normalizeCinemetaItem({
        id: r.id,
        imdb_id: r.id,
        name: r.title,
        year: r.year,
        type: r.type,
        imdbRating: r.imdbRating,
        genres: r.genres,
        poster: r.poster,
        background: r.background || ''
      }, r.type);
      const tKey = getTitleKey(norm).toLowerCase();
      if (excludeKeys.has(idLow) || excludeKeys.has(tKey)) continue;
      const normTitle = mdSync && mdSync.normalizeTitle
        ? mdSync.normalizeTitle(norm.title || '')
        : String(norm.title || '').toLowerCase().replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ').trim();
      const typePipe = (norm.type === 'series' ? 'series' : 'movie') + '|';
      const typeColon = (norm.type === 'series' ? 'series' : 'movie') + ':';
      const yrStr = norm.year ? String(norm.year) : '';
      if (
        excludeTitles.has(typePipe + normTitle)
        || (yrStr && excludeTitles.has(typePipe + normTitle + ':' + yrStr))
        || excludeTitles.has(typeColon + normTitle)
        || (yrStr && excludeTitles.has(typeColon + normTitle + ':' + yrStr))
        || excludeTitles.has(normTitle)
      ) {
        continue;
      }
      norm._mlScore = Number(r.mlScore) || 0;
      norm._fromMl = true;
      seen.add(idLow);
      out.push(norm);
    }
    return out;
  }

  function getMlItemsForCurrentLibrary(onlyType) {
    if (!getActiveMlData()) return [];
    const ratingsMap = loadRatingsMap();
    const watchedMap = loadWatchedMap();
    const excludeKeys = new Set();
    for (const k of Object.keys(watchedMap || {})) excludeKeys.add(k.toLowerCase());
    for (const k of Object.keys(ratingsMap || {})) excludeKeys.add(k.toLowerCase());
    for (const k of Object.keys(loadNotInterested())) excludeKeys.add(k.toLowerCase());
    const idx = getRatingTitleIndex();
    const excludeTitles = idx.typedNameYear
      ? new Set([...idx.typedNameYear, ...idx.typedNameOnly])
      : new Set([...idx.byNameYear, ...idx.byNameOnly]);
    return getMlRecommendations(excludeKeys, excludeTitles, onlyType);
  }

  async function loadPersonalizedRecommendations() {
    const seq = ++forYouSeq;
    const ratingsMap = loadRatingsMap();
    const watchedMap = loadWatchedMap();
    const watchlist = loadWatchlist();
    const watchHistory = loadWatchHistory();
    const profile = imdb.buildTasteProfile(ratingsMap, watchedMap, watchlist, watchHistory, displayedItems);
    lastForYouProfile = profile;

    const excludeKeys = new Set();
    for (const k of Object.keys(watchedMap || {})) excludeKeys.add(k.toLowerCase());
    for (const k of Object.keys(ratingsMap || {})) excludeKeys.add(k.toLowerCase());
    for (const k of Object.keys(loadNotInterested())) excludeKeys.add(k.toLowerCase());
    const idx = getRatingTitleIndex();
    const excludeTitles = idx.typedNameYear
      ? new Set([...idx.typedNameYear, ...idx.typedNameOnly])
      : new Set([...idx.byNameYear, ...idx.byNameOnly]);

    // 0. ML-trained recommendations (offline-ready, instant first paint, strictly excludes watched/rated/not-interested)
    const mlItems = getMlRecommendations(excludeKeys, excludeTitles);
    if (mlItems.length >= 20) {
      forYouItems = mlItems;
      renderForYouRail();
      return forYouItems;
    }

    if (!profile.hasSignal && mlItems.length === 0) {
      forYouItems = [];
      renderForYouRail();
      return [];
    }

    const candidates = [...mlItems];

    // 1. Fetch YTS direct-neighbor suggestions for top 3 loved movie seeds (rated >= 8)
    // Fresh Picks: rotate through all 8-10 star favourites, not always the same top 3.
    const lovedMovieSeeds = profile.lovedSeeds.filter(s => s.type !== 'series');
    const strongSeeds = lovedMovieSeeds.filter(s => Number(s.score) >= 8);
    const movieSeeds = imdb.pickRotatingSeeds(strongSeeds.length >= 3 ? strongSeeds : lovedMovieSeeds, 3);
    const seedTasks = movieSeeds.map(async (seed) => {
      let ytsId = seed.ytsId;
      if (!ytsId && seed.imdbId) {
        const lookup = await fetchJsonSafe(imdb.buildYtsLookupByImdbUrl(seed.imdbId));
        const first = lookup && lookup.data && Array.isArray(lookup.data.movies) ? lookup.data.movies[0] : null;
        if (first && first.id) ytsId = Number(first.id) || 0;
      }
      if (!ytsId && seed.title) {
        const lookup = await fetchJsonSafe(imdb.buildYtsUrl({ query: seed.title, page: 1, sort: 'popular' }));
        const list = lookup && lookup.data && Array.isArray(lookup.data.movies) ? lookup.data.movies : [];
        const wantNorm = String(seed.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const matched = list.find((m) => {
          const yrOk = !seed.year || Math.abs((Number(m.year) || 0) - seed.year) <= 1;
          const tNorm = String(m.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
          return yrOk && (tNorm === wantNorm || tNorm.includes(wantNorm) || wantNorm.includes(tNorm));
        });
        if (matched && matched.id) ytsId = Number(matched.id) || 0;
      }
      if (!ytsId) return;
      const sugg = await fetchJsonSafe(imdb.buildYtsSuggestionsUrl(ytsId));
      if (sugg && sugg.data && Array.isArray(sugg.data.movies)) {
        for (const m of sugg.data.movies) {
          const norm = imdb.normalizeYtsMovie(m);
          if ((Number(norm.rating) || 0) < 7.0) continue;
          norm._fromSeed = { title: seed.title, score: seed.score };
          candidates.push(norm);
        }
      }
    });

    // 2. Fetch top high-rated movies & series in the user's top 3 preferred genres
    const genreTasks = profile.topGenres.slice(0, 3).map(async (genre) => {
      const ytsUrl = imdb.buildYtsUrl({ type: 'movie', genre, sort: 'rating', minRating: '7.5', page: 1 });
      const cineMovieUrls = imdb.buildCinemetaUrls({ type: 'movie', genre, sort: 'rating', page: 1 });
      const cineSeriesUrls = imdb.buildCinemetaUrls({ type: 'series', genre, sort: 'rating', page: 1 });
      const [ytsData, cineMovieData, cineSeriesData] = await Promise.all([
        fetchJsonSafe(ytsUrl),
        fetchJsonSafe(cineMovieUrls[0]),
        fetchJsonSafe(cineSeriesUrls[0])
      ]);
      if (ytsData && ytsData.data && Array.isArray(ytsData.data.movies)) {
        for (const m of ytsData.data.movies) candidates.push(imdb.normalizeYtsMovie(m));
      }
      if (cineMovieData && Array.isArray(cineMovieData.metas)) {
        for (const m of cineMovieData.metas.slice(0, 30)) candidates.push(imdb.normalizeCinemetaItem(m, 'movie'));
      }
      if (cineSeriesData && Array.isArray(cineSeriesData.metas)) {
        for (const m of cineSeriesData.metas.slice(0, 25)) candidates.push(imdb.normalizeCinemetaItem(m, 'series'));
      }
    });

    await Promise.all([...seedTasks, ...genreTasks]);
    if (seq !== forYouSeq) return forYouItems;

    // 3. Also mix in curated masterpieces so recommendations stay consistently high-caliber
    for (const colKey of ['oscar', 'world', 'miniseries', 'classics']) {
      for (const it of (imdb.CURATED_COLLECTIONS[colKey] || [])) candidates.push(it);
    }

    forYouItems = imdb.scoreRecommendations(candidates, profile, excludeKeys, excludeTitles).slice(0, 48);
    renderForYouRail();
    return forYouItems;
  }

  function attachInfiniteRail(railEl, initialItems, loadMoreFn) {
    if (!railEl) return;
    if (typeof railEl._cleanupInfinite === 'function') {
      railEl._cleanupInfinite();
    }
    railEl.textContent = '';
    const BATCH = isTvMode ? 10 : 14;
    const queue = [];
    const seen = new Set();
    const pushUnique = (arr) => {
      if (!Array.isArray(arr)) return 0;
      let added = 0;
      for (const it of arr) {
        if (!it || !it.title) continue;
        const k = (it.imdbId || getTitleKey(it) || it.title).toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push(it);
        added++;
      }
      return added;
    };
    pushUnique(initialItems);

    let rendered = 0;
    let loading = false;
    let exhausted = typeof loadMoreFn !== 'function';
    let destroyed = false;

    const appendBatch = () => {
      if (destroyed) return false;
      const end = Math.min(queue.length, rendered + BATCH);
      if (end <= rendered) return false;
      const frag = document.createDocumentFragment();
      for (let i = rendered; i < end; i++) {
        frag.appendChild(createPosterTile(queue[i], 'rail-poster'));
      }
      rendered = end;
      railEl.appendChild(frag);
      return true;
    };

    const ensureMore = async () => {
      if (destroyed) return;
      if (rendered < queue.length) {
        appendBatch();
        return;
      }
      if (loading || exhausted || typeof loadMoreFn !== 'function') return;
      loading = true;
      try {
        const more = await loadMoreFn(seen);
        if (destroyed) return;
        const added = pushUnique(more);
        if (added > 0) {
          appendBatch();
        } else {
          exhausted = true;
        }
      } catch (_) {
        exhausted = true;
      } finally {
        loading = false;
      }
    };

    const onScroll = () => {
      if (railEl.scrollLeft + railEl.clientWidth >= railEl.scrollWidth - 480) {
        ensureMore();
      }
    };
    const onFocusIn = (e) => {
      const tile = e.target && e.target.closest ? e.target.closest('.rail-poster') : null;
      if (!tile || tile.parentElement !== railEl) return;
      const idx = Array.prototype.indexOf.call(railEl.children, tile);
      if (idx >= 0 && idx >= railEl.children.length - 5) {
        ensureMore();
      }
    };

    railEl.addEventListener('scroll', onScroll, { passive: true });
    railEl.addEventListener('focusin', onFocusIn);
    railEl._cleanupInfinite = () => {
      destroyed = true;
      railEl.removeEventListener('scroll', onScroll);
      railEl.removeEventListener('focusin', onFocusIn);
      railEl._cleanupInfinite = null;
    };

    appendBatch();
  }

  function createGenreRailLoader(mediaType, genre, startPage) {
    let nextPage = startPage || 2;
    const isComics = genre === 'Comics';
    const isSciFi = genre === 'Sci-Fi';
    return async (seenKeys) => {
      const ni = loadNotInterested();
      const collected = [];
      let attempts = 0;
      while (collected.length < 14 && attempts < 3 && nextPage <= 25) {
        attempts++;
        const page = nextPage++;
        const urls = imdb.buildCinemetaUrls({ type: mediaType, genre: genre, sort: 'popular', page });
        const fetchUrls = isComics ? urls : urls.slice(0, 1);
        const responses = await Promise.all(fetchUrls.map(fetchJsonSafe));
        let rawAny = 0;
        for (const res of responses) {
          if (!res || !Array.isArray(res.metas) || res.metas.length === 0) continue;
          rawAny += res.metas.length;
          for (const m of res.metas) {
            const it = imdb.normalizeCinemetaItem(m, mediaType);
            if (!it || !it.title || it.type !== mediaType) continue;
            if (!(Number(it.rating) > 0)) continue;
            if (isComics && imdb.isComicsItem && !imdb.isComicsItem(it)) continue;
            if (isSciFi && imdb.isComicsItem && imdb.isComicsItem(it)) continue;
            if (ni[getTitleKey(it)]) continue;
            if (settings.hideWatched && isItemSeen(it)) continue;
            const k = (it.imdbId || getTitleKey(it) || it.title).toLowerCase();
            if (seenKeys && seenKeys.has(k)) continue;
            collected.push(it);
          }
        }
        if (rawAny === 0) break;
      }
      return collected;
    };
  }

  function renderForYouRail() {
    if (!els.forYouSection || !els.forYouList) return;
    const onMovies = isDefaultHomeView();
    const onSeries = isDefaultSeriesView();
    const show = (onMovies || onSeries) && forYouItems.length > 0;
    els.forYouSection.hidden = !show;
    if (!show) return;

    const ni = loadNotInterested();
    const visible = forYouItems.filter(x =>
      (onSeries ? isSeriesItem(x) : !isSeriesItem(x))
      && !ni[getTitleKey(x)]
      && !isItemSeen(x)
    );
    if (visible.length === 0) {
      els.forYouSection.hidden = true;
      return;
    }

    if (els.forYouSubtitle) {
      const hasMl = visible.some(it => it._fromMl);
      if (hasMl) {
        els.forYouSubtitle.hidden = true;
      } else if (lastForYouProfile) {
        const activeSeedTitles = [];
        for (const it of visible.slice(0, 8)) {
          if (it._fromSeed && it._fromSeed.title && !activeSeedTitles.includes(it._fromSeed.title)) {
            activeSeedTitles.push(it._fromSeed.title);
            if (activeSeedTitles.length >= 2) break;
          }
        }
        const genreNames = (lastForYouProfile.topGenres || []).slice(0, 3).map(g => i18n ? i18n.translateGenre(g, g) : g);
        if (activeSeedTitles.length > 0) {
          els.forYouSubtitle.textContent = t('forYouSubtitleSeeds', { titles: activeSeedTitles.join(' & ') });
          els.forYouSubtitle.hidden = false;
        } else if (genreNames.length > 0) {
          els.forYouSubtitle.textContent = t('forYouSubtitleGenres', { genres: genreNames.join(', ') });
          els.forYouSubtitle.hidden = false;
        } else {
          els.forYouSubtitle.hidden = true;
        }
      } else {
        els.forYouSubtitle.hidden = true;
      }
    }

    const mediaType = onSeries ? 'series' : 'movie';
    const topGenre = (lastForYouProfile && Array.isArray(lastForYouProfile.topGenres) && lastForYouProfile.topGenres[0]) || '';
    const loadMoreForYou = topGenre
      ? createGenreRailLoader(mediaType, topGenre, 2)
      : createGenreRailLoader(mediaType, '', 2);
    attachInfiniteRail(els.forYouList, visible, loadMoreForYou);
  }

  const MOVIE_GENRE_RAILS = ['Action', 'Sci-Fi', 'Comics', 'Thriller', 'Drama', 'Comedy', 'Crime', 'Horror', 'Animation'];
  const SERIES_GENRE_RAILS = ['Drama', 'Crime', 'Sci-Fi', 'Comics', 'Thriller', 'Comedy', 'Action', 'Mystery', 'Animation'];
  const genreRailCache = new Map();
  let genreRailsSeq = 0;

  function buildRailSection(titleText, items, loadMoreFn) {
    const section = document.createElement('section');
    section.className = 'nf-section';

    const head = document.createElement('div');
    head.className = 'nf-section-head';
    const h2 = document.createElement('h2');
    h2.textContent = titleText;
    head.appendChild(h2);
    section.appendChild(head);

    const rail = document.createElement('div');
    rail.className = 'nf-rail';
    attachInfiniteRail(rail, items, loadMoreFn);
    section.appendChild(rail);
    return section;
  }

  async function fetchGenreRailItems(mediaType, genre) {
    const cacheKey = mediaType + ':' + genre;
    if (genreRailCache.has(cacheKey)) return genreRailCache.get(cacheKey);
    const isComics = genre === 'Comics';
    const isSciFi = genre === 'Sci-Fi';
    const list = [];
    const seen = new Set();

    // When Personal ML sync is active, keep all matching unwatched ML picks first for infinite horizontal scroll.
    if (getActiveMlData()) {
      const wantLow = genre.toLowerCase();
      const mlPool = getMlItemsForCurrentLibrary(mediaType);
      for (const it of mlPool) {
        if (!it || !it.title || it.type !== mediaType) continue;
        if (isComics) {
          if (!imdb.isComicsItem || !imdb.isComicsItem(it)) continue;
        } else {
          if (isSciFi && imdb.isComicsItem && imdb.isComicsItem(it)) continue;
          const genres = Array.isArray(it.genres) ? it.genres : [];
          if (!genres.some(g => String(g || '').toLowerCase() === wantLow)) continue;
        }
        const k = it.imdbId || it.title;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push(it);
      }
    }

    if (list.length < 24) {
      const urls = imdb.buildCinemetaUrls({ type: mediaType, genre: genre, sort: 'popular', page: 1 });
      const fetchUrls = isComics ? urls : urls.slice(0, 1);
      const responses = await Promise.all(fetchUrls.map(fetchJsonSafe));
      for (const res of responses) {
        if (!res || !Array.isArray(res.metas)) continue;
        for (const m of res.metas) {
          const it = imdb.normalizeCinemetaItem(m, mediaType);
          if (!it || !it.title || it.type !== mediaType) continue;
          // Skip unreleased/unrated titles that have no IMDb rating yet
          if (!(Number(it.rating) > 0)) continue;
          if (isComics && imdb.isComicsItem && !imdb.isComicsItem(it)) continue;
          if (isSciFi && imdb.isComicsItem && imdb.isComicsItem(it)) continue;
          const k = it.imdbId || it.title;
          if (seen.has(k)) continue;
          seen.add(k);
          list.push(it);
        }
      }
    }
    if (list.length > 0) genreRailCache.set(cacheKey, list);
    return list;
  }

  const imdbRailCache = new Map();
  const officialChartParsedCache = new Map();

  // IMDb Top 250 / Bottom 100: rebuilt every week on GitHub. The app ships with a copy and looks for a newer one once a day.
  // A new chart shows the next time the rows are drawn, so nothing jumps while browsing.
  const IMDB_CHARTS_URL = 'https://faridvaliyev86.github.io/movie-finder/imdb_charts.json';
  const IMDB_CHARTS_KEY = 'mf_imdb_charts_v1';
  const IMDB_CHARTS_CHECKED_KEY = 'mf_imdb_charts_checked';

  function useImdbCharts(data) {
    if (!imdb.isNewerImdbChart(data, window.IMDB_OFFICIAL_CHARTS)) return false;
    window.IMDB_OFFICIAL_CHARTS = data;
    officialChartParsedCache.clear();
    if (window.__mfRatingCache && data && typeof data === 'object') {
      const lists = ['moviesTop250', 'seriesTop250', 'moviesBottom100', 'seriesBottom100'];
      for (const k of lists) {
        const arr = Array.isArray(data[k]) ? data[k] : (data.charts && Array.isArray(data.charts[k]) ? data.charts[k] : []);
        for (const it of arr) {
          if (it && it.imdbId && it.rating) {
            window.__mfRatingCache[it.imdbId] = String(it.rating);
          }
        }
      }
    }
    return true;
  }

  async function refreshImdbCharts() {
    const now = Date.now();
    const checked = Number(localStorage.getItem(IMDB_CHARTS_CHECKED_KEY)) || 0;
    if (checked <= now && now - checked < 24 * 60 * 60 * 1000) return;
    const data = await fetchJsonSafe(IMDB_CHARTS_URL);
    if (!data) return;
    try {
      if (useImdbCharts(data)) localStorage.setItem(IMDB_CHARTS_KEY, JSON.stringify(data));
      localStorage.setItem(IMDB_CHARTS_CHECKED_KEY, String(now));
    } catch (_) {}
  }

  try { useImdbCharts(JSON.parse(localStorage.getItem(IMDB_CHARTS_KEY) || 'null')); } catch (_) {}
  setTimeout(refreshImdbCharts, 4000);
  setInterval(refreshImdbCharts, 60 * 60 * 1000);

  function getOfficialImdbChartItems(chartKey, mediaType) {
    const cacheKey = chartKey + ':' + mediaType;
    if (officialChartParsedCache.has(cacheKey)) return officialChartParsedCache.get(cacheKey);
    const charts = window.IMDB_OFFICIAL_CHARTS;
    const raw = charts && Array.isArray(charts[chartKey]) ? charts[chartKey] : [];
    const items = raw.map((row) => {
      const imdbId = String(row[0] || '');
      return imdb.normalizeCinemetaItem({
        id: imdbId,
        imdb_id: imdbId,
        name: String(row[1] || ''),
        year: Number(row[2]) || 0,
        imdbRating: Number(row[3]) || 0,
        genres: Array.isArray(row[4]) ? row[4] : [],
        type: mediaType,
        poster: imdb.hdPosterUrl(imdbId, '')
      }, mediaType);
    });
    officialChartParsedCache.set(cacheKey, items);
    return items;
  }

  async function fetchImdbPopularPage(mediaType, page) {
    const skip = (Math.max(1, page) - 1) * 50;
    const skipSeg = skip > 0 ? ('/skip=' + skip) : '';
    const url = 'https://v3-cinemeta.strem.io/catalog/' + mediaType + '/top' + skipSeg + '.json';
    const res = await fetchJsonSafe(url);
    const out = [];
    const seen = new Set();
    let rawAny = 0;
    if (res && Array.isArray(res.metas) && res.metas.length > 0) {
      rawAny = res.metas.length;
      for (const m of res.metas) {
        const it = imdb.normalizeCinemetaItem(m, mediaType);
        if (!it || !it.title || it.type !== mediaType) continue;
        if (!(Number(it.rating) > 0)) continue;
        const k = (it.imdbId || getTitleKey(it) || it.title).toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(it);
      }
    }
    return { items: out, rawAny };
  }

  function createImdbPopularLoader(mediaType, startPage) {
    let nextPage = startPage || 2;
    return async (seenKeys) => {
      const ni = loadNotInterested();
      const collected = [];
      let attempts = 0;
      while (collected.length < 14 && attempts < 3 && nextPage <= 25) {
        attempts++;
        const page = nextPage++;
        const { items, rawAny } = await fetchImdbPopularPage(mediaType, page);
        for (const it of items) {
          if (ni[getTitleKey(it)] || isItemSeen(it)) continue;
          const k = (it.imdbId || getTitleKey(it) || it.title).toLowerCase();
          if (seenKeys && seenKeys.has(k)) continue;
          collected.push(it);
        }
        if (rawAny === 0) break;
      }
      return collected;
    };
  }

  async function fetchImdbPopularInitial(mediaType) {
    const cacheKey = mediaType + ':imdb:popular';
    if (imdbRailCache.has(cacheKey)) return imdbRailCache.get(cacheKey);
    const { items } = await fetchImdbPopularPage(mediaType, 1);
    if (items.length > 0) imdbRailCache.set(cacheKey, items);
    return items;
  }

  function renderHomeRails() {
    if (!els.homeRailsContainer) return;
    const onMovies = isDefaultHomeView();
    const onSeries = isDefaultSeriesView();
    const onKids = isDefaultKidsView();
    if (!onMovies && !onSeries && !onKids) {
      genreRailsSeq++;
      els.homeRailsContainer.hidden = true;
      return;
    }
    const seq = ++genreRailsSeq;
    const mediaType = onSeries ? 'series' : 'movie';
    const ni = loadNotInterested();

    // Official IMDb lists: exact original IMDb rank order, NEVER touched by ML, always hide already-seen titles.
    const filterOfficialImdb = (arr) => (arr || []).filter(x =>
      (onSeries ? isSeriesItem(x) : !isSeriesItem(x))
      && !ni[getTitleKey(x)]
      && !isItemSeen(x)
    );
    // Genre lists: respect Hide Watched (and Not Interested)
    const filterGenreVisible = (arr) => (arr || []).filter(x =>
      (onSeries ? isSeriesItem(x) : !isSeriesItem(x))
      && !ni[getTitleKey(x)]
      && (!settings.hideWatched || !isItemSeen(x))
    );

    els.homeRailsContainer.querySelectorAll('.nf-rail').forEach(r => {
      if (typeof r._cleanupInfinite === 'function') {
        try { r._cleanupInfinite(); } catch (_) {}
      }
    });
    els.homeRailsContainer.textContent = '';

    if (onKids) {
      const kidsAge = settings.kidsAge || '9';
      const kidsVisible = (arr) => (imdb.filterKidsItems ? imdb.filterKidsItems(arr, kidsAge) : (arr || []))
        .filter(x => !ni[getTitleKey(x)] && (!settings.hideWatched || !isItemSeen(x)));
      const baseKids = kidsVisible(imdb.KIDS_COLLECTION || []);
      const kidsMovies = baseKids.filter(x => !isSeriesItem(x));
      const kidsSeries = baseKids.filter(x => isSeriesItem(x));
      const kidsAdventure = baseKids.filter(x => Array.isArray(x.genres) && (x.genres.includes('Adventure') || x.genres.includes('Fantasy')));
      if (baseKids.length) els.homeRailsContainer.appendChild(buildRailSection(t('kidsRailTopPicks'), baseKids));
      const moviesSlot = document.createElement('div');
      moviesSlot.className = 'nf-genre-slot';
      els.homeRailsContainer.appendChild(moviesSlot);
      if (kidsMovies.length) moviesSlot.appendChild(buildRailSection(t('kidsRailMovies'), kidsMovies));
      const seriesSlot = document.createElement('div');
      seriesSlot.className = 'nf-genre-slot';
      els.homeRailsContainer.appendChild(seriesSlot);
      if (kidsSeries.length) seriesSlot.appendChild(buildRailSection(t('kidsRailSeries'), kidsSeries));
      if (kidsAdventure.length) els.homeRailsContainer.appendChild(buildRailSection(t('kidsRailAdventure'), kidsAdventure));
      els.homeRailsContainer.hidden = false;

      const cacheKey = 'kids:' + kidsAge;
      const cachedExtra = genreRailCache.get(cacheKey);
      if (cachedExtra && cachedExtra.length) {
        const visExtra = kidsVisible(cachedExtra);
        const mergedMovies = imdb.filterKidsItems(kidsMovies.concat(visExtra.filter(x => !isSeriesItem(x))), kidsAge);
        const mergedSeries = imdb.filterKidsItems(kidsSeries.concat(visExtra.filter(x => isSeriesItem(x))), kidsAge);
        if (mergedMovies.length > kidsMovies.length) {
          moviesSlot.textContent = '';
          moviesSlot.appendChild(buildRailSection(t('kidsRailMovies'), mergedMovies));
        }
        if (mergedSeries.length > kidsSeries.length) {
          seriesSlot.textContent = '';
          seriesSlot.appendChild(buildRailSection(t('kidsRailSeries'), mergedSeries));
        }
      } else if (imdb.filterKidsItems) {
        Promise.all([
          fetchJsonSafe(imdb.buildYtsUrl({ type: 'movie', genre: 'Animation', sort: 'rating', page: 1 })),
          fetchJsonSafe(imdb.buildYtsUrl({ type: 'movie', genre: 'Family', sort: 'popular', page: 1 })),
          fetchJsonSafe(imdb.buildCinemetaUrls({ type: 'series', genre: 'Animation', sort: 'popular', page: 1 })[0])
        ]).then(([yAnim, yFam, cAnim]) => {
          if (seq !== genreRailsSeq) return;
          const extra = [];
          if (yAnim && yAnim.data && Array.isArray(yAnim.data.movies)) {
            for (const m of yAnim.data.movies) extra.push(imdb.normalizeYtsMovie(m));
          }
          if (yFam && yFam.data && Array.isArray(yFam.data.movies)) {
            for (const m of yFam.data.movies) extra.push(imdb.normalizeYtsMovie(m));
          }
          if (cAnim && Array.isArray(cAnim.metas)) {
            for (const m of cAnim.metas) extra.push(imdb.normalizeCinemetaItem(m, 'series'));
          }
          const safeExtra = imdb.filterKidsItems(extra, kidsAge);
          genreRailCache.set(cacheKey, safeExtra);
          const visExtra = safeExtra.filter(x => !ni[getTitleKey(x)] && (!settings.hideWatched || !isItemSeen(x)));
          const replaceSlotPreservingFocus = (slotEl, titleText, itemsList) => {
            const activeFocused = document.activeElement;
            const insideSlot = activeFocused && slotEl.contains(activeFocused);
            const focusKey = insideSlot && activeFocused.__tvItem ? getTitleKey(activeFocused.__tvItem) : '';
            const focusIdx = insideSlot ? Array.from(slotEl.querySelectorAll('.rail-poster')).indexOf(activeFocused) : -1;
            slotEl.textContent = '';
            slotEl.appendChild(buildRailSection(titleText, itemsList));
            if (insideSlot && window.TvNav) {
              const tiles = Array.from(slotEl.querySelectorAll('.rail-poster'));
              const match = focusKey
                ? tiles.find(el => el.__tvItem && getTitleKey(el.__tvItem) === focusKey)
                : null;
              const target = match || tiles[Math.max(0, Math.min(focusIdx, tiles.length - 1))] || tiles[0];
              if (target) window.TvNav.focusElement(target, false);
            }
          };
          if (moviesSlot.isConnected) {
            const mergedMovies = imdb.filterKidsItems(kidsMovies.concat(visExtra.filter(x => !isSeriesItem(x))), kidsAge);
            if (mergedMovies.length) {
              replaceSlotPreservingFocus(moviesSlot, t('kidsRailMovies'), mergedMovies);
            }
          }
          if (seriesSlot.isConnected) {
            const mergedSeries = imdb.filterKidsItems(kidsSeries.concat(visExtra.filter(x => isSeriesItem(x))), kidsAge);
            if (mergedSeries.length) {
              replaceSlotPreservingFocus(seriesSlot, t('kidsRailSeries'), mergedSeries);
            }
          }
        }).catch(() => {});
      }
      return;
    }

    // 1. Official IMDb Lists only (zero made-up lists)
    const imdbSpecs = onSeries
      ? [
          { kind: 'chart', chartKey: 'top250Tv', titleKey: 'imdbTop250Tv' },
          { kind: 'popular', titleKey: 'imdbPopularTv' }
        ]
      : [
          { kind: 'chart', chartKey: 'top250Movies', titleKey: 'imdbTop250Movies' },
          { kind: 'popular', titleKey: 'imdbPopularMovies' }
        ];

    let popularSlotInfo = null;
    for (const spec of imdbSpecs) {
      if (spec.kind === 'chart') {
        const items = filterOfficialImdb(getOfficialImdbChartItems(spec.chartKey, mediaType));
        if (items.length) {
          els.homeRailsContainer.appendChild(buildRailSection(t(spec.titleKey), items, null));
        }
        continue;
      }
      const slot = document.createElement('div');
      slot.className = 'nf-genre-slot';
      els.homeRailsContainer.appendChild(slot);
      const cacheKey = mediaType + ':imdb:popular';
      const cached = imdbRailCache.get(cacheKey);
      if (cached && cached.length) {
        const items = filterOfficialImdb(cached);
        if (items.length) {
          slot.appendChild(buildRailSection(t(spec.titleKey), items, createImdbPopularLoader(mediaType, 2)));
        }
      } else {
        popularSlotInfo = { spec, slot };
      }
    }

    // 2. Genre-based single-line rails (all infinite horizontal scroll, ML-ranked first when enabled)
    const genreList = onSeries ? SERIES_GENRE_RAILS : MOVIE_GENRE_RAILS;
    const genreSlots = new Map();
    for (const g of genreList) {
      const slot = document.createElement('div');
      slot.className = 'nf-genre-slot';
      els.homeRailsContainer.appendChild(slot);
      genreSlots.set(g, slot);

      const cached = genreRailCache.get(mediaType + ':' + g);
      if (cached && cached.length) {
        const items = filterGenreVisible(cached);
        if (items.length) {
          const gTitle = i18n ? i18n.translateGenre(g, g) : g;
          const startPage = getActiveMlData() ? 1 : 2;
          slot.appendChild(buildRailSection(gTitle, items, createGenreRailLoader(mediaType, g, startPage)));
        }
      }
    }
    els.homeRailsContainer.hidden = false;

    if (popularSlotInfo) {
      const { spec, slot } = popularSlotInfo;
      fetchImdbPopularInitial(mediaType).then((raw) => {
        if (seq !== genreRailsSeq || !slot || !slot.isConnected) return;
        const items = filterOfficialImdb(raw);
        if (!items.length) return;
        slot.textContent = '';
        slot.appendChild(buildRailSection(t(spec.titleKey), items, createImdbPopularLoader(mediaType, 2)));
      });
    }

    const missing = genreList.filter(g => !genreRailCache.has(mediaType + ':' + g));
    if (missing.length > 0) {
      const loadOneGenre = async (g) => {
        const raw = await fetchGenreRailItems(mediaType, g);
        if (seq !== genreRailsSeq) return;
        const slot = genreSlots.get(g);
        if (!slot || !slot.isConnected) return;
        const items = filterGenreVisible(raw);
        if (!items.length) return;
        slot.textContent = '';
        const gTitle = i18n ? i18n.translateGenre(g, g) : g;
        const startPage = getActiveMlData() ? 1 : 2;
        slot.appendChild(buildRailSection(gTitle, items, createGenreRailLoader(mediaType, g, startPage)));
      };
      if (isTvMode) {
        // Stagger genre rails on TV (2 at a time) so initial navigation stays instant without main-thread spikes
        (async () => {
          for (let i = 0; i < missing.length; i += 2) {
            if (seq !== genreRailsSeq) return;
            await Promise.all(missing.slice(i, i + 2).map(loadOneGenre));
            await new Promise(r => setTimeout(r, 40));
          }
        })();
      } else {
        Promise.all(missing.map(loadOneGenre));
      }
    }
  }

  function buildHeading() {
    if (queryState.scope === 'watchlist') {
      if (myListState.filter && myListState.filter.startsWith('list:')) {
        const lid = myListState.filter.slice(5);
        const found = loadCustomLists().find(x => x.id === lid);
        if (found) return found.name;
      }
      return t('scopeMyList');
    }
    const base = queryState.scope === 'collection' && COLLECTION_CONFIGS[queryState.collectionKey]
      ? t(COLLECTION_CONFIGS[queryState.collectionKey].shortKey)
      : (queryState.scope === 'kids' ? t('scopeKids') : (queryState.scope === 'series' ? t('scopeSeries') : t('scopeMovies')));
    const extras = [];
    if (queryState.genre) extras.push(i18n ? i18n.translateGenre(queryState.genre) : queryState.genre);
    if (queryState.year) {
      const yObj = imdb.YEARS.find(x => x.value === queryState.year);
      extras.push(i18n ? i18n.translateYear(queryState.year, yObj ? yObj.label : queryState.year) : queryState.year);
    }
    if (queryState.minRating) extras.push('★ ' + queryState.minRating + '+');
    if (queryState.runtime) extras.push(t('runtime_' + queryState.runtime));
    return extras.length ? (base + ' · ' + extras.join(' · ')) : base;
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

  function renderSkeletonCards(count, container) {
    const target = container || els.results;
    if (target === els.results && els.featuredHero) els.featuredHero.hidden = true;
    target.textContent = '';
    for (let i = 0; i < count; i++) {
      const sk = document.createElement('div');
      sk.className = 'nf-skeleton';
      sk.setAttribute('aria-hidden', 'true');
      target.appendChild(sk);
    }
  }

  async function runImdbQuery(append) {
    if (queryState.person) {
      // Leaving a filmography page: put the Home chrome back.
      if (append) return;
      queryState.person = '';
      queryState.personKind = '';
      if (els.filtersRow) els.filtersRow.hidden = false;
    }
    const seq = ++querySeq;
    isLoadingMoreCatalog = Boolean(append);
    if (!append) {
      queryState.page = 1;
      canLoadMoreCatalog = false;
      consecutiveEmptyAppendPages = 0;
      zeroVisibleAppendPages = 0;
    }
    syncFilterUI();
    const railsOnlyView = isDefaultHomeView() || isDefaultSeriesView() || isDefaultKidsView();
    if (railsOnlyView && append) return;
    if (els.mainResultsSection) els.mainResultsSection.hidden = railsOnlyView;
    els.loadMoreBtn.disabled = true;
    els.resultsTitle.textContent = buildHeading();

    if (!append) {
      displayedItems = [];
      els.resultCount.textContent = '';
      els.searchSummary.hidden = true;
      if (!railsOnlyView) renderSkeletonCards(9);
      els.loadMoreBtn.hidden = true;
    }

    if (isDefaultKidsView() && imdb.filterKidsItems) {
      const ni = loadNotInterested();
      const kidsHero = imdb.filterKidsItems(imdb.KIDS_COLLECTION || [], settings.kidsAge)
        .filter(x => !ni[getTitleKey(x)] && (!settings.hideWatched || !isItemSeen(x)));
      displayedItems = kidsHero.length ? kidsHero : imdb.filterKidsItems(imdb.KIDS_COLLECTION || [], settings.kidsAge);
      renderFeaturedHero(displayedItems);
      canLoadMoreCatalog = false;
      els.loadMoreBtn.hidden = true;
      return;
    }

    // On default Movies/TV Shows views with Personal ML already synced, render the ML Hero immediately
    // without waiting for or rendering a redundant generic "Popular Movies/TV Shows" bottom grid.
    if (railsOnlyView && !isDefaultKidsView() && getActiveMlData()) {
      const mlHeroItems = getMlItemsForCurrentLibrary(queryState.scope === 'series' ? 'series' : 'movie').slice(0, 24);
      if (mlHeroItems.length > 0) {
        displayedItems = mlHeroItems;
        renderFeaturedHero(mlHeroItems);
        canLoadMoreCatalog = false;
        els.loadMoreBtn.hidden = true;
        return;
      }
    }

    try {
      // Saved Watchlist ("My List") — flat unwatched grid, no groups or custom lists
      if (!queryState.query && queryState.collection === 'watchlist') {
        const baseItems = pruneWatchedFromWatchlist();
        const emptyMsg = t('emptyListHint');
        displayedItems = baseItems;
        els.resultCount.textContent = formatTitleCount(displayedItems.length);
        if (displayedItems.length === 0) {
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = emptyMsg;
          renderFallbackEmpty(emptyMsg, '');
        } else {
          renderMovieCards(displayedItems);
        }
        els.loadMoreBtn.hidden = true;
        return;
      }

      // Personalized "Picked for You" collection
      if (!queryState.query && queryState.collection === 'forYou') {
        const recs = forYouItems.length > 0 ? forYouItems : await loadPersonalizedRecommendations();
        if (seq !== querySeq) return;
        // "Popular" on For You means our taste ranking: filter without re-sorting.
        const filtered = (queryState.genre || queryState.year || queryState.minRating || queryState.runtime || queryState.sort !== 'popular')
          ? imdb.applyFiltersAndSort(recs, Object.assign({}, queryState, { sort: queryState.sort === 'popular' ? 'keep' : queryState.sort }))
          : recs;
        displayedItems = filtered;
        if (displayedItems.length === 0) {
          els.resultCount.textContent = formatTitleCount(0);
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = recs.length === 0 ? t('forYouEmpty') : t('noMatchesInList');
          renderFallbackEmpty(recs.length === 0 ? t('forYouEmpty') : t('clearFiltersHint'), '');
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
        els.resultCount.textContent = formatTitleCount(displayedItems.length);
        if (displayedItems.length === 0) {
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = t('noMatchesInList');
          renderFallbackEmpty(t('clearFiltersHint'), '');
        } else {
          renderMovieCards(displayedItems);
        }
        els.loadMoreBtn.hidden = true;
        return;
      }

      // If user typed Cyrillic (Russian), search rezka.ag directly with backup mirror failover
      if (queryState.query && /[а-яё]/i.test(queryState.query)) {
        const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
        let rezkaItems = [];
        let usedMirror = settings.mirror;
        for (const m of mirrors) {
          try {
            const html = await nativeFetchText(catalog.buildSearchUrl(m, queryState.query));
            if (seq !== querySeq) return;
            if (!catalog.isBotChallenge(html)) {
              const parsed = catalog.parseRezkaListing(html, m);
              usedMirror = m;
              if (parsed.length > 0) {
                rezkaItems = parsed;
                break;
              }
            }
          } catch (_) {}
        }
        if (seq !== querySeq) return;
        displayedItems = rezkaItems.map(it => {
          const ym = String(it.meta || '').match(/\b(19\d{2}|20\d{2})\b/);
          const yr = ym ? Number(ym[1]) : 0;
          return {
            url: it.url,
            title: it.title,
            year: yr,
            yearText: yr ? String(yr) : '',
            ratingText: '',
            type: it.kind === 'Series' ? 'series' : 'movie',
            kind: it.kind,
            badge: it.badge,
            meta: it.meta,
            posterUrl: it.posterUrl,
            fallbackPoster: it.posterUrl
          };
        });
        els.resultCount.textContent = formatTitleCount(displayedItems.length);
        if (displayedItems.length === 0) {
          els.searchSummary.hidden = false;
          els.searchSummary.textContent = t('noTitlesMatched');
          renderFallbackEmpty(t('tryAnotherSpelling'), catalog.buildSearchUrl(usedMirror, queryState.query));
        } else {
          renderMovieCards(displayedItems);
        }
        els.loadMoreBtn.hidden = true;
        return;
      }

      const rawItems = [];
      let anyNetworkOk = false;
      const wantKidsScope = queryState.scope === 'kids';
      if (wantKidsScope) {
        if (imdb.KIDS_COLLECTION) rawItems.push(...imdb.KIDS_COLLECTION);
        anyNetworkOk = true;
        const kidsGenre = queryState.genre || 'Animation';
        const ytsKidsUrl = imdb.buildYtsUrl(Object.assign({}, queryState, { type: 'movie', genre: kidsGenre }));
        const cineMovieUrls = imdb.buildCinemetaUrls(Object.assign({}, queryState, { type: 'movie', genre: kidsGenre }));
        const cineSeriesUrls = imdb.buildCinemetaUrls(Object.assign({}, queryState, { type: 'series', genre: kidsGenre }));
        const [ytsKids, ...cineKidsRes] = await Promise.all([
          fetchJsonSafe(ytsKidsUrl),
          ...cineMovieUrls.map(fetchJsonSafe),
          ...cineSeriesUrls.map(fetchJsonSafe)
        ]);
        if (seq !== querySeq) return;
        if (ytsKids && ytsKids.data && Array.isArray(ytsKids.data.movies)) {
          for (const m of ytsKids.data.movies) rawItems.push(imdb.normalizeYtsMovie(m));
        }
        for (let ci = 0; ci < cineKidsRes.length; ci++) {
          const res = cineKidsRes[ci];
          const itemType = ci < cineMovieUrls.length ? 'movie' : 'series';
          if (res && Array.isArray(res.metas)) {
            for (const m of res.metas) rawItems.push(imdb.normalizeCinemetaItem(m, itemType));
          }
        }
      } else {
        if (queryState.type === 'movie' || queryState.query) {
          const ytsData = await fetchJsonSafe(imdb.buildYtsUrl(queryState));
          if (ytsData !== null) anyNetworkOk = true;
          if (ytsData && ytsData.data && Array.isArray(ytsData.data.movies)) {
            for (const m of ytsData.data.movies) rawItems.push(imdb.normalizeYtsMovie(m));
          }
        }

        // Always pull Cinemeta for Series, Search, Comics, any Year/Decade/Classics filter, or if YTS returned few matches
        const needCinemeta = queryState.type === 'series'
          || Boolean(queryState.query)
          || Boolean(queryState.year)
          || String(queryState.genre || '').toLowerCase() === 'comics'
          || rawItems.length < 16;

        if (needCinemeta) {
          const isTwoPageSeries = queryState.type === 'series' && !queryState.query && (queryState.minRating || queryState.year);
          let urls;
          if (isTwoPageSeries) {
            const p1 = (queryState.page - 1) * 2 + 1;
            const p2 = p1 + 1;
            const u1 = imdb.buildCinemetaUrls(Object.assign({}, queryState, { page: p1 }));
            const u2 = imdb.buildCinemetaUrls(Object.assign({}, queryState, { page: p2 }));
            urls = Array.from(new Set(u1.concat(u2)));
          } else {
            urls = imdb.buildCinemetaUrls(queryState);
          }
          const results = await Promise.all(urls.map(fetchJsonSafe));
          if (seq !== querySeq) return;
          for (const res of results) {
            if (res !== null) anyNetworkOk = true;
            if (res && Array.isArray(res.metas)) {
              for (const m of res.metas) {
                rawItems.push(imdb.normalizeCinemetaItem(m, queryState.type));
              }
            }
          }
        }
      }

      if (seq !== querySeq) return;
      if (!anyNetworkOk) {
        if (append) {
          queryState.page = Math.max(1, queryState.page - 1);
          showToast(t('toastConnectionError'));
          return;
        }
        throw new Error(t('toastConnectionError'));
      }

      const prevVisibleCount = (settings.hideWatched && queryState.scope !== 'watchlist')
        ? displayedItems.filter(x => !isItemSeen(x)).length
        : displayedItems.length;
      const scopedRawItems = (wantKidsScope && imdb.filterKidsItems)
        ? imdb.filterKidsItems(rawItems, settings.kidsAge)
        : rawItems;
      const filtered = imdb.applyFiltersAndSort(scopedRawItems, queryState);
      let addedCount = filtered.length;
      if (append) {
        addedCount = 0;
        const existing = new Set(displayedItems.map(x => x.imdbId || x.title));
        for (const it of filtered) {
          const k = it.imdbId || it.title;
          if (!existing.has(k)) {
            displayedItems.push(it);
            addedCount++;
          }
        }
      } else {
        displayedItems = filtered;
        if (isDefaultHomeView() && filtered.length > 0) {
          cachedDefaultPopular = filtered.slice(0, 24);
        }
      }

      const nextVisibleCount = (settings.hideWatched && queryState.scope !== 'watchlist')
        ? displayedItems.filter(x => !isItemSeen(x)).length
        : displayedItems.length;
      consecutiveEmptyAppendPages = (append && addedCount === 0) ? (consecutiveEmptyAppendPages + 1) : 0;
      zeroVisibleAppendPages = (append && nextVisibleCount <= prevVisibleCount) ? (zeroVisibleAppendPages + 1) : 0;

      const isRailsOnly = isDefaultHomeView() || isDefaultSeriesView() || isDefaultKidsView();
      if (isRailsOnly) {
        canLoadMoreCatalog = false;
        els.loadMoreBtn.hidden = true;
        if (els.mainResultsSection) els.mainResultsSection.hidden = true;
        renderFeaturedHero(displayedItems);
        return;
      }

      const canLoadMore = !queryState.query && rawItems.length >= 20 && (!append || addedCount > 0 || consecutiveEmptyAppendPages < 3);
      canLoadMoreCatalog = canLoadMore;

      els.resultCount.textContent = formatTitleCount(displayedItems.length);
      if (displayedItems.length === 0) {
        canLoadMoreCatalog = false;
        els.searchSummary.hidden = false;
        els.searchSummary.textContent = wantKidsScope ? t('emptyKidsHint') : t('emptyFilterHint');
        renderFallbackEmpty(t('clearFiltersHint'), '');
        els.loadMoreBtn.hidden = true;
      } else {
        renderMovieCards(displayedItems, append);
        els.loadMoreBtn.hidden = !canLoadMore;
        // If Hide Watched filtered out nearly everything on page 1, auto-fetch up to 2 more pages
        if (settings.hideWatched && queryState.scope !== 'watchlist' && canLoadMore && queryState.page < 3) {
          const visCount = displayedItems.filter(x => !isItemSeen(x)).length;
          if (visCount < 12) {
            queryState.page += 1;
            runImdbQuery(true);
          }
        }
      }
    } catch (err) {
      if (seq !== querySeq) return;
      if (append) {
        queryState.page = Math.max(1, queryState.page - 1);
        showToast(t('toastConnectionError'));
        return;
      }
      canLoadMoreCatalog = false;
      els.searchSummary.hidden = false;
      els.searchSummary.textContent = t('couldNotLoadCatalog', { err: err.message });
      renderFallbackEmpty(t('checkConnectionHint'), '', null, () => runImdbQuery(false));
    } finally {
      if (seq === querySeq) {
        isLoadingMoreCatalog = false;
        els.loadMoreBtn.disabled = false;
        if (infiniteObserver && activeTab === 'find' && canLoadMoreCatalog && !els.loadMoreBtn.hidden && zeroVisibleAppendPages < 3) {
          requestAnimationFrame(() => {
            if (infiniteObserver && activeTab === 'find' && canLoadMoreCatalog && !isLoadingMoreCatalog && !els.loadMoreBtn.hidden) {
              infiniteObserver.unobserve(els.loadMoreBtn);
              infiniteObserver.observe(els.loadMoreBtn);
            }
          });
        }
      }
    }
  }

  const searchAvailCache = new Map();

  async function checkDatavexAvailability(imdbId) {
    const id = String(imdbId || '').trim();
    if (!/^tt\d{6,10}$/i.test(id)) return 'none';
    if (searchAvailCache.has(id)) return searchAvailCache.get(id);
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 3000) : null;
    try {
      const resp = await fetch('https://api.datavex.ws/embed/imdb/' + encodeURIComponent(id), {
        signal: ctrl ? ctrl.signal : undefined
      });
      if (resp.status === 404) {
        if (searchAvailCache.size > 400) searchAvailCache.clear();
        searchAvailCache.set(id, 'none');
        return 'none';
      }
      if (!resp.ok) return 'error';
      const html = await resp.text();
      const status = imdb.classifyDatavexAvailability ? imdb.classifyDatavexAvailability(html) : 'hd';
      if (searchAvailCache.size > 400) searchAvailCache.clear();
      searchAvailCache.set(id, status);
      return status;
    } catch (_) {
      return 'error';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function mapWithConcurrency(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    });
    await Promise.all(workers);
    return out;
  }

  async function filterWatchableSearchItems(items, query, seq) {
    if (!Array.isArray(items) || items.length === 0) return { items: [], filteredOut: 0 };
    const curYear = new Date().getFullYear();
    const candidates = items.filter(it => it && !(Number(it.year) > curYear)).slice(0, 16);
    if (candidates.length === 0) return { items: [], filteredOut: items.length };

    const isDirectWeb = Boolean(native && native.isWebApp && native.isWebApp());
    const dvStatuses = await mapWithConcurrency(candidates, 8, (it) =>
      it.imdbId ? checkDatavexAvailability(it.imdbId) : Promise.resolve('none')
    );
    if (seq !== searchSeq) return null;

    const anyOk = dvStatuses.some(s => s !== 'error');
    if (!anyOk) {
      const fallback = candidates.filter(it => Number(it.rating) > 0 || Boolean(it.ratingText));
      return { items: fallback.length > 0 ? fallback : candidates, filteredOut: 0 };
    }

    // On native apps (HDRezka-capable), if any candidate is CAMrip or missing on Datavex,
    // check HDRezka once so HDRezka-only HD titles are never hidden and released HD upgrades count.
    let releasedRezkaHits = [];
    const needRezkaCheck = !isDirectWeb && candidates.some((it, idx) =>
      dvStatuses[idx] === 'camrip' || (dvStatuses[idx] === 'none' && Number(it.rating) > 0)
    );
    if (needRezkaCheck) {
      try {
        const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
        if (mirrors.length > 0) {
          const html = await Promise.race([
            nativeFetchText(catalog.buildSearchUrl(mirrors[0], query)),
            new Promise(resolve => setTimeout(() => resolve(''), 2500))
          ]);
          if (seq !== searchSeq) return null;
          if (html && !catalog.isBotChallenge(html)) {
            releasedRezkaHits = catalog.parseRezkaListing(html, mirrors[0]).filter(h =>
              !(imdb.isUnreleasedOrCamripBadge && imdb.isUnreleasedOrCamripBadge(h.badge))
            );
          }
        }
      } catch (_) {}
    }

    const kept = [];
    for (let i = 0; i < candidates.length; i++) {
      const it = candidates[i];
      const st = dvStatuses[i];
      if (st === 'hd' || st === 'error') {
        kept.push(it);
        continue;
      }
      if (releasedRezkaHits.length > 0 && Number(it.year) > 1900 && imdb.pickBestRezkaMatch) {
        const match = imdb.pickBestRezkaMatch(releasedRezkaHits, it.title, it.year, it.type, it.genres);
        if (match) {
          const hm = String(match.meta || '').match(/\b(19\d{2}|20\d{2})\b/);
          const hy = hm ? Number(hm[1]) : 0;
          const wantKind = it.type === 'series' ? 'Series' : 'Movie';
          const hKindRaw = String(match.kind || '');
          const isAnimItem = Array.isArray(it.genres) && it.genres.some(g => String(g).toLowerCase() === 'animation');
          const kindCompat = (hKindRaw === 'Cartoon' || hKindRaw === 'Anime')
            ? isAnimItem
            : ((hKindRaw === 'Series' ? 'Series' : 'Movie') === wantKind);
          const normTokens = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, ' ').split(/\s+/).filter(t => t.length >= 2);
          const wantTokens = normTokens(it.title);
          const hitText = normTokens(String(match.title || '') + ' ' + String(match.url || ''));
          const hasTokenMatch = wantTokens.length > 0 && wantTokens.some(tk => hitText.includes(tk));
          if (Math.abs(hy - Number(it.year)) <= 1 && kindCompat && (hasTokenMatch || releasedRezkaHits.length === 1)) {
            kept.push(it);
          }
        }
      }
    }
    return { items: kept, filteredOut: items.length - kept.length };
  }

  async function runSearch(rawQuery, fromDebounce) {
    const query = rawQuery.trim();
    if (!query) {
      renderSearchTopSuggestions();
      return;
    }
    if (/^https?:\/\//i.test(query)) {
      openInWebOverlay(query, '', '');
      return;
    }
    if (!fromDebounce) pushHistory(query);
    const seq = ++searchSeq;
    els.searchResultsTitle.textContent = t('resultsFor', { q: query });
    els.searchResultCount.textContent = '';
    els.searchStatusMsg.hidden = true;
    renderSkeletonCards(9, els.searchResults);

    try {
      let items = [];
      let hadHiddenNonHd = false;
      const curYear = new Date().getFullYear();
      if (/[а-яё]/i.test(query)) {
        const mirrors = catalog.parseMirrorList(settings.mirror, settings.backupMirrors);
        let rezkaItems = [];
        let anyMirrorReachable = false;
        for (const m of mirrors) {
          try {
            const html = await nativeFetchText(catalog.buildSearchUrl(m, query));
            if (seq !== searchSeq) return;
            if (!catalog.isBotChallenge(html)) {
              const parsed = catalog.parseRezkaListing(html, m);
              const looksLikeRezka = parsed.length > 0
                || /b-content__inline|b-search__section|hdrezka|rezka/i.test(html || '');
              if (looksLikeRezka) {
                anyMirrorReachable = true;
                rezkaItems = parsed;
                break;
              }
            }
          } catch (_) {}
        }
        if (seq !== searchSeq) return;
        if (!anyMirrorReachable) {
          const fallbackState = { query, type: '', sort: 'popular', minRating: '', genre: '', year: '', page: 1 };
          const cineFallback = await Promise.all(imdb.buildCinemetaUrls(fallbackState).map(fetchJsonSafe));
          if (seq !== searchSeq) return;
          const rawFallback = [];
          let anyCineOk = false;
          for (const res of cineFallback) {
            if (res !== null) anyCineOk = true;
            if (res && Array.isArray(res.metas)) {
              for (const m of res.metas) rawFallback.push(imdb.normalizeCinemetaItem(m, m.type || 'movie'));
            }
          }
          if (!anyCineOk) {
            throw new Error(t('toastConnectionError'));
          }
          const rawFiltered = imdb.applyFiltersAndSort(rawFallback, fallbackState);
          const avail = await filterWatchableSearchItems(rawFiltered, query, seq);
          if (!avail || seq !== searchSeq) return;
          items = avail.items;
          hadHiddenNonHd = avail.filteredOut > 0;
        } else {
          const mapped = rezkaItems.map(it => {
            const ym = String(it.meta || '').match(/\b(19\d{2}|20\d{2})\b/);
            const yr = ym ? Number(ym[1]) : 0;
            return {
              url: it.url,
              title: it.title,
              year: yr,
              yearText: yr ? String(yr) : '',
              ratingText: '',
              type: it.kind === 'Series' ? 'series' : 'movie',
              kind: it.kind,
              badge: it.badge,
              meta: it.meta,
              posterUrl: it.posterUrl,
              fallbackPoster: it.posterUrl
            };
          });
          items = mapped.filter(it =>
            !(it.year > curYear)
            && !(imdb.isUnreleasedOrCamripBadge && imdb.isUnreleasedOrCamripBadge(it.badge))
          );
          hadHiddenNonHd = items.length < mapped.length;
        }
      } else {
        const searchState = { query, type: '', sort: 'popular', minRating: '', genre: '', year: '', page: 1 };
        const rawItems = [];
        const suggestUrl = imdb.buildImdbSuggestUrl ? imdb.buildImdbSuggestUrl(query) : '';
        const [suggestData, ytsData, ...cineResults] = await Promise.all([
          suggestUrl ? fetchJsonSafe(suggestUrl) : Promise.resolve(null),
          fetchJsonSafe(imdb.buildYtsUrl(searchState)),
          ...imdb.buildCinemetaUrls(searchState).map(fetchJsonSafe)
        ]);
        if (seq !== searchSeq) return;
        let anyNetworkOk = (suggestData !== null) || (ytsData !== null);
        if (suggestData && Array.isArray(suggestData.d) && imdb.normalizeImdbSuggestItem) {
          suggestData.d.forEach((d, idx) => {
            const norm = imdb.normalizeImdbSuggestItem(d, idx);
            if (norm) rawItems.push(norm);
          });
        }
        if (ytsData && ytsData.data && Array.isArray(ytsData.data.movies)) {
          for (const m of ytsData.data.movies) rawItems.push(imdb.normalizeYtsMovie(m));
        }
        for (const res of cineResults) {
          if (res !== null) anyNetworkOk = true;
          if (res && Array.isArray(res.metas)) {
            for (const m of res.metas) rawItems.push(imdb.normalizeCinemetaItem(m, m.type || 'movie'));
          }
        }
        if (!anyNetworkOk) {
          throw new Error(t('toastConnectionError'));
        }
        const ranked = imdb.applyFiltersAndSort(rawItems, searchState);
        const avail = await filterWatchableSearchItems(ranked, query, seq);
        if (!avail || seq !== searchSeq) return;
        items = avail.items;
        hadHiddenNonHd = avail.filteredOut > 0;
      }

      if (queryState.scope === 'kids' && imdb.filterKidsItems) {
        items = imdb.filterKidsItems(items, settings.kidsAge);
      }
      if (seq !== searchSeq) return;
      if (items.length === 0) {
        lastSearchItems = [];
        els.searchResultCount.textContent = formatTitleCount(0);
        els.searchStatusMsg.hidden = false;
        els.searchStatusMsg.textContent = hadHiddenNonHd
          ? t('noHdMatchesFor', { q: query })
          : t('noMatchesFor', { q: query });
        renderFallbackEmpty(t('tryAnotherSpelling'), catalog.buildSearchUrl(settings.mirror, query), els.searchResults);
      } else {
        renderSearchGrid(items);
      }
    } catch (err) {
      if (seq !== searchSeq) return;
      els.searchStatusMsg.hidden = false;
      els.searchStatusMsg.textContent = t('searchFailedMsg', { err: err.message });
      renderFallbackEmpty(t('checkConnectionHint'), '', els.searchResults, () => runSearch(query, false));
    }
  }

  function renderFallbackEmpty(message, webUrl, container, onRetry) {
    const target = container || els.results;
    target.textContent = '';
    const box = document.createElement('div');
    box.className = 'nf-empty';
    const p = document.createElement('div');
    p.textContent = message;
    box.appendChild(p);
    if (typeof onRetry === 'function') {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'nf-btn nf-btn--sm nf-btn--white';
      retryBtn.textContent = t('retryBtn');
      retryBtn.addEventListener('click', () => onRetry());
      box.appendChild(retryBtn);
    }
    if (webUrl) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nf-btn nf-btn--sm nf-btn--dark';
      btn.textContent = t('openInBrowser');
      btn.addEventListener('click', () => openInWebOverlay(webUrl, '', ''));
      box.appendChild(btn);
    }
    target.appendChild(box);
  }

  function renderAllWatchedEmpty(totalCount, container) {
    const target = container || els.results;
    target.textContent = '';
    const box = document.createElement('div');
    box.className = 'nf-empty';
    const p = document.createElement('div');
    p.textContent = t('allWatchedHint', { n: totalCount });
    box.appendChild(p);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nf-btn nf-btn--sm nf-btn--white';
    btn.textContent = t('showWatchedBtn');
    btn.addEventListener('click', () => {
      if (settings.hideWatched) toggleHideWatched();
    });
    box.appendChild(btn);
    target.appendChild(box);
  }

  function openPosterQuickMenu(item) {
    if (!item) return;
    const key = getTitleKey(item);
    const saved = isInWatchlist(item);
    const existing = getPersonalRating(key, item);
    const isTv = Boolean(document.body && document.body.classList.contains('is-tv'));

    if (window.TvNav) window.TvNav.rememberFocus();
    activeSheetCancel = null;
    els.sheetTitle.textContent = item.title || 'Movie';
    els.sheetList.textContent = '';

    // 1. Readily available 1–10 rating scale right at the top (highlighted if already rated)
    const grid = document.createElement('div');
    grid.className = 'nf-rate-grid';
    let focusTargetBtn = null;
    for (let s = 1; s <= 10; s++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = Boolean(existing && Number(existing.score) === s);
      btn.className = 'nf-rate-cell' + (isSelected ? ' active' : '');
      btn.textContent = String(s);
      btn.addEventListener('click', () => {
        els.sheetBackdrop.hidden = true;
        savePersonalRating(key, s, existing ? existing.note : '', item);
        setKeyWatched(key, true);
        showToast(t('toastRated', { s }));
        if (currentMovie && getTitleKey(currentMovie) === key) renderMovieHeader();
        if (queryState.scope === 'watchlist') runImdbQuery(false);
        else if (displayedItems.length > 0 && !isDefaultHomeView() && !isDefaultSeriesView() && !isDefaultKidsView()) renderMovieCards(displayedItems);
        renderHomeRails();
        renderForYouRail();
        if (lastSearchItems.length > 0) renderSearchGrid(lastSearchItems);
        if (window.TvNav) window.TvNav.restoreFocus();
      });
      if (isSelected) focusTargetBtn = btn;
      if (!focusTargetBtn && s === 1) focusTargetBtn = btn;
      grid.appendChild(btn);
    }
    els.sheetList.appendChild(grid);

    // 2. Clean text-only actions (zero symbols)
    const actions = document.createElement('div');
    actions.className = 'nf-rate-actions';
    const addAction = (label, handler, keepFocus) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nf-sheet-option';
      b.textContent = label;
      b.addEventListener('click', () => {
        els.sheetBackdrop.hidden = true;
        handler();
        if (!keepFocus && window.TvNav) window.TvNav.restoreFocus();
      });
      actions.appendChild(b);
    };

    addAction(t('quickPlayNow'), () => {
      openMovieDetails(Object.assign({}, item, { autoPlay: true }));
    }, true);
    addAction(saved ? t('quickRemoveMyList') : t('quickAddMyList'), () => {
      toggleWatchlist(item);
      if (queryState.scope === 'watchlist') runImdbQuery(false);
      else if (featuredItem && getTitleKey(featuredItem) === key) renderFeaturedHero(displayedItems);
    });
    if (!isTv) {
      addAction(t('queueAdd'), () => addToTvQueue(item));
    }
    addAction(t('notInterested'), () => markNotInterested(item));
    if (!isTv) {
      addAction(t('share'), () => {
        if (native && native.shareMovie) {
          native.shareMovie(
            item.title || 'Movie',
            item.yearText || '',
            item.ratingText ? ('IMDb ' + item.ratingText) : '',
            item.description || '',
            item.posterUrl || '',
            item.imdbId || ''
          );
        } else {
          showToast(t('toastAndroidOnly'));
        }
      });
    }
    if (existing) {
      addAction(t('optClearRating'), () => {
        savePersonalRating(key, 0, '', item);
        showToast(t('toastRatingCleared'));
        if (currentMovie && getTitleKey(currentMovie) === key) renderMovieHeader();
        if (displayedItems.length > 0 && !isDefaultHomeView() && !isDefaultSeriesView() && !isDefaultKidsView()) renderMovieCards(displayedItems);
        renderHomeRails();
        renderForYouRail();
        if (lastSearchItems.length > 0) renderSearchGrid(lastSearchItems);
      });
    }
    els.sheetList.appendChild(actions);

    els.sheetBackdrop.hidden = false;
    if (window.TvNav) {
      if (focusTargetBtn) window.TvNav.focusElement(focusTargetBtn);
      else window.TvNav.focusFirst(els.sheetBackdrop);
    }
  }
  window.__onTvLongPressItem = (item) => openPosterQuickMenu(item);

  function createPosterTile(item, extraClass, tileOpts) {
    const eagerRating = Boolean(tileOpts && tileOpts.eagerRating);
    const card = document.createElement('article');
    card.className = extraClass ? ('nf-poster ' + extraClass) : 'nf-poster';

    const posterCache = window.__mfImdbPosterCache || (window.__mfImdbPosterCache = new Map());
    const cachedImdbPoster = (item.imdbId && posterCache.get(item.imdbId)) || '';
    const initialPoster = cachedImdbPoster || item.posterUrl || '';

    const showFallbackPlaceholder = (existingImg) => {
      if (existingImg) {
        existingImg.onerror = null;
        existingImg.remove();
      }
      if (!card.querySelector('.nf-poster-fallback')) {
        const ph = document.createElement('div');
        ph.className = 'nf-poster-fallback';
        ph.textContent = item.title || 'Movie';
        card.prepend(ph);
      }
    };

    if (initialPoster) {
      const img = document.createElement('img');
      img.src = initialPoster;
      img.alt = item.title || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      let triedImdbLookup = Boolean(cachedImdbPoster);
      img.onerror = () => {
        if (item.fallbackPoster && img.src !== item.fallbackPoster) {
          img.src = item.fallbackPoster;
          return;
        }
        if (!triedImdbLookup && item.imdbId && /^tt\d+$/i.test(item.imdbId) && imdb.buildImdbSuggestUrl) {
          triedImdbLookup = true;
          const sugUrl = imdb.buildImdbSuggestUrl(item.imdbId);
          fetchJsonSafe(sugUrl).then((data) => {
            const first = data && Array.isArray(data.d)
              ? (data.d.find(x => x && String(x.id || '').toLowerCase() === item.imdbId.toLowerCase()) || data.d[0])
              : null;
            const rawUrl = first && first.i && first.i.imageUrl ? String(first.i.imageUrl) : '';
            const resized = rawUrl && imdb.resizeImdbImageUrl ? imdb.resizeImdbImageUrl(rawUrl, 400) : rawUrl;
            if (resized && resized !== img.src && card.isConnected) {
              posterCache.set(item.imdbId, resized);
              item.posterUrl = resized;
              img.src = resized;
            } else {
              showFallbackPlaceholder(img);
            }
          }).catch(() => showFallbackPlaceholder(img));
          return;
        }
        showFallbackPlaceholder(img);
      };
      card.appendChild(img);
    } else {
      showFallbackPlaceholder(null);
    }

    const ratingCacheKey = 'mf_imdb_ratings_v1';
    const nowRatingTs = Date.now();
    const maxRatingAgeMs = (imdb && imdb.IMDB_RATING_MAX_AGE_MS) ? imdb.IMDB_RATING_MAX_AGE_MS : (7 * 24 * 60 * 60 * 1000);
    if (!window.__mfRatingCache || !window.__mfRatingCacheOpenedAt || (nowRatingTs - window.__mfRatingCacheOpenedAt) >= maxRatingAgeMs) {
      const opened = imdb.openImdbRatingCache(localStorage, nowRatingTs);
      window.__mfRatingCache = opened.fresh;
      window.__mfRatingOld = opened.old;
      window.__mfRatingCacheOpenedAt = nowRatingTs;
      window.__mfRatingQueue = [];
      window.__mfRatingInFlight = new Map();
      window.__mfRatingRunning = 0;
      window.__mfRatingFlushTimer = null;
    }
    const rCache = window.__mfRatingCache;
    let oldRating = '';
    if (item.ratingText && imdb.isSavedRatingOld(item, Date.now())) {
      oldRating = item.ratingText;
      item = Object.assign({}, item, { ratingText: '' });
    }
    const normTitleKey = item.title
      ? ('title:' + String(item.title).trim().toLowerCase() + ':' + (item.year || ''))
      : '';
    if (item.imdbId && item.ratingText && !rCache[item.imdbId]) {
      rCache[item.imdbId] = String(item.ratingText);
    } else if (!item.ratingText && item.imdbId && rCache[item.imdbId]) {
      item.ratingText = rCache[item.imdbId];
      item.rating = parseFloat(item.ratingText) || 0;
    } else if (!item.ratingText && !item.imdbId && normTitleKey && rCache[normTitleKey]) {
      item.ratingText = rCache[normTitleKey];
      item.rating = parseFloat(item.ratingText) || 0;
    }

    const ratingTierClass = (txt) => {
      const n = parseFloat(txt);
      if (!Number.isFinite(n) || n <= 0) return '';
      if (n >= 9.0) return ' tier-elite';
      if (n >= 8.0) return ' tier-great';
      if (n >= 7.0) return ' tier-good';
      if (n >= 6.0) return ' tier-mid';
      return ' tier-low';
    };

    if (item.ratingText) {
      const ratingTag = document.createElement('span');
      ratingTag.className = 'nf-poster-rating' + ratingTierClass(item.ratingText);
      ratingTag.textContent = '★ ' + item.ratingText;
      card.appendChild(ratingTag);
    } else if ((item.imdbId && /^tt\d+$/i.test(item.imdbId)) || (item.title && normTitleKey)) {
      const hasImdbId = Boolean(item.imdbId && /^tt\d+$/i.test(item.imdbId));
      const jobKey = hasImdbId ? item.imdbId : normTitleKey;
      const cType = (item.type === 'series' || item.isSeries) ? 'series' : 'movie';
      const applyBadge = (val, resolvedImdbId) => {
        if (resolvedImdbId && !item.imdbId) item.imdbId = resolvedImdbId;
        if (!val || card.querySelector('.nf-poster-rating')) return;
        item.ratingText = val;
        item.rating = parseFloat(val) || 0;
        const tag = document.createElement('span');
        tag.className = 'nf-poster-rating' + ratingTierClass(val);
        tag.textContent = '★ ' + val;
        card.appendChild(tag);
      };
      applyBadge.card = card;
      const scheduleCacheFlush = () => {
        if (!window.__mfRatingFlushTimer) {
          window.__mfRatingFlushTimer = setTimeout(() => {
            window.__mfRatingFlushTimer = null;
            try {
              const keys = Object.keys(rCache);
              if (keys.length > 1000) {
                for (let i = 0; i < keys.length - 800; i++) delete rCache[keys[i]];
              }
              localStorage.setItem(ratingCacheKey, JSON.stringify(rCache));
            } catch (_) {}
          }, 1500);
        }
      };
      const fetchRatingByImdbId = (imdbIdVal, prefType) => {
        const fetchFromHost = (host, tName) =>
          fetchJsonSafe('https://' + host + '/meta/' + tName + '/' + encodeURIComponent(imdbIdVal) + '.json')
            .then((data) => {
              const raw = data && data.meta && data.meta.imdbRating ? parseFloat(data.meta.imdbRating) : 0;
              return raw > 0 ? raw.toFixed(1) : '';
            });
        const altType = prefType === 'series' ? 'movie' : 'series';
        return fetchFromHost('v3-cinemeta.strem.io', prefType)
          .then(val => val || fetchFromHost('v3-cinemeta.strem.io', altType))
          .then(val => val || fetchFromHost('cinemeta-live.strem.io', prefType))
          .then(val => {
            if (val || prefType === 'series') return val;
            return fetchJsonSafe('https://movies-api.accel.li/api/v2/list_movies.json?query_term=' + encodeURIComponent(imdbIdVal) + '&limit=1')
              .then((yts) => {
                const mv = yts && yts.data && Array.isArray(yts.data.movies) && yts.data.movies[0];
                const raw = mv && mv.rating ? parseFloat(mv.rating) : 0;
                return raw > 0 ? raw.toFixed(1) : '';
              });
          });
      };
      const fetchRatingByTitle = (titleStr, yearNum, prefType) => {
        const q = encodeURIComponent(String(titleStr || '').trim());
        const searchCinemeta = (tName) =>
          fetchJsonSafe('https://v3-cinemeta.strem.io/catalog/' + tName + '/top/search=' + q + '.json')
            .then((data) => {
              const metas = data && Array.isArray(data.metas) ? data.metas : [];
              if (!metas.length) return null;
              let best = metas[0];
              if (yearNum) {
                const yrMatch = metas.find(m => {
                  const ym = String(m.releaseInfo || m.year || '').match(/\b(19\d{2}|20\d{2})\b/);
                  return ym && Math.abs(Number(ym[1]) - yearNum) <= 1;
                });
                if (yrMatch) best = yrMatch;
              }
              const matchedId = String(best.imdb_id || best.id || '');
              const raw = best.imdbRating ? parseFloat(best.imdbRating) : 0;
              return { id: /^tt\d+$/i.test(matchedId) ? matchedId : '', rating: raw > 0 ? raw.toFixed(1) : '', type: tName };
            });
        return searchCinemeta(prefType).then(hit => {
          if (hit && (hit.rating || hit.id)) return hit;
          return searchCinemeta(prefType === 'series' ? 'movie' : 'series');
        }).then(hit => {
          if (!hit) return { rating: '', id: '' };
          if (hit.rating) return { rating: hit.rating, id: hit.id };
          if (hit.id) {
            return fetchRatingByImdbId(hit.id, hit.type || prefType).then(val => ({ rating: val || '', id: hit.id }));
          }
          return { rating: '', id: '' };
        });
      };
      const pump = () => {
        while (window.__mfRatingRunning < 8 && window.__mfRatingQueue.length > 0) {
          const job = window.__mfRatingQueue.shift();
          const cbs = window.__mfRatingInFlight.get(job.key) || [];
          const live = cbs.filter(fn => !fn.card || fn.card.isConnected);
          if (rCache[job.key]) {
            live.forEach(fn => fn(rCache[job.key], ''));
            window.__mfRatingInFlight.delete(job.key);
            continue;
          }
          if (!live.length) {
            window.__mfRatingInFlight.delete(job.key);
            continue;
          }
          window.__mfRatingRunning++;
          const work = job.imdbId
            ? fetchRatingByImdbId(job.imdbId, job.cType).then(val => ({ rating: val || '', id: job.imdbId }))
            : fetchRatingByTitle(job.title, job.year, job.cType);
          work.then((res) => {
            const val = res && res.rating ? res.rating : '';
            const resolvedId = res && res.id ? res.id : '';
            if (!val && job.old) {
              (window.__mfRatingInFlight.get(job.key) || []).forEach(fn => fn(job.old, ''));
            }
            if (val) {
              rCache[job.key] = val;
              if (resolvedId) rCache[resolvedId] = val;
              scheduleCacheFlush();
              const liveCbs = window.__mfRatingInFlight.get(job.key) || [];
              liveCbs.forEach(fn => fn(val, resolvedId));
            }
          }).catch(() => {}).finally(() => {
            window.__mfRatingRunning--;
            window.__mfRatingInFlight.delete(job.key);
            pump();
          });
        }
      };
      const enqueueCardRating = () => {
        if (card.querySelector('.nf-poster-rating')) return;
        if (rCache[jobKey]) {
          applyBadge(rCache[jobKey], '');
          return;
        }
        if (window.__mfRatingInFlight.has(jobKey)) {
          window.__mfRatingInFlight.get(jobKey).push(applyBadge);
        } else {
          window.__mfRatingInFlight.set(jobKey, [applyBadge]);
          // Prioritize newly visible cards at the front so on-screen rows load immediately
          window.__mfRatingQueue.unshift({
            key: jobKey,
            imdbId: hasImdbId ? item.imdbId : '',
            title: item.title || '',
            year: Number(item.year) || 0,
            old: oldRating || window.__mfRatingOld[jobKey] || '',
            cType
          });
          setTimeout(pump, 0);
        }
      };
      if (eagerRating) {
        enqueueCardRating();
      } else if (typeof IntersectionObserver !== 'undefined') {
        if (!window.__mfRatingObserver) {
          window.__mfRatingObserver = new IntersectionObserver((entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const el = entry.target;
              window.__mfRatingObserver.unobserve(el);
              if (typeof el.__enqueueRating === 'function') {
                const fn = el.__enqueueRating;
                el.__enqueueRating = null;
                fn();
              }
            }
          }, { rootMargin: '260px 180px' });
        }
        card.__enqueueRating = enqueueCardRating;
        window.__mfRatingObserver.observe(card);
      } else {
        enqueueCardRating();
      }
    }

    if (isItemWatched(item)) {
      const wTag = document.createElement('span');
      wTag.className = 'nf-poster-watched';
      wTag.textContent = '✓';
      card.appendChild(wTag);
    }

    const myR = getPersonalRating(getTitleKey(item), item);
    if (myR) {
      const rTag = document.createElement('span');
      rTag.className = 'nf-poster-myrate';
      rTag.textContent = '★ ' + myR.score;
      card.appendChild(rTag);
    }

    card.__tvItem = item;
    card.dataset.tvKey = getTitleKey(item);
    const cap = document.createElement('div');
    cap.className = 'tv-poster-caption';
    cap.textContent = item.title ? (item.title + (item.yearText ? (' (' + item.yearText + ')') : '')) : '';
    card.appendChild(cap);

    // Long-press (450ms) or contextmenu opens quick action sheet
    let lpTimer = null;
    let lpTriggered = false;
    let startX = 0;
    let startY = 0;
    const cancelLp = () => {
      if (lpTimer) {
        clearTimeout(lpTimer);
        lpTimer = null;
      }
    };
    card.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      lpTriggered = false;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      cancelLp();
      lpTimer = setTimeout(() => {
        lpTimer = null;
        lpTriggered = true;
        openPosterQuickMenu(item);
      }, 450);
    }, { passive: true });
    card.addEventListener('touchmove', (e) => {
      if (!lpTimer || !e.touches || e.touches.length !== 1) return;
      if (Math.abs(e.touches[0].clientX - startX) > 10 || Math.abs(e.touches[0].clientY - startY) > 10) {
        cancelLp();
      }
    }, { passive: true });
    card.addEventListener('touchend', cancelLp, { passive: true });
    card.addEventListener('touchcancel', cancelLp, { passive: true });
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      cancelLp();
      lpTriggered = true;
      openPosterQuickMenu(item);
    });
    card.addEventListener('click', (e) => {
      if (lpTriggered) {
        lpTriggered = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      openMovieDetails(item);
    });
    return card;
  }

  let renderedCardKeys = [];
  let lastRenderedTile = null;
  const cardKeyOf = (item) => (item && (item.imdbId || item.url || ((item.title || '') + ':' + (item.year || '')))) || '';

  // appendOnly: infinite scroll adds the new tiles instead of rebuilding the whole grid.
  function renderMovieCards(items, appendOnly) {
    const applyHide = settings.hideWatched && queryState.scope !== 'watchlist' && !queryState.person;
    const visible = applyHide ? items.filter(x => !isItemSeen(x)) : items;
    // Keep complete grid rows while more catalog pages are available (responsive cols)
    const gridCols = (document.body && document.body.classList.contains('is-tv'))
      ? 6
      : (window.innerWidth >= 960 ? 5 : (window.innerWidth >= 720 ? 4 : 3));
    const toRender = (canLoadMoreCatalog && visible.length >= gridCols)
      ? visible.slice(0, Math.floor(visible.length / gridCols) * gridCols)
      : visible;
    els.resultCount.textContent = formatTitleCount(toRender.length);
    const n = renderedCardKeys.length;
    const canAppend = appendOnly
      && n > 0
      && n <= toRender.length
      && lastRenderedTile && lastRenderedTile.parentNode === els.results
      && els.results.childElementCount === n
      && renderedCardKeys.every((k, i) => k === cardKeyOf(toRender[i]));
    if (canAppend) {
      const frag = document.createDocumentFragment();
      for (const item of toRender.slice(n)) {
        lastRenderedTile = createPosterTile(item);
        frag.appendChild(lastRenderedTile);
        renderedCardKeys.push(cardKeyOf(item));
      }
      els.results.appendChild(frag);
      return;
    }
    renderedCardKeys = [];
    lastRenderedTile = null;
    renderFeaturedHero(visible);
    els.results.textContent = '';
    els.searchSummary.hidden = true;
    if (applyHide && items.length > 0 && visible.length === 0) {
      renderAllWatchedEmpty(items.length, els.results);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const item of toRender) {
      lastRenderedTile = createPosterTile(item);
      frag.appendChild(lastRenderedTile);
      renderedCardKeys.push(cardKeyOf(item));
    }
    els.results.appendChild(frag);
  }

  // ---- CAST STATE RENDERING ----

  function renderCastState(state) {
    const connected = Boolean(state.connected);
    const playing = state.playerState === 'PLAYING';
    const activeMedia = connected && state.playerState && state.playerState !== 'IDLE' && Boolean(state.title);
    const deviceLabel = state.deviceName || 'Google TV';

    els.castHeaderBtn.classList.toggle('connected', connected);
    if (els.detailCastBtn) els.detailCastBtn.classList.toggle('connected', connected);
    els.connectedBanner.hidden = !connected;
    els.connectedBannerText.textContent = t('connectedTo', { device: deviceLabel });
    els.remoteLiveDot.hidden = !connected;

    els.remoteEmptyState.hidden = activeMedia;
    els.remoteActiveCard.hidden = !activeMedia;
    if (!activeMedia) {
      els.remoteEmptyTitle.textContent = connected ? t('connectedTo', { device: deviceLabel }) : t('remoteNotConnected');
      els.remoteEmptySub.textContent = connected ? t('remoteConnectedSub') : t('remoteNotConnectedSub');
    }

    els.remoteStatePill.textContent = !activeMedia
      ? t('stateReady')
      : state.playerState === 'PLAYING' ? t('statePlaying')
      : state.playerState === 'PAUSED' ? t('statePaused')
      : t('stateBuffering');

    els.remoteTitle.textContent = activeMedia ? state.title : '';
    els.remoteSubtitle.textContent = activeMedia ? (state.subtitle || deviceLabel) : '';

    if (activeMedia && state.posterUrl) {
      els.remotePoster.src = state.posterUrl;
      els.remotePoster.hidden = false;
      els.remotePosterPlaceholder.hidden = true;
      if (els.remoteBackdrop) {
        const safePoster = safeCssBgUrl(state.posterUrl);
        els.remoteBackdrop.style.backgroundImage = safePoster ? ('url("' + safePoster + '")') : 'none';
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
    els.miniPlayPause.textContent = '';
    els.miniPlayPause.appendChild(createSvgPathIcon(playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z', 18));

    if (els.btnMute) {
      els.btnMute.setAttribute('aria-pressed', String(Boolean(state.muted)));
    }

    if (activeMedia) {
      els.miniTitle.textContent = state.title;
      els.miniMeta.textContent = deviceLabel + ' · ' + catalog.formatTime(pos) + (dur > 0 ? ' / ' + catalog.formatTime(dur) : '');
    }
    if (currentMovie && activeTab === 'movie') renderMovieControls();
    syncRemoteMovieControls();
    updateMiniPlayerVisibility();
    if (connected !== lastRenderedConnected) {
      lastRenderedConnected = connected;
      updateReconnectButton();
    }
  }
  let lastRenderedConnected = null;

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

  async function openAudioSheet(recastOnChange) {
    if (recastOnChange) adoptCastMovieAsCurrent();
    if (!currentMovie) return;
    const movieRef = currentMovie;
    // If background KinoGo check is still in flight, wait briefly so cross-source English shows up
    if (movieRef.provider === 'rezka' && movieRef._kinogoAltPromise && !movieRef._kinogoAltData) {
      try {
        await Promise.race([
          movieRef._kinogoAltPromise,
          new Promise(res => setTimeout(res, 1500))
        ]);
      } catch (_) {}
      if (currentMovie !== movieRef) return;
    }
    const opts = getUnifiedAudioOptions(movieRef);
    openSheet(
      t('sheetAudio'),
      opts,
      String(movieRef.selectedTranslatorId || ''),
      (val) => {
        if (recastOnChange) showToast(t('toastSwitchingAudioTv'));
        selectUnifiedAudioOption(movieRef, val, { recastOnChange: Boolean(recastOnChange) });
      }
    );
  }

  function openSeasonSheet(castImmediately) {
    if (castImmediately) adoptCastMovieAsCurrent();
    if (!currentMovie) return;
    openSheet(
      t('sheetSeason'),
      currentMovie.seasons.map(s => ({ value: s.id, label: s.name })),
      currentMovie.selectedSeason,
      (val) => {
        currentMovie.selectedSeason = val;
        const eps = getEpisodesForSeason(val);
        currentMovie.selectedEpisode = eps[0] ? eps[0].episode : '1';
        renderMovieHeader();
        renderRichEpisodesList();
        syncRemoteMovieControls();
        if (castImmediately) showToast(t('toastLoadingEpTv'));
        refreshStreamsForSelection(castImmediately ? 'castFresh' : null);
      }
    );
  }

  function openEpisodeSheet(castImmediately) {
    if (castImmediately) adoptCastMovieAsCurrent();
    if (!currentMovie) return;
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    const opts = [];
    if (currentMovie.seasons.length > 1) {
      const sObj = currentMovie.seasons.find(s => String(s.id) === String(currentMovie.selectedSeason));
      opts.push({
        value: '__season__',
        label: t('sheetSeason') + ' · ' + (sObj ? sObj.name : ('S' + (currentMovie.selectedSeason || '1'))) + ' ▾'
      });
    }
    for (const e of eps) {
      const watched = isKeyWatched(getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, e.episode));
      opts.push({ value: e.episode, label: (watched ? '✓ ' : '') + e.name });
    }
    openSheet(
      t('sheetEpisode'),
      opts,
      currentMovie.selectedEpisode,
      (val) => {
        if (val === '__season__') {
          openSeasonSheet(castImmediately);
          return;
        }
        currentMovie.selectedEpisode = val;
        renderMovieHeader();
        syncRemoteMovieControls();
        if (castImmediately) showToast(t('toastLoadingEpTv'));
        refreshStreamsForSelection(castImmediately ? 'castFresh' : null);
      }
    );
  }

  function openQualitySheet(recastOnChange) {
    if (recastOnChange) adoptCastMovieAsCurrent();
    if (!currentMovie || !currentMovie.streams.length) return;
    openSheet(
      t('sheetQuality'),
      currentMovie.streams.map((s, idx) => ({ value: String(idx), label: s.quality })),
      String(currentMovie.selectedQualityIndex),
      (val) => {
        currentMovie.selectedQualityIndex = Number(val);
        renderMovieControls();
        if (recastOnChange) {
          showToast(t('toastSwitchingQualityTv'));
          castCurrentMovie(lastCastState.positionSec || 0);
        }
      }
    );
  }

  function openCollectionsSheet() {
    const opts = Object.keys(COLLECTION_CONFIGS).map((key) => ({
      value: key,
      label: t(COLLECTION_CONFIGS[key].i18nKey)
    }));
    openSheet(t('sheetCuratedLists'), opts, queryState.collectionKey || '', (val) => {
      selectCollection(val);
    });
  }

  async function openOnlineSubtitlesSheet(isRemote) {
    if (!currentMovie || !currentMovie.imdbId) {
      showToast(t('toastNoImdbSubs'));
      return;
    }
    const movieRef = currentMovie;
    showToast(t('toastSearchingSubs'));
    const url = imdb.buildOpenSubtitlesUrl(
      movieRef.isSeries ? 'series' : 'movie',
      movieRef.imdbId,
      movieRef.selectedSeason,
      movieRef.selectedEpisode
    );
    const json = await fetchJsonSafe(url);
    if (currentMovie !== movieRef) return;
    const found = imdb.parseOpenSubtitlesResponse(json);
    if (!found.length) {
      showToast(t('toastNoOnlineSubs'));
      return;
    }
    openSheet(
      t('sheetOnlineSubs'),
      found.map((s, idx) => ({ value: String(idx), label: s.label })),
      '',
      (val) => {
        const picked = found[Number(val)];
        if (!picked || currentMovie !== movieRef) return;
        let idx = currentMovie.subtitles.findIndex(x => x.url === picked.url);
        if (idx < 0) {
          currentMovie.subtitles.push(picked);
          idx = currentMovie.subtitles.length - 1;
        }
        currentMovie.selectedSubtitleIndex = idx;
        renderMovieControls();
        syncRemoteMovieControls();
        showToast(t('toastSubSelected', { label: picked.label }));
        if (isRemote && lastCastState.connected) {
          castCurrentMovie(lastCastState.positionSec || 0);
        }
      }
    );
  }

  function openSubtitleSyncSheet(isRemote) {
    if (!currentMovie) return;
    const opts = [
      { value: '-2000', label: t('syncEarlier2') },
      { value: '-500', label: t('syncEarlierHalf') },
      { value: 'reset', label: t('syncReset') },
      { value: '500', label: t('syncLaterHalf') },
      { value: '2000', label: t('syncLater2') }
    ];
    openSheet(t('sheetSubSync', { off: formatSubOffset(currentMovie.subtitleOffsetMs) }), opts, '', (val) => {
      if (val === 'reset') currentMovie.subtitleOffsetMs = 0;
      else currentMovie.subtitleOffsetMs = (currentMovie.subtitleOffsetMs || 0) + Number(val);
      renderMovieControls();
      syncRemoteMovieControls();
      showToast(t('toastSubSyncSet', { off: formatSubOffset(currentMovie.subtitleOffsetMs) }));
      if (isRemote && lastCastState.connected && currentMovie.selectedSubtitleIndex >= 0) {
        castCurrentMovie(lastCastState.positionSec || 0);
      }
    });
  }

  function openSubtitlesSheet(isRemote) {
    if (isRemote) adoptCastMovieAsCurrent();
    const tracks = Array.isArray(lastCastState.tracks) ? lastCastState.tracks : [];
    const hasMovie = Boolean(currentMovie);
    const opts = [{ value: '-1', label: t('off') }];
    let currentVal = '-1';

    if (isRemote && tracks.length > 0) {
      for (const tr of tracks) opts.push({ value: 'track:' + tr.id, label: tr.name });
      currentVal = lastCastState.activeTrackId > 0 ? ('track:' + lastCastState.activeTrackId) : '-1';
    } else if (hasMovie) {
      for (let i = 0; i < currentMovie.subtitles.length; i++) {
        opts.push({ value: 'idx:' + i, label: currentMovie.subtitles[i].label });
      }
      currentVal = currentMovie.selectedSubtitleIndex >= 0 ? ('idx:' + currentMovie.selectedSubtitleIndex) : '-1';
    }

    if (hasMovie && currentMovie.imdbId) {
      opts.push({ value: '__online__', label: t('optFindOnlineSubs') });
    }
    if (hasMovie) {
      opts.push({ value: '__sync__', label: t('optSubSync', { off: formatSubOffset(currentMovie.subtitleOffsetMs) }) });
    }

    openSheet(t('sheetSubtitles'), opts, currentVal, (val) => {
      if (val === '__online__') {
        openOnlineSubtitlesSheet(isRemote);
        return;
      }
      if (val === '__sync__') {
        openSubtitleSyncSheet(isRemote);
        return;
      }
      if (val === '-1') {
        const wasOn = Boolean(currentMovie && currentMovie.selectedSubtitleIndex >= 0);
        if (currentMovie) {
          currentMovie.selectedSubtitleIndex = -1;
          rememberShowSubtitle(currentMovie);
        }
        if (isRemote && native) {
          if (lastCastState.protocol === 'dlna') {
            // DLNA TVs take captions only with the media URL: reload without them at the same position.
            if (wasOn && lastCastState.connected) castCurrentMovie(lastCastState.positionSec || 0);
          } else {
            native.setSubtitleTrack(-1);
          }
        }
      } else if (val.startsWith('track:')) {
        const trackId = Number(val.slice(6));
        if (native) native.setSubtitleTrack(trackId);
        if (currentMovie && Array.isArray(currentMovie.subtitles)) {
          const idx = trackId - 1;
          if (idx >= 0 && idx < currentMovie.subtitles.length) {
            currentMovie.selectedSubtitleIndex = idx;
            rememberShowSubtitle(currentMovie);
          }
        }
      } else if (val.startsWith('idx:') && currentMovie) {
        currentMovie.selectedSubtitleIndex = Number(val.slice(4));
        rememberShowSubtitle(currentMovie);
        if (isRemote && lastCastState.connected) {
          castCurrentMovie(lastCastState.positionSec || 0);
        }
      }
      renderMovieControls();
      syncRemoteMovieControls();
    });
  }

  function nativeSleepState() {
    if (!native || !native.getTvSleepTimerJson) return null;
    try { return JSON.parse(native.getTvSleepTimerJson() || '{}'); } catch (_) { return null; }
  }

  function clearRemoteSleep() {
    remoteSleepDeadlineMs = 0;
    if (remoteSleepTimer) {
      clearInterval(remoteSleepTimer);
      remoteSleepTimer = null;
    }
    if (native && native.setTvSleepTimer) native.setTvSleepTimer(0, false);
    updateRemoteSleepBtn();
  }

  function updateRemoteSleepBtn() {
    if (!els.btnRemoteSleep) return;
    const st = nativeSleepState();
    const unit = settings.lang === 'ru' ? 'м' : 'm';
    if (st && st.endOfMedia) {
      els.btnRemoteSleep.textContent = t('sleepBtn') + ' · ' + t('sleepEndShort');
    } else if (st && st.remainingMs > 0) {
      els.btnRemoteSleep.textContent = t('sleepBtn') + ' · ' + Math.max(1, Math.ceil(st.remainingMs / 60000)) + unit;
    } else if (!st && remoteSleepDeadlineMs > Date.now()) {
      els.btnRemoteSleep.textContent = t('sleepBtn') + ' · ' + Math.max(1, Math.ceil((remoteSleepDeadlineMs - Date.now()) / 60000)) + unit;
    } else {
      els.btnRemoteSleep.textContent = t('sleepBtn');
    }
  }

  // The timer lives in the background service, so it fires even when the phone is locked and
  // the WebView is paused. The JS interval only refreshes the button label.
  function openRemoteSleepSheet() {
    const opts = [
      { value: '0', label: t('sleepOff') },
      { value: 'end', label: t('sleepEndOfTitle') },
      { value: '15', label: t('sleepMins', { m: 15 }) },
      { value: '30', label: t('sleepMins', { m: 30 }) },
      { value: '45', label: t('sleepMins', { m: 45 }) },
      { value: '60', label: t('sleepMins', { m: 60 }) },
      { value: '90', label: t('sleepMins', { m: 90 }) }
    ];
    openSheet(t('sleepTimerTitle'), opts, '', (val) => {
      clearRemoteSleep();
      if (val === '0') return;
      if (native && native.setTvSleepTimer) {
        if (val === 'end') native.setTvSleepTimer(0, true);
        else native.setTvSleepTimer(Number(val) || 0, false);
      } else {
        const mins = Number(val) || 0;
        if (mins <= 0) return;
        remoteSleepDeadlineMs = Date.now() + mins * 60 * 1000;
      }
      updateRemoteSleepBtn();
      remoteSleepTimer = setInterval(() => {
        const st = nativeSleepState();
        const active = st ? (st.endOfMedia || st.remainingMs > 0) : remoteSleepDeadlineMs > Date.now();
        if (!st && remoteSleepDeadlineMs && Date.now() >= remoteSleepDeadlineMs) {
          remoteSleepDeadlineMs = 0;
          if (native && native.stopPlayback) native.stopPlayback();
          showToast(t('sleepPausedToast'));
        }
        if (!active) {
          clearInterval(remoteSleepTimer);
          remoteSleepTimer = null;
        }
        updateRemoteSleepBtn();
      }, 15000);
    });
  }

  // ---- EVENT WIRING ----

  els.castHeaderBtn.addEventListener('click', () => native && native.openCastPicker());
  els.detailCastBtn.addEventListener('click', () => native && native.openCastPicker());
  els.openSearchBtn.addEventListener('click', () => switchTab('search'));
  els.searchBackBtn.addEventListener('click', () => {
    clearTimeout(searchDebounceTimer);
    searchSeq++;
    switchTab('find');
  });
  els.detailBackBtn.addEventListener('click', () => switchTab((prevTab === 'search' || prevTab === 'downloads' || prevTab === 'history' || prevTab === 'remote' || prevTab === 'live') ? prevTab : 'find'));
  els.bannerDisconnectBtn.addEventListener('click', () => {
    clearRemoteSleep();
    if (native) native.disconnectCast();
  });
  els.tabFind.addEventListener('click', () => switchTab('find'));
  if (els.tabLive) els.tabLive.addEventListener('click', () => switchTab('live'));
  els.tabHistory.addEventListener('click', () => switchTab('history'));
  els.tabDownloads.addEventListener('click', () => switchTab('downloads'));
  els.tabRemote.addEventListener('click', () => switchTab('remote'));

  // ---- LIVE TV (IPTV) ----
  const LIVE_FAVS_KEY = 'mf_iptv_favs_v1';
  const LIVE_CUSTOM_URL_KEY = 'mf_iptv_custom_url_v1';
  const LIVE_HEALTH_KEY = 'mf_iptv_health_v1';
  const LIVE_HEALTH_TTL_MS = 30 * 60 * 1000;
  const liveState = {
    sourceId: '',
    query: '',
    hideDead: true,
    cacheBySource: new Map(),
    verifiedBySource: new Map(),
    favMap: null,
    healthMap: Object.create(null),
    healthMeta: Object.create(null),
    healthSaveTimer: null,
    isChecking: false,
    autoVerifySeq: 0,
    launchInFlight: false,
    loadingSafetyTimer: null,
    searchTimer: null,
    activeChannel: null,
    activeList: [],
    activeIndex: -1
  };
  const LIVE_VERIFIED_TTL_MS = 20 * 60 * 1000;

  function loadLiveHealthCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(LIVE_HEALTH_KEY) || '{}');
      const now = Date.now();
      for (const [u, rec] of Object.entries(parsed || {})) {
        if (rec && (rec.s === 'ok' || rec.s === 'dead') && (now - Number(rec.t || 0)) < LIVE_HEALTH_TTL_MS) {
          liveState.healthMap[u] = rec.s;
          liveState.healthMeta[u] = rec;
        }
      }
    } catch (_) {}
  }
  loadLiveHealthCache();

  function markLiveHealth(url, status) {
    if (!url || (status !== 'ok' && status !== 'dead')) return;
    liveState.healthMap[url] = status;
    liveState.healthMeta[url] = { s: status, t: Date.now() };
    clearTimeout(liveState.healthSaveTimer);
    liveState.healthSaveTimer = setTimeout(() => {
      try {
        const now = Date.now();
        const out = {};
        const entries = Object.entries(liveState.healthMeta).filter(([, r]) => r && (now - Number(r.t || 0)) < LIVE_HEALTH_TTL_MS);
        for (const [u, r] of entries.slice(-400)) out[u] = r;
        localStorage.setItem(LIVE_HEALTH_KEY, JSON.stringify(out));
      } catch (_) {}
    }, 600);
  }

  function showLiveLoading(channelName, subText) {
    if (!els.liveLoadingOverlay) return;
    if (els.liveLoadingTitle) els.liveLoadingTitle.textContent = channelName || t('liveTitle');
    if (els.liveLoadingSub) els.liveLoadingSub.textContent = subText || t('liveConnecting');
    els.liveLoadingOverlay.hidden = false;
    clearTimeout(liveState.loadingSafetyTimer);
    liveState.loadingSafetyTimer = setTimeout(hideLiveLoading, 14000);
  }

  function hideLiveLoading() {
    clearTimeout(liveState.loadingSafetyTimer);
    liveState.loadingSafetyTimer = null;
    if (els.liveLoadingOverlay) els.liveLoadingOverlay.hidden = true;
  }

  function loadLiveFavs() {
    if (liveState.favMap) return liveState.favMap;
    try {
      const parsed = JSON.parse(localStorage.getItem(LIVE_FAVS_KEY) || '{}');
      liveState.favMap = (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      liveState.favMap = {};
    }
    return liveState.favMap;
  }

  function saveLiveFavs() {
    try {
      localStorage.setItem(LIVE_FAVS_KEY, JSON.stringify(loadLiveFavs()));
    } catch (_) {}
  }

  function getCustomIptvUrl() {
    try { return (localStorage.getItem(LIVE_CUSTOM_URL_KEY) || '').trim(); } catch (_) { return ''; }
  }

  function setCustomIptvUrl(url) {
    try {
      if (url) localStorage.setItem(LIVE_CUSTOM_URL_KEY, url);
      else localStorage.removeItem(LIVE_CUSTOM_URL_KEY);
    } catch (_) {}
    liveState.cacheBySource.delete('custom');
    liveState.cacheBySource.delete('favorites');
  }

  function toggleLiveFavorite(ch) {
    if (!ch || !ch.id) return;
    const favs = loadLiveFavs();
    if (favs[ch.id]) {
      delete favs[ch.id];
      showToast(t('liveRemovedFav'));
    } else {
      favs[ch.id] = {
        id: ch.id,
        name: ch.name,
        logo: ch.logo || '',
        group: ch.group || '',
        curated: Boolean(ch.curated),
        heightHint: Number(ch.heightHint || ch.verifiedHeight) || 0,
        streams: ch.streams || []
      };
      showToast(t('liveAddedFav'));
    }
    saveLiveFavs();
    liveState.cacheBySource.delete('favorites');
    renderLiveChannels();
  }

  function renderLiveCategoryChips() {
    if (!els.liveCategoriesRow || !iptv) return;
    const existing = els.liveCategoriesRow.querySelectorAll('button[data-live-src]');
    if (existing.length === iptv.PLAYLIST_SOURCES.length) {
      existing.forEach((btn, idx) => {
        const src = iptv.PLAYLIST_SOURCES[idx];
        btn.classList.toggle('is-active', liveState.sourceId === src.id);
        btn.textContent = t(src.labelKey);
      });
      return;
    }
    els.liveCategoriesRow.textContent = '';
    for (const src of iptv.PLAYLIST_SOURCES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.liveSrc = src.id;
      btn.className = 'nf-pill' + (liveState.sourceId === src.id ? ' is-active' : '');
      btn.textContent = t(src.labelKey);
      btn.addEventListener('click', () => {
        if (liveState.sourceId === src.id) return;
        liveState.sourceId = src.id;
        liveState.hideDead = src.id !== 'favorites' && src.id !== 'custom';
        renderLiveCategoryChips();
        openLiveTvTab();
      });
      els.liveCategoriesRow.appendChild(btn);
    }
  }

  async function loadLiveSource(sourceId) {
    if (!iptv) return [];
    if (sourceId === 'favorites') {
      return Object.values(loadLiveFavs());
    }
    if (liveState.cacheBySource.has(sourceId)) {
      return liveState.cacheBySource.get(sourceId);
    }
    let urls = [];
    if (sourceId === 'custom') {
      const customUrl = getCustomIptvUrl();
      if (customUrl) urls = [customUrl];
    } else {
      const meta = iptv.PLAYLIST_SOURCES.find(s => s.id === sourceId);
      if (meta) {
        urls = Array.isArray(meta.urls) && meta.urls.length ? meta.urls : (meta.url ? [meta.url] : []);
      }
    }
    const lists = [];
    if (iptv.getCuratedChannels) {
      const curated = iptv.getCuratedChannels(sourceId);
      if (curated.length) lists.push(curated);
    }
    if (urls.length) {
      const fetched = await Promise.all(urls.map(u => nativeFetchText(u).catch(() => '')));
      for (const text of fetched) {
        if (text) lists.push(iptv.parseM3u(text, sourceId));
      }
    }
    const parsed = lists.length > 1 ? iptv.mergeChannels(lists) : (lists[0] || []);
    liveState.cacheBySource.set(sourceId, parsed);
    return parsed;
  }

  async function probeLiveUrl(streamUrl, timeoutMs) {
    if (!streamUrl) return false;
    try {
      const txt = await Promise.race([
        nativeFetchText(streamUrl),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs || 4200))
      ]);
      const body = String(txt || '').trim();
      if (!body) {
        markLiveHealth(streamUrl, 'dead');
        return false;
      }
      const head = body.slice(0, 480).toLowerCase();
      if (head.startsWith('<!doctype') || head.startsWith('<html') || head.includes('<title>403') || head.includes('<title>404')) {
        markLiveHealth(streamUrl, 'dead');
        return false;
      }
      if (/(?:rtk_block|zabava-block|\/blocked\/|geo[-_]?block)/i.test(body)) {
        markLiveHealth(streamUrl, 'dead');
        return false;
      }
      const isM3u = /\.m3u8?(\?|$)/i.test(streamUrl);
      const isStaticLoop = isM3u && /#EXT-X-ENDLIST\b/i.test(body);
      const ok = isM3u ? (body.includes('#EXTM3U') && !isStaticLoop) : body.length > 0;
      markLiveHealth(streamUrl, ok ? 'ok' : 'dead');
      return ok;
    } catch (_) {
      markLiveHealth(streamUrl, 'dead');
      return false;
    }
  }

  async function probeChannelAlive(ch) {
    if (!ch || !Array.isArray(ch.streams) || !ch.streams.length) return false;
    const limit = Math.min(ch.streams.length, 3);
    for (let i = 0; i < limit; i++) {
      const u = ch.streams[i] && ch.streams[i].url;
      if (!u) continue;
      if (liveState.healthMap[u] === 'ok') return true;
      if (liveState.healthMap[u] === 'dead') continue;
      if (await probeLiveUrl(u)) return true;
    }
    return false;
  }

  function buildLivePlayerUrl(s) {
    if (!s || !s.url) return '';
    const frags = [];
    if (s.userAgent) frags.push('mf_ua=' + encodeURIComponent(s.userAgent));
    if (s.referer) frags.push('mf_ref=' + encodeURIComponent(s.referer));
    if (!frags.length) return s.url;
    const sep = s.url.includes('#') ? '&' : '#';
    return s.url + sep + frags.join('&');
  }

  async function launchLiveChannel(ch, channelList) {
    if (!ch || !Array.isArray(ch.streams) || !ch.streams.length || liveState.launchInFlight) return;
    const mySeq = (liveState.launchSeq || 0) + 1;
    liveState.launchSeq = mySeq;
    liveState.launchInFlight = true;
    showLiveLoading(ch.name, t('liveConnecting'));
    let chosen = null;
    try {
      const limit = Math.min(ch.streams.length, 6);
      for (let i = 0; i < limit; i++) {
        if (liveState.launchSeq !== mySeq) return;
        const cand = ch.streams[i];
        if (!cand || !cand.url) continue;
        if (liveState.healthMap[cand.url] === 'dead') continue;
        if (i > 0) showLiveLoading(ch.name, t('liveTryingBackup'));
        if (liveState.healthMap[cand.url] === 'ok' || await probeLiveUrl(cand.url, 4800)) {
          if (liveState.launchSeq !== mySeq) return;
          chosen = cand;
          break;
        }
      }
      if (liveState.launchSeq !== mySeq) return;
      if (!chosen) {
        hideLiveLoading();
        showToast(t('liveStreamFailed'));
        renderLiveChannels();
        return;
      }

      const tvConnected = Boolean(lastCastState && lastCastState.connected);
      if (tvConnected && native && native.castDirect) {
        native.castDirect(
          chosen.url,
          ch.name,
          ch.group || t('liveTitle'),
          ch.logo || '',
          'application/x-mpegURL',
          chosen.referer || '',
          0
        );
        hideLiveLoading();
        showToast(t('liveCastHint', { tv: lastCastState.deviceName || 'TV' }));
        return;
      }

      if (native && native.playOnPhoneV5) {
        const list = Array.isArray(channelList) && channelList.length ? channelList : getDisplayedLiveChannels();
        const idx = list.findIndex(item => item && item.id === ch.id);
        liveState.activeList = list.slice();
        liveState.activeIndex = idx >= 0 ? idx : 0;
        liveState.activeChannel = ch;
        const canZap = liveState.activeList.length > 1;
        const usableStreams = [chosen].concat(
          ch.streams.filter(s => s && s !== chosen && liveState.healthMap[s.url] !== 'dead')
        );
        const streamList = usableStreams.map((s, idx2) => ({
          quality: usableStreams.length > 1 ? ('Stream ' + (idx2 + 1)) : (ch.verifiedHeight ? (ch.verifiedHeight + 'p') : 'Live'),
          url: buildLivePlayerUrl(s),
          mp4Url: ''
        }));
        native.playOnPhoneV5(
          buildLivePlayerUrl(chosen),
          '',
          ch.name,
          chosen.referer || '',
          0,
          JSON.stringify(streamList.map(s => s.quality)),
          JSON.stringify(streamList),
          0,
          '[]',
          '',
          '[]',
          -1,
          0,
          canZap,
          canZap,
          'live_' + ch.id,
          '',
          false,
          '',
          '',
          false,
          String(settings.lang || 'en'),
          String(ch.logo || '')
        );
        setTimeout(hideLiveLoading, 450);
        return;
      }
      hideLiveLoading();
      window.open(chosen.url, '_blank', 'noopener');
    } finally {
      liveState.launchInFlight = false;
    }
  }

  async function handleSeamlessLiveChannelSwitch(delta, deliver) {
    const list = Array.isArray(liveState.activeList) ? liveState.activeList : [];
    if (list.length <= 1) {
      deliver({ error: t('liveStreamFailed') });
      return;
    }
    const len = list.length;
    const startIdx = liveState.activeIndex >= 0 ? liveState.activeIndex : 0;
    const maxTries = Math.min(len - 1, 6);
    for (let step = 1; step <= maxTries; step++) {
      const nextIdx = (startIdx + delta * step + len * 10) % len;
      const nextCh = list[nextIdx];
      if (!nextCh || !Array.isArray(nextCh.streams) || !nextCh.streams.length) continue;
      let chosen = null;
      for (const cand of nextCh.streams) {
        if (!cand || !cand.url || liveState.healthMap[cand.url] === 'dead') continue;
        if (liveState.healthMap[cand.url] === 'ok' || await probeLiveUrl(cand.url, 3200)) {
          chosen = cand;
          break;
        }
      }
      if (!chosen) continue;
      liveState.activeIndex = nextIdx;
      liveState.activeChannel = nextCh;
      const usableStreams = [chosen].concat(
        nextCh.streams.filter(s => s && s !== chosen && liveState.healthMap[s.url] !== 'dead')
      );
      const streamList = usableStreams.map((s, idx2) => ({
        quality: usableStreams.length > 1 ? ('Stream ' + (idx2 + 1)) : (nextCh.verifiedHeight ? (nextCh.verifiedHeight + 'p') : 'Live'),
        url: buildLivePlayerUrl(s),
        mp4Url: ''
      }));
      deliver({
        streamUrl: buildLivePlayerUrl(chosen),
        fallbackUrl: '',
        referer: chosen.referer || '',
        title: nextCh.name,
        streamsJson: JSON.stringify(streamList),
        qualityIndex: 0,
        translatorsJson: '[]',
        translatorId: '',
        subtitlesJson: '[]',
        subtitleIndex: -1,
        hasPrev: len > 1,
        hasNext: len > 1,
        mediaKey: 'live_' + nextCh.id,
        resumeMs: 0
      });
      return;
    }
    deliver({ error: t('liveStreamFailed') });
  }

  function getDisplayedLiveChannels() {
    if (!iptv) return [];
    const srcId = liveState.sourceId;
    let pool = [];
    if (srcId === 'favorites') {
      pool = Object.values(loadLiveFavs());
    } else if (srcId === 'custom') {
      pool = liveState.cacheBySource.get('custom') || [];
    } else {
      const ver = liveState.verifiedBySource.get(srcId);
      pool = (ver && Array.isArray(ver.channels)) ? ver.channels : [];
    }
    const favMap = loadLiveFavs();
    return iptv.filterChannels(pool, {
      query: liveState.query,
      onlyFavorites: srcId === 'favorites',
      favIds: Object.keys(favMap),
      hideDead: liveState.hideDead,
      healthMap: liveState.healthMap
    });
  }

  function renderLiveChannels() {
    if (!els.liveChannelGrid || !iptv) return;
    const favMap = loadLiveFavs();
    const filtered = getDisplayedLiveChannels();

    const focusedChId = (isTvMode && document.activeElement && document.activeElement.dataset)
      ? (document.activeElement.dataset.liveId || '')
      : '';
    const visible = filtered.slice(0, 180);
    els.liveChannelGrid.textContent = '';

    if (els.liveStatusMsg) {
      els.liveStatusMsg.hidden = false;
      els.liveStatusMsg.textContent = filtered.length > 0
        ? (t('liveChannelCount', { n: filtered.length }) + (isTvMode ? ('  ·  ' + t('liveTvFavHint')) : ''))
        : (liveState.sourceId === 'custom' && !getCustomIptvUrl()
            ? t('liveCustomEmpty')
            : (liveState.sourceId === 'favorites' ? t('liveFavEmpty') : t('liveEmpty')));
    }

    for (const ch of visible) {
      const card = document.createElement('div');
      card.className = 'live-card';
      card.dataset.liveId = ch.id || '';
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const allDead = ch.streams.length > 0 && ch.streams.every(s => liveState.healthMap[s.url] === 'dead');
      if (allDead) card.classList.add('is-dead');

      const logoWrap = document.createElement('div');
      logoWrap.className = 'live-card-logo';
      if (ch.logo) {
        const img = document.createElement('img');
        img.referrerPolicy = 'no-referrer';
        img.src = ch.logo;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => {
          img.remove();
          logoWrap.classList.add('is-fallback');
          logoWrap.textContent = iptv.getChannelInitials(ch.name);
        });
        logoWrap.appendChild(img);
      } else {
        logoWrap.classList.add('is-fallback');
        logoWrap.textContent = iptv.getChannelInitials(ch.name);
      }

      const body = document.createElement('div');
      body.className = 'live-card-body';

      const title = document.createElement('div');
      title.className = 'live-card-title';
      title.textContent = ch.name;

      body.appendChild(title);
      if (ch.group || ch.verifiedHeight) {
        const meta = document.createElement('div');
        meta.className = 'live-card-meta';
        if (ch.verifiedHeight >= 720) {
          const resBadge = document.createElement('span');
          resBadge.className = 'live-res-badge' + (ch.verifiedHeight >= 1080 ? ' is-fhd' : '');
          resBadge.textContent = ch.verifiedHeight >= 1080 ? '1080p' : '720p';
          meta.appendChild(resBadge);
        }
        if (ch.group) {
          const grp = document.createElement('span');
          grp.className = 'live-card-group';
          grp.textContent = ch.group;
          meta.appendChild(grp);
        }
        body.appendChild(meta);
      }

      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      const isFav = Boolean(favMap[ch.id]);
      favBtn.className = 'live-fav-btn' + (isFav ? ' is-fav' : '');
      favBtn.textContent = isFav ? '★' : '☆';
      favBtn.setAttribute('aria-label', ch.name);
      favBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleLiveFavorite(ch);
      });

      card.appendChild(logoWrap);
      card.appendChild(body);
      card.appendChild(favBtn);

      card.addEventListener('click', () => launchLiveChannel(ch, visible));
      card.__tvLongPressFn = () => toggleLiveFavorite(ch);
      card.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          launchLiveChannel(ch, visible);
        }
      });

      els.liveChannelGrid.appendChild(card);
    }
    if (focusedChId && isTvMode && activeTab === 'live' && window.TvNav) {
      const match = els.liveChannelGrid.querySelector('.live-card[data-live-id="' + CSS.escape(focusedChId) + '"]')
        || els.liveChannelGrid.querySelector('.live-card')
        || els.liveCategoriesRow.querySelector('.nf-pill.is-active');
      if (match) window.TvNav.focusElement(match, false);
    }
  }

  async function probeLiveBatchHd(candidates, minHeight) {
    if (!Array.isArray(candidates) || !candidates.length) return {};
    const reqMinH = typeof minHeight === 'number' ? minHeight : 720;
    if (native && native.probeLiveChannels) {
      try {
        const payload = candidates.map(ch => ({
          id: ch.id,
          curated: Boolean(ch.curated),
          streams: (ch.streams || []).slice(0, 3).map(s => ({
            url: s.url,
            referer: s.referer || '',
            userAgent: s.userAgent || '',
            heightHint: Number(s.heightHint || ch.heightHint) || 0
          }))
        }));
        const raw = await callNativeAsync(id => native.probeLiveChannels(id, JSON.stringify(payload), reqMinH));
        return JSON.parse(raw || '{}') || {};
      } catch (_) {
        return {};
      }
    }
    // Fallback JS prober when running outside Android
    const out = {};
    for (let i = 0; i < candidates.length; i += 6) {
      const slice = candidates.slice(i, i + 6);
      await Promise.all(slice.map(async (ch) => {
        for (const s of (ch.streams || []).slice(0, 2)) {
          if (!s || !s.url) continue;
          const ok = await probeLiveUrl(s.url, 3500);
          if (ok) {
            out[ch.id] = { id: ch.id, ok: true, url: s.url, height: Number(s.heightHint || ch.heightHint) || 720 };
            break;
          }
        }
      }));
    }
    return out;
  }

  function applyVerifiedProbeResults(candidates, probeMap) {
    const verified = [];
    for (const ch of candidates) {
      const res = probeMap && probeMap[ch.id];
      if (!res || !res.ok || !res.url) {
        for (const s of (ch.streams || [])) markLiveHealth(s.url, 'dead');
        continue;
      }
      const h = Number(res.height) || 720;
      if (h < 720) continue;
      markLiveHealth(res.url, 'ok');
      const bestStream = ch.streams.find(s => s.url === res.url) || ch.streams[0];
      const orderedStreams = [bestStream].concat(ch.streams.filter(s => s !== bestStream));
      verified.push(Object.assign({}, ch, {
        verifiedHeight: h,
        streams: orderedStreams
      }));
    }
    verified.sort((a, b) => {
      const ac = a.curated ? 1 : 0;
      const bc = b.curated ? 1 : 0;
      if (ac !== bc) return bc - ac;
      const ah = a.verifiedHeight || 0;
      const bh = b.verifiedHeight || 0;
      if (ah !== bh) return bh - ah;
      return 0;
    });
    return verified;
  }

  async function openLiveTvTab() {
    if (!iptv || !els.viewLive) return;
    if (!liveState.sourceId) {
      const hasFavs = Object.keys(loadLiveFavs()).length > 0;
      liveState.sourceId = hasFavs ? 'favorites' : 'movies';
      liveState.hideDead = liveState.sourceId !== 'favorites' && liveState.sourceId !== 'custom';
    }
    renderLiveCategoryChips();
    const mySource = liveState.sourceId;
    if (mySource === 'favorites' || mySource === 'custom') {
      if (mySource === 'custom' && !getCustomIptvUrl()) {
        renderLiveChannels();
        return;
      }
      if (mySource === 'custom' && !liveState.cacheBySource.has('custom')) {
        if (els.liveStatusMsg) {
          els.liveStatusMsg.hidden = false;
          els.liveStatusMsg.textContent = t('liveLoading');
        }
        if (els.liveChannelGrid) els.liveChannelGrid.textContent = '';
        try { await loadLiveSource('custom'); } catch (_) {}
      }
      if (liveState.sourceId === mySource) {
        renderLiveChannels();
        if (isTvMode && activeTab === 'live' && window.TvNav) window.TvNav.refresh();
      }
      return;
    }

    const cachedVer = liveState.verifiedBySource.get(mySource);
    if (cachedVer && (Date.now() - cachedVer.ts) < LIVE_VERIFIED_TTL_MS) {
      renderLiveChannels();
      if (isTvMode && activeTab === 'live' && window.TvNav) window.TvNav.refresh();
      return;
    }

    const seq = ++liveState.autoVerifySeq;
    if (els.liveStatusMsg) {
      els.liveStatusMsg.hidden = false;
      els.liveStatusMsg.textContent = t('liveVerifyingHd');
    }
    if (els.liveChannelGrid) els.liveChannelGrid.textContent = '';

    let rawAll = [];
    try {
      rawAll = await loadLiveSource(mySource);
    } catch (_) {
      if (seq === liveState.autoVerifySeq && liveState.sourceId === mySource && els.liveStatusMsg) {
        els.liveStatusMsg.textContent = t('toastConnectionError');
      }
      return;
    }
    if (seq !== liveState.autoVerifySeq || liveState.sourceId !== mySource) return;

    const curatedList = rawAll.filter(ch => ch && ch.curated);
    const communityList = rawAll
      .filter(ch => ch && !ch.curated && (!ch.heightHint || ch.heightHint >= 720))
      .sort((a, b) => (b.heightHint || 0) - (a.heightHint || 0))
      .slice(0, 40);

    const verifiedMap = new Map();
    const commitVerified = () => {
      const arr = Array.from(verifiedMap.values()).sort((a, b) => {
        const ac = a.curated ? 1 : 0;
        const bc = b.curated ? 1 : 0;
        if (ac !== bc) return bc - ac;
        const ah = a.verifiedHeight || 0;
        const bh = b.verifiedHeight || 0;
        if (ah !== bh) return bh - ah;
        return 0;
      });
      liveState.verifiedBySource.set(mySource, { ts: Date.now(), channels: arr });
      if (seq === liveState.autoVerifySeq && liveState.sourceId === mySource) {
        renderLiveChannels();
        if (isTvMode && activeTab === 'live' && window.TvNav) window.TvNav.refresh();
      }
    };

    // Phase 1: Verify curated HD channels first (~1-2s) so top 1080p channels appear fast
    if (curatedList.length) {
      const p1 = await probeLiveBatchHd(curatedList);
      if (seq !== liveState.autoVerifySeq || liveState.sourceId !== mySource) return;
      for (const ch of applyVerifiedProbeResults(curatedList, p1)) {
        verifiedMap.set(ch.id, ch);
      }
      if (verifiedMap.size > 0) commitVerified();
    }

    // Phase 2: Verify community HD candidates in parallel batches and only append live >=720p channels
    if (communityList.length) {
      if (els.liveStatusMsg && verifiedMap.size === 0) {
        els.liveStatusMsg.textContent = t('liveVerifyingHd');
      }
      for (let i = 0; i < communityList.length; i += 20) {
        if (seq !== liveState.autoVerifySeq || liveState.sourceId !== mySource) return;
        const batch = communityList.slice(i, i + 20).filter(ch => !verifiedMap.has(ch.id));
        if (!batch.length) continue;
        const p2 = await probeLiveBatchHd(batch);
        if (seq !== liveState.autoVerifySeq || liveState.sourceId !== mySource) return;
        let added = 0;
        for (const ch of applyVerifiedProbeResults(batch, p2)) {
          if (!verifiedMap.has(ch.id)) {
            verifiedMap.set(ch.id, ch);
            added++;
          }
        }
        if (added > 0) commitVerified();
      }
    }
    commitVerified();
  }

  async function checkVisibleLiveChannels() {
    if (!iptv || liveState.isChecking) return;
    liveState.isChecking = true;
    if (els.liveCheckBtn) {
      if (isTvMode && els.liveCheckBtn.classList.contains('tv-focus') && window.TvNav) {
        window.TvNav.focusElement(els.liveCustomUrlBtn || els.liveChannelGrid.querySelector('.live-card'), false);
      }
      els.liveCheckBtn.disabled = true;
    }
    try {
      const srcId = liveState.sourceId;
      liveState.verifiedBySource.delete(srcId);
      liveState.cacheBySource.delete(srcId);
      if (srcId === 'favorites' || srcId === 'custom') {
        const activeList = srcId === 'favorites'
          ? Object.values(loadLiveFavs())
          : (await loadLiveSource('custom').catch(() => []));
        if (srcId === 'favorites' && iptv.getCuratedChannels && Array.isArray(iptv.PLAYLIST_SOURCES)) {
          const curatedById = new Map();
          for (const src of iptv.PLAYLIST_SOURCES) {
            for (const c of (iptv.getCuratedChannels(src.id) || [])) {
              if (c && c.id && !curatedById.has(c.id)) curatedById.set(c.id, c);
            }
          }
          for (const ch of activeList) {
            const fresh = ch && curatedById.get(ch.id);
            if (fresh) {
              ch.streams = fresh.streams.map(s => Object.assign({}, s));
              ch.curated = true;
              ch.heightHint = Number(fresh.heightHint || ch.heightHint) || 0;
            }
          }
        }
        for (const ch of activeList) {
          if (ch && Array.isArray(ch.streams)) {
            for (const s of ch.streams) {
              if (s && s.url) {
                delete liveState.healthMap[s.url];
                delete liveState.healthMeta[s.url];
              }
            }
          }
        }
        if (activeList.length > 0) {
          if (els.liveStatusMsg) {
            els.liveStatusMsg.hidden = false;
            els.liveStatusMsg.textContent = t('liveVerifyingHd');
          }
          const probeRes = await probeLiveBatchHd(activeList, 0);
          if (liveState.sourceId !== srcId) return;
          for (const ch of activeList) {
            if (!ch || !Array.isArray(ch.streams)) continue;
            const hit = probeRes && probeRes[ch.id];
            if (hit && hit.ok && hit.url) {
              markLiveHealth(hit.url, 'ok');
              const winIdx = ch.streams.findIndex(s => s && s.url === hit.url);
              if (winIdx > 0) {
                const win = ch.streams.splice(winIdx, 1)[0];
                ch.streams.unshift(win);
              }
              if (Number(hit.height) > 0) ch.verifiedHeight = Number(hit.height);
            } else {
              for (const s of ch.streams) {
                if (s && s.url) markLiveHealth(s.url, 'dead');
              }
            }
          }
          if (srcId === 'favorites') saveLiveFavs();
        }
        renderLiveChannels();
        if (isTvMode && activeTab === 'live' && window.TvNav) window.TvNav.refresh();
      } else {
        await openLiveTvTab();
      }
    } finally {
      liveState.isChecking = false;
      if (els.liveCheckBtn) els.liveCheckBtn.disabled = false;
    }
  }

  if (els.liveSearchInput) {
    els.liveSearchInput.addEventListener('input', () => {
      liveState.query = els.liveSearchInput.value;
      clearTimeout(liveState.searchTimer);
      liveState.searchTimer = setTimeout(() => renderLiveChannels(), 150);
    });
  }
  if (els.liveCheckBtn) {
    els.liveCheckBtn.addEventListener('click', () => checkVisibleLiveChannels());
  }
  if (els.liveCustomUrlBtn) {
    els.liveCustomUrlBtn.addEventListener('click', () => {
      openInputModal(t('livePromptTitle'), t('livePromptPlaceholder'), getCustomIptvUrl(), async (val) => {
        const clean = String(val || '').trim();
        setCustomIptvUrl(clean);
        if (clean) {
          liveState.sourceId = 'custom';
          liveState.hideDead = false;
          await openLiveTvTab();
          const count = (liveState.cacheBySource.get('custom') || []).length;
          showToast(t('livePlaylistSaved', { n: count }));
        } else {
          renderLiveChannels();
        }
      });
    });
  }

  // Watch History controls
  els.historyFilterInput.addEventListener('input', () => {
    historyUiState.query = els.historyFilterInput.value;
    els.historyFilterClearBtn.hidden = !historyUiState.query.trim();
    clearTimeout(historyFilterTimer);
    historyFilterTimer = setTimeout(() => renderWatchHistory(), 150);
  });
  els.historyFilterClearBtn.addEventListener('click', () => {
    els.historyFilterInput.value = '';
    historyUiState.query = '';
    els.historyFilterClearBtn.hidden = true;
    renderWatchHistory();
    if (isTvMode && window.TvNav) window.TvNav.focusElement(els.historyFilterInput, false);
  });
  els.historyControlsRow.querySelectorAll('[data-htype]').forEach((btn) => {
    btn.addEventListener('click', () => {
      historyUiState.type = btn.dataset.htype || 'all';
      renderWatchHistory();
    });
  });
  els.historySortBtn.addEventListener('click', () => {
    openSheet(
      t('sheetHistorySort'),
      [
        { value: 'newest', label: t('historySortNewest') },
        { value: 'oldest', label: t('historySortOldest') },
        { value: 'title', label: t('historySortTitle') },
        { value: 'most_watched', label: t('historySortMost') }
      ],
      historyUiState.sort,
      (val) => {
        historyUiState.sort = val;
        renderWatchHistory();
      }
    );
  });
  els.clearWatchHistoryBtn.addEventListener('click', () => {
    const count = loadWatchHistory().length;
    if (!count) return;
    openSheet(
      t('confirmClearAllTitle'),
      [
        { value: 'clear', label: t('confirmClearAllBtn', { n: count }) },
        { value: 'cancel', label: t('cancel') }
      ],
      '',
      (val) => {
        if (val === 'clear') {
          const hist = loadWatchHistory();
          if (hist.length > 0) {
            const tombstones = loadSyncTombstones(HISTORY_REMOVED_KEY);
            const now = Date.now();
            for (const entry of hist) {
              const hKey = (store && store.watchHistoryIdentityKey)
                ? store.watchHistoryIdentityKey(entry)
                : playbackIdentityKey(entry);
              if (hKey) tombstones[hKey] = now;
            }
            saveSyncTombstones(HISTORY_REMOVED_KEY, tombstones);
          }
          saveWatchHistory([]);
          renderWatchHistory();
          scheduleSilentTvSync();
          showToast(t('toastHistoryCleared'));
        }
      }
    );
  });

  els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(searchDebounceTimer);
    runSearch(els.searchInput.value, false);
  });
  els.searchInput.addEventListener('input', () => {
    const val = els.searchInput.value.trim();
    els.searchClearBtn.hidden = !val;
    clearTimeout(searchDebounceTimer);
    if (!val) {
      searchSeq++;
      renderSearchTopSuggestions();
      return;
    }
    if (val.length >= 2 && !/^https?:\/\//i.test(val)) {
      searchDebounceTimer = setTimeout(() => {
        runSearch(val, true);
      }, 350);
    } else {
      searchSeq++;
    }
  });
  els.searchClearBtn.addEventListener('click', () => {
    clearTimeout(searchDebounceTimer);
    searchSeq++;
    els.searchInput.value = '';
    els.searchClearBtn.hidden = true;
    renderSearchTopSuggestions();
    if (isTvMode && window.TvNav) window.TvNav.focusElement(els.searchInput, false);
    else { try { els.searchInput.focus(); } catch (_) {} }
  });

  els.featuredHero.addEventListener('click', () => {
    if (featuredItem) openMovieDetails(featuredItem);
  });
  els.featuredPlayBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!featuredItem) return;
    const ch = featuredItem._continueHero;
    if (ch && !featuredItem.url && !featuredItem.imdbId && ch.streamUrl) {
      const rSec = ch.positionSec || 0;
      if (lastCastState.connected && native && native.castDirect) {
        native.castDirect(
          ch.streamUrl, featuredItem.title, ch.quality || '', featuredItem.posterUrl || '',
          ch.mimeType || 'application/x-mpegurl', ch.referer || '', rSec
        );
        switchTab('remote');
      } else if (native && native.playOnPhoneFull) {
        native.playOnPhoneFull(
          ch.streamUrl, featuredItem.title, ch.referer || '', rSec, '[]', 0, '[]', '', '[]', -1, false, false, ch.mediaKey || ''
        );
      } else if (native && native.playOnPhone) {
        native.playOnPhone(ch.streamUrl, featuredItem.title, ch.referer || '', rSec);
      }
      return;
    }
    openMovieDetails(Object.assign({}, featuredItem, { autoPlay: true }));
  });
  if (els.featuredDetailsBtn) {
    els.featuredDetailsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (featuredItem) openMovieDetails(featuredItem);
    });
  }
  els.featuredSaveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!featuredItem) return;
    const saved = toggleWatchlist(featuredItem);
    els.featuredSaveBtn.textContent = saved ? t('myListSaved') : t('myListAdd');
    if (displayedItems.length > 0) renderMovieCards(displayedItems);
  });

  els.homeNavPills.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => selectScope(btn.dataset.scope));
  });
  els.surpriseMeBtn.addEventListener('click', () => openSurpriseMe());
  if (els.homeHideWatchedIconBtn) els.homeHideWatchedIconBtn.addEventListener('click', toggleHideWatched);
  if (els.searchHideWatchedBtn) els.searchHideWatchedBtn.addEventListener('click', toggleHideWatched);
  if (els.continueSeeAllBtn) {
    els.continueSeeAllBtn.addEventListener('click', () => switchTab('history'));
  }

  els.filterRatingBtn.addEventListener('click', () => {
    const opts = imdb.RATINGS.map(r => ({ value: r.value, label: i18n ? i18n.translateRating(r.value, r.label) : r.label }));
    openSheet(t('sheetMinRating'), opts, queryState.minRating, (val) => {
      queryState.minRating = val;
      runImdbQuery(false);
    });
  });
  els.filterGenreBtn.addEventListener('click', () => {
    const opts = imdb.GENRES.map(g => ({ value: g.value, label: i18n ? i18n.translateGenre(g.value, g.label) : g.label }));
    openSheet(t('sheetGenre'), opts, queryState.genre, (val) => {
      queryState.genre = val;
      runImdbQuery(false);
    });
  });
  els.filterYearBtn.addEventListener('click', () => {
    const opts = imdb.YEARS.map(y => ({ value: y.value, label: i18n ? i18n.translateYear(y.value, y.label) : y.label }));
    openSheet(t('sheetYear'), opts, queryState.year, (val) => {
      queryState.year = val;
      runImdbQuery(false);
    });
  });
  els.filterSortBtn.addEventListener('click', () => {
    const opts = imdb.SORTS.map(s => ({ value: s.value, label: i18n ? i18n.translateSort(s.value, s.label) : s.label }));
    openSheet(t('sheetSort'), opts, queryState.sort, (val) => {
      queryState.sort = val;
      runImdbQuery(false);
    });
  });
  els.filterResetBtn.addEventListener('click', () => {
    if (queryState.scope === 'collection' && queryState.collectionKey) selectCollection(queryState.collectionKey);
    else selectScope(queryState.scope === 'kids' ? 'kids' : (queryState.scope === 'series' ? 'series' : 'movies'));
    if (isTvMode && window.TvNav) window.TvNav.focusFirst(els.viewFind);
  });
  function triggerLoadMoreCatalog() {
    if (activeTab !== 'find' || !canLoadMoreCatalog || isLoadingMoreCatalog || els.loadMoreBtn.hidden) return;
    queryState.page += 1;
    runImdbQuery(true);
  }

  els.loadMoreBtn.addEventListener('click', () => triggerLoadMoreCatalog());

  if (typeof IntersectionObserver !== 'undefined' && els.loadMoreBtn) {
    infiniteObserver = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        triggerLoadMoreCatalog();
      }
    }, { rootMargin: '500px 0px' });
    infiniteObserver.observe(els.loadMoreBtn);
  } else {
    window.addEventListener('scroll', () => {
      if ((window.innerHeight + window.scrollY) >= (document.documentElement.scrollHeight - 500)) {
        triggerLoadMoreCatalog();
      }
    }, { passive: true });
  }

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
    if (queryState.scope === 'watchlist') {
      runImdbQuery(false);
    } else if (displayedItems.length > 0) {
      renderMovieCards(displayedItems);
    }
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
      showToast(t('toastAndroidOnly'));
    }
  });
  els.detailTrailerBtn.addEventListener('click', () => {
    if (!currentMovie || !currentMovie.trailerId) return;
    if (native && native.openYouTubeTrailer) native.openYouTubeTrailer(currentMovie.trailerId);
    else window.open('https://www.youtube.com/watch?v=' + encodeURIComponent(currentMovie.trailerId), '_blank');
  });
  els.detailDesc.addEventListener('click', () => els.detailDesc.classList.toggle('expanded'));
  els.movieOpenWebBtn.addEventListener('click', () => {
    if (currentMovie) openInWebOverlay(currentMovie.url, currentMovie.title, currentMovie.posterUrl);
  });
  els.qualityPickerBtn.addEventListener('click', () => openQualitySheet(false));
  els.audioPickerBtn.addEventListener('click', () => openAudioSheet(false));
  els.seasonPickerBtn.addEventListener('click', () => openSeasonSheet());
  els.episodesSeasonBtn.addEventListener('click', () => openSeasonSheet());
  els.episodePickerBtn.addEventListener('click', () => openEpisodeSheet(false));
  els.subPickerBtn.addEventListener('click', () => openSubtitlesSheet(false));
  if (els.mirrorSwitchBtn) els.mirrorSwitchBtn.addEventListener('click', () => openMirrorSwitchSheet());
  els.detailTabEpisodes.addEventListener('click', () => {
    if (currentMovie) currentMovie._tabUserPicked = true;
    selectDetailTab('episodes');
  });
  els.detailTabSimilar.addEventListener('click', () => {
    if (currentMovie) currentMovie._tabUserPicked = true;
    selectDetailTab('similar');
  });
  els.detailTabInfo.addEventListener('click', () => {
    if (currentMovie) currentMovie._tabUserPicked = true;
    selectDetailTab('info');
  });
  els.detailPlayBtn.addEventListener('click', () => {
    if (currentMovie && currentMovie.isLoadingStreams) {
      currentMovie.autoPlay = true;
      showToast(t('toastPlayingTitle', { title: currentMovie.title || 'Movie' }));
      return;
    }
    if (lastCastState.connected) castCurrentMovie();
    else launchCurrentMovieOnPhone();
  });
  els.detailDownloadBtn.addEventListener('click', () => openDownloadQualitySheet());

  // Remote
  els.remoteNextPlayBtn.addEventListener('click', () => {
    const act = tvAutoNextAction || (() => stepEpisode(1, 'tv'));
    cancelTvAutoNext();
    act();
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
  if (els.btnRemoteSeasonPicker) els.btnRemoteSeasonPicker.addEventListener('click', () => openSeasonSheet(true));
  els.btnRemoteEpisodePicker.addEventListener('click', () => openEpisodeSheet(true));
  els.remoteQualityBtn.addEventListener('click', () => openQualitySheet(true));
  els.remoteAudioBtn.addEventListener('click', () => openAudioSheet(true));
  els.remoteSubBtn.addEventListener('click', () => openSubtitlesSheet(true));
  els.btnStopCast.addEventListener('click', () => {
    clearRemoteSleep();
    if (native) native.stopPlayback();
  });
  if (els.btnRemoteSleep) els.btnRemoteSleep.addEventListener('click', () => openRemoteSleepSheet());
  els.btnOpenMovieFromRemote.addEventListener('click', () => {
    adoptCastMovieAsCurrent();
    switchTab(currentMovie ? 'movie' : 'find');
  });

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
  ['touchcancel', 'pointercancel', 'blur'].forEach((ev) => {
    els.seekSlider.addEventListener(ev, () => { isSeeking = false; });
  });

  function stepVolume(delta) {
    if (els.btnMute) els.btnMute.setAttribute('aria-pressed', 'false');
    if (lastCastState) lastCastState.muted = false;
    if (native && native.adjustVolume) {
      native.adjustVolume(delta);
    }
  }

  function attachVolumeStepper(btn, delta) {
    if (!btn) return;
    let holdDelay = null;
    let repeatTimer = null;
    let handledPointer = false;
    const stopRepeat = () => {
      if (holdDelay) { clearTimeout(holdDelay); holdDelay = null; }
      if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handledPointer = true;
      stopRepeat();
      stepVolume(delta);
      holdDelay = setTimeout(() => {
        repeatTimer = setInterval(() => stepVolume(delta), 140);
      }, 360);
    });
    btn.addEventListener('pointerup', stopRepeat);
    ['pointercancel', 'pointerleave', 'blur'].forEach((ev) => {
      btn.addEventListener(ev, () => {
        stopRepeat();
        handledPointer = false;
      });
    });
    btn.addEventListener('click', (e) => {
      if (handledPointer) {
        handledPointer = false;
        e.preventDefault();
        return;
      }
      stepVolume(delta);
    });
  }

  els.btnMute.addEventListener('click', () => {
    if (native) native.toggleMute();
  });
  attachVolumeStepper(els.btnVolDown, -0.05);
  attachVolumeStepper(els.btnVolUp, 0.05);

  function clearSavedAudioLocksForPrefChange() {
    try {
      const map = loadShowPrefsMap();
      let touched = false;
      for (const k of Object.keys(map)) {
        if (map[k] && map[k].audio) {
          delete map[k].audio;
          touched = true;
        }
      }
      if (touched) localStorage.setItem(SHOW_PREFS_KEY, JSON.stringify(map));
    } catch (_) {}
    try {
      const cont = loadContinueList();
      let touched = false;
      for (const item of cont) {
        if (item && item.translatorId) {
          item.translatorId = '';
          touched = true;
        }
      }
      if (touched) localStorage.setItem(CONTINUE_KEY, JSON.stringify(cont));
    } catch (_) {}
    try {
      const hist = loadWatchHistory();
      let touched = false;
      for (const item of hist) {
        if (item && item.translatorId) {
          item.translatorId = '';
          touched = true;
        }
      }
      if (touched) saveWatchHistory(hist);
    } catch (_) {}
  }

  async function reapplyPreferredAudioToCurrentMovie() {
    if (!currentMovie || currentMovie.isLoadingStreams) return;
    if (!settings.prefAudio || settings.prefAudio === 'default') return;
    const movieRef = currentMovie;
    const matched = imdb.matchPreferredAudio(movieRef.translators, settings.prefAudio);
    if (matched) {
      if (String(matched.id) !== String(movieRef.selectedTranslatorId)) {
        movieRef.selectedTranslatorId = String(matched.id);
        await refreshStreamsForSelection();
      }
      return;
    }
    if (movieRef.provider === 'kinogo' && movieRef._rezkaSnapshot && Array.isArray(movieRef._rezkaSnapshot.translators)) {
      const rezkaMatch = imdb.matchPreferredAudio(movieRef._rezkaSnapshot.translators, settings.prefAudio);
      if (rezkaMatch) {
        await selectUnifiedAudioOption(movieRef, 'rezka:' + rezkaMatch.id, { recastOnChange: false });
        return;
      }
    }
    if (movieRef.provider !== 'kinogo' && native && native.loadKinoGoMovie) {
      movieRef._kinogoTried = false;
      els.detailStatus.hidden = false;
      els.detailStatus.textContent = t('tryingKinoGo');
      const ok = await tryLoadFromKinoGo(movieRef, {
        savedSeason: movieRef.selectedSeason,
        savedEpisode: movieRef.selectedEpisode
      }, { requirePreferredAudio: settings.prefAudio });
      if (currentMovie !== movieRef) return;
      if (!ok) {
        movieRef.isLoadingStreams = false;
        els.detailStatus.hidden = true;
        renderMovieControls();
      }
    }
  }

  // Settings (instant auto-save on every change — no Save button needed)
  function persistSettingsFromDialog() {
    const prevLang = settings.lang;
    const prevPrefAudio = settings.prefAudio;
    const prevMl = Boolean(settings.mlSyncEnabled);
    const prevKidsAge = settings.kidsAge || '9';
    const nextVals = {
      theme: els.themeModeSelect.value,
      kidsAge: els.kidsAgeSelect ? els.kidsAgeSelect.value : (settings.kidsAge || '9'),
      lang: els.appLangSelect.value,
      prefAudio: els.prefAudioSelect.value,
      prefQuality: els.prefQualitySelect.value,
      prefSub: els.prefSubSelect.value,
      mirror: els.mirrorInput.value,
      backupMirrors: els.backupMirrorsInput.value,
      autoNext: els.autoNextCheck.checked,
      autoCleanDownloads: Boolean(els.autoCleanDlCheck && els.autoCleanDlCheck.checked),
      smartOffline: true,
      ratePrompt: true,
      hideWatched: Boolean(settings.hideWatched),
      mdSyncEnabled: Boolean(els.mdSyncEnabledCheck && els.mdSyncEnabledCheck.checked),
      mlSyncEnabled: Boolean(els.mlSyncEnabledCheck && els.mlSyncEnabledCheck.checked),
      useProxy: true
    };
    // These two live in native preferences (the background service and downloader read them).
    if (els.wifiOnlyDlCheck && native && native.setDownloadsWifiOnly) native.setDownloadsWifiOnly(els.wifiOnlyDlCheck.checked);
    if (els.autoPauseCallCheck && native && native.setAutoPauseOnCall) native.setAutoPauseOnCall(els.autoPauseCallCheck.checked);
    const changed = Object.keys(nextVals).some(k => settings[k] !== nextVals[k]);
    if (!changed) return;
    saveSettings(nextVals);
    syncHideWatchedButtons();
    refreshMdSyncUi();
    refreshMlSyncUi();
    if (prevMl !== Boolean(settings.mlSyncEnabled)) {
      refreshAllMlDrivenSections();
      if (settings.mlSyncEnabled) {
        syncMlRecommendationsFromPc(true);
      }
    }
    if (prevLang !== settings.lang) {
      if (displayedItems.length > 0 && queryState.scope !== 'watchlist') renderMovieCards(displayedItems);
      renderHomeRails();
      renderForYouRail();
      if (lastSearchItems.length > 0) renderSearchGrid(lastSearchItems);
    }
    if (prevPrefAudio !== settings.prefAudio) {
      clearSavedAudioLocksForPrefChange();
      reapplyPreferredAudioToCurrentMovie();
    }
    if (prevKidsAge !== (settings.kidsAge || '9') && queryState.scope === 'kids') {
      renderHomeRails();
      runImdbQuery(false);
    }
  }

  els.settingsButton.addEventListener('click', () => {
    els.themeModeSelect.value = settings.theme;
    if (els.kidsAgeSelect) els.kidsAgeSelect.value = settings.kidsAge || '9';
    els.appLangSelect.value = settings.lang;
    els.prefAudioSelect.value = settings.prefAudio;
    els.prefQualitySelect.value = settings.prefQuality;
    els.prefSubSelect.value = settings.prefSub;
    els.mirrorInput.value = settings.mirror;
    els.backupMirrorsInput.value = settings.backupMirrors;
    els.autoNextCheck.checked = settings.autoNext;
    if (els.autoCleanDlCheck) els.autoCleanDlCheck.checked = Boolean(settings.autoCleanDownloads);
    if (els.wifiOnlyDlCheck) {
      els.wifiOnlyDlCheck.checked = Boolean(native && native.isDownloadsWifiOnly && native.isDownloadsWifiOnly());
      els.wifiOnlyDlCheck.closest('label').hidden = !(native && native.setDownloadsWifiOnly);
    }
    if (els.autoPauseCallCheck) {
      els.autoPauseCallCheck.checked = Boolean(native && native.getAutoPauseOnCall && native.getAutoPauseOnCall());
      els.autoPauseCallCheck.closest('label').hidden = !(native && native.setAutoPauseOnCall);
    }
    if (els.mdSyncEnabledCheck) els.mdSyncEnabledCheck.checked = Boolean(settings.mdSyncEnabled);
    if (els.mlSyncEnabledCheck) els.mlSyncEnabledCheck.checked = Boolean(settings.mlSyncEnabled);
    if (els.settingsAdvancedToggle && els.settingsAdvancedBody) {
      els.settingsAdvancedToggle.setAttribute('aria-expanded', 'false');
      els.settingsAdvancedBody.hidden = true;
    }
    refreshMdSyncUi();
    refreshMlSyncUi();
    els.settingsDialog.showModal();
  });
  if (els.settingsAdvancedToggle && els.settingsAdvancedBody) {
    els.settingsAdvancedToggle.addEventListener('click', () => {
      const nextOpen = els.settingsAdvancedBody.hidden;
      els.settingsAdvancedBody.hidden = !nextOpen;
      els.settingsAdvancedToggle.setAttribute('aria-expanded', String(nextOpen));
    });
  }
  [
    els.themeModeSelect,
    els.kidsAgeSelect,
    els.appLangSelect,
    els.prefAudioSelect,
    els.prefQualitySelect,
    els.prefSubSelect,
    els.autoNextCheck,
    els.autoCleanDlCheck,
    els.mdSyncEnabledCheck,
    els.mlSyncEnabledCheck,
    els.mirrorInput,
    els.backupMirrorsInput,
    els.wifiOnlyDlCheck,
    els.autoPauseCallCheck
  ].forEach((ctrl) => {
    if (ctrl) ctrl.addEventListener('change', persistSettingsFromDialog);
  });
  els.settingsDialog.addEventListener('close', () => {
    persistSettingsFromDialog();
    if (window.TvNav && els.sheetBackdrop.hidden && (!els.inputDialog || !els.inputDialog.open)) {
      window.TvNav.restoreFocus();
    }
  });
  els.settingsDialog.addEventListener('click', (e) => {
    if (e.target === els.settingsDialog) els.settingsDialog.close();
  });
  els.exportBackupBtn.addEventListener('click', () => exportLibraryBackup());
  els.importBackupBtn.addEventListener('click', () => {
    if (native && native.importBackupJson) native.importBackupJson();
    else showToast(t('toastAndroidOnly'));
  });
  if (els.mdSyncPickBtn) {
    els.mdSyncPickBtn.addEventListener('click', () => {
      if (native && native.pickMarkdownSyncFile) native.pickMarkdownSyncFile();
      else showToast(t('toastAndroidOnly'));
    });
  }
  if (els.mdSyncImportBtn) {
    els.mdSyncImportBtn.addEventListener('click', () => {
      importFromLinkedMarkdown(true);
    });
  }
  if (els.mdSyncUnlinkBtn) {
    els.mdSyncUnlinkBtn.addEventListener('click', () => {
      if (native && native.unlinkMarkdownSyncFile) native.unlinkMarkdownSyncFile();
      refreshMdSyncUi();
      showToast(t('toastMdUnlinked'));
    });
  }

  // ==== v6.0.0 FEATURES ====

  // --- Not interested ---
  const NOT_INTERESTED_KEY = 'mf_not_interested_v1';
  function loadNotInterested() {
    try { return JSON.parse(localStorage.getItem(NOT_INTERESTED_KEY) || '{}') || {}; } catch (_) { return {}; }
  }
  function markNotInterested(item) {
    const k = getTitleKey(item);
    if (!k) return;
    const map = loadNotInterested();
    map[k] = Date.now();
    localStorage.setItem(NOT_INTERESTED_KEY, JSON.stringify(map));
    forYouItems = forYouItems.filter(x => getTitleKey(x) !== k);
    renderForYouRail();
    renderHomeRails();
    if (queryState.collection === 'forYou') {
      displayedItems = displayedItems.filter(x => getTitleKey(x) !== k);
      renderMovieCards(displayedItems);
    }
    showToast(t('toastNotInterested', { title: item.title || '' }));
  }

  // --- Tonight's Pick (strictly unwatched) ---
  function pickTonight(mood) {
    const ni = loadNotInterested();
    const fresh = (x) => x && !isItemWatched(x) && !ni[getTitleKey(x)];
    const curated = [].concat(...Object.keys(imdb.CURATED_COLLECTIONS || {}).map(k => imdb.CURATED_COLLECTIONS[k] || []));
    const all = forYouItems.concat(displayedItems, curated);
    let pool = [];
    if (mood === 'quick') {
      pool = all.filter(x => fresh(x) && x.type !== 'series' && x.runtimeMin > 0 && x.runtimeMin < 100 && (Number(x.rating) || 0) >= 7.3);
    } else if (mood === 'thriller') {
      pool = all.filter(x => fresh(x) && x.type !== 'series' && (Number(x.rating) || 0) >= 7.0
        && Array.isArray(x.genres) && x.genres.some(g => /thriller|mystery|crime/i.test(g)));
    } else if (mood === 'mini') {
      pool = (imdb.CURATED_COLLECTIONS.miniseries || []).filter(fresh);
    }
    if (!pool.length) {
      showToast(t('toastTonightEmpty'));
      return;
    }
    const picked = pool[Math.floor(Math.random() * pool.length)];
    openMovieDetails(picked);
  }

  // --- Franchise order strip on Details ---
  async function loadFranchiseStrip(movieRef) {
    if (!els.franchiseSection || !movieRef || !movieRef.imdbId) return;
    const url = imdb.buildWikidataFranchiseUrl(movieRef.imdbId);
    if (!url) return;
    const json = await fetchJsonSafe(url);
    if (currentMovie !== movieRef) return;
    let items = imdb.parseWikidataFranchise(json, movieRef.imdbId);
    if (queryState.scope === 'kids' && imdb.filterKidsItems) {
      items = imdb.filterKidsItems(items, settings.kidsAge);
    }
    els.franchiseList.textContent = '';
    if (!items.length) {
      els.franchiseSection.hidden = true;
      return;
    }
    for (const it of items) {
      const tile = createPosterTile(it, 'rail-poster' + (it.isSelf ? ' is-self' : ''));
      els.franchiseList.appendChild(tile);
    }
    els.franchiseSection.hidden = false;
  }

  // --- Unwatched by directors you love (9-10 stars), cached for a day ---
  const DIRECTOR_PICKS_KEY = 'mf_director_picks_v1';
  let directorPicks = [];
  async function loadDirectorPicks(force) {
    try {
      const cached = JSON.parse(localStorage.getItem(DIRECTOR_PICKS_KEY) || 'null');
      if (!force && cached && Array.isArray(cached.items) && Date.now() - cached.at < 24 * 3600 * 1000) {
        directorPicks = cached.items;
        renderHomeRails();
        return;
      }
    } catch (_) {}
    const ratings = loadRatingsMap();
    const loved = Object.keys(ratings)
      .map(k => ratings[k])
      .filter(r => r && Number(r.score) >= 9 && r.type !== 'series' && /^tt\d+$/i.test(r.imdbId || ''))
      .map(r => r.imdbId);
    const url = imdb.buildWikidataDirectorsUrl(loved);
    if (!url) return;
    const json = await fetchJsonSafe(url);
    const items = imdb.parseWikidataDirectorFilms(json);
    if (!items.length) return;
    directorPicks = items;
    try { localStorage.setItem(DIRECTOR_PICKS_KEY, JSON.stringify({ at: Date.now(), items })); } catch (_) {}
    renderHomeRails();
  }
  function getVisibleDirectorPicks() {
    const ni = loadNotInterested();
    return directorPicks.filter(x => !isItemWatched(x) && !getPersonalRating(getTitleKey(x), x) && !ni[getTitleKey(x)]);
  }

  // --- Per-show audio / subtitle memory ---
  const SHOW_PREFS_KEY = 'mf_show_prefs_v1';
  function showPrefsKey(movie) {
    return movie ? (movie.imdbId || String(movie.url || '').replace(/^https?:\/\/[^/]+/, '')) : '';
  }
  function loadShowPrefsMap() {
    try { return JSON.parse(localStorage.getItem(SHOW_PREFS_KEY) || '{}') || {}; } catch (_) { return {}; }
  }
  function getShowPrefs(movie) {
    const k = showPrefsKey(movie);
    return k ? (loadShowPrefsMap()[k] || null) : null;
  }
  function saveShowPrefs(movie, patch) {
    if (!movie || !movie.isSeries) return;
    const k = showPrefsKey(movie);
    if (!k) return;
    const map = loadShowPrefsMap();
    map[k] = Object.assign({}, map[k] || {}, patch);
    localStorage.setItem(SHOW_PREFS_KEY, JSON.stringify(map));
  }
  function rememberShowAudio(movie) {
    const tr = getSelectedTranslatorFor(movie);
    if (tr && tr.name) saveShowPrefs(movie, { audio: tr.name });
  }
  function rememberShowSubtitle(movie) {
    const sub = movie && movie.selectedSubtitleIndex >= 0 ? movie.subtitles[movie.selectedSubtitleIndex] : null;
    saveShowPrefs(movie, { sub: sub ? (sub.lang || sub.label) : 'off' });
  }
  function applyShowSubtitlePref(movie) {
    if (!movie || !movie.isSeries) return;
    const pref = getShowPrefs(movie);
    if (!pref || !pref.sub) return;
    if (pref.sub === 'off') {
      movie.selectedSubtitleIndex = -1;
      return;
    }
    const idx = movie.subtitles.findIndex(x => x.lang === pref.sub || x.label === pref.sub);
    if (idx >= 0) movie.selectedSubtitleIndex = idx;
  }

  // --- Mark whole season watched ---
  function markSeasonWatched() {
    if (!currentMovie || !currentMovie.isSeries) return;
    const eps = getEpisodesForSeason(currentMovie.selectedSeason);
    if (!eps.length) return;
    const allWatched = eps.every(e => isKeyWatched(getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, e.episode)));
    for (const e of eps) setKeyWatched(getEpisodeWatchedKey(currentMovie, currentMovie.selectedSeason, e.episode), !allWatched);
    renderRichEpisodesList();
    renderMovieHeader();
    showToast(allWatched ? t('toastSeasonUnwatched') : t('toastSeasonWatched', { n: eps.length }));
  }

  // --- Post-watch rating prompt ---
  const promptedRatingKeys = new Set();
  function maybePromptRating(movie) {
    if (!settings.ratePrompt || !movie || movie._offline) return;
    const key = getTitleKey(movie);
    if (!key || promptedRatingKeys.has(key)) return;
    promptedRatingKeys.add(key);
    if (getPersonalRating(key, movie)) return;
    openRatingSheet(movie);
    els.sheetTitle.textContent = t('ratePromptTitle', { title: movie.title || '' });
  }

  // --- Smart Play: use a finished download instead of streaming ---
  function trySmartOfflinePlay(target) {
    if (!settings.smartOffline || !currentMovie || !native || !native.findCompletedDownload) return false;
    const mKey = getCurrentMediaKey();
    let dlId = '';
    try { dlId = native.findCompletedDownload(mKey) || ''; } catch (_) { dlId = ''; }
    if (!dlId) return false;
    if (target === 'tv') {
      if (!native.castOfflineDownload) return false;
      castMovie = currentMovie;
      currentMovie._castingOffline = true;
      currentMovie._castStreamUrls = [];
      lastTvAutoNextKey = '';
      native.castOfflineDownload(dlId);
      syncRemoteMovieControls();
      if (lastCastState.connected) switchTab('remote');
    } else {
      if (!native.playOfflineDownload) return false;
      native.playOfflineDownload(dlId);
    }
    showToast(t('toastPlayingDownloaded'));
    return true;
  }

  // --- TV Up Next queue ---
  const TV_QUEUE_KEY = 'mf_tv_queue_v1';
  function loadTvQueue() {
    try { const q = JSON.parse(localStorage.getItem(TV_QUEUE_KEY) || '[]'); return Array.isArray(q) ? q : []; } catch (_) { return []; }
  }
  function saveTvQueue(q) {
    localStorage.setItem(TV_QUEUE_KEY, JSON.stringify(q.slice(0, 30)));
    renderTvQueueRow();
  }
  function addToTvQueue(item) {
    if (!item || !item.title) return;
    const q = loadTvQueue();
    const k = getTitleKey(item);
    if (q.some(x => getTitleKey(x) === k)) {
      showToast(t('queueAlready'));
      return;
    }
    q.push({
      imdbId: item.imdbId || '', url: item.url || '', title: item.title, year: item.year || 0,
      posterUrl: item.posterUrl || '', type: item.type || (item.isSeries ? 'series' : 'movie'),
      genres: Array.isArray(item.genres) ? item.genres.slice(0, 4) : []
    });
    saveTvQueue(q);
    showToast(t('queueAdded', { title: item.title, n: q.length }));
  }
  function playNextFromTvQueue() {
    const q = loadTvQueue();
    const next = q.shift();
    saveTvQueue(q);
    if (!next) return;
    showToast(t('toastLoadingTitle', { title: next.title }));
    openMovieDetails(Object.assign({}, next, { autoPlay: true }));
  }
  function renderTvQueueRow() {
    if (!els.remoteQueueRow) return;
    const q = loadTvQueue();
    els.remoteQueueRow.hidden = q.length === 0;
    els.remoteQueueVal.textContent = q.length
      ? (q[0].title + (q.length > 1 ? ' · +' + (q.length - 1) : ''))
      : '';
  }
  function openTvQueueSheet() {
    const q = loadTvQueue();
    if (!q.length) {
      showToast(t('queueEmpty'));
      return;
    }
    const opts = q.map((x, i) => ({ value: 'rm:' + i, label: (i + 1) + '. ' + x.title + '  ✕' }));
    opts.push({ value: 'playnow', label: '▶ ' + t('queuePlayNow') });
    opts.push({ value: 'clear', label: t('queueClear') });
    openSheet(t('queueTitle'), opts, '', (val) => {
      if (val === 'clear') saveTvQueue([]);
      else if (val === 'playnow') playNextFromTvQueue();
      else if (val.startsWith('rm:')) {
        const cur = loadTvQueue();
        cur.splice(Number(val.slice(3)), 1);
        saveTvQueue(cur);
        if (cur.length) openTvQueueSheet();
      }
    });
  }

  // --- Remote: reconnect, reload stream, speed, subtitle style ---
  function updateReconnectButton() {
    if (!els.remoteReconnectBtn) return;
    let last = null;
    try { last = native && native.getLastTvJson ? JSON.parse(native.getLastTvJson() || '{}') : null; } catch (_) { last = null; }
    const show = Boolean(!lastCastState.connected && last && last.name);
    els.remoteReconnectBtn.hidden = !show;
    if (show) els.remoteReconnectBtn.textContent = '↻ ' + t('reconnectTv', { name: last.name });
  }

  function reloadTvStream() {
    const rm = getRemoteMovie();
    if (!rm || rm._offline || !lastCastState.connected) {
      showToast(t('reloadUnavailable'));
      return;
    }
    adoptCastMovieAsCurrent();
    showToast(t('toastReloadingStream'));
    // Fresh signed links, then recast at the exact second we were at.
    refreshStreamsForSelection('recast');
  }

  function openSpeedSheet() {
    const cur = Number(lastCastState.playbackRate) || 1;
    const opts = [0.75, 1, 1.25, 1.5, 2].map(r => ({ value: String(r), label: r + '×' }));
    openSheet(t('speedTitle'), opts, String(cur), (val) => {
      if (native && native.setTvPlaybackRate) native.setTvPlaybackRate(Number(val) || 1);
    });
  }

  function openSubStyleSheet() {
    let st = { fontScale: 1.0, colorMode: 0, bgMode: 1 };
    try { st = Object.assign(st, JSON.parse(native.getTvSubtitleStyleJson() || '{}')); } catch (_) {}
    const sizes = [{ v: 0.85, k: 'subSizeS' }, { v: 1.0, k: 'subSizeM' }, { v: 1.15, k: 'subSizeL' }, { v: 1.4, k: 'subSizeXL' }];
    const curSize = sizes.reduce((best, x) => Math.abs(x.v - st.fontScale) < Math.abs(best.v - st.fontScale) ? x : best, sizes[1]);
    const mark = (on, lbl) => (on ? '✓ ' : '') + lbl;
    const opts = sizes.map(x => ({ value: 'size:' + x.v, label: mark(x.v === curSize.v, t('subStyleSize') + ': ' + t(x.k)) }));
    opts.push({ value: 'color:0', label: mark(st.colorMode === 0, t('subStyleColor') + ': ' + t('subColorWhite')) });
    opts.push({ value: 'color:1', label: mark(st.colorMode === 1, t('subStyleColor') + ': ' + t('subColorYellow')) });
    opts.push({ value: 'bg:0', label: mark(st.bgMode === 0, t('subStyleBg') + ': ' + t('subBgNone')) });
    opts.push({ value: 'bg:1', label: mark(st.bgMode === 1, t('subStyleBg') + ': ' + t('subBgSemi')) });
    opts.push({ value: 'bg:2', label: mark(st.bgMode === 2, t('subStyleBg') + ': ' + t('subBgSolid')) });
    openSheet(t('subStyleTitle'), opts, 'size:' + curSize.v, (val) => {
      const [kind, raw] = val.split(':');
      if (kind === 'size') st.fontScale = Number(raw);
      if (kind === 'color') st.colorMode = Number(raw);
      if (kind === 'bg') st.bgMode = Number(raw);
      native.setTvSubtitleStyle(st.fontScale, st.colorMode, st.bgMode);
      showToast(t('subStyleSaved'));
    });
  }

  function openRemoteMoreSheet() {
    const isCast = lastCastState.protocol !== 'dlna';
    const opts = [{ value: 'reload', label: '↻ ' + t('remoteReload') }];
    if (isCast && native && native.setTvPlaybackRate) {
      opts.push({ value: 'speed', label: t('speedTitle') + ' · ' + (Number(lastCastState.playbackRate) || 1) + '×' });
    }
    if (isCast && native && native.setTvSubtitleStyle) opts.push({ value: 'substyle', label: t('subStyleTitle') });
    opts.push({ value: 'queue', label: t('queueTitle') + ' (' + loadTvQueue().length + ')' });
    openSheet(t('remoteMoreBtn'), opts, '', (val) => {
      if (val === 'reload') reloadTvStream();
      else if (val === 'speed') openSpeedSheet();
      else if (val === 'substyle') openSubStyleSheet();
      else if (val === 'queue') openTvQueueSheet();
    });
  }

  // --- My Ratings & Stats ---
  function ratingEntryToItem(r) {
    const imdbId = /^tt\d+$/i.test(r.imdbId || r.key || '') ? (r.imdbId || r.key) : '';
    const yr = Number(r.year) || 0;
    return {
      imdbId, url: /^https?:/i.test(r.key || '') ? r.key : '', title: r.title || r.origTitle || r.russianTitle || 'Untitled',
      year: yr, yearText: yr ? String(yr) : '', rating: 0, ratingText: '',
      genres: Array.isArray(r.genres) ? r.genres : [], type: r.type === 'series' ? 'series' : 'movie',
      kind: r.type === 'series' ? 'Series' : 'Movie',
      posterUrl: imdbId ? imdb.hdPosterUrl(imdbId, '') : '', fallbackPoster: '', backdropUrl: '', description: '',
      _myScore: Number(r.score) || 0
    };
  }

  function showRatingsList(label, entries) {
    els.settingsDialog.close();
    switchTab('find');
    window.scrollTo(0, 0);
    ++querySeq;
    canLoadMoreCatalog = false;
    queryState.person = label;
    queryState.personKind = 'ratings';
    syncFilterUI();
    syncTvSidebarState();
    if (els.filtersRow) els.filtersRow.hidden = true;
    if (els.featuredHero) els.featuredHero.hidden = true;
    if (els.homeRailsContainer) els.homeRailsContainer.hidden = true;
    if (els.mainResultsSection) els.mainResultsSection.hidden = false;
    if (els.forYouSection) els.forYouSection.hidden = true;
    if (els.continueSection) els.continueSection.hidden = true;
    if (els.radarSection) els.radarSection.hidden = true;
    els.loadMoreBtn.hidden = true;
    els.searchSummary.hidden = true;
    els.resultsTitle.textContent = label;
    const items = entries
      .slice()
      .sort((a, b) => (Number(b.score) - Number(a.score)) || ((Number(b.year) || 0) - (Number(a.year) || 0)))
      .map(ratingEntryToItem);
    displayedItems = items;
    if (!items.length) {
      els.resultCount.textContent = formatTitleCount(0);
      renderFallbackEmpty(t('ratingsEmpty'), '');
      return;
    }
    // Show every rated title here, even with "Hide watched" on.
    renderMovieCards(items);
    if (window.TvNav && document.body && document.body.classList.contains('is-tv')) {
      window.TvNav.focusFirst(els.viewFind);
    }
  }

  function openRatingsBrowser(onCancel) {
    const fromSettings = Boolean(els.settingsDialog && els.settingsDialog.open);
    if (fromSettings) els.settingsDialog.close();
    if (window.TvNav && !fromSettings) window.TvNav.rememberFocus();
    const stats = imdb.computeRatingStats(loadRatingsMap(), new Date().getFullYear());
    activeSheetCancel = typeof onCancel === 'function' ? onCancel : null;
    els.sheetTitle.textContent = t('ratingsBrowserOpen');
    els.sheetList.textContent = '';
    const grid = document.createElement('div');
    grid.className = 'stats-grid';
    const tile = (value, label) => {
      const d = document.createElement('div');
      d.className = 'stats-tile';
      const st = document.createElement('strong');
      st.textContent = String(value);
      const sp = document.createElement('span');
      sp.textContent = label;
      d.appendChild(st);
      d.appendChild(sp);
      grid.appendChild(d);
    };
    tile(stats.count, t('statsRated'));
    tile(stats.average ? stats.average.toFixed(1) : '-', t('statsAverage'));
    tile(stats.ratedThisYear, t('statsThisYear'));
    els.sheetList.appendChild(grid);
    if (stats.topGenres.length) {
      const p = document.createElement('p');
      p.className = 'stats-sub';
      p.textContent = t('statsTopGenres') + ': ' + stats.topGenres
        .map(g => (i18n ? i18n.translateGenre(g.genre, g.genre) : g.genre) + ' (' + g.count + ')').join(', ');
      els.sheetList.appendChild(p);
    }
    const addOpt = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nf-sheet-option';
      b.textContent = label;
      b.addEventListener('click', () => {
        els.sheetBackdrop.hidden = true;
        fn();
      });
      els.sheetList.appendChild(b);
    };
    addOpt(t('ratingsAll', { n: stats.count }), () => showRatingsList(t('ratingsAllTitle'), stats.entries));
    for (let sc = 10; sc >= 1; sc--) {
      const n = stats.byScore[sc] || 0;
      if (!n) continue;
      addOpt('★ ' + sc + '  ·  ' + n, () => showRatingsList(t('ratingsScoreTitle', { s: sc }), stats.entries.filter(r => Math.round(Number(r.score)) === sc)));
    }
    addOpt(t('ratingsByGenre'), () => {
      const genreOpts = stats.topGenres.concat(
        Object.keys(stats.entries.reduce((acc, r) => { (r.genres || []).forEach(g => { acc[g] = 1; }); return acc; }, {}))
          .filter(g => !stats.topGenres.some(x => x.genre === g)).map(g => ({ genre: g }))
      ).map(g => ({ value: g.genre, label: i18n ? i18n.translateGenre(g.genre, g.genre) : g.genre }));
      if (!genreOpts.length) {
        showToast(t('ratingsEmpty'));
        if (window.TvNav) window.TvNav.restoreFocus();
        return;
      }
      openSheet(t('ratingsByGenre'), genreOpts, '', (g) => {
        showRatingsList(t('ratingsGenreTitle', { g: i18n ? i18n.translateGenre(g, g) : g }), stats.entries.filter(r => (r.genres || []).includes(g)));
      }, onCancel);
    });
    addOpt(t('ratingsByDecade'), () => {
      const decades = Array.from(new Set(stats.entries.map(r => Math.floor((Number(r.year) || 0) / 10) * 10).filter(d => d >= 1900))).sort((a, b) => b - a);
      if (!decades.length) {
        showToast(t('ratingsEmpty'));
        if (window.TvNav) window.TvNav.restoreFocus();
        return;
      }
      openSheet(t('ratingsByDecade'), decades.map(d => ({ value: String(d), label: d + 's' })), '', (d) => {
        const dn = Number(d);
        showRatingsList(t('ratingsDecadeTitle', { d: dn + 's' }), stats.entries.filter(r => Math.floor((Number(r.year) || 0) / 10) * 10 === dn));
      }, onCancel);
    });
    els.sheetBackdrop.hidden = false;
    if (window.TvNav) window.TvNav.focusFirst(els.sheetBackdrop);
  }

  // --- Offline rating queue: retry MOVIES.md writes that failed (no network / Drive offline) ---
  const MD_PENDING_KEY = 'mf_md_pending_v1';
  function queuePendingMdRating(metaItem, score) {
    try {
      const q = JSON.parse(localStorage.getItem(MD_PENDING_KEY) || '[]');
      const k = (metaItem.title || '') + ':' + (metaItem.year || '');
      const next = q.filter(x => ((x.meta.title || '') + ':' + (x.meta.year || '')) !== k);
      next.push({ meta: metaItem, score });
      localStorage.setItem(MD_PENDING_KEY, JSON.stringify(next.slice(-200)));
    } catch (_) {}
  }
  function flushPendingMdRatings() {
    let q = [];
    try { q = JSON.parse(localStorage.getItem(MD_PENDING_KEY) || '[]'); } catch (_) { q = []; }
    if (!q.length || !settings.mdSyncEnabled) return;
    localStorage.setItem(MD_PENDING_KEY, '[]');
    for (const x of q) syncSingleRatingToMarkdown(x.meta, x.score);
  }

  // --- Wiring ---
  if (els.remoteReconnectBtn) {
    els.remoteReconnectBtn.addEventListener('click', () => {
      if (native && native.reconnectLastTv) native.reconnectLastTv();
    });
  }
  if (els.btnRemoteMore) els.btnRemoteMore.addEventListener('click', openRemoteMoreSheet);
  if (els.remoteQueueRow) els.remoteQueueRow.addEventListener('click', openTvQueueSheet);
  if (els.markSeasonWatchedBtn) els.markSeasonWatchedBtn.addEventListener('click', markSeasonWatched);
  if (els.openRatingsBrowserBtn) els.openRatingsBrowserBtn.addEventListener('click', openRatingsBrowser);
  if (els.filterRuntimeBtn) {
    els.filterRuntimeBtn.addEventListener('click', () => {
      const opts = imdb.RUNTIMES.map(r => ({ value: r.value, label: t(r.value ? 'runtime_' + r.value : 'runtime_any') }));
      openSheet(t('sheetRuntime'), opts, queryState.runtime, (val) => {
        queryState.runtime = val;
        runImdbQuery(false);
      });
    });
  }
  window.__onAppVisibility = (visible) => {
    if (visible) {
      updateRemoteSleepBtn();
      updateReconnectButton();
    }
  };

  // Init
  const isTvMode = Boolean((native && native.isTvMode && native.isTvMode()) || /[?&]tv=1/.test(location.search));
  const isIosMode = Boolean(native && native.isIosApp && native.isIosApp());
  const isWebMode = Boolean(native && native.isWebApp && native.isWebApp());
  if (isTvMode) document.body.classList.add('is-tv');
  if (isIosMode) {
    document.body.classList.add('is-ios');
    ['tabRemote', 'castHeaderBtn', 'detailCastBtn', 'detailOpenOnTvBtn', 'sendSearchToTvBtn', 'tvVoiceSearchBtn'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.add('ios-hide');
    });
    ['syncToTvBtn', 'mlSyncEnabledCheck', 'mdSyncPickBtn', 'autoPauseCallCheck'].forEach((id) => {
      const el = document.getElementById(id);
      const group = el && (el.closest('.settings-group') || el.closest('.nf-switch-row'));
      if (group) group.classList.add('ios-hide');
    });
  }
  if (isWebMode) {
    document.body.classList.add('is-web');
    ['tabDownloads', 'detailDownloadBtn', 'rezkaMirrorGroup'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.add('web-hide');
    });
    const dlCheck = document.getElementById('wifiOnlyDlCheck');
    const dlGroup = dlCheck && dlCheck.closest('.settings-group');
    if (dlGroup) dlGroup.classList.add('web-hide');
  }
  const version = native && native.getAppVersion ? native.getAppVersion() : '6.0.0';
  els.appVersion.textContent = 'Movie Finder v' + version;
  applyTheme(isTvMode ? 'dark' : settings.theme);
  applyLanguage(settings.lang, true);
  setSliderFill(els.seekSlider);
  if (native && native.setUseProxy) native.setUseProxy(settings.useProxy);
  if (native && native.getCastState) {
    try { window.__onCastState(JSON.parse(native.getCastState())); } catch (_) {}
  }
  updateWatchlistChipLabel();
  refreshDownloadsFromNative();
  syncNativeProgressToLibrary();
  renderHistory();
  renderContinueList();
  // Main grid first; the rails (Release Radar, Picked for You) fan out to many requests,
  // so start them a moment later instead of competing with the first screen.
  let initialTvFocusDone = false;
  const markUiReady = () => {
    if (document.body) document.body.classList.add('mf-ready');
    if (isTvMode && !initialTvFocusDone && activeTab === 'find' && window.TvNav && els.featuredHero && !els.featuredHero.hidden) {
      initialTvFocusDone = true;
      window.TvNav.focusFirst(els.viewFind);
    }
  };
  setTimeout(() => {
    if (document.body) document.body.classList.add('mf-ready');
    if (isTvMode && !initialTvFocusDone && activeTab === 'find' && window.TvNav) {
      initialTvFocusDone = true;
      window.TvNav.focusFirst(els.viewFind);
    }
  }, 600);
  runImdbQuery(false).then(markUiReady, markUiReady);
  setTimeout(() => {
    loadReleaseRadar();
    loadPersonalizedRecommendations();
    // Pull edits made to MOVIES.md on the PC, then push ratings made while offline.
    if (settings.mdSyncEnabled && getMdSyncInfo().linked) {
      importFromLinkedMarkdown(false).then(() => flushPendingMdRatings()).catch(() => {});
    }
    // Optional: silently pull fresh ML rankings from the user's PC on home Wi-Fi when enabled.
    if (settings.mlSyncEnabled) {
      syncMlRecommendationsFromPc(false);
    }
  }, 1200);
  if (els.mlSyncNowBtn) {
    els.mlSyncNowBtn.addEventListener('click', () => syncMlRecommendationsFromPc(true));
  }
  if (els.mlSyncHostBtn) {
    els.mlSyncHostBtn.addEventListener('click', () => {
      let currentHost = '';
      if (native && native.getMlSyncInfo) {
        try { currentHost = (JSON.parse(native.getMlSyncInfo() || '{}').host) || ''; } catch (_) {}
      }
      openInputModal(t('mlSyncPromptTitle'), t('mlSyncPromptPlaceholder'), currentHost, (entered) => {
        const clean = String(entered || '').trim();
        if (native && native.saveMlSyncHost) native.saveMlSyncHost(clean);
        syncMlRecommendationsFromPc(true, clean);
      });
    });
  }
  renderTvQueueRow();
  updateReconnectButton();
  updateRemoteSleepBtn();

  // --- Google TV Mode & Phone-to-TV Wi-Fi Sync ---
  const syncToTvBtn = document.getElementById('syncToTvBtn');
  if (syncToTvBtn) syncToTvBtn.addEventListener('click', () => syncLibraryToTvNow(false));
  const detailOpenOnTvBtn = document.getElementById('detailOpenOnTvBtn');
  if (detailOpenOnTvBtn) detailOpenOnTvBtn.addEventListener('click', openCurrentMovieOnTvApp);
  const tvVoiceSearchBtn = document.getElementById('tvVoiceSearchBtn');
  if (tvVoiceSearchBtn) {
    tvVoiceSearchBtn.addEventListener('click', () => {
      if (native && native.startVoiceSearch) native.startVoiceSearch();
    });
  }
  const sendSearchToTvBtn = document.getElementById('sendSearchToTvBtn');
  if (sendSearchToTvBtn) {
    sendSearchToTvBtn.addEventListener('click', () => {
      const q = els.searchInput ? els.searchInput.value.trim() : '';
      if (!q) {
        showToast(t('searchPlaceholder'));
        return;
      }
      if (!native || !native.sendSearchToTvApp) {
        showToast(t('toastAndroidOnly'));
        return;
      }
      const reqId = 'tvq' + (++reqSeq);
      new Promise((resolve, reject) => {
        pendingRequests.set(reqId, { resolve, reject });
        native.sendSearchToTvApp(reqId, q);
        setTimeout(() => {
          if (pendingRequests.has(reqId)) {
            pendingRequests.delete(reqId);
            reject(new Error('Timeout'));
          }
        }, 8000);
      }).then((msg) => {
        showToast(msg || 'Searching on Google TV');
      }).catch((err) => {
        showToast(t('tvSyncFailed', { err: err && err.message ? err.message : String(err) }));
      });
    });
  }
  const tvSyncAddressEl = document.getElementById('tvSyncAddress');
  if (els.settingsDialog && tvSyncAddressEl) {
    const refreshTvAddr = () => {
      if (isTvMode && native && native.getTvSyncAddress) {
        tvSyncAddressEl.textContent = native.getTvSyncAddress() || '--';
      }
    };
    els.settingsButton.addEventListener('click', refreshTvAddr);
  }
  // Symmetric direct Wi-Fi sync between Phone and TV (no PC needed)
  if (!isIosMode) {
    pushTvSnapshotToNative();
    setTimeout(() => syncLibraryToTvNow(true), 1500);
    setInterval(() => {
      pushTvSnapshotToNative();
      if (!document.hidden) syncLibraryToTvNow(true);
    }, 45000);
  }
  let tvHeroPreviewTimer = null;
  let lastHeroPreviewKey = '';
  window.__onTvFocusItem = (item) => {
    if (!isTvMode || !item || !els.featuredHero || els.featuredHero.hidden) return;
    const previewKey = item.imdbId || getTitleKey(item) || item.title || '';
    if (previewKey && previewKey === lastHeroPreviewKey) return;
    if (window.scrollY > 260) return;
    if (tvHeroPreviewTimer) clearTimeout(tvHeroPreviewTimer);
    tvHeroPreviewTimer = setTimeout(() => {
      tvHeroPreviewTimer = null;
      if (!els.viewFind || els.viewFind.hidden || window.scrollY > 260) return;
      lastHeroPreviewKey = previewKey;
      renderFeaturedHero([item]);
    }, 380);
  };
  const tvExitDialog = document.getElementById('tvExitDialog');
  const tvExitStayBtn = document.getElementById('tvExitStayBtn');
  const tvExitQuitBtn = document.getElementById('tvExitQuitBtn');
  function openTvExitDialog() {
    if (!tvExitDialog) return false;
    if (tvExitDialog.open) return true;
    try {
      tvExitDialog.showModal();
      if (tvExitStayBtn && window.TvNav) {
        requestAnimationFrame(() => window.TvNav.focusElement(tvExitStayBtn, false));
      }
      return true;
    } catch (_) {
      return false;
    }
  }
  if (tvExitDialog) {
    if (tvExitStayBtn) tvExitStayBtn.addEventListener('click', () => tvExitDialog.close());
    if (tvExitQuitBtn) tvExitQuitBtn.addEventListener('click', () => {
      tvExitDialog.close();
      if (native && native.exitApp) native.exitApp();
    });
    tvExitDialog.addEventListener('close', () => {
      if (window.TvNav) requestAnimationFrame(() => window.TvNav.focusSidebar());
    });
    tvExitDialog.addEventListener('click', (e) => {
      if (e.target === tvExitDialog) tvExitDialog.close();
    });
  }

  const tvSelectDialog = document.getElementById('tvSelectDialog');
  const tvSelectTitle = document.getElementById('tvSelectTitle');
  const tvSelectList = document.getElementById('tvSelectList');
  const tvSelectCloseBtn = document.getElementById('tvSelectCloseBtn');
  let activeTvSelectEl = null;
  if (tvSelectDialog && tvSelectCloseBtn) {
    tvSelectCloseBtn.addEventListener('click', () => tvSelectDialog.close());
    tvSelectDialog.addEventListener('close', () => {
      const target = activeTvSelectEl;
      activeTvSelectEl = null;
      if (target && window.TvNav) {
        setTimeout(() => window.TvNav.focusElement(target, false), 40);
      }
    });
    tvSelectDialog.addEventListener('click', (e) => {
      if (e.target === tvSelectDialog) tvSelectDialog.close();
    });
  }
  window.__openTvSelectPicker = (selectEl) => {
    if (!selectEl || !tvSelectDialog || !tvSelectList) return;
    activeTvSelectEl = selectEl;
    const lbl = selectEl.id ? document.querySelector('label[for="' + CSS.escape(selectEl.id) + '"]') : null;
    if (tvSelectTitle) tvSelectTitle.textContent = lbl ? lbl.textContent : t('choose');
    tvSelectList.textContent = '';
    const curVal = selectEl.value;
    Array.from(selectEl.options || []).forEach((opt) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nf-sheet-option' + (opt.value === curVal ? ' active' : '');
      b.textContent = opt.textContent || opt.value;
      b.addEventListener('click', () => {
        selectEl.value = opt.value;
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        tvSelectDialog.close();
      });
      tvSelectList.appendChild(b);
    });
    tvSelectDialog.showModal();
    if (window.TvNav) window.TvNav.focusFirst(tvSelectDialog);
  };
  if (isTvMode) {
    document.body.classList.add('is-tv');
    const tvBtns = {
      home: document.getElementById('tvNavHome'),
      series: document.getElementById('tvNavSeries'),
      kids: document.getElementById('tvNavKids'),
      search: document.getElementById('tvNavSearch'),
      mylist: document.getElementById('tvNavMyList'),
      live: document.getElementById('tvNavLive'),
      tonight: document.getElementById('tvNavTonight'),
      history: document.getElementById('tvNavHistory'),
      ratings: document.getElementById('tvNavRatings'),
      settings: document.getElementById('tvNavSettings')
    };
    let currentTvSection = 'home';
    let tvSidebarHoverTimer = null;
    const setTvNavActive = (key) => {
      Object.entries(tvBtns).forEach(([k, b]) => {
        if (b) b.setAttribute('aria-selected', String(k === key));
      });
    };
    syncTvSidebarState = () => {
      let nextKey = currentTvSection;
      if (activeTab === 'live') nextKey = 'live';
      else if (activeTab === 'search') nextKey = 'search';
      else if (activeTab === 'history') nextKey = 'history';
      else if (activeTab === 'find') {
        if (queryState.person && queryState.personKind === 'ratings') nextKey = 'ratings';
        else if (queryState.person) nextKey = 'search';
        else if (queryState.scope === 'series') nextKey = 'series';
        else if (queryState.scope === 'kids') nextKey = 'kids';
        else if (queryState.scope === 'watchlist') nextKey = 'mylist';
        else nextKey = 'home';
      }
      currentTvSection = nextKey;
      setTvNavActive(nextKey);
    };
    const tvSectionIdToKey = {
      tvNavHome: 'home',
      tvNavSeries: 'series',
      tvNavKids: 'kids',
      tvNavMyList: 'mylist',
      tvNavLive: 'live',
      tvNavSearch: 'search',
      tvNavHistory: 'history'
    };
    const activateTvSection = (key, focusContent) => {
      if (tvSidebarHoverTimer) {
        clearTimeout(tvSidebarHoverTimer);
        tvSidebarHoverTimer = null;
      }
      const changed = currentTvSection !== key;
      currentTvSection = key;
      setTvNavActive(key);
      if (changed && window.TvNav && window.TvNav.clearLastContent) {
        window.TvNav.clearLastContent();
      }
      if (key === 'home') {
        if (changed || activeTab !== 'find' || queryState.scope !== 'movies' || Boolean(queryState.person)) {
          switchTab('find', { skipTvFocus: !focusContent });
          selectScope('movies');
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewFind);
      } else if (key === 'series') {
        if (changed || activeTab !== 'find' || queryState.scope !== 'series' || Boolean(queryState.person)) {
          switchTab('find', { skipTvFocus: !focusContent });
          selectScope('series');
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewFind);
      } else if (key === 'kids') {
        if (changed || activeTab !== 'find' || queryState.scope !== 'kids' || Boolean(queryState.person)) {
          switchTab('find', { skipTvFocus: !focusContent });
          selectScope('kids');
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewFind);
      } else if (key === 'mylist') {
        if (changed || activeTab !== 'find' || queryState.scope !== 'watchlist' || Boolean(queryState.person)) {
          switchTab('find', { skipTvFocus: !focusContent });
          selectScope('watchlist');
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewFind);
      } else if (key === 'live') {
        if (changed || activeTab !== 'live') {
          switchTab('live', { skipTvFocus: !focusContent });
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewLive);
      } else if (key === 'search') {
        if (changed || activeTab !== 'search') {
          switchTab('search', { skipTvFocus: !focusContent });
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewSearch);
      } else if (key === 'history') {
        if (changed || activeTab !== 'history') {
          switchTab('history', { skipTvFocus: !focusContent });
        }
        if (focusContent && window.TvNav) window.TvNav.focusFirst(els.viewHistory);
      }
    };
    window.__onTvSidebarFocus = (id) => {
      if (tvSidebarHoverTimer) {
        clearTimeout(tvSidebarHoverTimer);
        tvSidebarHoverTimer = null;
      }
      const key = tvSectionIdToKey[id];
      if (!key || key === currentTvSection) return;
      tvSidebarHoverTimer = setTimeout(() => {
        tvSidebarHoverTimer = null;
        activateTvSection(key, false);
      }, 650);
    };
    window.__onTvSidebarRight = (id) => {
      if (tvSidebarHoverTimer) {
        clearTimeout(tvSidebarHoverTimer);
        tvSidebarHoverTimer = null;
      }
      const key = tvSectionIdToKey[id];
      if (!key) return false;
      if (key !== currentTvSection) {
        activateTvSection(key, true);
        return true;
      }
      return false;
    };
    if (tvBtns.home) tvBtns.home.addEventListener('click', () => activateTvSection('home', true));
    if (tvBtns.series) tvBtns.series.addEventListener('click', () => activateTvSection('series', true));
    if (tvBtns.kids) tvBtns.kids.addEventListener('click', () => activateTvSection('kids', true));
    if (tvBtns.tonight) tvBtns.tonight.addEventListener('click', () => {
      if (els.surpriseMeBtn) els.surpriseMeBtn.click();
    });
    if (tvBtns.search) tvBtns.search.addEventListener('click', () => activateTvSection('search', true));
    if (tvBtns.mylist) tvBtns.mylist.addEventListener('click', () => activateTvSection('mylist', true));
    if (tvBtns.live) tvBtns.live.addEventListener('click', () => activateTvSection('live', true));
    if (tvBtns.history) tvBtns.history.addEventListener('click', () => activateTvSection('history', true));
    if (tvBtns.ratings) tvBtns.ratings.addEventListener('click', () => {
      const prevSection = currentTvSection;
      setTvNavActive('ratings');
      openRatingsBrowser(() => {
        setTvNavActive(prevSection);
      });
    });
    if (tvBtns.settings) tvBtns.settings.addEventListener('click', () => {
      if (window.TvNav) window.TvNav.rememberFocus();
      if (tvSyncAddressEl && native && native.getTvSyncAddress) {
        tvSyncAddressEl.textContent = native.getTvSyncAddress() || '--';
      }
      els.settingsButton.click();
      if (window.TvNav) window.TvNav.focusFirst(els.settingsDialog);
    });
  }
})();
