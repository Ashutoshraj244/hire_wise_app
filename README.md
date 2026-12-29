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

Start the API and worker together, then start the frontend in a second terminal.

```sh
npm run start:local --prefix backend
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

Batch uploads are saved in MongoDB and picked up by the resume worker. The upload page shows progress and lets the same user check results after reopening the page on the same browser. The worker reads the files and ranks candidates even after the tab closes. Open the session from the dashboard to see the results.

Redis is used by BullMQ for job IDs, locks, and retries. Resume files, progress, and screening results are stored in MongoDB. The worker deletes the file bytes as each file finishes. Bulk upload records expire after 24 hours, and deleting the screening session deletes its upload records.

For a deployment, run the worker alongside the API with the same `MONGO_URI` and Poppler installed. Set `REDIS_URL` on the worker. Keep Redis private, enable persistence and use the `noeviction` policy. Use a separate Redis database or instance for each environment. While Redis or the worker is down, the API can still accept uploads. The worker picks them up when it comes back.

## Usage limits

PDFs need extractable text. OCR and legacy DOC are outside the supported formats. Skill and qualification recognition is rule-based and depends on vocabulary and context. Use a recruiter to review evidence and decide status. New uploads retain derived data and excerpts. Contact details, evidence and exports still need a deployment-specific privacy and retention policy.

## Deployment and retention

The frontend uses Vite. Its production bundle is written to `frontend/build`. Set `REACT_APP_API_URL` at build time and route SPA paths to `index.html`. The API checks Poppler and transaction-capable MongoDB during startup. Run `node scripts/preflight.js` from the backend directory against an existing database before an upgrade. It reports duplicate candidate/document links and legacy full-text records without changing them. Back up the database and reconcile duplicates with the reviewer before building the unique index.

Set `ABANDONED_DRAFT_HOURS` to expire pending import drafts without candidates. Set `COMPLETED_SESSION_RETENTION_DAYS` to expire completed sessions after the configured period without a session update. Both default to zero (disabled). An hourly sweep rechecks eligibility and removes linked records transactionally, up to 100 eligible sessions per policy per pass. Exported files are controlled by their recipients. Choose retention periods with the data owner before enabling deletion.
