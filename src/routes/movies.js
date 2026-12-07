/* Movie listing and detail.
 * GET /api/movies — server-side search, genre filter, sorting, pagination.
 * GET /api/movies/:slug — detail with corpus + user reviews and neighbours.
 */
const express = require('express');
const { db } = require('../db');

const router = express.Router();

function publicMovie(m) {
  return {
    slug: m.slug, title: m.title, year: m.year,
    genres: JSON.parse(m.genres), mentions: m.mentions,
    ref_pos: m.ref_pos, ref_neg: m.ref_neg, ref_pct: m.ref_pct,
    verdict: m.verdict_n ? { n: m.verdict_n, pct: m.verdict_pct } : null,
    rank: m.footprint_rank, poster_url: m.poster_url || null
  };
}

router.get('/movies', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const genre = String(req.query.genre || '').trim();
  const sort = String(req.query.sort || 'refs');
  const limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 24));
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const userId = req.session && req.session.userId;

  let rows = db.prepare('SELECT * FROM movies').all();
  if (search) rows = rows.filter(m => m.title.toLowerCase().includes(search));
  if (genre) rows = rows.filter(m => JSON.parse(m.genres).includes(genre));

  const mine = userId
    ? db.prepare('SELECT movie_id, score FROM ratings WHERE user_id = ?').all(userId)
    : [];
  const mineMap = {};
  for (const r of mine) mineMap[r.movie_id] = r.score;

  const sorters = {
    refs: (a, b) => b.mentions - a.mentions || a.footprint_rank - b.footprint_rank,
    verdict: (a, b) => (b.verdict_pct || -1) - (a.verdict_pct || -1) || b.mentions - a.mentions,
    new: (a, b) => b.year - a.year,
    old: (a, b) => a.year - b.year,
    az: (a, b) => a.title.localeCompare(b.title),
    mine: (a, b) => (mineMap[b.id] || -1) - (mineMap[a.id] || -1) || b.mentions - a.mentions
  };
  rows.sort(sorters[sort] || sorters.refs);

  const total = rows.length;
  const items = rows.slice(offset, offset + limit).map(m => {
    const pub = publicMovie(m);
    if (mineMap[m.id]) pub.my_score = mineMap[m.id];
    return pub;
  });
  res.json({ total, count: items.length, offset, items });
});

router.get('/movies/:slug', (req, res) => {
  const m = db.prepare('SELECT * FROM movies WHERE slug = ?').get(req.params.slug);
  if (!m) return res.status(404).json({ error: 'Movie not found.' });
  const userId = req.session && req.session.userId;

  const corpus = db.prepare(
    `SELECT id, author, text, sentiment, sentiment_source, sentiment_conf
     FROM reviews WHERE movie_id = ? AND user_id IS NULL
     ORDER BY sentiment = 'neg', length(text) DESC LIMIT 7`).all(m.id)
    .map(r => ({
      id: r.id, author: r.author, text: r.text,
      sentiment: r.sentiment, source: r.sentiment_source, conf: r.sentiment_conf
    }));

  const userReviews = db.prepare(
    `SELECT r.id, r.author, r.rating, r.text, r.sentiment, r.sentiment_conf,
            r.sentiment_source, r.created_at, r.user_id
     FROM reviews r WHERE r.movie_id = ? AND r.user_id IS NOT NULL
     ORDER BY r.created_at DESC LIMIT 20`).all(m.id)
    .map(r => ({
      id: r.id, author: r.author, rating: r.rating, text: r.text,
      sentiment: r.sentiment, conf: r.sentiment_conf, source: r.sentiment_source,
      created_at: r.created_at, mine: userId ? r.user_id === userId : false
    }));

  const neighbours = db.prepare(
    `SELECT m2.slug, m2.title, m2.year, m2.poster_url, s.co, s.jac
     FROM sim s JOIN movies m2 ON m2.id = s.b
     WHERE s.a = ? ORDER BY s.jac DESC LIMIT 6`).all(m.id)
    .map(n => ({ slug: n.slug, title: n.title, year: n.year, poster_url: n.poster_url || null, co: n.co, jac: n.jac }));

  const my = userId
    ? db.prepare('SELECT score FROM ratings WHERE user_id = ? AND movie_id = ?').get(userId, m.id)
    : null;

  res.json({
    movie: Object.assign(publicMovie(m), { sim: neighbours }),
    corpus_reviews: corpus,
    user_reviews: userReviews,
    my_score: my ? my.score : null
  });
});

module.exports = { router, publicMovie };
