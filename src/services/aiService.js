import { GoogleGenAI, Type } from '@google/genai';
import axios from 'axios';

const MODEL_NAME = 'gemini-3.8-flash';
const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.8-flash-lite', 'gemini-2.5-flash-lite'];
const GEMINI_TIMEOUT_MS = 25000;

const uzTranslateCache = new Map();

const TRANSLATE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
};

async function translateViaMyMemory(text) {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=en|uz`;
  const { data } = await axios.get(url, { timeout: 6000, headers: TRANSLATE_HEADERS });
  return data?.responseData?.translatedText?.trim() || text;
}

/**
 * Fast, reliable Uzbek translation using Google Translate's free endpoint with MyMemory fallback & Map cache.
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function translateToUzbek(text) {
  if (!text || !String(text).trim()) return '';
  const key = String(text).trim();
  if (uzTranslateCache.has(key)) {
    return uzTranslateCache.get(key);
  }

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=uz&dt=t&q=${encodeURIComponent(key)}`;
    const { data } = await axios.get(url, { timeout: 5000, headers: TRANSLATE_HEADERS });
    const translated = Array.isArray(data?.[0])
      ? data[0].map((part) => part?.[0] || '').join('').trim()
      : '';

    const result = translated || key;
    uzTranslateCache.set(key, result);
    return result;
  } catch (error) {
    console.error('TRANSLATE ERROR (Google):', error?.message || error);
    try {
      const fallback = await translateViaMyMemory(key);
      uzTranslateCache.set(key, fallback);
      return fallback;
    } catch (mmError) {
      console.error('TRANSLATE ERROR (MyMemory):', mmError?.message || mmError);
      return key;
    }
  }
}

/**
 * Translate an array of movie titles in a SINGLE Google Translate request (joined by newline).
 * @param {string[]} textsArray
 * @returns {Promise<string[]>}
 */
export async function translateBatchToUzbek(textsArray = []) {
  if (!textsArray.length) return [];

  const results = new Array(textsArray.length);
  const uncachedIndices = [];
  const uncachedTexts = [];

  textsArray.forEach((raw, idx) => {
    const key = String(raw || '').trim();
    if (!key) {
      results[idx] = '';
    } else if (uzTranslateCache.has(key)) {
      results[idx] = uzTranslateCache.get(key);
    } else {
      uncachedIndices.push(idx);
      uncachedTexts.push(key);
    }
  });

  if (uncachedTexts.length === 0) {
    return results;
  }

  try {
    const joined = uncachedTexts.join('\n');
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=uz&dt=t&q=${encodeURIComponent(joined)}`;
    const { data } = await axios.get(url, { timeout: 6000, headers: TRANSLATE_HEADERS });
    const translatedFull = Array.isArray(data?.[0])
      ? data[0].map((part) => part?.[0] || '').join('')
      : joined;

    const lines = translatedFull.split('\n');
    uncachedIndices.forEach((origIdx, i) => {
      const origText = uncachedTexts[i];
      const translatedLine = (lines[i] || origText).trim();
      uzTranslateCache.set(origText, translatedLine);
      results[origIdx] = translatedLine;
    });
  } catch (error) {
    console.error('TRANSLATE BATCH ERROR (Google):', error?.message || error);
    const fallbacks = await Promise.all(
      uncachedTexts.map((t) => translateViaMyMemory(t).catch(() => t))
    );
    uncachedIndices.forEach((origIdx, i) => {
      uzTranslateCache.set(uncachedTexts[i], fallbacks[i]);
      results[origIdx] = fallbacks[i];
    });
  }

  return results;
}

function getAI() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment variables.');
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * Call Gemini generateContent with automatic fallback to lite models and retry on 503 (high demand) errors.
 * @param {GoogleGenAI} ai
 * @param {Object} params
 * @param {number} delayMs
 */
async function generateWithRetry(ai, params, delayMs = 2000) {
  let lastError;
  for (const model of FALLBACK_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Gemini API timeout (10s)')), GEMINI_TIMEOUT_MS)
        );
        return await Promise.race([
          ai.models.generateContent({ ...params, model }),
          timeoutPromise,
        ]);
      } catch (error) {
        lastError = error;
        const msg = String(error?.message || '');
        const is503 =
          error?.status === 503 ||
          msg.includes('503') ||
          msg.toLowerCase().includes('high demand') ||
          msg.toLowerCase().includes('unavailable');

        if (is503) {
          console.warn(`Gemini ${model} 503 (high demand). Attempt ${attempt}/2...`);
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, delayMs));
            continue;
          }
          // Move to next fallback model
          break;
        }
        throw error;
      }
    }
  }
  throw lastError;
}

/**
 * Fix spelling mistakes or translate Uzbek/Russian movie title into the exact English/original title.
 * @param {string} rawQuery
 * @returns {Promise<string>}
 */
export async function fixMovieQuery(rawQuery) {
  try {
    const ai = getAI();
    const response = await generateWithRetry(ai, {
      model: MODEL_NAME,
      contents: `The user is searching for a movie with the query: "${rawQuery}".
It may be in Uzbek, Russian, or English, and may contain typos or informal phrasing.
Return ONLY the most likely official English or original movie title (no year, no quotes, no explanation).`,
    });
    const cleaned = response.text?.trim();
    return cleaned || rawQuery;
  } catch (error) {
    console.error('Gemini fixMovieQuery error:', error.message);
    return rawQuery;
  }
}

/**
 * Translate an array of movie titles into natural Uzbek (Latin script) in a single Gemini API call.
 * @param {string[]} titles
 * @returns {Promise<string[]>}
 */
export async function translateTitlesBatch(titles = []) {
  if (!titles.length) return [];
  try {
    const ai = getAI();
    const response = await generateWithRetry(ai, {
      model: MODEL_NAME,
      contents: `Translate the following movie titles into natural Uzbek (Latin script), preserving well-known Uzbek titles (e.g., "Iron Man" -> "Temir odam", "The Hunger Games" -> "Ochlik o'yinlari").
Return ONLY a JSON array of strings in the exact same order and length as the input.

Titles: ${JSON.stringify(titles)}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
    });

    const parsed = JSON.parse(response.text || '[]');
    if (Array.isArray(parsed) && parsed.length === titles.length) {
      return parsed;
    }
    console.error('Gemini translateTitlesBatch length mismatch:', parsed);
    return titles;
  } catch (error) {
    console.error('Gemini translateTitlesBatch error:', error?.message || error);
    return titles;
  }
}

/**
 * Rewrite a TMDB plot into 2-3 gripping, spoiler-free Uzbek sentences.
 * @param {string} title
 * @param {string} overview
 * @param {string} genres
 * @returns {Promise<string>}
 */
export async function generateHookSynopsis(title, overview, genres) {
  if (!overview) {
    return '🎬 Ushbu film sizni birinchi daqiqadanoq o‘ziga tortadi. Hoziroq tomosha qiling!';
  }
  try {
    const ai = getAI();
    const response = await generateWithRetry(ai, {
      model: MODEL_NAME,
      contents: `Rewrite the following movie plot into 2-3 gripping, intriguing, spoiler-free sentences in natural, engaging Uzbek (Latin script). Make the reader immediately want to watch the movie. Do not use hashtags or markdown headers.

Movie: ${title}
Genres: ${genres}
Plot: ${overview}`,
    });
    return response.text?.trim() || overview;
  } catch (error) {
    console.error('Gemini generateHookSynopsis error:', error.message);
    return overview;
  }
}

/**
 * Fast movie identification:
 * 1. Try caption/description first (fastest).
 * 2. Fallback to thumbnail image if caption is inconclusive.
 * @param {string} caption
 * @param {string|null} thumbnailUrl
 * @returns {Promise<{title: string|null, year: number|null}>}
 */
export async function identifyMovieFast(caption = '', thumbnailUrl = null) {
  const ai = getAI();
  const jsonConfig = {
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, nullable: true },
        year: { type: Type.INTEGER, nullable: true },
      },
      required: ['title'],
    },
  };

  // Step 1: Try caption alone
  if (caption && caption.trim().length > 2) {
    try {
      const res = await generateWithRetry(ai, {
        model: MODEL_NAME,
        contents: `Extract the exact movie or TV series title and release year from this Instagram caption. If no movie is clearly mentioned, return null for title.
Caption: "${caption}"`,
        config: jsonConfig,
      });
      const parsed = JSON.parse(res.text || '{}');
      if (parsed.title) {
        return { title: parsed.title, year: parsed.year || null };
      }
    } catch (error) {
      console.error('Gemini caption identification error:', error.message);
    }
  }

  // Step 2: Fallback to thumbnail image
  if (thumbnailUrl) {
    try {
      const imgRes = await axios.get(thumbnailUrl, {
        responseType: 'arraybuffer',
        timeout: 5000,
      });
      const base64Image = Buffer.from(imgRes.data).toString('base64');
      const mimeType = imgRes.headers['content-type'] || 'image/jpeg';

      const res = await generateWithRetry(ai, {
        model: MODEL_NAME,
        contents: [
          {
            inlineData: {
              data: base64Image,
              mimeType,
            },
          },
          {
            text: `Identify the exact movie or TV series shown in this thumbnail image.
Caption context: "${caption || 'None'}"
Return the official English title and release year (or null if unknown).`,
          },
        ],
        config: jsonConfig,
      });

      const parsed = JSON.parse(res.text || '{}');
      if (parsed.title) {
        return {
          title: parsed.title,
          year: parsed.year || null,
        };
      }
    } catch (error) {
      console.error('Gemini thumbnail identification error:', error.message);
    }
  }

  // Step 3: Regex fallback if all Gemini models are busy/unavailable
  const regexTitle = extractMovieFromCaptionRegex(caption);
  if (regexTitle) {
    return { title: regexTitle, year: null };
  }

  return { title: null, year: null };
}

/**
 * Fallback: extract a probable movie title from quotes, brackets, or the first line of an Instagram caption.
 * @param {string} caption
 * @returns {string|null}
 */
function extractMovieFromCaptionRegex(caption = '') {
  if (!caption || !caption.trim()) return null;

  // 1. Check for text inside quotes or brackets: «...», "...", (...), [...]
  const bracketMatch = caption.match(/[«"(\[]([^»"\)\]\n]{2,60})[»")\]]/);
  if (bracketMatch?.[1]) {
    const candidate = bracketMatch[1].trim();
    if (!candidate.startsWith('#') && !candidate.startsWith('@') && !candidate.startsWith('http')) {
      return candidate;
    }
  }

  // 2. Fallback to the first non-empty line, stripped of hashtags, mentions, and URLs
  const firstLine = caption
    .split(/\r?\n/)
    .map((l) => l.replace(/https?:\/\/\S+|#\S+|@\S+/g, '').trim())
    .find((l) => l.length >= 2 && l.length <= 80);

  return firstLine || null;
}

