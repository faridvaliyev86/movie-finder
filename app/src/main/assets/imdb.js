(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ImdbEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const YTS_API = 'https://movies-api.accel.li/api/v2/list_movies.json';
  const YTS_SUGGESTIONS_API = 'https://movies-api.accel.li/api/v2/movie_suggestions.json';
  const CINEMETA_BASE = 'https://v3-cinemeta.strem.io/catalog';
  const OPENSUBS_BASE = 'https://opensubtitles-v3.strem.io/subtitles';

  const TYPES = [
    { value: 'movie', label: 'Movies' },
    { value: 'series', label: 'Series' }
  ];

  const SORTS = [
    { value: 'rating', label: 'IMDb Rating' },
    { value: 'popular', label: 'Most Popular' },
    { value: 'newest', label: 'Newest' }
  ];

  const RATINGS = [
    { value: '', label: 'Any Rating' },
    { value: '8.5', label: '★ 8.5+' },
    { value: '8.0', label: '★ 8.0+' },
    { value: '7.5', label: '★ 7.5+' },
    { value: '7.0', label: '★ 7.0+' },
    { value: '6.5', label: '★ 6.5+' }
  ];

  const GENRES = [
    { value: '', label: 'All Genres' },
    { value: 'Action', label: 'Action' },
    { value: 'Adventure', label: 'Adventure' },
    { value: 'Animation', label: 'Animation' },
    { value: 'Biography', label: 'Biography' },
    { value: 'Comedy', label: 'Comedy' },
    { value: 'Comics', label: 'Comics' },
    { value: 'Crime', label: 'Crime' },
    { value: 'Documentary', label: 'Documentary' },
    { value: 'Drama', label: 'Drama' },
    { value: 'Family', label: 'Family' },
    { value: 'Fantasy', label: 'Fantasy' },
    { value: 'History', label: 'History' },
    { value: 'Horror', label: 'Horror' },
    { value: 'Mystery', label: 'Mystery' },
    { value: 'Romance', label: 'Romance' },
    { value: 'Sci-Fi', label: 'Sci-Fi' },
    { value: 'Thriller', label: 'Thriller' },
    { value: 'War', label: 'War' }
  ];

  const YEARS = [
    { value: '', label: 'All Years' },
    { value: '2026', label: '2026' },
    { value: '2025', label: '2025' },
    { value: '2024', label: '2024' },
    { value: '2023', label: '2023' },
    { value: '2022', label: '2022' },
    { value: '2021', label: '2021' },
    { value: '2020', label: '2020' },
    { value: '2020s', label: '2020s' },
    { value: '2010s', label: '2010s' },
    { value: '2000s', label: '2000s' },
    { value: '1990s', label: '1990s' },
    { value: '1980s', label: '1980s' },
    { value: '1970s', label: '1970s' },
    { value: '1960s', label: '1960s' },
    { value: '1950s', label: '1950s' },
    { value: 'pre1950', label: 'Before 1950' }
  ];

  function makeCuratedItem(imdbId, title, year, rating, genres, type) {
    return {
      imdbId: imdbId,
      title: title,
      year: year,
      yearText: String(year),
      rating: rating,
      ratingText: rating.toFixed(1),
      genres: genres,
      type: type || 'movie',
      kind: type === 'series' ? 'Series' : 'Movie',
      posterUrl: hdPosterUrl(imdbId, ''),
      fallbackPoster: '',
      backdropUrl: hdBackdropUrl(imdbId, ''),
      description: '',
      popularity: rating * 100
    };
  }

  function makeKidsItem(imdbId, title, year, rating, genres, type, ageTier) {
    const it = makeCuratedItem(imdbId, title, year, rating, genres, type);
    it.ageTier = Number(ageTier) || 9;
    it.mpaRating = it.ageTier <= 6 ? 'G' : (it.ageTier <= 9 ? 'PG' : 'PG-13');
    return it;
  }

  const KIDS_COLLECTION = [
    makeKidsItem('tt0114709', 'Toy Story', 1995, 8.3, ['Animation', 'Adventure', 'Comedy'], 'movie', 6),
    makeKidsItem('tt0266543', 'Finding Nemo', 2003, 8.2, ['Animation', 'Adventure', 'Comedy'], 'movie', 6),
    makeKidsItem('tt0096283', 'My Neighbor Totoro', 1988, 8.1, ['Animation', 'Comedy', 'Family'], 'movie', 6),
    makeKidsItem('tt0110357', 'The Lion King', 1994, 8.5, ['Animation', 'Adventure', 'Drama'], 'movie', 6),
    makeKidsItem('tt0198781', 'Monsters, Inc.', 2001, 8.1, ['Animation', 'Adventure', 'Comedy'], 'movie', 6),
    makeKidsItem('tt0910970', 'WALL-E', 2008, 8.4, ['Animation', 'Adventure', 'Family'], 'movie', 6),
    makeKidsItem('tt4468740', 'Paddington 2', 2017, 7.8, ['Adventure', 'Comedy', 'Family'], 'movie', 6),
    makeKidsItem('tt0382932', 'Ratatouille', 2007, 8.1, ['Animation', 'Adventure', 'Comedy'], 'movie', 6),
    makeKidsItem('tt29623480', 'The Wild Robot', 2024, 8.2, ['Animation', 'Sci-Fi'], 'movie', 6),
    makeKidsItem('tt7678620', 'Bluey', 2018, 9.3, ['Animation', 'Family'], 'series', 6),
    makeKidsItem('tt0983983', 'Shaun the Sheep', 2007, 8.2, ['Animation', 'Comedy', 'Family'], 'series', 6),
    makeKidsItem('tt0426769', 'Peppa Pig', 2004, 6.4, ['Animation', 'Family'], 'series', 6),
    makeKidsItem('tt1884856', 'Masha and the Bear', 2009, 7.5, ['Animation', 'Comedy', 'Family'], 'series', 6),
    makeKidsItem('tt0435761', 'Toy Story 3', 2010, 8.3, ['Animation', 'Adventure', 'Comedy'], 'movie', 9),
    makeKidsItem('tt2096673', 'Inside Out', 2015, 8.1, ['Animation', 'Adventure', 'Comedy'], 'movie', 9),
    makeKidsItem('tt2380307', 'Coco', 2017, 8.4, ['Animation', 'Adventure', 'Family'], 'movie', 9),
    makeKidsItem('tt1049413', 'Up', 2009, 8.3, ['Animation', 'Adventure', 'Comedy'], 'movie', 9),
    makeKidsItem('tt0892769', 'How to Train Your Dragon', 2010, 8.1, ['Animation', 'Action', 'Adventure'], 'movie', 9),
    makeKidsItem('tt2948356', 'Zootopia', 2016, 8.0, ['Animation', 'Adventure', 'Comedy'], 'movie', 9),
    makeKidsItem('tt0317705', 'The Incredibles', 2004, 8.0, ['Animation', 'Action', 'Adventure'], 'movie', 9),
    makeKidsItem('tt0441773', 'Kung Fu Panda', 2008, 7.6, ['Animation', 'Action', 'Adventure'], 'movie', 9),
    makeKidsItem('tt0099785', 'Home Alone', 1990, 7.7, ['Comedy', 'Family'], 'movie', 9),
    makeKidsItem('tt4772188', 'Flow', 2024, 7.9, ['Animation', 'Adventure', 'Family'], 'movie', 9),
    makeKidsItem('tt0245429', 'Spirited Away', 2001, 8.6, ['Animation', 'Adventure', 'Family'], 'movie', 9),
    makeKidsItem('tt0417299', 'Avatar: The Last Airbender', 2005, 9.3, ['Animation', 'Action', 'Adventure'], 'series', 9),
    makeKidsItem('tt1865718', 'Gravity Falls', 2012, 8.9, ['Animation', 'Adventure', 'Comedy'], 'series', 9),
    makeKidsItem('tt5531466', 'DuckTales', 2017, 8.3, ['Animation', 'Action', 'Adventure'], 'series', 9),
    makeKidsItem('tt3718778', 'Over the Garden Wall', 2014, 8.7, ['Animation', 'Adventure', 'Drama'], 'series', 9),
    makeKidsItem('tt4633694', 'Spider-Man: Into the Spider-Verse', 2018, 8.4, ['Animation', 'Action', 'Adventure'], 'movie', 12),
    makeKidsItem('tt0241527', "Harry Potter and the Sorcerer's Stone", 2001, 7.7, ['Adventure', 'Family', 'Fantasy'], 'movie', 12),
    makeKidsItem('tt7979580', 'The Mitchells vs. the Machines', 2021, 7.6, ['Animation', 'Adventure', 'Comedy'], 'movie', 12),
    makeKidsItem('tt0126029', 'Shrek', 2001, 7.9, ['Animation', 'Adventure', 'Comedy'], 'movie', 12),
    makeKidsItem('tt0083866', 'E.T. the Extra-Terrestrial', 1982, 7.9, ['Adventure', 'Family', 'Sci-Fi'], 'movie', 12),
    makeKidsItem('tt0088763', 'Back to the Future', 1985, 8.5, ['Adventure', 'Comedy', 'Sci-Fi'], 'movie', 12),
    makeKidsItem('tt0325980', 'Pirates of the Caribbean: The Curse of the Black Pearl', 2003, 8.1, ['Action', 'Adventure', 'Fantasy'], 'movie', 12),
    makeKidsItem('tt1305826', 'Adventure Time', 2010, 8.6, ['Animation', 'Action', 'Adventure'], 'series', 12),
    makeKidsItem('tt8050756', 'The Owl House', 2020, 8.5, ['Animation', 'Action', 'Adventure'], 'series', 12),
    makeKidsItem('tt0343314', 'Teen Titans', 2003, 7.9, ['Animation', 'Action', 'Adventure'], 'series', 12)
  ];

  const ADULT_ANIMATION_BLOCKLIST = [
    'south park', 'rick and morty', 'bojack horseman', 'family guy', 'american dad',
    'big mouth', 'sausage party', 'hazbin hotel', 'helluva boss', 'invincible',
    'attack on titan', 'chainsaw man', 'tokyo ghoul', 'berserk', 'death note',
    'demon slayer', 'jujutsu kaisen', 'love, death', 'love death', 'blue eye samurai',
    'vox machina', 'castlevania', 'archer', 'aqua teen', 'beavis and butt-head',
    'robot chicken', 'harley quinn', 'peacemaker', 'creature commandos', 'smiling friends',
    'happy tree friends', 'fritz the cat', 'heavy metal', 'akira', 'perfect blue',
    'paprika', 'grave of the fireflies', 'watership down', 'plague dogs', 'felidae',
    'anomalisa', 'mad god', 'when the wind blows', 'neon genesis evangelion',
    'made in abyss', 'elfen lied', 'devilman', 'goblin slayer', 'arcane',
    'deadpool', 'logan', 'joker', 'the boys', 'euphoria', 'game of thrones',
    'house of the dragon', 'breaking bad', 'dexter',
    'metalocalypse', 'venture bros', 'dethklok', 'superjail', 'mr. pickles', 'mr pickles',
    'primal', 'common side effects', 'scavengers reign', 'pantheon', 'final space',
    'disenchantment', 'f is for family', 'inside job', 'brickleberry', 'paradise pd',
    'farzar', 'drawn together', 'ren & stimpy', 'ren and stimpy', 'celebrity deathmatch',
    'spawn', 'afro samurai', 'hellsing', 'parasyte', 'vinland saga', 'solo leveling',
    'dandadan', 'cyberpunk: edgerunners', 'edgerunners', 'dota: dragon', 'blood of zeus',
    'twilight of the gods', 'terminator zero', 'x-men \'97', 'solar opposites', 'krapopolis',
    'ugly americans', 'midnight gospel', 'the boondocks', 'boondocks', 'black dynamite',
    'sealab 2021', 'harvey birdman', 'space ghost', 'moral orel', 'xavier: renegade',
    'regular show', 'close enough', 'coralina', 'coraline', 'monster house'
  ];

  const TEEN_ANIMATION_LIST = ['the simpsons', 'futurama', "bob's burgers"];

  function parseKidsAgeLimit(kidsAge) {
    const raw = String(kidsAge == null ? '9' : kidsAge).trim().toLowerCase();
    if (raw === '0' || raw === 'all') return 13;
    if (raw === '6') return 6;
    if (raw === '12') return 12;
    return 9;
  }

  function isAllowedForKidsAge(item, kidsAge) {
    if (!item || !item.title) return false;
    const maxAge = parseKidsAgeLimit(kidsAge);
    const titleLower = String(item.title || '').toLowerCase();
    for (let i = 0; i < ADULT_ANIMATION_BLOCKLIST.length; i++) {
      if (titleLower.includes(ADULT_ANIMATION_BLOCKLIST[i])) return false;
    }
    if (maxAge < 12) {
      for (let i = 0; i < TEEN_ANIMATION_LIST.length; i++) {
        if (titleLower.includes(TEEN_ANIMATION_LIST[i])) return false;
      }
    }
    if (Number(item.ageTier) > 0 && Number(item.ageTier) > maxAge) return false;

    const genres = (Array.isArray(item.genres) ? item.genres : []).map(g => String(g).toLowerCase());
    const hasAnimation = genres.includes('animation');
    const hasFamily = genres.includes('family');
    const alwaysUnsafeGenres = ['horror', 'thriller', 'crime', 'war', 'adult', 'erotic', 'film-noir'];
    for (let i = 0; i < alwaysUnsafeGenres.length; i++) {
      if (genres.includes(alwaysUnsafeGenres[i])) return false;
    }
    if (maxAge <= 9) {
      if (genres.includes('mystery')) return false;
      if ((genres.includes('action') || genres.includes('sci-fi')) && !hasAnimation && !hasFamily) return false;
    }
    if (maxAge <= 6 && !Number(item.ageTier)) {
      if (genres.includes('action') || genres.includes('drama')) return false;
    }

    const mpa = String(item.mpaRating || '').trim().toUpperCase();
    if (mpa) {
      if (mpa === 'R' || mpa === 'NC-17' || mpa === 'TV-MA' || mpa === 'X' || mpa === '18'
          || mpa === '16' || mpa === '15' || mpa === 'UNRATED' || mpa === 'NOT RATED') {
        return false;
      }
      if ((mpa === 'PG-13' || mpa === 'TV-14' || mpa === '12' || mpa === '12A') && maxAge < 12) return false;
      if ((mpa === 'PG' || mpa === 'TV-PG' || mpa === 'TV-Y7' || mpa === 'TV-Y7-FV') && maxAge <= 6) return false;
    }

    if (!Number(item.ageTier) && !hasAnimation && !hasFamily) return false;
    const isSeries = Boolean(item.isSeries || String(item.type || item.kind || '').toLowerCase() === 'series');
    if (!Number(item.ageTier) && !mpa && isSeries && hasAnimation && !hasFamily && maxAge <= 9) return false;
    return true;
  }

  function filterKidsItems(items, kidsAge) {
    const out = [];
    const seen = new Set();
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!isAllowedForKidsAge(it, kidsAge)) continue;
      const k = it.imdbId || (String(it.title).toLowerCase() + ':' + (it.year || 0));
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(it);
    }
    return out;
  }

  const CURATED_COLLECTIONS = {
    oscar: [
      makeCuratedItem('tt28607951', 'Anora', 2024, 7.5, ['Comedy', 'Drama', 'Romance']),
      makeCuratedItem('tt15398776', 'Oppenheimer', 2023, 8.3, ['Biography', 'Drama', 'History']),
      makeCuratedItem('tt6710474', 'Everything Everywhere All at Once', 2022, 7.8, ['Action', 'Adventure', 'Sci-Fi']),
      makeCuratedItem('tt10366460', 'CODA', 2021, 8.0, ['Comedy', 'Drama']),
      makeCuratedItem('tt9770150', 'Nomadland', 2020, 7.3, ['Drama']),
      makeCuratedItem('tt6751668', 'Parasite', 2019, 8.5, ['Drama', 'Thriller']),
      makeCuratedItem('tt6966692', 'Green Book', 2018, 8.2, ['Biography', 'Comedy', 'Drama']),
      makeCuratedItem('tt5580390', 'The Shape of Water', 2017, 7.3, ['Drama', 'Fantasy', 'Romance']),
      makeCuratedItem('tt4975722', 'Moonlight', 2016, 7.4, ['Drama']),
      makeCuratedItem('tt1895587', 'Spotlight', 2015, 8.1, ['Biography', 'Crime', 'Drama']),
      makeCuratedItem('tt2562232', 'Birdman', 2014, 7.7, ['Comedy', 'Drama']),
      makeCuratedItem('tt2024544', '12 Years a Slave', 2013, 8.1, ['Biography', 'Drama', 'History']),
      makeCuratedItem('tt1024648', 'Argo', 2012, 7.7, ['Biography', 'Drama', 'Thriller']),
      makeCuratedItem('tt1504320', "The King's Speech", 2010, 8.0, ['Biography', 'Drama', 'History']),
      makeCuratedItem('tt0887912', 'The Hurt Locker', 2008, 7.5, ['Drama', 'Thriller', 'War']),
      makeCuratedItem('tt1010048', 'Slumdog Millionaire', 2008, 8.0, ['Crime', 'Drama', 'Romance']),
      makeCuratedItem('tt0477348', 'No Country for Old Men', 2007, 8.2, ['Crime', 'Drama', 'Thriller']),
      makeCuratedItem('tt0407887', 'The Departed', 2006, 8.5, ['Crime', 'Drama', 'Thriller']),
      makeCuratedItem('tt0405159', 'Million Dollar Baby', 2004, 8.1, ['Drama']),
      makeCuratedItem('tt0167260', 'The Lord of the Rings: The Return of the King', 2003, 9.0, ['Action', 'Adventure', 'Fantasy']),
      makeCuratedItem('tt0268978', 'A Beautiful Mind', 2001, 8.2, ['Biography', 'Drama']),
      makeCuratedItem('tt0172495', 'Gladiator', 2000, 8.5, ['Action', 'Adventure', 'Drama']),
      makeCuratedItem('tt0169547', 'American Beauty', 1999, 8.3, ['Drama']),
      makeCuratedItem('tt0120338', 'Titanic', 1997, 7.9, ['Drama', 'Romance']),
      makeCuratedItem('tt0112573', 'Braveheart', 1995, 8.3, ['Biography', 'Drama', 'History']),
      makeCuratedItem('tt0109830', 'Forrest Gump', 1994, 8.8, ['Drama', 'Romance']),
      makeCuratedItem('tt0108052', "Schindler's List", 1993, 9.0, ['Biography', 'Drama', 'History']),
      makeCuratedItem('tt0105695', 'Unforgiven', 1992, 8.2, ['Drama']),
      makeCuratedItem('tt0102926', 'The Silence of the Lambs', 1991, 8.6, ['Crime', 'Drama', 'Thriller']),
      makeCuratedItem('tt0086879', 'Amadeus', 1984, 8.4, ['Biography', 'Drama']),
      makeCuratedItem('tt0073486', "One Flew Over the Cuckoo's Nest", 1975, 8.7, ['Drama']),
      makeCuratedItem('tt0071562', 'The Godfather Part II', 1974, 9.0, ['Crime', 'Drama']),
      makeCuratedItem('tt0068646', 'The Godfather', 1972, 9.2, ['Crime', 'Drama']),
      makeCuratedItem('tt0034583', 'Casablanca', 1942, 8.5, ['Drama', 'Romance', 'War'])
    ],
    miniseries: [
      makeCuratedItem('tt0185906', 'Band of Brothers', 2001, 9.4, ['Drama', 'History', 'War'], 'series'),
      makeCuratedItem('tt7366338', 'Chernobyl', 2019, 9.3, ['Drama', 'History', 'Thriller'], 'series'),
      makeCuratedItem('tt2356777', 'True Detective', 2014, 8.9, ['Crime', 'Drama', 'Mystery'], 'series'),
      makeCuratedItem('tt7137906', 'When They See Us', 2019, 8.8, ['Biography', 'Crime', 'Drama'], 'series'),
      makeCuratedItem('tt2788316', 'Shōgun', 2024, 8.7, ['Adventure', 'Drama', 'History'], 'series'),
      makeCuratedItem('tt15435876', 'The Penguin', 2024, 8.6, ['Crime', 'Drama'], 'series'),
      makeCuratedItem('tt10048342', "The Queen's Gambit", 2020, 8.5, ['Drama'], 'series'),
      makeCuratedItem('tt9174558', 'Dopesick', 2021, 8.6, ['Drama'], 'series'),
      makeCuratedItem('tt2401256', 'The Night Of', 2016, 8.4, ['Crime', 'Drama', 'Mystery'], 'series'),
      makeCuratedItem('tt10155688', 'Mare of Easttown', 2021, 8.4, ['Crime', 'Drama', 'Mystery'], 'series'),
      makeCuratedItem('tt7909970', 'Unbelievable', 2019, 8.4, ['Crime', 'Drama'], 'series'),
      makeCuratedItem('tt0374463', 'The Pacific', 2010, 8.3, ['Action', 'Drama', 'War'], 'series'),
      makeCuratedItem('tt5516154', 'Godless', 2017, 8.3, ['Action', 'Drama'], 'series'),
      makeCuratedItem('tt31806037', 'Adolescence', 2025, 8.3, ['Crime', 'Drama', 'Thriller'], 'series'),
      makeCuratedItem('tt7049682', 'Watchmen', 2019, 8.2, ['Crime', 'Drama', 'Mystery'], 'series'),
      makeCuratedItem('tt1596342', 'Black Bird', 2022, 8.1, ['Biography', 'Crime', 'Drama'], 'series'),
      makeCuratedItem('tt11016042', 'Ripley', 2024, 8.1, ['Crime', 'Drama', 'Thriller'], 'series'),
      makeCuratedItem('tt2649356', 'Sharp Objects', 2018, 8.1, ['Crime', 'Drama', 'Mystery'], 'series'),
      makeCuratedItem('tt14403178', 'Beef', 2023, 8.0, ['Comedy', 'Drama'], 'series'),
      makeCuratedItem('tt7493974', 'Bodyguard', 2018, 8.1, ['Crime', 'Drama', 'Thriller'], 'series'),
      makeCuratedItem('tt9059760', 'Normal People', 2020, 8.4, ['Drama', 'Romance'], 'series'),
      makeCuratedItem('tt13649112', 'Baby Reindeer', 2024, 7.7, ['Biography', 'Drama'], 'series')
    ],
    world: [
      makeCuratedItem('tt0317248', 'City of God', 2002, 8.6, ['Crime', 'Drama']),
      makeCuratedItem('tt0047478', 'Seven Samurai', 1954, 8.6, ['Action', 'Drama']),
      makeCuratedItem('tt0118799', 'Life Is Beautiful', 1997, 8.6, ['Comedy', 'Drama', 'Romance']),
      makeCuratedItem('tt0245429', 'Spirited Away', 2001, 8.6, ['Animation', 'Adventure', 'Family']),
      makeCuratedItem('tt6751668', 'Parasite', 2019, 8.5, ['Drama', 'Thriller']),
      makeCuratedItem('tt0095765', 'Cinema Paradiso', 1988, 8.5, ['Drama', 'Romance']),
      makeCuratedItem('tt1675434', 'The Intouchables', 2011, 8.5, ['Biography', 'Comedy', 'Drama']),
      makeCuratedItem('tt0095327', 'Grave of the Fireflies', 1988, 8.5, ['Animation', 'Drama', 'War']),
      makeCuratedItem('tt0405094', 'The Lives of Others', 2006, 8.4, ['Drama', 'Mystery', 'Thriller']),
      makeCuratedItem('tt0364569', 'Oldboy', 2003, 8.3, ['Action', 'Drama', 'Mystery']),
      makeCuratedItem('tt8267604', 'Capernaum', 2018, 8.4, ['Drama']),
      makeCuratedItem('tt0091251', 'Come and See', 1985, 8.4, ['Drama', 'Thriller', 'War']),
      makeCuratedItem('tt5311514', 'Your Name.', 2016, 8.4, ['Animation', 'Drama', 'Fantasy']),
      makeCuratedItem('tt2106476', 'The Hunt', 2012, 8.3, ['Drama']),
      makeCuratedItem('tt1255953', 'Incendies', 2010, 8.3, ['Drama', 'Mystery', 'War']),
      makeCuratedItem('tt1832382', 'A Separation', 2011, 8.3, ['Drama']),
      makeCuratedItem('tt0211915', 'Amélie', 2001, 8.3, ['Comedy', 'Romance']),
      makeCuratedItem('tt0457430', "Pan's Labyrinth", 2006, 8.2, ['Drama', 'Fantasy', 'War']),
      makeCuratedItem('tt0353969', 'Memories of Murder', 2003, 8.1, ['Crime', 'Drama', 'Mystery']),
      makeCuratedItem('tt0079944', 'Stalker', 1979, 8.1, ['Drama', 'Sci-Fi']),
      makeCuratedItem('tt10288566', 'Another Round', 2020, 7.7, ['Comedy', 'Drama']),
      makeCuratedItem('tt17009710', 'Anatomy of a Fall', 2023, 7.7, ['Crime', 'Drama', 'Thriller']),
      makeCuratedItem('tt1016150', 'All Quiet on the Western Front', 2022, 7.8, ['Action', 'Drama', 'War'])
    ],
    bottom: [
      makeCuratedItem('tt1213644', 'Disaster Movie', 2008, 1.9, ['Comedy', 'Sci-Fi']),
      makeCuratedItem('tt1316037', 'Birdemic: Shock and Terror', 2010, 1.7, ['Horror', 'Thriller']),
      makeCuratedItem('tt0270846', 'Superbabies: Baby Geniuses 2', 2004, 1.5, ['Comedy', 'Family', 'Sci-Fi']),
      makeCuratedItem('tt0362165', 'Son of the Mask', 2005, 2.3, ['Comedy', 'Family', 'Fantasy']),
      makeCuratedItem('tt0799949', 'Epic Movie', 2007, 2.4, ['Adventure', 'Comedy']),
      makeCuratedItem('tt0185183', 'Battlefield Earth', 2000, 2.5, ['Action', 'Adventure', 'Sci-Fi']),
      makeCuratedItem('tt1098327', 'Dragonball Evolution', 2009, 2.5, ['Action', 'Adventure', 'Fantasy']),
      makeCuratedItem('tt0369226', 'Alone in the Dark', 2005, 2.4, ['Action', 'Horror', 'Sci-Fi']),
      makeCuratedItem('tt0299930', 'Gigli', 2003, 2.6, ['Comedy', 'Crime', 'Romance']),
      makeCuratedItem('tt5697572', 'Cats', 2019, 2.8, ['Comedy', 'Drama', 'Family']),
      makeCuratedItem('tt0810913', 'Jack and Jill', 2011, 3.3, ['Comedy']),
      makeCuratedItem('tt0327554', 'Catwoman', 2004, 3.4, ['Action', 'Crime', 'Fantasy']),
      makeCuratedItem('tt0368226', 'The Room', 2003, 3.6, ['Drama']),
      makeCuratedItem('tt11057302', 'Madame Web', 2024, 4.0, ['Action', 'Adventure', 'Sci-Fi']),
      makeCuratedItem('tt4978420', 'Borderlands', 2024, 4.7, ['Action', 'Adventure', 'Sci-Fi']),
      makeCuratedItem('tt5108870', 'Morbius', 2022, 5.1, ['Action', 'Adventure', 'Horror'])
    ]
  };

  function hdPosterUrl(imdbId, fallback) {
    if (imdbId && /^tt\d+$/i.test(imdbId)) {
      return 'https://images.metahub.space/poster/medium/' + imdbId + '/img';
    }
    return fallback || '';
  }

  function hdBackdropUrl(imdbId, fallback) {
    if (imdbId && /^tt\d+$/i.test(imdbId)) {
      return 'https://images.metahub.space/background/medium/' + imdbId + '/img';
    }
    return fallback || '';
  }

  function extractYear(raw) {
    const m = String(raw || '').match(/(19|20)\d{2}/);
    return m ? Number(m[0]) : 0;
  }

  function matchesYearFilter(yearNum, filterVal) {
    if (!filterVal) return true;
    if (!yearNum) return false;
    if (filterVal === 'recent2') return yearNum >= 2025 && yearNum <= 2026;
    if (/^\d{4}$/.test(filterVal)) return yearNum === Number(filterVal);
    const dec = String(filterVal).match(/^(\d{4})s$/);
    if (dec) {
      const start = Number(dec[1]);
      return yearNum >= start && yearNum <= start + 9;
    }
    if (filterVal === 'pre1950') return yearNum > 0 && yearNum < 1950;
    if (filterVal === 'classic') return yearNum > 0 && yearNum < 1990;
    return true;
  }

  function buildImdbSuggestUrl(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return '';
    return 'https://v3.sg.media-imdb.com/suggestion/x/' + encodeURIComponent(q) + '.json';
  }

  function resizeImdbImageUrl(url, width) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (/_V1_\./i.test(raw)) return raw.replace(/_V1_\./i, '_V1_UX' + (width || 400) + '_.');
    if (/_V1_[^.]*\./i.test(raw)) return raw.replace(/_V1_[^.]*\./i, '_V1_UX' + (width || 400) + '_.');
    return raw;
  }

  function normalizeImdbSuggestItem(d, rankIndex) {
    if (!d || !d.id || !/^tt\d+$/i.test(String(d.id))) return null;
    const qType = String(d.q || d.qid || '').toLowerCase();
    // Skip non-watchable noise like music videos, podcast episodes, video games
    if (qType === 'video game' || qType === 'videogame' || qType === 'podcast episode' || qType === 'podcastepisode' || qType === 'music video' || qType === 'musicvideo') {
      return null;
    }
    const isSeries = /series|mini-series|tvseries|tvminiseries/i.test(qType);
    const imdbId = String(d.id);
    const rawImg = (d.i && d.i.imageUrl) ? resizeImdbImageUrl(d.i.imageUrl, 400) : '';
    const year = Number(d.y) || 0;
    return {
      imdbId: imdbId,
      title: String(d.l || '').trim(),
      year: year,
      yearText: year ? String(year) : (d.yr ? String(d.yr) : ''),
      rating: 0,
      ratingText: '',
      genres: [],
      type: isSeries ? 'series' : 'movie',
      kind: isSeries ? 'Series' : 'Movie',
      posterUrl: rawImg || hdPosterUrl(imdbId, ''),
      fallbackPoster: hdPosterUrl(imdbId, rawImg),
      hasRealPoster: Boolean(rawImg),
      backdropUrl: hdBackdropUrl(imdbId, rawImg),
      description: '',
      runtimeMin: 0,
      popularity: Math.max(10, 500 - (Number(rankIndex) || 0) * 45),
      imdbRank: typeof rankIndex === 'number' ? rankIndex : 99
    };
  }

  function normalizeYtsMovie(m) {
    const imdbId = m.imdb_code || '';
    const genres = Array.isArray(m.genres) ? m.genres : [];
    const rating = Number(m.rating) || 0;
    const year = Number(m.year) || 0;
    const ytsPoster = m.large_cover_image || m.medium_cover_image || '';
    return {
      imdbId: imdbId,
      ytsId: Number(m.id) || 0,
      trailerId: m.yt_trailer_code ? String(m.yt_trailer_code).trim() : '',
      title: m.title_english || m.title || '',
      year: year,
      yearText: year ? String(year) : '',
      rating: rating,
      ratingText: rating > 0 ? rating.toFixed(1) : '',
      genres: genres,
      type: 'movie',
      kind: 'Movie',
      posterUrl: hdPosterUrl(imdbId, ytsPoster),
      fallbackPoster: ytsPoster,
      hasRealPoster: Boolean(ytsPoster),
      backdropUrl: hdBackdropUrl(imdbId, m.background_image_original || m.background_image || ''),
      description: m.synopsis || m.summary || '',
      runtimeMin: parseRuntimeMinutes(m.runtime),
      mpaRating: m.mpa_rating ? String(m.mpa_rating).trim() : '',
      popularity: (Number(m.like_count) || 0) + (Number(m.download_count) || 0) * 0.01
    };
  }

  function normalizeCinemetaItem(m, fallbackType) {
    const imdbId = m.imdb_id || m.id || '';
    const type = (m.type === 'series' || m.type === 'movie') ? m.type : (fallbackType || 'movie');
    const genres = Array.isArray(m.genres) ? m.genres : (Array.isArray(m.genre) ? m.genre : []);
    const rating = parseFloat(m.imdbRating) || 0;
    const year = extractYear(m.releaseInfo || m.year);
    const pop = m.popularities
      ? ((Number(m.popularities.trakt) || 0) + (Number(m.popularities.moviedb) || 0))
      : 0;
    const rawPoster = m.poster ? String(m.poster).replace(/\/poster\/small\//i, '/poster/medium/') : '';
    const rawBg = m.background ? String(m.background).replace(/\/background\/(small|medium)\//i, '/background/large/') : '';
    return {
      imdbId: imdbId,
      title: m.name || '',
      year: year,
      yearText: m.releaseInfo ? String(m.releaseInfo) : (year ? String(year) : ''),
      rating: rating,
      ratingText: rating > 0 ? rating.toFixed(1) : '',
      genres: genres,
      type: type,
      kind: type === 'series' ? 'Series' : 'Movie',
      posterUrl: rawPoster || hdPosterUrl(imdbId, ''),
      fallbackPoster: hdPosterUrl(imdbId, rawPoster),
      hasRealPoster: Boolean(rawPoster),
      backdropUrl: rawBg || hdBackdropUrl(imdbId, ''),
      description: m.description || '',
      runtimeMin: parseRuntimeMinutes(m.runtime),
      popularity: pop
    };
  }

  const COMICS_TITLE_RE = /\b(avengers|spider[\s-]?man|spider[\s-]?verse|batman|dark knight|iron man|captain america|thor\b|hulk\b|guardians of the galaxy|deadpool|x[\s-]?men|wolverine|logan\b|doctor strange|black panther|ant[\s-]?man|venom\b|superman|man of steel|wonder woman|aquaman|justice league|suicide squad|joker\b|shazam|the flash|green lantern|watchmen|fantastic four|eternals|shang[\s-]?chi|black widow|captain marvel|the marvels|thunderbolts|daredevil|punisher|loki\b|wandavision|hawkeye|moon knight|peacemaker|the boys|gen v|invincible|umbrella academy|arrow\b|smallville|gotham\b|titans\b|doom patrol|harley quinn|the penguin|spawn\b|hellboy|sin city|kick[\s-]?ass|scott pilgrim|v for vendetta|blade\b|ghost rider|morbius|madame web|kraven|constantine|the sandman|sweet tooth|preacher\b|swamp thing|she[\s-]?hulk|ms\.?\s*marvel|agatha all along|jessica jones|luke cage|iron fist|the defenders|agents of s\.?h\.?i\.?e\.?l\.?d|supergirl|legends of tomorrow|batwoman|superman & lois|catwoman|elektra|blue beetle|black adam|birds of prey|green hornet|dredd\b|judge dredd|the crow\b|tank girl|the phantom|the shadow|the rocketeer|kingsman|wanted\b|300\b|oldboy|snowpiercer|alita|akira\b)\b/i;
  const COMICS_DESC_RE = /\b(marvel (?:comics|studios|universe|cinematic|superhero)|dc comics|superhero|superheroes|supervillain|gotham city|metropolis|wakanda|asgard|krypton|s\.h\.i\.e\.l\.d|stark industries|wayne enterprises|comic book)\b/i;

  function isComicsItem(item) {
    if (!item) return false;
    const title = String(item.title || '');
    const desc = String(item.description || '');
    return COMICS_TITLE_RE.test(title) || COMICS_DESC_RE.test(desc);
  }

  function buildYtsUrl(filters) {
    const params = new URLSearchParams();
    params.set('limit', '50');
    params.set('page', String(Math.max(1, Number(filters.page) || 1)));
    if (filters.query) {
      params.set('query_term', filters.query.trim());
    }
    if (filters.genre) {
      const g = String(filters.genre).toLowerCase();
      params.set('genre', g === 'comics' ? 'action' : g);
    }
    if (filters.minRating) {
      params.set('minimum_rating', String(Math.floor(Number(filters.minRating))));
    }
    // For "IMDb Rating" sort, use download_count with minimum_rating>=7 so iconic high-vote films rank first,
    // then sort strictly by IMDb rating client-side; avoids obscure 100-vote films flooding page 1.
    if (filters.sort === 'newest') {
      params.set('sort_by', 'year');
    } else if (filters.sort === 'popular') {
      params.set('sort_by', 'download_count');
    } else if (!filters.query) {
      params.set('sort_by', 'download_count');
      if (!filters.minRating) {
        params.set('minimum_rating', '7');
      }
    } else {
      params.set('sort_by', 'rating');
    }
    params.set('order_by', 'desc');
    return YTS_API + '?' + params.toString();
  }

  function buildCinemetaUrls(filters) {
    const type = filters.type === 'series' ? 'series' : 'movie';
    const page = Math.max(1, Number(filters.page) || 1);
    const skip = (page - 1) * 50;

    if (filters.query) {
      const q = encodeURIComponent(filters.query.trim());
      return [
        CINEMETA_BASE + '/movie/top/search=' + q + '.json',
        CINEMETA_BASE + '/series/top/search=' + q + '.json'
      ];
    }

    const skipSeg = skip > 0 ? ('/skip=' + skip) : '';
    const extraSkipSeg = skip > 0 ? ('&skip=' + skip) : '';
    if (filters.year === 'recent2') {
      return [
        CINEMETA_BASE + '/' + type + '/year/genre=2026' + extraSkipSeg + '.json',
        CINEMETA_BASE + '/' + type + '/year/genre=2025' + extraSkipSeg + '.json'
      ];
    }
    if (filters.year && /^\d{4}$/.test(filters.year)) {
      return [CINEMETA_BASE + '/' + type + '/year/genre=' + encodeURIComponent(filters.year) + extraSkipSeg + '.json'];
    }
    if (filters.year === 'pre1950') {
      const start = 1930;
      const end = 1949;
      const preUrls = [];
      const bucket = (page - 1) % 4;
      const yearSkip = Math.floor((page - 1) / 4) * 50;
      const ySkipSeg = yearSkip > 0 ? ('&skip=' + yearSkip) : '';
      for (let y = end; y >= start; y--) {
        if (((end - y) % 4) === bucket) {
          preUrls.push(CINEMETA_BASE + '/' + type + '/year/genre=' + y + ySkipSeg + '.json');
        }
      }
      return preUrls;
    }
    if (filters.year === 'classic') {
      const start = 1950;
      const end = 1989;
      const classicUrls = [];
      const bucket = (page - 1) % 8;
      const yearSkip = Math.floor((page - 1) / 8) * 50;
      const ySkipSeg = yearSkip > 0 ? ('&skip=' + yearSkip) : '';
      for (let y = end; y >= start; y--) {
        if (((end - y) % 8) === bucket) {
          classicUrls.push(CINEMETA_BASE + '/' + type + '/year/genre=' + y + ySkipSeg + '.json');
        }
      }
      return classicUrls;
    }
    const decMatch = filters.year ? String(filters.year).match(/^(\d{4})s$/) : null;
    if (decMatch) {
      const start = Number(decMatch[1]);
      const end = Math.min(2026, start + 9);
      const decUrls = [];
      // Spread decade years across pages (even years on odd pages, odd years on even pages) for fast, rich results
      const wantParity = (page % 2 === 1) ? 0 : 1;
      const yearSkip = Math.floor((page - 1) / 2) * 50;
      const ySkipSeg = yearSkip > 0 ? ('&skip=' + yearSkip) : '';
      for (let y = end; y >= start; y--) {
        if ((y % 2) === wantParity) {
          decUrls.push(CINEMETA_BASE + '/' + type + '/year/genre=' + y + ySkipSeg + '.json');
        }
      }
      if (decUrls.length === 0) {
        decUrls.push(CINEMETA_BASE + '/' + type + '/year/genre=' + end + extraSkipSeg + '.json');
      }
      return decUrls;
    }
    if (filters.genre) {
      if (String(filters.genre).toLowerCase() === 'comics') {
        return [
          CINEMETA_BASE + '/' + type + '/top/genre=Action' + extraSkipSeg + '.json',
          CINEMETA_BASE + '/' + type + '/top/genre=Sci-Fi' + extraSkipSeg + '.json',
          CINEMETA_BASE + '/' + type + '/top/genre=Adventure' + extraSkipSeg + '.json'
        ];
      }
      const cat = filters.sort === 'popular' ? 'top' : 'imdbRating';
      return [
        CINEMETA_BASE + '/' + type + '/' + cat + '/genre=' + encodeURIComponent(filters.genre) + extraSkipSeg + '.json',
        CINEMETA_BASE + '/' + type + '/' + (cat === 'top' ? 'imdbRating' : 'top') + '/genre=' + encodeURIComponent(filters.genre) + extraSkipSeg + '.json'
      ];
    }
    if (filters.sort === 'popular') {
      return [CINEMETA_BASE + '/' + type + '/top' + skipSeg + '.json'];
    }
    return [
      CINEMETA_BASE + '/' + type + '/top' + skipSeg + '.json',
      CINEMETA_BASE + '/' + type + '/imdbRating' + skipSeg + '.json'
    ];
  }

  function normSearchStr(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9а-яё]+/gi, ' ')
      .trim();
  }

  function scoreSearchRelevance(it, normQuery) {
    const normTitle = normSearchStr(it.title);
    let score = 0;
    if (normTitle === normQuery) {
      score += 1000;
    } else if (normQuery && normTitle.startsWith(normQuery + ' ')) {
      score += 520;
    } else if (normQuery && normTitle.startsWith(normQuery)) {
      score += 380;
    } else if (normQuery && (' ' + normTitle + ' ').includes(' ' + normQuery + ' ')) {
      score += 260;
    } else if (normQuery && normTitle.includes(normQuery)) {
      score += 120;
    }
    if (typeof it.imdbRank === 'number' && it.imdbRank >= 0 && it.imdbRank < 12) {
      score += (650 - it.imdbRank * 50);
    }
    if (it.hasRealPoster) score += 260;
    if (it.rating > 0) score += 180 + it.rating * 18;
    if (it.popularity > 0) score += Math.min(220, Math.log10(it.popularity + 1) * 48);
    if (it.year >= 1920 && it.year <= 2027) score += 60;
    // Demote unproduced / obscure entries with neither a real poster nor a rating
    if (!it.hasRealPoster && it.rating <= 0) score -= 280;
    if (/^untitled\b/i.test(normTitle)) score -= 220;
    return score;
  }

  function applyFiltersAndSort(items, filters) {
    const seenMap = new Map();
    const minRating = Number(filters.minRating) || 0;
    const wantGenre = String(filters.genre || '').toLowerCase();
    const wantType = filters.query ? '' : (filters.type || '');
    const out = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || !it.title) continue;
      const key = it.imdbId || (it.title.toLowerCase() + ':' + it.year);
      if (seenMap.has(key)) {
        // Merge richer fields (e.g. IMDb Suggest poster + rank combined with YTS rating + genres)
        const prev = seenMap.get(key);
        if (!prev.rating && it.rating > 0) {
          prev.rating = it.rating;
          prev.ratingText = it.ratingText;
        }
        if (!prev.hasRealPoster && it.hasRealPoster) {
          prev.posterUrl = it.posterUrl;
          prev.fallbackPoster = it.fallbackPoster;
          prev.hasRealPoster = true;
        }
        if (!prev.year && it.year) {
          prev.year = it.year;
          prev.yearText = it.yearText;
        }
        if ((!prev.genres || !prev.genres.length) && Array.isArray(it.genres) && it.genres.length) {
          prev.genres = it.genres;
        }
        if (typeof it.imdbRank === 'number' && (typeof prev.imdbRank !== 'number' || it.imdbRank < prev.imdbRank)) {
          prev.imdbRank = it.imdbRank;
        }
        if (it.popularity > (prev.popularity || 0)) {
          prev.popularity = it.popularity;
        }
        continue;
      }

      if (wantType && it.type !== wantType) continue;
      if (minRating > 0 && it.rating < minRating) continue;
      if (!filters.query && !(Number(it.rating) > 0)) continue;
      if (wantGenre === 'comics') {
        if (!isComicsItem(it)) continue;
      } else if (wantGenre) {
        if (!it.genres.some(g => String(g).toLowerCase() === wantGenre)) continue;
        if (wantGenre === 'sci-fi' && isComicsItem(it)) continue;
      }
      if (!matchesYearFilter(it.year, filters.year)) continue;
      if (filters.runtime && !matchesRuntimeFilter(it.runtimeMin, filters.runtime)) continue;

      const copy = Object.assign({}, it);
      seenMap.set(key, copy);
      out.push(copy);
    }

    if (filters.query && filters.sort === 'popular') {
      const nq = normSearchStr(filters.query);
      out.sort((a, b) => (scoreSearchRelevance(b, nq) - scoreSearchRelevance(a, nq)) || (b.rating - a.rating));
    } else if (filters.sort === 'keep') {
      // Caller's order is meaningful (e.g. "Picked for You" taste ranking): filter only.
    } else if (filters.sort === 'newest') {
      out.sort((a, b) => (b.year - a.year) || (b.rating - a.rating));
    } else if (filters.sort === 'popular') {
      out.sort((a, b) => (b.popularity - a.popularity) || (b.rating - a.rating));
    } else {
      out.sort((a, b) => (b.rating - a.rating) || (b.popularity - a.popularity));
    }
    return out;
  }

  const RU_TO_LAT_MAP = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
    'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
    'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
    'ф': 'f', 'х': 'kh', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'shch',
    'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya'
  };

  const MATCH_STOP_WORDS = new Set([
    'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'is', 'by',
    'и', 'в', 'на', 'с', 'по', 'о', 'к'
  ]);

  function transliterateRuToLat(str) {
    return String(str || '').toLowerCase().replace(/[а-яё]/g, ch =>
      Object.prototype.hasOwnProperty.call(RU_TO_LAT_MAP, ch) ? RU_TO_LAT_MAP[ch] : ch
    );
  }

  function phoneticNorm(str) {
    let s = String(str || '').toLowerCase();
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    s = transliterateRuToLat(s);
    s = s.replace(/ph/g, 'f')
      .replace(/shch|sch/g, 'sh')
      .replace(/kh/g, 'h')
      .replace(/qu/g, 'kv')
      .replace(/w/g, 'v')
      .replace(/x/g, 'ks')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/ck|c/g, 'k')
      .replace(/ea|ee|ie|y/g, 'i')
      .replace(/oo|ou/g, 'u')
      .replace(/([a-z])\1+/g, '$1')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    return s;
  }

  function extractUrlSlugText(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    let path = raw;
    try {
      path = new URL(raw).pathname;
    } catch (_) {
      path = raw.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
    }
    const seg = path.split('/').filter(Boolean).pop() || '';
    return seg
      .replace(/\.html?$/i, '')
      .replace(/^\d+-/, '')
      .replace(/-latest$/i, '')
      .replace(/-(?:19|20)\d{2}$/, '')
      .replace(/-+/g, ' ')
      .trim();
  }

  function meaningfulTokens(normStr) {
    const all = String(normStr || '').split(/\s+/).filter(Boolean);
    const filtered = all.filter(tok => !MATCH_STOP_WORDS.has(tok));
    return filtered.length > 0 ? filtered : all;
  }

  function scoreNormalizedPair(wantNorm, candNorm) {
    if (!wantNorm || !candNorm) return 0;
    if (wantNorm === candNorm) return 45;
    if (candNorm.includes(wantNorm) || (candNorm.length >= 4 && wantNorm.includes(candNorm))) return 30;
    const wantToks = meaningfulTokens(wantNorm);
    const candToks = meaningfulTokens(candNorm);
    if (wantToks.length === 0 || candToks.length === 0) return 0;
    const candSet = new Set(candToks);
    let matched = 0;
    for (const wt of wantToks) {
      if (candSet.has(wt)) {
        matched++;
      } else if (wt.length >= 4) {
        const prefix = wt.slice(0, 4);
        if (candToks.some(ct => ct.length >= 4 && ct.startsWith(prefix))) {
          matched++;
        }
      }
    }
    if (matched === 0) return 0;
    return Math.max(15, Math.round((matched * 30) / wantToks.length));
  }

  function scoreRezkaTitleMatch(targetTitle, hitTitle, hitUrl) {
    const rawNorm = s => String(s || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, ' ').trim();
    const wantRaw = rawNorm(targetTitle);
    const wantPh = phoneticNorm(targetTitle);
    const slugText = extractUrlSlugText(hitUrl);
    const candidatesRaw = [rawNorm(hitTitle), rawNorm(slugText)].filter(Boolean);
    const candidatesPh = [phoneticNorm(hitTitle), phoneticNorm(slugText)].filter(Boolean);
    let best = 0;
    for (const c of candidatesRaw) {
      const sc = scoreNormalizedPair(wantRaw, c);
      if (sc > best) best = sc;
    }
    for (const c of candidatesPh) {
      const sc = scoreNormalizedPair(wantPh, c);
      if (sc > best) best = sc;
    }
    return best;
  }

  function pickBestRezkaMatch(hits, targetTitle, targetYear, targetType, targetGenres, opts) {
    if (!Array.isArray(hits) || hits.length === 0) return null;
    const queryHasYear = Boolean(opts && opts.queryHasYear);
    const wantYearNum = Number(targetYear) || extractYear(targetYear);
    const wantSeries = targetType === 'series';
    const wantMovie = targetType === 'movie';
    const normTitle = String(targetTitle || '').toLowerCase().replace(/[^a-z0-9а-яё]+/gi, ' ').trim();
    // Rezka files animation under "Cartoon" / "Anime", not "Film" / "Series".
    const genreText = (Array.isArray(targetGenres) ? targetGenres.join(' ') : String(targetGenres || '')).toLowerCase();
    const wantAnimated = /animation|anime|мульт|аниме/.test(genreText);

    let best = null;
    let bestScore = -1;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (!h) continue;
      if ((wantMovie && h.kind === 'Series') || (wantSeries && h.kind === 'Film')) continue;
      const hitYear = extractYear(h.meta || h.title || h.url);
      if (wantYearNum > 1900 && hitYear > 1900 && Math.abs(hitYear - wantYearNum) > 1) continue;

      const titleScore = scoreRezkaTitleMatch(targetTitle, h.title, h.url);
      if (queryHasYear && normTitle && titleScore <= 0) continue;

      let score = 0;
      const animatedHit = h.kind === 'Cartoon' || h.kind === 'Anime';
      if (wantYearNum > 1900 && hitYear > 1900) {
        score += (hitYear === wantYearNum) ? 50 : 25;
      }
      if (wantAnimated) {
        if (animatedHit) score += 35;
      } else {
        if (wantSeries && h.kind === 'Series') score += 35;
        if (!wantSeries && h.kind === 'Film') score += 20;
      }
      const hTitle = String(h.title || '').toLowerCase();
      const hNorm = hTitle.replace(/[^a-z0-9а-яё]+/gi, ' ').trim();
      if (normTitle && hNorm === normTitle) score += 10;
      score += titleScore;
      if (i === 0) score += 10;
      if (score > bestScore) {
        bestScore = score;
        best = h;
      }
    }
    return best;
  }

  function isRezkaPageMatchingTarget(target, page) {
    if (!target || !page) return true;
    const imdbRe = /^tt\d{6,10}$/i;
    const wantImdb = String(target.imdbId || '').trim();
    const gotImdb = String(page.imdbId || '').trim();
    if (imdbRe.test(wantImdb) && imdbRe.test(gotImdb)) {
      return wantImdb.toLowerCase() === gotImdb.toLowerCase();
    }
    const targetYear = Number(target.year) || extractYear(target.year);
    const pageYear = extractYear(page.meta || page.title);
    if (targetYear > 1900 && pageYear > 1900 && Math.abs(pageYear - targetYear) > 2) {
      return false;
    }
    const isLatinOnly = s => /[a-z]/i.test(s) && !/[а-яё]/i.test(s);
    const isCyrillic = s => /[а-яё]/i.test(s);
    const wantTitle = String(target.title || '').trim();
    const gotOrig = String(page.origTitle || '').trim();
    const gotTitle = String(page.title || '').trim();
    if (wantTitle && gotOrig && isLatinOnly(wantTitle) && isLatinOnly(gotOrig)) {
      if (scoreRezkaTitleMatch(wantTitle, gotOrig, '') > 0) return true;
      const meta = String(page.meta || '');
      if (!meta || /США|Великобритания|Канада|Австралия|Ирландия|Новая Зеландия|\bUSA\b|\bUK\b|United States|United Kingdom|Canada|Australia/i.test(meta)) {
        return false;
      }
    }
    if (wantTitle && gotTitle && isCyrillic(wantTitle) && isCyrillic(gotTitle)) {
      if (scoreRezkaTitleMatch(wantTitle, gotTitle, '') <= 0) return false;
    }
    return true;
  }

  function formatMoney(raw) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) return '';
    if (num >= 1e9) return '$' + (num / 1e9).toFixed(2).replace(/\.00$/, '') + 'B';
    if (num >= 1e6) return '$' + (num / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (num >= 1e3) return '$' + Math.round(num / 1e3) + 'K';
    return '$' + Math.round(num);
  }

  function buildMetaUrl(type, imdbId) {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return '';
    const t = type === 'series' ? 'series' : 'movie';
    return 'https://v3-cinemeta.strem.io/meta/' + t + '/' + imdbId + '.json';
  }

  function buildWikidataFinanceUrl(imdbId) {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return '';
    const sparql = 'SELECT (MAX(?b) AS ?budget) (MAX(?bo) AS ?boxOffice) WHERE { ?item wdt:P345 "' + imdbId + '". OPTIONAL { ?item wdt:P2130 ?b. } OPTIONAL { ?item wdt:P2142 ?bo. } }';
    return 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(sparql);
  }

  function buildYtsSuggestionsUrl(ytsId) {
    const id = Number(ytsId);
    if (!id || id <= 0) return '';
    return YTS_SUGGESTIONS_API + '?movie_id=' + id;
  }

  function buildYtsLookupByImdbUrl(imdbId) {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return '';
    return YTS_API + '?query_term=' + encodeURIComponent(imdbId) + '&limit=1';
  }

  function buildOpenSubtitlesUrl(type, imdbId, season, episode) {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return '';
    if (type === 'series' && season && episode) {
      return OPENSUBS_BASE + '/series/' + imdbId + ':' + encodeURIComponent(String(season)) + ':' + encodeURIComponent(String(episode)) + '.json';
    }
    return OPENSUBS_BASE + '/movie/' + imdbId + '.json';
  }

  const SUB_LANG_NAMES = {
    eng: 'English', en: 'English',
    rus: 'Русский', ru: 'Русский',
    tur: 'Türkçe', tr: 'Türkçe',
    aze: 'Azərbaycanca', az: 'Azərbaycanca',
    spa: 'Español', es: 'Español',
    fre: 'Français', fra: 'Français', fr: 'Français',
    ger: 'Deutsch', deu: 'Deutsch', de: 'Deutsch',
    ita: 'Italiano', it: 'Italiano',
    por: 'Português', pob: 'Português (BR)', pt: 'Português',
    ara: 'العربية', ar: 'العربية',
    ukr: 'Українська', uk: 'Українська',
    jpn: '日本語', kor: '한국어', zho: '中文', chi: '中文'
  };

  const SUB_LANG_PRIORITY = { eng: 1, en: 1, rus: 2, ru: 2, tur: 3, tr: 3, aze: 4, az: 4 };

  function parseOpenSubtitlesResponse(json) {
    if (!json || !Array.isArray(json.subtitles)) return [];
    const grouped = new Map();
    for (const s of json.subtitles) {
      if (!s || !s.url) continue;
      const code = String(s.lang || 'eng').toLowerCase();
      const list = grouped.get(code) || [];
      if (list.length >= 4) continue;
      list.push(s);
      grouped.set(code, list);
    }
    const entries = Array.from(grouped.entries()).sort((a, b) => {
      const pa = SUB_LANG_PRIORITY[a[0]] || 50;
      const pb = SUB_LANG_PRIORITY[b[0]] || 50;
      if (pa !== pb) return pa - pb;
      return a[0].localeCompare(b[0]);
    });
    const out = [];
    for (const [code, list] of entries) {
      const nice = SUB_LANG_NAMES[code] || code.toUpperCase();
      for (let i = 0; i < list.length; i++) {
        out.push({
          label: nice + ' (Online #' + (i + 1) + ')',
          url: String(list[i].url),
          lang: code.slice(0, 2),
          online: true
        });
      }
    }
    return out;
  }

  function buildImdbPersonSuggestUrl(name) {
    const clean = String(name || '').trim();
    if (!clean) return '';
    return 'https://v3.sg.media-imdb.com/suggestion/x/' + encodeURIComponent(clean) + '.json';
  }

  function extractPersonNmId(suggestJson, name) {
    if (!suggestJson || !Array.isArray(suggestJson.d)) return '';
    const lower = String(name || '').trim().toLowerCase();
    const exact = suggestJson.d.find(x => x && /^nm\d+$/i.test(String(x.id || '')) && String(x.l || '').toLowerCase() === lower);
    if (exact) return exact.id;
    const any = suggestJson.d.find(x => x && /^nm\d+$/i.test(String(x.id || '')));
    return any ? any.id : '';
  }

  function buildWikidataFilmographyUrl(nmId) {
    if (!nmId || !/^nm\d+$/i.test(nmId)) return '';
    const sparql = 'SELECT ?imdb ?title (YEAR(MIN(?d)) AS ?yr) (SAMPLE(?sl) AS ?pop) (MAX(?tv) AS ?isTv) WHERE { '
      + '?p wdt:P345 "' + nmId + '" . '
      + '?item wdt:P57|wdt:P161|wdt:P58 ?p . '
      + '?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb,"tt")) . '
      + '?item rdfs:label ?title . FILTER(LANG(?title)="en") . '
      + 'OPTIONAL { ?item wdt:P577 ?d } . '
      + 'OPTIONAL { ?item wikibase:sitelinks ?sl } . '
      + 'BIND(IF(EXISTS { ?item wdt:P31 wd:Q5398426 }, 1, 0) AS ?tv) '
      + '} GROUP BY ?imdb ?title ORDER BY DESC(?pop) DESC(?yr) LIMIT 30';
    return 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(sparql);
  }

  function parseWikidataFilmography(json) {
    if (!json || !json.results || !Array.isArray(json.results.bindings)) return [];
    const seen = new Set();
    const out = [];
    for (const row of json.results.bindings) {
      const imdbId = row.imdb && row.imdb.value ? String(row.imdb.value) : '';
      const title = row.title && row.title.value ? String(row.title.value) : '';
      if (!imdbId || !title || seen.has(imdbId)) continue;
      seen.add(imdbId);
      const yr = row.yr && row.yr.value ? Number(row.yr.value) : 0;
      const isTv = row.isTv && String(row.isTv.value) === '1';
      out.push({
        imdbId: imdbId,
        title: title,
        year: yr,
        yearText: yr > 0 ? String(yr) : '',
        rating: 0,
        ratingText: '',
        genres: [],
        type: isTv ? 'series' : 'movie',
        kind: isTv ? 'Series' : 'Movie',
        posterUrl: hdPosterUrl(imdbId, ''),
        fallbackPoster: '',
        backdropUrl: hdBackdropUrl(imdbId, ''),
        description: '',
        popularity: row.pop && row.pop.value ? Number(row.pop.value) : 0
      });
    }
    return out;
  }

  function parseSeriesEpisodes(meta) {
    const map = {};
    if (!meta || !Array.isArray(meta.videos)) return map;
    for (const v of meta.videos) {
      if (!v) continue;
      const s = Number(v.season);
      const e = Number(v.episode != null ? v.episode : v.number);
      if (!Number.isFinite(s) || !Number.isFinite(e) || s <= 0 || e <= 0) continue;
      const rawDate = v.released || v.firstAired || '';
      const ms = rawDate ? Date.parse(rawDate) : 0;
      map[s + ':' + e] = {
        season: s,
        episode: e,
        name: v.name || v.title || ('Episode ' + e),
        overview: v.overview || v.description || '',
        thumbnail: v.thumbnail || '',
        released: rawDate ? rawDate.slice(0, 10) : '',
        releasedMs: Number.isFinite(ms) ? ms : 0
      };
    }
    return map;
  }

  function getRecentEpisodes(meta, nowMs, daysBack) {
    const map = parseSeriesEpisodes(meta);
    const now = Number(nowMs) || Date.now();
    const windowMs = (Number(daysBack) || 35) * 24 * 60 * 60 * 1000;
    const minMs = now - windowMs;
    const maxMs = now + 24 * 60 * 60 * 1000;
    const list = [];
    for (const k of Object.keys(map)) {
      const ep = map[k];
      if (ep.releasedMs >= minMs && ep.releasedMs <= maxMs) {
        list.push(ep);
      }
    }
    list.sort((a, b) => b.releasedMs - a.releasedMs);
    return list;
  }

  function defaultPrefAudioForLang(lang) {
    return String(lang || '').toLowerCase() === 'ru' ? 'russian' : 'original';
  }

  function formatAudioTrackName(rawName, uiLang) {
    const ru = String(uiLang || '').toLowerCase() === 'ru';
    let s = String(rawName || '').replace(/\s+/g, ' ').trim();
    if (!s) return ru ? 'По умолчанию' : 'Default';
    s = s.replace(/\s*\((?:kinogo|hdrezka)\)\s*$/i, '').trim();
    if (/^default$/i.test(s)) return ru ? 'По умолчанию' : 'Default';

    const L = (enLabel, ruLabel) => (ru ? ruLabel : enLabel);
    const fmt = (langLabel, studio) => {
      const st = String(studio || '').trim();
      return st ? (langLabel + ' (' + st + ')') : langLabel;
    };

    // Original / English tracks
    if (/^(?:eng(?:\.|lish)?[\s._-]*)?orig(?:inal)?(?:\s*\(\+?субтитр[ыа]?\))?$/i.test(s) || /^english$/i.test(s)) {
      const isEng = /^eng/i.test(s);
      const hasSub = /субтитр|sub/i.test(s);
      if (isEng) return fmt(L('English', 'Английский'), L('Original', 'Оригинал'));
      return hasSub ? fmt(L('Original', 'Оригинал'), L('Subtitles', 'Субтитры')) : L('Original', 'Оригинал');
    }
    if (/^оригинал(?:\s*\(\+?субтитр[ыа]?\))?$/i.test(s)) {
      const hasSub = /субтитр/i.test(s);
      return hasSub ? fmt(L('Original', 'Оригинал'), L('Subtitles', 'Субтитры')) : L('Original', 'Оригинал');
    }
    if (/^субтитр[ыа]?$/i.test(s)) {
      return fmt(L('Original', 'Оригинал'), L('Subtitles', 'Субтитры'));
    }

    // Explicit non-Russian language prefixes / markers (handles both standalone "French" and "French (Studio)")
    const langRules = [
      { re: /^(?:eng(?:\.|lish)?|английск(?:ий|ая)?|англ\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'English', ru: 'Английский' },
      { re: /^(?:ukr(?:\.|ainian)?|украинск(?:ий|ая)?|укр\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Ukrainian', ru: 'Украинский' },
      { re: /^(?:fr(?:\.|ench)?|французск(?:ий|ая)?|фр\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'French', ru: 'Французский' },
      { re: /^(?:de(?:\.|utsch)?|ger(?:\.|man)?|немецк(?:ий|ая)?|нем\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'German', ru: 'Немецкий' },
      { re: /^(?:es(?:\.|panol)?|spa(?:\.|nish)?|испанск(?:ий|ая)?|исп\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Spanish', ru: 'Испанский' },
      { re: /^(?:it(?:\.|alian)?|итальянск(?:ий|ая)?|ит\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Italian', ru: 'Итальянский' },
      { re: /^(?:ja(?:\.|p)?|jp(?:\.|n)?|japanese|японск(?:ий|ая)?|яп\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Japanese', ru: 'Японский' },
      { re: /^(?:ko(?:\.|r)?|korean|корейск(?:ий|ая)?|кор\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Korean', ru: 'Корейский' },
      { re: /^(?:tr(?:\.|k)?|turkish|турецк(?:ий|ая)?|тур\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Turkish', ru: 'Турецкий' },
      { re: /^(?:az(?:\.|e)?|azerbaijani|азербайджанск(?:ий|ая)?|азерб\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Azerbaijani', ru: 'Азербайджанский' },
      { re: /^(?:kz|kaz(?:\.|akh)?|казахск(?:ий|ая)?|каз\.?)(?:$|[\s._:-]+(.*)$)/i, en: 'Kazakh', ru: 'Казахский' }
    ];
    for (const rule of langRules) {
      const m = s.match(rule.re);
      if (m) {
        let rest = String(m[1] || '').replace(/^[\s\-–—.:/]+/, '').trim();
        if (/^orig(?:inal)?$/i.test(rest) || /^оригинал$/i.test(rest)) rest = L('Original', 'Оригинал');
        else if (/^дубляж$|^дублированный$|^dub$/i.test(rest)) rest = L('Dub', 'Дубляж');
        return fmt(L(rule.en, rule.ru), rest);
      }
    }

    // Russian tracks (default language for HDRezka / KinoGo dubs & voiceovers)
    const ruLang = L('Russian', 'Русский');
    let body = s.replace(/^(?:rus(?:\.|sian)?|русск(?:ий|ая)?|рус\.?)[\s._:-]+/i, '').trim() || s;

    // "Дубляж (Пифагор)" or "Дубляж [Мосфильм]" -> Russian (Пифагор)
    const dubParen = body.match(/^(?:полный\s+)?дубляж\s*[\(\[]\s*([^)\]]+?)\s*[\)\]]$/i);
    if (dubParen && dubParen[1]) {
      return fmt(ruLang, dubParen[1].trim());
    }
    if (/^(?:полный\s+)?дубляж$|^дублированный$|^dub$/i.test(body)) {
      return fmt(ruLang, L('Dub', 'Дубляж'));
    }
    const authParen = body.match(/^авторский\s*[\(\[]\s*([^)\]]+?)\s*[\)\]]$/i);
    if (authParen && authParen[1]) {
      return fmt(ruLang, authParen[1].trim());
    }
    if (/^(?:профессиональный\s+)?многоголосый(?:\s+закадровый)?$|^mvo$/i.test(body)) {
      return fmt(ruLang, L('Multi-voice', 'Многоголосый'));
    }
    if (/^(?:профессиональный\s+)?двухголосый(?:\s+закадровый)?$|^dvo$/i.test(body)) {
      return fmt(ruLang, L('2-voice', 'Двухголосый'));
    }
    if (/^(?:профессиональный\s+|любительский\s+)?одноголосый(?:\s+закадровый)?$|^avo$/i.test(body)) {
      return fmt(ruLang, L('1-voice', 'Одноголосый'));
    }
    return fmt(ruLang, body);
  }

  const CAMRIP_AUDIO_RE = /\bcamrip\b|\bhdcam\b|\bhdts\b|\bts\b|telesync|экранк|телесинк|dragon money/i;
  const UNRELEASED_OR_CAM_BADGE_RE = /ожидании выхода|скоро|трейлер|анонс|camrip|\bhdcam\b|\bhdts\b|\bts\b|telesync|экранк|телесинк/i;

  function isCamripTranslator(tr) {
    if (!tr) return false;
    if (String(tr.camrip || '0') === '1') return true;
    return CAMRIP_AUDIO_RE.test(String(tr.name || ''));
  }

  function isAllCamripAudioNames(names) {
    if (!Array.isArray(names) || names.length === 0) return false;
    const real = names.map(n => String(n || '').trim()).filter(n => n && n.toLowerCase() !== 'delete');
    if (real.length === 0) return false;
    return real.every(n => CAMRIP_AUDIO_RE.test(n));
  }

  function isUnreleasedOrCamripBadge(badge) {
    return UNRELEASED_OR_CAM_BADGE_RE.test(String(badge || ''));
  }

  function classifyDatavexAvailability(html) {
    const raw = String(html || '');
    const mpIdx = raw.indexOf('makePlayer(');
    if (mpIdx < 0) return 'none';
    const block = raw.slice(mpIdx);
    if (/\bblocked\s*:\s*true\b/.test(block)) return 'none';
    if (/\bseasons\s*:\s*\[/.test(block)) return 'hd';
    const srcIdx = block.indexOf('source:');
    const srcBlock = srcIdx >= 0 ? block.slice(srcIdx) : block;
    if (!/\b(?:hls|dash)\s*:\s*"https?:/.test(srcBlock)) return 'none';
    const namesMatch = srcBlock.match(/\bnames\s*:\s*(\[[\s\S]*?\])/);
    if (namesMatch) {
      try {
        const names = JSON.parse(namesMatch[1]);
        if (isAllCamripAudioNames(names)) return 'camrip';
      } catch (_) {}
    }
    return 'hd';
  }

  function matchPreferredAudio(translators, pref) {
    if (!Array.isArray(translators) || translators.length === 0 || !pref || pref === 'default') return null;
    const freePool = translators.filter(t => !t.premium);
    const basePool = freePool.length > 0 ? freePool : translators;
    const cleanPool = basePool.filter(t => String(t.ads || '0') !== '1' && !isCamripTranslator(t));
    const pool = cleanPool.length > 0 ? cleanPool : basePool;
    if (pref === 'original') {
      return pool.find(t => /оригинал|original|\beng|англ|субтитр/i.test(t.name || ''))
        || basePool.find(t => /оригинал|original|\beng|англ|субтитр/i.test(t.name || ''))
        || null;
    }
    if (pref === 'russian') {
      const nonRuRe = /оригинал|original|\beng(?:\.|lish)?\b|англ|украин|\bukr|франц|french|немец|german|испан|spanish|итал|italian|япон|japanese|корей|korean|турец|turkish|казах|kazakh|субтитр/i;
      const ruPool = pool.filter(t => !nonRuRe.test(t.name || ''));
      const ruBasePool = basePool.filter(t => !nonRuRe.test(t.name || ''));
      return ruPool.find(t => /дубляж|hdrezka|lostfilm|кубик|пифагор|newstudio|rhs/i.test(t.name || ''))
        || ruPool[0]
        || ruBasePool[0]
        || null;
    }
    const lower = String(pref).toLowerCase();
    return pool.find(t => String(t.name || '').toLowerCase().includes(lower))
      || basePool.find(t => String(t.name || '').toLowerCase().includes(lower))
      || null;
  }

  function matchPreferredQuality(streams, pref) {
    if (!Array.isArray(streams) || streams.length === 0) return 0;
    const firstFree = streams.findIndex(s => !s.isPremium);
    const fallbackIdx = firstFree >= 0 ? firstFree : 0;
    if (!pref || pref === 'best') return fallbackIdx;
    const target = Number(pref) || 0;
    if (!target) return fallbackIdx;
    const exact = streams.findIndex(s => !s.isPremium && String(s.quality || '').includes(String(target)));
    if (exact >= 0) return exact;
    for (let i = 0; i < streams.length; i++) {
      if (streams[i].isPremium) continue;
      const m = String(streams[i].quality || '').match(/(\d{3,4})/);
      if (m && Number(m[1]) <= target) return i;
    }
    return fallbackIdx;
  }

  function matchPreferredSubtitle(subtitles, prefLang) {
    if (!Array.isArray(subtitles) || subtitles.length === 0 || !prefLang || prefLang === 'off') return -1;
    const code = String(prefLang).toLowerCase();
    return subtitles.findIndex(s => {
      const l = String(s.lang || '').toLowerCase();
      const lbl = String(s.label || '').toLowerCase();
      if (l === code || l.startsWith(code)) return true;
      if (code === 'en' && /english|анг/i.test(lbl)) return true;
      if (code === 'ru' && /рус|rus/i.test(lbl)) return true;
      if (code === 'tr' && /türk|turk|тур/i.test(lbl)) return true;
      if (code === 'az' && /azər|azer/i.test(lbl)) return true;
      return false;
    });
  }

  function buildTasteProfile(ratingsMap, watchedMap, watchlist, watchHistory, extraLookupItems) {
    const genreWeights = {};
    const decadeWeights = {};
    const lovedSeeds = [];
    const lookup = new Map();

    const normSimple = (s) => String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[’'`"«»]/g, '')
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ')
      .trim();

    const indexItem = (it) => {
      if (!it) return;
      if (it.imdbId && /^tt\d+$/i.test(it.imdbId)) {
        const k = it.imdbId.toLowerCase();
        const prev = lookup.get(k);
        if (!prev || (!prev.genres?.length && it.genres?.length)) lookup.set(k, it);
      }
      if (it.key && !lookup.has(it.key)) lookup.set(it.key, it);
      if (it.url && !lookup.has(it.url)) lookup.set(it.url, it);
      const nt = normSimple(it.title);
      if (nt && it.year) {
        const tk = nt + ':' + Number(it.year);
        if (!lookup.has(tk)) lookup.set(tk, it);
      }
    };

    for (const colKey of Object.keys(CURATED_COLLECTIONS)) {
      for (const it of CURATED_COLLECTIONS[colKey]) indexItem(it);
    }
    if (Array.isArray(extraLookupItems)) extraLookupItems.forEach(indexItem);
    if (Array.isArray(watchlist)) watchlist.forEach(indexItem);
    if (Array.isArray(watchHistory)) watchHistory.forEach(indexItem);

    const rawGenreWeights = {};
    const rawDecadeWeights = {};

    const addGenreWeight = (genres, weight) => {
      if (!Array.isArray(genres)) return;
      for (const g of genres) {
        const clean = String(g || '').trim();
        if (!clean) continue;
        rawGenreWeights[clean] = (rawGenreWeights[clean] || 0) + weight;
      }
    };

    let ratedCount = 0;
    const ratedKeys = new Set();
    if (ratingsMap && typeof ratingsMap === 'object') {
      for (const key of Object.keys(ratingsMap)) {
        const r = ratingsMap[key];
        if (!r || !r.score) continue;
        const score = Number(r.score) || 0;
        if (score <= 0) continue;
        ratedCount++;
        ratedKeys.add(key);

        const titleFallbackKey = (r.title && r.year) ? (normSimple(r.title) + ':' + Number(r.year)) : '';
        const meta = lookup.get(key) || (titleFallbackKey ? lookup.get(titleFallbackKey) : null) || {};
        const genres = (Array.isArray(r.genres) && r.genres.length) ? r.genres : (meta.genres || []);
        const year = Number(r.year || meta.year) || 0;
        const title = r.title || meta.title || '';
        const imdbId = r.imdbId || meta.imdbId || (/^tt\d+$/i.test(key) ? key : '');
        const ytsId = Number(r.ytsId || meta.ytsId) || 0;
        const type = r.type || meta.type || 'movie';

        let w = 0;
        if (score >= 9) w = 4.0;
        else if (score >= 7) w = 2.0;
        else if (score >= 5) w = 0.25;
        else w = -2.5;

        addGenreWeight(genres, w);
        if (score >= 7 && year >= 1950) {
          const dec = Math.floor(year / 10) * 10;
          rawDecadeWeights[dec] = (rawDecadeWeights[dec] || 0) + (score >= 9 ? 2 : 1);
        }
        if (score >= 8 && (imdbId || title)) {
          lovedSeeds.push({
            key,
            imdbId,
            ytsId,
            title,
            year,
            score,
            type,
            updatedAt: Number(r.updatedAt) || 0
          });
        }
      }
    }

    if (Array.isArray(watchlist)) {
      for (const item of watchlist) {
        const k = item && (item.imdbId ? item.imdbId.toLowerCase() : (item.key || item.url || ''));
        if (k && ratedKeys.has(k)) continue;
        addGenreWeight(item && item.genres, 0.7);
      }
    }

    if (Array.isArray(watchHistory)) {
      for (const item of watchHistory.slice(0, 25)) {
        const k = item && (item.imdbId ? item.imdbId.toLowerCase() : (item.mediaKey || item.pageUrl || ''));
        if (k && ratedKeys.has(k)) continue;
        const meta = k ? lookup.get(k) : null;
        addGenreWeight((item && item.genres) || (meta && meta.genres), 0.4);
      }
    }

    // Normalize genre & decade weights so large libraries (600+ ratings) stay balanced
    // with IMDb rating and direct seed similarity instead of dwarfing them.
    let maxPosGenre = 0;
    let maxNegGenre = 0;
    for (const g of Object.keys(rawGenreWeights)) {
      const val = rawGenreWeights[g];
      if (val > maxPosGenre) maxPosGenre = val;
      if (val < maxNegGenre) maxNegGenre = val;
    }
    for (const g of Object.keys(rawGenreWeights)) {
      const val = rawGenreWeights[g];
      if (val > 0 && maxPosGenre > 0) {
        genreWeights[g] = Number(((val / maxPosGenre) * 2.2).toFixed(3));
      } else if (val < 0 && maxNegGenre < 0) {
        genreWeights[g] = Number(((val / Math.abs(maxNegGenre)) * 2.5).toFixed(3));
      } else {
        genreWeights[g] = 0;
      }
    }

    let maxDec = 0;
    for (const d of Object.keys(rawDecadeWeights)) {
      if (rawDecadeWeights[d] > maxDec) maxDec = rawDecadeWeights[d];
    }
    for (const d of Object.keys(rawDecadeWeights)) {
      decadeWeights[d] = maxDec > 0 ? Number((rawDecadeWeights[d] / maxDec).toFixed(3)) : 0;
    }

    lovedSeeds.sort((a, b) => (b.score - a.score) || (b.updatedAt - a.updatedAt));
    const topGenres = Object.keys(genreWeights)
      .filter(g => genreWeights[g] > 0)
      .sort((a, b) => genreWeights[b] - genreWeights[a])
      .slice(0, 4);

    const hasSignal = ratedCount > 0 || topGenres.length > 0;
    return {
      hasSignal,
      ratedCount,
      topGenres,
      lovedSeeds: lovedSeeds.slice(0, 12),
      genreWeights,
      decadeWeights
    };
  }

  function scoreRecommendations(candidates, profile, excludeKeysSet, excludeTitleYearsSet) {
    if (!Array.isArray(candidates) || !profile || !profile.hasSignal) return [];
    const seen = new Set();
    const scored = [];
    const exclude = excludeKeysSet instanceof Set ? excludeKeysSet : new Set();
    const excludeTitles = excludeTitleYearsSet instanceof Set ? excludeTitleYearsSet : null;
    // Entries may be typed ("movie|fargo:1996"); then only the same type is excluded.
    let typedExcludes = false;
    if (excludeTitles) {
      for (const k of excludeTitles) {
        if (String(k).includes('|')) { typedExcludes = true; break; }
      }
    }

    const normSimple = (s) => String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[’'`"«»]/g, '')
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, ' ')
      .trim();

    for (const raw of candidates) {
      if (!raw || !raw.title) continue;
      const imdbKey = raw.imdbId && /^tt\d+$/i.test(raw.imdbId) ? raw.imdbId.toLowerCase() : '';
      const yr = Number(raw.year) || 0;
      const nt = normSimple(raw.title);
      const titleYearKey = nt ? (nt + ':' + yr) : '';
      const dedupeKey = imdbKey || titleYearKey || (String(raw.title).toLowerCase() + ':' + (raw.year || ''));
      if (seen.has(dedupeKey)) continue;
      if ((imdbKey && exclude.has(imdbKey)) || (raw.url && exclude.has(raw.url)) || exclude.has(dedupeKey)) continue;
      if (excludeTitles && nt) {
        const pre = typedExcludes ? ((raw.type === 'series' ? 'series' : 'movie') + '|') : '';
        const k = pre + nt;
        if ((yr > 0 && (excludeTitles.has(k + ':' + yr) || excludeTitles.has(k + ':' + (yr - 1)) || excludeTitles.has(k + ':' + (yr + 1))))
          || excludeTitles.has(k)) {
          continue;
        }
      }
      seen.add(dedupeKey);

      const rating = Number(raw.rating) || 0;
      // Strict quality gate: never recommend sub-6.5 junk (7.0+ preferred below)
      if (rating < 6.5) continue;

      let score = (rating - 6.0) * 1.6;
      if (raw._fromSeed && rating >= 7.2) {
        score += raw._fromSeed.score >= 9 ? 1.2 : 0.8;
      }
      const matchedGenres = [];
      let genreSum = 0;
      if (Array.isArray(raw.genres)) {
        for (const g of raw.genres) {
          const gw = profile.genreWeights[g] || 0;
          genreSum += gw;
          if (gw > 0) matchedGenres.push(g);
        }
      }
      score += Math.max(-3.5, Math.min(3.2, genreSum));
      if (yr >= 1950) {
        const dec = Math.floor(yr / 10) * 10;
        const dw = Number(profile.decadeWeights[dec]) || 0;
        if (dw > 0) score += dw * 0.6;
      }
      const pop = Number(raw.popularity) || 0;
      if (pop > 0) {
        score += Math.min(0.6, Math.log10(pop + 1) * 0.12);
      }

      if (score < 1.0) continue;
      const copy = Object.assign({}, raw, {
        _recScore: score,
        _recGenres: matchedGenres.slice(0, 2)
      });
      scored.push(copy);
    }

    // Prefer 7.0+ IMDb titles whenever enough high-quality matches exist
    const highQuality = scored.filter(x => (Number(x.rating) || 0) >= 7.0);
    const pool = highQuality.length >= 12 ? highQuality : scored;
    pool.sort((a, b) => (b._recScore - a._recScore) || ((b.rating || 0) - (a.rating || 0)));
    return pool;
  }

  // ---- v6.0.0: runtime filter, franchise order, directors you love, fresh seeds, rating stats ----

  const RUNTIMES = [
    { value: '', label: 'Any length' },
    { value: 'short', label: 'Under 100 min' },
    { value: 'mid', label: '100-120 min' },
    { value: 'long', label: 'Over 2 hours' }
  ];

  // "142 min", "2h 22m", 142 -> minutes (0 when unknown)
  function parseRuntimeMinutes(raw) {
    if (typeof raw === 'number') return raw > 0 ? Math.round(raw) : 0;
    const str = String(raw || '').toLowerCase();
    if (!str) return 0;
    const hm = str.match(/(\d+)\s*h(?:ours?)?\s*(\d+)?/);
    if (hm) return Number(hm[1]) * 60 + (Number(hm[2]) || 0);
    const m = str.match(/(\d+)/);
    return m ? Number(m[1]) : 0;
  }

  // Titles with unknown length never match a length filter.
  function matchesRuntimeFilter(minutes, filterVal) {
    const m = Number(minutes) || 0;
    if (!filterVal) return true;
    if (m <= 0) return false;
    if (filterVal === 'short') return m < 100;
    if (filterVal === 'mid') return m >= 100 && m < 120;
    if (filterVal === 'long') return m >= 120;
    return true;
  }

  function sparqlUrl(query) {
    return 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query);
  }

  // Other films of the same series (Wikidata "part of the series", P179), oldest first.
  function buildWikidataFranchiseUrl(imdbId) {
    if (!imdbId || !/^tt\d+$/i.test(imdbId)) return '';
    return sparqlUrl('SELECT ?imdb ?title (YEAR(MIN(?d)) AS ?yr) WHERE { '
      + '?me wdt:P345 "' + imdbId + '" . ?me wdt:P179 ?series . '
      + '?item wdt:P179 ?series . ?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb,"tt")) . '
      + '?item rdfs:label ?title . FILTER(LANG(?title)="en") . '
      + 'OPTIONAL { ?item wdt:P577 ?d } '
      + '} GROUP BY ?imdb ?title LIMIT 25');
  }

  function parseWikidataFranchise(json, selfImdbId) {
    const rows = json && json.results && Array.isArray(json.results.bindings) ? json.results.bindings : [];
    const seen = new Set();
    const out = [];
    for (const row of rows) {
      const imdbId = row.imdb && row.imdb.value ? String(row.imdb.value) : '';
      const title = row.title && row.title.value ? String(row.title.value) : '';
      if (!imdbId || !title || seen.has(imdbId)) continue;
      seen.add(imdbId);
      const yr = row.yr && row.yr.value ? Number(row.yr.value) : 0;
      out.push({
        imdbId, title, year: yr, yearText: yr ? String(yr) : '', rating: 0, ratingText: '', genres: [],
        type: 'movie', kind: 'Movie', posterUrl: hdPosterUrl(imdbId, ''), fallbackPoster: '',
        backdropUrl: hdBackdropUrl(imdbId, ''), description: '', popularity: 0,
        isSelf: Boolean(selfImdbId && imdbId.toLowerCase() === String(selfImdbId).toLowerCase())
      });
    }
    out.sort((a, b) => (a.year || 9999) - (b.year || 9999));
    // A "franchise" of one is just the movie itself.
    return out.length >= 2 ? out : [];
  }

  // Feature films by the directors of the given (loved) titles.
  function buildWikidataDirectorsUrl(imdbIds) {
    const ids = (Array.isArray(imdbIds) ? imdbIds : []).filter(x => /^tt\d+$/i.test(x)).slice(0, 60);
    if (!ids.length) return '';
    const values = ids.map(x => '"' + x + '"').join(' ');
    return sparqlUrl('SELECT ?imdb ?title (SAMPLE(?dn) AS ?dirName) (YEAR(MIN(?d)) AS ?yr) (SAMPLE(?sl) AS ?pop) WHERE { '
      + 'VALUES ?seed { ' + values + ' } ?seedItem wdt:P345 ?seed . ?seedItem wdt:P57 ?dir . '
      + '?item wdt:P57 ?dir . ?item wdt:P31 wd:Q11424 . ?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb,"tt")) . '
      + '?item rdfs:label ?title . FILTER(LANG(?title)="en") . '
      + '?dir rdfs:label ?dn . FILTER(LANG(?dn)="en") . '
      + 'OPTIONAL { ?item wdt:P577 ?d } OPTIONAL { ?item wikibase:sitelinks ?sl } '
      + '} GROUP BY ?imdb ?title ORDER BY DESC(?pop) LIMIT 150');
  }

  function parseWikidataDirectorFilms(json) {
    const rows = json && json.results && Array.isArray(json.results.bindings) ? json.results.bindings : [];
    const seen = new Set();
    const out = [];
    for (const row of rows) {
      const imdbId = row.imdb && row.imdb.value ? String(row.imdb.value) : '';
      const title = row.title && row.title.value ? String(row.title.value) : '';
      if (!imdbId || !title || seen.has(imdbId)) continue;
      seen.add(imdbId);
      const yr = row.yr && row.yr.value ? Number(row.yr.value) : 0;
      out.push({
        imdbId, title, year: yr, yearText: yr ? String(yr) : '', rating: 0, ratingText: '', genres: [],
        type: 'movie', kind: 'Movie', posterUrl: hdPosterUrl(imdbId, ''), fallbackPoster: '',
        backdropUrl: hdBackdropUrl(imdbId, ''), description: '',
        director: row.dirName && row.dirName.value ? String(row.dirName.value) : '',
        popularity: row.pop && row.pop.value ? Number(row.pop.value) : 0
      });
    }
    return out;
  }

  // "Fresh Picks": a different handful of 8-10 star favourites each time instead of always the top 3.
  function pickRotatingSeeds(seeds, count, randomFn) {
    const pool = (Array.isArray(seeds) ? seeds : []).slice();
    const rnd = typeof randomFn === 'function' ? randomFn : Math.random;
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return pool.slice(0, Math.max(0, count));
  }

  function computeRatingStats(ratingsMap, nowYear) {
    const entries = Object.keys(ratingsMap || {}).map(k => Object.assign({ key: k }, ratingsMap[k]))
      .filter(r => r && Number(r.score) > 0);
    const byScore = {};
    const genreCount = {};
    let sum = 0;
    let thisYear = 0;
    const yr = Number(nowYear) || new Date().getFullYear();
    for (const r of entries) {
      const sc = Math.round(Number(r.score));
      byScore[sc] = (byScore[sc] || 0) + 1;
      sum += Number(r.score);
      for (const g of (Array.isArray(r.genres) ? r.genres : [])) genreCount[g] = (genreCount[g] || 0) + 1;
      const rated = String(r.ratedOn || '');
      if (rated.startsWith(String(yr))) thisYear++;
      else if (!rated && r.updatedAt && new Date(r.updatedAt).getFullYear() === yr) thisYear++;
    }
    const topGenres = Object.keys(genreCount).sort((a, b) => genreCount[b] - genreCount[a]).slice(0, 5)
      .map(g => ({ genre: g, count: genreCount[g] }));
    return {
      count: entries.length,
      average: entries.length ? Math.round((sum / entries.length) * 10) / 10 : 0,
      byScore,
      topGenres,
      ratedThisYear: thisYear,
      entries
    };
  }

  // ---- IMDb ratings go stale after a week. The user's own 1-10 ratings are never touched here. ----
  const IMDB_RATING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

  // True when `next` is a complete chart file with a later date than `current`.
  function isNewerImdbChart(next, current) {
    if (!next || !/^\d{4}-\d{2}-\d{2}$/.test(String(next.updated || ''))) return false;
    const full = (rows, n) => Array.isArray(rows) && rows.length === n
      && rows.every(r => Array.isArray(r) && /^tt\d+$/.test(String(r[0])) && r[1] && Number(r[3]) > 0);
    if (!full(next.top250Movies, 250) || !full(next.top250Tv, 250) || !full(next.bottom100Movies, 100)) return false;
    return next.updated > String((current && current.updated) || '');
  }

  // Titles in My List and playlists keep the IMDb rating of the day they were saved.
  function isSavedRatingOld(item, now) {
    const savedAt = Number(item && (item.savedAt || item.addedAt)) || 0;
    return savedAt > 0 && /^tt\d+$/i.test(String(item.imdbId || '')) && now - savedAt >= IMDB_RATING_MAX_AGE_MS;
  }

  // Poster ratings remembered on the device. After a week they are fetched again; `old` is shown only when that fails.
  function openImdbRatingCache(storage, now) {
    const key = 'mf_imdb_ratings_v1', sinceKey = 'mf_imdb_ratings_since';
    let map = {};
    try { map = JSON.parse(storage.getItem(key) || '{}') || {}; } catch (_) {}
    let since = 0;
    try { since = Number(storage.getItem(sinceKey)) || 0; } catch (_) {}
    if (since > 0 && since <= now && now - since < IMDB_RATING_MAX_AGE_MS) return { fresh: map, old: {} };
    try { storage.setItem(key, '{}'); storage.setItem(sinceKey, String(now)); } catch (_) {}
    return { fresh: {}, old: map };
  }

  return {
    TYPES,
    RUNTIMES,
    parseRuntimeMinutes,
    matchesRuntimeFilter,
    buildWikidataFranchiseUrl,
    parseWikidataFranchise,
    buildWikidataDirectorsUrl,
    parseWikidataDirectorFilms,
    pickRotatingSeeds,
    computeRatingStats,
    SORTS,
    RATINGS,
    GENRES,
    YEARS,
    CURATED_COLLECTIONS,
    KIDS_COLLECTION,
    isAllowedForKidsAge,
    filterKidsItems,
    hdPosterUrl,
    hdBackdropUrl,
    matchesYearFilter,
    normalizeYtsMovie,
    normalizeCinemetaItem,
    buildImdbSuggestUrl,
    resizeImdbImageUrl,
    normalizeImdbSuggestItem,
    isComicsItem,
    buildYtsUrl,
    buildCinemetaUrls,
    applyFiltersAndSort,
    pickBestRezkaMatch,
    isRezkaPageMatchingTarget,
    formatMoney,
    buildMetaUrl,
    buildWikidataFinanceUrl,
    buildYtsSuggestionsUrl,
    buildYtsLookupByImdbUrl,
    buildOpenSubtitlesUrl,
    parseOpenSubtitlesResponse,
    buildImdbPersonSuggestUrl,
    extractPersonNmId,
    buildWikidataFilmographyUrl,
    parseWikidataFilmography,
    parseSeriesEpisodes,
    getRecentEpisodes,
    defaultPrefAudioForLang,
    formatAudioTrackName,
    isCamripTranslator,
    isAllCamripAudioNames,
    isUnreleasedOrCamripBadge,
    classifyDatavexAvailability,
    matchPreferredAudio,
    matchPreferredQuality,
    matchPreferredSubtitle,
    buildTasteProfile,
    scoreRecommendations,
    IMDB_RATING_MAX_AGE_MS,
    isNewerImdbChart,
    isSavedRatingOld,
    openImdbRatingCache
  };
});
