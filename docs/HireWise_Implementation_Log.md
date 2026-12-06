# HireWise implementation log

Base revision `b19798d`. Implementation branch `implementation/reliable-screening`.

- [x] Phase 1. Owner scoping, signing configuration, throttling, demo cleanup, API origin and compatible dependency changes.
- [x] Phase 2. Separate automated recommendations and recruiter decisions. Validate inputs and protect exports.
- [x] Phase 3. Replace failing PDF path, bound DOCX extraction, deduplicate ingestion and expire staged files.
- [x] Phase 4. Read complete revision-consistent results, add deep links, remove persisted results and improve modal behavior.
- [x] Phase 5. Claim and recover runs, serialize session writes and publish candidates and aggregates transactionally.
- [x] Phase 6. Add deterministic rubric, explanations and versioned snapshots.
- [x] Phase 7. Compare baseline and rubric on synthetic data and record both accuracy and time.
- [x] Phase 8. Add Node pin, replica-set setup, readiness, shutdown and CI workflow. Run local regression checks.

## Verification and review

Five unit checks, two integration checks and one Chromium end-to-end check passed. The browser case screened both document formats, searched across 103 candidates after reload, downloaded filtered CSV and XLSX, and dismissed the detail dialog with Escape. An initial dialog visibility regression was fixed by sizing the native dialog to its fixed-position contents, then rerunning the same assertion. The strict CRA production build passed. The default MongoDB list query used `sessionId_1_score_-1__id_1` and examined 20 documents to return 20.

Independent review identified mixed rubric revisions on manual insertion, stale attachment state, degree and negation misclassification, differing upload limits and pagination consistency. The branch addresses these through published rubric reuse, transactionally recalculated ranks, draft reset, narrower evidence matching, shared upload limits and revision checks. The DOCX parser was changed to read only the bounded document body. Existing deployments must preflight duplicate legacy links before building the unique index. The previous cloud onboarding settings use standalone MongoDB and describe the original branch. Use the branch README for replica-set and Poppler setup.

## Findings at the initial review

The audit found 5 backend runtime package entries (2 critical, 1 high, 1 moderate, 1 low) and 17 frontend runtime entries (6 high, 11 moderate). The full frontend audit reported 333 entries, including the CRA build tree. Counts are registry-reported package entries and include transitive or meta-vulnerabilities. Remaining entries involve Express dependencies, Router, Tailwind and tooling, among others. A production release needs applicability review and supported updates. No production deployment, load test, independent ranking labels, or comprehensive accessibility sweep was part of local verification. The corrections register documents partial findings individually.

## Follow-up fixes and verification

Reviewer corrections survive rescoring, document counts distinguish manual candidates, and missing experience remains unknown. The browser uses server-side table pagination, validates downloaded workbook cells in CI and navigates away from deleted pipelines. Edit-and-run publication rolls back on failure. Import and manual candidate retries are keyed. Auth counters and token revocations are shared across instances. The frontend moved to Vite and the API moved to Express 5. Fresh full audits of both lockfiles reported zero findings. Seven scorer/parser checks, seven database/API workflows and a Chromium workflow passed locally, including retention cleanup that preserves active sessions and shared jobs.
