/* Model loader — reads the trained Naive Bayes model from data/model.json.
 * The file is produced by `npm run seed`; if it is missing the AI endpoints
 * answer 503 instead of crashing.
 */
const fs = require('fs');
const path = require('path');

const MODEL_PATH = process.env.MODEL_PATH ||
  path.join(__dirname, '..', 'data', 'model.json');

let cache = null;

function loadModel() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(MODEL_PATH, 'utf8'));
  } catch (e) {
    cache = null;
  }
  return cache;
}

function resetCache() { cache = null; }

module.exports = { loadModel, resetCache, MODEL_PATH };
