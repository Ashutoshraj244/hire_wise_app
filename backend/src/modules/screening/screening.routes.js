const { randomUUID, createHash } = require('node:crypto');
const Job = require('../jobs/job.model');
const { fail } = require('../../middleware/resources');
const { mutateSession, summarize } = require('../../lib/session-store');
const { VERSION, scoreEvidence, evidence } = require('../../lib/scorer');
const { jobAccess, sessionAccess } = require('../../middleware/resources');
const express = require('express');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');
const ScreeningSession = require('./session.model');
const Resume = require('../resumes/resume.model');
const Candidate = require('../candidates/candidate.model');

const router = express.Router();

// An import retry can reuse the original job and session even if the client lost the response.
router.post('/draft',requireAuth,asyncHandler(async(req,res)=>{
  const {key,title,company,description} = req.body;
  if (typeof key!=='string' || !/^[a-zA-Z0-9-]{16,80}$/.test(key)) fail(400,'Invalid import key');
  require('../../lib/job-input').validateJob(req.body,true);
  const filter={createdBy:req.user.id,importKey:key};
  await Job.db.transaction(async tx=>{
    if (await ScreeningSession.exists(filter).session(tx)) return;
    const job = new Job({title,company,description,createdBy:req.user.id});
    await job.save({session:tx});
    await new ScreeningSession({...filter,jobId:job._id}).save({session:tx});
  });
  res.json(await ScreeningSession.findOne(filter).populate('jobId','title company description'));
}));

// Create a new screening session
router.post(
  '/',
  requireAuth,
  jobAccess,
  asyncHandler(async (req, res) => {
    const { jobId } = req.body;
    if (!jobId) return res.status(400).json({ message: 'jobId required' });

    const session = await Job.db.transaction(async tx => {
      const owned = await Job.updateOne({_id:jobId,createdBy:req.user.id},{$inc:{__v:1}}).session(tx);
      if (!owned.matchedCount) fail(404,'Job unavailable');
      const session = new ScreeningSession({jobId,createdBy:req.user.id});
      return session.save({session:tx});
    });
    res.status(201).json(session);
  })
);

// Run scoring on all resumes in a session
router.post(
  '/:sessionId/run',
  requireAuth,
  sessionAccess,
  asyncHandler(async (req, res) => {
    const owner = req.user.id, id = req.screening._id;
    const runToken = randomUUID();
    const claimed = await ScreeningSession.findOneAndUpdate({
      _id: id, createdBy: owner, $or: [
        { status: { $ne: 'processing' } }, { leaseUntil: { $lte: new Date() } }, { leaseUntil: null }
      ]
    }, { $set: { status: 'processing', runToken, leaseUntil: new Date(Date.now() + 120000) } });
    if (!claimed) fail(409, 'Screening is already running');
    try {
      const result = await mutateSession(id, owner, async (session, tx) => {
        const job = await Job.findOne({ _id: session.jobId, createdBy: owner }).session(tx);
        if (!job) fail(409, 'Job unavailable');
        const weights = session.weights.toObject ? session.weights.toObject() : session.weights;
        const rubricVersion = createHash('sha256').update(JSON.stringify([VERSION,job.description,weights])).digest('hex');
        const resumes = await Resume.find({ sessionId: id, uploadedBy:owner, expiresAt: null }).session(tx);
        const rows = await Candidate.find({ sessionId: id }).session(tx);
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
          const profile = [(row.skills || []).join(', '), row.experience && row.experience + ' years experience', row.education].filter(Boolean).join('\n');
          const score = scoreEvidence(signals.get(String(row._id)) || evidence(profile),job.description,weights);
          Object.assign(row, { score: score.total, scoreBreakdown: score.breakdown, matchedSkills: score.matchedSkills,
            missingSkills: score.missingSkills, criteria: score.criteria, scorerVersion: VERSION, rubricVersion,
            recommendation: !score.applicable ? 'insufficient criteria' : score.total >= 75 ? 'strong match' : 'review evidence',
            shortlisted: row.status === 'shortlisted' });
        }
        rows.sort((a,b) => b.score - a.score || String(a._id).localeCompare(String(b._id)));
        for (const [index,row] of rows.entries()) {
          row.rank = index+1;
          await row.save({ session: tx });
        }
        Object.assign(session,{ status:'completed', runToken: undefined, leaseUntil: undefined, publishedRubric: {description:job.description,weights}, scorerVersion: VERSION, rubricVersion });
        await summarize(session,tx);
        return { session, candidates: rows };
      }, { runToken });
      res.json(result);
    } catch (err) {
      await ScreeningSession.updateOne({ _id:id, runToken }, { $set:{status:'failed'}, $unset:{runToken:1,leaseUntil:1} });
      throw err;
    }
  })
);

// Get all sessions for the logged-in user
router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const sessions = await ScreeningSession.find({ createdBy: req.user.id })
      .sort('-createdAt')
      .populate({path:'jobId',select:'title company', match:{createdBy:req.user.id}})
      .lean();
    res.json(sessions);
  })
);

router.get(
  '/:sessionId',
  requireAuth,
  sessionAccess,
  asyncHandler(async (req, res) => {
    const session = await ScreeningSession.findById(req.params.sessionId)
      .populate({path:'jobId',select:'title company description',match:{createdBy:req.user.id}});
    if (!session) return res.status(404).json({ message: 'Session not found' });
    res.json(session);
  })
);

// PATCH /:sessionId/weights — update weights for the session
router.patch(
  '/:sessionId/weights',
  requireAuth,
  sessionAccess,
  asyncHandler(async (req, res) => {
    const { weights } = req.body;
    const keys = ['skills','education','experience','keyword'];
    if (!weights || Object.keys(weights).length !== 4 || !keys.every(k => Number.isInteger(weights[k]) && weights[k] >= 0 && weights[k] <= 100)
      || keys.reduce((sum,k) => sum + weights[k],0) !== 100) fail(400, 'Four integer weights must total 100');
    
    const session = await ScreeningSession.findOneAndUpdate(
      { _id: req.params.sessionId, createdBy: req.user.id },
      { $set: { weights } },
      { new: true }
    );
    if (!session) return res.status(404).json({ message: 'Session not found' });
    res.json(session);
  })
);

// DELETE /:sessionId — remove session and its candidates
router.delete(
  '/:sessionId',
  requireAuth,
  sessionAccess,
  asyncHandler(async (req, res) => {
    await mutateSession(req.params.sessionId, req.user.id, async (session, tx) => {
      await Candidate.deleteMany({sessionId:session._id}).session(tx);
      await Resume.deleteMany({sessionId:session._id}).session(tx);
      await session.deleteOne({ session:tx });
    });
    res.json({ message: 'Session deleted' });
  })
);

module.exports = router;
