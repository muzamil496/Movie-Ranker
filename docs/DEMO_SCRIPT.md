# MovieRanker — 2-minute demo script

Matches the recorded walkthrough (`demo-movieranker.webm`). Each beat has a
timestamp and the one sentence to say. Total ≈ 2 minutes.

| Time | Screen | Say / do |
| --- | --- | --- |
| 0:00 | **Home** | "MovieRanker — every rating here is computed from 50,000 real movie reviews. The hero shows the most-talked-about film; trending and top-rated rows come straight from the corpus." |
| 0:15 | **Search** | Type `dark knight` in the hero search → results. "Search, genre filters, sorting and pagination all run server-side against the movies table." |
| 0:30 | **Movie detail** | Open *The Dark Knight*. "Each page shows how many reviews mention the film, the sentiment split of those mentions, and real review excerpts from the dataset." |
| 0:45 | **Account** | Sign in `demo@movieranker.test / demo1234`. "Accounts use bcrypt-hashed passwords and cookie sessions — this is the client-server core." |
| 0:55 | **Rate + review** | Back on the movie: pick **9**, type *"A gripping crime epic — the tension never lets up and the performance is legendary."*, submit. "The AI feature: our Naive Bayes model, trained on 45,000 of the reviews, just read this review — positive at 97% — and stored the tag with the rating, showing the words that decided it." |
| 1:20 | **For You** | "Recommendations are explainable: this pick blends genre affinity, co-mentions from the corpus, and the reviewer verdict — every card lists its reasons, no black box." |
| 1:35 | **Top Charts** | "Leaderboards come from the data: reviewer verdicts for films with clean review pools, and most-referenced across all 50,000 reviews." |
| 1:45 | **The AI page** | Scroll to the try-it box, type *"This was a boring, badly acted mess and I did not enjoy a single minute."* → classify. "The same model runs live here — note the negation handling: 'did not enjoy' pushes it to negative at 100%. Metrics below: 85.5% accuracy on a 5,000-review held-out test set, including our most confident wrong answers." |
| 2:00 | End | "Everything you saw is reproducible: `npm run seed` retrains and re-evaluates from the public dataset. Thanks!" |

## Q&A prep (the self-check questions)

- **One route**: `POST /api/movies/:slug/reviews` — validates 1–10 rating,
  classifies the text with `src/model.js`, inserts the review and upserts the
  rating in one SQLite transaction (`src/routes/reviews.js`).
- **One database query**: the movie detail page —
  `SELECT m2.slug, m2.title ... FROM sim s JOIN movies m2 ON m2.id = s.b
  WHERE s.a = ? ORDER BY s.jac DESC LIMIT 6` — joins the co-mention graph to
  build the "mentioned together with" row (`src/routes/movies.js`).
- **One metric**: Hit@10 = 42.1% — hide a movie a user liked, re-run the
  engine, and it returns that movie in its top 10 of 151 candidates 42% of the
  time, versus 6.6% for random ordering.
