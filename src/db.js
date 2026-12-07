/* SQLite connection and schema for MovieRanker.
 * DB_PATH comes from the environment (see .env.example) — never hardcode paths.
 */
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'movieranker.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS movies (
  id             INTEGER PRIMARY KEY,
  slug           TEXT UNIQUE NOT NULL,
  title          TEXT NOT NULL,
  year           INTEGER,
  genres         TEXT NOT NULL,        -- JSON array
  mentions       INTEGER NOT NULL DEFAULT 0,
  ref_pos        INTEGER NOT NULL DEFAULT 0,
  ref_neg        INTEGER NOT NULL DEFAULT 0,
  ref_pct        REAL NOT NULL DEFAULT 0,
  verdict_n      INTEGER,
  verdict_pct    REAL,
  footprint_rank INTEGER,
  poster_url     TEXT
);

CREATE TABLE IF NOT EXISTS reviews (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  movie_id         INTEGER NOT NULL REFERENCES movies(id),
  user_id          INTEGER REFERENCES users(id),   -- NULL = corpus review
  author           TEXT NOT NULL DEFAULT 'corpus',
  rating           INTEGER,                        -- 1-10, user reviews only
  text             TEXT NOT NULL,
  sentiment        TEXT NOT NULL,                  -- 'pos' | 'neg'
  sentiment_source TEXT NOT NULL DEFAULT 'dataset',-- 'dataset' | 'model'
  sentiment_conf   REAL,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews_movie ON reviews(movie_id);
CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews(user_id);

CREATE TABLE IF NOT EXISTS ratings (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  movie_id   INTEGER NOT NULL REFERENCES movies(id),
  score      INTEGER NOT NULL,             -- 1-10
  review_id  INTEGER REFERENCES reviews(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  PRIMARY KEY (user_id, movie_id)
);

CREATE TABLE IF NOT EXISTS sim (
  a   INTEGER NOT NULL REFERENCES movies(id),
  b   INTEGER NOT NULL REFERENCES movies(id),
  co  INTEGER NOT NULL,   -- reviews mentioning both
  jac REAL NOT NULL,      -- Jaccard similarity
  PRIMARY KEY (a, b)
);
`);

/* All movies as engine-friendly records (movie row + its sim neighbours),
 * in one pass over the two tables. */
function allMovieRecords() {
  const movies = db.prepare('SELECT * FROM movies ORDER BY footprint_rank').all();
  const simRows = db.prepare('SELECT a, b, co, jac FROM sim').all();
  const byId = {};
  for (const m of movies) {
    byId[m.id] = {
      slug: m.slug, title: m.title, year: m.year,
      genres: JSON.parse(m.genres), mentions: m.mentions,
      ref_pos: m.ref_pos, ref_neg: m.ref_neg, ref_pct: m.ref_pct,
      verdict: m.verdict_n ? { n: m.verdict_n, pct: m.verdict_pct } : null,
      rank: m.footprint_rank, poster_url: m.poster_url || null,
      sim: []
    };
  }
  for (const r of simRows) {
    if (byId[r.a] && byId[r.b]) {
      byId[r.a].sim.push([byId[r.b].slug, r.co, r.jac]);
    }
  }
  return movies.map(m => byId[m.id]);
}

module.exports = { db, DB_PATH, allMovieRecords };
