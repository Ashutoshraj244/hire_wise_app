const express = require('express');
const { createHash } = require('node:crypto');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');
const { fail, sessionAccess, resumeAccess } = require('../../middleware/resources');
const { mutateSession } = require('../../lib/session-store');
const Candidate = require('../candidates/candidate.model');
const Resume = require('./resume.model');
const { extractText, parseResume } = require('./resume.parser');
const router = express.Router();
const { upload, capacity, parseUpload } = require('../../middleware/uploads');
async function ingest(file, req, staged) {
  const text = await extractText(file.buffer,file.originalname);
  const digest = createHash('sha256').update(file.buffer).digest('hex');
  const parsed = parseResume(text);
  let redacted = text;
  for (const field of [parsed.email,parsed.phone]) if (field) redacted = redacted.replaceAll(field,'');
  const signals = require('../../lib/scorer').evidence(redacted);
  return mutateSession(req.screening._id,req.user.id,async (session,tx) => {
    let resume = await Resume.findOne({sessionId:session._id,uploadedBy:req.user.id,digest}).session(tx);
    if (!resume) resume = new Resume({ sessionId:session._id, digest, uploadedBy:req.user.id, parsed,
      fileName:file.originalname, mimeType:file.mimetype, signals, expiresAt: staged ? new Date(Date.now()+3600000) : undefined });
    if (!staged) resume.expiresAt = undefined;
    await resume.save({session:tx});
    if (!staged) {
      session.resumeCount = await Resume.countDocuments({sessionId:session._id,expiresAt:null}).session(tx);
      await session.save({session:tx});
    }
    return resume;
  });
}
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
