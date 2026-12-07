/* Endpoint smoke test — run against a local server:
 *   node src/server.js &          # or: npm start &
 *   node scripts/smoke.js
 * Exercises every route incl. auth, review submission with AI sentiment,
 * rankings, recommendations and evaluation.
 */
const BASE = process.env.BASE_URL || 'http://localhost:' + (process.env.PORT || 3000);

async function call(method, path, body, cookies) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (cookies) headers['Cookie'] = cookies;
  const res = await fetch(BASE + path, {
    method, headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const setCookie = res.headers.get('set-cookie');
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: setCookie ? setCookie.split(';')[0] : null };
}

let cookie = null;
let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log('PASS  ' + name + (extra ? '  — ' + extra : '')); }
  else { fail++; console.log('FAIL  ' + name + (extra ? '  — ' + JSON.stringify(extra).slice(0, 300) : '')); }
}

async function main() {
  // health
  let r = await call('GET', '/api/health');
  check('health', r.status === 200 && r.data.ok);

  // movies list with server-side filtering
  r = await call('GET', '/api/movies?search=matrix&sort=refs&limit=5');
  check('movies search', r.status === 200 && r.data.items.some(m => m.slug === 'the-matrix'),
    'total=' + r.data.total);

  r = await call('GET', '/api/movies?genre=Horror&sort=verdict&limit=5');
  check('movies genre filter', r.status === 200 && r.data.items.every(m => m.genres.includes('Horror')),
    'total=' + r.data.total);

  // movie detail
  r = await call('GET', '/api/movies/the-matrix');
  check('movie detail', r.status === 200 && r.data.movie.title === 'The Matrix'
    && r.data.corpus_reviews.length > 0, 'corpus reviews=' + r.data.corpus_reviews.length);

  r = await call('GET', '/api/movies/nope-nope');
  check('movie 404', r.status === 404);

  // register + session
  const email = 'smoke-' + Date.now() + '@movieranker.test';
  r = await call('POST', '/api/auth/register', { name: 'Smoke Test', email, password: 'password123' });
  check('register', r.status === 200 && r.data.user && r.data.user.name === 'Smoke Test');
  cookie = r.cookie;

  r = await call('GET', '/api/auth/me', null, cookie);
  check('session after register', r.status === 200 && r.data.user && r.data.user.email === email);

  // duplicate register rejected
  r = await call('POST', '/api/auth/register', { name: 'Smoke Test', email, password: 'password123' });
  check('duplicate email rejected', r.status === 409);

  // weak password rejected
  r = await call('POST', '/api/auth/register', { name: 'X', email: 'x@x.test', password: 'short' });
  check('weak password rejected', r.status === 400);

  // login with wrong password
  r = await call('POST', '/api/auth/login', { email, password: 'wrong-password' });
  check('bad login rejected', r.status === 401);

  // review submission -> AI sentiment (clearly negative text)
  r = await call('POST', '/api/movies/the-blair-witch-project/reviews',
    { rating: 2, text: 'I did not enjoy this at all. Boring, tedious, a complete waste of time and I regret every minute.' }, cookie);
  const cls = r.data.classification;
  check('review submit + AI sentiment', r.status === 200 && cls && cls.label === 'neg',
    'label=' + (cls && cls.label) + ' conf=' + (cls && cls.confidence));

  // rating shows up on the movie and in the profile
  r = await call('GET', '/api/movies/the-blair-witch-project', null, cookie);
  check('my_score persisted', r.status === 200 && r.data.my_score === 2
    && r.data.user_reviews.some(x => x.mine && x.source === 'model'));

  r = await call('GET', '/api/auth/profile', null, cookie);
  check('profile lists rating', r.status === 200 && r.data.stats.n === 1 && r.data.rows[0].slug === 'the-blair-witch-project');

  // a second rating so recommendations can run
  r = await call('POST', '/api/movies/the-matrix/reviews',
    { rating: 9, text: 'Brilliant, inventive and thrilling — one of the best sci-fi films ever made.' }, cookie);
  r = await call('POST', '/api/movies/terminator-2-judgment-day/reviews',
    { rating: 8, text: 'Excellent action classic, exciting and beautifully made.' }, cookie);
  check('extra ratings stored', r.status === 200);

  r = await call('GET', '/api/recommendations?limit=5', null, cookie);
  check('recommendations', r.status === 200 && r.data.items.length > 0 && r.data.items[0].reasons.length > 0,
    'top=' + (r.data.items[0] && r.data.items[0].movie.title) + ' (' + (r.data.items[0] && r.data.items[0].score) + ')');

  // recommendations need auth
  r = await call('GET', '/api/recommendations');
  check('recommendations require auth', r.status === 401);

  // re-submitting a review for an already rated movie replaces the old one
  r = await call('POST', '/api/movies/the-matrix/reviews',
    { rating: 7, text: 'Still great fun, though I liked it a bit less this time.' }, cookie);
  check('resubmit replaces old review', r.status === 200 && r.data.review.rating === 7);
  r = await call('GET', '/api/auth/profile', null, cookie);
  check('resubmit keeps one row per movie', r.status === 200 && r.data.stats.n === 3);

  // rankings
  r = await call('GET', '/api/rankings?type=verdict');
  check('rankings verdict', r.status === 200 && r.data.rows.length === 10 && r.data.rows[0].verdict);
  r = await call('GET', '/api/rankings?type=refs');
  check('rankings refs', r.status === 200 && r.data.rows[0].slug === 'star-wars-series',
    'top=' + r.data.rows[0].title);
  r = await call('GET', '/api/rankings?type=mine', null, cookie);
  check('rankings mine', r.status === 200 && r.data.rows.length === 3);

  // evaluation + live classify
  r = await call('GET', '/api/evaluation');
  check('evaluation metrics', r.status === 200 && r.data.sentiment.accuracy > 80
    && r.data.recommendations.hit_at_10 > 10, 'acc=' + r.data.sentiment.accuracy + '% hit@10=' + r.data.recommendations.hit_at_10 + '%');

  r = await call('POST', '/api/classify', { text: 'This was an absolutely wonderful, moving masterpiece.' });
  check('live classify positive', r.status === 200 && r.data.label === 'pos' && r.data.confidence > 50,
    'conf=' + r.data.confidence);

  r = await call('POST', '/api/classify', { text: 'not good, not fun, I did not like it and would not recommend it' });
  check('live classify negation', r.status === 200 && r.data.label === 'neg', 'conf=' + r.data.confidence);

  // edit + delete own review
  const detail = await call('GET', '/api/movies/the-blair-witch-project', null, cookie);
  const myId = detail.data.user_reviews.find(x => x.mine).id;
  r = await call('PUT', '/api/reviews/' + myId,
    { rating: 3, text: 'Still not for me — tedious and repetitive overall.' }, cookie);
  check('update own review', r.status === 200 && r.data.review.rating === 3);
  r = await call('DELETE', '/api/reviews/' + myId, {}, cookie);
  check('delete own review', r.status === 200);
  r = await call('GET', '/api/auth/profile', null, cookie);
  check('rating removed with review', r.status === 200 && r.data.stats.n === 2);

  // logout kills session
  r = await call('POST', '/api/auth/logout', {}, cookie);
  check('logout', r.status === 200);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('smoke test crashed:', e.message); process.exit(1); });
