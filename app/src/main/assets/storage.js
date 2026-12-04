(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LibraryStore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const KEYS = {
    SETTINGS: 'mf_settings_v1',
    SEARCH_HISTORY: 'mf_search_history_v1',
    CONTINUE: 'mf_continue_v1',
    WATCH_HISTORY: 'mf_watch_history_v1',
    WATCHLIST: 'mf_watchlist_v1',
    CUSTOM_LISTS: 'mf_custom_lists_v1',
    WATCHED: 'mf_watched_v1',
    RATINGS: 'mf_ratings_v1'
  };

  function readJson(storage, key, fallback) {
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(storage, key, val) {
    if (!storage) return;
    try {
      storage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function getTitleKey(item) {
    if (!item) return '';
    if (item.imdbId && /^tt\d+$/i.test(item.imdbId)) return item.imdbId.toLowerCase();
    if (item.url) return item.url;
    return (String(item.title || '').toLowerCase() + ':' + (item.year || '')).trim();
  }

  function normalizeSavedItem(item) {
    return {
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

  function syncNativeProgressIntoLists(continueList, historyList, progressMap) {
    const completedKeys = [];
    let continueChanged = false;
    let historyChanged = false;
    if (!progressMap || typeof progressMap !== 'object') {
      return { continueChanged, historyChanged, completedKeys };
    }

    const applyTo = (list) => {
      let changed = false;
      for (const item of list) {
        if (!item) continue;
        const mKey = item.mediaKey || item.pageUrl || item.streamUrl || '';
        const isSeriesItem = !!(item.isSeries || item.type === 'series' || item.kind === 'Series' || /#s\d+e\d+$/i.test(mKey));
        const entry = progressMap[mKey] || (!isSeriesItem && item.pageUrl ? progressMap[item.pageUrl] : null);
        if (!entry || typeof entry !== 'object') continue;
        const pos = Math.max(0, Math.floor(Number(entry.pos) || 0));
        const dur = Math.max(0, Math.floor(Number(entry.dur) || 0));
        const ts = Math.max(0, Math.floor(Number(entry.ts) || 0));
        if (dur > 0 && dur !== item.durationSec) {
          item.durationSec = dur;
          changed = true;
        }
        if (pos > 0 && pos !== item.positionSec) {
          item.positionSec = pos;
          if (ts > 0 && ts > (Number(item.updatedAt) || 0)) {
            item.updatedAt = ts;
          }
          if (ts > 0 && ts > (Number(item.watchedAt) || 0)) {
            item.watchedAt = ts;
          }
          changed = true;
        }
        if (dur > 60 && (pos >= dur * 0.90 || (pos === 0 && (item.positionSec || 0) > 5))) {
          if (pos === 0 && item.positionSec !== dur) {
            item.positionSec = dur;
            changed = true;
          }
          if (mKey && !completedKeys.includes(mKey)) {
            completedKeys.push(mKey);
          }
        }
      }
      return changed;
    };

    continueChanged = applyTo(continueList);
    historyChanged = applyTo(historyList);
    return { continueChanged, historyChanged, completedKeys };
  }

  return {
    KEYS,
    readJson,
    writeJson,
    getTitleKey,
    normalizeSavedItem,
    syncNativeProgressIntoLists
  };
});
