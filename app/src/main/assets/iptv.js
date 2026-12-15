(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.IptvEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PLAYLIST_SOURCES = [
    { id: 'featured', labelKey: 'liveCatFeatured', url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8' },
    { id: 'favorites', labelKey: 'liveCatFavorites', url: '' },
    { id: 'movies', labelKey: 'liveCatMovies', url: 'https://iptv-org.github.io/iptv/categories/movies.m3u' },
    { id: 'documentary', labelKey: 'liveCatDocumentary', url: 'https://iptv-org.github.io/iptv/categories/documentary.m3u' },
    { id: 'news', labelKey: 'liveCatNews', url: 'https://iptv-org.github.io/iptv/categories/news.m3u' },
    { id: 'az', labelKey: 'liveCatAz', url: 'https://iptv-org.github.io/iptv/countries/az.m3u' },
    { id: 'tr', labelKey: 'liveCatTr', url: 'https://iptv-org.github.io/iptv/countries/tr.m3u' },
    { id: 'ru', labelKey: 'liveCatRu', url: 'https://iptv-org.github.io/iptv/countries/ru.m3u' },
    { id: 'music', labelKey: 'liveCatMusic', url: 'https://iptv-org.github.io/iptv/categories/music.m3u' },
    { id: 'sports', labelKey: 'liveCatSports', url: 'https://iptv-org.github.io/iptv/categories/sports.m3u' },
    { id: 'entertainment', labelKey: 'liveCatEntertainment', url: 'https://iptv-org.github.io/iptv/categories/entertainment.m3u' },
    { id: 'custom', labelKey: 'liveCatCustom', url: '' }
  ];

  function extractAttr(line, attr) {
    const re = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    const m = String(line || '').match(re);
    return ((m && (m[1] ?? m[2])) || '').trim();
  }

  function normalizeChannelKey(name, tvgId) {
    const rawId = String(tvgId || '').trim().toLowerCase();
    if (rawId && !rawId.includes(' ')) return rawId;
    return String(name || '')
      .toLowerCase()
      .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
      .replace(/[^a-z0-9\u0400-\u04ff\u00c0-\u024f]+/g, ' ')
      .trim();
  }

  function cleanDisplayName(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isSafeStreamUrl(u) {
    return /^https?:\/\/\S+$/i.test(String(u || '').trim());
  }

  function addChannelEntry(byKey, out, entry) {
    if (!entry || !entry.name || !isSafeStreamUrl(entry.url)) return;
    const key = entry.id;
    const existing = byKey.get(key);
    if (existing) {
      if (!existing.logo && entry.logo) existing.logo = entry.logo;
      if (!existing.group && entry.group) existing.group = entry.group;
      const existingStream = existing.streams.find(s => s.url === entry.url);
      if (existingStream) {
        if (!existingStream.referer && entry.referer) existingStream.referer = entry.referer;
        if (!existingStream.userAgent && entry.userAgent) existingStream.userAgent = entry.userAgent;
      } else {
        existing.streams.push({ url: entry.url, referer: entry.referer || '', userAgent: entry.userAgent || '' });
      }
      return;
    }
    const ch = {
      id: key,
      name: entry.name,
      logo: entry.logo || '',
      group: entry.group || '',
      sourceId: entry.sourceId || '',
      streams: [{ url: entry.url, referer: entry.referer || '', userAgent: entry.userAgent || '' }]
    };
    byKey.set(key, ch);
    out.push(ch);
  }

  function parseM3u(text, sourceId) {
    const lines = String(text || '').split(/\r?\n/);
    const byKey = new Map();
    const out = [];
    let pending = null;
    let pendingGroup = '';
    let pendingReferer = '';
    let pendingUa = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const commaIdx = line.indexOf(',');
        const meta = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
        const namePart = commaIdx >= 0 ? line.slice(commaIdx + 1) : '';
        const tvgId = extractAttr(meta, 'tvg-id');
        const tvgName = extractAttr(meta, 'tvg-name');
        const logo = extractAttr(meta, 'tvg-logo');
        const group = extractAttr(meta, 'group-title') || pendingGroup;
        const name = cleanDisplayName(namePart || tvgName);
        pending = {
          id: normalizeChannelKey(name, tvgId) || ('ch_' + out.length),
          name,
          logo: isSafeStreamUrl(logo) ? logo : '',
          group: cleanDisplayName(group),
          referer: pendingReferer,
          userAgent: pendingUa,
          sourceId: sourceId || ''
        };
        pendingReferer = '';
        pendingUa = '';
        continue;
      }
      if (line.startsWith('#EXTGRP:')) {
        const g = cleanDisplayName(line.slice(8));
        if (pending && g && !pending.group) pending.group = g;
        else pendingGroup = g;
        continue;
      }
      if (/^#EXTVLCOPT:http-referrer=/i.test(line)) {
        const ref = line.slice(line.indexOf('=') + 1).trim();
        if (pending) pending.referer = ref;
        else pendingReferer = ref;
        continue;
      }
      if (/^#EXTVLCOPT:http-user-agent=/i.test(line)) {
        const ua = line.slice(line.indexOf('=') + 1).trim();
        if (pending) pending.userAgent = ua;
        else pendingUa = ua;
        continue;
      }
      if (line.startsWith('#')) continue;

      if (isSafeStreamUrl(line)) {
        const entry = pending || {
          id: normalizeChannelKey(line, '') || ('ch_' + out.length),
          name: line.replace(/^https?:\/\//i, '').split('/')[0],
          logo: '',
          group: pendingGroup,
          referer: pendingReferer,
          userAgent: pendingUa,
          sourceId: sourceId || ''
        };
        entry.url = line;
        addChannelEntry(byKey, out, entry);
      }
      pending = null;
      pendingReferer = '';
      pendingUa = '';
    }
    return out;
  }

  function mergeChannels(lists) {
    const byKey = new Map();
    const out = [];
    for (const list of (lists || [])) {
      if (!Array.isArray(list)) continue;
      for (const ch of list) {
        if (!ch || !ch.name || !Array.isArray(ch.streams)) continue;
        for (const st of ch.streams) {
          addChannelEntry(byKey, out, {
            id: ch.id || normalizeChannelKey(ch.name, ''),
            name: ch.name,
            logo: ch.logo || '',
            group: ch.group || '',
            sourceId: ch.sourceId || '',
            url: st.url,
            referer: st.referer || ''
          });
        }
      }
    }
    return out;
  }

  function filterChannels(channels, opts) {
    const o = opts || {};
    const q = String(o.query || '').trim().toLowerCase();
    const group = String(o.group || '').trim().toLowerCase();
    const onlyFav = Boolean(o.onlyFavorites);
    const favSet = o.favSet instanceof Set ? o.favSet : new Set(Array.isArray(o.favIds) ? o.favIds : []);
    const hideDead = Boolean(o.hideDead);
    const health = o.healthMap || {};

    return (Array.isArray(channels) ? channels : []).filter(ch => {
      if (!ch || !ch.name) return false;
      if (onlyFav && !favSet.has(ch.id)) return false;
      if (group && String(ch.group || '').toLowerCase() !== group) return false;
      if (q) {
        const nLow = String(ch.name).toLowerCase();
        const gLow = String(ch.group || '').toLowerCase();
        if (!nLow.includes(q) && !gLow.includes(q)) return false;
      }
      if (hideDead) {
        const allDead = ch.streams.length > 0 && ch.streams.every(s => health[s.url] === 'dead');
        if (allDead) return false;
      }
      return true;
    });
  }

  function getChannelInitials(name) {
    const words = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return 'TV';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[1][0]).toUpperCase();
  }

  return {
    PLAYLIST_SOURCES,
    parseM3u,
    mergeChannels,
    filterChannels,
    normalizeChannelKey,
    getChannelInitials
  };
});
