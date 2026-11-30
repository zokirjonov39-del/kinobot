import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { Telegraf, Markup } from 'telegraf';
import {
  searchMovies,
  getMovieDetails,
  getTrendingMovies,
  getRandomTopMovie,
  getCatalogMovies,
} from './services/tmdb.js';
import {
  fixMovieQuery,
  generateHookSynopsis,
  identifyMovieFast,
  translateTitlesBatch,
} from './services/aiService.js';
import { getSocialMediaMetadata } from './services/instagram.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = (process.env.WEBAPP_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

if (!BOT_TOKEN) {
  console.error('❌ BOT_TOKEN is missing in .env');
  process.exit(1);
}

// ==========================================
// 1. Express.js Server (Mini App Player)
// ==========================================
const app = express();
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', app: 'Film Qidir UZ' });
});

app.get('/watch/:imdbId', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'player.html'));
});

app.get('/app', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'app.html'));
});

const synopsisCache = new Map();
const titleCache = new Map();

app.get('/api/movies', async (req, res) => {
  try {
    const { genre = 'all', query = '' } = req.query;
    const movies = await getCatalogMovies({ genre, query });

    const uncached = movies.filter((m) => !titleCache.has(String(m.id)));
    if (uncached.length > 0) {
      const translated = await translateTitlesBatch(uncached.map((m) => m.title));
      uncached.forEach((m, idx) => {
        if (translated[idx]) {
          titleCache.set(String(m.id), translated[idx]);
        }
      });
    }

    res.json({
      results: movies.map((m) => ({
        id: m.id,
        title: titleCache.get(String(m.id)) || m.title,
        year: m.release_date ? m.release_date.slice(0, 4) : 'N/A',
        rating: m.vote_average ? Number(m.vote_average).toFixed(1) : 'N/A',
        posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : null,
      })),
    });
  } catch (error) {
    console.error('/api/movies error:', error.message);
    res.status(500).json({ error: 'Failed to fetch movies' });
  }
});

app.get('/api/movie/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const details = await getMovieDetails(id);
    if (!details) {
      return res.status(404).json({ error: 'Movie not found' });
    }

    let uzTitle = titleCache.get(String(id));
    if (!uzTitle) {
      const [translated] = await translateTitlesBatch([details.title]);
      uzTitle = translated || details.title;
      titleCache.set(String(id), uzTitle);
    }

    let uzOverview = synopsisCache.get(String(id));
    if (!uzOverview) {
      uzOverview = await generateHookSynopsis(
        uzTitle,
        details.overview,
        details.genres
      );
      synopsisCache.set(String(id), uzOverview);
    }

    res.json({
      ...details,
      title: uzTitle,
      uzOverview,
    });
  } catch (error) {
    console.error('/api/movie/:id error:', error.message);
    res.status(500).json({ error: 'Failed to fetch movie details' });
  }
});

const server = app.listen(PORT, () => {
  console.log(`🚀 Express server running on port ${PORT}`);
});

// ==========================================
// 2. Telegraf Bot Setup
// ==========================================
const bot = new Telegraf(BOT_TOKEN);

const URL_REGEX = /https?:\/\/[^\s]+/i;

function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseTitleAndYear(rawTitle = '', fallbackYear = null) {
  const cleaned = String(rawTitle).trim();
  const match = cleaned.match(/^(.+?)[,\s(]+((?:19|20)\d{2})\)?$/);
  if (match) {
    return { query: match[1].trim(), year: match[2] };
  }
  return { query: cleaned.replace(/,\s*$/, '').trim(), year: fallbackYear ? String(fallbackYear) : null };
}

/**
 * Send the High-Retention Movie Card with HD Poster, Gemini Hook Synopsis, and Action Buttons.
 */
async function sendMovieCard(ctx, details, options = {}) {
  if (!details) {
    return ctx.reply('😔 Kechirasiz, film ma’lumotlarini yuklashda xatolik yuz berdi.');
  }

  let hookSynopsis = synopsisCache.get(String(details.tmdbId));
  if (!hookSynopsis) {
    hookSynopsis = await generateHookSynopsis(
      details.title,
      details.overview,
      details.genres
    );
    synopsisCache.set(String(details.tmdbId), hookSynopsis);
  }

  const caption = [
    `🎬 <b>${escapeHtml(details.title)}</b>`,
    `📅 <b>Yili:</b> ${escapeHtml(details.year)}  |  ⭐ <b>Reyting:</b> ${escapeHtml(details.rating)}`,
    `🎭 <b>Janri:</b> ${escapeHtml(details.genres)}`,
    '',
    `🔥 <i>${escapeHtml(hookSynopsis)}</i>`,
  ].join('\n');

  const watchId = details.imdbId || `tmdb_${details.tmdbId}`;
  const playerUrl = `${WEBAPP_URL}/watch/${encodeURIComponent(watchId)}?tmdb=${details.tmdbId}&title=${encodeURIComponent(details.title)}`;

  const buttons = [];
  buttons.push([Markup.button.webApp("▶️ Kinoni ko'rish (HD)", playerUrl)]);

  const secondRow = [];
  if (details.trailerUrl) {
    secondRow.push(Markup.button.url('🎬 Treyler', details.trailerUrl));
  }
  if (details.similar && details.similar.length > 0) {
    secondRow.push(Markup.button.callback("🔥 O'xshash kinolar", `similar_${details.tmdbId}`));
  }
  if (secondRow.length > 0) {
    buttons.push(secondRow);
  }

  if (options.instagramUrl) {
    buttons.push([Markup.button.url('📸 Instagram videoni ko‘rish', options.instagramUrl)]);
  }

  if (options.extraMovies && options.extraMovies.length > 0) {
    for (const m of options.extraMovies) {
      const year = m.release_date ? m.release_date.slice(0, 4) : 'N/A';
      const rating = m.vote_average ? Number(m.vote_average).toFixed(1) : 'N/A';
      buttons.push([Markup.button.callback(`🎬 ${m.title} (${year}) ⭐ ${rating}`, `movie_${m.id}`)]);
    }
  }

  const keyboard = Markup.inlineKeyboard(buttons);

  try {
    if (details.posterUrl) {
      await ctx.replyWithPhoto(details.posterUrl, {
        caption,
        parse_mode: 'HTML',
        ...keyboard,
      });
    } else {
      await ctx.reply(caption, {
        parse_mode: 'HTML',
        ...keyboard,
      });
    }
  } catch (error) {
    console.error('sendMovieCard error:', error.message);
    await ctx.reply(caption, { parse_mode: 'HTML', ...keyboard });
  }
}

// /start Command
bot.start(async (ctx) => {
  const welcomeText = [
    `👋 <b>Assalomu alaykum, ${escapeHtml(ctx.from?.first_name || 'do‘stim')}!</b>`,
    '',
    `🎬 <b>Film Qidir UZ</b> botiga xush kelibsiz!`,
    `Istalgan film nomini yozing (o‘zbek, rus yoki ingliz tilida) — men uni soniyalar ichida topib, HD formatda taqdim etaman.`,
    '',
    `📸 <i>Instagram Reels/Post havolasini yuborsangiz ham, videodagi filmni AI yordamida topib beraman!</i>`,
  ].join('\n');

  await ctx.reply(welcomeText, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard([
      [Markup.button.callback('🔥 Trenddagi kinolar', 'menu_trending')],
      [Markup.button.callback("🎲 Tasodifiy zo'r kino", 'menu_random')],
      [Markup.button.callback('📸 Instagramdan topish', 'menu_instagram')],
    ]),
  });
});

// Menu: Trending Movies
bot.action('menu_trending', async (ctx) => {
  await ctx.answerCbQuery('Yuklanmoqda...');
  const movies = await getTrendingMovies();
  if (!movies.length) {
    return ctx.reply('😔 Trenddagi kinolarni yuklab bo‘lmadi. Keyinroq urinib ko‘ring.');
  }

  const buttons = movies.map((m) => {
    const year = m.release_date ? m.release_date.slice(0, 4) : 'N/A';
    const rating = m.vote_average ? Number(m.vote_average).toFixed(1) : 'N/A';
    return [Markup.button.callback(`🎬 ${m.title} (${year}) ⭐ ${rating}`, `movie_${m.id}`)];
  });

  await ctx.reply('🔥 <b>Haftaning eng trenddagi kinolari:</b>', {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard(buttons),
  });
});

// Menu: Random Top Movie
bot.action('menu_random', async (ctx) => {
  await ctx.answerCbQuery('Zo‘r kino tanlanmoqda...');
  const details = await getRandomTopMovie();
  await sendMovieCard(ctx, details);
});

// Menu: Instagram Help
bot.action('menu_instagram', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(
    '📸 <b>Instagramdan kino topish:</b>\n\nMenga istalgan Instagram Reel yoki Post havolasini (link) yuboring. Men videoni tahlil qilib, qaysi film ekanini topib beraman!',
    { parse_mode: 'HTML' }
  );
});

// Select specific movie from inline list
bot.action(/^movie_(\d+)$/, async (ctx) => {
  const tmdbId = ctx.match[1];
  await ctx.answerCbQuery('Film yuklanmoqda...');
  const details = await getMovieDetails(tmdbId);
  await sendMovieCard(ctx, details);
});

// Show 3 Similar Movies
bot.action(/^similar_(\d+)$/, async (ctx) => {
  const tmdbId = ctx.match[1];
  await ctx.answerCbQuery("O'xshash kinolar qidirilmoqda...");
  const details = await getMovieDetails(tmdbId);
  if (!details || !details.similar.length) {
    return ctx.reply("😔 Afsuski, o'xshash kinolar topilmadi.");
  }

  const buttons = details.similar.map((m) => [
    Markup.button.callback(`🎬 ${m.title} (${m.year}) ⭐ ${m.rating}`, `movie_${m.id}`),
  ]);

  await ctx.reply(`🔥 <b>"${escapeHtml(details.title)}" filmiga o'xshash kinolar:</b>`, {
    parse_mode: 'HTML',
    ...Markup.inlineKeyboard(buttons),
  });
});

// Text Handler: Instagram Link OR Movie Name Search
bot.on('text', async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith('/')) return;

  // 1. Universal Social / Video Link Detection (Instagram, YouTube, TikTok, Facebook, X, etc.)
  const urlMatch = text.match(URL_REGEX);
  if (urlMatch) {
    const mediaUrl = urlMatch[0];
    const statusMsg = await ctx.reply('⏳ Havola tahlil qilinmoqda...');

    try {
      const socialData = await getSocialMediaMetadata(mediaUrl);
      const identified = await identifyMovieFast(socialData.caption, socialData.thumbnailUrl);

      if (!identified.title) {
        await ctx.telegram.editMessageText(
          ctx.chat.id,
          statusMsg.message_id,
          undefined,
          '😔 Havoladan film nomini aniqlab bo‘lmadi. Boshqa havola yoki film nomini yuborib ko‘ring.'
        );
        return;
      }

      const { query, year } = parseTitleAndYear(identified.title, identified.year);
      let results = await searchMovies(query, year);
      if (!results.length && year) {
        results = await searchMovies(query);
      }

      if (!results.length) {
        await ctx.telegram.editMessageText(
          ctx.chat.id,
          statusMsg.message_id,
          undefined,
          `🎬 Film aniqlandi: <b>${escapeHtml(query)}</b>, lekin TMDB bazasidan topilmadi.`,
          { parse_mode: 'HTML' }
        );
        return;
      }

      await ctx.telegram.deleteMessage(ctx.chat.id, statusMsg.message_id).catch(() => {});
      const details = await getMovieDetails(results[0].id);
      await sendMovieCard(ctx, details, { instagramUrl: mediaUrl });
    } catch (error) {
      console.error('Social link flow error:', error.message);
      await ctx.reply('😔 Havola tahlilida xatolik yuz berdi. Keyinroq urinib ko‘ring.');
    }
    return;
  }

  // 2. Movie Name Search (with Gemini typo/translation fallback)
  try {
    let results = await searchMovies(text);

    if (!results.length) {
      const fixedQuery = await fixMovieQuery(text);
      if (fixedQuery && fixedQuery.toLowerCase() !== text.toLowerCase()) {
        results = await searchMovies(fixedQuery);
      }
    }

    if (!results.length) {
      return ctx.reply(
        '😔 Bunday film topilmadi. Imloni tekshirib qayta yozing yoki inglizcha nomini kiriting.'
      );
    }

    const details = await getMovieDetails(results[0].id);
    const extraMovies = results.slice(1, 5);
    return sendMovieCard(ctx, details, { extraMovies });
  } catch (error) {
    console.error('Text search error:', error.message);
    await ctx.reply('😔 Qidiruvda xatolik yuz berdi. Qaytadan urinib ko‘ring.');
  }
});

// Launch Bot
bot.launch().then(() => {
  console.log('🤖 Film Qidir UZ bot is running!');
});

// Graceful Shutdown
function shutdown(signal) {
  console.log(`\n${signal} received. Shutting down gracefully...`);
  bot.stop(signal);
  server.close(() => {
    console.log('Express server closed.');
    process.exit(0);
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

