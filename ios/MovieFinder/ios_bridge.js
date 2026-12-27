(function () {
  if (window.MovieFinderNative) return;

  function syncCall(fn, args) {
    try {
      var raw = window.prompt('__mf_sync:' + JSON.stringify({ fn: fn, args: args || [] }));
      if (raw == null) return null;
      var parsed = JSON.parse(raw);
      return parsed && Object.prototype.hasOwnProperty.call(parsed, 'v') ? parsed.v : null;
    } catch (_) {
      return null;
    }
  }

  function asyncCall(fn, args) {
    try {
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.mfNative) {
        window.webkit.messageHandlers.mfNative.postMessage({ fn: fn, args: args || [] });
      }
    } catch (_) {}
  }

  function ensureIosBodyClass() {
    if (document.body) document.body.classList.add('is-ios');
  }
  if (document.body) ensureIosBodyClass();
  else document.addEventListener('DOMContentLoaded', ensureIosBodyClass, { once: true });

  window.MovieFinderNative = {
    isIosApp: function () { return true; },
    isTvMode: function () { return false; },
    getAppVersion: function () { return syncCall('getAppVersion') || '7.26.10'; },
    isSystemDarkTheme: function () { return Boolean(syncCall('isSystemDarkTheme')); },
    setThemeMode: function (mode) { asyncCall('setThemeMode', [String(mode || 'dark')]); },
    setAppLang: function (lang) { asyncCall('setAppLang', [String(lang || 'en')]); },
    setUseProxy: function () {},

    getCastState: function () { return '{"connected":false}'; },
    openCastPicker: function () { asyncCall('openAirPlay', []); },
    disconnectCast: function () {},
    getLastTvJson: function () { return '{}'; },
    reconnectLastTv: function () {},
    getTvSyncAddress: function () { return ''; },
    updateTvLibrarySnapshot: function () {},
    syncLibraryToTvTwoWay: function (reqId) { asyncCall('unsupported', [reqId, 'Not used on iOS']); },
    openMovieOnTvApp: function (reqId) { asyncCall('unsupported', [reqId, 'Not used on iOS']); },
    sendSearchToTvApp: function (reqId) { asyncCall('unsupported', [reqId, 'Not used on iOS']); },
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

    fetchText: function (requestId, url) {
      asyncCall('fetchText', [String(requestId || ''), String(url || '')]);
    },
    loadRezkaMovie: function (requestId, url) {
      asyncCall('loadRezkaMovie', [String(requestId || ''), String(url || '')]);
    },
    loadKinoGoMovie: function (requestId, imdbId, title, year, isSeries) {
      asyncCall('loadKinoGoMovie', [String(requestId || ''), String(imdbId || ''), String(title || ''), Number(year) || 0, Boolean(isSeries)]);
    },
    fetchRezkaStreams: function (requestId, movieId, translatorId, isSeries, season, episode, camrip, ads, director) {
      asyncCall('fetchRezkaStreams', [
        String(requestId || ''), String(movieId || ''), String(translatorId || ''), Boolean(isSeries),
        String(season || ''), String(episode || ''), String(camrip || '0'), String(ads || '0'), String(director || '0')
      ]);
    },
    probeStreamDurations: function (requestId, urlsJson, referer) {
      asyncCall('probeStreamDurations', [String(requestId || ''), String(urlsJson || '[]'), String(referer || '')]);
    },
    probeLiveChannels: function (requestId, channelsJson, minHeight) {
      asyncCall('probeLiveChannels', [String(requestId || ''), String(channelsJson || '[]'), Number(minHeight) || 720]);
    },
    openWebPage: function (url, title, posterUrl) {
      asyncCall('openWebPage', [String(url || ''), String(title || ''), String(posterUrl || '')]);
    },
    openYouTubeTrailer: function (videoId) {
      asyncCall('openYouTubeTrailer', [String(videoId || '')]);
    },
    shareMovie: function (title, year, rating, overview, posterUrl, imdbId) {
      asyncCall('shareMovie', [String(title || ''), String(year || ''), String(rating || ''), String(overview || ''), String(posterUrl || ''), String(imdbId || '')]);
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
      asyncCall('playOnPhoneV5', [
        String(streamUrl || ''), String(fallbackUrl || ''), String(title || ''), String(referer || ''), Number(resumeSec) || 0,
        String(qualitiesJson || '[]'), String(streamsJson || '[]'), Number(qualityIndex) || 0,
        String(translatorsJson || '[]'), String(translatorId || ''), String(subtitlesJson || '[]'),
        Number(subtitleIndex), Number(subtitleOffsetMs) || 0, Boolean(hasPrev), Boolean(hasNext),
        String(mediaKey || ''), String(imdbId || ''), Boolean(isSeries), String(season || ''), String(episode || ''),
        Boolean(autoNext), String(lang || 'en'), String(posterUrl || '')
      ]);
    },
    deliverSeamlessStream: function (reqId, payloadJson) {
      asyncCall('deliverSeamlessStream', [String(reqId || ''), String(payloadJson || '{}')]);
    },
    updatePlayerTranslators: function (translatorsJson, translatorId) {
      asyncCall('updatePlayerTranslators', [String(translatorsJson || '[]'), String(translatorId || '')]);
    },

    getSavedProgress: function (mediaKey) {
      return Number(syncCall('getSavedProgress', [String(mediaKey || '')])) || 0;
    },
    saveProgress: function (mediaKey, posSec, durSec) {
      this.saveProgressWithTs(mediaKey, posSec, durSec, Date.now());
    },
    saveProgressWithTs: function (mediaKey, posSec, durSec, tsMs) {
      asyncCall('saveProgressWithTs', [String(mediaKey || ''), Number(posSec) || 0, Number(durSec) || 0, Number(tsMs) || Date.now()]);
    },
    getAllSavedProgressJson: function () {
      return syncCall('getAllSavedProgressJson') || '{}';
    },

    getDownloads: function () {
      return syncCall('getDownloads') || '[]';
    },
    isDownloadsWifiOnly: function () {
      return Boolean(syncCall('isDownloadsWifiOnly'));
    },
    setDownloadsWifiOnly: function (on) {
      asyncCall('setDownloadsWifiOnly', [Boolean(on)]);
    },
    findCompletedDownload: function (mediaKey) {
      return syncCall('findCompletedDownload', [String(mediaKey || '')]) || '';
    },
    startDownload: function (title, quality, mediaKey, imdbId, pageUrl, downloadUrl, referer, posterUrl, subtitleLabel, subtitleUrl) {
      return this.startDownloadV2(title, quality, mediaKey, imdbId, pageUrl, downloadUrl, referer, posterUrl, subtitleLabel, subtitleUrl, '');
    },
    startDownloadV2: function (title, quality, mediaKey, imdbId, pageUrl, downloadUrl, referer, posterUrl, subtitleLabel, subtitleUrl, translatorId) {
      return syncCall('startDownloadV2', [
        String(title || ''), String(quality || ''), String(mediaKey || ''), String(imdbId || ''), String(pageUrl || ''),
        String(downloadUrl || ''), String(referer || ''), String(posterUrl || ''), String(subtitleLabel || ''),
        String(subtitleUrl || ''), String(translatorId || '')
      ]) || '';
    },
    pauseDownload: function (id) { asyncCall('pauseDownload', [String(id || '')]); },
    resumeDownload: function (id) { asyncCall('resumeDownload', [String(id || '')]); },
    deleteDownload: function (id) { asyncCall('deleteDownload', [String(id || '')]); },
    deleteDownloadByMediaKey: function (mediaKey) {
      return Boolean(syncCall('deleteDownloadByMediaKey', [String(mediaKey || '')]));
    },
    refreshDownloadUrl: function (id, newUrl, referer) {
      return this.refreshDownloadUrlV2(id, newUrl, referer, '');
    },
    refreshDownloadUrlV2: function (id, newUrl, referer, quality) {
      return Boolean(syncCall('refreshDownloadUrlV2', [String(id || ''), String(newUrl || ''), String(referer || ''), String(quality || '')]));
    },
    playOfflineDownload: function (id) { asyncCall('playOfflineDownload', [String(id || '')]); },

    exportBackupJson: function (jsonPayload) { asyncCall('exportBackupJson', [String(jsonPayload || '')]); },
    importBackupJson: function () { asyncCall('importBackupJson', []); },
    getMarkdownSyncInfoJson: function () { return '{"linked":false,"writable":false,"name":""}'; },
    pickMarkdownSyncFile: function () {},
    unlinkMarkdownSyncFile: function () {},
    readMarkdownSyncFile: function (reqId) { asyncCall('unsupported', [reqId, 'Not used on iOS']); },
    writeMarkdownSyncFile: function (reqId) { asyncCall('unsupported', [reqId, 'Not used on iOS']); },
    getMlSyncInfo: function () { return '{}'; },
    saveMlSyncHost: function () {},
    clearMlSyncHost: function () {},
    syncMlRecommendations: function (reqId) { asyncCall('unsupported', [reqId, 'Not used on iOS']); }
  };
})();
