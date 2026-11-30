import youtubedl from 'yt-dlp-exec';
import axios from 'axios';

/**
 * Extract og:title, meta description, and og:image from any web/social URL.
 * Falls back to yt-dlp-exec if HTML meta tags are unavailable.
 * @param {string} url
 * @returns {Promise<{caption: string, thumbnailUrl: string|null}>}
 */
export async function getSocialMediaMetadata(url) {
  let caption = '';
  let thumbnailUrl = null;

  // 1. Fast HTML meta / OpenGraph extraction
  try {
    const { data: html } = await axios.get(url, {
      timeout: 5000,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8',
      },
    });

    if (typeof html === 'string') {
      const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const metaDesc = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1];
      const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
      const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];

      caption = [ogTitle, ogDesc, metaDesc, titleTag].filter(Boolean).join(' | ').trim();
      if (ogImage) thumbnailUrl = ogImage;
    }
  } catch {
    // Ignore HTML fetch errors and fall back to yt-dlp
  }

  if (caption.length > 10) {
    return { caption, thumbnailUrl };
  }

  // 2. Fallback to yt-dlp-exec
  try {
    const info = await youtubedl(url, {
      dumpSingleJson: true,
      noWarnings: true,
      noCheckCertificates: true,
      skipDownload: true,
    });

    return {
      caption: info?.description || info?.title || caption || '',
      thumbnailUrl: info?.thumbnail || thumbnailUrl || null,
    };
  } catch (error) {
    console.error('Social metadata error:', error.message);
    return { caption, thumbnailUrl };
  }
}

export const getInstagramMetadata = getSocialMediaMetadata;
