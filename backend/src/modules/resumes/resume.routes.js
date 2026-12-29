const express = require('express');
const { createHash } = require('node:crypto');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');
const { fail, sessionAccess, resumeAccess } = require('../../middleware/resources');
const { mutateSession } = require('../../lib/session-store');
const Candidate = require('../candidates/candidate.model');
const Resume = require('./resume.model');
const { readResume, saveResume } = require('./ingest');
const { UploadBatch, UploadFile } = require('./upload-batch.model');
const router = express.Router();
const { upload, capacity, parseUpload } = require('../../middleware/uploads');
async function ingest(file, req, staged) {
  const data = await readResume(file.buffer, file.originalname, file.mimetype);
  const owner = req.user.id;
  return mutateSession(req.screening._id, owner, (session, tx) => saveResume(session, owner, data, staged, tx));
}

function batchId(req, res, next) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(req.params.batchId)) {
    fail(400, 'Invalid batch ID');
  }
  next();
}

router.post('/batches/:batchId', requireAuth, batchId, capacity, upload.array('resumes', 20), sessionAccess, parseUpload(async (req, res) => {
  if (!req.files.length) fail(400, 'Select at least one document');
  const owner = req.user.id;
  const id = req.params.batchId;
  const hash = createHash('sha256');
  for (const file of req.files) {
    hash.update(JSON.stringify([file.originalname, file.mimetype, file.size])).update(file.buffer);
  }
  const requestHash = hash.digest('hex');

  await mutateSession(req.screening._id, owner, async (session, tx) => {
    const prior = await UploadBatch.findById(id).session(tx);
    if (prior) {
      if (!prior.sessionId.equals(session._id) || prior.requestHash !== requestHash || prior.expiresAt <= new Date()) {
        fail(409, 'This batch ID is already in use');
      }
      return;
    }
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await new UploadBatch({ _id: id, owner, sessionId: session._id, requestHash, total: req.files.length, expiresAt }).save({ session: tx });
    await UploadFile.insertMany(req.files.map((file, position) => ({
      batchId: id, sessionId: session._id, position, expiresAt,
      fileName: file.originalname, mimeType: file.mimetype, data: file.buffer,
    })), { session: tx });
  });

  res.location('/api/resumes/batches/' + id).status(202).json({ batchId: id });
}));

router.get('/batches/:batchId', requireAuth, batchId, asyncHandler(async (req, res) => {
  const batch = await UploadBatch.findOne({
    _id: req.params.batchId, owner: req.user.id, expiresAt: { $gt: new Date() },
  }).lean();
  if (!batch) fail(404, 'Batch unavailable');
  const files = await UploadFile.find({ batchId: batch._id, result: { $ne: null } })
    .sort('position').select('fileName result').lean();
  const results = files.map(({ fileName, result }) => ({ fileName, ...result }));
  const uploaded = results.filter(result => result.ok).length;
  res.set('Cache-Control', 'no-store').json({
    sessionId: batch.sessionId, finished: Boolean(batch.finishedAt),
    scoring: batch.scoring || (batch.finishedAt ? 'legacy' : 'pending'),
    total: batch.total, uploaded, failed: results.length - uploaded, results,
  });
}));

router.post('/upload',requireAuth,capacity,upload.array('resumes',20),sessionAccess,parseUpload(async(req,res)=>{
  if (!req.files.length) fail(400,'Select at least one document');
  const results = [];
  for (const file of req.files) {
    if (res.destroyed) return;
    try {
      const doc = await ingest(file,req,false);
      results.push({ id:doc._id, fileName:file.originalname, ok:true });
    } catch (err) {
      if (err.name !== 'DocumentError') throw err;
      results.push({ fileName:file.originalname, ok:false, error:err.message });
    }
  }
  const uploaded = results.filter(r=>r.ok).length;
  res.json({uploaded,failed:results.length-uploaded,results});
}));
router.post('/parse-and-upload',requireAuth,capacity,upload.single('file'),sessionAccess,parseUpload(async(req,res)=>{
  if (!req.file) fail(400,'Select a document');
  const resume = await ingest(req.file,req,true);
  res.json({success:true,resumeId:resume._id,parsed:resume.parsed});
}));
router.get('/session/:sessionId',requireAuth,sessionAccess,asyncHandler(async(req,res)=>{
  res.json(await Resume.find({sessionId:req.screening._id,uploadedBy:req.user.id}).select('-rawText -signals -digest').lean());
}));
router.delete('/:id',requireAuth,resumeAccess,asyncHandler(async(req,res)=>{
  await mutateSession(req.screening._id,req.user.id,async(session,tx)=>{
    if (await Candidate.exists({resumeId:req.params.id}).session(tx)) fail(409,'Resume belongs to a reviewed candidate');
    await Resume.deleteOne({_id:req.params.id,sessionId:session._id}).session(tx);
    session.resumeCount = await Resume.countDocuments({sessionId:session._id,expiresAt:null}).session(tx);
    await session.save({session:tx});
  });
  res.json({message:'Deleted'});
}));
module.exports = router;
