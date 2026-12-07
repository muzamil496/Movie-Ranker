/* MovieRanker — Express entry point.
 * Config (port, session secret, db path) comes from environment variables
 * via dotenv. See .env.example.
 */
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');

const auth = require('./routes/auth');
const movies = require('./routes/movies');
const reviews = require('./routes/reviews');
const community = require('./routes/community');
const evaluation = require('./routes/evaluation');

const app = express();
const PORT = parseInt(process.env.PORT, 10) || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));

app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    secure: process.env.NODE_ENV === 'production' && process.env.FORCE_SECURE_COOKIES === '1'
  }
  // note: MemoryStore is fine for a single-instance demo; a real deployment
  // would swap in connect-redis (see README "production notes").
}));

app.get('/api/health', (req, res) => res.json({ ok: true, name: 'movieranker' }));

app.use('/api/auth', auth.router);
app.use('/api', movies.router);
app.use('/api', reviews.router);
app.use('/api', community.router);
app.use('/api', evaluation.router);

app.use(express.static(path.join(__dirname, '..', 'public')));

// JSON 404 for unknown API paths, SPA fallback for the rest
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Unexpected server error.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log('MovieRanker listening on http://localhost:' + PORT);
  });
}

module.exports = { app };
