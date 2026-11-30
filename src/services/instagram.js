import youtubedl from 'yt-dlp-exec';

/**
 * Fetch Instagram Reel or Post metadata (caption & thumbnail URL) without downloading the full video.
 * @param {string} url
 * @returns {Promise<{caption: string, thumbnailUrl: string|null}>}
 */
export async function getInstagramMetadata(url) {
  try {
    const info = await youtubedl(url, {
      dumpSingleJson: true,
      noWarnings: true,
      noCheckCertificates: true,
      skipDownload: true,
    });

    return {
      caption: info?.description || info?.title || '',
      thumbnailUrl: info?.thumbnail || null,
    };
  } catch (error) {
    console.error('Instagram metadata error:', error.message);
    return { caption: '', thumbnailUrl: null };
  }
}
