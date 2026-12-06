// Read-only preflight before enabling the new indexes on an existing deployment.
require('dotenv').config();
const mongoose = require('mongoose');
async function main() {
  await mongoose.connect(process.env.MONGO_URI,{autoIndex:false,autoCreate:false});
  try {
    const db = mongoose.connection.db;
    const duplicates = await db.collection('candidates').aggregate([
      {$match:{resumeId:{$type:'objectId'}}},
      {$group:{_id:{session:'$sessionId',resume:'$resumeId'},count:{$sum:1}}},
      {$match:{count:{$gt:1}}},{$count:'groups'}
    ]).toArray();
    const legacyText = await db.collection('resumes').countDocuments({rawText:{$type:'string'}});
    const duplicateGroups = duplicates[0]?.groups || 0;
    console.log(JSON.stringify({duplicateGroups,legacyText}));
    if (duplicateGroups) process.exitCode=1;
  } finally {await mongoose.disconnect();}
}
main().catch(err=>{console.error('Preflight failed',err.name);process.exitCode=1;});
