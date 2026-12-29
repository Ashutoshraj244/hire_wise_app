const {removePipeline} = require('../../lib/pipeline-cleanup');
const {validateJob,validateWeights} = require('../../lib/job-input');
const { randomUUID, createHash } = require('node:crypto');
const Job = require('../jobs/job.model');
const { fail } = require('../../middleware/resources');
const { mutateSession } = require('../../lib/session-store');
const { scoreSession } = require('./score-session');
const { jobAccess, sessionAccess } = require('../../middleware/resources');
const express = require('express');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');
const ScreeningSession = require('./session.model');
const Candidate = require('../candidates/candidate.model');

const router = express.Router();
async function initialWeights(owner,tx) {
  const user = await require('../auth/user.model').findById(owner).select('settings.scoringWeights').session(tx);
  const weights = user?.settings?.scoringWeights?.toObject();
  try { validateWeights(weights); return weights; }
  catch { return undefined; } // Older accounts may have invalid preferences.
}

// An import retry can reuse the original job and session even if the client lost the response.
router.post('/draft',requireAuth,asyncHandler(async(req,res)=>{
  const {key,title,company,description} = req.body;
  if (typeof key!=='string' || !/^[a-zA-Z0-9-]{16,80}$/.test(key)) fail(400,'Invalid import key');
  require('../../lib/job-input').validateJob(req.body,true);
  const importHash = createHash('sha256').update(JSON.stringify([title,company || '',description])).digest('hex');
  const filter={createdBy:req.user.id,importKey:key};
  await Job.db.transaction(async tx=>{
    const prior = await ScreeningSession.findOne(filter).session(tx);
    if (prior) {
      if (prior.importHash && prior.importHash !== importHash) fail(409,'This import already has different job details');
      return;
    }
    const job = new Job({title,company,description,importCreated:true,createdBy:req.user.id});
    await job.save({session:tx});
    await new ScreeningSession({...filter,importHash,jobId:job._id,weights:await initialWeights(req.user.id,tx)}).save({session:tx});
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
      const session = new ScreeningSession({jobId,createdBy:req.user.id,weights:await initialWeights(req.user.id,tx)});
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
    const {jobChanges, weights: newWeights} = req.body || {};
    if (jobChanges !== undefined) validateJob(jobChanges,true);
    if (newWeights !== undefined) validateWeights(newWeights);
    const runToken = randomUUID();
    const claimed = await ScreeningSession.findOneAndUpdate({
      _id: id, createdBy: owner, $or: [
        { status: { $ne: 'processing' } }, { leaseUntil: { $lte: new Date() } }, { leaseUntil: null }
      ]
    }, { $set: { status: 'processing', runToken, leaseUntil: new Date(Date.now() + 120000) } });
    if (!claimed) fail(409, 'Screening is already running');
    try {
      const result = await mutateSession(id, owner, async (session, tx) => {
        const rows = await scoreSession(session, tx, jobChanges, newWeights);
        return { session, candidates: rows.map(row => { const data = row.toObject(); delete data.reviewedSignals; return data; }) };
      }, { runToken });
      res.json(result);
    } catch (err) {
      await ScreeningSession.updateOne({ _id:id, runToken }, { $set:{status:'failed'}, $unset:{runToken:1,leaseUntil:1} });
      throw err;
    }
  })
);

router.get('/:sessionId/overview',requireAuth,sessionAccess,asyncHandler(async(req,res)=>{
  const [overview] = await Candidate.aggregate([
    {$match:{sessionId:req.screening._id}},
    {$facet:{
      bands:[{$group:{_id:{$switch:{branches:[
        {case:{$eq:['$recommendation','insufficient criteria']},then:'unknown'},
        {case:{$gte:['$score',75]},then:'strong'},
        {case:{$gte:['$score',65]},then:'good'}
      ],default:'low'}},count:{$sum:1}}}],
      top:[{$match:{recommendation:{$ne:'insufficient criteria'}}},{$sort:{score:-1,_id:1}},{$limit:1},{$project:{name:1,experience:1,education:1,score:1}}]
    }}
  ]);
  res.json({bands:Object.fromEntries(overview.bands.map(b => [b._id,b.count])),top:overview.top[0] || null});
}));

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
    validateWeights(weights);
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
      await removePipeline(session,tx);
    });
    res.json({ message: 'Session deleted' });
  })
);

module.exports = router;
