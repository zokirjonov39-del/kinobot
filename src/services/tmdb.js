import axios from 'axios';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const UZ_GENRE_NAMES = {
  Action: 'Jangari',
  'Science Fiction': 'Fantastika',
  Adventure: 'Sarguzasht',
  Horror: "Qo'rqinchli",
  Animation: 'Multfilm',
  Comedy: 'Komediya',
  Drama: 'Drama',
  Thriller: 'Triller',
  Crime: 'Jinoyat',
  Romance: 'Melodrama',
  Fantasy: 'Fentezi',
  Family: 'Oilaviy',
  Mystery: 'Sirli',
  Documentary: 'Hujjatli',
  War: 'Urush',
  History: 'Tarixiy',
  Western: 'Vestern',
  Music: 'Musiqiy',
};

function getTodayDate() {
  return new Date().toISOString().split('T')[0];
}
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';

const tmdbClient = axios.create({
  baseURL: TMDB_BASE_URL,
  timeout: 10000,
});

function getApiKey() {
  const key = process.env.TMDB_API_KEY;
  if (!key) {
    throw new Error('TMDB_API_KEY is not configured in environment variables.');
  }
  return key;
}

/**
 * Search movies on TMDB by title.
 * @param {string} query
 * @param {number|string|null} year
 * @returns {Promise<Array>}
 */
export async function searchMovies(query, year = null) {
  try {
    const params = {
      api_key: getApiKey(),
      query: query.trim(),
      include_adult: false,
      language: 'en-US',
    };
    if (year) {
      params.year = year;
    }
    const { data } = await tmdbClient.get('/search/movie', { params });
    return (data.results || []).filter((m) => m.title);
  } catch (error) {
    console.error('TMDB searchMovies error:', error.message);
    return [];
  }
}

/**
 * Fetch full movie details including external_ids (imdb_id), videos (trailers), and similar movies.
 * @param {number|string} tmdbId
 * @returns {Promise<Object|null>}
 */
export async function getMovieDetails(tmdbId) {
  try {
    const { data } = await tmdbClient.get(`/movie/${tmdbId}`, {
      params: {
        api_key: getApiKey(),
        append_to_response: 'external_ids,videos,similar',
        language: 'en-US',
      },
    });

    const imdbId = data.external_ids?.imdb_id || data.imdb_id || null;
    const posterUrl = data.poster_path ? `${TMDB_IMAGE_BASE}${data.poster_path}` : null;
    const year = data.release_date ? data.release_date.slice(0, 4) : 'N/A';
    const rating = data.vote_average ? Number(data.vote_average).toFixed(1) : 'N/A';
    const genres =
      (data.genres || [])
        .map((g) => UZ_GENRE_NAMES[g.name] || g.name)
        .slice(0, 3)
        .join(', ') || 'Kino';

    // Find best YouTube trailer
    const videos = data.videos?.results || [];
    const trailer =
      videos.find((v) => v.site === 'YouTube' && v.type === 'Trailer') ||
      videos.find((v) => v.site === 'YouTube');
    const trailerUrl = trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null;

    // Top 3 similar movies
    const similar = (data.similar?.results || []).slice(0, 3).map((m) => ({
      id: m.id,
      title: m.title,
      year: m.release_date ? m.release_date.slice(0, 4) : 'N/A',
      rating: m.vote_average ? Number(m.vote_average).toFixed(1) : 'N/A',
    }));

    return {
      tmdbId: data.id,
      imdbId,
      title: data.title,
      originalTitle: data.original_title,
      year,
      rating,
      genres,
      overview: data.overview || '',
      posterUrl,
      trailerUrl,
      similar,
    };
  } catch (error) {
    console.error('TMDB getMovieDetails error:', error.message);
    return null;
  }
}

/**
 * Fetch trending movies of the week.
 * @returns {Promise<Array>}
 */
export async function getTrendingMovies() {
  try {
    const { data } = await tmdbClient.get('/trending/movie/week', {
      params: {
        api_key: getApiKey(),
        language: 'en-US',
      },
    });
    return (data.results || []).slice(0, 5);
  } catch (error) {
    console.error('TMDB getTrendingMovies error:', error.message);
    return [];
  }
}

const GENRE_MAP = {
  horror: 27,
  multfilm: 16,
  jangari: 28,
  fantastika: 878,
  komediya: 35,
  drama: 18,
};

/**
 * Fetch movies for the Mini App catalog by search query, trending, genre, or popular.
 * @param {{genre?: string, query?: string}} opts
 * @returns {Promise<Array>}
 */
export async function getCatalogMovies({ genre = 'all', query = '' } = {}) {
  try {
    const today = getTodayDate();

    if (query && query.trim()) {
      const results = await searchMovies(query.trim());
      return results.filter((m) => m.release_date && m.release_date <= today);
    }

    const key = (genre || 'all').toLowerCase();
    if (key === 'trending') {
      const { data } = await tmdbClient.get('/trending/movie/week', {
        params: { api_key: getApiKey(), language: 'en-US' },
      });
      return (data.results || []).filter(
        (m) => m.release_date && m.release_date <= today && (m.vote_count || 0) >= 100
      );
    }

    const discoverParams = {
      api_key: getApiKey(),
      sort_by: 'popularity.desc',
      include_adult: false,
      'primary_release_date.lte': today,
      'vote_count.gte': 100,
      language: 'en-US',
    };

    if (GENRE_MAP[key]) {
      discoverParams.with_genres = GENRE_MAP[key];
    }

    const { data } = await tmdbClient.get('/discover/movie', {
      params: discoverParams,
    });
    return data.results || [];
  } catch (error) {
    console.error('TMDB getCatalogMovies error:', error.message);
    return [];
  }
}

/**
 * Fetch a random high-rated movie (rating >= 7.5).
 * @returns {Promise<Object|null>}
 */
export async function getRandomTopMovie() {
  try {
    const randomPage = Math.floor(Math.random() * 10) + 1;
    const { data } = await tmdbClient.get('/discover/movie', {
      params: {
        api_key: getApiKey(),
        sort_by: 'popularity.desc',
        'vote_average.gte': 7.5,
        'vote_count.gte': 500,
        include_adult: false,
        page: randomPage,
        language: 'en-US',
      },
    });
    const results = data.results || [];
    if (!results.length) return null;
    const pick = results[Math.floor(Math.random() * results.length)];
    return getMovieDetails(pick.id);
  } catch (error) {
    console.error('TMDB getRandomTopMovie error:', error.message);
    return null;
  }
}

