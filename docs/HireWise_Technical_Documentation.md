# HireWise technical documentation

HireWise is an Express and MongoDB modular monolith with a React single-page client. The document parser extracts job-relevant evidence, and the scorer helps a recruiter prioritize review. The recruiter owns the hiring decision.

## Data and security

A User owns Jobs and ScreeningSessions. Each ScreeningSession references its Job. Resumes and Candidates belong to a session, with an optional unique candidate-to-resume relationship within that session. The session stores a revision, latest run state, published rubric, and summary. A partial uniqueness constraint protects resume content digests and draft import keys from duplication. Candidate lookup and export check session ownership through the shared middleware. Creation additionally validates linked resources.

Authentication uses bcrypt hashes and four-hour JWTs signed with an explicit environment key. The client holds auth data in tab-scoped storage. The API rate-limits public authentication routes using shared expiring MongoDB counters and sets CORS from explicit deployment origins. Error mapping shields internal messages and treats invalid input and conflicts as client errors. Sign-out revokes the individual token through an expiring digest. Tokens remain readable by same-origin JavaScript.

## Ingestion and retention

The client creates a job and session in one transaction and supplies a retry key. Upload middleware bounds file count, file size, field size and concurrent requests. The parser checks signatures and extensions. PDF extraction runs `pdftotext` with a timeout and output cap. DOCX extraction opens only a bounded `word/document.xml` entry, reads Word text nodes, and rejects document type declarations. Empty and image-only documents return actionable errors. A batch records per-file outcomes and a digest prevents duplicate stored resumes. New uploads retain derived signals and short evidence excerpts together with necessary parsed fields. Staged attachments expire after an hour and enter ranking only after finalization. Session deletion removes linked candidates and resumes transactionally. Legacy extracted text can still be read for rescoring and requires a separate retention decision.

## Execution and publication

A run claims a two-minute lease and stores a token. A concurrent caller receives a conflict while a claim is active. A later attempt can reclaim an expired lease. Publication checks the token and obtains a write on the owning session in the same transaction as the candidate, rank and summary changes. Related writes share the parent write boundary. A failed run returns a safe error and releases its claim when the server can persist the failure. If the process stops abruptly, lease expiration enables recovery. Existing rankings remain visible until commit. Stable tie-breaking uses candidate ID. The application uses a MongoDB replica set to support these guarantees and retains only the latest published result.

## Ranking

Reviewer-confirmed fields override conflicting extracted signals on creation and rerun. Atomic rubric edits publish job changes, weights and ranks in the same transaction. The scorer reads required and optional skills from description headings and canonicalizes variants such as JS and JavaScript. It uses bounded excerpts as signals and separates observed negation, missing evidence and insufficient qualifications. Stated experience and degree criteria contribute only when present in the rubric. Per-group weights total 100 and are normalized over active criteria. Each item contributes a fraction of its normalized weight. The run stores scorer version, a rubric hash and the corresponding description and weights. Scores remain deterministic for the same evidence and rubric. Evidence vocabularies and contextual interpretation have known limits. Reviewer status is stored independently and survives rescoring.

## Frontend and verification

Results routes include a session ID. Results fetch bounded pages from the server and retry if the revision changes between pages. Stale effects abort, candidate rows stay in memory, and exports use the filtered session dataset. Native dialogs provide focus containment and Escape behavior. The API filters, sorts and paginates the results table. The dashboard loads aggregate bands and one top candidate. Export fetches the matching rows across snapshot-checked pages. Very large browser exports still require memory proportional to the selected rows.

See the README for local commands, the implementation log for verification and the ranking evaluation for data, metrics and limitations. The default list query used the session/score/ID index in the verified sample. The API exposes liveness and database-sensitive readiness. It drains HTTP connections and disconnects the database on shutdown.
