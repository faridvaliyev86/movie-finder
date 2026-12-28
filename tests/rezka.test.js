const test = require('node:test');
const assert = require('node:assert/strict');
const rezka = require('../app/src/main/assets/rezka.js');
const imdb = require('../app/src/main/assets/imdb.js');
const i18n = require('../app/src/main/assets/i18n.js');

test('normalizeMirror handles bare hosts and trailing paths', () => {
  assert.equal(rezka.normalizeMirror(''), 'https://rezka.ag');
  assert.equal(rezka.normalizeMirror('rezka.ag/films/'), 'https://rezka.ag');
  assert.equal(rezka.normalizeMirror('https://hdrezka.me/new/'), 'https://hdrezka.me');
  assert.equal(rezka.normalizeMirror('javascript:alert(1)'), 'https://rezka.ag');
});

test('buildSearchUrl and buildCategoryUrl construct valid URLs', () => {
  assert.equal(
    rezka.buildSearchUrl('https://rezka.ag', 'Inception 2010'),
    'https://rezka.ag/search/?do=search&subaction=search&q=Inception%202010'
  );
  assert.equal(
    rezka.buildCategoryUrl('https://rezka.ag/', 'series'),
    'https://rezka.ag/series/best/'
  );
});

test('isBotChallenge detects Anubis and Cloudflare challenge pages', () => {
  assert.equal(rezka.isBotChallenge('<title>Проверяем, что вы не бот!</title>'), true);
  assert.equal(rezka.isBotChallenge('<link href="/.within.website/x/xess.css">'), true);
  assert.equal(rezka.isBotChallenge('<div class="b-content__inline_item"></div>'), false);
});

test('parseRezkaListing extracts movie and series cards cleanly', () => {
  const sampleHtml = `
    <div class="b-content__inline_items">
      <div class="b-content__inline_item" data-id="770" data-url="https://rezka.ag/films/action/770-nachalo-2010.html">
        <div class="b-content__inline_item-cover">
          <a href="/films/action/770-nachalo-2010.html">
            <img src="https://static.hdrezka.ac/i/2020/1/1/poster1.jpg" alt="" />
            <span class="cat films"><i class="entity">Фильм</i></span>
          </a>
        </div>
        <div class="b-content__inline_item-link">
          <a href="https://rezka.ag/films/action/770-nachalo-2010.html">Начало</a>
          <div>2010, США, Фантастика</div>
        </div>
      </div>
      <div class="b-content__inline_item" data-id="1234" data-url="/series/drama/1234-breaking-bad.html">
        <div class="b-content__inline_item-cover">
          <a href="/series/drama/1234-breaking-bad.html">
            <img src="/i/poster2.jpg" alt="" />
            <span class="cat series"><i class="entity">Сериал</i></span>
            <span class="info">5 сезон 16 серия</span>
          </a>
        </div>
        <div class="b-content__inline_item-link">
          <a href="/series/drama/1234-breaking-bad.html">Во все тяжкие</a>
          <div>2008 - 2013, США, Драма</div>
        </div>
      </div>
    </div>
  `;

  const items = rezka.parseRezkaListing(sampleHtml, 'https://rezka.ag');
  assert.equal(items.length, 2);

  assert.equal(items[0].id, '770');
  assert.equal(items[0].title, 'Начало');
  assert.equal(items[0].url, 'https://rezka.ag/films/action/770-nachalo-2010.html');
  assert.equal(items[0].posterUrl, 'https://static.hdrezka.ac/i/2020/1/1/poster1.jpg');
  assert.equal(items[0].meta, '2010, США, Фантастика');
  assert.equal(items[0].kind, 'Film');
  assert.equal(items[0].badge, '');

  assert.equal(items[1].id, '1234');
  assert.equal(items[1].title, 'Во все тяжкие');
  assert.equal(items[1].url, 'https://rezka.ag/series/drama/1234-breaking-bad.html');
  assert.equal(items[1].posterUrl, 'https://rezka.ag/i/poster2.jpg');
  assert.equal(items[1].kind, 'Series');
  assert.equal(items[1].badge, '5 сезон 16 серия');
});

test('formatTime formats mm:ss and h:mm:ss', () => {
  assert.equal(rezka.formatTime(0), '0:00');
  assert.equal(rezka.formatTime(65), '1:05');
  assert.equal(rezka.formatTime(3661), '1:01:01');
});

test('decodeRezkaStreams and parseStreamsString decode obfuscated HDRezka streams and put free streams before VIP Ultra', () => {
  const plain = '[720p]https://cdn.example.com/720.mp4:hls:manifest.m3u8 or https://cdn.example.com/720.mp4,[1080p]https://cdn.example.com/1080.mp4:hls:manifest.m3u8 or https://cdn.example.com/1080.mp4,[1080p Ultra]https://cdn.example.com/1080u.mp4:hls:manifest.m3u8 or https://cdn.example.com/1080u.mp4';
  const b64 = Buffer.from(plain, 'utf8').toString('base64');
  const trash = '//_//' + Buffer.from('@#!').toString('base64');
  const encoded = '#h' + b64.slice(0, 12) + trash + b64.slice(12);

  const streams = rezka.parseStreamsString(encoded);
  assert.equal(streams.length, 3);
  assert.equal(streams[0].quality, '1080p');
  assert.equal(streams[0].isPremium, false);
  assert.equal(streams[0].hlsUrl, 'https://cdn.example.com/1080.mp4:hls:manifest.m3u8');
  assert.equal(streams[0].mp4Url, 'https://cdn.example.com/1080.mp4');
  assert.equal(streams[0].mimeType, 'application/x-mpegurl');
  assert.equal(streams[1].quality, '720p');
  assert.equal(streams[2].isPremium, true);
  assert.ok(streams[2].quality.includes('Ultra'));
});

test('parseSubtitlesString extracts subtitle labels, URLs, and language codes', () => {
  const subs = rezka.parseSubtitlesString('[\\u0420\\u0443\\u0441\\u0441\\u043a\\u0438\\u0439]https:\\/\\/cdn.example.com\\/ru.vtt,[English]https://cdn.example.com/en.vtt');
  assert.equal(subs.length, 2);
  assert.deepEqual(subs[0], { label: 'Русский', url: 'https://cdn.example.com/ru.vtt', lang: 'ru' });
  assert.deepEqual(subs[1], { label: 'English', url: 'https://cdn.example.com/en.vtt', lang: 'en' });
});

test('parseStreamsString filters out paywalled pjs-prem-quality VIP teasers when free streams exist', () => {
  const raw = '[<span class="pjs-prem-quality">1080p Ultra<img src="https://static.hdrezka.ac/prem.svg" alt=""></span>]https://cdn.example.com/1080u.m3u8,[1080p]https://cdn.example.com/1080.m3u8,[720p]https://cdn.example.com/720.m3u8';
  const streams = rezka.parseStreamsString(raw);
  assert.equal(streams.length, 2);
  assert.equal(streams[0].quality, '1080p');
  assert.equal(streams[1].quality, '720p');
});

test('ImdbEngine builds HD posters and applies genre, year, minRating, and sort together', () => {
  const items = [
    imdb.normalizeYtsMovie({ imdb_code: 'tt0816692', title: 'Interstellar', year: 2014, rating: 8.7, genres: ['Sci-Fi', 'Drama'], like_count: 500 }),
    imdb.normalizeYtsMovie({ imdb_code: 'tt1375666', title: 'Inception', year: 2010, rating: 8.8, genres: ['Sci-Fi', 'Action'], like_count: 800 }),
    imdb.normalizeYtsMovie({ imdb_code: 'tt9999999', title: 'Low Rated', year: 2015, rating: 5.2, genres: ['Sci-Fi'], like_count: 10 })
  ];
  assert.equal(items[0].posterUrl, 'https://images.metahub.space/poster/medium/tt0816692/img');
  assert.equal(items[0].backdropUrl, 'https://images.metahub.space/background/medium/tt0816692/img');

  const filtered = imdb.applyFiltersAndSort(items, {
    type: 'movie',
    genre: 'Sci-Fi',
    year: '2010s',
    minRating: '8.0',
    sort: 'rating'
  });
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].title, 'Inception');
  assert.equal(filtered[1].title, 'Interstellar');
});

test('ImdbEngine.pickBestRezkaMatch prefers matching year and series type', () => {
  const hits = [
    { title: 'Начало: Документалка', meta: '2019, США', kind: 'Film', url: 'https://rezka.ag/1' },
    { title: 'Начало', meta: '2010, США, Фантастика', kind: 'Film', url: 'https://rezka.ag/2' }
  ];
  const best = imdb.pickBestRezkaMatch(hits, 'Inception', 2010, 'movie');
  assert.equal(best.url, 'https://rezka.ag/2');
});

test('ImdbEngine curated collections have HD posters and work with filters', () => {
  assert.ok(imdb.CURATED_COLLECTIONS.oscar.length >= 30);
  assert.ok(imdb.CURATED_COLLECTIONS.miniseries.length >= 20);
  assert.ok(imdb.CURATED_COLLECTIONS.world.length >= 20);
  assert.ok(imdb.CURATED_COLLECTIONS.bottom.length >= 15);
  const oscarCrime = imdb.applyFiltersAndSort(imdb.CURATED_COLLECTIONS.oscar, {
    type: 'movie', genre: 'Crime', minRating: '8.5', sort: 'rating'
  });
  assert.ok(oscarCrime.length >= 3);
  assert.equal(oscarCrime[0].title, 'The Godfather');
  assert.ok(oscarCrime[0].posterUrl.includes('images.metahub.space/poster/medium/tt0068646/img'));
});

test('ImdbEngine.formatMoney formats budget and box office cleanly', () => {
  assert.equal(imdb.formatMoney(160000000), '$160M');
  assert.equal(imdb.formatMoney(836800000), '$836.8M');
  assert.equal(imdb.formatMoney(2923706026), '$2.92B');
  assert.equal(imdb.formatMoney(0), '');
});

test('ImdbEngine OpenSubtitles URL builder and parser prioritize key languages', () => {
  assert.equal(
    imdb.buildOpenSubtitlesUrl('movie', 'tt0111161'),
    'https://opensubtitles-v3.strem.io/subtitles/movie/tt0111161.json'
  );
  assert.equal(
    imdb.buildOpenSubtitlesUrl('series', 'tt0903747', '2', '5'),
    'https://opensubtitles-v3.strem.io/subtitles/series/tt0903747:2:5.json'
  );
  const subs = imdb.parseOpenSubtitlesResponse({
    subtitles: [
      { lang: 'spa', url: 'https://subs5.strem.io/es1' },
      { lang: 'eng', url: 'https://subs5.strem.io/en1' },
      { lang: 'rus', url: 'https://subs5.strem.io/ru1' },
      { lang: 'tur', url: 'https://subs5.strem.io/tr1' },
      { lang: 'aze', url: 'https://subs5.strem.io/az1' }
    ]
  });
  assert.equal(subs.length, 5);
  assert.equal(subs[0].label, 'English (Online #1)');
  assert.equal(subs[1].label, 'Русский (Online #1)');
  assert.equal(subs[2].label, 'Türkçe (Online #1)');
  assert.equal(subs[3].label, 'Azərbaycanca (Online #1)');
  assert.equal(subs[4].label, 'Español (Online #1)');
});

test('ImdbEngine extracts person nmId and parses Wikidata filmography with HD posters', () => {
  const nm = imdb.extractPersonNmId({
    d: [
      { id: 'tt0816692', l: 'Interstellar' },
      { id: 'nm0634240', l: 'Christopher Nolan' }
    ]
  }, 'Christopher Nolan');
  assert.equal(nm, 'nm0634240');
  assert.ok(imdb.buildWikidataFilmographyUrl(nm).includes('nm0634240'));

  const films = imdb.parseWikidataFilmography({
    results: {
      bindings: [
        { imdb: { value: 'tt15398776' }, title: { value: 'Oppenheimer' }, yr: { value: '2023' }, pop: { value: '120' }, isTv: { value: '0' } },
        { imdb: { value: 'tt0903747' }, title: { value: 'Breaking Bad' }, yr: { value: '2008' }, pop: { value: '110' }, isTv: { value: '1' } }
      ]
    }
  });
  assert.equal(films.length, 2);
  assert.equal(films[0].posterUrl, 'https://images.metahub.space/poster/medium/tt15398776/img');
  assert.equal(films[0].type, 'movie');
  assert.equal(films[1].type, 'series');
});

test('ImdbEngine.normalizeYtsMovie captures ytsId, trailerId, and suggestions URL', () => {
  const m = imdb.normalizeYtsMovie({
    id: 3709,
    imdb_code: 'tt0111161',
    title: 'The Shawshank Redemption',
    year: 1994,
    rating: 9.3,
    yt_trailer_code: 'PLl99DlL6b4'
  });
  assert.equal(m.ytsId, 3709);
  assert.equal(m.trailerId, 'PLl99DlL6b4');
  assert.equal(
    imdb.buildYtsSuggestionsUrl(m.ytsId),
    'https://movies-api.accel.li/api/v2/movie_suggestions.json?movie_id=3709'
  );
});

test('RezkaCatalog.parseMirrorList deduplicates primary, custom backups, and defaults', () => {
  const list = rezka.parseMirrorList('https://myrezka.org/films/', 'hdrezka.me, https://myrezka.org');
  assert.equal(list[0], 'https://myrezka.org');
  assert.equal(list[1], 'https://hdrezka.me');
  assert.ok(list.includes('https://rezka.ag'));
  assert.equal(new Set(list).size, list.length);
});

test('ImdbEngine parses series episodes and filters recent Release Radar episodes', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  const meta = {
    videos: [
      { season: 0, episode: 1, name: 'Trailer', released: '2026-11-20T00:00:00Z' },
      { season: 2, episode: 3, name: 'Old Ep', released: '2026-08-01T00:00:00Z' },
      { season: 2, episode: 4, name: 'Fresh Ep', overview: 'Big twist', thumbnail: 'https://img/4.jpg', released: '2026-11-25T00:00:00Z' }
    ]
  };
  const map = imdb.parseSeriesEpisodes(meta);
  assert.equal(map['2:4'].name, 'Fresh Ep');
  assert.equal(map['0:1'], undefined);

  const recent = imdb.getRecentEpisodes(meta, now, 30);
  assert.equal(recent.length, 1);
  assert.equal(recent[0].episode, 4);
});

test('ImdbEngine smart default matchers select preferred audio, quality, and subtitles', () => {
  const trs = [
    { id: '0', name: 'Дубляж (с рекламой)', ads: '1', camrip: '0' },
    { id: '1', name: 'Дубляж', ads: '0', camrip: '0' },
    { id: '2', name: 'Оригинал (+субтитры)', ads: '0', camrip: '0' }
  ];
  assert.equal(imdb.matchPreferredAudio(trs, 'original').id, '2');
  assert.equal(imdb.matchPreferredAudio(trs, 'russian').id, '1');
  assert.equal(
    imdb.matchPreferredAudio([
      { id: '1', name: 'Revenge Dub', ads: '0', camrip: '0' },
      { id: '2', name: 'Английский', ads: '0', camrip: '0' }
    ], 'original').id,
    '2'
  );
  assert.equal(
    imdb.matchPreferredAudio([
      { id: '1', name: 'Ozz', ads: '0', camrip: '0' },
      { id: '2', name: 'Eng.Original', ads: '0', camrip: '0' }
    ], 'original').id,
    '2'
  );

  const streams = [{ quality: '1080p Ultra' }, { quality: '1080p' }, { quality: '720p' }];
  assert.equal(imdb.matchPreferredQuality(streams, 'best'), 0);
  assert.equal(imdb.matchPreferredQuality(streams, '720'), 2);

  const subs = [{ label: 'Русский', lang: 'ru' }, { label: 'English', lang: 'en' }];
  assert.equal(imdb.matchPreferredSubtitle(subs, 'en'), 1);
  assert.equal(imdb.matchPreferredSubtitle(subs, 'off'), -1);
});

test('RezkaCatalog.applyDurationProbe drops 1-minute VIP stub qualities and detects all-stub translators', () => {
  const streams = [
    { quality: '1080p', url: 'https://cdn/1080.m3u8', isPremium: false, score: 300 },
    { quality: '720p', url: 'https://cdn/720.m3u8', isPremium: false, score: 200 },
    { quality: '480p', url: 'https://cdn/480.m3u8', isPremium: false, score: 120 }
  ];
  const res = rezka.applyDurationProbe(streams, [60, 9960, 9960]);
  assert.equal(res.allStubs, false);
  assert.equal(res.droppedStubs, 1);
  assert.equal(res.streams.length, 2);
  assert.equal(res.streams[0].quality, '720p');
  assert.equal(res.streams[0].durationSec, 9960);

  const allStub = rezka.applyDurationProbe(streams, [60, 60, 60]);
  assert.equal(allStub.allStubs, true);
  assert.equal(allStub.streams.length, 3);
  assert.equal(allStub.streams[0].isStub, true);
});

test('AppI18n switches cleanly between English and Russian with interpolation and genre translation', () => {
  i18n.setLang('en');
  assert.equal(i18n.t('scopeMovies'), 'Movies');
  assert.equal(i18n.t('connectedTo', { device: 'Living Room TV' }), 'Connected to Living Room TV');
  assert.equal(i18n.translateGenre('Sci-Fi'), 'Sci-Fi');

  i18n.setLang('ru');
  assert.equal(i18n.t('scopeMovies'), 'Фильмы');
  assert.equal(i18n.t('connectedTo', { device: 'Living Room TV' }), 'Подключено: Living Room TV');
  assert.equal(i18n.translateGenre('Sci-Fi'), 'Фантастика');
  assert.equal(i18n.translateSort('rating'), 'Рейтинг IMDb');
  i18n.setLang('en');
});

test('RezkaCatalog watch history bucketing, sorting, and filtering work like YouTube History', () => {
  const now = new Date(2026, 10, 28, 15, 0, 0).getTime();
  assert.equal(rezka.getHistoryDateBucket(now - 3600000, now), 'today');
  assert.equal(rezka.getHistoryDateBucket(now - 24 * 3600000, now), 'yesterday');
  assert.equal(rezka.getHistoryDateBucket(now - 4 * 24 * 3600000, now), 'week');
  assert.equal(rezka.getHistoryDateBucket(now - 20 * 24 * 3600000, now), 'older');

  const items = [
    { id: '1', title: 'Inception', isSeries: false, watchedAt: 1000, watchCount: 3 },
    { id: '2', title: 'Breaking Bad', isSeries: true, watchedAt: 3000, watchCount: 1 },
    { id: '3', title: 'Avatar', isSeries: false, watchedAt: 2000, watchCount: 2 }
  ];
  assert.deepEqual(rezka.sortAndFilterWatchHistory(items, { sort: 'newest' }).map(x => x.id), ['2', '3', '1']);
  assert.deepEqual(rezka.sortAndFilterWatchHistory(items, { sort: 'oldest' }).map(x => x.id), ['1', '3', '2']);
  assert.deepEqual(rezka.sortAndFilterWatchHistory(items, { sort: 'title' }).map(x => x.id), ['3', '2', '1']);
  assert.deepEqual(rezka.sortAndFilterWatchHistory(items, { sort: 'most_watched' }).map(x => x.id), ['1', '3', '2']);
  assert.deepEqual(rezka.sortAndFilterWatchHistory(items, { type: 'series' }).map(x => x.id), ['2']);
  assert.deepEqual(rezka.sortAndFilterWatchHistory(items, { query: 'cep' }).map(x => x.id), ['1']);
});

test('AppI18n maintains 100% EN/RU key parity', () => {
  const enKeys = Object.keys(i18n.STRINGS.en).sort();
  const ruKeys = Object.keys(i18n.STRINGS.ru).sort();
  assert.deepEqual(ruKeys, enKeys);
});

test('LibraryStore syncs native SharedPreferences progress into Continue Watching and Watch History', () => {
  const store = require('../app/src/main/assets/storage.js');
  const cont = [{ mediaKey: 'k1', title: 'Dune', positionSec: 100, durationSec: 9000 }];
  const hist = [
    { mediaKey: 'k1', title: 'Dune', positionSec: 100, durationSec: 9000 },
    { mediaKey: 'k2', title: 'Ep 1', positionSec: 50, durationSec: 3000 }
  ];
  const res = store.syncNativeProgressIntoLists(cont, hist, {
    k1: { pos: 2400, dur: 9000 },
    k2: { pos: 2800, dur: 3000 }
  });
  assert.equal(res.continueChanged, true);
  assert.equal(res.historyChanged, true);
  assert.equal(cont[0].positionSec, 2400);
  assert.equal(hist[0].positionSec, 2400);
  assert.deepEqual(res.completedKeys, ['k2']);
});

test('ImdbEngine builds taste profile from ratings and ranks unwatched recommendations', () => {
  const ratings = {
    tt1375666: { score: 10, title: 'Inception', imdbId: 'tt1375666', year: 2010, genres: ['Action', 'Sci-Fi', 'Thriller'] },
    tt0468569: { score: 2, title: 'Bad RomCom', imdbId: 'tt0468569', year: 2015, genres: ['Romance', 'Comedy'] }
  };
  const profile = imdb.buildTasteProfile(ratings, {}, [], [], []);
  assert.equal(profile.hasSignal, true);
  assert.equal(profile.lovedSeeds.length, 1);
  assert.equal(profile.lovedSeeds[0].imdbId, 'tt1375666');
  assert.ok(profile.topGenres.includes('Sci-Fi'));
  assert.ok((profile.genreWeights['Romance'] || 0) < 0);

  const candidates = [
    { imdbId: 'tt1375666', title: 'Inception', year: 2010, rating: 8.8, genres: ['Action', 'Sci-Fi'] },
    { imdbId: 'tt0816692', title: 'Interstellar', year: 2014, rating: 8.7, genres: ['Adventure', 'Sci-Fi'], _fromSeed: { title: 'Inception', score: 10 } },
    { imdbId: 'tt9999999', title: 'Generic RomCom', year: 2016, rating: 6.2, genres: ['Romance', 'Comedy'] },
    { imdbId: 'tt0133093', title: 'The Matrix', year: 1999, rating: 8.7, genres: ['Action', 'Sci-Fi'] }
  ];
  const recs = imdb.scoreRecommendations(candidates, profile, new Set(['tt1375666']));
  assert.equal(recs.length, 2); // Inception excluded, Generic RomCom filtered out by negative score
  assert.equal(recs[0].imdbId, 'tt0816692'); // Direct seed neighbor + Sci-Fi wins
  assert.equal(recs[1].imdbId, 'tt0133093');
});

test('MarkdownSync parses MOVIES.md, upserts ratings preserving metadata & sort order, and matches titles', () => {
  const mdSync = require('../app/src/main/assets/mdsync.js');
  const sample = [
    '# Movies',
    'Every film I watched.',
    '',
    '## Rated (2)',
    '| Title | Russian title | Year | Type | Genre | Rating | Rated on | Kinopoisk |',
    '|---|---|---|---|---|---|---|---|',
    '| Back to the Future | Назад в будущее | 1985 | film | sci-fi | 10 | 2019-10-21 | 476 |',
    '| Coherence | Связь | 2012 | film | sci-fi | 8 | 2022-03-24 | 760829 |',
    ''
  ].join('\n');

  const parsed = mdSync.parseMoviesMarkdown(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, 'Back to the Future');
  assert.equal(parsed[0].genre, 'Sci-Fi');
  assert.equal(parsed[0].score, 10);

  // Update existing row preserves Russian title & Kinopoisk ID, updates rating + date
  const upd = mdSync.upsertRatingInMarkdown(sample, {
    title: 'Coherence',
    year: 2013, // +/-1 year tolerance
    type: 'movie',
    score: 9
  }, new Date('2026-11-28T12:00:00Z'));
  assert.equal(upd.action, 'updated');
  assert.equal(upd.count, 2);
  assert.ok(upd.text.includes('| Coherence | Связь | 2012 | film | sci-fi | 9 | 2026-11-28 | 760829 |'));

  // Add new row updates heading count and keeps rating-desc / title-asc sort
  const added = mdSync.upsertRatingInMarkdown(upd.text, {
    title: 'Arrival',
    year: 2016,
    type: 'movie',
    genres: ['Sci-Fi', 'Drama'],
    score: 10
  }, new Date('2026-11-28T12:00:00Z'));
  assert.equal(added.action, 'added');
  assert.equal(added.count, 3);
  assert.ok(added.text.includes('## Rated (3)'));
  const arrivalPos = added.text.indexOf('| Arrival |');
  const bttfPos = added.text.indexOf('| Back to the Future |');
  assert.ok(arrivalPos > 0 && arrivalPos < bttfPos);

  // Removing rating deletes the row and updates count
  const removed = mdSync.upsertRatingInMarkdown(added.text, {
    title: 'Arrival',
    year: 2016,
    type: 'movie',
    score: 0
  });
  assert.equal(removed.action, 'removed');
  assert.equal(removed.count, 2);
  assert.ok(removed.text.includes('## Rated (2)'));
  assert.ok(!removed.text.includes('| Arrival |'));

  // Title+year matching finds ratings even without IMDb ID
  const ratingsMap = {
    'coherence:2012': { score: 9, title: 'Coherence', year: 2012, type: 'movie' }
  };
  const hit = mdSync.findRatingForItem({ imdbId: 'tt2866360', title: 'Coherence', year: 2013, type: 'movie' }, ratingsMap);
  assert.ok(hit && hit.entry.score === 9);

  // Foreign films keep English enTitle in Title column (never transliterated origTitle)
  const foreignAdd = mdSync.upsertRatingInMarkdown(sample, {
    enTitle: 'Parasite',
    title: 'Parasite',
    origTitle: 'Gisaengchung',
    russianTitle: 'Паразиты',
    year: 2019,
    type: 'movie',
    genres: ['Thriller', 'Drama'],
    score: 9
  }, new Date('2026-11-28T12:00:00Z'));
  assert.ok(foreignAdd.text.includes('| Parasite | Паразиты | 2019 | film | thriller | 9 | 2026-11-28 |  |'));
});

test('ImdbEngine normalizes genre weights at 600+ ratings and excludes title+year watched entries', () => {
  const bigRatings = {};
  for (let i = 0; i < 600; i++) {
    bigRatings['tt' + String(1000000 + i)] = {
      score: i % 5 === 0 ? 9 : 8,
      title: 'Movie ' + i,
      year: 2000 + (i % 20),
      genres: ['Drama', 'Thriller']
    };
  }
  const profile = imdb.buildTasteProfile(bigRatings, {}, [], [], []);
  assert.ok(profile.genreWeights['Drama'] <= 2.3, 'Drama weight should be normalized, got ' + profile.genreWeights['Drama']);
  assert.ok(profile.genreWeights['Thriller'] <= 2.3);

  const cands = [
    { imdbId: 'tt0068646', title: 'The Godfather', year: 1972, rating: 9.2, genres: ['Drama'] },
    { imdbId: 'tt9000001', title: 'Fresh Pick', year: 2020, rating: 8.6, genres: ['Drama'] }
  ];
  const excludeTitles = new Set(['the godfather:1972']);
  const recs = imdb.scoreRecommendations(cands, profile, new Set(), excludeTitles);
  assert.equal(recs.length, 1);
  assert.equal(recs[0].imdbId, 'tt9000001');
});

test('AppI18n formats Russian 3-form plurals properly', () => {
  const i18n = require('../app/src/main/assets/i18n.js');
  i18n.setLang('ru');
  assert.equal(i18n.formatCount(1, 'title'), '1 тайтл');
  assert.equal(i18n.formatCount(2, 'title'), '2 тайтла');
  assert.equal(i18n.formatCount(5, 'title'), '5 тайтлов');
  assert.equal(i18n.formatCount(21, 'title'), '21 тайтл');
  assert.equal(i18n.formatCount(11, 'title'), '11 тайтлов');
  i18n.setLang('en');
});

test('v5.6.0 regressions: apostrophe title exclusion, YTS minRating, mdsync exact year priority, and storage pos=0 completion', () => {
  const mdSync = require('../app/src/main/assets/mdsync.js');
  const store = require('../app/src/main/assets/storage.js');

  // 1. Apostrophe title normalization aligns with mdsync so rated titles are excluded from For You
  const profile = imdb.buildTasteProfile({ tt1: { score: 9, title: 'Seed', genres: ['Crime'] } }, {}, [], [], []);
  const cands = [
    { imdbId: 'tt0240772', title: "Ocean's Eleven", year: 2001, rating: 7.7, genres: ['Crime'] },
    { imdbId: 'tt0000002', title: 'Fresh Heist', year: 2022, rating: 8.1, genres: ['Crime'] }
  ];
  const recs = imdb.scoreRecommendations(cands, profile, new Set(), new Set(['oceans eleven:2001']));
  assert.equal(recs.length, 1);
  assert.equal(recs[0].imdbId, 'tt0000002');

  // 2. buildYtsUrl preserves explicit minRating ('6.5' -> minimum_rating=6, not forced 7)
  const ytsUrl = imdb.buildYtsUrl({ type: 'movie', minRating: '6.5', sort: 'popular', page: 1 });
  assert.ok(ytsUrl.includes('minimum_rating=6'), 'Expected minimum_rating=6 in ' + ytsUrl);
  assert.ok(!ytsUrl.includes('minimum_rating=7'), 'Did not expect forced minimum_rating=7 in ' + ytsUrl);

  // 3. mdsync exact-year match wins over +/-1 fuzzy neighbor, and year=0 falls back to byNameOnly
  const ratingsMap = {
    'k2015': { score: 7, title: 'Collision', year: 2015, type: 'movie' },
    'k2016': { score: 9, title: 'Collision', year: 2016, type: 'movie' }
  };
  const idx = mdSync.buildTitleYearIndex(ratingsMap);
  const hit2016 = idx.find({ title: 'Collision', year: 2016, type: 'movie' });
  assert.equal(hit2016.key, 'k2016');
  const hitNoYear = idx.find({ title: 'Collision', year: 0, type: 'movie' });
  assert.ok(hitNoYear && (hitNoYear.key === 'k2015' || hitNoYear.key === 'k2016'));

  // 4. storage.js detects completion when native progress resets pos to 0 while item was >50% watched
  const cont = [{ mediaKey: 'm1', title: 'Movie', positionSec: 4000, durationSec: 6000 }];
  const hist = [{ mediaKey: 'm1', title: 'Movie', positionSec: 4000, durationSec: 6000 }];
  const res = store.syncNativeProgressIntoLists(cont, hist, { m1: { pos: 0, dur: 6000 } });
  assert.deepEqual(res.completedKeys, ['m1']);
  assert.equal(hist[0].positionSec, 6000);

  // 5. Year dropdown excludes 2025-2026 and supports older decades + Before 1950
  assert.ok(!imdb.YEARS.some(y => y.value === 'recent2'));
  assert.ok(imdb.YEARS.some(y => y.value === '1980s'));
  assert.ok(imdb.YEARS.some(y => y.value === '1970s'));
  assert.ok(imdb.YEARS.some(y => y.value === '1960s'));
  assert.ok(imdb.YEARS.some(y => y.value === '1950s'));
  assert.ok(imdb.YEARS.some(y => y.value === 'pre1950'));
  const oldItems = [
    { imdbId: 'tt1', title: 'Casablanca', year: 1942, rating: 8.5, genres: ['Drama'], type: 'movie' },
    { imdbId: 'tt2', title: 'The Godfather', year: 1972, rating: 9.2, genres: ['Crime'], type: 'movie' },
    { imdbId: 'tt3', title: 'Aliens', year: 1986, rating: 8.4, genres: ['Sci-Fi'], type: 'movie' }
  ];
  assert.equal(imdb.applyFiltersAndSort(oldItems, { type: 'movie', year: '1970s', sort: 'rating' }).length, 1);
  assert.equal(imdb.applyFiltersAndSort(oldItems, { type: 'movie', year: 'pre1950', sort: 'rating' })[0].title, 'Casablanca');
  assert.ok(imdb.buildCinemetaUrls({ type: 'movie', year: '1970s', page: 1 }).some(u => u.includes('/year/genre=1978')));
});

test('v5.7.0 regressions: pre1950/classic Cinemeta URLs, guessLangCode unknown, mdsync yearless fallback, storage series isolation', () => {
  const mdSync = require('../app/src/main/assets/mdsync.js');
  const store = require('../app/src/main/assets/storage.js');

  // 1. pre1950 and classic generate per-year Cinemeta URLs across pages (works for both movies and series)
  const pre1 = imdb.buildCinemetaUrls({ type: 'series', year: 'pre1950', page: 1 });
  const pre2 = imdb.buildCinemetaUrls({ type: 'series', year: 'pre1950', page: 2 });
  assert.ok(pre1.length >= 4 && pre1.every(u => /\/series\/year\/genre=19[34]\d\.json$/.test(u)));
  assert.ok(pre2.length >= 4 && pre2.every(u => u !== pre1[0]));
  const cl1 = imdb.buildCinemetaUrls({ type: 'movie', year: 'classic', page: 1 });
  assert.ok(cl1.length >= 4 && cl1.every(u => /\/movie\/year\/genre=19[5-8]\d\.json$/.test(u)));

  // Decade pages 1 & 2 cover both even and odd years
  const dec1 = imdb.buildCinemetaUrls({ type: 'series', year: '2010s', page: 1 });
  const dec2 = imdb.buildCinemetaUrls({ type: 'series', year: '2010s', page: 2 });
  assert.ok(dec1.some(u => u.includes('genre=2018')));
  assert.ok(dec2.some(u => u.includes('genre=2019')));

  // 2. Unknown subtitle languages return '' (never 'en'), and Azerbaijani/Italian/Japanese map explicitly
  const rezkaMod = require('../app/src/main/assets/rezka.js');
  const subs = rezkaMod.parseSubtitlesString('[Persian]https://cdn/fa.vtt,[Azerbaijani]https://cdn/az.vtt,[English]https://cdn/en.vtt');
  assert.equal(subs.length, 3);
  assert.equal(subs[0].lang, '');
  assert.equal(subs[1].lang, 'az');
  assert.equal(subs[2].lang, 'en');

  // 3. mdsync matches a yearless rating entry against a dated catalog item of the same type
  const idx = mdSync.buildTitleYearIndex({
    'inception:': { score: 10, title: 'Inception', year: 0, type: 'movie' }
  });
  const hit = idx.find({ title: 'Inception', year: 2010, type: 'movie' });
  assert.ok(hit && hit.entry && hit.entry.score === 10);
  assert.equal(idx.find({ title: 'Inception', year: 2010, type: 'series' }), null);

  // 4. storage.js never copies pageUrl progress onto a different series episode
  const cont = [{ mediaKey: 'https://rezka.ag/s/1#S1E2', pageUrl: 'https://rezka.ag/s/1', isSeries: true, positionSec: 0, durationSec: 0 }];
  const res = store.syncNativeProgressIntoLists(cont, [], {
    'https://rezka.ag/s/1': { pos: 1500, dur: 2400 }
  });
  assert.equal(res.continueChanged, false);
  assert.equal(cont[0].positionSec, 0);

  // 5. scoreRecommendations rejects low-rated YTS seed junk (<6.5) and ranks 8.6 classics above 7.3 seed hits
  const taste = imdb.buildTasteProfile({ tt00: { score: 10, title: 'Loved', genres: ['Thriller', 'Crime'] } }, {}, [], [], []);
  const recOut = imdb.scoreRecommendations([
    { imdbId: 'tt111', title: 'Arthur 2', year: 2009, rating: 5.3, genres: ['Animation', 'Family'], _fromSeed: { title: 'Loved', score: 10 } },
    { imdbId: 'tt112', title: 'Gnomeo', year: 2011, rating: 5.9, genres: ['Animation', 'Comedy'], _fromSeed: { title: 'Loved', score: 10 } },
    { imdbId: 'tt113', title: 'Decent Neighbor', year: 2018, rating: 7.3, genres: ['Thriller'], _fromSeed: { title: 'Loved', score: 10 } },
    { imdbId: 'tt114', title: 'The Silence of the Lambs', year: 1991, rating: 8.6, genres: ['Thriller', 'Crime'] }
  ], taste, new Set(), new Set());
  assert.ok(!recOut.some(x => x.title === 'Arthur 2' || x.title === 'Gnomeo'), 'Low-rated junk must be filtered out');
  assert.equal(recOut[0].title, 'The Silence of the Lambs');
});

test('v6.0.0 regressions: subtitle labels with commas, animated rezka match, typed title excludes, keep-order filter', () => {
  const mdsync = require('../app/src/main/assets/mdsync.js');

  // 1. "English, SDH" must not be split into a broken entry
  const subs = rezka.parseSubtitlesString('[Русский]https://a.example/ru.vtt,[English, SDH]https://a.example/en.vtt');
  assert.equal(subs.length, 2);
  assert.equal(subs[1].label, 'English, SDH');
  assert.equal(subs[1].url, 'https://a.example/en.vtt');

  // 2. Animated targets prefer Cartoon/Anime hits over a same-year live-action film
  const hits = [
    { title: 'The Lion King', kind: 'Film', meta: '2019', url: 'live' },
    { title: 'The Lion King', kind: 'Cartoon', meta: '1994', url: 'cartoon' }
  ];
  assert.equal(imdb.pickBestRezkaMatch(hits, 'The Lion King', 1994, 'movie', ['Animation', 'Family']).url, 'cartoon');
  assert.equal(imdb.pickBestRezkaMatch(hits, 'The Lion King', 2019, 'movie', ['Drama']).url, 'live');

  // 3. Rating the Fargo film excludes only the film, not the Fargo series
  const idx = mdsync.buildTitleYearIndex({ fargo: { score: 9, title: 'Fargo', year: 1996, type: 'movie' } });
  const excl = new Set([...idx.typedNameYear, ...idx.typedNameOnly]);
  const profile = { hasSignal: true, genreWeights: { Crime: 2 }, decadeWeights: {} };
  const recs = imdb.scoreRecommendations([
    { title: 'Fargo', year: 1996, type: 'movie', rating: 8.1, genres: ['Crime'] },
    { title: 'Fargo', year: 2014, type: 'series', rating: 8.9, genres: ['Crime'] }
  ], profile, new Set(), excl);
  assert.deepEqual(recs.map(r => r.type), ['series']);

  // 4. sort "keep" filters without reordering
  const ordered = [
    { title: 'B', year: 2001, rating: 7.1, popularity: 1, genres: ['Drama'], type: 'movie' },
    { title: 'A', year: 2002, rating: 9.0, popularity: 99, genres: ['Drama'], type: 'movie' }
  ];
  assert.deepEqual(imdb.applyFiltersAndSort(ordered, { genre: 'Drama', sort: 'keep' }).map(x => x.title), ['B', 'A']);
});

test('v7.6.0 regressions: Comics vs Sci-Fi separation, IMDb suggest relevance, disjoint runtime buckets', () => {
  const i18n = require('../app/src/main/assets/i18n.js');

  // 1. Comics vs Sci-Fi separation (no false positive on "a marvel of science")
  assert.equal(imdb.isComicsItem({ title: 'Avengers: Endgame', description: '' }), true);
  assert.equal(imdb.isComicsItem({ title: 'The Boys', description: '' }), true);
  assert.equal(imdb.isComicsItem({ title: 'Interstellar', description: 'A marvel of modern science.' }), false);
  assert.equal(imdb.isComicsItem({ title: 'Rocketman', description: 'Elton John biopic.' }), false);

  const mix = [
    { imdbId: 'tt4154796', title: 'Avengers: Endgame', year: 2019, rating: 8.4, genres: ['Action', 'Sci-Fi'], type: 'movie', popularity: 500 },
    { imdbId: 'tt0816692', title: 'Interstellar', year: 2014, rating: 8.7, genres: ['Adventure', 'Sci-Fi'], type: 'movie', popularity: 400 }
  ];
  assert.deepEqual(imdb.applyFiltersAndSort(mix, { genre: 'Sci-Fi', sort: 'popular' }).map(x => x.title), ['Interstellar']);
  assert.deepEqual(imdb.applyFiltersAndSort(mix, { genre: 'Comics', sort: 'popular' }).map(x => x.title), ['Avengers: Endgame']);
  i18n.setLang('ru');
  assert.equal(i18n.translateGenre('Comics'), 'Комиксы');
  i18n.setLang('en');

  // 2. IMDb suggest normalization & search relevance + field merge
  assert.equal(imdb.buildImdbSuggestUrl('Training Day'), 'https://v3.sg.media-imdb.com/suggestion/x/training%20day.json');
  assert.equal(imdb.normalizeImdbSuggestItem({ id: 'tt1', l: 'Game', q: 'video game' }, 0), null);
  const s1 = imdb.normalizeImdbSuggestItem({
    id: 'tt0139654', l: 'Training Day', q: 'feature', y: 2001,
    i: { imageUrl: 'https://m.media-amazon.com/images/M/abc._V1_.jpg' }
  }, 0);
  assert.equal(s1.hasRealPoster, true);
  assert.ok(s1.posterUrl.includes('_V1_UX400_.jpg'));
  const merged = imdb.applyFiltersAndSort([
    { imdbId: 'tt9999991', title: 'TOS Training Day 62', year: 0, rating: 0, genres: [], type: 'movie', popularity: 0, hasRealPoster: false },
    s1,
    { imdbId: 'tt0139654', title: 'Training Day', year: 2001, rating: 7.7, ratingText: '7.7', genres: ['Crime', 'Drama'], type: 'movie', popularity: 200, hasRealPoster: true }
  ], { query: 'Training day', sort: 'popular' });
  assert.equal(merged[0].imdbId, 'tt0139654');
  assert.equal(merged[0].ratingText, '7.7');

  // 3. Disjoint runtime buckets
  assert.equal(imdb.matchesRuntimeFilter(95, 'short'), true);
  assert.equal(imdb.matchesRuntimeFilter(115, 'mid'), true);
  assert.equal(imdb.matchesRuntimeFilter(120, 'mid'), false);
  assert.equal(imdb.matchesRuntimeFilter(120, 'long'), true);
});

test('v7.17.0 Continue Watching merge is commutative, respects tombstones, and keeps 1 card per series', () => {
  const store = require('../app/src/main/assets/storage.js');
  const phoneList = [
    { imdbId: 'tt0903747', title: 'Breaking Bad · S1E2', isSeries: true, season: '1', episode: '2', mediaKey: 'https://m1/bb.html#S1E2', positionSec: 600, durationSec: 2800, updatedAt: 2000 },
    { imdbId: 'tt0472043', title: 'Apocalypto', isSeries: false, mediaKey: 'https://api.datavex.ws/embed/imdb/tt0472043', positionSec: 1200, durationSec: 8000, updatedAt: 3000 }
  ];
  const tvList = [
    { imdbId: 'tt0903747', title: 'Breaking Bad · S1E1', isSeries: true, season: '1', episode: '1', mediaKey: 'https://m2/bb.html#S1E1', positionSec: 2500, durationSec: 2800, updatedAt: 1000 },
    { imdbId: 'tt1375666', title: 'Inception', isSeries: false, mediaKey: 'https://m2/inc.html', positionSec: 900, durationSec: 8800, updatedAt: 1500 }
  ];
  const phoneDismissed = { tt1375666: 2500 }; // Removed/finished Inception on phone AFTER TV's 1500
  const tvDismissed = {};

  const phoneMerged = store.mergeContinueWatchingLists(phoneList, tvList, phoneDismissed, tvDismissed, {});
  const tvMerged = store.mergeContinueWatchingLists(tvList, phoneList, tvDismissed, phoneDismissed, {});

  // Exact same ordered Continue Watching list on both Phone and TV
  assert.deepEqual(phoneMerged.list.map(x => [x.imdbId, x.season || '', x.episode || '', x.positionSec]),
    tvMerged.list.map(x => [x.imdbId, x.season || '', x.episode || '', x.positionSec]));
  assert.deepEqual(phoneMerged.list.map(x => x.imdbId), ['tt0472043', 'tt0903747']);
  assert.equal(phoneMerged.list[1].episode, '2'); // S1E2 won over S1E1, no duplicate Breaking Bad card
  assert.equal(tvMerged.dismissed.tt1375666, 2500); // Inception stayed dismissed on TV too
});

test('v7.18.0 smart preferred audio defaults follow app language and match KinoGo Eng.Original', () => {
  assert.equal(imdb.defaultPrefAudioForLang('en'), 'original');
  assert.equal(imdb.defaultPrefAudioForLang('ru'), 'russian');
  assert.equal(imdb.defaultPrefAudioForLang(''), 'original');

  const kgTracks = [
    { id: '0', name: 'Ozz' },
    { id: '1', name: 'Eng.Original' }
  ];
  const orig = imdb.matchPreferredAudio(kgTracks, imdb.defaultPrefAudioForLang('en'));
  assert.ok(orig && orig.id === '1' && orig.name === 'Eng.Original');
  const rus = imdb.matchPreferredAudio(kgTracks, imdb.defaultPrefAudioForLang('ru'));
  assert.ok(rus && rus.id === '0' && rus.name === 'Ozz');
});

test('v7.18.1 audio track standardization and Watch History cross-source deduplication', () => {
  const store = require('../app/src/main/assets/storage.js');

  // 1. Standardized Language (Studio) formatting
  assert.equal(imdb.formatAudioTrackName('Eng.Original', 'en'), 'English (Original)');
  assert.equal(imdb.formatAudioTrackName('Ozz', 'en'), 'Russian (Ozz)');
  assert.equal(imdb.formatAudioTrackName('HDrezka Studio', 'en'), 'Russian (HDrezka Studio)');
  assert.equal(imdb.formatAudioTrackName('Дубляж', 'en'), 'Russian (Dub)');
  assert.equal(imdb.formatAudioTrackName('Дубляж (Пифагор)', 'en'), 'Russian (Пифагор)');
  assert.equal(imdb.formatAudioTrackName('Оригинал (+субтитры)', 'en'), 'Original (Subtitles)');
  assert.equal(imdb.formatAudioTrackName('Укр. Дубляж', 'en'), 'Ukrainian (Dub)');
  assert.equal(imdb.formatAudioTrackName('Eng.Original (KinoGo)', 'en'), 'English (Original)');
  assert.equal(imdb.formatAudioTrackName('Eng.Original', 'ru'), 'Английский (Оригинал)');
  assert.equal(imdb.formatAudioTrackName('Ozz', 'ru'), 'Русский (Ozz)');

  // 2. Watch History deduplicates same episode played across HDRezka and KinoGo
  const hist = [
    {
      imdbId: 'tt1492966', title: 'Louie · S1E1', isSeries: true, season: '1', episode: '1',
      mediaKey: 'https://api.datavex.ws/embed/imdb/tt1492966#S1E1', positionSec: 12, durationSec: 1258, watchedAt: 2000
    },
    {
      imdbId: 'tt1492966', title: 'Louie · S1E1', isSeries: true, season: '1', episode: '1',
      mediaKey: 'https://rezka.ag/series/comedy/2319-lui-2010.html#S1E1', positionSec: 5, durationSec: 1258, watchedAt: 1500
    },
    {
      imdbId: 'tt1492966', title: 'Louie · S1E2', isSeries: true, season: '1', episode: '2',
      mediaKey: 'https://api.datavex.ws/embed/imdb/tt1492966#S1E2', positionSec: 30, durationSec: 1260, watchedAt: 1000
    }
  ];
  const deduped = store.dedupeWatchHistory(hist);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].episode, '1');
  assert.equal(deduped[0].positionSec, 12);
  assert.equal(deduped[1].episode, '2');

  // 3. Season count pluralization (EN & RU) and clean audio setting labels
  const i18n = require('../app/src/main/assets/i18n.js');
  i18n.setLang('en');
  assert.equal(i18n.t('audioOriginal'), 'Original');
  assert.equal(i18n.t('audioRussian'), 'Russian');
  assert.equal(i18n.formatCount(1, 'season'), '1 Season');
  assert.equal(i18n.formatCount(5, 'season'), '5 Seasons');
  i18n.setLang('ru');
  assert.equal(i18n.formatCount(1, 'season'), '1 сезон');
  assert.equal(i18n.formatCount(2, 'season'), '2 сезона');
  assert.equal(i18n.formatCount(5, 'season'), '5 сезонов');
  i18n.setLang('en');
});

test('v7.21.0 audit fixes: guessLangCode export, episode-isolated Continue merge, and foreign audio labels', () => {
  const store = require('../app/src/main/assets/storage.js');

  // 1. rezka.guessLangCode is exported for KinoGo subtitles
  assert.equal(typeof rezka.guessLangCode, 'function');
  assert.equal(rezka.guessLangCode('Eng. full - 1'), 'en');
  assert.equal(rezka.guessLangCode('Русский'), 'ru');

  // 2. Continue Watching merge must NOT overwrite Episode 1 native progress with Episode 2 timestamp
  const tvList = [{
    imdbId: 'tt0903747', title: 'Breaking Bad · S1E1', isSeries: true, season: '1', episode: '1',
    mediaKey: 'https://rezka.ag/bb.html#S1E1', positionSec: 2500, durationSec: 3000, updatedAt: 1000
  }];
  const phoneList = [{
    imdbId: 'tt0903747', title: 'Breaking Bad · S1E2', isSeries: true, season: '1', episode: '2',
    mediaKey: 'https://rezka.ag/bb.html#S1E2', positionSec: 600, durationSec: 3000, updatedAt: 2000
  }];
  const merged = store.mergeContinueWatchingLists(tvList, phoneList, {}, {}, {});
  assert.equal(merged.list.length, 1);
  assert.equal(merged.list[0].episode, '2');
  const updatedKeys = merged.progressUpdates.map(u => u.mediaKey);
  assert.ok(updatedKeys.includes('https://rezka.ag/bb.html#S1E2'));
  assert.ok(!updatedKeys.includes('https://rezka.ag/bb.html#S1E1'));

  // 3. Standalone foreign language names never fall back to "Russian (...)"
  assert.equal(imdb.formatAudioTrackName('French', 'en'), 'French');
  assert.equal(imdb.formatAudioTrackName('Japanese', 'en'), 'Japanese');
  assert.equal(imdb.formatAudioTrackName('Korean', 'en'), 'Korean');
  assert.equal(imdb.formatAudioTrackName('Spanish', 'en'), 'Spanish');
  assert.equal(imdb.formatAudioTrackName('Английский', 'en'), 'English');
  assert.equal(imdb.formatAudioTrackName('French', 'ru'), 'Французский');

  // 4. matchPreferredAudio('russian') does not false-match Ukrainian dub or French tracks
  const tracks = [
    { id: '1', name: 'Украинский дубляж' },
    { id: '2', name: 'French' },
    { id: '3', name: 'LostFilm' }
  ];
  assert.equal(imdb.matchPreferredAudio(tracks, 'russian').id, '3');
  assert.equal(imdb.matchPreferredAudio([tracks[0], tracks[1]], 'russian'), null);
});

test('v7.24.0 Kids age limit filtering and curated Kids collection', () => {
  assert.ok(Array.isArray(imdb.KIDS_COLLECTION) && imdb.KIDS_COLLECTION.length >= 20);
  const gMovie = imdb.normalizeYtsMovie({ id: 1, imdb_code: 'tt0114709', title_english: 'Toy Story', year: 1995, rating: 8.3, genres: ['Animation', 'Adventure'], mpa_rating: 'G' });
  const pgMovie = imdb.normalizeYtsMovie({ id: 2, imdb_code: 'tt2096673', title_english: 'Inside Out', year: 2015, rating: 8.1, genres: ['Animation', 'Comedy'], mpa_rating: 'PG' });
  const pg13Movie = imdb.normalizeYtsMovie({ id: 3, imdb_code: 'tt4633694', title_english: 'Spider-Man: Into the Spider-Verse', year: 2018, rating: 8.4, genres: ['Animation', 'Action'], mpa_rating: 'PG-13' });
  const rMovie = imdb.normalizeYtsMovie({ id: 4, imdb_code: 'tt1700841', title_english: 'Sausage Party', year: 2016, rating: 6.1, genres: ['Animation', 'Comedy'], mpa_rating: 'R' });
  const southPark = { imdbId: 'tt0121955', title: 'South Park', year: 1997, rating: 8.7, genres: ['Animation', 'Comedy'], type: 'series' };

  assert.equal(imdb.isAllowedForKidsAge(gMovie, '6'), true);
  assert.equal(imdb.isAllowedForKidsAge(pgMovie, '6'), false);
  assert.equal(imdb.isAllowedForKidsAge(pgMovie, '9'), true);
  assert.equal(imdb.isAllowedForKidsAge(pg13Movie, '9'), false);
  assert.equal(imdb.isAllowedForKidsAge(pg13Movie, '12'), true);
  assert.equal(imdb.isAllowedForKidsAge(rMovie, '0'), false);
  assert.equal(imdb.isAllowedForKidsAge(southPark, '0'), false);

  const age6Curated = imdb.filterKidsItems(imdb.KIDS_COLLECTION, '6');
  const age12Curated = imdb.filterKidsItems(imdb.KIDS_COLLECTION, '12');
  assert.ok(age6Curated.some(x => x.title === 'Bluey'));
  assert.ok(!age6Curated.some(x => x.title === 'Home Alone'));
  assert.ok(age12Curated.some(x => x.title === 'Home Alone'));
  assert.ok(age12Curated.length > age6Curated.length);
});

test('v7.27.1 syncNativeProgressIntoLists ignores stale native timestamps and Kids blocks unrated animation series', () => {
  const storage = require('../app/src/main/assets/storage.js');
  const continueList = [{ mediaKey: 'm1', pageUrl: 'https://rezka.ag/m1', positionSec: 1200, durationSec: 3600, updatedAt: 5000 }];
  const historyList = [{ mediaKey: 'm1', pageUrl: 'https://rezka.ag/m1', positionSec: 1200, durationSec: 3600, watchedAt: 5000 }];
  const staleRes = storage.syncNativeProgressIntoLists(continueList, historyList, {
    m1: { pos: 300, dur: 3600, ts: 2000 }
  });
  assert.equal(staleRes.continueChanged, false);
  assert.equal(continueList[0].positionSec, 1200);
  const freshRes = storage.syncNativeProgressIntoLists(continueList, historyList, {
    m1: { pos: 1800, dur: 3600, ts: 8000 }
  });
  assert.equal(freshRes.continueChanged, true);
  assert.equal(continueList[0].positionSec, 1800);

  const unratedAnimSeries = { imdbId: 'tt9990001', title: 'Unknown Adult Toon', year: 2024, rating: 7.5, genres: ['Animation', 'Comedy'], type: 'series' };
  const familyAnimSeries = { imdbId: 'tt9990002', title: 'Friendly Family Toon', year: 2024, rating: 7.5, genres: ['Animation', 'Family'], type: 'series' };
  const blockedToon = { imdbId: 'tt9990003', title: 'Primal', year: 2019, rating: 8.7, genres: ['Animation', 'Family'], type: 'series' };
  assert.equal(imdb.isAllowedForKidsAge(unratedAnimSeries, '9'), false);
  assert.equal(imdb.isAllowedForKidsAge(familyAnimSeries, '9'), true);
  assert.equal(imdb.isAllowedForKidsAge(blockedToon, '0'), false);
});

test('v7.28.0 storage.pickContinueHeroItem selects newest unfinished video and respects progressMap', () => {
  const storage = require('../app/src/main/assets/storage.js');
  const list = [
    { mediaKey: 'done1', title: 'Finished Movie', positionSec: 7000, durationSec: 7200, updatedAt: 9000 },
    { mediaKey: 'm2', title: 'Darkest Hour', positionSec: 1800, durationSec: 7494, updatedAt: 8000 },
    { mediaKey: 's1#s1e2', title: 'Pluribus · S1E2', isSeries: true, season: '1', episode: '2', positionSec: 600, durationSec: 2700, updatedAt: 7000 }
  ];

  // Skips finished movie and returns Darkest Hour
  const homePick = storage.pickContinueHeroItem(list, {}, { seriesOnly: false });
  assert.ok(homePick);
  assert.equal(homePick.item.title, 'Darkest Hour');
  assert.equal(homePick.positionSec, 1800);
  assert.equal(homePick.durationSec, 7494);
  assert.equal(homePick.isSeries, false);

  // seriesOnly filters to Pluribus
  const seriesPick = storage.pickContinueHeroItem(list, {}, { seriesOnly: true });
  assert.ok(seriesPick);
  assert.equal(seriesPick.item.title, 'Pluribus · S1E2');
  assert.equal(seriesPick.isSeries, true);

  // Newer progressMap marks Darkest Hour finished (>= 90%), so Home falls through to Pluribus
  const updatedPick = storage.pickContinueHeroItem(list, {
    m2: { pos: 7100, dur: 7494, ts: 9500 }
  }, { seriesOnly: false });
  assert.ok(updatedPick);
  assert.equal(updatedPick.item.title, 'Pluribus · S1E2');

  // If all are finished, returns null
  const nonePick = storage.pickContinueHeroItem([
    { mediaKey: 'm2', title: 'Darkest Hour', positionSec: 7100, durationSec: 7494, updatedAt: 9500 }
  ], {}, { seriesOnly: false });
  assert.equal(nonePick, null);

  // upNext series entry is kept with positionSec 0
  const upNextPick = storage.pickContinueHeroItem([
    { mediaKey: 's2#s1e3', title: 'Show · S1E3', isSeries: true, season: '1', episode: '3', upNext: true, positionSec: 500, durationSec: 2400, updatedAt: 10000 }
  ], {}, { seriesOnly: true });
  assert.ok(upNextPick);
  assert.equal(upNextPick.upNext, true);
  assert.equal(upNextPick.positionSec, 0);
});

test('v7.28.1 storage.findSavedResumeSec matches across providers without leaking between episodes', () => {
  const storage = require('../app/src/main/assets/storage.js');
  const cont = [
    { mediaKey: 'https://rezka.ag/films/darkest-hour.html', imdbId: 'tt4555426', title: 'Darkest Hour', positionSec: 2100, durationSec: 7494, updatedAt: 5000 },
    { mediaKey: 'https://rezka.ag/series/pluribus.html#S1E2', imdbId: 'tt22202452', title: 'Pluribus · S1E2', isSeries: true, season: '1', episode: '2', positionSec: 900, durationSec: 2700, updatedAt: 6000 },
    { mediaKey: 'https://rezka.ag/films/done.html', imdbId: 'tt0000001', title: 'Done Film', positionSec: 7000, durationSec: 7200, updatedAt: 7000 }
  ];

  // Cross-provider movie match via imdbId (e.g. switched from rezka.ag to kinogo/datavex)
  assert.equal(
    storage.findSavedResumeSec('https://api.datavex.ws/embed/imdb/4555426', { imdbId: 'tt4555426', title: 'Darkest Hour', isSeries: false }, {}, cont, []),
    2100
  );
  // Cross-provider series match for same season & episode
  assert.equal(
    storage.findSavedResumeSec('https://api.datavex.ws/embed/imdb/22202452#S1E2', { imdbId: 'tt22202452', title: 'Pluribus', isSeries: true, season: '1', episode: '2' }, {}, cont, []),
    900
  );
  // Different episode must NOT inherit S1E2 progress
  assert.equal(
    storage.findSavedResumeSec('https://api.datavex.ws/embed/imdb/22202452#S1E3', { imdbId: 'tt22202452', title: 'Pluribus', isSeries: true, season: '1', episode: '3' }, {}, cont, []),
    0
  );
  // Finished movie returns 0
  assert.equal(
    storage.findSavedResumeSec('https://rezka.ag/films/done.html', { imdbId: 'tt0000001', title: 'Done Film', isSeries: false }, {}, cont, []),
    0
  );
});

test('v7.28.2 regressions: pickBestRezkaMatch and isRezkaPageMatchingTarget reject wrong movies like Каратель (1989) for Twin Peaks (1989)', () => {
  const cleanHits = [
    { title: 'Твин Пикс', meta: '1990-1991, США', kind: 'Series', url: 'https://rezka.ag/series/crime/7777-tvin-piks-1990.html' },
    { title: 'Твин Пикс (2017)', meta: '2017, США', kind: 'Series', url: 'https://rezka.ag/series/crime/23456-tvin-piks-2017.html' },
    { title: 'Твин Пикс: Сквозь огонь', meta: '1992, США', kind: 'Film', url: 'https://rezka.ag/films/thriller/1111-tvin-piks-skvoz-ogon-1992.html' },
    { title: 'Твин Пикс: Вырезанные сцены', meta: '2014, США', kind: 'Film', url: 'https://rezka.ag/films/drama/2222-tvin-piks-vyrezannye-sceny-2014.html' }
  ];
  const noisyHits = [
    { title: 'Твин Пикс: Сквозь огонь', meta: '1992, США', kind: 'Film', url: 'https://rezka.ag/films/thriller/1111-tvin-piks-skvoz-ogon-1992.html' },
    { title: 'Твин Пикс', meta: '1990-1991, США', kind: 'Series', url: 'https://rezka.ag/series/crime/7777-tvin-piks-1990.html' },
    { title: 'Каратель (1989)', meta: '1989, Австралия, Боевики', kind: 'Film', url: 'https://rezka.ag/films/action/4700-karatel-1989-latest.html' }
  ];

  // Twin Peaks (1989) movie must return null against clean listing (either flag) and year-poisoned listing
  assert.equal(imdb.pickBestRezkaMatch(cleanHits, 'Twin Peaks', 1989, 'movie', [], { queryHasYear: false }), null);
  assert.equal(imdb.pickBestRezkaMatch(cleanHits, 'Twin Peaks', 1989, 'movie', [], { queryHasYear: true }), null);
  assert.equal(imdb.pickBestRezkaMatch(noisyHits, 'Twin Peaks', 1989, 'movie', [], { queryHasYear: true }), null);
  // Twin Peaks (1990) series picks the 1990 series
  const seriesPick = imdb.pickBestRezkaMatch(noisyHits, 'Twin Peaks', 1990, 'series', [], { queryHasYear: false });
  assert.ok(seriesPick);
  assert.equal(seriesPick.url, 'https://rezka.ag/series/crime/7777-tvin-piks-1990.html');

  // Page-level verification
  assert.equal(imdb.isRezkaPageMatchingTarget(
    { imdbId: 'tt27449259', title: 'Twin Peaks', year: 1989, type: 'movie' },
    { imdbId: 'tt0098141', title: 'Каратель', origTitle: 'The Punisher', meta: '1989 · Австралия' }
  ), false);
  assert.equal(imdb.isRezkaPageMatchingTarget(
    { imdbId: 'tt6751668', title: 'Parasite', year: 2019, type: 'movie' },
    { imdbId: 'tt6751668', title: 'Паразиты', origTitle: 'Gisaengchung', meta: '2019 · Корея Южная' }
  ), true);
  assert.equal(imdb.isRezkaPageMatchingTarget(
    { imdbId: 'tt27449259', title: 'Twin Peaks', year: 1989, type: 'movie' },
    { imdbId: '', title: 'Каратель', origTitle: 'The Punisher', meta: '1989 · Австралия' }
  ), false);
  assert.equal(imdb.isRezkaPageMatchingTarget(
    { imdbId: 'tt6751668', title: 'Parasite', year: 2019, type: 'movie' },
    { imdbId: '', title: 'Паразиты', origTitle: 'Gisaengchung', meta: '2019 · Корея Южная' }
  ), true);
  assert.equal(imdb.isRezkaPageMatchingTarget(
    { imdbId: 'tt27449259', title: 'Twin Peaks', year: 1989, type: 'movie' },
    { imdbId: '', title: 'Твин Пикс: Сквозь огонь', origTitle: 'Twin Peaks: Fire Walk with Me', meta: '1992 · США' }
  ), false);
});


