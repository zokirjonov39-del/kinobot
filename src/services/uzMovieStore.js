import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const UZ_MOVIES_FILE = path.join(DATA_DIR, 'uz_movies.json');

function loadUzMovies() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(UZ_MOVIES_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(UZ_MOVIES_FILE, 'utf-8');
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('uzMovieStore load error:', err.message);
    return [];
  }
}

function saveUzMovies(list) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(UZ_MOVIES_FILE, JSON.stringify(list, null, 2), 'utf-8');
  } catch (err) {
    console.error('uzMovieStore save error:', err.message);
  }
}

export function getAllUzMovies() {
  return loadUzMovies().sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt));
}

export function findUzMovieByTmdbId(tmdbId) {
  if (!tmdbId) return null;
  const list = loadUzMovies();
  return list.find((m) => String(m.tmdbId) === String(tmdbId)) || null;
}

/**
 * Upsert an Uzbek-dubbed movie by tmdbId or normalized title.
 * @param {Object} movieData
 * @returns {{movie: Object, updated: boolean}}
 */
export function upsertUzMovie(movieData) {
  const list = loadUzMovies();
  const normTitle = String(movieData.title || '').trim().toLowerCase();

  const existingIdx = list.findIndex(
    (m) =>
      (movieData.tmdbId && String(m.tmdbId) === String(movieData.tmdbId)) ||
      (normTitle && String(m.title || '').trim().toLowerCase() === normTitle)
  );

  if (existingIdx !== -1) {
    list[existingIdx].channelMessageId = movieData.channelMessageId;
    list[existingIdx].updatedAt = new Date().toISOString();
    saveUzMovies(list);
    return { movie: list[existingIdx], updated: true };
  }

  const newMovie = {
    ...movieData,
    addedAt: new Date().toISOString(),
  };
  list.push(newMovie);
  saveUzMovies(list);
  return { movie: newMovie, updated: false };
}

