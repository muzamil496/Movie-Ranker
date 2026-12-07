/* Review submission — the AI feature entry point.
 * POST  /api/movies/:slug/reviews   rate 1-10 + optional text; the text is
 *                                  classified by the trained Naive Bayes
 *                                  model before it is stored.
 * PUT  /api/reviews/:id             edit own review (re-classified)
 * DELETE /api/reviews/:id           remove own review and rating
 */
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('./auth');
const { loadModel } = require('../model');
const NB = require('../../public/js/shared/nb');

const router = express.Router();

function classifyText(text) {
  const model = loadModel();
  if (!model) return null;
  const out = NB.classify(model, text);
  return {
    label: out.label,
    confidence: out.confidence,
    top: out.top
  };
}

router.post('/movies/:slug/reviews', requireAuth, (req, res) => {
  const m = db.prepare('SELECT * FROM movies WHERE slug = ?').get(req.params.slug);
  if (!m) return res.status(404).json({ error: 'Movie not found.' });
  const rating = parseInt(req.body.rating, 10);
  if (!(rating >= 1 && rating <= 10)) return res.status(400).json({ error: 'Rating must be 1-10.' });
  const text = String(req.body.text || '').trim().slice(0, 600);

  const user = db.prepare('SELECT id, name FROM users WHERE id = ?').get(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Please sign in first.' });

  let sentiment = rating >= 6 ? 'pos' : 'neg';      // fallback when no text
  let sentimentSource = 'rating-fallback';
  let conf = null;
  let top = null;
  if (text.length >= 3) {
    const c = classifyText(text);
    if (c) {
      sentiment = c.label;
      sentimentSource = 'model';
      conf = c.confidence;
      top = c.top;
    }
  }

  const existing = db.prepare(
    'SELECT id FROM reviews WHERE movie_id = ? AND user_id = ?').get(m.id, user.id);

  let reviewId;
  const insert = db.prepare(
    `INSERT INTO reviews (movie_id, user_id, author, rating, text, sentiment, sentiment_source, sentiment_conf)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const upsertRating = db.prepare(
    `INSERT INTO ratings (user_id, movie_id, score, review_id, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id, movie_id)
     DO UPDATE SET score = excluded.score, review_id = excluded.review_id, updated_at = datetime('now')`);
  const tx = db.transaction(() => {
    if (existing) {
      // clear the old rating's link before deleting the review it points to
      db.prepare('UPDATE ratings SET review_id = NULL WHERE review_id = ?').run(existing.id);
      db.prepare('DELETE FROM reviews WHERE id = ?').run(existing.id);
    }
    const info = insert.run(m.id, user.id, user.name, rating, text || '(no written review)',
      sentiment, sentimentSource, conf);
    reviewId = info.lastInsertRowid;
    upsertRating.run(user.id, m.id, rating, reviewId);
  });
  tx();

  res.json({
    review: {
      id: reviewId, author: user.name, rating, text, sentiment,
      conf, source: sentimentSource
    },
    classification: top ? { label: sentiment, confidence: conf, top: top } : null
  });
});

router.put('/reviews/:id', requireAuth, (req, res) => {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Review not found.' });
  if (r.user_id !== req.session.userId) return res.status(403).json({ error: 'That is not your review.' });
  const rating = parseInt(req.body.rating, 10);
  if (!(rating >= 1 && rating <= 10)) return res.status(400).json({ error: 'Rating must be 1-10.' });
  const text = String(req.body.text || '').trim().slice(0, 600);
  let sentiment = rating >= 6 ? 'pos' : 'neg';
  let source = 'rating-fallback', conf = null, top = null;
  if (text.length >= 3) {
    const c = classifyText(text);
    if (c) { sentiment = c.label; source = 'model'; conf = c.confidence; top = c.top; }
  }
  db.prepare(
    `UPDATE reviews SET rating = ?, text = ?, sentiment = ?, sentiment_source = ?, sentiment_conf = ?
     WHERE id = ?`).run(rating, text || '(no written review)', sentiment, source, conf, r.id);
  db.prepare(
    `UPDATE ratings SET score = ?, updated_at = datetime('now') WHERE review_id = ?`).run(rating, r.id);
  res.json({ review: { id: r.id, rating, text, sentiment, conf, source },
             classification: top ? { label: sentiment, confidence: conf, top: top } : null });
});

router.delete('/reviews/:id', requireAuth, (req, res) => {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Review not found.' });
  if (r.user_id !== req.session.userId) return res.status(403).json({ error: 'That is not your review.' });
  const tx = db.transaction(() => {
    // clear the rating first (ratings.review_id references reviews.id)
    db.prepare('DELETE FROM ratings WHERE user_id = ? AND movie_id = ?').run(r.user_id, r.movie_id);
    db.prepare('DELETE FROM reviews WHERE id = ?').run(r.id);
  });
  tx();
  res.json({ ok: true });
});

module.exports = { router, classifyText };
