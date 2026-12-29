# HireWise

HireWise is a recruiter decision-support application. Upload text PDFs and DOCX files, rank candidate evidence against a job rubric, and record reviewer decisions and notes. Scores include supporting excerpts. Candidate review, sorting, search and filtered CSV/XLSX export are available in the results view.

## Local setup

Use Node `24.22.3` (see `.nvmrc`), Docker with Compose, and Poppler with `pdftotext` on PATH. Install Poppler with your platform package manager, such as `sudo apt-get install poppler-utils` on Debian or Ubuntu.

```sh
docker compose up -d --wait
npm ci --prefix backend
npm ci --prefix frontend
cp backend/.env.example backend/.env
```

Set `JWT_SECRET` in `backend/.env` using a random value from `openssl rand -hex 32`. Compose starts a MongoDB replica set on port 27019 and Redis on port 6379. The API requires transaction-capable MongoDB. Existing databases should be backed up and checked for duplicate candidate rows sharing a session and linked resume before upgrading. Review ownership and preserve human decisions when reconciling any duplicates.

From the repository root, start the API and the resume worker together.

```sh
npm run start:local --prefix backend
```

Wait for both `API ready on port 4000` and `Resume worker ready`. Leave that terminal running and start the frontend in a second one.

```sh
npm start --prefix frontend
```

Open `http://localhost:3000`, register a local user and upload synthetic documents. The API defaults to port 4000 and allows the origin configured in `CLIENT_URL`. Set `REACT_APP_API_URL` when hosting on another origin. Use `/health` for process liveness and `/ready` for database readiness.

## Verification

```sh
npm test --prefix backend
npm run evaluate --prefix backend
CI=true npm run build --prefix frontend
```

For integration and browser checks, start the API on port 4100 with `CLIENT_URL=http://localhost:3100`. Start the worker with the same test `MONGO_URI` and use a separate Redis database or instance if a development worker is running. Start the frontend on port 3100 with `REACT_APP_API_URL=http://localhost:4100`. Set `TEST_DB_URI` to the same disposable replica-set database the API uses, then run `npm run test:integration --prefix backend`. Install Playwright Chromium from `frontend` with `npx playwright install chromium` and run `npm run test:e2e --prefix frontend`. CI performs these steps.

## Resume uploads

Choose up to 20 PDF or DOCX resumes (5 MiB per file), enter the job description and select **Start Screening**. Once the upload finishes, you can close the tab. The worker reads the files and ranks the candidates. Later, sign in and open the session from the dashboard. On the same browser, **Check Results** on the upload page also takes you back to your last upload.

MongoDB holds the uploaded files, per-file progress and ranked results. BullMQ uses Redis to track which batches are waiting or running and when to retry them. The worker removes each original file after processing it.

If a batch stops moving, check that Redis is running and look for `Resume worker ready` in the backend logs. The API can accept a batch during an outage. The worker picks it up after recovery if it is still within the 24-hour upload window. Completed screening results follow the session retention settings below.

When running the processes separately, use `npm start --prefix backend` for the API and `npm run worker --prefix backend` for the worker. Give both the same `MONGO_URI` and install Poppler on both hosts. Set `REDIS_URL` on the worker. Keep Redis private, enable persistence and use the `noeviction` policy. Give each environment its own Redis database or instance.

## Usage limits

PDFs need extractable text. OCR and legacy DOC are outside the supported formats. Skill and qualification recognition is rule-based and depends on vocabulary and context. Use a recruiter to review evidence and decide status. New uploads retain derived data and excerpts. Contact details, evidence and exports still need a deployment-specific privacy and retention policy.

## Deployment and retention

The frontend uses Vite. Its production bundle is written to `frontend/build`. Set `REACT_APP_API_URL` at build time and route SPA paths to `index.html`. The API checks Poppler and transaction-capable MongoDB during startup. Run `node scripts/preflight.js` from the backend directory against an existing database before an upgrade. It reports duplicate candidate/document links and legacy full-text records without changing them. Back up the database and reconcile duplicates with the reviewer before building the unique index.

Set `ABANDONED_DRAFT_HOURS` to expire pending import drafts without candidates. Set `COMPLETED_SESSION_RETENTION_DAYS` to expire completed sessions after the configured period without a session update. Both default to zero (disabled). An hourly sweep rechecks eligibility and removes linked records transactionally, up to 100 eligible sessions per policy per pass. Exported files are controlled by their recipients. Choose retention periods with the data owner before enabling deletion.
