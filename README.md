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

Set `JWT_SECRET` in `backend/.env` using a random value from `openssl rand -hex 32`. Compose provides a local replica set on port 27019. The API requires transaction-capable MongoDB. Existing databases should be backed up and checked for duplicate candidate rows sharing a session and linked resume before upgrading. Review ownership and preserve human decisions when reconciling any duplicates.

Run `npm start --prefix backend` and `npm start --prefix frontend` in separate terminals. Open `http://localhost:3000`, register a local user and upload synthetic documents. The API defaults to port 4000 and allows the origin configured in `CLIENT_URL`. Set `REACT_APP_API_URL` when hosting on another origin. Use `/health` for process liveness and `/ready` for database readiness.

## Verification

```sh
npm test --prefix backend
npm run evaluate --prefix backend
CI=true npm run build --prefix frontend
```

For integration and browser checks, start the API on port 4100 with `CLIENT_URL=http://localhost:3100`. Start the frontend on port 3100 with `REACT_APP_API_URL=http://localhost:4100`. Set `TEST_DB_URI` to the same disposable replica-set database the API uses, then run `npm run test:integration --prefix backend`. Install Playwright Chromium from `frontend` with `npx playwright install chromium` and run `npm run test:e2e --prefix frontend`. CI performs these steps.

## Usage limits

PDFs need extractable text. OCR and legacy DOC are outside the supported formats. Skill and qualification recognition is rule-based and depends on vocabulary and context. Use a recruiter to review evidence and decide status. New uploads retain derived data and excerpts. Contact details, evidence and exports still need a deployment-specific privacy and retention policy.

- [Technical documentation](docs/HireWise_Technical_Documentation.md)
- [Ranking evaluation](docs/HireWise_Ranking_Evaluation.md)
- [Review corrections](docs/HireWise_Review_Corrections.md)
- [Implementation log](docs/HireWise_Implementation_Log.md)

## Deployment and retention

The frontend uses Vite. Its production bundle is written to `frontend/build`. Set `REACT_APP_API_URL` at build time and route SPA paths to `index.html`. The API checks Poppler and transaction-capable MongoDB during startup. Run `node scripts/preflight.js` from the backend directory against an existing database before an upgrade. It reports duplicate candidate/document links and legacy full-text records without changing them. Back up the database and reconcile duplicates with the reviewer before building the unique index.

Set `ABANDONED_DRAFT_HOURS` to expire pending import drafts without candidates. Set `COMPLETED_SESSION_RETENTION_DAYS` to expire completed sessions after the configured period without a session update. Both default to zero (disabled). An hourly sweep rechecks eligibility and removes linked records transactionally, up to 100 eligible sessions per policy per pass. Exported files are controlled by their recipients. Choose retention periods with the data owner before enabling deletion.
