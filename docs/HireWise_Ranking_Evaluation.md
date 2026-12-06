# Ranking evaluation

Run `npm ci --prefix backend` and `npm run evaluate --prefix backend` from the repo root. The runner emits per-split metrics, elapsed milliseconds and extraction errors.

The baseline is the original parser and scorer logic from `b19798d`. It matches substrings against technology lists, awards default experience and education points, and adds Jaccard keyword overlap. The new scorer canonicalizes aliases, checks token boundaries, and weights evidence for required and preferred skills and for stated experience or education. Each contribution carries its outcome and excerpt. Weights are normalized over applicable criteria.

## Corpus and labels

`backend/evaluation/corpus.json` contains 20 synthetic profiles across four roles. Five web profiles form the development split. Fifteen infrastructure, accounts and Java profiles form the evaluation split. The corpus varies aliases, partial qualification, irrelevant terms, ordinary-word collisions, negation and unknown experience. Skill labels record intended affirmative mentions. Relevance grades use 3 for strong fit, 2 for credible partial fit, 1 for a limited match and 0 for irrelevant evidence. Labels are hand-authored judgments based on the scenario and do not derive from either scorer. The evaluation cases were separated in the runner and share authorship with the implementation, so the split provides limited independence.

Skill precision is TP/(TP+FP), recall is TP/(TP+FN), and F1 is 2TP/(2TP+FP+FN), pooled per split. Ranking metrics average by job. The relevant threshold for Precision@2 and Recall@2 is grade 2. NDCG@2 sums (2^grade−1)/log₂(rank+1) and divides by the ideal top-two sum. Ties use profile ID in the evaluator.

## Initial implementation results

| Split and engine | Skill precision | Skill recall | Skill F1 | P@2 | R@2 | NDCG@2 | Extraction + ranking |
|---|---:|---:|---:|---:|---:|---:|---:|
| Development baseline | .857 | .750 | .800 | .500 | .500 | .609 | 2.937 ms |
| Development rubric | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 1.000 | 20.238 ms |
| Evaluation baseline | .667 | .526 | .588 | .667 | .667 | .708 | 2.909 ms |
| Evaluation rubric | .950 | 1.000 | .974 | 1.000 | 1.000 | 1.000 | 4.794 ms |

The measured rubric was slower here. Timing includes regex setup effects and has no throughput interpretation. In the evaluation split it mistook “Spring semester” for a framework mention. The original missed aliases and non-technical vocabulary and mislabeled overlapping names. Synthetic scores measure agreement with this corpus. Broader occupational coverage, multilingual extraction, fairness, real hiring outcomes and calibration against independent labels remain unmeasured.

Ranking uses text fixtures to isolate the algorithm. Separate end-to-end tests verified 2/2 supported document fixtures (one text PDF and one DOCX) and correctly rejected an unsupported file in the same batch. The parser unit check rejected an image-only PDF. This fixture pass rate is format smoke coverage.

## Follow-up regression evaluation

The revised rules handle decimal experience, common negations, skill alternatives and ordinary uses of Go and Spring. The existing evaluation split now yields 1.000 for extraction F1 and NDCG@2. The Spring example informed the correction, so this rerun measures regression behavior on known cases. An independently labeled holdout is still required to estimate performance on new applications.
