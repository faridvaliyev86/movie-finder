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
    CONTINUE_DISMISSED: 'mf_continue_dismissed_v1',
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
        const itemTs = Math.max(Number(item.updatedAt) || 0, Number(item.watchedAt) || 0);
        if (ts > 0 && itemTs > 0 && ts < itemTs) continue;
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

  function extractUrlPathKey(rawUrl) {
    if (!rawUrl) return '';
    try {
      const clean = String(rawUrl).split('#')[0];
      const u = new URL(clean);
      const p = (u.pathname || '').replace(/\/+$/, '').toLowerCase();
      if (p && p !== '/' && p.length > 3) return 'path:' + p;
    } catch (_) {}
    return '';
  }

  /**
   * Canonical Continue Watching identity per movie or TV series (mirror-independent,
   * one card per show so S1E1 on TV and S1E2 on Phone collapse to the newer episode).
   */
  function continueIdentityKey(item) {
    if (!item || typeof item !== 'object') return '';
    const iid = String(item.imdbId || '').trim().toLowerCase();
    if (/^tt\d{6,10}$/.test(iid)) return iid;
    const pathKey = extractUrlPathKey(item.pageUrl || item.mediaKey || '');
    if (pathKey) return pathKey;
    const baseTitle = String(item.title || '')
      .replace(/\s*[·•-]\s*S\d+\s*:?\s*E\d+$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ')
      .trim();
    if (baseTitle) return 'title:' + baseTitle;
    return String(item.mediaKey || item.streamUrl || '').toLowerCase();
  }

  /**
   * Canonical Watch History identity (mirror/provider-independent):
   * - Movies collapse by imdbId / path / title
   * - Series episodes collapse by show identity + season + episode (so playing S1E1 on
   *   HDRezka and KinoGo never produces duplicate back-to-back history entries)
   */
  function watchHistoryIdentityKey(item) {
    if (!item || typeof item !== 'object') return '';
    const base = continueIdentityKey(item);
    if (!base) return '';
    const mKey = String(item.mediaKey || '');
    const epFromKey = mKey.match(/#s(\d+)e(\d+)$/i);
    const epFromTitle = String(item.title || '').match(/[·•\-]\s*s(\d+)\s*:?\s*e(\d+)$/i);
    const season = String(item.season || (epFromKey ? epFromKey[1] : (epFromTitle ? epFromTitle[1] : ''))).trim();
    const episode = String(item.episode || (epFromKey ? epFromKey[2] : (epFromTitle ? epFromTitle[2] : ''))).trim();
    const isSer = Boolean(item.isSeries || item.type === 'series' || season || episode);
    if (isSer && season && episode) {
      return base + '#s' + Number(season) + 'e' + Number(episode);
    }
    return base;
  }

  function dedupeWatchHistory(list) {
    if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list : [];
    const byKey = new Map();
    const order = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const k = watchHistoryIdentityKey(raw);
      if (!k) {
        order.push(raw);
        continue;
      }
      const prev = byKey.get(k);
      if (!prev) {
        const copy = Object.assign({}, raw);
        byKey.set(k, copy);
        order.push(copy);
      } else {
        const prevTs = itemTs(prev);
        const curTs = itemTs(raw);
        const keepNew = curTs > prevTs;
        const merged = keepNew ? Object.assign({}, prev, raw) : Object.assign({}, raw, prev);
        merged.positionSec = Math.max(Number(prev.positionSec) || 0, Number(raw.positionSec) || 0);
        merged.durationSec = Math.max(Number(prev.durationSec) || 0, Number(raw.durationSec) || 0);
        merged.watchedAt = Math.max(prevTs, curTs);
        merged.firstWatchedAt = Math.min(
          Number(prev.firstWatchedAt) || prevTs || Date.now(),
          Number(raw.firstWatchedAt) || curTs || Date.now()
        );
        merged.watchCount = Math.max(Number(prev.watchCount) || 1, Number(raw.watchCount) || 1);
        if (!merged.imdbId) merged.imdbId = prev.imdbId || raw.imdbId || '';
        if (!merged.posterUrl) merged.posterUrl = prev.posterUrl || raw.posterUrl || '';
        Object.assign(prev, merged);
      }
    }
    order.sort((a, b) => itemTs(b) - itemTs(a));
    return order;
  }

  function itemTs(it) {
    return Math.max(Number(it && it.updatedAt) || 0, Number(it && it.watchedAt) || 0);
  }

  function isFinishedPos(posSec, durSec) {
    const d = Number(durSec) || 0;
    return d > 60 && (Number(posSec) || 0) >= d * 0.90;
  }

  /**
   * 100% commutative, deterministic merge of Continue Watching across TV and Phone.
   * Ensures merge(Phone, TV) === merge(TV, Phone):
   * - Respects removal/completion tombstones (dismissed map)
   * - Collapses multiple episodes of the same show to the newest episode
   * - Incorporates newer native SharedPreferences progress & completions
   */
  function mergeContinueWatchingLists(localList, incomingList, localDismissed, incomingDismissed, progressMap) {
    const mergedDismissed = {};
    const addDismissed = (src) => {
      if (!src || typeof src !== 'object') return;
      for (const [k, v] of Object.entries(src)) {
        const ts = Math.max(0, Math.floor(Number(v) || 0));
        if (k && ts > (mergedDismissed[k] || 0)) mergedDismissed[k] = ts;
      }
    };
    addDismissed(localDismissed);
    addDismissed(incomingDismissed);

    const prog = (progressMap && typeof progressMap === 'object') ? progressMap : {};
    const byKey = new Map();
    const allMediaKeysByGroup = new Map();

    const consider = (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const k = continueIdentityKey(raw);
      if (!k) return;
      const item = Object.assign({}, raw);
      let pos = Math.max(0, Math.floor(Number(item.positionSec) || 0));
      let dur = Math.max(0, Math.floor(Number(item.durationSec) || 0));
      let ts = itemTs(item);

      const mKey = item.mediaKey || item.pageUrl || item.streamUrl || '';
      const isSer = Boolean(item.isSeries || item.type === 'series' || /#s\d+e\d+$/i.test(mKey));
      const pEntry = (mKey && prog[mKey]) || (!isSer && item.pageUrl && prog[item.pageUrl]) || null;
      if (pEntry && typeof pEntry === 'object') {
        const pPos = Math.max(0, Math.floor(Number(pEntry.pos) || 0));
        const pDur = Math.max(0, Math.floor(Number(pEntry.dur) || 0));
        const pTs = Math.max(0, Math.floor(Number(pEntry.ts) || 0));
        if (pDur > dur) dur = pDur;
        if (pTs > ts) {
          if (pPos > 0) {
            pos = pPos;
            ts = pTs;
            item.upNext = false;
          } else if (!isSer && pDur > 60 && pos > 5) {
            // Completed on the device that saved pos=0 with newer timestamp
            mergedDismissed[k] = Math.max(mergedDismissed[k] || 0, pTs);
            return;
          }
        } else if (pTs === ts && pPos > pos) {
          pos = pPos;
        }
      }
      item.positionSec = pos;
      item.durationSec = dur;
      item.updatedAt = ts;

      const epGroupKey = isSer && item.season && item.episode
        ? (k + '#s' + item.season + 'e' + item.episode)
        : k;
      if (mKey) {
        if (!allMediaKeysByGroup.has(epGroupKey)) allMediaKeysByGroup.set(epGroupKey, new Set());
        allMediaKeysByGroup.get(epGroupKey).add(mKey);
      }

      const prev = byKey.get(k);
      if (!prev) {
        byKey.set(k, item);
        return;
      }
      const prevTs = itemTs(prev);
      const prevPos = Math.max(0, Math.floor(Number(prev.positionSec) || 0));
      let itemWins = false;
      if (ts !== prevTs) {
        itemWins = ts > prevTs;
      } else if (pos !== prevPos) {
        itemWins = pos > prevPos;
      } else {
        const sA = Number(item.season) || 0;
        const sB = Number(prev.season) || 0;
        const eA = Number(item.episode) || 0;
        const eB = Number(prev.episode) || 0;
        if (sA !== sB) itemWins = sA > sB;
        else if (eA !== eB) itemWins = eA > eB;
        else itemWins = String(item.mediaKey || '') > String(prev.mediaKey || '');
      }
      const win = itemWins ? Object.assign({}, prev, item) : Object.assign({}, item, prev);
      const lose = itemWins ? prev : item;
      if (!win.imdbId && lose.imdbId) win.imdbId = lose.imdbId;
      if (!win.posterUrl && lose.posterUrl) win.posterUrl = lose.posterUrl;
      if (!win.durationSec && lose.durationSec) win.durationSec = lose.durationSec;
      byKey.set(k, win);
    };

    if (Array.isArray(localList)) localList.forEach(consider);
    if (Array.isArray(incomingList)) incomingList.forEach(consider);

    const out = [];
    const progressUpdates = [];
    for (const [k, it] of byKey.entries()) {
      const ts = itemTs(it);
      const dismissTs = mergedDismissed[k] || 0;
      if (dismissTs > 0 && dismissTs >= ts) continue;
      if (!it.upNext && isFinishedPos(it.positionSec, it.durationSec)) {
        mergedDismissed[k] = Math.max(dismissTs, ts || Date.now());
        continue;
      }
      out.push(it);
      if (it.positionSec > 0) {
        const isSerIt = Boolean(it.isSeries || (it.season && it.episode));
        const epKey = isSerIt && it.season && it.episode
          ? (k + '#s' + it.season + 'e' + it.episode)
          : k;
        const keys = new Set(allMediaKeysByGroup.get(epKey) || []);
        if (it.mediaKey) keys.add(it.mediaKey);
        for (const mk of keys) {
          progressUpdates.push({
            mediaKey: mk,
            pos: it.positionSec,
            dur: it.durationSec || 0,
            ts: ts || Date.now()
          });
        }
      }
    }

    out.sort((a, b) => {
      const dt = itemTs(b) - itemTs(a);
      if (dt !== 0) return dt;
      return continueIdentityKey(a).localeCompare(continueIdentityKey(b));
    });

    // Prune dismissed map to newest 200 entries
    const dismissedEntries = Object.entries(mergedDismissed)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 200);
    const prunedDismissed = {};
    for (const [dk, dv] of dismissedEntries) prunedDismissed[dk] = dv;

    return {
      list: out.slice(0, 10),
      dismissed: prunedDismissed,
      progressUpdates
    };
  }

  function pickContinueHeroItem(continueList, progressMap, opts) {
    if (!Array.isArray(continueList) || continueList.length === 0) return null;
    const seriesOnly = Boolean(opts && opts.seriesOnly);
    const pMap = (progressMap && typeof progressMap === 'object') ? progressMap : {};
    const isFinished = (pos, dur) => dur > 60 && pos >= dur * 0.90;

    for (const item of continueList) {
      if (!item || typeof item !== 'object') continue;
      if (!item.title && !item.imdbId && !item.pageUrl && !item.streamUrl) continue;
      const mKey = item.mediaKey || item.pageUrl || item.streamUrl || '';
      const isSeries = Boolean(
        item.isSeries
        || item.type === 'series'
        || item.kind === 'Series'
        || /#s\d+e\d+$/i.test(mKey)
      );
      if (seriesOnly && !isSeries) continue;

      let pos = Math.max(0, Number(item.positionSec) || 0);
      let dur = Math.max(0, Number(item.durationSec) || 0);
      const itemTs = Math.max(Number(item.updatedAt) || 0, Number(item.watchedAt) || 0);
      const entry = mKey ? (pMap[mKey] || (!isSeries && item.pageUrl ? pMap[item.pageUrl] : null)) : null;

      if (entry && typeof entry === 'object' && !item.upNext) {
        const ePos = Math.max(0, Number(entry.pos) || 0);
        const eDur = Math.max(0, Number(entry.dur) || 0);
        const eTs = Math.max(0, Number(entry.ts) || 0);
        if (eDur > dur) dur = eDur;
        if (ePos === 0 && eDur > 60 && pos > 5 && (eTs === 0 || eTs >= itemTs)) {
          // Completed via native player (pos reset to 0 after passing finish threshold)
          pos = eDur;
        } else if (ePos > 0 && ((eTs > 0 && eTs >= itemTs) || ePos > pos)) {
          pos = ePos;
        }
      }

      if (!item.upNext && isFinished(pos, dur)) continue;

      return {
        item,
        positionSec: item.upNext ? 0 : Math.floor(pos),
        durationSec: Math.floor(dur),
        isSeries,
        upNext: Boolean(item.upNext)
      };
    }

    return null;
  }

  function findSavedResumeSec(mediaKey, movieMeta, progressMap, continueList, historyList) {
    const pMap = (progressMap && typeof progressMap === 'object') ? progressMap : {};
    const mKey = String(mediaKey || '').trim();
    const meta = (movieMeta && typeof movieMeta === 'object') ? movieMeta : {};
    const pathKey = extractUrlPathKey(mKey);
    const metaImdb = String(meta.imdbId || '').trim().toLowerCase();
    const metaIsSeries = Boolean(
      meta.isSeries
      || meta.type === 'series'
      || meta.kind === 'Series'
      || /#s\d+e\d+$/i.test(mKey)
    );
    const metaSeason = String(meta.selectedSeason != null ? meta.selectedSeason : (meta.season != null ? meta.season : '')).trim();
    const metaEpisode = String(meta.selectedEpisode != null ? meta.selectedEpisode : (meta.episode != null ? meta.episode : '')).trim();
    const metaTitleNorm = String(meta.enTitle || meta.title || '')
      .replace(/\s*·\s*S\d+E\d+$/i, '')
      .trim()
      .toLowerCase();
    const isFinished = (pos, dur) => dur > 60 && pos >= dur * 0.90;

    let bestPos = 0;
    let bestTs = -1;
    const consider = (posRaw, durRaw, tsRaw) => {
      const pos = Math.max(0, Number(posRaw) || 0);
      const dur = Math.max(0, Number(durRaw) || 0);
      const ts = Math.max(0, Number(tsRaw) || 0);
      if (pos <= 3) return;
      if (isFinished(pos, dur)) return;
      if (ts > bestTs || (ts === bestTs && pos > bestPos)) {
        bestTs = ts;
        bestPos = pos;
      }
    };

    // 1. Direct or mirror-agnostic progressMap lookup
    if (mKey && pMap[mKey] && typeof pMap[mKey] === 'object') {
      consider(pMap[mKey].pos, pMap[mKey].dur, pMap[mKey].ts);
    }
    if (pathKey) {
      for (const [k, v] of Object.entries(pMap)) {
        if (v && typeof v === 'object' && extractUrlPathKey(k) === pathKey) {
          consider(v.pos, v.dur, v.ts);
        }
      }
    }

    // 2. Continue Watching & Watch History (exact, mirror-agnostic, or cross-provider via imdbId/title)
    const matchesItem = (it) => {
      if (!it || typeof it !== 'object') return false;
      const itKey = String(it.mediaKey || '').trim();
      const itPage = String(it.pageUrl || '').trim();
      const itIsSeries = Boolean(it.isSeries || it.type === 'series' || it.kind === 'Series' || /#s\d+e\d+$/i.test(itKey));
      if (itIsSeries !== metaIsSeries) return false;

      if (mKey && (itKey === mKey || (!metaIsSeries && itPage === mKey))) return true;
      if (pathKey && ((itKey && extractUrlPathKey(itKey) === pathKey) || (!metaIsSeries && itPage && extractUrlPathKey(itPage) === pathKey))) {
        return true;
      }

      const itSeason = String(it.season != null ? it.season : '').trim();
      const itEpisode = String(it.episode != null ? it.episode : '').trim();
      const sameEpisode = !metaIsSeries || (
        metaSeason !== '' && metaEpisode !== ''
        && itSeason === metaSeason && itEpisode === metaEpisode
      );
      if (!sameEpisode) return false;

      const itImdb = String(it.imdbId || '').trim().toLowerCase();
      if (metaImdb && itImdb && metaImdb === itImdb) return true;
      if (!metaImdb && metaTitleNorm) {
        const itTitle = String(it.title || '').replace(/\s*·\s*S\d+E\d+$/i, '').trim().toLowerCase();
        if (itTitle && itTitle === metaTitleNorm) return true;
      }
      return false;
    };

    const lists = [
      Array.isArray(continueList) ? continueList : [],
      Array.isArray(historyList) ? historyList : []
    ];
    for (const arr of lists) {
      for (const it of arr) {
        if (!matchesItem(it)) continue;
        if (it.upNext) continue;
        const ts = Math.max(Number(it.updatedAt) || 0, Number(it.watchedAt) || 0);
        consider(it.positionSec, it.durationSec, ts);
      }
    }

    return bestPos > 3 ? bestPos : 0;
  }

  return {
    KEYS,
    readJson,
    writeJson,
    getTitleKey,
    normalizeSavedItem,
    syncNativeProgressIntoLists,
    continueIdentityKey,
    watchHistoryIdentityKey,
    dedupeWatchHistory,
    mergeContinueWatchingLists,
    pickContinueHeroItem,
    findSavedResumeSec
  };
});
