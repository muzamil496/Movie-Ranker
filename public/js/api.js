/* MovieRanker data layer.
 *
 * Server mode: fetch() against the Express API (cookies for sessions).
 * Embedded mode: the standalone single-file build injects window.__EMBEDDED__
 * (catalog + model + evaluation) and this adapter serves the same calls from
 * localStorage, including client-side sentiment classification with the
 * trained model. The rest of the app cannot tell the difference.
 */
(function () {
  const EMB = window.__EMBEDDED__ || null;
  const LS = 'movieranker.demo.v1';
  const PALETTE = [
    ['#c94b4b', '#7a1f2b'], ['#4b6fc9', '#22336a'], ['#3f9e7a', '#1d5648'],
    ['#c97c4b', '#7a3d1f'], ['#7a5fc9', '#3b2a6a'], ['#c94b86', '#6a1f46'],
    ['#4ba8c9', '#1f556a'], ['#a8a83a', '#5b5b1a'], ['#5ac9b0', '#1f6a58'],
    ['#b0563f', '#5e2a1d']
  ];

  function pal(slug) {
    let h = 0;
    for (const c of slug) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return PALETTE[h % PALETTE.length];
  }
  window.MRpal = pal;   // poster fallback colours

  function localState() {
    try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; }
  }
  function saveLocal(st) { localStorage.setItem(LS, JSON.stringify(st)); }

  async function sha(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ============ server adapter ============ */
  const server = {
    async me() { return (await req('GET', '/api/auth/me')).user; },
    async login(email, password) { return (await req('POST', '/api/auth/login', { email, password })).user; },
    async register(name, email, password) { return (await req('POST', '/api/auth/register', { name, email, password })).user; },
    async logout() { await req('POST', '/api/auth/logout', {}); },
    myProfile: () => req('GET', '/api/auth/profile'),
    async movies(p) {
      const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v !== '' && v != null)).toString();
      return req('GET', '/api/movies?' + q);
    },
    movie: slug => req('GET', '/api/movies/' + encodeURIComponent(slug)),
    submitReview: (slug, rating, text) => req('POST', '/api/movies/' + encodeURIComponent(slug) + '/reviews', { rating, text }),
    deleteReview: id => req('DELETE', '/api/reviews/' + id, {}),
    rankings: type => req('GET', '/api/rankings?type=' + encodeURIComponent(type)),
    recommendations: () => req('GET', '/api/recommendations?limit=12'),
    evaluation: () => req('GET', '/api/evaluation'),
    classify: text => req('POST', '/api/classify', { text }),
    insights: () => req('GET', '/api/insights')
  };
  async function req(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ============ embedded adapter ============ */
  const embedded = {
    async me() {
      const st = localState();
      return st.user ? { id: 0, name: st.user.name, email: st.user.email } : null;
    },
    async register(name, email, password) {
      const st = localState();
      if (st.user && st.user.email === email) throw new Error('That email is already registered.');
      st.user = { name, email, pass: await sha(password) };
      st.ratings = st.ratings || {};
      saveLocal(st);
      return { id: 0, name, email };
    },
    async login(email, password) {
      const st = localState();
      if (!st.user || st.user.email !== email) throw new Error('Email or password is incorrect.');
      if (st.user.pass !== await sha(password)) throw new Error('Email or password is incorrect.');
      return { id: 0, name: st.user.name, email: st.user.email };
    },
    async logout() { const st = localState(); delete st.user; saveLocal(st); },
    async movies(p) {
      const st = localState();
      let list = EMB.data.movies.slice();
      const search = (p.search || '').trim().toLowerCase();
      if (search) list = list.filter(m => m.title.toLowerCase().includes(search));
      if (p.genre) list = list.filter(m => m.genres.includes(p.genre));
      const mine = (st.ratings || {});
      const sorters = {
        refs: (a, b) => b.mentions - a.mentions,
        verdict: (a, b) => (b.verdict ? b.verdict.pct : -1) - (a.verdict ? a.verdict.pct : -1) || b.mentions - a.mentions,
        new: (a, b) => b.year - a.year,
        old: (a, b) => a.year - b.year,
        az: (a, b) => a.title.localeCompare(b.title),
        mine: (a, b) => (mine[b.slug] ? mine[b.slug].rating : -1) - (mine[a.slug] ? mine[a.slug].rating : -1)
      };
      list.sort(sorters[p.sort] || sorters.refs);
      const offset = p.offset || 0, limit = p.limit || 24;
      const items = list.slice(offset, offset + limit).map(m => {
        const c = Object.assign({}, m);
        if (mine[m.slug]) c.my_score = mine[m.slug].rating;
        return c;
      });
      return { total: list.length, count: items.length, offset, items };
    },
    async movie(slug) {
      const st = localState();
      const m = EMB.data.movies.find(x => x.slug === slug);
      if (!m) throw Object.assign(new Error('Movie not found.'), { status: 404 });
      const r = (st.ratings || {})[slug];
      const neighbours = (m.sim || []).map(([s2, co, jac]) => {
        const other = EMB.data.movies.find(x => x.slug === s2);
        return other ? { slug: s2, title: other.title, year: other.year,
                         poster_url: other.poster_url || null, co, jac } : null;
      }).filter(Boolean);
      const movieRec = Object.assign({}, m, { sim: neighbours });
      return {
        movie: movieRec,
        corpus_reviews: (m.reviews || []).map((rv, i) => ({
          id: -1 - i, author: 'corpus', text: rv.t,
          sentiment: rv.s === 'positive' ? 'pos' : 'neg', source: 'dataset', conf: null
        })),
        user_reviews: r ? [{
          id: 1, author: st.user ? st.user.name : 'you', rating: r.rating, text: r.text,
          sentiment: r.sentiment, conf: r.conf, source: r.source || 'model',
          created_at: r.ts ? new Date(r.ts).toISOString().slice(0, 19).replace('T', ' ') : null, mine: true
        }] : [],
        my_score: r ? r.rating : null
      };
    },
    async myProfile() {
      const st = localState();
      if (!st.user) { const e = new Error('Please sign in first.'); e.status = 401; throw e; }
      const rows = Object.entries(st.ratings || {}).map(([slug, r]) => {
        const m = EMB.data.movies.find(x => x.slug === slug);
        return m ? { slug, title: m.title, year: m.year, score: r.rating,
                     text: r.text || null, sentiment: r.sentiment, conf: r.conf, source: r.source || null } : null;
      }).filter(Boolean);
      const stats = rows.reduce((acc, r) => {
        acc.n++; acc.sum += r.score; if (r.text) acc.reviewed++;
        return acc;
      }, { n: 0, sum: 0, reviewed: 0 });
      stats.avg = stats.n ? Math.round(stats.sum / stats.n * 10) / 10 : 0;
      return { stats, rows };
    },
    async submitReview(slug, rating, text) {
      const st = localState();
      if (!st.user) { const e = new Error('Please sign in first.'); e.status = 401; throw e; }
      st.ratings = st.ratings || {};
      let sentiment = rating >= 6 ? 'pos' : 'neg', source = 'rating-fallback', conf = null, top = null;
      if (text && text.trim().length >= 3) {
        const c = window.NB.classify(EMB.model, text);
        sentiment = c.label; source = 'model'; conf = c.confidence; top = c.top;
      }
      st.ratings[slug] = { rating, text: text.trim(), sentiment, conf, source, ts: Date.now() };
      saveLocal(st);
      return {
        review: { id: Date.now(), author: st.user.name, rating, text: text.trim(), sentiment, conf, source },
        classification: top ? { label: sentiment, confidence: conf, top } : null
      };
    },
    async deleteReview() { /* embedded: remove via submitReview UI path */ },
    async rankings(type) {
      const st = localState();
      if (type === 'mine') {
        if (!st.user) { const e = new Error('Please sign in first.'); e.status = 401; throw e; }
        const rows = Object.entries(st.ratings || {}).map(([slug, r]) => {
          const m = EMB.data.movies.find(x => x.slug === slug);
          return m ? { slug, title: m.title, year: m.year, genres: m.genres,
                       poster_url: m.poster_url || null, my_score: r.rating } : null;
        }).filter(Boolean).sort((a, b) => b.my_score - a.my_score || a.title.localeCompare(b.title));
        return { type: 'mine', rows };
      }
      if (type === 'refs') {
        return { type: 'refs', rows: EMB.data.movies.slice(0, 10).map(m => pubRec(m)) };
      }
      return { type: 'verdict', rows: EMB.data.movies.filter(m => m.verdict)
        .sort((a, b) => b.verdict.pct - a.verdict.pct || b.verdict.n - a.verdict.n)
        .slice(0, 10).map(m => pubRec(m)) };
    },
    async recommendations() {
      const st = localState();
      if (!st.user) { const e = new Error('Please sign in first.'); e.status = 401; throw e; }
      const ratings = {};
      for (const [slug, r] of Object.entries(st.ratings || {})) ratings[slug] = r.rating;
      const result = window.RecEngine.recommend(EMB.data.movies, ratings, 12);
      return {
        profile: {
          n: result.profile.n,
          avg: Math.round(result.profile.globalAvg * 10) / 10,
          genre_leaders: Object.entries(result.profile.g)
            .map(([g, v]) => ({ genre: g, avg: Math.round(v.sum / v.n * 10) / 10, n: v.n }))
            .sort((a, b) => b.avg - a.avg).slice(0, 4)
        },
        items: result.items.map(x => ({ movie: x.movie, score: Math.round(x.score * 1000) / 1000, reasons: x.reasons }))
      };
    },
    async evaluation() { return EMB.evaluation; },
    async classify(text) { return window.NB.classify(EMB.model, text); },
    async insights() { return EMB.data.meta ? { meta: EMB.data.meta, insights: EMB.data.meta.insights || [] } : {}; },
  };
  function pubRec(m) {
    return { slug: m.slug, title: m.title, year: m.year, genres: m.genres,
             poster_url: m.poster_url || null, mentions: m.mentions, ref_pct: m.ref_pct,
             verdict: m.verdict || null };
  }

  window.API = {
    mode: EMB ? 'embedded' : 'server',
    me: EMB ? embedded.me : server.me,
    login: EMB ? embedded.login : server.login,
    register: EMB ? embedded.register : server.register,
    logout: EMB ? embedded.logout : server.logout,
    myProfile: EMB ? embedded.myProfile : server.myProfile,
    movies: EMB ? embedded.movies : server.movies,
    movie: EMB ? embedded.movie : server.movie,
    submitReview: EMB ? embedded.submitReview : server.submitReview,
    deleteReview: EMB ? embedded.deleteReview : server.deleteReview,
    rankings: EMB ? embedded.rankings : server.rankings,
    recommendations: EMB ? embedded.recommendations : server.recommendations,
    evaluation: EMB ? embedded.evaluation : server.evaluation,
    classify: EMB ? embedded.classify : server.classify,
    insights: EMB ? embedded.insights : server.insights
  };
})();
