/* Community endpoints: rankings and personalised recommendations. */
const express = require('express');
const { db, allMovieRecords } = require('../db');
const { requireAuth } = require('./auth');
const RecEngine = require('../../public/js/shared/engine');

const router = express.Router();

router.get('/rankings', (req, res) => {
  const type = String(req.query.type || 'verdict');
  const userId = req.session && req.session.userId;

  if (type === 'mine') {
    if (!userId) return res.status(401).json({ error: 'Please sign in first.' });
    const rows = db.prepare(
      `SELECT m.slug, m.title, m.year, m.genres, m.poster_url, r.score
       FROM ratings r JOIN movies m ON m.id = r.movie_id
       WHERE r.user_id = ? ORDER BY r.score DESC, m.title`).all(userId);
    return res.json({ type: 'mine', rows: rows.map(r => ({
      slug: r.slug, title: r.title, year: r.year,
      genres: JSON.parse(r.genres), poster_url: r.poster_url || null, my_score: r.score
    }))});
  }

  if (type === 'refs') {
    const rows = db.prepare('SELECT * FROM movies ORDER BY mentions DESC, footprint_rank LIMIT 10').all();
    return res.json({ type: 'refs', rows: rows.map(m => ({
      slug: m.slug, title: m.title, year: m.year, genres: JSON.parse(m.genres),
      poster_url: m.poster_url || null, mentions: m.mentions, ref_pct: m.ref_pct,
      verdict: m.verdict_n ? { n: m.verdict_n, pct: m.verdict_pct } : null
    }))});
  }

  const rows = db.prepare(
    `SELECT * FROM movies WHERE verdict_n IS NOT NULL
     ORDER BY verdict_pct DESC, verdict_n DESC LIMIT 10`).all();
  res.json({ type: 'verdict', rows: rows.map(m => ({
    slug: m.slug, title: m.title, year: m.year, genres: JSON.parse(m.genres),
    poster_url: m.poster_url || null,
    verdict: { n: m.verdict_n, pct: m.verdict_pct }, mentions: m.mentions, ref_pct: m.ref_pct
  }))});
});

router.get('/recommendations', requireAuth, (req, res) => {
  const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 12));
  const userId = req.session.userId;
  // ratings keyed by slug for the shared engine
  const ratingsBySlug = {};
  for (const r of db.prepare(
    `SELECT r.score, m.slug FROM ratings r JOIN movies m ON m.id = r.movie_id
     WHERE r.user_id = ?`).all(userId)) {
    ratingsBySlug[r.slug] = r.score;
  }
  const movies = allMovieRecords();
  const result = RecEngine.recommend(movies, ratingsBySlug, limit);
  res.json({
    profile: {
      n: result.profile.n,
      avg: Math.round(result.profile.globalAvg * 10) / 10,
      genre_leaders: Object.entries(result.profile.g)
        .map(([g, v]) => ({ genre: g, avg: Math.round(v.sum / v.n * 10) / 10, n: v.n }))
        .sort((a, b) => b.avg - a.avg).slice(0, 4)
    },
    items: result.items.map(x => ({
      movie: x.movie, score: Math.round(x.score * 1000) / 1000, reasons: x.reasons
    }))
  });
});

module.exports = { router };
