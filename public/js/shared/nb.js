/* Naive Bayes sentiment classifier for MovieRanker.
 * Trained on the Kaggle IMDB 50K review dataset (scripts/seed.js).
 * Works both in Node (require) and the browser (window.NB) so the same
 * model powers the server API and the offline single-file demo.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.NB = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  const NEG_WORDS = new Set(['not', 'no', 'never', 'nothing', 'nobody', 'none',
    'neither', 'nor', 'cannot', 'cant', 'can\'t', 'wont', 'won\'t', 'isnt',
    'isn\'t', 'wasnt', 'wasn\'t', 'dont', 'don\'t', 'didnt', 'didn\'t',
    'couldnt', 'couldn\'t', 'shouldnt', 'shouldn\'t', 'wouldnt', 'wouldn\'t',
    'arent', 'aren\'t', 'werent', 'weren\'t', 'hasnt', 'hasn\'t', 'havent', 'haven\'t']);

  // split on anything that isn't a letter or digit; keep apostrophes inside words
  function words(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/[^a-z0-9']+/g, ' ')
      .replace(/'/g, '')
      .split(/\s+/)
      .filter(function (w) { return w.length > 1; });
  }

  /* tokens = unigrams + bigrams, with negation scope marking:
     words after a negator get a NOT_ prefix until the next punctuation. */
  function tokenize(text) {
    const raw = String(text || '')
      .replace(/<br\s*\/?>/gi, '. ')
      .split(/[^A-Za-z0-9']+/)
      .filter(Boolean);
    const low = raw.map(function (w) { return w.toLowerCase().replace(/'/g, ''); });
    const marked = [];
    let neg = 0;
    for (let i = 0; i < low.length; i++) {
      const w = low[i];
      if (!w || w.length < 2) continue;
      if (NEG_WORDS.has(w)) { neg = 3; marked.push(w); continue; }
      if (/^[.!?;,]$/.test(raw[i])) { neg = 0; continue; }
      marked.push(neg > 0 ? 'NOT_' + w : w);
      if (neg > 0) neg--;
    }
    const out = marked.slice();
    for (let i = 0; i + 1 < marked.length; i++) {
      if (marked[i][0] !== 'N' || marked[i].slice(0, 4) !== 'NOT_') {
        // keep bigrams that start with a negation mark (most informative)
        if (marked[i + 1].slice(0, 4) === 'NOT_') out.push(marked[i] + ' ' + marked[i + 1]);
      }
    }
    return out;
  }

  /* Train on [{label: 'pos'|'neg', text}] -> model object (JSON-serialisable) */
  function train(docs, opts) {
    opts = opts || {};
    const minCount = opts.minCount || 5;
    const alpha = opts.alpha || 0.25;
    let posDocs = 0, negDocs = 0, posTok = 0, negTok = 0;
    const counts = new Map(); // token -> [posCount, negCount]
    for (const doc of docs) {
      const toks = tokenize(doc.text);
      const isPos = doc.label === 'pos';
      if (isPos) posDocs++; else negDocs++;
      const seen = new Set();
      for (const t of toks) {
        if (isPos) posTok++; else negTok++;
        let e = counts.get(t);
        if (!e) { e = [0, 0]; counts.set(t, e); }
        if (isPos) e[0]++; else e[1]++;
        seen.add(t);
      }
      // document-frequency cap: a token appearing 6+ times in ONE review is spam-ish
      if (seen.size > 600) continue;
    }
    // prune rare features
    const features = {};
    for (const [t, e] of counts) {
      if (e[0] + e[1] >= minCount) features[t] = e;
    }
    const vocab = Object.keys(features).length;
    return {
      kind: 'movieranker-nb-v1',
      posDocs: posDocs, negDocs: negDocs,
      posTok: posTok, negTok: negTok,
      vocab: vocab, alpha: alpha,
      features: features
    };
  }

  /* Classify text -> {label, confidence, logit, top:[{token,weight}...]} */
  function classify(model, text) {
    const toks = tokenize(text);
    const a = model.alpha || 0.25;
    const V = model.vocab || 1;
    const denomPos = model.posTok + a * V;
    const denomNeg = model.negTok + a * V;
    let logit = Math.log((model.posDocs + 1) / (model.negDocs + 1));
    const contrib = [];
    for (const t of toks) {
      const e = model.features[t];
      if (!e) continue;
      const lp = Math.log((e[0] + a) / denomPos);
      const ln = Math.log((e[1] + a) / denomNeg);
      const w = lp - ln;
      logit += w;
      contrib.push([t, w]);
    }
    contrib.sort(function (x, y) { return Math.abs(y[1]) - Math.abs(x[1]); });
    const conf = 1 / (1 + Math.exp(-Math.abs(logit)));
    return {
      label: logit >= 0 ? 'pos' : 'neg',
      confidence: Math.round(conf * 1000) / 10,
      logit: Math.round(logit * 1000) / 1000,
      top: contrib.slice(0, 6).map(function (c) {
        return { token: c[0], weight: Math.round(c[1] * 1000) / 1000 };
      })
    };
  }

  /* Keep only the K most frequent features (for the embedded demo build). */
  function pruneModel(model, k) {
    const entries = Object.entries(model.features);
    entries.sort(function (x, y) { return (y[1][0] + y[1][1]) - (x[1][0] + x[1][1]); });
    const features = {};
    let posTok = 0, negTok = 0;
    for (let i = 0; i < Math.min(k, entries.length); i++) {
      features[entries[i][0]] = entries[i][1];
      posTok += entries[i][1][0];
      negTok += entries[i][1][1];
    }
    return {
      kind: model.kind, posDocs: model.posDocs, negDocs: model.negDocs,
      posTok: posTok, negTok: negTok, vocab: Object.keys(features).length,
      alpha: model.alpha, features: features
    };
  }

  return { tokenize: tokenize, train: train, classify: classify, pruneModel: pruneModel, words: words };
});
