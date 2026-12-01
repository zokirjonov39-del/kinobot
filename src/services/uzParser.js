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

  const videoSrc =
    $('video source[src]').attr('src') ||
    $('video[src]').attr('src') ||
    html.match(/https?:\/\/[^\s"'<>]+\.(?:mp4|m3u8)(?:\?[^\s"'<>]*)?/i)?.[0];

  if (videoSrc) {
    const resolved = resolveUrl(pageUrl, videoSrc);
    if (resolved) return { type: 'video', url: resolved };
  }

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

async function tryAsilmedia(query) {
  const searchUrl = `https://asilmedia.org/index.php?do=search&subaction=search&story=${encodeURIComponent(query)}`;
  const { data: html } = await axios.get(searchUrl, {
    timeout: 7000,
    headers: BROWSER_HEADERS,
  });
  const $ = cheerio.load(html);
  const firstHref =
    $('.shortstory a[href], .movie-item a[href], article a[href]').first().attr('href') ||
    $('a[href$=".html"]').first().attr('href');

  const movieUrl = resolveUrl('https://asilmedia.org', firstHref);
  if (!movieUrl) return null;

  const player = await extractPlayerFromPage(movieUrl);
  return player ? { found: true, ...player, sourceUrl: movieUrl } : null;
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
    const uzmoviRes = await tryUzmovi(query);
    if (uzmoviRes) return uzmoviRes;
  } catch (err) {
    console.warn('Uzmovi parser skipped:', err.message);
  }

  try {
    const asilRes = await tryAsilmedia(query);
    if (asilRes) return asilRes;
  } catch (err) {
    console.warn('Asilmedia parser skipped:', err.message);
  }

  return { found: false, fallbackLinks };
}

