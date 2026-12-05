const { jobAccess } = require('../../middleware/resources');
const express = require('express');
const multer = require('multer');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');
const Job = require('./job.model');
const { extractText } = require('../resumes/resume.parser');

const Session = require('../screening/session.model');
const mongoose = require('mongoose');
const { fail } = require('../../middleware/resources');
function validateJob(body, create) {
  for (const [key,max] of [['title',200],['description',20000],['company',200]]) {
    const value = body[key];
    if (value === undefined && (!create || key==='company')) continue;
    if (typeof value !== 'string' || value.length>max || (key!=='company' && !value.trim())) fail(400,'Invalid '+key);
  }
}
const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(_, file, cb) {
    const allowed = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    cb(null, allowed.includes(file.mimetype));
  },
});

router.post(
  '/parse',
  requireAuth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ message: 'No file uploaded' });

    try {
      const text = await extractText(req.file.buffer, req.file.originalname);
      res.json({ success: true, text });
    } catch (err) {
      throw err;
    }
  })
);

router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { title, company, description } = req.body;
    if (!title || !description) return res.status(400).json({ message: 'title and description required' });
    validateJob(req.body,true);
    const job = await Job.create({ title, company, description, createdBy: req.user.id });
    res.status(201).json(job);
  })
);

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const jobs = await Job.find({ createdBy: req.user.id }).sort('-createdAt').lean();
    res.json(jobs);
  })
);

router.get(
  '/:id',
  requireAuth,
  jobAccess,
  asyncHandler(async (req, res) => {
    const job = await Job.findById(req.params.id);
    if (!job) return res.status(404).json({ message: 'Job not found' });
    res.json(job);
  })
);

router.patch(
  '/:id',
  requireAuth,
  jobAccess,
  asyncHandler(async (req, res) => {
    const { title, company, description } = req.body;
    validateJob(req.body,false);
    const job = await Job.findOneAndUpdate(
      { _id: req.params.id, createdBy: req.user.id },
      { title, company, description },
      { new: true, runValidators: true }
    );
    if (!job) return res.status(404).json({ message: 'Job not found' });
    res.json(job);
  })
);

router.delete(
  '/:id',
  requireAuth,
  jobAccess,
  asyncHandler(async (req, res) => {
    await mongoose.connection.transaction(async tx => {
      await Job.deleteOne({_id:req.job._id,createdBy:req.user.id}).session(tx);
      if (await Session.exists({jobId:req.job._id}).session(tx)) fail(409,'Delete the associated screening sessions first');
    });
    res.json({ message: 'Deleted' });
  })
);

module.exports = router;
