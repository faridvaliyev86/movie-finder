(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MarkdownSync = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MD_TO_IMDB_GENRE = {
    'action': 'Action',
    'adventure': 'Adventure',
    'animation': 'Animation',
    'anime': 'Animation',
    'biography': 'Biography',
    'comedy': 'Comedy',
    'crime': 'Crime',
    'documentary': 'Documentary',
    'drama': 'Drama',
    'fantasy': 'Fantasy',
    'film noir': 'Film-Noir',
    'film-noir': 'Film-Noir',
    'history': 'History',
    'horror': 'Horror',
    'music': 'Music',
    'musical': 'Musical',
    'mystery': 'Mystery',
    'romance': 'Romance',
    'sci-fi': 'Sci-Fi',
    'sport': 'Sport',
    'thriller': 'Thriller',
    'war': 'War',
    'western': 'Western'
  };

  function toMdGenre(genres) {
    if (!genres) return '';
    const raw = Array.isArray(genres) ? (genres[0] || '') : String(genres);
    const low = String(raw).trim().toLowerCase();
    if (!low) return '';
    if (low === 'film-noir') return 'film noir';
    return low;
  }

  function toImdbGenre(raw) {
    const low = String(raw || '').trim().toLowerCase();
    if (!low) return '';
    return MD_TO_IMDB_GENRE[low] || (low.charAt(0).toUpperCase() + low.slice(1));
  }

  function normalizeTitle(title) {
    return String(title || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[’'`"«»]/g, '')
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ')
      .trim();
  }

  function titleYearKey(title, year) {
    const nt = normalizeTitle(title);
    if (!nt) return '';
    const y = Number(year) || 0;
    return y ? (nt + ':' + y) : nt;
  }

  function todayIsoDate(nowDate) {
    const d = nowDate instanceof Date ? nowDate : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function sanitizeCell(text) {
    return String(text == null ? '' : text)
      .replace(/[\r\n]+/g, ' ')
      .replace(/\|/g, '/')
      .trim();
  }

  function parseTableLine(line) {
    const trimmed = String(line || '').trim();
    if (!trimmed.startsWith('|')) return null;
    const raw = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
    return raw.split('|').map(c => c.trim());
  }

  function locateTable(mdText) {
    const eol = mdText && mdText.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
    const lines = String(mdText || '').split(/\r?\n/);
    let headerIdx = -1;
    for (let i = 0; i < lines.length - 1; i++) {
      const cols = parseTableLine(lines[i]);
      if (!cols || cols.length < 4) continue;
      const low = cols.map(c => c.toLowerCase());
      if (low.includes('title') && low.includes('rating')) {
        const sep = lines[i + 1].trim();
        if (sep.startsWith('|') && sep.includes('---')) {
          headerIdx = i;
          break;
        }
      }
    }
    if (headerIdx < 0) {
      return { found: false, eol, lines, headerIdx: -1, endIdx: -1, colMap: null, rows: [] };
    }
    const headerCols = parseTableLine(lines[headerIdx]);
    const colMap = {
      count: headerCols.length,
      title: headerCols.findIndex(c => c.toLowerCase() === 'title'),
      russianTitle: headerCols.findIndex(c => c.toLowerCase().includes('russian')),
      year: headerCols.findIndex(c => c.toLowerCase() === 'year'),
      type: headerCols.findIndex(c => c.toLowerCase() === 'type'),
      genre: headerCols.findIndex(c => c.toLowerCase() === 'genre'),
      rating: headerCols.findIndex(c => c.toLowerCase() === 'rating'),
      ratedOn: headerCols.findIndex(c => c.toLowerCase().includes('rated')),
      kinopoisk: headerCols.findIndex(c => c.toLowerCase().includes('kinopoisk'))
    };

    const rows = [];
    let endIdx = headerIdx + 2;
    while (endIdx < lines.length) {
      const l = lines[endIdx].trim();
      if (!l.startsWith('|')) break;
      const cols = parseTableLine(l);
      if (cols && cols.length >= 4) {
        while (cols.length < colMap.count) cols.push('');
        const get = (idx) => (idx >= 0 && idx < cols.length ? cols[idx] : '');
        const score = parseInt(get(colMap.rating), 10) || 0;
        const year = parseInt(get(colMap.year), 10) || 0;
        const rawType = get(colMap.type).toLowerCase();
        rows.push({
          cols: cols.slice(0, colMap.count),
          title: get(colMap.title),
          russianTitle: get(colMap.russianTitle),
          year,
          type: rawType === 'series' ? 'series' : 'movie',
          rawType: rawType || 'film',
          genreRaw: get(colMap.genre),
          genre: toImdbGenre(get(colMap.genre)),
          rating: score,
          ratedOn: get(colMap.ratedOn),
          kinopoiskId: get(colMap.kinopoisk)
        });
      }
      endIdx++;
    }
    return { found: true, eol, lines, headerIdx, endIdx, colMap, rows };
  }

  function parseMoviesMarkdown(mdText) {
    const tbl = locateTable(mdText);
    if (!tbl.found) return [];
    return tbl.rows
      .filter(r => r.title && r.rating >= 1 && r.rating <= 10)
      .map(r => ({
        title: r.title,
        russianTitle: r.russianTitle,
        year: r.year,
        type: r.type,
        genre: r.genre,
        genreRaw: r.genreRaw,
        score: r.rating,
        ratedOn: r.ratedOn,
        kinopoiskId: r.kinopoiskId
      }));
  }

  function rowMatchesEntry(row, entry) {
    if (!row || !entry) return false;
    const entryType = (entry.type === 'series' || entry.isSeries) ? 'series' : 'movie';
    if (row.type && entryType && row.type !== entryType) return false;

    const eYear = Number(entry.year) || 0;
    const rYear = Number(row.year) || 0;
    if (eYear > 0 && rYear > 0 && Math.abs(eYear - rYear) > 1) return false;

    const candidateNames = [
      entry.enTitle,
      entry.title,
      entry.origTitle,
      entry.russianTitle
    ].map(normalizeTitle).filter(Boolean);

    const rowNames = [row.title, row.russianTitle].map(normalizeTitle).filter(Boolean);
    for (const cn of candidateNames) {
      if (rowNames.includes(cn)) return true;
    }
    return false;
  }

  function formatRowLine(cols) {
    return '| ' + cols.map(c => sanitizeCell(c)).join(' | ') + ' |';
  }

  function upsertRatingInMarkdown(mdText, entry, nowDate) {
    if (!entry || !entry.title) return { text: String(mdText || ''), action: 'noop', count: 0 };
    let tbl = locateTable(mdText);

    if (!tbl.found) {
      const eol = '\n';
      const base = String(mdText || '').trim();
      const skeleton = (base ? base + '\n\n' : '# Movies\n\n')
        + '## Rated (0)\n'
        + '| Title | Russian title | Year | Type | Genre | Rating | Rated on | Kinopoisk |\n'
        + '|---|---|---|---|---|---|---|---|\n';
      tbl = locateTable(skeleton);
      tbl.eol = eol;
    }

    const colMap = tbl.colMap;
    const rows = tbl.rows.slice();
    const score = Number(entry.score) || 0;
    const matchIdx = rows.findIndex(r => rowMatchesEntry(r, entry));
    let action = 'noop';

    if (score <= 0) {
      if (matchIdx >= 0) {
        rows.splice(matchIdx, 1);
        action = 'removed';
      }
    } else {
      const dateStr = entry.ratedOn || todayIsoDate(nowDate);
      if (matchIdx >= 0) {
        const target = rows[matchIdx];
        const nextCols = target.cols.slice();
        if (colMap.rating >= 0) nextCols[colMap.rating] = String(Math.round(score));
        if (colMap.ratedOn >= 0) nextCols[colMap.ratedOn] = dateStr;
        if (colMap.russianTitle >= 0 && !nextCols[colMap.russianTitle] && entry.russianTitle) {
          nextCols[colMap.russianTitle] = sanitizeCell(entry.russianTitle);
        }
        target.cols = nextCols;
        target.rating = Math.round(score);
        target.ratedOn = dateStr;
        action = 'updated';
      } else {
        const cols = new Array(colMap.count).fill('');
        const displayTitle = sanitizeCell(entry.enTitle || entry.title || entry.origTitle);
        const typeStr = (entry.type === 'series' || entry.isSeries) ? 'series' : 'film';
        if (colMap.title >= 0) cols[colMap.title] = displayTitle;
        if (colMap.russianTitle >= 0) cols[colMap.russianTitle] = sanitizeCell(entry.russianTitle || '');
        if (colMap.year >= 0) cols[colMap.year] = entry.year ? String(entry.year) : '';
        if (colMap.type >= 0) cols[colMap.type] = typeStr;
        if (colMap.genre >= 0) cols[colMap.genre] = toMdGenre(entry.genres || entry.genre);
        if (colMap.rating >= 0) cols[colMap.rating] = String(Math.round(score));
        if (colMap.ratedOn >= 0) cols[colMap.ratedOn] = dateStr;
        if (colMap.kinopoisk >= 0) cols[colMap.kinopoisk] = sanitizeCell(entry.kinopoiskId || '');
        rows.push({
          cols,
          title: displayTitle,
          russianTitle: entry.russianTitle || '',
          year: Number(entry.year) || 0,
          type: typeStr === 'series' ? 'series' : 'movie',
          rawType: typeStr,
          genreRaw: colMap.genre >= 0 ? cols[colMap.genre] : '',
          genre: toImdbGenre(colMap.genre >= 0 ? cols[colMap.genre] : ''),
          rating: Math.round(score),
          ratedOn: dateStr,
          kinopoiskId: entry.kinopoiskId || ''
        });
        action = 'added';
      }
    }

    // Keep exact MOVIES.md ordering: Rating descending, then Title ascending
    rows.sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      return String(a.title || '').localeCompare(String(b.title || ''), 'en', { sensitivity: 'base' });
    });

    const before = tbl.lines.slice(0, tbl.headerIdx);
    // Update "## Rated (N)" heading right above the table if present
    for (let i = before.length - 1; i >= Math.max(0, before.length - 4); i--) {
      if (/^##\s+Rated\s*\(\d+\)\s*$/i.test(before[i].trim())) {
        before[i] = before[i].replace(/\(\d+\)/, '(' + rows.length + ')');
        break;
      }
    }

    const headerLines = tbl.lines.slice(tbl.headerIdx, tbl.headerIdx + 2);
    const bodyLines = rows.map(r => formatRowLine(r.cols));
    const after = tbl.lines.slice(tbl.endIdx);
    const outLines = before.concat(headerLines, bodyLines, after);
    return {
      text: outLines.join(tbl.eol),
      action,
      count: rows.length
    };
  }

  function buildTitleYearIndex(ratingsMap) {
    const byTypeNameExactYear = new Map();
    const byTypeNameFuzzyYear = new Map();
    const byTypeName = new Map();
    const byTypeNameNoYear = new Map();
    const byNameYear = new Set();
    const byNameOnly = new Set();
    // Same as above but prefixed with "movie|" / "series|", so rating the Fargo film doesn't hide the Fargo show.
    const typedNameYear = new Set();
    const typedNameOnly = new Set();
    if (ratingsMap && typeof ratingsMap === 'object') {
      for (const k of Object.keys(ratingsMap)) {
        const r = ratingsMap[k];
        if (!r || !r.score) continue;
        const hit = { key: k, entry: r };
        const y = Number(r.year) || 0;
        const type = (r.type === 'series' || r.isSeries) ? 'series' : 'movie';
        const names = [r.title, r.origTitle, r.russianTitle].map(normalizeTitle).filter(Boolean);
        for (const n of names) {
          const kNoYr = type + '|' + n;
          if (!byTypeName.has(kNoYr)) byTypeName.set(kNoYr, hit);
          if (y > 0) {
            const exact = type + '|' + n + ':' + y;
            if (!byTypeNameExactYear.has(exact)) byTypeNameExactYear.set(exact, hit);
            for (const dy of [-1, 1]) {
              const fuzzy = type + '|' + n + ':' + (y + dy);
              if (!byTypeNameFuzzyYear.has(fuzzy)) byTypeNameFuzzyYear.set(fuzzy, hit);
            }
            byNameYear.add(n + ':' + y);
            byNameYear.add(n + ':' + (y - 1));
            byNameYear.add(n + ':' + (y + 1));
            for (const dy of [0, -1, 1]) typedNameYear.add(type + '|' + n + ':' + (y + dy));
          } else {
            if (!byTypeNameNoYear.has(kNoYr)) byTypeNameNoYear.set(kNoYr, hit);
            byNameOnly.add(n);
            typedNameOnly.add(type + '|' + n);
          }
        }
      }
    }
    const find = (item) => {
      if (!item) return null;
      const type = (item.type === 'series' || item.isSeries) ? 'series' : 'movie';
      const y = Number(item.year) || 0;
      const names = [item.enTitle, item.title, item.origTitle, item.russianTitle, item.ruTitle]
        .map(normalizeTitle).filter(Boolean);
      if (y > 0) {
        for (const n of names) {
          const exact = byTypeNameExactYear.get(type + '|' + n + ':' + y);
          if (exact) return exact;
        }
        for (const n of names) {
          const fuzzy = byTypeNameFuzzyYear.get(type + '|' + n + ':' + y);
          if (fuzzy) return fuzzy;
        }
        for (const n of names) {
          const noYrHit = byTypeNameNoYear.get(type + '|' + n);
          if (noYrHit) return noYrHit;
        }
      } else {
        for (const n of names) {
          const anyHit = byTypeName.get(type + '|' + n);
          if (anyHit) return anyHit;
        }
      }
      return null;
    };
    return { byTypeNameYear: byTypeNameExactYear, byTypeName, byNameYear, byNameOnly, typedNameYear, typedNameOnly, find };
  }

  function findRatingForItem(item, ratingsMap, prebuiltIndex) {
    if (!item || !ratingsMap || typeof ratingsMap !== 'object') return null;
    const imdbId = item.imdbId && /^tt\d+$/i.test(item.imdbId) ? item.imdbId.toLowerCase() : '';
    if (imdbId && ratingsMap[imdbId] && ratingsMap[imdbId].score) {
      return { key: imdbId, entry: ratingsMap[imdbId] };
    }
    if (item.url && ratingsMap[item.url] && ratingsMap[item.url].score) {
      return { key: item.url, entry: ratingsMap[item.url] };
    }
    const idx = prebuiltIndex || buildTitleYearIndex(ratingsMap);
    return idx.find(item);
  }

  return {
    toMdGenre,
    toImdbGenre,
    normalizeTitle,
    titleYearKey,
    todayIsoDate,
    parseMoviesMarkdown,
    upsertRatingInMarkdown,
    findRatingForItem,
    buildTitleYearIndex
  };
});
