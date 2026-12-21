(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.KinoGoParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DATAVEX_REFERER = 'https://api.datavex.ws/';

  function extractJsonContainerAfter(text, marker, openChar, closeChar) {
    let pos = 0;
    while (pos < text.length) {
      const idx = text.indexOf(marker, pos);
      if (idx < 0) return null;
      let i = idx + marker.length;
      while (i < text.length && /\s/.test(text[i])) i++;
      if (i >= text.length || text[i] !== openChar) {
        pos = idx + marker.length;
        continue;
      }
      const start = i;
      let depth = 0;
      let inStr = false;
      let escaped = false;
      while (i < text.length) {
        const c = text[i];
        if (inStr) {
          if (escaped) escaped = false;
          else if (c === '\\') escaped = true;
          else if (c === '"') inStr = false;
        } else {
          if (c === '"') inStr = true;
          else if (c === openChar) depth++;
          else if (c === closeChar) {
            depth--;
            if (depth === 0) return text.slice(start, i + 1);
          }
        }
        i++;
      }
      return null;
    }
    return null;
  }

  function matchJsString(field, text) {
    const re = new RegExp(`\\b${field}\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`);
    const m = String(text || '').match(re);
    if (!m) return '';
    try {
      return JSON.parse(`["${m[1]}"]`)[0] || '';
    } catch (_) {
      return m[1].replace(/\\\//g, '/');
    }
  }

  function parseJsObjectLoose(raw) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      try {
        const quoted = String(raw || '').replace(/([{,]\s*)([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/g, '$1"$2":');
        return JSON.parse(quoted);
      } catch (_) {
        return null;
      }
    }
  }

  function parseQualityByWidth(text) {
    const qStr = extractJsonContainerAfter(text, 'qualityByWidth:', '{', '}');
    if (!qStr) return { qualities: [], maxQuality: 0 };
    const obj = parseJsObjectLoose(qStr);
    if (!obj || typeof obj !== 'object') return { qualities: [], maxQuality: 0 };
    const set = new Set();
    for (const val of Object.values(obj)) {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 240 && n <= 2160) set.add(Math.round(n));
    }
    const qualities = Array.from(set).sort((a, b) => b - a);
    if (!qualities.length || qualities[0] < 720) return { qualities: [], maxQuality: 0 };
    return { qualities, maxQuality: qualities[0] };
  }

  function isCamripAudioList(names) {
    if (!Array.isArray(names) || names.length === 0) return false;
    const real = names.map(n => String(n || '').trim()).filter(n => n && n.toLowerCase() !== 'delete');
    if (real.length === 0) return false;
    return real.every(n => /camrip|\bhdcam\b|\bhdts\b|\bts\b|telesync|экранк|телесинк|dragon money/i.test(n));
  }

  function parseKinoGoEmbedHtml(html, embedUrl) {
    const idx = String(html || '').indexOf('makePlayer(');
    if (idx < 0) return null;
    const block = html.slice(idx);
    if (/\bblocked\s*:\s*true\b/.test(block)) return null;
    const qInfo = parseQualityByWidth(block);

    const seasonsStr = extractJsonContainerAfter(block, 'seasons:', '[', ']');
    if (seasonsStr) {
      const arr = parseJsObjectLoose(seasonsStr);
      if (Array.isArray(arr) && arr.length > 0) {
        const sortedSeasons = arr.slice().sort((a, b) => (Number(a.season) || 0) - (Number(b.season) || 0));
        const outSeasons = [];
        for (const s of sortedSeasons) {
          const eps = Array.isArray(s.episodes) ? s.episodes.slice() : [];
          eps.sort((a, b) => (Number(a.episode) || 0) - (Number(b.episode) || 0));
          const outEps = eps
            .filter(ep => ep && (ep.hls || ep.dash))
            .map(ep => ({
              episode: String(ep.episode ?? '1'),
              title: String(ep.title || ''),
              dash: String(ep.dash || ''),
              hls: String(ep.hls || ''),
              audioNames: Array.isArray(ep.audio && ep.audio.names) ? ep.audio.names : [],
              cc: Array.isArray(ep.cc) ? ep.cc : []
            }));
          if (outEps.length) {
            outSeasons.push({ season: String(s.season ?? '1'), episodes: outEps });
          }
        }
        if (outSeasons.length) {
          return {
            found: true,
            provider: 'kinogo',
            isSeries: true,
            title: matchJsString('title', block),
            pageUrl: embedUrl,
            referer: DATAVEX_REFERER,
            qualities: qInfo.qualities,
            maxQuality: qInfo.maxQuality,
            seasons: outSeasons
          };
        }
      }
    }

    const srcIdx = block.indexOf('source:');
    const srcBlock = srcIdx >= 0 ? block.slice(srcIdx) : block;
    const hls = matchJsString('hls', srcBlock);
    const dash = matchJsString('dash', srcBlock);
    if (!hls && !dash) return null;

    let audioNames = [];
    const audioStr = extractJsonContainerAfter(srcBlock, 'audio:', '{', '}');
    if (audioStr) {
      const obj = parseJsObjectLoose(audioStr);
      if (obj && Array.isArray(obj.names)) audioNames = obj.names;
    }
    let cc = [];
    const ccStr = extractJsonContainerAfter(srcBlock, 'cc:', '[', ']');
    if (ccStr) {
      const arr = parseJsObjectLoose(ccStr);
      if (Array.isArray(arr)) cc = arr;
    }
    return {
      found: true,
      provider: 'kinogo',
      isSeries: false,
      title: matchJsString('title', block),
      pageUrl: embedUrl,
      referer: DATAVEX_REFERER,
      dash,
      hls,
      audioNames,
      cc,
      qualities: qInfo.qualities,
      maxQuality: qInfo.maxQuality,
      isCamrip: isCamripAudioList(audioNames)
    };
  }

  function shiftTimestamp(ts, offsetMs) {
    const m = String(ts).trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/);
    if (!m) return ts;
    const total =
      Number(m[1]) * 3600000 +
      Number(m[2]) * 60000 +
      Number(m[3]) * 1000 +
      Number(m[4]) +
      (Number(offsetMs) || 0);
    const clamped = Math.max(0, total);
    const h = String(Math.floor(clamped / 3600000)).padStart(2, '0');
    const min = String(Math.floor((clamped % 3600000) / 60000)).padStart(2, '0');
    const sec = String(Math.floor((clamped % 60000) / 1000)).padStart(2, '0');
    const ms = String(clamped % 1000).padStart(3, '0');
    return `${h}:${min}:${sec}.${ms}`;
  }

  function convertSubtitlesToVtt(rawText, offsetMs) {
    const clean = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    const fixed = clean.replace(
      /(\d{1,2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[,.]\d{3})/g,
      (_, a, b) => `${shiftTimestamp(a, offsetMs)} --> ${shiftTimestamp(b, offsetMs)}`
    );
    return /^WEBVTT/i.test(fixed) ? (fixed + '\n') : ('WEBVTT\n\n' + fixed + '\n');
  }

  return {
    parseKinoGoEmbedHtml,
    convertSubtitlesToVtt
  };
});
