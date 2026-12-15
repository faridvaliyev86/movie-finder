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

test('IptvEngine merges curated AZ streams ahead of @SD iptv-org duplicates and skips YouTube links', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 tvg-id="ARB24.az@SD" group-title="News",ARB 24',
    '#EXTVLCOPT:http-user-agent=TestUA/1.0',
    'https://az.tvstream.az/hls/stream5/stream.m3u8',
    '#EXTINF:-1 tvg-id="MTV.az",MTV Azerbaijan',
    'https://www.youtube.com/@MTVAzerbaijan/live'
  ].join('\n');

  const remote = Iptv.parseM3u(m3u, 'az');
  assert.equal(remote.length, 1);
  assert.equal(remote[0].id, 'arb24.az');

  const merged = Iptv.mergeChannels([Iptv.getCuratedChannels('az'), remote]);
  const arb24 = merged.find(c => c.id === 'arb24.az');
  assert.ok(arb24);
  assert.equal(arb24.streams.length, 2);
  assert.equal(arb24.streams[0].url, 'http://erlyvideo.izone.az:80/arb24/mono.m3u8');
  assert.equal(arb24.streams[1].url, 'https://az.tvstream.az/hls/stream5/stream.m3u8');
  assert.equal(arb24.streams[1].userAgent, 'TestUA/1.0');
});
