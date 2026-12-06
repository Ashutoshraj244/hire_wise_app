const mongoose = require('mongoose');
const Session = require('../modules/screening/session.model');
const Candidate = require('../modules/candidates/candidate.model');
const { fail } = require('../middleware/resources');

// Every child write first writes its parent. Conflicting transactions retry against a fresh snapshot.
async function mutateSession(id, owner, operation, extra = {}) {
  return mongoose.connection.transaction(async tx => {
    const parent = await Session.findOneAndUpdate({ _id: id, createdBy: owner, ...extra },
      { $inc: { revision: 1 } }, { new: true, session: tx });
    if (!parent) fail(409, 'Session changed or is unavailable');
    return operation(parent, tx);
  });
}

async function summarize(parent, tx) {
  const rows = await Candidate.find({ sessionId: parent._id }).sort({ score: -1, _id: 1 })
    .select('score name status rank').session(tx).lean();
  const ranks = rows.flatMap((row,i) => row.rank===i+1 ? [] : [{
    updateOne:{filter:{_id:row._id},update:{$set:{rank:i+1}}}
  }]);
  if (ranks.length) await Candidate.bulkWrite(ranks,{session:tx});
  parent.resumeCount = await require('../modules/resumes/resume.model').countDocuments({sessionId:parent._id, expiresAt:null}).session(tx);
  parent.shortlistedCount = rows.filter(c => c.status === 'shortlisted').length;
  parent.topCandidate = rows[0]?.name || '';
  parent.topScore = rows[0]?.score || 0;
  await parent.save({ session: tx });
}
module.exports = { mutateSession, summarize };
