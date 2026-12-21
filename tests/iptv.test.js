const test = require('node:test');
const assert = require('node:assert/strict');
const Iptv = require('../app/src/main/assets/iptv.js');

test('IptvEngine.parseM3u parses metadata, logos, referers, user agents, and merges backup streams', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="az1" tvg-logo="https://example.com/az1.png" group-title="News",AzTV HD',
    '#EXTVLCOPT:http-referrer=https://example.com/',
    '#EXTVLCOPT:http-user-agent=CustomTVAgent/1.0',
    'https://stream1.example.com/live/az1.m3u8',
    '#EXTINF:-1 tvg-id="az1",AzTV Backup',
    'https://stream2.example.com/live/az1.m3u8',
    '#EXTINF:-1 group-title="Movies",Cinema Live',
    'http://stream.example.com/movies.m3u8',
    '#EXTINF:-1,Bad Local Path',
    '/local/file.mp4'
  ].join('\n');

  const channels = Iptv.parseM3u(m3u, 'az');
  assert.equal(channels.length, 2);
  assert.equal(channels[0].id, 'az1');
  assert.equal(channels[0].name, 'AzTV HD');
  assert.equal(channels[0].logo, 'https://example.com/az1.png');
  assert.equal(channels[0].group, 'News');
  assert.equal(channels[0].streams.length, 2);
  assert.equal(channels[0].streams[0].referer, 'https://example.com/');
  assert.equal(channels[0].streams[0].userAgent, 'CustomTVAgent/1.0');
  assert.equal(channels[0].streams[1].url, 'https://stream2.example.com/live/az1.m3u8');
  assert.equal(channels[1].name, 'Cinema Live');
});

test('IptvEngine.filterChannels handles search, favorites, and dead-stream hiding', () => {
  const list = [
    { id: 'c1', name: 'BBC News', group: 'News', streams: [{ url: 'https://a.test/1.m3u8' }] },
    { id: 'c2', name: 'Movie Central', group: 'Movies', streams: [{ url: 'https://a.test/2.m3u8' }] },
    { id: 'c3', name: 'Dead Channel', group: 'Movies', streams: [{ url: 'https://a.test/dead.m3u8' }] }
  ];
  const health = { 'https://a.test/dead.m3u8': 'dead', 'https://a.test/2.m3u8': 'ok' };

  const moviesLive = Iptv.filterChannels(list, { hideDead: true, healthMap: health, query: 'movie' });
  assert.deepEqual(moviesLive.map(c => c.id), ['c2']);

  const favOnly = Iptv.filterChannels(list, { onlyFavorites: true, favIds: ['c1'] });
  assert.deepEqual(favOnly.map(c => c.id), ['c1']);
});

test('IptvEngine.getChannelInitials creates compact 2-char badge labels', () => {
  assert.equal(Iptv.getChannelInitials('CBC Sport'), 'CS');
  assert.equal(Iptv.getChannelInitials('Euronews'), 'EU');
  assert.equal(Iptv.getChannelInitials(''), 'TV');
});

test('IptvEngine filters out @SD / <720p streams and merges curated HD AZ streams ahead of backups', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="ARB24.az@SD" group-title="News",ARB 24 (576p)',
    'https://az.tvstream.az/hls/stream5/sd.m3u8',
    '#EXTINF:-1 tvg-id="ARB24.az@HD" group-title="News",ARB 24 (1080p)',
    '#EXTVLCOPT:http-user-agent=TestUA/1.0',
    'https://az.tvstream.az/hls/stream5/stream.m3u8',
    '#EXTINF:-1 tvg-id="MTV.az",MTV Azerbaijan',
    'https://www.youtube.com/@MTVAzerbaijan/live'
  ].join('\n');

  const remote = Iptv.parseM3u(m3u, 'az');
  assert.equal(remote.length, 1);
  assert.equal(remote[0].id, 'arb24.az');
  assert.equal(remote[0].streams[0].url, 'https://az.tvstream.az/hls/stream5/stream.m3u8');
  assert.equal(remote[0].heightHint, 1080);

  const merged = Iptv.mergeChannels([Iptv.getCuratedChannels('az'), remote]);
  const arb24 = merged.find(c => c.id === 'arb24.az');
  assert.ok(arb24);
  assert.equal(arb24.streams.length, 2);
  assert.equal(arb24.streams[0].url, 'http://erlyvideo.izone.az:80/arb24/index.m3u8');
  assert.equal(arb24.streams[1].url, 'https://az.tvstream.az/hls/stream5/stream.m3u8');
  assert.equal(arb24.streams[1].userAgent, 'TestUA/1.0');
});

test('IptvEngine merges curated RU streams with pervy alias and filters geo-block stub hosts', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="pervy" tvg-logo="https://example.com/1tv.png" group-title="General",Первый',
    'https://zabava-htlive.cdn.ngenix.net/hls/CH_1TVSD/variant.m3u8',
    '#EXTINF:-1 tvg-id="pervy",Первый',
    'https://example.com/pervy-backup.m3u8',
    '#EXTINF:-1 tvg-id="ChannelOne.ru",Первый канал',
    'https://edge1.1internet.tv/dash-live2/streams/1tv-dvr/1tvdash.mpd',
    '#EXTINF:-1 tvg-id="blocked.uz",Blocked RU',
    'https://stream8.cinerama.uz/1020/tracks-v1a1/mono.m3u8'
  ].join('\n');

  const remote = Iptv.parseM3u(m3u, 'ru');
  assert.equal(remote.length, 1);
  assert.equal(remote[0].id, 'channelone.ru');
  assert.equal(remote[0].logo, 'https://example.com/1tv.png');
  assert.equal(remote[0].streams.some(s => s.url.includes('zabava-htlive')), false);
  assert.equal(remote[0].streams.some(s => s.url.includes('cinerama.uz')), false);

  const merged = Iptv.mergeChannels([Iptv.getCuratedChannels('ru'), remote]);
  const pervy = merged.find(c => c.id === 'channelone.ru');
  assert.ok(pervy);
  assert.ok(/^https:\/\//i.test(pervy.logo));
  assert.ok(pervy.streams[0].url.includes('flussonic.mkpnet.ru'));
  assert.ok(pervy.streams.some(s => s.url.includes('bl.rutube.ru')));
  assert.ok(pervy.streams.some(s => s.url === 'https://example.com/pervy-backup.m3u8'));
});

test('IptvEngine.parseM3u handles commas inside quoted http-user-agent attributes', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="Sport1.uk" http-user-agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" group-title="Sports",Sport 1 HD',
    'https://example.com/sport1.m3u8'
  ].join('\n');

  const channels = Iptv.parseM3u(m3u, 'sports');
  assert.equal(channels.length, 1);
  assert.equal(channels[0].name, 'Sport 1 HD');
  assert.equal(channels[0].group, 'Sports');
  assert.ok(channels[0].streams[0].userAgent.includes('KHTML, like Gecko'));
});

test('IptvEngine provides curated HD Sports, Documentary/Nature, and Movies channels all with HTTPS logos', () => {
  const sports = Iptv.getCuratedChannels('sports');
  const docs = Iptv.getCuratedChannels('documentary');
  const movies = Iptv.getCuratedChannels('movies');
  assert.ok(sports.map(c => c.id).includes('cbcsport.az'));
  assert.ok(sports.map(c => c.id).includes('trt1.tr'));
  assert.ok(sports.map(c => c.id).includes('match.ru'));
  assert.ok(sports.map(c => c.id).includes('varzeshtv.ir'));
  assert.ok(sports.map(c => c.id).includes('fifaplus.int'));
  assert.ok(docs.map(c => c.id).includes('lovetheplanet.uk'));
  assert.ok(docs.map(c => c.id).includes('terramaterwild.at'));
  assert.ok(movies.map(c => c.id).includes('moviesphere.us'));
  assert.ok(movies.map(c => c.id).includes('amcthrillers.us'));

  for (const srcId of ['sports', 'documentary', 'movies', 'az', 'tr', 'ru']) {
    for (const ch of Iptv.getCuratedChannels(srcId)) {
      assert.ok(/^https:\/\//i.test(ch.logo), `Missing HTTPS logo on ${srcId}/${ch.id}`);
      assert.ok(ch.streams.length > 0, `Missing streams on ${srcId}/${ch.id}`);
    }
  }
  assert.equal(Iptv.parseHlsMaxHeight('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080\nhigh.m3u8\n', ''), 1080);
  assert.equal(Iptv.parseHlsMaxHeight('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1024x576\nsd.m3u8\n', ''), 576);
});
