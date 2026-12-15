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
    {
      id: 'az',
      labelKey: 'liveCatAz',
      url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_azerbaijan.m3u8',
      urls: [
        'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_azerbaijan.m3u8',
        'https://iptv-org.github.io/iptv/countries/az.m3u'
      ]
    },
    {
      id: 'tr',
      labelKey: 'liveCatTr',
      url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_turkey.m3u8',
      urls: [
        'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_turkey.m3u8',
        'https://iptv-org.github.io/iptv/countries/tr.m3u'
      ]
    },
    {
      id: 'ru',
      labelKey: 'liveCatRu',
      url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_russia.m3u8',
      urls: [
        'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_russia.m3u8',
        'https://iptv-org.github.io/iptv/countries/ru.m3u'
      ]
    },
    { id: 'music', labelKey: 'liveCatMusic', url: 'https://iptv-org.github.io/iptv/categories/music.m3u' },
    { id: 'sports', labelKey: 'liveCatSports', url: 'https://iptv-org.github.io/iptv/categories/sports.m3u' },
    { id: 'entertainment', labelKey: 'liveCatEntertainment', url: 'https://iptv-org.github.io/iptv/categories/entertainment.m3u' },
    { id: 'custom', labelKey: 'liveCatCustom', url: '' }
  ];

  // Verified alternate public streams merged ahead of broken/blocked community entries.
  const CURATED_STREAMS_BY_SOURCE = {
    az: [
      {
        id: 'arb24.az',
        name: 'ARB 24',
        logo: 'https://i.imgur.com/mtvIFyq.png',
        group: 'News',
        sourceId: 'az',
        streams: [{ url: 'http://erlyvideo.izone.az:80/arb24/mono.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'arb.az',
        name: 'ARB TV',
        logo: '',
        group: 'General',
        sourceId: 'az',
        streams: [{ url: 'http://erlyvideo.izone.az:80/arb/mono.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'arbgunesh.az',
        name: 'ARB Günəş',
        logo: '',
        group: 'Kids',
        sourceId: 'az',
        streams: [{ url: 'http://erlyvideo.izone.az:80/arbgunesh/mono.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'xezertv.az',
        name: 'Xezer TV',
        logo: 'https://upload.wikimedia.org/wikipedia/en/0/05/Xazar_TV_Logo.png',
        group: 'General',
        sourceId: 'az',
        streams: [{ url: 'http://erlyvideo.izone.az:80/xezertv/mono.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'ictimaitv.az',
        name: 'İctimai TV',
        logo: '',
        group: 'General',
        sourceId: 'az',
        streams: [
          { url: 'https://live.itv.az/itv.m3u8', referer: '', userAgent: '' },
          { url: 'http://erlyvideo.izone.az:80/ictimaitv/mono.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'aztv.az',
        name: 'AzTV',
        logo: 'https://i.imgur.com/snBMMeH.png',
        group: 'General',
        sourceId: 'az',
        streams: [{ url: 'https://str.yodacdn.net/azertv/index.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'medeniyyettv.az',
        name: 'Mədəniyyət TV',
        logo: '',
        group: 'Culture',
        sourceId: 'az',
        streams: [
          { url: 'https://str.yodacdn.net/medeniyyettele/index.m3u8', referer: '', userAgent: '' },
          { url: 'http://erlyvideo.izone.az:80/medeniyyet/mono.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'bakutv.az',
        name: 'Baku TV',
        logo: '',
        group: 'News',
        sourceId: 'az',
        streams: [{ url: 'https://rtmp.baku.tv/hls/bakutv.m3u8', referer: '', userAgent: '' }]
      }
    ]
  };

  function getCuratedChannels(sourceId) {
    const list = CURATED_STREAMS_BY_SOURCE[sourceId];
    if (!Array.isArray(list)) return [];
    return list.map(ch => Object.assign({}, ch, { streams: ch.streams.map(s => Object.assign({}, s)) }));
  }

  function extractAttr(line, attr) {
    const re = new RegExp(`\\b${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    const m = String(line || '').match(re);
    return ((m && (m[1] ?? m[2])) || '').trim();
  }

  function normalizeChannelKey(name, tvgId) {
    const rawId = String(tvgId || '').trim().toLowerCase().replace(/@[a-z0-9]+$/i, '');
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
    const s = String(u || '').trim();
    if (!/^https?:\/\/\S+$/i.test(s)) return false;
    // Skip YouTube/webpage links from Free-TV lists that ExoPlayer cannot play directly as HLS/MP4.
    if (/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(s)) return false;
    return true;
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
            referer: st.referer || '',
            userAgent: st.userAgent || ''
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
    getCuratedChannels,
    parseM3u,
    mergeChannels,
    filterChannels,
    normalizeChannelKey,
    getChannelInitials
  };
});
