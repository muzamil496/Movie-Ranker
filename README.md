# MovieRanker

Movie ratings from 50,000 real reviews — a client-server course project.

MovieRanker is a three-tier web application (browser SPA → Express API → SQLite) where
every score, chart and recommendation is computed from one public dataset: the
[Kaggle IMDB Dataset of 50K Movie Reviews](https://www.kaggle.com/datasets/lakshmi25npathi/imdb-dataset-of-50k-movie-reviews).
The AI feature is a Naive Bayes sentiment classifier **trained on that same dataset**:
every review a member submits is classified before it is stored, with the deciding
words shown next to the result.

## Screenshots

| Home | Rate + review (the AI reads it) |
| --- | --- |
| ![Home page](docs/screenshots/01-home.jpg) | ![Review submitted, AI result](docs/screenshots/04-review-submitted-ai.jpg) |
| ![Recommended for you](docs/screenshots/05-for-you.jpg) | ![How our AI works](docs/screenshots/06-ai-evaluation.jpg) |

## Features

- **Discover** — 151 movie pages with real review excerpts, mention statistics,
  reference sentiment and a "reviewer verdict" for films with clean review pools
- **Rate & review** — 1–10 score plus optional written review; the AI model tags the
  review's sentiment on submit and shows its evidence (top contributing words)
- **Top 10** — reviewer verdicts, most-talked-about, and your personal ranking
- **For You** — explainable recommendations (genre affinity + corpus co-mentions +
  verdicts), each pick listing its reasons
- **The AI page** — live classifier playground, evaluation metrics with charts, and
  the model's most confident wrong answers
- **Accounts** — bcrypt-hashed passwords, cookie sessions, login throttling

## Quick start

```bash
git clone <your-fork-url> movieranker && cd movieranker
npm install
cp .env.example .env          # then edit SESSION_SECRET (see the file)
npm run seed:download         # downloads the Kaggle CSV, builds the DB, trains the model
npm start                     # http://localhost:3000
```

Demo accounts (seeded, convenience only — the password is set by `DEMO_PASSWORD`):

| email | password | state |
| --- | --- | --- |
| `demo@movieranker.test` | `demo1234` | empty, ready to demo |
| `alex@movieranker.test` | `demo1234` | 6 ratings + reviews (good for For You) |
| `sam@movieranker.test` | `demo1234` | 4 ratings |

`npm run seed` re-trains the model and rebuilds the database from scratch
(deterministic: same split, same numbers). `npm run smoke` runs a 28-assertion
endpoint test covering auth, review submission with AI classification,
rankings, recommendations, evaluation and error paths.

## Working as a team

The repo keeps one shared history on GitHub. Each member:

```bash
git pull --rebase origin main        # before starting
# ...make changes...
git add -A && git commit -m "what changed"
git push origin main
```

Set your own name on your machine first (`git config user.name "Your Name"`,
`git config user.email "you@example.com"`), so the history shows who did what.

## Configuration

All secrets and environment-specific values live in `.env` (git-ignored).
Never commit `.env`; see `.env.example` for every key and how to generate
`SESSION_SECRET`.

## API overview

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register` / `login` / `logout` | account + session management |
| GET | `/api/auth/me` / `profile` | session user; own ratings + AI-tagged reviews |
| GET | `/api/movies?search&genre&sort&limit&offset` | server-side filtering, sorting, pagination |
| GET | `/api/movies/:slug` | detail: corpus reviews, member reviews, neighbours, my score |
| POST | `/api/movies/:slug/reviews` | rate 1–10 + optional text; **AI sentiment on submit** |
| PUT / DELETE | `/api/reviews/:id` | edit / remove own review |
| GET | `/api/rankings?type=verdict\|refs\|mine` | community leaderboards |
| GET | `/api/recommendations` | explainable per-user recommendations |
| GET | `/api/evaluation` | test-set metrics, failure cases |
| POST | `/api/classify` | live demo of the trained model |

## Deployment on AWS (free tier)

Full step-by-step guide with screenshots-level detail: [docs/AWS_DEPLOYMENT.md](docs/AWS_DEPLOYMENT.md).
Short version:

1. Launch a **t2.micro** Ubuntu 24.04 EC2 instance (free tier), security group
   allowing 22 (SSH), 80 (HTTP) and 3000 (app).
2. Install Node 20+ (nvm), clone the repo, `npm install`, configure `.env`.
3. `npm run seed:download` then start with the provided systemd unit
   (`sudo systemctl enable --now movieranker`).
4. **Billing alarm**: CloudWatch → Billing → "Create billing alarm" at $1
   forecast threshold, email subscription. Free tier stays at $0.
5. **After the presentation, tear everything down** — terminate the EC2
   instance, delete the security group and the alarm (checklist in the
   deployment guide).

## Project layout

```
├── src/
│   ├── server.js            Express bootstrap (static, session, routes)
│   ├── db.js                SQLite connection + schema
│   ├── model.js             trained-model loader
│   └── routes/              auth, movies, reviews, community, evaluation
├── public/                  the SPA (also builds the offline single-file demo)
│   └── js/shared/           nb.js + engine.js — shared server/browser code
├── scripts/
│   ├── seed.js              DB build + NB training + evaluation + test set
│   └── smoke.js             28-assertion endpoint test
├── data/
│   ├── movieranker_data.json     committed: derived movie catalog (151 films)
│   ├── posters/poster_map.json   committed: poster image URLs
│   ├── model.json / evaluation.json / movieranker.db   generated by seed
│   └── evaluation/test_set.csv   5,000 labelled rows with predictions
└── docs/                    AWS deployment guide + 2-minute demo script
```

## Evaluation snapshot

| Metric | Result |
| --- | --- |
| Sentiment accuracy (5,000 held-out reviews) | 85.54% |
| Precision / Recall / F1 (positive) | 86.66% / 84.06% / 85.34% |
| Recommendation Hit@10 (leave-one-out, 60 synthetic users) | 42.1% (random: 6.6%) |
| Panned movies buried in bottom half | 83.6% |

The test set, per-row predictions, charts and the failure-case analysis are in
`data/evaluation/` and on the site's AI page; `npm run seed` reproduces them.

## Data provenance

- Reviews + sentiment labels: Kaggle IMDB 50K dataset (linked above), 25,000
  positive / 25,000 negative.
- Movie pages, mention statistics, verdict pools and the co-mention graph are
  derived from the review text by the seed pipeline (the dataset ships no titles).
- Posters are linked from public web search results for coursework use only.
