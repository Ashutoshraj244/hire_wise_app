const { fail, objectId } = require('../../middleware/resources');
const { mutateSession, summarize } = require('../../lib/session-store');
const Resume = require('../resumes/resume.model');
const { candidateAccess, sessionAccess } = require('../../middleware/resources');
const express = require('express');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');
const Candidate = require('./candidate.model');

const router = express.Router();

// GET /session/:sessionId — list with filter/sort/pagination
router.get(
  '/session/:sessionId',
  requireAuth,
  sessionAccess,
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 20, search, filter, sortBy = 'score', order = 'desc', minScore } = req.query;

    const query = { sessionId: req.params.sessionId };

    if (filter === 'shortlisted') query.shortlisted = true;
    else if (filter === 'rejected') query.status = 'rejected';
    else if (filter === 'reviewing') {
      query.shortlisted = false;
      query.status = { $ne: 'rejected' };
    }

    if (minScore) query.score = { $gte: Number(minScore) };

    if (!Number.isSafeInteger(Number(page)) || page < 1 || page > 100000 ||
        !Number.isSafeInteger(Number(limit)) || limit < 1 || limit > 100 ||
        !['name','score','experience','rank','education'].includes(sortBy) || !['asc','desc'].includes(order) ||
        (minScore !== undefined && (!Number.isFinite(Number(minScore)) || minScore < 0 || minScore > 100)) ||
        (filter && !['all','shortlisted','reviewing','rejected'].includes(filter))) fail(400,'Invalid list parameters');
    if (search) {
      if (typeof search !== 'string' || search.length > 100) fail(400,'Invalid search');
      const literal = RegExp.escape(search);
      query.$or = ['name','email','skills'].map(key => ({ [key]: { $regex:literal, $options:'i' } }));
    }
    const sortDir = order === 'asc' ? 1 : -1;
    const pageResult = await Candidate.db.transaction(async tx => {
      const parent = await require('../screening/session.model').findOne({_id:req.screening._id,createdBy:req.user.id}).session(tx);
      if (!parent) fail(404,'Session unavailable');
      const total = await Candidate.countDocuments(query).session(tx);
      const list = Candidate.find(query);
      if (req.query.view === 'table') list.select('name email score experience education skills matchedSkills missingSkills shortlisted status notes rank recommendation');
      if (req.query.view === 'dashboard') list.select('name score experience education shortlisted recommendation');
      const candidates = await list.sort({ [sortBy]:sortDir, _id:1 })
        .skip((Number(page)-1)*Number(limit)).limit(Number(limit)).session(tx).lean();
      const sessionTotal = Object.keys(query).length === 1 ? total : await Candidate.countDocuments({sessionId:parent._id}).session(tx);
      return {candidates,total,sessionTotal,shortlistedCount:parent.shortlistedCount,page:Number(page),pages:Math.ceil(total/limit),revision:parent.revision || 0};
    }, {readConcern:{level:'snapshot'}});
    res.json(pageResult);
  })
);

// GET /session/:sessionId/export — must be defined before /:id routes
router.get(
  '/session/:sessionId/export',
  requireAuth,
  sessionAccess,
  asyncHandler(async (req, res) => {
    const candidates = await Candidate.find({ sessionId: req.params.sessionId })
      .sort({ score:-1, _id:1 })
      .lean();

    if (!candidates.length) return res.status(404).json({ message: 'No candidates found for this session' });

    const header = ['Rank', 'Name', 'Email', 'Score', 'Experience', 'Education', 'Skills', 'Missing Skills', 'Shortlisted', 'Status', 'Notes'];
    const rows = candidates.map((c, i) => [
      i + 1,
      c.name,
      c.email || '',
      c.score,
      c.experience != null ? `${c.experience}y` : '',
      c.education || '',
      (c.skills || []).join('; '),
      (c.missingSkills || []).join('; '),
      c.shortlisted ? 'Yes' : 'No',
      c.status,
      c.notes || '',
    ]);

    const csv = [header, ...rows]
      .map((r) => r.map((cell) => `"${(/^(?:\s*[=+@-]|[\t\r])/.test(String(cell)) ? "'" + cell : String(cell)).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="candidates-${req.params.sessionId}.csv"`);
    res.send(csv);
  })
);

// GET /:id — single candidate detail
router.get(
  '/:id',
  requireAuth,
  candidateAccess,
  asyncHandler(async (req, res) => {
    const candidate = await Candidate.findById(req.params.id);
    if (!candidate) return res.status(404).json({ message: 'Candidate not found' });
    res.json(candidate);
  })
);

// Explicit status writes can be safely retried.
async function updateDecision(req,res) {
  const {status} = req.body;
  if (!['shortlisted','rejected','reviewing'].includes(status)) fail(400,'Choose a valid reviewer decision');
  const candidate = await mutateSession(req.screening._id,req.user.id,async(parent,tx)=>{
    const row = await Candidate.findOneAndUpdate({_id:req.params.id,sessionId:parent._id},
      {status,shortlisted:status==='shortlisted'}, {new:true,session:tx});
    if (!row) fail(404,'Candidate unavailable');
    parent.shortlistedCount = await Candidate.countDocuments({sessionId:parent._id,shortlisted:true}).session(tx);
    await parent.save({session:tx});
    return row;
  });
  res.json(candidate);
}
router.patch(['/:id/status','/:id/shortlist'],requireAuth,candidateAccess,asyncHandler(updateDecision));
router.patch('/:id/notes',requireAuth,candidateAccess,asyncHandler(async(req,res)=>{
  if (typeof req.body.notes !== 'string' || req.body.notes.length > 4000) fail(400,'Notes exceed limit or are invalid');
  const row = await mutateSession(req.screening._id,req.user.id,(parent,tx) =>
    Candidate.findOneAndUpdate({_id:req.params.id,sessionId:parent._id},{notes:req.body.notes},{new:true,session:tx}));
  if (!row) fail(404,'Candidate unavailable');
  res.json({notes:row.notes});
}));
router.post('/',requireAuth,sessionAccess,asyncHandler(async(req,res)=>{
  const {name,experience,resumeId} = req.body;
  if ('score' in req.body) fail(400,'Scores are computed by the server');
  if (typeof name !== 'string' || !name.trim() || name.length>200 ||
      (experience != null && (!Number.isFinite(experience) || experience<0 || experience>80))) fail(400,'Invalid candidate profile');
  const data = { name:name.trim(),experience,score:0,status:'reviewing' };
  for (const key of ['education','email','phone','college','recentCompany','recentRole']) {
    if (req.body[key] != null) {
      if (typeof req.body[key] !== 'string' || req.body[key].length>300) fail(400,'Invalid profile field');
      data[key] = req.body[key];
    }
  }
  const skills = req.body.skills ?? [];
  data.skills = typeof skills==='string' ? skills.split(',').map(s=>s.trim()).filter(Boolean) : skills;
  if (!Array.isArray(data.skills) || data.skills.length>100 || data.skills.some(s=>typeof s!=='string'||s.length>80)) fail(400,'Invalid skills');
  const key = req.body.clientKey;
  if (key !== undefined && (typeof key !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(key))) fail(400,'Invalid creation key');
  if (key) {
    data.clientKey = key;
    data.clientHash = require('node:crypto').createHash('sha256').update(JSON.stringify([data,resumeId])).digest('hex');
  }
  const row = await mutateSession(req.screening._id,req.user.id,async(parent,tx)=>{
    if (key) {
      const previous = await Candidate.findOne({sessionId:parent._id,clientKey:key}).select('+clientHash').session(tx);
      if (previous) {
        if (previous.clientHash !== data.clientHash) fail(409,'Candidate input changed since the earlier request');
        return Candidate.findById(previous._id).session(tx);
      }
    }
    let resume;
    if (resumeId) {
      resume = await Resume.findOneAndUpdate({
        _id:objectId(resumeId), sessionId:parent._id, uploadedBy:req.user.id,
        $or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}],
      }, { $unset:{expiresAt:1} }, {session:tx});
      if (!resume) fail(404,'Resume unavailable');
      data.resumeId = resumeId;
    }
    const job = await require('../jobs/job.model').findOne({_id:parent.jobId,createdBy:req.user.id}).session(tx);
    if (!job) fail(404,'Job unavailable');
    const {profileEvidence, evidence, scoreEvidence} = require('../../lib/scorer');
    const documentSignals = resume && (resume.signals || evidence(resume.rawText || ''));
    const reviewed = profileEvidence(data);
    const effective = {...(documentSignals || reviewed)};
    if (resume) {
      for (const key of ['skills','experience','education']) {
        if (!(key in req.body)) data[key] = resume.parsed[key];
        else if (JSON.stringify(data[key]) !== JSON.stringify(resume.parsed[key])) {
          effective[key] = reviewed[key];
          if (key === 'skills') effective.negative = {};
        }
      }
      data.reviewedSignals = effective;
    }
    if (parent.publishedRubric && parent.scorerVersion && parent.scorerVersion !== require('../../lib/scorer').VERSION) fail(409,'Re-run this pipeline with the current scorer before adding a candidate');
    const snapshot = parent.publishedRubric || {description:job.description,weights:parent.weights.toObject()};
    const result = scoreEvidence(effective,snapshot.description,snapshot.weights);
    parent.publishedRubric = snapshot;
    parent.scorerVersion = result.version;
    parent.rubricVersion ??= require('node:crypto').createHash('sha256').update(JSON.stringify([result.version,snapshot.description,snapshot.weights])).digest('hex');
    const row = new Candidate({...data,sessionId:parent._id, rubricVersion:parent.rubricVersion, recommendation: !result.applicable ? 'insufficient criteria' : result.total>=75 ? 'strong match' : 'review evidence', score:result.total,scoreBreakdown:result.breakdown,
      matchedSkills:result.matchedSkills,missingSkills:result.missingSkills,criteria:result.criteria,scorerVersion:result.version});
    await row.save({session:tx});
    await summarize(parent,tx);
    return Candidate.findById(row._id).session(tx);
  });
  res.status(201).json(row);
}));
module.exports = router;
