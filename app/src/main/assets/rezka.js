(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RezkaCatalog = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_MIRROR = 'https://rezka.ag';
  const DEFAULT_BACKUP_MIRRORS = [
    'https://rezka.ag',
    'https://hdrezka.ag',
    'https://hdrezka.me',
    'https://rezka-ua.org'
  ];

  function parseMirrorList(primary, rawBackups) {
    const out = [];
    const seen = new Set();
    const push = (u) => {
      if (!u || !String(u).trim()) return;
      const norm = normalizeMirror(u);
      if (!seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    };
    push(primary || DEFAULT_MIRROR);
    const extra = Array.isArray(rawBackups)
      ? rawBackups
      : String(rawBackups || '').split(/[\s,;]+/);
    for (const m of extra) push(m);
    for (const d of DEFAULT_BACKUP_MIRRORS) push(d);
    return out;
  }

  function normalizeMirror(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return DEFAULT_MIRROR;
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
    try {
      const u = new URL(withScheme);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return DEFAULT_MIRROR;
      return u.origin;
    } catch (_) {
      return DEFAULT_MIRROR;
    }
  }

  function resolveUrl(base, href) {
    if (!href) return '';
    try {
      return new URL(href, base).toString();
    } catch (_) {
      return '';
    }
  }

  function buildSearchUrl(mirror, query) {
    const base = normalizeMirror(mirror);
    const q = encodeURIComponent(String(query || '').trim());
    return base + '/search/?do=search&subaction=search&q=' + q;
  }

  function buildCategoryUrl(mirror, category) {
    const base = normalizeMirror(mirror);
    const paths = {
      new: '/new/',
      films: '/films/best/',
      series: '/series/best/',
      cartoons: '/cartoons/best/',
      animation: '/animation/best/'
    };
    return base + (paths[category] || '/films/best/');
  }

  function decodeHtmlEntities(str) {
    if (!str) return '';
    return String(str)
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripTags(html) {
    return decodeHtmlEntities(String(html || '').replace(/<[^>]+>/g, ' '));
  }

  function unescapeUnicode(str) {
    if (!str) return '';
    return String(str)
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\\//g, '/');
  }

  function cleanLabel(str) {
    return stripTags(unescapeUnicode(str)).replace(/\s+/g, ' ').trim();
  }

  function isBotChallenge(html) {
    const text = String(html || '');
    if (!text.trim()) return true;
    return text.includes('within.website')
      || text.includes('Проверяем, что вы не бот')
      || text.includes('cf-browser-verification')
      || text.includes('challenges.cloudflare.com')
      || text.includes('Attention Required!')
      || text.includes('Just a moment...');
  }

  function mapKind(rawClass, rawText) {
    const c = String(rawClass || '').toLowerCase();
    const t = String(rawText || '').toLowerCase();
    if (c.includes('series') || t.includes('сериал')) return 'Series';
    if (c.includes('cartoons') || t.includes('мультфильм')) return 'Cartoon';
    if (c.includes('animation') || t.includes('аниме')) return 'Anime';
    if (c.includes('films') || t.includes('фильм')) return 'Film';
    return 'Video';
  }

  function parseRezkaListing(html, mirror) {
    const base = normalizeMirror(mirror);
    const text = String(html || '');
    const items = [];
    const seen = new Set();

    const parts = text.split(/<div\s+class="b-content__inline_item"/i);
    for (let i = 1; i < parts.length; i++) {
      const chunk = parts[i];
      const gt = chunk.indexOf('>');
      if (gt < 0) continue;
      const attrs = chunk.slice(0, gt);
      const body = chunk.slice(gt + 1, gt + 4000);

      const idMatch = attrs.match(/data-id="(\d+)"/i);
      const urlAttr = attrs.match(/data-url="([^"]+)"/i);
      const linkMatch = body.match(/<div\s+class="b-content__inline_item-link"[^>]*>[\s\S]*?<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>(?:\s*<div[^>]*>([\s\S]*?)<\/div>)?/i);

      const rawUrl = (urlAttr && urlAttr[1]) || (linkMatch && linkMatch[1]) || '';
      const url = resolveUrl(base, rawUrl);
      if (!url || seen.has(url)) continue;
      seen.add(url);

      const title = linkMatch ? stripTags(linkMatch[2]) : '';
      if (!title) continue;

      const meta = linkMatch && linkMatch[3] ? stripTags(linkMatch[3]) : '';

      const imgMatch = body.match(/<img[^>]+src="([^"]+)"/i);
      const posterUrl = imgMatch ? resolveUrl(base, imgMatch[1]) : '';

      const catMatch = body.match(/<span\s+class="cat\s+([^"]+)"[^>]*>([\s\S]*?)<\/span>/i);
      const kind = mapKind(catMatch ? catMatch[1] : '', catMatch ? stripTags(catMatch[2]) : '');

      const infoMatch = body.match(/<span\s+class="info"[^>]*>([\s\S]*?)<\/span>/i);
      const badge = infoMatch ? stripTags(infoMatch[1]) : '';

      items.push({
        id: idMatch ? idMatch[1] : url,
        title: title,
        url: url,
        posterUrl: posterUrl,
        meta: meta,
        kind: kind,
        badge: badge
      });
    }

    return items;
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(hrs > 0 ? 2 : 1, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? (hrs + ':' + mm + ':' + ss) : (mm + ':' + ss);
  }

  function base64EncodeAscii(str) {
    if (typeof btoa === 'function') return btoa(str);
    return Buffer.from(str, 'utf8').toString('base64');
  }

  function base64DecodeUtf8(b64) {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    }
    return Buffer.from(b64, 'base64').toString('utf8');
  }

  function decodeRezkaStreams(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed.startsWith('#h')) return trimmed;
    let data = trimmed.slice(2);
    const trashChars = ['@', '#', '!', '^', '$'];
    const trashCombos = [];
    for (let i = 0; i < trashChars.length; i++) {
      for (let j = 0; j < trashChars.length; j++) {
        trashCombos.push(trashChars[i] + trashChars[j]);
        for (let k = 0; k < trashChars.length; k++) {
          trashCombos.push(trashChars[i] + trashChars[j] + trashChars[k]);
        }
      }
    }
    for (let i = 0; i < trashCombos.length; i++) {
      const token = '//_//' + base64EncodeAscii(trashCombos[i]);
      if (data.indexOf(token) !== -1) {
        data = data.split(token).join('');
      }
    }
    data = data.replace(/\/\/_\/\//g, '');
    try {
      return base64DecodeUtf8(data);
    } catch (_) {
      return '';
    }
  }

  function qualityRank(label, isPremium) {
    const lower = String(label || '').toLowerCase();
    let score = 100;
    if (lower.includes('2160') || lower.includes('4k')) score = 500;
    else if (lower.includes('1440')) score = 400;
    else if (lower.includes('1080')) score = 300;
    else if (lower.includes('720')) score = 200;
    else if (lower.includes('480')) score = 120;
    else if (lower.includes('360')) score = 80;
    else if (lower.includes('240')) score = 40;
    if (isPremium || lower.includes('ultra')) score -= 1000;
    return score;
  }

  function parseStreamsString(raw) {
    const decoded = decodeRezkaStreams(unescapeUnicode(raw));
    if (!decoded) return [];
    const results = [];
    const parts = decoded.split(',');
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (!part) continue;
      const m = part.match(/^\[([^\]]+)\](.+)$/);
      const rawLabel = m ? m[1] : 'Auto';
      const hasPaywallTag = /pjs-prem-quality|prem\.svg/i.test(rawLabel);
      const quality = cleanLabel(rawLabel) || 'Auto';
      const isPremium = hasPaywallTag || /\bultra\b/i.test(quality);
      const urlsPart = m ? m[2].trim() : part;
      const candidates = urlsPart.split(/\s+or\s+/i).map(s => s.trim()).filter(s => /^https?:\/\//i.test(s));
      if (candidates.length === 0) continue;
      const hlsUrl = candidates.find(u => u.toLowerCase().includes('.m3u8')) || '';
      const mp4Url = candidates.find(u => !u.toLowerCase().includes('.m3u8') && u.toLowerCase().includes('.mp4')) || '';
      const bestUrl = hlsUrl || mp4Url || candidates[0];
      const mimeType = bestUrl.toLowerCase().includes('.m3u8') ? 'application/x-mpegurl' : 'video/mp4';
      results.push({
        quality: isPremium && !/vip|prem/i.test(quality) ? (quality + ' (VIP)') : quality,
        url: bestUrl,
        hlsUrl: hlsUrl,
        mp4Url: mp4Url,
        mimeType: mimeType,
        isPremium: isPremium,
        hasPaywallTag: hasPaywallTag,
        score: qualityRank(quality, isPremium)
      });
    }
    const unlocked = results.filter(s => !s.isPremium);
    const filtered = unlocked.length > 0 ? results.filter(s => !s.hasPaywallTag) : results;
    filtered.sort((a, b) => b.score - a.score);
    return filtered;
  }

  const STUB_MAX_SECONDS = 125;

  function applyDurationProbe(streams, durations) {
    if (!Array.isArray(streams) || streams.length === 0) {
      return { streams: [], allStubs: false, droppedStubs: 0, verifiedFullCount: 0 };
    }
    const durs = Array.isArray(durations) ? durations : [];
    const annotated = streams.map((s, idx) => {
      const d = Number(durs[idx]);
      const valid = Number.isFinite(d) && d > 0;
      const isStub = valid && d <= STUB_MAX_SECONDS;
      const copy = Object.assign({}, s, {
        durationSec: valid ? Math.round(d) : 0,
        isStub: isStub,
        verifiedFull: valid && d > STUB_MAX_SECONDS
      });
      if (isStub) {
        copy.isPremium = true;
        if (!/vip|1m|stub/i.test(copy.quality)) copy.quality = copy.quality + ' (1m VIP)';
        copy.score = (copy.score || 0) - 1000;
      }
      return copy;
    });

    const stubs = annotated.filter(s => s.isStub);
    const nonStubs = annotated.filter(s => !s.isStub);
    const verifiedFullCount = annotated.filter(s => s.verifiedFull).length;

    if (stubs.length > 0 && nonStubs.length > 0) {
      nonStubs.sort((a, b) => b.score - a.score);
      return {
        streams: nonStubs,
        allStubs: false,
        droppedStubs: stubs.length,
        verifiedFullCount: verifiedFullCount
      };
    }

    return {
      streams: annotated,
      allStubs: stubs.length > 0 && stubs.length === annotated.length,
      droppedStubs: 0,
      verifiedFullCount: verifiedFullCount
    };
  }

  function guessLangCode(label) {
    const l = String(label || '').toLowerCase();
    if (l.includes('рус') || l.includes('rus')) return 'ru';
    if (l.includes('анг') || l.includes('eng')) return 'en';
    if (l.includes('укр') || l.includes('ukr')) return 'uk';
    if (l.includes('азер') || l.includes('azer')) return 'az';
    if (l.includes('нем') || l.includes('ger') || l.includes('deu')) return 'de';
    if (l.includes('фра') || l.includes('fre') || l.includes('fra')) return 'fr';
    if (l.includes('исп') || l.includes('spa')) return 'es';
    if (l.includes('итал') || l.includes('ita')) return 'it';
    if (l.includes('порт') || l.includes('por')) return 'pt';
    if (l.includes('пол') || l.includes('pol')) return 'pl';
    if (l.includes('тур') || l.includes('tur')) return 'tr';
    if (l.includes('араб') || l.includes('ara')) return 'ar';
    if (l.includes('япон') || l.includes('jap') || l.includes('jpn')) return 'ja';
    if (l.includes('кор') || l.includes('kor')) return 'ko';
    if (l.includes('кит') || l.includes('chi') || l.includes('zho')) return 'zh';
    return '';
  }

  function parseSubtitlesString(raw) {
    if (!raw || typeof raw !== 'string') return [];
    const unescaped = unescapeUnicode(raw);
    const results = [];
    // Split only on commas that start a new "[Label]url" entry: labels like "English, SDH" contain commas.
    const parts = unescaped.split(/,(?=\s*\[)/);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (!part) continue;
      const m = part.match(/^\[([^\]]+)\](https?:\/\/.+)$/i);
      if (!m) continue;
      const label = cleanLabel(m[1]);
      if (!label) continue;
      const url = m[2].trim();
      results.push({
        label: label,
        url: url,
        lang: guessLangCode(label)
      });
    }
    return results;
  }

  function getHistoryDateBucket(timestampMs, nowMs) {
    const ts = Number(timestampMs) || 0;
    const now = Number(nowMs) || Date.now();
    if (!ts) return 'older';
    const d = new Date(ts);
    const n = new Date(now);
    const startToday = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    const startYesterday = startToday - 86400000;
    const startWeek = startToday - 6 * 86400000;
    if (ts >= startToday) return 'today';
    if (ts >= startYesterday) return 'yesterday';
    if (ts >= startWeek) return 'week';
    return 'older';
  }

  function sortAndFilterWatchHistory(list, opts) {
    const arr = Array.isArray(list) ? list.slice() : [];
    const o = opts || {};
    const q = String(o.query || '').trim().toLowerCase();
    const type = o.type || 'all'; // 'all' | 'movie' | 'series'
    const sort = o.sort || 'newest'; // 'newest' | 'oldest' | 'title' | 'most_watched'

    const filtered = arr.filter((item) => {
      if (!item || !item.title) return false;
      if (type === 'movie' && item.isSeries) return false;
      if (type === 'series' && !item.isSeries) return false;
      if (q && !String(item.title).toLowerCase().includes(q)) return false;
      return true;
    });

    if (sort === 'oldest') {
      filtered.sort((a, b) => (Number(a.watchedAt || a.updatedAt) || 0) - (Number(b.watchedAt || b.updatedAt) || 0));
    } else if (sort === 'title') {
      filtered.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
    } else if (sort === 'most_watched') {
      filtered.sort((a, b) => ((Number(b.watchCount) || 1) - (Number(a.watchCount) || 1))
        || ((Number(b.watchedAt || b.updatedAt) || 0) - (Number(a.watchedAt || a.updatedAt) || 0)));
    } else {
      filtered.sort((a, b) => (Number(b.watchedAt || b.updatedAt) || 0) - (Number(a.watchedAt || a.updatedAt) || 0));
    }
    return filtered;
  }

  return {
    DEFAULT_MIRROR,
    DEFAULT_BACKUP_MIRRORS,
    normalizeMirror,
    parseMirrorList,
    buildSearchUrl,
    buildCategoryUrl,
    isBotChallenge,
    parseRezkaListing,
    formatTime,
    decodeRezkaStreams,
    parseStreamsString,
    applyDurationProbe,
    guessLangCode,
    parseSubtitlesString,
    getHistoryDateBucket,
    sortAndFilterWatchHistory
  };
});
