/* MovieRanker front end. One page app, hash links only.
 * Works against the Express server and the offline single-file build,
 * because everything goes through window.API.
 */
'use strict';

const S = { user: null, pending: null };
const ui = { q: '', genre: '', sort: 'refs', topTab: 'verdict', picked: 0, aiNote: null, offset: 0 };

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let toastTimer = null;
function toast(msg, cls) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (cls ? ' ' + cls : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 2600);
}

/* ---------- small building blocks ---------- */
function posterHTML(m) {
  const [a, b] = window.MRpal(m.slug);
  const fb = `<div class="fallback" style="display:${m.poster_url ? 'none' : 'grid'};background:linear-gradient(150deg,${a},${b})">
    ${esc(m.title)}<span style="display:block;font-size:11px;font-weight:600;opacity:.75;margin-top:4px">${esc(m.year)}</span></div>`;
  return `${m.poster_url ? `<img src="${esc(m.poster_url)}" alt="${esc(m.title)} poster"
      onerror="this.style.display='none';this.nextElementSibling.style.display='grid'" loading="lazy">` : ''}${fb}`;
}
function verdictHTML(m) {
  if (m.verdict) {
    const cls = m.verdict.pct >= 60 ? 'v-pos' : (m.verdict.pct >= 40 ? '' : 'v-neg');
    return `<span class="v ${cls}">${m.verdict.pct}% positive</span>`;
  }
  return `<span class="v v-none">not enough direct reviews</span>`;
}
function cardHTML(m) {
  return `<a class="mcard" href="#/movie/${esc(m.slug)}">
    <div class="poster">
      ${posterHTML(m)}
      ${m.rank && m.rank <= 48 ? `<span class="rank-no">${m.rank}</span>` : ''}
      ${m.my_score ? `<span class="my-badge">My ${m.my_score}/10</span>` : ''}
    </div>
    <div class="t">${esc(m.title)}</div>
    <div class="m">${esc(m.year)} · ${esc(m.genres.slice(0, 2).join(', '))}</div>
    ${verdictHTML(m)}
    <span class="moredet">More info</span>
  </a>`;
}
function sentChips(s, conf, source) {
  const pos = s === 'pos';
  let out = `<span class="tagchip ${pos ? 'pos' : 'neg'}">${pos ? 'positive' : 'negative'}</span>`;
  if (conf != null) out += ` <span class="tagchip ai">AI · ${Math.round(conf)}% sure</span>`;
  if (source === 'model') out += ` <span class="tagchip">tagged by our AI</span>`;
  return out;
}
function hbars(items) {
  return items.map(([label, val, color]) => `
    <div class="hbar-row">
      <div class="hbar-label">${esc(label)}</div>
      <div class="hbar"><i style="width:${Math.min(100, val)}%;${color ? 'background:' + color : ''}"></i></div>
      <div class="hbar-val">${val}%</div>
    </div>`).join('');
}

/* ---------- header ---------- */
function renderHead() {
  const hs = $('#hdrsearch');
  hs.innerHTML = `<input id="headq" placeholder="Search movies" aria-label="Search movies">
    <button id="headbtn" type="button">Search</button>`;
  const go = () => {
    const v = $('#headq').value.trim();
    if (!v) return;
    ui.q = v;
    location.hash = '#/movies';
  };
  $('#headbtn').addEventListener('click', go);
  $('#headq').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });

  const hu = $('#hdruser');
  if (S.user) {
    hu.innerHTML = `<span class="hi">Hi, <b>${esc(S.user.name)}</b></span>
      <a class="plain" href="#/account">My account</a> <a class="plain" id="signout" href="javascript:void(0)">Sign out</a>`;
    $('#signout').addEventListener('click', async () => {
      await API.logout();
      S.user = null;
      renderHead();
      route();
      toast('You are signed out.');
    });
  } else {
    hu.innerHTML = `<a class="plain" href="#/account">Sign In or Register</a>`;
  }
}

/* ---------- home ---------- */
async function pageHome() {
  $('#app').innerHTML = `
  <div style="margin:0 -16px">
    <div class="spotlight">
      <div class="wrap">
        <div class="sec-head"><h2>In the spotlight</h2></div>
        <div class="spot-card" id="spot"></div>
      </div>
    </div>
    <div class="wrap">
      <section class="section">
        <div class="sec-head"><h2>Top 10 most talked about</h2>
          <a class="see-all" href="#/movies">See all movies</a></div>
        <div class="poster-row" id="trending"></div>
      </section>
      <section class="section">
        <div class="sec-head"><h2>Highest rated by reviewers</h2>
          <a class="see-all" href="#/top">See the Top 10</a></div>
        <div class="poster-row" id="toprated"></div>
      </section>
      <section class="section">
        <div class="sec-head"><h2>Often mentioned together</h2></div>
        <p class="sec-intro">When people review one movie, they often bring up a few others.
        Here are the movies that get named next to the most talked-about one.</p>
        <div class="poster-row" id="pairrow"></div>
      </section>
    </div>
    <div class="band">
      <div class="wrap" id="homeband"></div>
    </div>
  </div>`;

  try {
    const [trend, topv, ins] = await Promise.all([
      API.movies({ sort: 'refs', limit: 14 }),
      API.movies({ sort: 'verdict', limit: 14 }),
      API.insights()
    ]);
    const hero = trend.items[0];
    if (hero) {
      $('#spot').innerHTML = `
        <div class="spot-poster">${posterHTML(hero)}</div>
        <div class="spot-body">
          <div class="spot-tag">Most talked about movie</div>
          <div class="spot-title">${esc(hero.title)}</div>
          <div class="spot-meta">${esc(hero.year)} · ${esc(hero.genres.slice(0, 4).join(', '))}</div>
          <p class="spot-text">People bring up this movie in more reviews than any other movie
          in our data. It shows up in ${hero.mentions.toLocaleString()} of the 50,000 reviews,
          and ${hero.ref_pct}% of those reviews are positive.</p>
          <div class="spot-actions">
            <a class="btn" href="#/movie/${esc(hero.slug)}">See the reviews</a>
            <a class="btn-outline" href="#/movie/${esc(hero.slug)}">Rate this movie</a>
          </div>
        </div>`;
    }
    $('#trending').innerHTML = trend.items.map(cardHTML).join('');
    $('#toprated').innerHTML = topv.items.map(cardHTML).join('');

    let pairRow = '';
    if (hero) {
      const det = await API.movie(hero.slug);
      for (const n of (det.movie.sim || []).slice(0, 8)) {
        if (n && n.title) {
          const nm = { slug: n.slug, title: n.title, year: n.year, poster_url: n.poster_url };
          pairRow += `<a class="mcard" href="#/movie/${esc(n.slug)}">
            <div class="poster">${posterHTML(nm)}</div>
            <div class="t">${esc(n.title)}</div>
            <div class="m">${n.co} shared reviews</div></a>`;
        }
      }
    }
    $('#pairrow').innerHTML = pairRow || '<p class="sec-intro">Not enough shared reviews yet.</p>';

    const m = ins.meta || {};
    $('#homeband').innerHTML = `
      <div class="stat"><b>${(m.total_reviews || 50000).toLocaleString()}</b><span>reviews in our data</span></div>
      <div class="stat"><b>${(m.movies || 151).toLocaleString()}</b><span>movie pages</span></div>
      <div class="stat"><b>${((m.total_positive || 25000) / 1000).toFixed(0)}k</b><span>positive reviews</span></div>
      <div class="stat"><b>${((m.total_negative || 25000) / 1000).toFixed(0)}k</b><span>negative reviews</span></div>`;
  } catch (e) {
    $('#trending').innerHTML = `<p class="sec-intro">Could not load the movies: ${esc(e.message)}</p>`;
  }
}

/* ---------- browse ---------- */
async function pageBrowse() {
  $('#app').innerHTML = `
  <div style="padding-top:18px">
    <div class="sec-head"><h2>Browse Movies</h2></div>
    <p class="sec-intro">Search by title, pick a genre, or change the sorting.
    Every movie page shows the real reviews behind its numbers.</p>
    <div class="toolbar">
      <div class="searchbox">
        <input id="q" placeholder="Search by movie title" value="${esc(ui.q)}" autocomplete="off">
        <button id="qbtn" type="button">Search</button>
      </div>
      <select class="sel" id="sort">
        <option value="refs">Most talked about</option>
        <option value="verdict">Highest rated</option>
        <option value="new">Newest first</option>
        <option value="old">Oldest first</option>
        <option value="az">Title A to Z</option>
        <option value="mine">My ratings</option>
      </select>
    </div>
    <div class="gchips" id="gchips"></div>
    <p class="result-count" id="count"></p>
    <div class="pgrid" id="results"></div>
    <div style="margin-top:16px"><button class="btn-outline btn-sm" id="more" type="button">Show more movies</button></div>
  </div>`;
  const sortSel = $('#sort');
  sortSel.value = ui.sort;

  const genreSet = new Set();
  for (let off = 0; off < 200; off += 60) {
    const page = await API.movies({ limit: 60, offset: off });
    page.items.forEach(m => m.genres.forEach(g => genreSet.add(g)));
    if (off + page.count >= page.total) break;
  }
  $('#gchips').innerHTML = [...genreSet].sort().map(g =>
    `<button data-g="${esc(g)}" class="${ui.genre === g ? 'on' : ''}" type="button">${esc(g)}</button>`).join('');
  $('#gchips').addEventListener('click', e => {
    const b = e.target.closest('button[data-g]');
    if (!b) return;
    ui.genre = ui.genre === b.dataset.g ? '' : b.dataset.g;
    $$('#gchips button').forEach(x => x.classList.toggle('on', x.dataset.g === ui.genre));
    loadResults(true);
  });
  $('#qbtn').addEventListener('click', () => { ui.q = $('#q').value; loadResults(true); });
  $('#q').addEventListener('keydown', e => { if (e.key === 'Enter') { ui.q = $('#q').value; loadResults(true); } });
  $('#q').addEventListener('input', e => { ui.q = e.target.value; loadResults(true); });
  sortSel.addEventListener('change', e => { ui.sort = e.target.value; loadResults(true); });
  $('#more').addEventListener('click', () => loadResults(false));
  loadResults(true);
}
async function loadResults(reset) {
  if (reset) ui.offset = 0;
  const r = await API.movies({ search: ui.q, genre: ui.genre, sort: ui.sort, limit: 30, offset: ui.offset });
  $('#count').textContent = `${r.total} movies` + (ui.q || ui.genre ? ' match your search' : ' in total')
    + (r.total === 0 ? '. Try clearing the search.' : '.');
  const html = r.items.map(cardHTML).join('');
  if (reset) $('#results').innerHTML = html;
  else $('#results').insertAdjacentHTML('beforeend', html);
  ui.offset += r.count;
  $('#more').style.display = ui.offset >= r.total ? 'none' : 'inline-block';
}

/* ---------- movie page ---------- */
async function pageMovie(slug) {
  let data;
  try { data = await API.movie(slug); }
  catch (e) {
    $('#app').innerHTML = `<div class="empty"><b>We can't find that movie</b>
      It's not in our list of 151 movies.<br><br><a class="btn btn-sm" href="#/movies">Back to Browse Movies</a></div>`;
    return;
  }
  const m = data.movie;
  ui.picked = data.my_score || 0;
  const myRev = data.user_reviews.find(r => r.mine) || null;
  $('#app').innerHTML = `
  <div style="padding-top:4px">
    <div class="crumb"><a href="#/">Home</a> &rsaquo; <a href="#/movies">Movies</a> &rsaquo; <span>${esc(m.title)}</span></div>
    <h1 class="d-title">${esc(m.title)}</h1>
    <div class="d-meta">${esc(m.year)} · ${esc(m.genres.join(', '))} · #${m.rank} most talked about</div>
    <div class="detail-grid">
      <div class="dposter">${posterHTML(m)}</div>
      <div>
        <div class="dbox">
          <h3>About this movie</h3>
          <p><span class="big">${m.mentions.toLocaleString()}</span> of the 50,000 reviews mention this movie.</p>
          <p>About <b>${m.ref_pct}%</b> of those mentions are positive.</p>
          ${m.verdict
            ? `<p><b>${m.verdict.pct}%</b> of the ${m.verdict.n} reviews written about this movie are positive.
               That is its reviewer score.</p>`
            : `<p>Not enough people reviewed this movie directly, so we show no reviewer score for it.</p>`}
        </div>
        <div class="ratebox">
          <h3>Rate this movie</h3>
          <p class="steps">Pick a score from 1 to 10, then write a few words if you want.
          Our AI will read your words and tag the review as positive or negative.</p>
          <div class="scorebtns" id="stars">${[1,2,3,4,5,6,7,8,9,10].map(n =>
            `<button data-n="${n}" type="button" class="${ui.picked === n ? 'on' : ''}">${n}</button>`).join('')}</div>
          <textarea id="revtxt" maxlength="600" placeholder="What did you think of it? (optional, up to 600 characters)">${myRev ? esc(myRev.text || '') : ''}</textarea>
          <div class="rate-actions">
            <button class="btn" id="saver" type="button">${myRev ? 'Update my rating' : 'Save my rating'}</button>
            ${myRev ? '<button class="btn-outline" id="rmr" type="button">Remove my rating</button>' : ''}
            <span class="rate-hint">${S.user ? 'Your rating is saved to your account.' : 'You need an account first. It takes 20 seconds.'}</span>
          </div>
          <div id="aiout">${ui.aiNote || ''}</div>
        </div>
      </div>
    </div>

    <section class="section">
      <div class="sec-head"><h2>What our members say</h2></div>
      <div class="rev-list" id="urevs"></div>
    </section>

    <section class="section">
      <div class="sec-head"><h2>Reviews from the dataset</h2></div>
      <p class="sec-intro">These are real review quotes from the 50,000 reviews that mention this movie.
      Some of them come from reviews of other films. That is how this dataset talks about well-known movies.</p>
      <div class="rev-cols" id="crevs"></div>
    </section>

    <section class="section">
      <div class="sec-head"><h2>You might also like</h2></div>
      <p class="sec-intro">Movies that get named in the same reviews as this one.</p>
      <div class="poster-row" id="neighbours"></div>
    </section>
  </div>`;

  $('#urevs').innerHTML = data.user_reviews.length ? data.user_reviews.map(r => `
    <div class="rev">
      <div class="rev-head"><span class="rev-who">${esc(r.author)}${r.mine ? ' (you)' : ''}</span>
        <span class="rev-date">${esc((r.created_at || '').slice(0, 16))}</span>
        <span style="margin-left:auto">${sentChips(r.sentiment, r.conf, r.source)}</span></div>
      <div class="rev-score">Score: ${r.rating}/10</div>
      <p>${esc(r.text)}</p>
    </div>`).join('')
    : `<div class="empty"><b>No member reviews yet</b>Be the first. Sign in and rate this movie.</div>`;

  $('#crevs').innerHTML = data.corpus_reviews.length ? data.corpus_reviews.map(r => `
    <div class="rev">
      <div class="rev-head"><span class="tagchip ${r.sentiment === 'pos' ? 'pos' : 'neg'}">${r.sentiment === 'pos' ? 'positive' : 'negative'}</span>
        <span class="rev-date">from the dataset</span></div>
      <p>${esc(r.text)}</p>
    </div>`).join('')
    : '<p class="sec-intro">No quotes kept for this movie.</p>';

  const nb = (m.sim || []).filter(Boolean);
  $('#neighbours').innerHTML = nb.length ? nb.slice(0, 8).map(n => {
    const nm = { slug: n.slug, title: n.title, year: n.year, poster_url: n.poster_url };
    return `<a class="mcard" href="#/movie/${esc(n.slug)}">
      <div class="poster">${posterHTML(nm)}</div>
      <div class="t">${esc(n.title)}</div>
      <div class="m">${esc(n.year)} · ${n.co} shared reviews</div></a>`;
  }).join('') : '<p class="sec-intro">Not enough shared reviews to fill this row.</p>';

  $('#stars').addEventListener('click', e => {
    const b = e.target.closest('button[data-n]');
    if (!b) return;
    ui.picked = +b.dataset.n;
    $$('#stars button').forEach(x => x.classList.toggle('on', +x.dataset.n === ui.picked));
  });
  $('#saver').addEventListener('click', async () => {
    if (!ui.picked) { toast('Pick a score from 1 to 10 first.', 'bad'); return; }
    try {
      const out = await API.submitReview(slug, ui.picked, $('#revtxt').value);
      ui.aiNote = out.classification ? aiNoteHTML(out.classification) : '';
      toast(out.classification ? 'Saved. The AI read your review.' : 'Saved.', 'ok');
      pageMovie(slug);
    } catch (e) {
      if (e.status === 401) { toast('Please sign in first.', 'bad'); location.hash = '#/account'; }
      else toast(e.message, 'bad');
    }
  });
  const rm = $('#rmr');
  if (rm) rm.addEventListener('click', async () => {
    const my = data.user_reviews.find(r => r.mine);
    if (my) {
      try { await API.deleteReview(my.id); } catch (e) { toast(e.message, 'bad'); }
    }
    ui.aiNote = '';
    toast('Your rating was removed.');
    pageMovie(slug);
  });
}
function aiNoteHTML(c) {
  const pos = c.label === 'pos';
  return `<div class="ai-box">
    <div class="say">Our AI read your review. It thinks your review is
      <span class="tagchip ${pos ? 'pos' : 'neg'}">${pos ? 'positive' : 'negative'}</span>
      and it is ${Math.round(c.confidence)}% sure.</div>
    <div class="ai-words">The words that counted most:
      ${c.top.slice(0, 5).map(w => `<span class="ai-word">${esc(w.token)} ${w.weight > 0 ? '+' : ''}${w.weight}</span>`).join('')}
    </div>
    <div class="fine">We saved this tag with your review${window.__EMBEDDED__ ? ' (in this browser)' : ' in our database'}.</div>
  </div>`;
}

/* ---------- top 10 ---------- */
async function pageTop() {
  $('#app').innerHTML = `
  <div style="padding-top:18px">
    <div class="sec-head"><h2>Top 10</h2></div>
    <p class="sec-intro">Highest rated uses only movies with a clean set of direct reviews.
    Most talked about counts every mention across the 50,000 reviews.</p>
    <div class="tabs" id="toptabs">
      <button data-t="verdict" class="${ui.topTab === 'verdict' ? 'on' : ''}" type="button">Highest rated</button>
      <button data-t="refs" class="${ui.topTab === 'refs' ? 'on' : ''}" type="button">Most talked about</button>
      <button data-t="mine" class="${ui.topTab === 'mine' ? 'on' : ''}" type="button">My ratings</button>
    </div>
    <div class="trow-list" id="toplist"></div>
  </div>`;
  $('#toptabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-t]');
    if (!b) return;
    ui.topTab = b.dataset.t;
    pageTop();
  });
  const trow = (m, i, note, pct) => `
    <a class="trow" href="#/movie/${esc(m.slug)}">
      <div class="rn">${i}</div>
      <div class="thumb">${posterHTML(m)}</div>
      <div class="tbody">
        <div class="tt">${esc(m.title)} <span style="color:var(--gray);font-weight:600">(${esc(m.year)})</span>
          ${m.my_score ? `<span class="tagchip">My ${m.my_score}/10</span>` : ''}</div>
        <div class="tm">${esc(m.genres.slice(0, 3).join(' · '))} — ${note}</div>
        <div class="tbar"><i style="width:${Math.min(100, pct)}%"></i></div>
      </div>
      <div>${verdictHTML(m)}</div>
    </a>`;
  try {
    const r = await API.rankings(ui.topTab);
    let rows = [];
    if (r.type === 'verdict') {
      r.rows.forEach((m, i) => rows.push(trow(m, i + 1, `${m.verdict.pct}% of its ${m.verdict.n} direct reviews are positive`, m.verdict.pct)));
    } else if (r.type === 'refs') {
      r.rows.forEach((m, i) => rows.push(trow(m, i + 1, `${m.mentions.toLocaleString()} mentions, ${m.ref_pct}% positive`, Math.min(100, m.mentions / 3.2))));
    } else {
      if (!r.rows.length) {
        $('#toplist').innerHTML = `<div class="empty"><b>You have no ratings yet</b>
          Rate a few movies and your own list shows up here.<br><br><a class="btn btn-sm" href="#/movies">Browse Movies</a></div>`;
        return;
      }
      r.rows.forEach((m, i) => rows.push(trow(m, i + 1, `you gave it ${m.my_score} out of 10`, m.my_score * 10)));
    }
    $('#toplist').innerHTML = rows.join('');
  } catch (e) {
    if (e.status === 401) {
      $('#toplist').innerHTML = `<div class="empty"><b>Sign in to see your own list</b>
        <br><a class="btn btn-sm" href="#/account">Go to sign in</a></div>`;
    } else $('#toplist').innerHTML = `<div class="empty"><b>${esc(e.message)}</b></div>`;
  }
}

/* ---------- for you ---------- */
async function pageForYou() {
  $('#app').innerHTML = `
  <div style="padding-top:18px">
    <div class="sec-head"><h2>Recommended for you</h2></div>
    <p class="sec-intro">We suggest movies you have not rated yet. The suggestions come from
    your own ratings, what the dataset reviewers said, and which movies get talked about together.
    Every pick shows you why we picked it.</p>
    <div id="fybody"></div>
  </div>`;
  const body = $('#fybody');
  try {
    const r = await API.recommendations();
    if (r.profile.n < 3) {
      body.innerHTML = `<div class="empty"><b>Rate at least 3 movies to get suggestions</b>
        You have ${r.profile.n} so far.<br><br><a class="btn btn-sm" href="#/movies">Browse Movies</a></div>`;
      return;
    }
    body.innerHTML = `
    <div style="margin:0 0 14px">
      <span class="tagchip">${r.profile.n} ratings so far</span>
      <span class="tagchip">average score ${r.profile.avg}/10</span>
      ${r.profile.genre_leaders.map(g => `<span class="tagchip">loves ${esc(g.genre)} (${g.avg}/10)</span>`).join('')}
    </div>
    <div class="rec-list">
      ${r.items.map(x => `
      <a class="rec" href="#/movie/${esc(x.movie.slug)}">
        <div class="rthumb">${posterHTML(x.movie)}</div>
        <div class="rbody">
          <div class="rt">${esc(x.movie.title)} <span style="color:var(--gray)">${esc(x.movie.year)}</span></div>
          <div class="rm">${esc(x.movie.genres.slice(0, 3).join(', '))}</div>
          <ul>${x.reasons.map(w => `<li>${esc(w)}</li>`).join('')}</ul>
        </div>
        <div class="match"><b>${Math.round(x.score * 100)}%</b><span>match</span></div>
      </a>`).join('')}
    </div>`;
  } catch (e) {
    if (e.status === 401) {
      body.innerHTML = `<div class="empty"><b>Sign in to get suggestions</b>
        <br><a class="btn btn-sm" href="#/account">Go to sign in</a></div>`;
    } else body.innerHTML = `<div class="empty"><b>${esc(e.message)}</b></div>`;
  }
}

/* ---------- how our AI works ---------- */
async function pageAI() {
  let ev;
  try { ev = await API.evaluation(); }
  catch (e) {
    $('#app').innerHTML = `<div class="empty" style="margin-top:24px"><b>Test results are not loaded</b>${esc(e.message)}</div>`;
    return;
  }
  const s = ev.sentiment, r = ev.recommendations, d = ev.dataset;
  $('#app').innerHTML = `
  <div style="padding-top:18px">
    <div class="sec-head"><h2>How our AI works</h2></div>
    <p class="sec-intro">When you write a review on a movie page, our program reads the words
    and decides if the review sounds positive or negative. It saves that tag with your review.
    We taught it with ${d.train_size.toLocaleString()} real reviews from the dataset.
    On reviews it has never seen, it gets about 17 out of 20 right.</p>

    <div class="metric-grid">
      <div class="metric"><b>${s.accuracy}%</b><span>reviews it gets right (accuracy)</span></div>
      <div class="metric"><b>${s.precision}%</b><span>said positive and was right (precision)</span></div>
      <div class="metric"><b>${s.recall}%</b><span>found the positive ones (recall)</span></div>
      <div class="metric"><b>${s.f1}%</b><span>F1 score (mix of the two above)</span></div>
    </div>

    <div class="chartbox">
      <h3>How we tested the review reader</h3>
      <div class="cnote">We kept ${d.test_size.toLocaleString()} reviews out of the training and used
      them as a test. The AI had never seen them before. Test set size:
      ${d.test_size.toLocaleString()} reviews (${d.split_rule}).</div>
      ${hbars([['Got them right', s.accuracy], ['Said positive, was right', s.precision],
               ['Found the positive ones', s.recall], ['F1 score', s.f1]])}
      <div class="tblwrap">
        <table class="data">
          <thead><tr><th></th><th>AI said positive</th><th>AI said negative</th></tr></thead>
          <tbody>
            <tr><td><b>Was positive</b></td><td>${s.confusion.tp.toLocaleString()}</td><td>${s.confusion.fn.toLocaleString()}</td></tr>
            <tr><td><b>Was negative</b></td><td>${s.confusion.fp.toLocaleString()}</td><td>${s.confusion.tn.toLocaleString()}</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="chartbox">
      <h3>How we tested the recommendations</h3>
      <div class="cnote">We built ${r.users} pretend users from our movie table and their review scores.
      We hid one liked movie at a time and checked if it came back in the top 10 out of ${r.candidates} movies.</div>
      ${hbars([['Came back in top 10 (ours)', r.hit_at_10], ['Came back in top 10 (random)', r.hit_at_10_random, 'var(--gray2)'],
               ['Bad movies pushed to the bottom', r.buried_rate, 'var(--pos)']])}
      <div class="tblwrap">
        <table class="data">
          <thead><tr><th>What we measured</th><th>Ours</th><th>Random guessing</th></tr></thead>
          <tbody>
            <tr><td>Hidden liked movie back in top 10</td><td>${r.hit_at_10}%</td><td>${r.hit_at_10_random}%</td></tr>
            <tr><td>Where it landed on average (MRR)</td><td>${r.mrr}</td><td>${r.mrr_random}</td></tr>
            <tr><td>Movies they hated, pushed to the bottom half</td><td>${r.buried_rate}%</td><td>50%</td></tr>
          </tbody>
        </table>
      </div>
      <p class="cnote" style="margin-top:10px">In plain words: hide a movie someone liked, and we bring
      it back in the top 10 about 4 times out of 10. Random guessing would do it less than 1 time out of 10.</p>
    </div>

    <div class="chartbox">
      <h3>When it gets it wrong</h3>
      <div class="cnote">These are its most confident mistakes on the test set.
      Sarcasm is where a word-counter struggles.</div>
      ${s.failure_cases.map(f => `
        <div class="failbox">
          <q>${esc(f.text.slice(0, 260))}${f.text.length > 260 ? '...' : ''}</q>
          <div class="fine"><b>True label:</b> ${f.true_label === 'pos' ? 'positive' : 'negative'} ·
          <b>our AI said:</b> ${f.predicted === 'pos' ? 'positive' : 'negative'} ·
          <b>how sure it was:</b> ${Math.round(f.confidence)}%</div>
        </div>`).join('')}
      <p class="cnote" style="margin-top:12px"><b>What we did about it:</b> we taught it that a "not"
      flips the next few words, so "not good" now counts as negative. That fixed the simple cases.
      The rest are jokes and sarcasm, where the words read one way and the writer means the other.
      A bigger model would score higher but could not show you which words it used.
      Next step if we had more time: weigh words by how often they show up (TF-IDF) and try logistic
      regression, which usually adds 1 or 2 points and still shows its work.</p>
    </div>

    <div class="trybox">
      <h3>Try it yourself</h3>
      <p class="sec-intro" style="margin:4px 0 0">Write a short movie review and click Check.
      This is the same program that runs when you save a review.</p>
      <textarea id="trytxt" maxlength="1000" placeholder="For example: I did not enjoy this sequel at all. Boring from start to finish."></textarea>
      <div style="display:flex;gap:10px;margin-top:10px;align-items:center;flex-wrap:wrap">
        <button class="btn btn-sm" id="trybtn" type="button">Check</button>
        <span id="tryout" style="font-size:14px"></span>
      </div>
    </div>
  </div>`;
  $('#trybtn').addEventListener('click', async () => {
    const t = $('#trytxt').value.trim();
    if (t.length < 3) { $('#tryout').textContent = 'Write a few words first.'; return; }
    try {
      const c = await API.classify(t);
      const pos = c.label === 'pos';
      $('#tryout').innerHTML = `<span class="tagchip ${pos ? 'pos' : 'neg'}">${pos ? 'positive' : 'negative'}</span>
        <span class="tagchip ai">${Math.round(c.confidence)}% sure</span>
        ${c.top.slice(0, 4).map(w => `<span class="ai-word">${esc(w.token)}</span>`).join('')}`;
    } catch (e) { $('#tryout').textContent = e.message; }
  });
}

/* ---------- account ---------- */
async function pageAccount() {
  if (S.user) {
    const prof = await API.myProfile().catch(() => null);
    $('#app').innerHTML = `
    <div style="padding-top:18px;max-width:860px">
      <div class="sec-head"><h2>Hi, ${esc(S.user.name)}</h2></div>
      <div class="metric-grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
        <div class="metric"><b style="font-size:16px;word-break:break-all">${esc(S.user.email)}</b><span>your account</span></div>
        <div class="metric"><b>${prof ? prof.stats.n : '—'}</b><span>ratings</span></div>
        <div class="metric"><b>${prof ? prof.stats.avg : '—'}</b><span>average score given</span></div>
        <div class="metric"><b>${prof ? prof.stats.reviewed : '—'}</b><span>reviews the AI read</span></div>
      </div>
      ${prof && prof.rows.length ? `
      <div class="tblwrap">
        <table class="data">
          <thead><tr><th>Movie</th><th>My score</th><th>What the AI said</th><th>My review</th><th></th></tr></thead>
          <tbody>
          ${prof.rows.map(x => `<tr>
            <td><a href="#/movie/${esc(x.slug)}">${esc(x.title)}</a></td>
            <td><b>${x.score}</b>/10</td>
            <td>${sentChips(x.sentiment, x.conf, x.source)}</td>
            <td>${x.text ? esc(x.text.slice(0, 80)) + (x.text.length > 80 ? '...' : '') : '<span style="color:var(--gray2)">no written review</span>'}</td>
            <td><a class="moredet" href="#/movie/${esc(x.slug)}">Change</a></td>
          </tr>`).join('')}
          </tbody>
        </table>
      </div>` : `<div class="empty"><b>No ratings yet</b>
        Rate a few movies and your suggestions turn on.<br><br><a class="btn btn-sm" href="#/movies">Browse Movies</a></div>`}
    </div>`;
    return;
  }
  $('#app').innerHTML = `
  <div style="padding-top:18px">
    <div class="sec-head"><h2>Sign in</h2></div>
    <p class="sec-intro">An account keeps your ratings, your reviews and your suggestions.
    ${window.__EMBEDDED__ ? 'In this offline demo, your account lives in this browser only.' : 'Passwords are scrambled with bcrypt on our server.'}</p>
    <div class="auth-grid">
      <div class="authbox">
        <h3>Sign in</h3>
        <div class="hint">Demo account: demo@movieranker.test / demo1234</div>
        <label for="li-email">Email</label><input id="li-email" type="email" autocomplete="email">
        <label for="li-pass">Password</label><input id="li-pass" type="password" autocomplete="current-password">
        <p class="err" id="li-err"></p>
        <button class="btn btn-wide" id="li-btn" type="button">Sign in</button>
      </div>
      <div class="authbox">
        <h3>Create an account</h3>
        <div class="hint">Your name, your email, and a password of 8 or more characters.</div>
        <label for="re-name">Your name</label><input id="re-name" autocomplete="name">
        <label for="re-email">Email</label><input id="re-email" type="email" autocomplete="email">
        <label for="re-pass">Password</label><input id="re-pass" type="password" autocomplete="new-password">
        <p class="err" id="re-err"></p>
        <button class="btn-outline btn-wide" id="re-btn" type="button">Create account</button>
      </div>
    </div>
    <div class="note">This is the client-server part of the project: Node.js and Express on the
    server, SQLite for the data. Your ratings and reviews go into the database.</div>
  </div>`;
  $('#li-btn').addEventListener('click', async () => {
    try {
      S.user = await API.login($('#li-email').value.trim(), $('#li-pass').value);
      renderHead(); toast('Welcome back, ' + S.user.name + '.', 'ok');
      location.hash = S.pending || '#/movies';
      S.pending = null;
    } catch (e) { $('#li-err').textContent = e.message; }
  });
  $('#re-btn').addEventListener('click', async () => {
    try {
      S.user = await API.register($('#re-name').value.trim(), $('#re-email').value.trim(), $('#re-pass').value);
      renderHead(); toast('Account created. Welcome, ' + S.user.name + '.', 'ok');
      location.hash = S.pending || '#/movies';
      S.pending = null;
    } catch (e) { $('#re-err').textContent = e.message; }
  });
}

/* ---------- routing ---------- */
function route() {
  const h = location.hash || '#/';
  const parts = h.replace(/^#\//, '').split('/');
  window.scrollTo(0, 0);
  if (parts[0] === 'movie' && parts[1]) { pageMovie(parts[1]); document.title = 'A movie · MovieRanker'; }
  else if (parts[0] === 'movies') { pageBrowse(); document.title = 'Browse Movies · MovieRanker'; }
  else if (parts[0] === 'top') { pageTop(); document.title = 'Top 10 · MovieRanker'; }
  else if (parts[0] === 'foryou') { pageForYou(); document.title = 'For You · MovieRanker'; }
  else if (parts[0] === 'ai') { pageAI(); document.title = 'How Our AI Works · MovieRanker'; }
  else if (parts[0] === 'account') { pageAccount(); document.title = 'Sign in · MovieRanker'; }
  else { pageHome(); document.title = 'MovieRanker — movie ratings from 50,000 real reviews'; }
  const key = parts[0] || '/';
  $$('.navbar a').forEach(a => a.classList.toggle('active', a.dataset.route === key));
}

window.addEventListener('hashchange', route);
(async function boot() {
  try { S.user = await API.me(); } catch (e) { S.user = null; }
  renderHead();
  route();
})();
