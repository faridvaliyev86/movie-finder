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
        'https://ngrch.github.io/iptv/ru.m3u',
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
    sports: [
      {
        id: 'cbcsport.az',
        name: 'CBC Sport',
        logo: 'https://upload.wikimedia.org/wikipedia/az/0/04/CBC_Sport_TV_loqo.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://cbcsports-live.lg.mncdn.com/cbcsports_live/cbcsports/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'idmantv.az',
        name: 'İdman TV',
        logo: 'https://yodaplayer.yodacdn.net/idman/idman_logo.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [
          { url: 'https://str2.yodacdn.net/idmantele/index.m3u8', referer: '', userAgent: '' },
          { url: 'https://str.yodacdn.net/idmantele/index.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'trt1.tr',
        name: 'TRT 1',
        logo: 'https://i.imgur.com/j786OLG.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [
          { url: 'https://tv-trt1.medya.trt.com.tr/master.m3u8', referer: '', userAgent: '' },
          { url: 'https://tv-trt1.medya.trt.com.tr/master_720.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'match.ru',
        name: 'Матч ТВ',
        logo: 'https://ngrch.github.io/iptv/logos/match.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/11bbbec75a2ceb8cf446ad16813c6eec/index.m3u8?s=PcjbkgzSvU1di3dLLdw45Q&e=2096976208', referer: '', userAgent: '' },
          { url: 'https://bl.video.matchtv.ru/media/playlist/free_d46d0cf1712c0542ec7fd4f0808f600a_hd/17_89756005/1080/e6bef86de8a133cd7b27deb040758a00/4796141934.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'matchpremier.ru',
        name: 'Матч! Премьер',
        logo: 'https://i.imgur.com/GQPyHYK.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [
          { url: 'http://185.23.80.23:8080/MATCH_PREMIER/index.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'matchfootball3.ru',
        name: 'Матч! Футбол 3',
        logo: 'https://iptvx.one/picons/match-football3.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [
          { url: 'http://185.57.68.33/110/index.m3u8', referer: '', userAgent: '' },
          { url: 'http://176.100.46.245:90/matchfootball3/index.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'aspor.tr',
        name: 'A Spor',
        logo: 'https://i.imgur.com/ZhkZzLf.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/aspor/aspor.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'ictimaitv.az',
        name: 'İctimai TV',
        logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/43/%C4%B0ctimai_TV_%282021%29.png/120px-%C4%B0ctimai_TV_%282021%29.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [
          { url: 'https://live.itv.az/itv.m3u8', referer: '', userAgent: '' },
          { url: 'http://erlyvideo.izone.az:80/ictimaitv/mono.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'varzeshtv.ir',
        name: 'IRIB Varzesh',
        logo: 'https://upload.wikimedia.org/wikipedia/fa/thumb/f/f5/Iribvarzesh2022.png/500px-Iribvarzesh2022.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://ncdn.telewebion.ir/varzesh/live/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'beinsportsxtra.us',
        name: 'beIN SPORTS XTRA',
        logo: 'https://i.ibb.co/HT49GPmB/XTRA-2.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://bein-xtra-bein.amagi.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'fifaplus.int',
        name: 'FIFA+',
        logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/9c/FIFA%2B_%282025%29.svg/500px-FIFA%2B_%282025%29.svg.png',
        group: 'Football',
        sourceId: 'sports',
        streams: [{ url: 'https://95cedebd.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/Vml6aW9fRklGQVBsdXNFbmdsaXNoX0hMUw/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'redbulltv.at',
        name: 'Red Bull TV',
        logo: 'https://images.pluto.tv/channels/5e7cb84a172a0f0007da69e4/colorLogoPNG.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://db34cc6127ac459db55cab5f97cd66b9.mediatailor.us-west-2.amazonaws.com/v1/master/ba62fe743df0fe93366eba3a257d792884136c7f/LINEAR-680-WORBAUENFAST-WHALETVPLUS/680/whaletvplus/hls/master/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'foxsportsnews.au',
        name: 'Fox Sports News',
        logo: 'https://i.imgur.com/FhMQrJk.png',
        group: 'Sports News',
        sourceId: 'sports',
        streams: [{ url: 'https://skynewsau-live-premium.akamaized.net/hls/live/2105307/foxsportsnews/live_1080p.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'nhlnetwork.us',
        name: 'NHL Network',
        logo: 'https://i.imgur.com/UNZ8bef.png',
        group: 'Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://nhl-firetv.amagi.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'pgatour.us',
        name: 'PGA Tour',
        logo: 'https://i.imgur.com/J0TY9dG.png',
        group: 'Golf',
        sourceId: 'sports',
        streams: [{ url: 'https://d11k1mnrgfposz.cloudfront.net/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'glorykickboxing.pl',
        name: 'Glory Kickboxing',
        logo: 'https://i.imgur.com/tS7Ub7i.png',
        group: 'Combat Sports',
        sourceId: 'sports',
        streams: [{ url: 'https://6f972d29.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmFrdXRlblRWLWV1X0dsb3J5S2lja2JveGluZ19ITFM/playlist.m3u8', referer: '', userAgent: '' }]
      }
    ],
    documentary: [
      {
        id: 'lovetheplanet.uk',
        name: 'Love The Planet',
        logo: 'https://i.imgur.com/RBcD49X.png',
        group: 'Nature',
        sourceId: 'documentary',
        streams: [{ url: 'https://amg01821-lovetvchannels-lovetheplanetuksamsung-samsunguk-apopw.amagi.tv/playlist/amg01821-lovetvchannels-lovetheplanetuksamsung-samsunguk/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'terramaterwild.at',
        name: 'Terra Mater WILD',
        logo: 'https://i.imgur.com/EbMK3Ph.png',
        group: 'Nature',
        sourceId: 'documentary',
        streams: [{ url: 'https://53ff3982.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/UmxheHhUVi1ldV9UZXJyYU1hdGVyV2lsZF9ITFM/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'wildearth.za',
        name: 'WildEarth',
        logo: 'https://i.imgur.com/Vhv5gjN.png',
        group: 'Wildlife',
        sourceId: 'documentary',
        streams: [{ url: 'https://dqga3jatxofgx.cloudfront.net/WildEarth.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'inwild.uk',
        name: 'INWILD',
        logo: 'https://cdn.uc.assets.prezly.com/92770c71-9d6f-400f-8311-38e9cfec52c2/InWild_landscape-green.png',
        group: 'Nature',
        sourceId: 'documentary',
        streams: [{ url: 'https://amg00861-terninternation-inwild-samsunguk-w5wic.amagi.tv/playlist/amg00861-terninternation-inwild-samsunguk/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'adventureearth.de',
        name: 'Adventure Earth',
        logo: 'https://d3b6luslimvglo.cloudfront.net/images/79/rlaxximages/channels-rescaled/icon-white/adventureearth_white.png',
        group: 'Nature',
        sourceId: 'documentary',
        streams: [{ url: 'https://a57e9c69976649b582a8d7604c00e69a.mediatailor.us-east-1.amazonaws.com/v1/master/44f73ba4d03e9607dcd9bebdcb8494d86964f1d8/RlaxxTV-eu_AdventureEarth/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'curiositynow.us',
        name: 'Curiosity NOW',
        logo: 'https://i.imgur.com/gJ9eMaG.png',
        group: 'Science',
        sourceId: 'documentary',
        streams: [{ url: 'https://eafbca58.wurl.com/master/319dc4325e352117ff2ba16d22f2fb8968990c39/U2VsZWN0VFZfQ3VyaW9zaXR5Tk9XVVNfSExT/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'historyhit.uk',
        name: 'History Hit',
        logo: 'https://i.imgur.com/ulHoqlP.png',
        group: 'History',
        sourceId: 'documentary',
        streams: [{ url: 'https://lds-timeline-rakuten.amagi.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'autentichistory.de',
        name: 'Autentic History',
        logo: 'https://d3b6luslimvglo.cloudfront.net/images/79/rlaxximages/channels-rescaled/icon-white/autentichistory_white.png',
        group: 'History',
        sourceId: 'documentary',
        streams: [{ url: 'https://9e754fa707344ccca6d84955c8fcaf36.mediatailor.us-east-1.amazonaws.com/v1/master/44f73ba4d03e9607dcd9bebdcb8494d86964f1d8/RlaxxTV-eu_AutenticHistory/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'viasatnature.ru',
        name: 'Viju Nature',
        logo: 'https://ngrch.github.io/iptv/logos/viju_nature.png',
        group: 'Nature',
        sourceId: 'documentary',
        streams: [{ url: 'https://flussonic.mkpnet.ru/tv-7a85ea25208f5bf7/video.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'viasathistory.ru',
        name: 'Viju History',
        logo: 'https://ngrch.github.io/iptv/logos/viju_history.png',
        group: 'History',
        sourceId: 'documentary',
        streams: [{ url: 'http://flussonic.mkpnet.ru/tv-687ba838ca927b9a/video.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'cgtndocumentary.cn',
        name: 'CGTN Documentary',
        logo: 'https://i.imgur.com/JHv0WxM.png',
        group: 'Documentary',
        sourceId: 'documentary',
        streams: [{ url: 'https://amg00405-rakutentv-cgtndocumentary-rakuten-0ql8j.amagi.tv/master.m3u8', referer: '', userAgent: '' }]
      }
    ],
    movies: [
      {
        id: 'moviesphere.us',
        name: 'MovieSphere (Lionsgate)',
        logo: 'https://i.imgur.com/h1ejU90.png',
        group: 'Movies',
        sourceId: 'movies',
        streams: [
          { url: 'https://amg00353-lionsgatestudio-moviesphere-xumo-zh5u0.amagi.tv/playlist.m3u8', referer: '', userAgent: '' },
          { url: 'https://amg00353-lionsgatefilmsi-moviesphereaus-samsungau-7qzhf.amagi.tv/playlist/amg00353-lionsgatefilmsi-moviesphereaus-samsungau/playlist.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'amcthrillers.us',
        name: 'AMC Thrillers',
        logo: 'https://i.imgur.com/EVD0aIt.png',
        group: 'Thrillers',
        sourceId: 'movies',
        streams: [{ url: 'https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'tv1000action.ru',
        name: 'Viju TV1000 Action',
        logo: 'https://ngrch.github.io/iptv/logos/viju_action.png',
        group: 'Action Movies',
        sourceId: 'movies',
        streams: [{ url: 'https://flussonic.mkpnet.ru/tv-0991ea2ac6292de8/video.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'tv1000russkoekino.ru',
        name: 'Viju TV1000 Русское',
        logo: 'https://ngrch.github.io/iptv/logos/viju_russkoe.png',
        group: 'Russian Movies',
        sourceId: 'movies',
        streams: [{ url: 'https://flussonic.mkpnet.ru/tv-7510472b0133abb2/video.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'artflix.nl',
        name: 'ARTFLIX Movie Classics',
        logo: 'https://i.imgur.com/5pOZQB4.png',
        group: 'Classics',
        sourceId: 'movies',
        streams: [{ url: 'https://amogonetworx-artflix-1-nl.samsung.wurl.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'screamin.uk',
        name: 'ScreamIN',
        logo: 'https://i.imgur.com/tGmKbil.png',
        group: 'Horror & Sci-Fi',
        sourceId: 'movies',
        streams: [{ url: 'https://rakutenaa-zylo-screamin-rakuten-p11ej.amagi.tv/playlist/rakutenAA-zylo-screamin-rakuten/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'maverickblackcinema.us',
        name: 'Maverick Black Cinema',
        logo: 'https://images.fubo.tv/station_logos/maverick_black_cinema_c.png',
        group: 'Movies',
        sourceId: 'movies',
        streams: [{ url: 'https://maverick-maverick-black-cinema-3-us.roku.wurl.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'grjngowestern.dk',
        name: 'Grjngo Western Movies',
        logo: 'https://i.imgur.com/wFqhK3p.png',
        group: 'Westerns',
        sourceId: 'movies',
        streams: [{ url: 'https://amogonetworx-grjngo-3-dk.samsung.wurl.tv/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'madeinhollywood.us',
        name: 'Made In Hollywood',
        logo: 'https://i.imgur.com/p16HNIM.png',
        group: 'Cinema',
        sourceId: 'movies',
        streams: [{ url: 'https://connection3-ent-nz.samsung.wurl.tv/playlist.m3u8', referer: '', userAgent: '' }]
      }
    ],
    az: [
      {
        id: 'cbcsport.az',
        name: 'CBC Sport',
        logo: 'https://upload.wikimedia.org/wikipedia/az/0/04/CBC_Sport_TV_loqo.png',
        group: 'Sports',
        sourceId: 'az',
        streams: [{ url: 'https://cbcsports-live.lg.mncdn.com/cbcsports_live/cbcsports/playlist.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'idmantv.az',
        name: 'İdman TV',
        logo: 'https://yodaplayer.yodacdn.net/idman/idman_logo.png',
        group: 'Sports',
        sourceId: 'az',
        streams: [
          { url: 'https://str2.yodacdn.net/idmantele/index.m3u8', referer: '', userAgent: '' },
          { url: 'https://str.yodacdn.net/idmantele/index.m3u8', referer: '', userAgent: '' }
        ]
      },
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
        logo: 'https://i.imgur.com/mtvIFyq.png',
        group: 'General',
        sourceId: 'az',
        streams: [{ url: 'http://erlyvideo.izone.az:80/arb/mono.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'arbgunesh.az',
        name: 'ARB Günəş',
        logo: 'https://i.imgur.com/mtvIFyq.png',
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
        logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/43/%C4%B0ctimai_TV_%282021%29.png/120px-%C4%B0ctimai_TV_%282021%29.png',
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
        logo: 'https://yodaplayer.yodacdn.net/idman/aztv_logo.png',
        group: 'General',
        sourceId: 'az',
        streams: [{ url: 'https://str.yodacdn.net/azertv/index.m3u8', referer: '', userAgent: '' }]
      },
      {
        id: 'medeniyyettv.az',
        name: 'Mədəniyyət TV',
        logo: 'https://yodaplayer.yodacdn.net/idman/medeniyyet_logo.png',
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
        logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3b/Baku_TV_%282018%29.png/500px-Baku_TV_%282018%29.png',
        group: 'News',
        sourceId: 'az',
        streams: [{ url: 'https://rtmp.baku.tv/hls/bakutv.m3u8', referer: '', userAgent: '' }]
      }
    ],
    tr: [
      {
        id: 'trt1.tr',
        name: 'TRT 1',
        logo: 'https://i.imgur.com/j786OLG.png',
        group: 'General',
        sourceId: 'tr',
        streams: [
          { url: 'https://tv-trt1.medya.trt.com.tr/master.m3u8', referer: '', userAgent: '' },
          { url: 'https://tv-trt1.medya.trt.com.tr/master_720.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'aspor.tr',
        name: 'A Spor',
        logo: 'https://i.imgur.com/ZhkZzLf.png',
        group: 'Sports',
        sourceId: 'tr',
        streams: [{ url: 'https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/aspor/aspor.m3u8', referer: '', userAgent: '' }]
      }
    ],
    ru: [
      {
        id: 'channelone.ru',
        name: 'Первый канал',
        logo: 'https://ngrch.github.io/iptv/logos/perviy.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://flussonic.mkpnet.ru/tv-6627128383f0f7a9/video.m3u8', referer: '', userAgent: '' },
          { url: 'https://bl.rutube.ru/livestream/c58f502c7bb34a8fcdd976b221fca292/index.m3u8?s=84p6o5De6P9YnBmxeJYtzA&e=2097153895', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'russia1.ru',
        name: 'Россия 1',
        logo: 'https://upload.wikimedia.org/wikipedia/commons/thumb/6/64/Russia-1.svg/500px-Russia-1.svg.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://live.smotrim.ru/vgtrk/0/russia1-hd/index.m3u8', referer: '', userAgent: '' },
          { url: 'https://stream.smotrim.ru/hls2/russia1_plus1/playlist_5.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'match.ru',
        name: 'Матч ТВ',
        logo: 'https://ngrch.github.io/iptv/logos/match.png',
        group: 'Sports',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/11bbbec75a2ceb8cf446ad16813c6eec/index.m3u8?s=PcjbkgzSvU1di3dLLdw45Q&e=2096976208', referer: '', userAgent: '' },
          { url: 'https://bl.video.matchtv.ru/media/playlist/free_d46d0cf1712c0542ec7fd4f0808f600a_hd/17_89756005/1080/e6bef86de8a133cd7b27deb040758a00/4796141934.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'matchpremier.ru',
        name: 'Матч! Премьер',
        logo: 'https://i.imgur.com/GQPyHYK.png',
        group: 'Sports',
        sourceId: 'ru',
        streams: [
          { url: 'http://185.23.80.23:8080/MATCH_PREMIER/index.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'matchfootball3.ru',
        name: 'Матч! Футбол 3',
        logo: 'https://iptvx.one/picons/match-football3.png',
        group: 'Sports',
        sourceId: 'ru',
        streams: [
          { url: 'http://185.57.68.33/110/index.m3u8', referer: '', userAgent: '' },
          { url: 'http://176.100.46.245:90/matchfootball3/index.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'ntv.ru',
        name: 'НТВ',
        logo: 'https://ngrch.github.io/iptv/logos/ntv.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://cdn.ntv.ru/ntv-msk_hd/index.m3u8', referer: '', userAgent: '' },
          { url: 'https://bl.rutube.ru/livestream/c37cd74192c6bc3d6cd6077c0c4fd686/index.m3u8?e=2077050299&s=HSWg81JrQ3OqmwuWkEIDAQ', referer: '', userAgent: '' },
          { url: 'https://cdn.ntv.ru/ntv1/playlist.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'russiak.ru',
        name: 'Россия-Культура',
        logo: 'https://ngrch.github.io/iptv/logos/rossiya_k.png',
        group: 'Culture',
        sourceId: 'ru',
        streams: [
          { url: 'https://live.smotrim.ru/vgtrk/0/kultura-hd/index.m3u8', referer: '', userAgent: '' },
          { url: 'https://bl.rutube.ru/livestream/d0c0d69362edfbe706cb82d973439bb5/index.m3u8?s=wR3NFKvv6LfiBdtX8ff84A&e=2097153899', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'russia24.ru',
        name: 'Россия-24',
        logo: 'https://i.imgur.com/tpqsFzm.png',
        group: 'News',
        sourceId: 'ru',
        streams: [
          { url: 'https://stream.smotrim.ru/hls2/givc11_hd/playlist_4.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'tnt.ru',
        name: 'ТНТ',
        logo: 'https://ngrch.github.io/iptv/logos/tnt.png',
        group: 'Entertainment',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/546602986e6a424d74d594876ddb3f04/index.m3u8?s=K-z3nz49R1oGQ-5yPSd8pg&e=2082157024', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'pyatnitsa.ru',
        name: 'Пятница!',
        logo: 'https://ngrch.github.io/iptv/logos/pyatnica.png',
        group: 'Entertainment',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/9f87a9a0cecbe773be6fddcbd93585ac/index.m3u8?s=tc88PJWoEwxaJn_Iy8xXNA&e=2097153900', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'tv3.ru',
        name: 'ТВ-3',
        logo: 'https://ngrch.github.io/iptv/logos/tv3.png',
        group: 'Entertainment',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/7bf12d9c050f9a7ef3728db5730432ae/index.m3u8?s=bPnzJEabhdmbVSSFAqTxtQ&e=2097153903', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'tvcentr.ru',
        name: 'ТВ Центр',
        logo: 'https://i.imgur.com/ZP0D6Rd.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://tvc-hls.cdnvideo.ru/tvc-res/smil:vd9221.smil/playlist.m3u8', referer: '', userAgent: '' },
          { url: 'http://stitch.teletarget.ru/vintera/tvcsd/index.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'otr.ru',
        name: 'ОТР',
        logo: 'https://ngrch.github.io/iptv/logos/otr.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/faa934385b83f9e8a92f5484defae5fa/index.m3u8?s=LH5S5qEP4JGhP8BL3GY_1g&e=2097192867', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'telekanalzvezda.ru',
        name: 'Звезда',
        logo: 'https://ngrch.github.io/iptv/logos/zvezda.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/5ab908fccfac5bb43ef2b1e4182256b0/index.m3u8?s=AjvGAwkFyF22qB86QXd1WQ&e=2097192851', referer: '', userAgent: '' },
          { url: 'http://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_hdhigh.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'mir.ru',
        name: 'Мир',
        logo: 'https://ngrch.github.io/iptv/logos/mir.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/afef67d151b5a607dee1ef0aa299a52c/index.m3u8?s=ym3aProHAADOaSGP6W3K_w&e=2097192857', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'telekanalspas.ru',
        name: 'Спас',
        logo: 'https://ngrch.github.io/iptv/logos/spas.png',
        group: 'General',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/2bbfa9ebf9d79ade480d7281fcef1008/index.m3u8?s=ZdqXeZ9-89UzU_VaIUkiBQ&e=2097192870', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'tnt4.ru',
        name: 'ТНТ4',
        logo: 'https://ngrch.github.io/iptv/logos/tnt4.png',
        group: 'Entertainment',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/c801a7087e29a097192d74c270fbc6c1/index.m3u8?s=zhnm9INH7ysOhS2LQStm2A&e=2070623480', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'ctclove.ru',
        name: 'СТС Love',
        logo: 'https://ngrch.github.io/iptv/logos/sts_love.png',
        group: 'Entertainment',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/32dc45cf878497abe1c9695e228f039b/index.m3u8?s=29aA4KNn1aV6d_vJSvKt7Q&e=2097153902', referer: '', userAgent: '' }
        ]
      },
      {
        id: '2x2.ru',
        name: '2x2',
        logo: 'https://ngrch.github.io/iptv/logos/2x2.png',
        group: 'Entertainment',
        sourceId: 'ru',
        streams: [
          { url: 'https://bl.rutube.ru/livestream/392b4686b770bae2da6bf5ac4574add5/index.m3u8?e=2068731801&s=tenr-yHXUv1wibfka78s2A', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'tv1000action.ru',
        name: 'Viju TV1000 Action',
        logo: 'https://ngrch.github.io/iptv/logos/viju_action.png',
        group: 'Movies',
        sourceId: 'ru',
        streams: [
          { url: 'https://flussonic.mkpnet.ru/tv-0991ea2ac6292de8/video.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'tv1000russkoekino.ru',
        name: 'Viju TV1000 Русское',
        logo: 'https://ngrch.github.io/iptv/logos/viju_russkoe.png',
        group: 'Movies',
        sourceId: 'ru',
        streams: [
          { url: 'https://flussonic.mkpnet.ru/tv-7510472b0133abb2/video.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'viasatnature.ru',
        name: 'Viju Nature',
        logo: 'https://ngrch.github.io/iptv/logos/viju_nature.png',
        group: 'Documentary',
        sourceId: 'ru',
        streams: [
          { url: 'https://flussonic.mkpnet.ru/tv-7a85ea25208f5bf7/video.m3u8', referer: '', userAgent: '' }
        ]
      },
      {
        id: 'viasathistory.ru',
        name: 'Viju History',
        logo: 'https://ngrch.github.io/iptv/logos/viju_history.png',
        group: 'Documentary',
        sourceId: 'ru',
        streams: [
          { url: 'http://flussonic.mkpnet.ru/tv-687ba838ca927b9a/video.m3u8', referer: '', userAgent: '' }
        ]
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

  const CHANNEL_ID_ALIASES = {
    cbcsport: 'cbcsport.az',
    idman: 'idmantv.az',
    idmantele: 'idmantv.az',
    'trt1.tr': 'trt1.tr',
    pervy: 'channelone.ru',
    '1tv': 'channelone.ru',
    'rossia-1': 'russia1.ru',
    rossia1: 'russia1.ru',
    'rossija-1': 'russia1.ru',
    'match-tv': 'match.ru',
    'match-premier': 'matchpremier.ru',
    'match-football3': 'matchfootball3.ru',
    ntv: 'ntv.ru',
    kultura: 'russiak.ru',
    'rossia-k': 'russiak.ru',
    'rossia-24': 'russia24.ru',
    rossia24: 'russia24.ru',
    otr: 'otr.ru',
    tvc: 'tvcentr.ru',
    spas: 'telekanalspas.ru',
    'tv3-ru': 'tv3.ru',
    tv3: 'tv3.ru',
    piatnica: 'pyatnitsa.ru',
    pyatnica: 'pyatnitsa.ru',
    zvezda: 'telekanalzvezda.ru',
    mir: 'mir.ru',
    tnt: 'tnt.ru',
    tnt4: 'tnt4.ru',
    'sts-love': 'ctclove.ru',
    '2na2': '2x2.ru',
    'tv1000-action': 'tv1000action.ru',
    'tv1000-russkoe-kino': 'tv1000russkoekino.ru',
    'viasat-nature': 'viasatnature.ru',
    'viasat-history': 'viasathistory.ru',
    'матч футбол 3': 'matchfootball3.ru',
    'матч премьер': 'matchpremier.ru'
  };

  function normalizeChannelKey(name, tvgId) {
    const rawId = String(tvgId || '').trim().toLowerCase().replace(/@[a-z0-9]+$/i, '');
    if (rawId && !rawId.includes(' ')) return CHANNEL_ID_ALIASES[rawId] || rawId;
    const clean = String(name || '')
      .toLowerCase()
      .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
      .replace(/[^a-z0-9\u0400-\u04ff\u00c0-\u024f]+/g, ' ')
      .trim();
    return CHANNEL_ID_ALIASES[clean] || clean;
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
    // Skip regional geo-block placeholder servers that redirect to static "unavailable" video loops.
    if (/^https?:\/\/(?:zabava-htlive|zabava-block-htvod|rt-[^/]+-htlive|s45177)\.cdn\.ngenix\.net\//i.test(s)) return false;
    if (/^https?:\/\/stream\d*\.cinerama\.uz\//i.test(s)) return false;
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
    const logoByKey = new Map();
    const out = [];
    let pending = null;
    let pendingGroup = '';
    let pendingReferer = '';
    let pendingUa = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        let commaIdx = -1;
        let quote = '';
        for (let k = 8; k < line.length; k++) {
          const ch = line[k];
          if (quote) {
            if (ch === quote) quote = '';
          } else if (ch === '"' || ch === "'") {
            quote = ch;
          } else if (ch === ',') {
            commaIdx = k;
            break;
          }
        }
        const meta = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
        const namePart = commaIdx >= 0 ? line.slice(commaIdx + 1) : '';
        const tvgId = extractAttr(meta, 'tvg-id');
        const tvgName = extractAttr(meta, 'tvg-name');
        const logo = extractAttr(meta, 'tvg-logo');
        const group = extractAttr(meta, 'group-title') || pendingGroup;
        const inlineUa = extractAttr(meta, 'http-user-agent') || extractAttr(meta, 'user-agent');
        const inlineRef = extractAttr(meta, 'http-referrer') || extractAttr(meta, 'http-referer');
        const name = cleanDisplayName(namePart || tvgName);
        const safeLogo = isSafeStreamUrl(logo) ? logo : '';
        const chId = normalizeChannelKey(name, tvgId) || ('ch_' + out.length);
        if (safeLogo && !logoByKey.has(chId)) logoByKey.set(chId, safeLogo);
        pending = {
          id: chId,
          name,
          logo: safeLogo || logoByKey.get(chId) || '',
          group: cleanDisplayName(group),
          referer: inlineRef || pendingReferer,
          userAgent: inlineUa || pendingUa,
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
