/* Authentication: register / login / logout / me.
 * bcrypt password hashing + cookie sessions. A small in-memory limiter
 * throttles failed logins per account.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');

const router = express.Router();

const failedLogins = new Map(); // key -> {count, until}
const MAX_FAILS = 5, LOCK_MINUTES = 15;

function clean(str, max) {
  return String(str == null ? '' : str).trim().slice(0, max);
}

router.post('/register', (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const name = clean(req.body.name, 60);
  const password = String(req.body.password || '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (name.length < 2) return res.status(400).json({ error: 'Enter a display name.' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) return res.status(409).json({ error: 'That email is already registered.' });
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
    .run(email, name, hash);
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'Session error.' });
    req.session.userId = info.lastInsertRowid;
    res.json({ user: { id: info.lastInsertRowid, email, name } });
  });
});

router.post('/login', (req, res) => {
  const email = clean(req.body.email, 120).toLowerCase();
  const password = String(req.body.password || '');
  const key = email || 'anon';
  const rec = failedLogins.get(key);
  if (rec && rec.count >= MAX_FAILS && Date.now() < rec.until) {
    return res.status(429).json({ error: 'Too many failed attempts. Try again in a few minutes.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (user && bcrypt.compareSync(password, user.password_hash)) {
    failedLogins.delete(key);
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: 'Session error.' });
      req.session.userId = user.id;
      res.json({ user: { id: user.id, email: user.email, name: user.name } });
    });
    return;
  }
  const now = failedLogins.get(key) || { count: 0, until: 0 };
  now.count += 1;
  now.until = Date.now() + LOCK_MINUTES * 60 * 1000;
  failedLogins.set(key, now);
  res.status(401).json({ error: 'Email or password is incorrect.' });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

router.get('/me', (req, res) => {
  const id = req.session && req.session.userId;
  if (!id) return res.json({ user: null });
  const user = db.prepare('SELECT id, email, name, created_at FROM users WHERE id = ?').get(id);
  res.json({ user: user || null });
});

/* Own ratings + reviews for the account page. */
router.get('/profile', (req, res) => {
  const id = req.session && req.session.userId;
  if (!id) return res.status(401).json({ error: 'Please sign in first.' });
  const rows = db.prepare(
    `SELECT m.slug, m.title, m.year, r.score, rv.text, rv.sentiment, rv.sentiment_conf, rv.sentiment_source
     FROM ratings r
     JOIN movies m ON m.id = r.movie_id
     LEFT JOIN reviews rv ON rv.id = r.review_id
     WHERE r.user_id = ?
     ORDER BY r.updated_at DESC, r.created_at DESC`).all(id);
  const stats = rows.reduce((acc, r) => {
    acc.n++;
    acc.sum += r.score;
    if (r.text) acc.reviewed++;
    return acc;
  }, { n: 0, sum: 0, reviewed: 0 });
  stats.avg = stats.n ? Math.round(stats.sum / stats.n * 10) / 10 : 0;
  res.json({ stats, rows });
});

function requireAuth(req, res, next) {
  if (!(req.session && req.session.userId)) {
    return res.status(401).json({ error: 'Please sign in first.' });
  }
  next();
}

module.exports = { router, requireAuth };
