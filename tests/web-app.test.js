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
  assert.equal(bridge.includes('handleVideoPlaybackError'), true);
  assert.equal(bridge.includes('mf-chrome-hidden'), true);
  assert.equal(bridge.includes('webkitEnterFullscreen'), true);

  const playerCss = fs.readFileSync(path.join(siteDir, 'web_player.css'), 'utf8');
  assert.equal(playerCss.includes('#mfWebPlayer.mf-chrome-hidden .mf-web-bar'), true);
  assert.equal(playerCss.includes('#mfWebPlayer.mf-chrome-hidden .mf-web-sub-bar'), true);

  const screensCss = fs.readFileSync(path.join(siteDir, 'screens.css'), 'utf8');
  assert.equal(screensCss.includes('height: calc(54px + env(safe-area-inset-top));'), true);
  assert.equal(screensCss.includes('body.is-ios #viewSearch'), true);
  assert.equal(screensCss.includes('body.is-ios #viewMovie .detail-banner-top'), true);
});
