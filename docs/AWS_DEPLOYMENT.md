# Deploying MovieRanker on AWS EC2 (free tier)

This guide deploys the whole app on one **t2.micro** instance — inside the AWS
free tier (750 hours/month of t2.micro for the first 12 months of an account).
Total expected cost while demoing: **$0**. Set the billing alarm anyway: it is
part of the assignment and it protects you if anything is left running past
the free-eligible window.

## 1. Launch the instance

1. AWS Console → **EC2 → Launch instance**.
2. Name: `movieranker`.
3. AMI: **Ubuntu Server 24.04 LTS** (free tier eligible).
4. Instance type: **t2.micro** (2 vCPU burstable, 1 GB RAM — enough; the model
   is a 0.9 MB JSON file and SQLite needs no separate service).
5. Key pair: create `movieranker-key.pem`, keep it safe.
6. Network settings → **Create security group** `movieranker-sg` allowing:
   - SSH (22) from *My IP* only
   - HTTP (80) from *Anywhere* (we run the app on port 3000; port 80 is spare
     if you later put a reverse proxy in front)
   - Custom TCP **3000** from *Anywhere* (the app port)
7. Storage: default 8 GiB gp3.
8. Launch, then connect: `ssh -i movieranker-key.pem ubuntu@<PUBLIC-IP>`.

## 2. Install Node.js and the app

```bash
sudo apt update && sudo apt install -y curl git unzip build-essential
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
source ~/.bashrc && nvm install 20

git clone https://github.com/<your-account>/movieranker.git
cd movieranker
npm install                # better-sqlite3 compiles here — build-essential covers it

cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # -> SESSION_SECRET
nano .env                  # paste the generated secret; keep DEMO_PASSWORD
```

Seed and smoke-test:

```bash
npm run seed:download      # ~1 minute: downloads the Kaggle CSV, trains, evaluates
npm run smoke              # 26 assertions — all must PASS before you demo
```

## 3. Run as a service (systemd)

`sudo nano /etc/systemd/system/movieranker.service`:

```ini
[Unit]
Description=MovieRanker Express app
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/movieranker
Environment=NODE_ENV=production
ExecStart=/home/ubuntu/.nvm/versions/node/v20.*/bin/node src/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now movieranker
systemctl status movieranker --no-pager
```

The site is now live at **http://<PUBLIC-IP>:3000** — open it in a private
browser window and run the self-check: sign in with `demo@movieranker.test /
demo1234`, rate a movie, submit a review and watch the AI classification card.

(For a public URL on port 80, the simplest free-tier option later is nginx or
Caddy as a reverse proxy — not required for this assignment.)

## 4. Billing alarm (do this before the demo)

1. AWS Console → top-right account menu → **Billing and Cost Management**.
2. Left sidebar → **Billing preferences** → enable *AWS Free Tier alerts*
   (email when forecasted to exceed free tier).
3. Left sidebar → **Alarms → Billing → Create billing alarm**:
   - Metric: `Total estimated charges`
   - Condition: *Static*, **Greater than $1**
   - Notification: new SNS topic → your email → confirm the subscription mail.
4. Note the alarm in your report — "a $1 billing alarm is configured" is an
   assignment requirement.

## 5. Teardown after the presentation (REQUIRED)

Run through this checklist so nothing keeps billing:

- [ ] **CloudWatch**: delete the billing alarm + SNS topic.
- [ ] **EC2 → Instances**: *Terminate* (not stop) `movieranker`.
- [ ] **EC2 → Security Groups**: delete `movieranker-sg`.
- [ ] **EC2 → Key Pairs**: delete `movieranker-key` (after you no longer need it).
- [ ] **Elastic IPs**: if you attached one, release it (an idle elastic IP
      bills hourly).
- [ ] Verify in Billing → Bills: $0.00 for the month.

The data itself is safe — everything regenerates from the repo with
`npm run seed:download`, and the 2-minute demo video plus the offline
`MovieRanker.html` build keep working after teardown.

## Alternative: run the offline demo instead

If you do not want a live URL, the assignment accepts a recorded demo: use
`demo-movieranker.webm` (2-minute walkthrough) and `MovieRanker.html`
(single-file build, works without any server) from the submission package.
