const Job = require('../modules/jobs/job.model');
const Session = require('../modules/screening/session.model');
const Candidate = require('../modules/candidates/candidate.model');
const Resume = require('../modules/resumes/resume.model');
const { asyncHandler } = require('./errorHandler');

function fail(status, message) {
  throw Object.assign(new Error(message), { status, expose: true });
}

function objectId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{24}$/i.test(value)) fail(400, 'Invalid resource identifier');
  return value;
}

async function ownedSession(id, owner) {
  const session = await Session.findOne({ _id: objectId(id), createdBy: owner });
  if (!session) fail(404, 'Session unavailable');
  return session;
}

const sessionAccess = asyncHandler(async (req, res, next) => {
  req.screening = await ownedSession(req.params.sessionId || req.body.sessionId, req.user.id);
  next();
});

const jobAccess = asyncHandler(async (req, res, next) => {
  req.job = await Job.findOne({ _id: objectId(req.params.id || req.body.jobId), createdBy: req.user.id });
  if (!req.job) fail(404, 'Job unavailable');
  next();
});

function childAccess(Model, uploaderScoped = false) {
  return asyncHandler(async (req, res, next) => {
    const child = await Model.findOne({
      _id: objectId(req.params.id),
      ...(uploaderScoped && { uploadedBy: req.user.id }),
    }).select('sessionId');
    if (!child) fail(404, 'Record unavailable');
    req.screening = await ownedSession(String(child.sessionId), req.user.id);
    next();
  });
}

module.exports = { fail, objectId, sessionAccess, jobAccess, candidateAccess: childAccess(Candidate), resumeAccess: childAccess(Resume, true) };
