/* Seed the MovieRanker database, train the sentiment model and produce the
 * evaluation artifacts.
 *
 *   node scripts/seed.js              # expects data/IMDB Dataset.csv
 *   node scripts/seed.js --download   # downloads the CSV from Kaggle first
 *
 * Outputs:
 *   data/movieranker.db               (SQLite: movies, reviews, users, ratings, sim)
 *   data/model.json                   (trained Naive Bayes model)
 *   data/evaluation.json              (sentiment + recommendation metrics)
 *   data/evaluation/test_set.csv      (5,000 held-out reviews with labels & predictions)
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const bcrypt = require('bcryptjs');

require('dotenv').config();
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'movieranker.db');
const { db } = require('../src/db');
const NB = require('../public/js/shared/nb');
const RecEngine = require('../public/js/shared/engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CATALOG = path.join(DATA_DIR, 'movieranker_data.json');
const POSTERS = path.join(DATA_DIR, 'posters', 'poster_map.json');
const CSV_PATH = path.join(DATA_DIR, 'IMDB Dataset.csv');
const KAGGLE_URL = 'https://www.kaggle.com/api/v1/datasets/download/lakshmi25npathi/imdb-dataset-of-50k-movie-reviews';

const TRAIN_SPLIT = 45000;   // of 50,000 — remaining 5,000 are the test set
const TEST_EVERY = 10;       // every 10th review goes to the test set (deterministic)

/* ---------- deterministic RNG for the synthetic evaluation users ---------- */
function makeRng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function readCsv() {
  // stateful CSV reader for the 2-column dataset (handles quoted fields with
  // embedded newlines/quotes; scans with indexOf+slice, no per-char strings)
  const text = fs.readFileSync(CSV_PATH, 'utf8');
  const rows = [];
  let i = 0;
  const n = text.length;
  function field() {
    if (text[i] === '"') {
      i++;
      let out = '';
      while (i < n) {
        const q = text.indexOf('"', i);
        if (q < 0) { out += text.slice(i); i = n; return out; }
        if (text[q + 1] === '"') { out += text.slice(i, q) + '"'; i = q + 2; continue; }
        out += text.slice(i, q);
        i = q + 1;
        return out;
      }
      return out;
    }
    const start = i;
    while (i < n && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') i++;
    return text.slice(start, i);
  }
  field(); field(); // header
  while (i < n) {
    while (i < n && (text[i] === '\n' || text[i] === '\r')) i++;
    if (i >= n) break;
    const review = field();
    if (i < n && text[i] === ',') i++;
    const senti = field();
    if (review) rows.push({ text: review, label: senti.trim() === 'positive' ? 'pos' : 'neg' });
  }
  return rows;
}

function main() {
  if (process.argv.includes('--download') && !fs.existsSync(CSV_PATH)) {
    console.log('Downloading dataset from Kaggle…');
    execSync(`curl -sL --max-time 300 -o "${path.join(DATA_DIR, 'imdb-dataset.zip')}" "${KAGGLE_URL}"`, { stdio: 'inherit' });
    execSync(`unzip -o "${path.join(DATA_DIR, 'imdb-dataset.zip')}" -d "${DATA_DIR}"`, { stdio: 'inherit' });
  }
  if (!fs.existsSync(CSV_PATH)) {
    console.error('Missing data/IMDB Dataset.csv — re-run with --download or place the file manually.');
    process.exit(1);
  }

  const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
  const posters = fs.existsSync(POSTERS) ? JSON.parse(fs.readFileSync(POSTERS, 'utf8')) : {};

  console.log('Rebuilding tables…');
  // delete children before parents (FK enforcement is on in this build)
  db.exec('DELETE FROM ratings; DELETE FROM reviews; DELETE FROM sim; DELETE FROM users; DELETE FROM movies;');
  db.exec("DELETE FROM sqlite_sequence WHERE name IN ('users','reviews');");

  /* ---------- movies + co-mention graph + corpus review excerpts ---------- */
  const insMovie = db.prepare(
    `INSERT INTO movies (slug, title, year, genres, mentions, ref_pos, ref_neg, ref_pct,
                         verdict_n, verdict_pct, footprint_rank, poster_url)
     VALUES (@slug, @title, @year, @genres, @mentions, @ref_pos, @ref_neg, @ref_pct,
             @verdict_n, @verdict_pct, @rank, @poster_url)`);
  const idBySlug = {};
  db.transaction(() => {
    for (const m of catalog.movies) {
      const info = insMovie.run({
        slug: m.slug, title: m.title, year: m.year,
        genres: JSON.stringify(m.genres), mentions: m.mentions,
        ref_pos: m.ref_pos, ref_neg: m.ref_neg, ref_pct: m.ref_pct,
        verdict_n: m.verdict ? m.verdict.n : null,
        verdict_pct: m.verdict ? m.verdict.pct : null,
        rank: m.rank, poster_url: posters[m.slug] || null
      });
      idBySlug[m.slug] = info.lastInsertRowid;
    }
  })();
  const insSim = db.prepare('INSERT OR IGNORE INTO sim (a, b, co, jac) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    for (const m of catalog.movies) {
      for (const [slug2, co, jac] of m.sim || []) {
        if (idBySlug[m.slug] && idBySlug[slug2]) insSim.run(idBySlug[m.slug], idBySlug[slug2], co, jac);
      }
    }
  })();

  const insReview = db.prepare(
    `INSERT INTO reviews (movie_id, user_id, author, text, sentiment, sentiment_source)
     VALUES (?, NULL, 'corpus', ?, ?, 'dataset')`);
  db.transaction(() => {
    for (const m of catalog.movies) {
      for (const r of m.reviews || []) {
        insReview.run(idBySlug[m.slug], r.t, r.s === 'positive' ? 'pos' : 'neg');
      }
    }
  })();
  console.log(`Movies: ${catalog.movies.length}; corpus excerpts: ${db.prepare('SELECT COUNT(*) c FROM reviews').get().c}`);

  /* ---------- train / test split + model ---------- */
  console.log('Reading the 50K CSV…');
  const rows = readCsv();
  console.log(`Reviews: ${rows.length} (${rows.filter(r => r.label === 'pos').length} pos / ${rows.filter(r => r.label === 'neg').length} neg)`);
  const train = [], test = [];
  rows.forEach((r, i) => { (i % TEST_EVERY === 0 ? test : train).push(r); });
  console.log(`Split: ${train.length} train / ${test.length} test (every ${TEST_EVERY}th review held out)`);

  console.log('Training Naive Bayes (unigrams + negation marking + negation bigrams, min count 5)…');
  const t0 = Date.now();
  const model = NB.train(train, { minCount: 5, alpha: 0.25 });
  console.log(`Trained in ${((Date.now() - t0) / 1000).toFixed(1)}s — vocab ${model.vocab.toLocaleString()} features`);
  fs.writeFileSync(path.join(DATA_DIR, 'model.json'), JSON.stringify(model));

  /* ---------- sentiment evaluation ---------- */
  console.log('Evaluating on the test set…');
  let tp = 0, tn = 0, fp = 0, fn = 0;
  const predictions = [];
  const failures = [];
  for (const r of test) {
    const out = NB.classify(model, r.text);
    const pred = out.label;
    if (pred === 'pos' && r.label === 'pos') tp++;
    else if (pred === 'neg' && r.label === 'neg') tn++;
    else if (pred === 'pos' && r.label === 'neg') fp++;
    else fn++;
    predictions.push({ text: r.text, true: r.label, pred, conf: out.confidence });
    if (pred !== r.label) failures.push({ text: r.text, true: r.label, pred, conf: out.confidence });
  }
  const acc = (tp + tn) / test.length;
  const prec = tp / (tp + fp || 1);
  const rec = tp / (tp + fn || 1);
  const f1 = 2 * prec * rec / (prec + rec || 1);
  failures.sort((a, b) => b.conf - a.conf);
  console.log(`Accuracy ${(acc * 100).toFixed(2)}% | Precision ${(prec * 100).toFixed(2)}% | Recall ${(rec * 100).toFixed(2)}% | F1 ${(f1 * 100).toFixed(2)}%`);

  fs.mkdirSync(path.join(DATA_DIR, 'evaluation'), { recursive: true });
  const csvOut = ['id,text,true_label,predicted_label,confidence,correct'];
  predictions.forEach((p, i) => {
    const t = '"' + p.text.replace(/"/g, '""') + '"';
    csvOut.push(`${i + 1},${t},${p.true},${p.pred},${p.conf},${p.true === p.pred}`);
  });
  fs.writeFileSync(path.join(DATA_DIR, 'evaluation', 'test_set.csv'), csvOut.join('\n'));
  console.log(`Test set written: data/evaluation/test_set.csv (${test.length} rows)`);

  /* ---------- recommendation evaluation (synthetic users from DB records) ---------- */
  console.log('Evaluating recommendations with 60 synthetic users (leave-one-out)…');
  const movieRows = db.prepare('SELECT * FROM movies').all();
  const moviesForEngine = movieRows.map(m => ({
    slug: m.slug, title: m.title, year: m.year, genres: JSON.parse(m.genres),
    mentions: m.mentions, ref_pos: m.ref_pos, ref_neg: m.ref_neg, ref_pct: m.ref_pct,
    verdict: m.verdict_n ? { n: m.verdict_n, pct: m.verdict_pct } : null,
    rank: m.footprint_rank, poster_url: m.poster_url || null,
    sim: db.prepare('SELECT b, co, jac FROM sim WHERE a = ?').all(m.id)
      .map(s => {
        const other = movieRows.find(x => x.id === s.b);
        return other ? [other.slug, s.co, s.jac] : null;
      }).filter(Boolean)
  }));
  const genrePool = [...new Set(movieRows.flatMap(m => JSON.parse(m.genres)))];
  const rng = makeRng(20260406);
  const recEval = { users: 0, liked: 0, hits: 0, mrr: 0, buried: 0, disliked: 0, example_rows: [] };
  for (let u = 0; u < 60; u++) {
    const g1 = genrePool[Math.floor(rng() * genrePool.length)];
    const g2 = genrePool[Math.floor(rng() * genrePool.length)];
    const ratings = {};
    const inGenre = moviesForEngine.filter(m => m.genres.includes(g1) || m.genres.includes(g2));
    const liked = inGenre.filter(m => m.verdict && m.verdict.pct >= 60).slice(0, 5 + Math.floor(rng() * 2));
    const disliked = moviesForEngine.filter(m => m.verdict && m.verdict.pct <= 40).slice(0, 2);
    for (const m of liked) ratings[m.slug] = 7 + Math.floor(rng() * 3);
    for (const m of disliked) if (!ratings[m.slug]) ratings[m.slug] = 2 + Math.floor(rng() * 3);
    if (Object.keys(ratings).length < 5) continue;
    recEval.users++;
    const loo = RecEngine.leaveOneOut(moviesForEngine, ratings);
    for (const row of loo) {
      if (row.score >= 7) {
        recEval.liked++;
        if (row.rank <= 10) recEval.hits++;
        recEval.mrr += 1 / row.rank;
        if (recEval.example_rows.length < 8) {
          recEval.example_rows.push({ slug: row.slug, score: row.score, rank: row.rank, of: row.of });
        }
      } else if (row.score <= 5) {
        recEval.disliked++;
        if (row.rank > row.of / 2) recEval.buried++;
      }
    }
  }
  const N = moviesForEngine.length;
  const recMetrics = {
    method: 'leave-one-out over 60 synthetic users built from the movies table (likes follow the corpus verdict pools)',
    users: recEval.users,
    liked_trials: recEval.liked,
    hit_at_10: Math.round(recEval.hits / recEval.liked * 1000) / 10,
    hit_at_10_random: Math.round(10 / N * 1000) / 10,
    mrr: Math.round(recEval.mrr / recEval.liked * 1000) / 1000,
    mrr_random: Math.round((Math.log(N) + 0.5772) / N * 1000) / 1000,
    buried_rate: recEval.disliked ? Math.round(recEval.buried / recEval.disliked * 1000) / 10 : null,
    candidates: N,
    example_rows: recEval.example_rows
  };
  console.log(`Recs: Hit@10 ${recMetrics.hit_at_10}% (random ${recMetrics.hit_at_10_random}%), MRR ${recMetrics.mrr}, buried ${recMetrics.buried_rate}%`);

  /* ---------- evaluation.json ---------- */
  const evaluation = {
    generated: new Date().toISOString(),
    dataset: {
      source: catalog.meta.source, source_url: catalog.meta.source_url,
      total_reviews: rows.length,
      train_size: train.length, test_size: test.length,
      split_rule: `every ${TEST_EVERY}th review held out for testing (deterministic)`
    },
    sentiment: {
      model: 'multinomial Naive Bayes (unigrams + negation marking, alpha 0.25)',
      accuracy: Math.round(acc * 10000) / 100,
      precision: Math.round(prec * 10000) / 100,
      recall: Math.round(rec * 10000) / 100,
      f1: Math.round(f1 * 10000) / 100,
      confusion: { tp, fp, tn, fn },
      failure_cases: failures.slice(0, 3).map(f => ({
        text: f.text.slice(0, 400), true_label: f.true, predicted: f.pred, confidence: f.conf
      }))
    },
    recommendations: recMetrics,
    movies_catalog: catalog.meta.movies
  };
  fs.writeFileSync(path.join(DATA_DIR, 'evaluation.json'), JSON.stringify(evaluation, null, 2));
  console.log('Wrote data/evaluation.json');

  /* ---------- demo users ---------- */
  const demoPassword = process.env.DEMO_PASSWORD || 'demo1234';
  const hash = bcrypt.hashSync(demoPassword, 10);
  const insUser = db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)');
  const demo = insUser.run('demo@movieranker.test', 'Demo', hash).lastInsertRowid;
  const alex = insUser.run('alex@movieranker.test', 'Alex', hash).lastInsertRowid;
  const sam = insUser.run('sam@movieranker.test', 'Sam', hash).lastInsertRowid;

  function addReviewedRating(userId, slug, score, text) {
    const movieId = idBySlug[slug];
    if (!movieId) return;
    let sentiment = score >= 6 ? 'pos' : 'neg', conf = null;
    if (text) {
      const c = NB.classify(model, text);
      sentiment = c.label; conf = c.confidence;
    }
    const info = db.prepare(
      `INSERT INTO reviews (movie_id, user_id, author, rating, text, sentiment, sentiment_source, sentiment_conf)
       VALUES (?, ?, (SELECT name FROM users WHERE id = ?), ?, ?, ?, 'model', ?)`)
      .run(movieId, userId, userId, score, text, sentiment, conf);
    db.prepare(
      `INSERT INTO ratings (user_id, movie_id, score, review_id) VALUES (?, ?, ?, ?)`)
      .run(userId, movieId, score, info.lastInsertRowid);
  }
  addReviewedRating(alex, 'the-matrix', 9, 'Still the sharpest sci-fi film of its decade — the action holds up and the idea is genuinely unsettling.');
  addReviewedRating(alex, 'the-dark-knight', 9, 'A gripping crime thriller with a performance that lives up to the hype.');
  addReviewedRating(alex, 'spirited-away', 8, 'Beautifully drawn and endlessly inventive. Slightly long for younger kids but a joy.');
  addReviewedRating(alex, 'se7en', 8, 'Bleak, tense and unforgettable. Not one to rewatch often but it earns its reputation.');
  addReviewedRating(alex, 'terminator-2-judgment-day', 9, 'Practical effects that still embarrass most modern blockbusters.');
  addReviewedRating(alex, 'the-blair-witch-project', 3, 'Motion sickness. An hour of people arguing in a tent and a payoff I did not find scary.');
  addReviewedRating(sam, 'star-wars-series', 9, 'The trilogy that defined my childhood. The original still works completely.');
  addReviewedRating(sam, 'the-empire-strikes-back', 10, 'The best of the three — darker, better structured, Hoth alone is worth the ticket.');
  addReviewedRating(sam, 'return-of-the-jedi', 8, 'Ewoks and all, it sticks the landing.');
  addReviewedRating(sam, 'harry-potter-series', 4, 'Charming for the first two, then increasingly padded. Not for me.');
  console.log('Demo users: demo@movieranker.test / alex@movieranker.test / sam@movieranker.test (password from DEMO_PASSWORD)');

  console.log('\nDone. Start the server with:  npm start');
  process.exit(0);
}

main();
