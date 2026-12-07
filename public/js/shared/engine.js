/* MovieRanker recommendation engine — explainable by design.
 * Inputs: movie records (with genres, verdict, ref stats and co-mention
 * neighbours) plus a user's ratings {slug: score 1-10}.
 * Weighted score: 0.35 genre affinity + 0.30 co-mention + 0.20 reviewer
 * verdict + 0.15 reference sentiment. Every recommendation carries the
 * reasons that produced it.
 * Dual-environment: Node (require) and browser (window.RecEngine).
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.RecEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  function profile(ratings, moviesBySlug) {
    const g = {};
    let sum = 0, n = 0;
    for (const slug in ratings) {
      const m = moviesBySlug[slug];
      if (!m) continue;
      sum += ratings[slug]; n++;
      for (const genre of m.genres) {
        if (!g[genre]) g[genre] = { sum: 0, n: 0 };
        g[genre].sum += ratings[slug];
        g[genre].n++;
      }
    }
    return { g: g, globalAvg: n ? sum / n : 0, n: n };
  }

  function scoreMovie(movie, prof, ratings, moviesBySlug) {
    const reasons = [];
    // 1. genre affinity — best matching genre the user has actually rated
    let genreAff = prof.globalAvg / 10;
    let best = null, bestName = null;
    for (const genre of movie.genres) {
      const e = prof.g[genre];
      if (e && (!best || e.sum / e.n > best.sum / best.n)) { best = e; bestName = genre; }
    }
    if (best && best.n >= 1) {
      genreAff = best.sum / best.n / 10;
      reasons.push('you rate ' + bestName + ' films ' + (best.sum / best.n).toFixed(1) + '/10 on average');
    } else {
      reasons.push('genre signal neutral — you have not rated ' + movie.genres[0] + ' yet');
    }
    // 2. co-mention — the strongest neighbour among movies the user liked (7+)
    let co = 0;
    let coReason = null;
    for (const slug in ratings) {
      if (ratings[slug] < 7) continue;
      const liked = moviesBySlug[slug];
      if (!liked || !liked.sim) continue;
      for (const pair of liked.sim) {
        if (pair[0] === movie.slug) {
          const strength = Math.min(1, pair[2] / 0.08);
          if (strength > co) {
            co = strength;
            coReason = 'reviewed alongside ' + liked.title + ' (your ' + ratings[slug] + '/10) in ' + pair[1] + ' corpus reviews';
          }
        }
      }
    }
    if (coReason) reasons.push(coReason);
    else reasons.push('no strong co-mention pattern with films you liked');
    // 3. reviewer verdict (clean self-review pool) or neutral
    const v = movie.verdict ? movie.verdict.pct / 100 : 0.5;
    reasons.push(movie.verdict
      ? movie.verdict.pct + '% of its ' + movie.verdict.n + ' direct corpus reviews are positive'
      : 'no clean reviewer pool — verdict neutral');
    // 4. reference sentiment across the whole corpus
    reasons.push(movie.ref_pct + '% of the ' + movie.mentions + ' reviews mentioning it are positive');
    if (movie.rank <= 10) reasons.push('#' + movie.rank + ' most-referenced movie in the corpus');

    const score = 0.35 * genreAff + 0.30 * co + 0.20 * v + 0.15 * (movie.ref_pct / 100);
    return { score: score, reasons: reasons };
  }

  /* recommend(movies[], ratings, limit) -> [{movie, score, reasons}] */
  function recommend(movies, ratings, limit) {
    const bySlug = {};
    for (const m of movies) bySlug[m.slug] = m;
    const prof = profile(ratings, bySlug);
    const out = [];
    for (const m of movies) {
      if (ratings[m.slug] != null) continue;   // already seen
      const s = scoreMovie(m, prof, ratings, bySlug);
      out.push({ movie: m, score: s.score, reasons: s.reasons });
    }
    out.sort(function (a, b) { return b.score - a.score || b.movie.mentions - a.movie.mentions; });
    return { items: out.slice(0, limit || 12), profile: prof };
  }

  /* leave-one-out evaluation over the user's own ratings */
  function leaveOneOut(movies, ratings) {
    const bySlug = {};
    for (const m of movies) bySlug[m.slug] = m;
    const entries = [];
    for (const slug in ratings) if (bySlug[slug]) entries.push([slug, ratings[slug]]);
    const rows = [];
    for (const pair of entries) {
      const hidden = {};
      for (const p of entries) if (p[0] !== pair[0]) hidden[p[0]] = p[1];
      const prof = profile(hidden, bySlug);
      const cands = movies.filter(function (m) { return hidden[m.slug] == null; });
      const scored = cands.map(function (m) {
        return { slug: m.slug, sc: scoreMovie(m, prof, hidden, bySlug).score, men: m.mentions };
      });
      scored.sort(function (a, b) { return b.sc - a.sc || b.men - a.men; });
      const rank = scored.findIndex(function (x) { return x.slug === pair[0]; }) + 1;
      rows.push({ slug: pair[0], score: pair[1], rank: rank, of: cands.length });
    }
    return rows;
  }

  return { profile: profile, scoreMovie: scoreMovie, recommend: recommend, leaveOneOut: leaveOneOut };
});
