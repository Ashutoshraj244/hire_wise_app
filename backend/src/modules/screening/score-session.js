const { createHash } = require('node:crypto');
const { summarize } = require('../../lib/session-store');
const Job = require('../jobs/job.model');
const { fail } = require('../../middleware/resources');
const { VERSION, scoreEvidence, evidence, profileEvidence } = require('../../lib/scorer');
const Resume = require('../resumes/resume.model');
const Candidate = require('../candidates/candidate.model');

async function scoreSession(session, tx, jobChanges, newWeights) {
  const { _id: id, createdBy: owner } = session;
  const job = await Job.findOne({ _id: session.jobId, createdBy: owner }).session(tx);
  if (!job) fail(409, 'Job unavailable');
  if (jobChanges) {
    job.title = jobChanges.title;
    job.description = jobChanges.description;
    await job.save({session:tx});
  }
  if (newWeights) session.weights = newWeights;
  const weights = session.weights.toObject ? session.weights.toObject() : session.weights;
  const rubricVersion = createHash('sha256').update(JSON.stringify([VERSION,job.description,weights])).digest('hex');
  const resumes = await Resume.find({ sessionId: id, uploadedBy:owner, expiresAt: null }).session(tx);
  const rows = await Candidate.find({ sessionId: id }).select('+reviewedSignals').session(tx);
  const linked = new Map(rows.filter(c => c.resumeId).map(c => [String(c.resumeId),c]));
  const signals = new Map();
  for (const resume of resumes) {
    let row = linked.get(String(resume._id));
    if (!row) {
      row = new Candidate({ ...resume.parsed.toObject(), name: resume.parsed.name || resume.fileName,
        sessionId: id, resumeId: resume._id, status: 'reviewing' });
      rows.push(row);
    }
    signals.set(String(row._id), resume.signals || evidence(resume.rawText || ''));
  }
  for (const row of rows) {
    const score = scoreEvidence(row.reviewedSignals || signals.get(String(row._id)) || profileEvidence(row),job.description,weights);
    Object.assign(row, { score: score.total, scoreBreakdown: score.breakdown, matchedSkills: score.matchedSkills,
      missingSkills: score.missingSkills, criteria: score.criteria, scorerVersion: VERSION, rubricVersion,
      recommendation: !score.applicable ? 'insufficient criteria' : score.total >= 75 ? 'strong match' : 'review evidence',
      shortlisted: row.status === 'shortlisted' });
  }
  rows.sort((a,b) => b.score - a.score || String(a._id).localeCompare(String(b._id)));
  rows.forEach((row,index) => { row.rank = index+1; });
  if (rows.length) await Candidate.bulkSave(rows,{session:tx});
  Object.assign(session,{ status:'completed', runToken: undefined, leaseUntil: undefined, publishedRubric: {description:job.description,weights}, scorerVersion: VERSION, rubricVersion });
  await summarize(session,tx);
  return rows;
}

module.exports = { scoreSession };
