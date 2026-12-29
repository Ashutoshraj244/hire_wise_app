const Session = require('../modules/screening/session.model');
const Job = require('../modules/jobs/job.model');
const Resume = require('../modules/resumes/resume.model');
const Candidate = require('../modules/candidates/candidate.model');
const { UploadBatch, UploadFile } = require('../modules/resumes/upload-batch.model');

async function removePipeline(session, tx) {
  await Candidate.deleteMany({sessionId:session._id}).session(tx);
  await Resume.deleteMany({sessionId:session._id}).session(tx);
  await UploadFile.deleteMany({sessionId:session._id}).session(tx);
  await UploadBatch.deleteMany({sessionId:session._id}).session(tx);
  await session.deleteOne({session:tx});
  if (!await Session.exists({jobId:session.jobId}).session(tx)) {
    await Job.deleteOne({_id:session.jobId,createdBy:session.createdBy,importCreated:true}).session(tx);
  }
}

// Limit each pass and recheck eligibility within the transaction.
async function expirePipelines(filter, requireEmpty) {
  const drafts = await Session.find(filter).select('_id').limit(100).lean();
  for (const draft of drafts) {
    await Session.db.transaction(async tx => {
      const session = await Session.findOne({...filter,_id:draft._id}).session(tx);
      if (!session) return;
      if (requireEmpty) {
        if (await Candidate.exists({sessionId:session._id}).session(tx)) return;
        if (await UploadBatch.exists({sessionId:session._id, finishedAt:null, expiresAt:{$gt:new Date()}}).session(tx)) return;
      }
      await removePipeline(session,tx);
    });
  }
}
async function expireAbandonedDrafts(hours) {
  await expirePipelines({importHash:{$type:'string'},status:'pending',updatedAt:{$lt:new Date(Date.now()-hours*3600000)}},true);
}
async function expireCompletedSessions(days) {
  await expirePipelines({status:'completed',updatedAt:{$lt:new Date(Date.now()-days*86400000)}},false);
}
module.exports = {removePipeline,expireAbandonedDrafts,expireCompletedSessions};
