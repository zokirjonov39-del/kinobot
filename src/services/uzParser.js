import axios from 'axios';
import * as cheerio from 'cheerio';
import { translateToUzbek } from './aiService.js';

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'uz,ru;q=0.9,en;q=0.8',
};

function resolveUrl(base, href) {
  if (!href) return null;
  if (href.startsWith('//')) return `https:${href}`;
  if (href.startsWith('http')) return href;
  try {
    return new URL(href, base).href;
  } catch {
    return null;
  }
}

async function extractPlayerFromPage(pageUrl) {
  const { data: html } = await axios.get(pageUrl, {
    timeout: 7000,
    headers: BROWSER_HEADERS,
  });
  const $ = cheerio.load(html);

  // a) Playerjs / file: .mp4 or .m3u8 in HTML or <script> tags
  const scriptContent = $('script')
    .map((_, el) => $(el).html() || '')
    .get()
    .join('\n');
  const combinedText = `${html}\n${scriptContent}`;
  const mediaMatches = combinedText.match(/https?:\/\/[^"'\s<>]+\.(?:mp4|m3u8)[^"'\s<>]*/gi);
  if (mediaMatches && mediaMatches.length > 0) {
    return { type: 'video', url: mediaMatches[0] };
  }

  // b) <video> / <source src="...">
  const videoSrc = $('video source[src]').attr('src') || $('video[src]').attr('src');
  if (videoSrc) {
    const resolved = resolveUrl(pageUrl, videoSrc);
    if (resolved) return { type: 'video', url: resolved };
  }

  // c) <iframe> src
  const iframeSrc = $('iframe[src]').attr('src') || $('iframe[data-src]').attr('data-src');
  if (iframeSrc && !iframeSrc.includes('youtube.com/embed') && !iframeSrc.includes('googletagmanager')) {
    const resolved = resolveUrl(pageUrl, iframeSrc);
    if (resolved) return { type: 'iframe', url: resolved };
  }

  return null;
}

async function tryUzmovi(query) {
  const searchUrl = `https://uzmovi.tv/search?q=${encodeURIComponent(query)}`;
  const { data: html } = await axios.get(searchUrl, {
    timeout: 7000,
    headers: BROWSER_HEADERS,
  });
  const $ = cheerio.load(html);
  const firstHref =
    $('.short-story a[href], .movie-item a[href], article a[href]').first().attr('href') ||
    $('a[href*="/tarjima-kinolar/"], a[href*="/film/"]').first().attr('href');

  const movieUrl = resolveUrl('https://uzmovi.tv', firstHref);
  if (!movieUrl) return null;

  const player = await extractPlayerFromPage(movieUrl);
  return player ? { found: true, ...player, sourceUrl: movieUrl } : null;
}

async function tryAsilmedia(query, year = '') {
  const searchUrl = `https://asilmedia.org/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`;
  const { data: html } = await axios.get(searchUrl, {
    timeout: 7000,
    headers: BROWSER_HEADERS,
  });
  const $ = cheerio.load(html);

  const candidates = [];
  $('a[href*=".html"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (/\d+-[a-z0-9-]+\.html/i.test(href)) {
      candidates.push({
        href,
        text: $(el).text() || '',
      });
    }
  });

  if (!candidates.length) return null;

  let chosen = candidates[0];
  if (year) {
    const yearMatch = candidates.find(
      (c) => c.href.includes(String(year)) || c.text.includes(String(year))
    );
    if (yearMatch) chosen = yearMatch;
  }

  const movieUrl = resolveUrl('https://asilmedia.org', chosen.href);
  if (!movieUrl) return null;

  const player = await extractPlayerFromPage(movieUrl);
  if (player) {
    return { found: true, ...player, moviePageUrl: movieUrl };
  }

  return { found: false, directMovieUrl: movieUrl };
}

/**
 * Search Uzbek movie sites (uzmovi.tv, asilmedia.org) for a playable video/iframe,
 * or return clean fallback search links if blocked/not found.
 * @param {string} title
 * @param {string} year
 */
export async function findUzbekPlayer(title, year = '') {
  const cleanTitle = String(title || '').trim();
  const uzTitle = cleanTitle ? await translateToUzbek(cleanTitle) : '';
  const query = uzTitle || cleanTitle;

  const fallbackLinks = [
    {
      name: "Uzmovi (O'zbekcha)",
      url: `https://uzmovi.tv/search?q=${encodeURIComponent(query)}`,
    },
    {
      name: "Asilmedia (O'zbekcha)",
      url: `https://asilmedia.org/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`,
    },
  ];

  if (!query) {
    return { found: false, fallbackLinks };
  }

  try {
    const asilRes = await tryAsilmedia(query, year);
    if (asilRes?.found) return asilRes;
    if (asilRes?.directMovieUrl) {
      return { found: false, directMovieUrl: asilRes.directMovieUrl, fallbackLinks };
    }
  } catch (err) {
    console.warn('Asilmedia parser skipped:', err.message);
  }

  try {
    const uzmoviRes = await tryUzmovi(query);
    if (uzmoviRes) return uzmoviRes;
  } catch (err) {
    console.warn('Uzmovi parser skipped:', err.message);
  }

  return { found: false, fallbackLinks };
}

