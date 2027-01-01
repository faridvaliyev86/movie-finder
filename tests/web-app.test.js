const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const KinoGoParser = require('../web/kinogo_parser.js');

test('KinoGoParser extracts movie streams, audio tracks, and subtitles directly', () => {
  const movieHtml = `
    <script>makePlayer({title:"Apocalypto",source:{hls:"https://edge.example/master.m3u8",dash:"https://edge.example/master.mpd",audio:{names:["Русский","Original (English)"]},cc:[{name:"English",url:"https://edge.example/en.vtt"}]}});</script>`;
  const parsed = KinoGoParser.parseKinoGoEmbedHtml(movieHtml, 'https://api.datavex.ws/embed/imdb/0472043');
  assert.equal(parsed.found, true);
  assert.equal(parsed.isSeries, false);
  assert.deepEqual(parsed.audioNames, ['Русский', 'Original (English)']);
  assert.equal(parsed.hls, 'https://edge.example/master.m3u8');
  assert.equal(parsed.cc[0].url, 'https://edge.example/en.vtt');
});

test('KinoGoParser extracts series seasons and episodes sorted numerically', () => {
  const seriesHtml = `
    <script>makePlayer({title:"Louie",seasons:[{season:2,episodes:[{episode:1,hls:"https://edge.example/s2e1.m3u8"}]},{season:1,episodes:[{episode:2,hls:"https://edge.example/s1e2.m3u8"},{episode:1,hls:"https://edge.example/s1e1.m3u8",audio:{names:["Русский","English"]}}]}]});</script>`;
  const parsed = KinoGoParser.parseKinoGoEmbedHtml(seriesHtml, 'https://api.datavex.ws/embed/imdb/1492966');
  assert.equal(parsed.found, true);
  assert.equal(parsed.isSeries, true);
  assert.equal(parsed.seasons[0].season, '1');
  assert.equal(parsed.seasons[0].episodes[0].episode, '1');
  assert.deepEqual(parsed.seasons[0].episodes[0].audioNames, ['Русский', 'English']);
});

test('KinoGoParser converts SRT to WebVTT with optional timing offset', () => {
  const srt = '1\r\n00:00:02,500 --> 00:00:05,000\r\nHello\r\n';
  const vtt = KinoGoParser.convertSubtitlesToVtt(srt, 1000);
  assert.equal(vtt.startsWith('WEBVTT\n\n'), true);
  assert.equal(vtt.includes('00:00:03.500 --> 00:00:06.000'), true);
});

test('KinoGoParser detects CAMrip audio tracks without false-positives on VenomPlayer qualityByWidth override', () => {
  const camHtml = `
    <script>makePlayer({title:"Дюна: Часть третья",source:{hls:"https://edge.example/master.m3u8",audio:{names:["Dragon Money Studio","Рус. Дубл. (звук с TS)","Укр. Дуб. (TS)"]},cc:[]},qualityByWidth:{"864":480}});</script>`;
  const parsedCam = KinoGoParser.parseKinoGoEmbedHtml(camHtml, 'https://api.datavex.ws/embed/imdb/tt31378509');
  assert.equal(parsedCam.found, true);
  assert.equal(parsedCam.isCamrip, true);

  const realHdWithOverride = `
    <script>makePlayer({title:"Дюна: Часть вторая",source:{hls:"https://edge.example/master.m3u8",dash:"https://edge.example/master.mpd",audio:{names:["Рус. Дублированный","Red Head Sound","delete"]},cc:[]},qualityByWidth:{"864":480}});</script>`;
  const parsedHdOverride = KinoGoParser.parseKinoGoEmbedHtml(realHdWithOverride, 'https://api.datavex.ws/embed/imdb/tt15239678');
  assert.equal(parsedHdOverride.found, true);
  assert.deepEqual(parsedHdOverride.qualities, []);
  assert.equal(parsedHdOverride.isCamrip, false);

  const hdHtml = `
    <script>makePlayer({title:"Dune",source:{hls:"https://edge.example/master.m3u8",dash:"https://edge.example/master.mpd",audio:{names:["Дубляж","Original (English)"]},cc:[]},qualityByWidth:{"1920":1080,"1280":720,"854":480}});</script>`;
  const parsedHd = KinoGoParser.parseKinoGoEmbedHtml(hdHtml, 'https://api.datavex.ws/embed/imdb/tt1160419');
  assert.deepEqual(parsedHd.qualities, [1080, 720, 480]);
  assert.equal(parsedHd.maxQuality, 1080);
  assert.equal(parsedHd.isCamrip, false);
});

test('ImdbEngine classifies Datavex availability and HDRezka unreleased/CAMrip badges cleanly', () => {
  const imdb = require('../app/src/main/assets/imdb.js');
  assert.equal(imdb.isUnreleasedOrCamripBadge('В ожидании выхода...'), true);
  assert.equal(imdb.isUnreleasedOrCamripBadge('CAMRip'), true);
  assert.equal(imdb.isUnreleasedOrCamripBadge('1 сезон, 6 серия'), false);
  assert.equal(imdb.isUnreleasedOrCamripBadge(''), false);

  const camHtml = `<script>makePlayer({blocked:false,source:{hls:"https://edge/m.m3u8",audio:{names:["Dragon Money Studio","Укр. Дуб. (TS)"]}}});</script>`;
  const hdHtml = `<script>makePlayer({blocked:false,source:{hls:"https://edge/m.m3u8",audio:{names:["Рус. Дублированный","Eng.Original","delete"]}}});</script>`;
  const seriesHtml = `<script>makePlayer({blocked:false,playlist:{seasons:[{season:1,episodes:[]}]}});</script>`;
  assert.equal(imdb.classifyDatavexAvailability(camHtml), 'camrip');
  assert.equal(imdb.classifyDatavexAvailability(hdHtml), 'hd');
  assert.equal(imdb.classifyDatavexAvailability(seriesHtml), 'hd');
  assert.equal(imdb.classifyDatavexAvailability('<html>404</html>'), 'none');
});

test('ImdbEngine detects CAMrip translators and skips them when HD tracks exist', () => {
  const imdb = require('../app/src/main/assets/imdb.js');
  assert.equal(imdb.isCamripTranslator({ name: 'Dragon Money Studio', camrip: '0' }), true);
  assert.equal(imdb.isCamripTranslator({ name: 'Дубляж (TS)', camrip: '0' }), true);
  assert.equal(imdb.isCamripTranslator({ name: 'Дубляж', camrip: '1' }), true);
  assert.equal(imdb.isCamripTranslator({ name: 'Дубляж (официальный)', camrip: '0' }), false);

  const trs = [
    { id: '1', name: 'Dragon Money Studio', camrip: '0', ads: '0', premium: false },
    { id: '2', name: 'Дубляж (официальный)', camrip: '0', ads: '0', premium: false },
    { id: '3', name: 'Оригинал (+субтитры)', camrip: '0', ads: '0', premium: false }
  ];
  assert.equal(imdb.matchPreferredAudio(trs, 'russian').id, '2');
  assert.equal(imdb.matchPreferredAudio(trs, 'original').id, '3');
});

test('build-web produces standalone GitHub Pages bundle with PWA manifest and bridge', () => {
  const root = path.resolve(__dirname, '..');
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-web.mjs')], { cwd: root });
  const siteDir = path.join(root, '_site');
  const html = fs.readFileSync(path.join(siteDir, 'index.html'), 'utf8');
  assert.equal(html.includes('apple-mobile-web-app-capable'), true);
  assert.equal(html.includes('manifest.webmanifest'), true);
  assert.equal(html.includes('<script src="web_bridge.js"></script>'), true);
  assert.equal(html.includes('defer src="web_bridge.js"'), false);
  assert.equal(fs.existsSync(path.join(siteDir, 'apple-touch-icon.png')), true);
  assert.equal(fs.existsSync(path.join(siteDir, 'kinogo_parser.js')), true);
  assert.equal(fs.existsSync(path.join(siteDir, 'app.js')), true);

  const bridge = fs.readFileSync(path.join(siteDir, 'web_bridge.js'), 'utf8');
  assert.equal(bridge.includes("document.body.classList.add('is-ios', 'is-web')"), true);
  assert.equal(bridge.includes('crossorigin="anonymous"'), false);
  assert.equal(bridge.includes('class="mf-web-video" controls'), false);
  assert.equal(bridge.includes('handleVideoPlaybackError'), true);
  assert.equal(bridge.includes('mf-chrome-hidden'), true);
  assert.equal(bridge.includes('webkitEnterFullscreen'), true);
  assert.equal(bridge.includes('tryEnterElementFullscreen'), true);
  assert.equal(bridge.includes('mfWebSeek'), true);
  assert.equal(bridge.includes('mfWebSubStyleBtn'), true);
  assert.equal(bridge.includes('opensubtitles-v3.strem.io'), true);
  assert.equal(bridge.includes('query.wikidata.org'), true);
  assert.equal(bridge.includes('probeLiveChannels:'), true);
  assert.equal(bridge.includes('hls.js'), true);

  const playerCss = fs.readFileSync(path.join(siteDir, 'web_player.css'), 'utf8');
  assert.equal(playerCss.includes('#mfWebPlayer.mf-chrome-hidden .mf-web-bar'), true);
  assert.equal(playerCss.includes('#mfWebPlayer.mf-chrome-hidden .mf-web-center'), true);
  assert.equal(playerCss.includes('#mfWebPlayer.mf-chrome-hidden .mf-web-bottom'), true);
  assert.equal(playerCss.includes('#mfWebPlayer.mf-chrome-hidden .mf-web-sub-bar'), true);

  const screensCss = fs.readFileSync(path.join(siteDir, 'screens.css'), 'utf8');
  assert.equal(screensCss.includes('height: calc(54px + env(safe-area-inset-top));'), true);
  assert.equal(screensCss.includes('body.is-ios #viewSearch'), true);
  assert.equal(screensCss.includes('body.is-ios #viewMovie .detail-banner-top'), true);
});

test('IMDb ratings go stale after a week and never touch the own ratings', () => {
  const imdb = require('../app/src/main/assets/imdb.js');
  const day = 86400000, now = 1000 * day;
  const box = { mf_imdb_ratings_v1: '{"tt1":"8.1"}', mf_user_ratings: '{"tt1":10}' };
  const storage = { getItem: k => (k in box ? box[k] : null), setItem: (k, v) => { box[k] = v; } };
  assert.deepEqual(imdb.openImdbRatingCache(storage, now), { fresh: {}, old: { tt1: '8.1' } });
  box.mf_imdb_ratings_v1 = '{"tt1":"8.2"}';
  assert.deepEqual(imdb.openImdbRatingCache(storage, now + 6 * day).fresh, { tt1: '8.2' });
  assert.deepEqual(imdb.openImdbRatingCache(storage, now + 7 * day), { fresh: {}, old: { tt1: '8.2' } });
  assert.equal(box.mf_user_ratings, '{"tt1":10}');
  assert.equal(imdb.isSavedRatingOld({ imdbId: 'tt1', savedAt: now - 8 * day }, now), true);
  assert.equal(imdb.isSavedRatingOld({ imdbId: 'tt1', savedAt: now - day }, now), false);
  assert.equal(imdb.isSavedRatingOld({ imdbId: 'tt1' }, now), false);
});

test('Only a complete and newer IMDb chart replaces the current one, and the web build publishes it', () => {
  const imdb = require('../app/src/main/assets/imdb.js');
  const rows = n => Array.from({ length: n }, (_, i) => ['tt' + i, 'T' + i, 2000, 8, []]);
  const chart = (updated, n = 250) => ({ updated, top250Movies: rows(n), top250Tv: rows(250), bottom100Movies: rows(100) });
  assert.equal(imdb.isNewerImdbChart(chart('2026-12-28'), chart('2026-12-04')), true);
  assert.equal(imdb.isNewerImdbChart(chart('2026-12-04'), chart('2026-12-04')), false);
  assert.equal(imdb.isNewerImdbChart(chart('2026-12-28', 10), chart('2026-12-04')), false);
  assert.equal(imdb.isNewerImdbChart(null, chart('2026-12-04')), false);
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-web.mjs')]);
  const published = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '_site', 'imdb_charts.json'), 'utf8'));
  assert.equal(imdb.isNewerImdbChart(published, null), true);
});

test('The web app may load the weekly IMDb charts', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const host = new URL(read('app/src/main/assets/app.js').match(/IMDB_CHARTS_URL = '([^']+)'/)[1]).hostname;
  const allowed = read('web/web_bridge.js').match(/DIRECT_CORS_HOSTS = new Set\(\[([\s\S]*?)\]/)[1];
  assert.ok(allowed.includes("'" + host + "'"));
});

test('v7.27.1 KinoGoParser handles colons/commas in strings and MM:SS/CRLF subtitles', () => {
  const parser = require('../web/kinogo_parser.js');
  const parsed = parser.parseJsObjectLoose('{title:"Hello, note: world", url:"https://a.example/x,y:1", count:2}');
  assert.deepEqual(parsed, { title: 'Hello, note: world', url: 'https://a.example/x,y:1', count: 2 });

  const vtt = parser.convertSubtitlesToVtt('01:02.5 --> 01:05.75\r\nHi\r\n', 500);
  assert.ok(vtt.startsWith('WEBVTT\n'));
  assert.ok(vtt.includes('00:01:03.000 --> 00:01:06.250'));
  assert.ok(!vtt.includes('\r'));
});

test('v7.28.4 KinoGoParser.isBlockedEmbedHtml distinguishes region/copyright blocks from missing titles', () => {
  const parser = require('../web/kinogo_parser.js');
  assert.equal(parser.isBlockedEmbedHtml('<script>makePlayer({ blocked: true, source: {} });</script>'), true);
  assert.equal(parser.isBlockedEmbedHtml('<script>makePlayer({ blocked: false, source: { hls: "https://x/a.m3u8" } });</script>'), false);
  assert.equal(parser.isBlockedEmbedHtml('<html>404 Not Found</html>'), false);
});
