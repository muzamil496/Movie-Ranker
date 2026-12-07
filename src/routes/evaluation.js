/* Evaluation + AI playground + corpus insights.
 * GET  /api/evaluation — metrics computed by `npm run seed` (data/evaluation.json)
 * POST /api/classify   — live sentiment classification with the trained model
 * GET  /api/insights   — keyword sentiment stats from the source catalog
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { classifyText } = require('./reviews');

const router = express.Router();

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const EVAL_PATH = path.join(DATA_DIR, 'evaluation.json');
const CATALOG_PATH = path.join(DATA_DIR, 'movieranker_data.json');

function readJsonSafe(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

router.get('/evaluation', (req, res) => {
  const ev = readJsonSafe(EVAL_PATH);
  if (!ev) return res.status(503).json({ error: 'Evaluation data not generated yet — run `npm run seed`.' });
  res.json(ev);
});

router.post('/classify', (req, res) => {
  const text = String(req.body.text || '').trim().slice(0, 1000);
  if (text.length < 3) return res.status(400).json({ error: 'Enter a few words to classify.' });
  const c = classifyText(text);
  if (!c) return res.status(503).json({ error: 'Model not trained yet — run `npm run seed`.' });
  res.json(c);
});

router.get('/insights', (req, res) => {
  const cat = readJsonSafe(CATALOG_PATH);
  if (!cat) return res.status(503).json({ error: 'Catalog file missing.' });
  res.json({
    meta: {
      total_reviews: cat.meta.total_reviews,
      total_positive: cat.meta.total_positive,
      total_negative: cat.meta.total_negative,
      avg_review_chars: cat.meta.avg_review_chars,
      movies: cat.meta.movies,
      generated: cat.meta.generated,
      source: cat.meta.source,
      source_url: cat.meta.source_url,
      match_rule: cat.meta.match_rule
    },
    insights: cat.meta.insights
  });
});

module.exports = { router };
