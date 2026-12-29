const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const base = process.env.TEST_API_URL || 'http://localhost:4100';

function client(token) {
  return async (method, route, status, body) => {
    const multipart = body instanceof FormData;
    const result = await fetch(base + route, { method,
      headers:{ ...(token && {Authorization:'Bearer '+token}), ...(!multipart && {'Content-Type':'application/json'}) },
      body: multipart ? body : JSON.stringify(body) });
    const data = result.headers.get('content-type')?.includes('json') ? await result.json() : await result.text();
    assert.ok([status].flat().includes(result.status), method+' '+route+' returned '+result.status+' '+JSON.stringify(data).slice(0,200));
    return data;
  };
}

function upload(sessionId, names, field='resumes') {
  const form = new FormData();
  form.append('sessionId',sessionId);
  for (const name of names) {
    const ext = name.split('.').pop();
    const file = ['docx','pdf'].includes(ext) ? readFileSync(path.join(__dirname,'fixtures','profile.'+ext)) : Buffer.from('text');
    form.append(field,new Blob([file]),name);
  }
  return form;
}

test('owned pipeline, document ingestion, consistent runs, review and cleanup', async () => {
  const publicRequest = client();
  await publicRequest('GET','/ready',200);
  const signup = async () => (await publicRequest('POST','/api/auth/register',201,
    {name:'Synthetic Reviewer',email:randomUUID()+'@example.test',password:randomUUID()})).token;
  const own = client(await signup()), other = client(await signup());
  const job = await own('POST','/api/jobs',201,{title:'Frontend',description:'Required: React and TypeScript\n3 years experience'});
  const session = await own('POST','/api/screening',201,{jobId:job._id});
  const sid=session._id, root='/api/screening/'+sid;
  for (const [method,route,body] of [
    ['GET','/api/jobs/'+job._id], ['PATCH','/api/jobs/'+job._id,{title:'Other'}], ['DELETE','/api/jobs/'+job._id],
    ['POST','/api/screening',{jobId:job._id}],['GET',root],['DELETE',root],['POST',root+'/run',{}],
    ['PATCH',root+'/weights',{weights:{}}],['GET','/api/resumes/session/'+sid],['GET','/api/candidates/session/'+sid],
    ['GET','/api/candidates/session/'+sid+'/export'],['POST','/api/candidates',{name:'Other',sessionId:sid}],
    ['POST','/api/resumes/upload',upload(sid,['test.pdf'])],
    ['POST','/api/resumes/parse-and-upload',upload(sid,['test.pdf'],'file')]]) await other(method,route,404,body);

  await own('PATCH',root+'/weights',400,{weights:{skills:200}});
  await own('GET','/api/candidates/session/'+sid+'?limit=0',400);
  const batch = await own('POST','/api/resumes/upload',200,upload(sid,['alpha.pdf','beta.docx','bad.txt']));
  assert.deepEqual(batch.results.map(r=>r.ok),[true,true,false]);
  for (const row of batch.results.filter(r=>r.ok)) await other('DELETE','/api/resumes/'+row.id,404);
  await own('POST','/api/resumes/upload',200,upload(sid,['retry.pdf']));
  const run = await own('POST',root+'/run',200,{});
  assert.equal(run.candidates.length,2);
  assert.equal(run.session.shortlistedCount,0);
  assert.ok(run.candidates[0].criteria.some(c=>c.evidence));
  const id=run.candidates[0]._id, record='/api/candidates/'+id;
  for (const [method,suffix,body] of [['GET',''],['PATCH','/status',{status:'rejected'}],['PATCH','/notes',{notes:'test'}],['PATCH','/shortlist',{status:'shortlisted'}]]) {
    await other(method,record+suffix,404,body);
  }
  await own('PATCH',record+'/notes',200,{notes:'=synthetic'});
  await own('PATCH',record+'/status',200,{status:'rejected'});
  await Promise.all([1,2].map(()=>own('POST',root+'/run',[200,409],{})));
  const current = await own('GET',record,200);
  assert.equal(current.status,'rejected'); assert.equal(current.shortlisted,false);
  assert.match(await own('GET','/api/candidates/session/'+sid+'/export',200), /'=synthetic/);
  const repeated = await own('POST',root+'/run',200,{});
  assert.deepEqual(repeated.candidates.map(c=>[c._id,c.rank,c.score]),run.candidates.map(c=>[c._id,c.rank,c.score]));
  const fresh = await own('POST','/api/screening',201,{jobId:job._id});
  await own('POST','/api/candidates',404,{sessionId:fresh._id,resumeId:batch.results[0].id,name:'Wrong session'});
  const staged = await own('POST','/api/resumes/parse-and-upload',200,upload(fresh._id,['draft.docx'],'file'));
  assert.equal((await own('POST','/api/screening/'+fresh._id+'/run',200,{})).candidates.length,0);
  await own('DELETE','/api/resumes/'+staged.resumeId,200);
  await own('DELETE','/api/jobs/'+job._id,409);
  for (const s of [sid,fresh._id]) await own('DELETE','/api/screening/'+s,200);
  await own('GET',record,404);
  await own('DELETE','/api/jobs/'+job._id,200);
});

test('queued uploads report progress, handle bad files and can be submitted twice', { timeout: 30000 }, async () => {
  const signup = async () => (await client()('POST', '/api/auth/register', 201, {
    name: 'Upload test', email: randomUUID() + '@example.test', password: randomUUID(),
  })).token;
  const own = client(await signup());
  const other = client(await signup());
  const session = await own('POST', '/api/screening/draft', 200, {
    key: randomUUID(), title: 'Queued upload', description: 'Required: React',
  });
  const batchId = randomUUID();
  const route = '/api/resumes/batches/' + batchId;
  const files = ['first.pdf', 'bad.txt', 'third.docx'];
  await other('POST', route, 404, upload(session._id, files));
  assert.deepEqual(await own('POST', route, 202, upload(session._id, files)), { batchId });
  await own('POST', route, 202, upload(session._id, files));
  await own('POST', route, 409, upload(session._id, ['different.pdf']));
  await other('GET', route, 404);

  let batch;
  for (let attempt = 0; attempt < 50; attempt++) {
    batch = await own('GET', route, 200);
    assert.equal(batch.total, 3);
    assert.equal(batch.uploaded + batch.failed, batch.results.length);
    if (batch.finished) break;
    await delay(300);
  }
  assert.equal(batch.finished, true);
  assert.equal(batch.uploaded, 2);
  assert.ok(batch.results[1].error);
  assert.deepEqual(batch.results.map(result => result.fileName), files);
  const resumes = await own('GET', '/api/resumes/session/' + session._id, 200);
  assert.equal(resumes.length, 2);
  if (process.env.TEST_DB_URI) {
    const mongoose = require('mongoose');
    const db = await mongoose.createConnection(process.env.TEST_DB_URI).asPromise();
    try {
      assert.equal(await db.collection('uploadfiles').countDocuments({ batchId }), 3);
      assert.equal(await db.collection('uploadfiles').countDocuments({ batchId, data: { $exists: true } }), 0);
      await own('DELETE', '/api/screening/' + session._id, 200);
      assert.equal(await db.collection('uploadfiles').countDocuments({ batchId }), 0);
    } finally {
      await db.close();
    }
  } else {
    await own('DELETE', '/api/screening/' + session._id, 200);
  }
  await own('GET', route, 404);
});

test('expired processing lease recovers without an intermediate result', { skip: !process.env.TEST_DB_URI }, async()=>{
  const mongoose=require('mongoose');
  const db=await mongoose.createConnection(process.env.TEST_DB_URI).asPromise();
  try {
    const publicRequest=client();
    const {token}=await publicRequest('POST','/api/auth/register',201,{name:'Recovery test',email:randomUUID()+'@example.test',password:randomUUID()});
    const own=client(token);
    const draft={title:'Recovery test',description:'Required: Java',key:randomUUID()};
    const s=await own('POST','/api/screening/draft',200,draft);
    assert.equal((await own('POST','/api/screening/draft',200,draft))._id,s._id);
    const collection=db.collection('screeningsessions');
    const parent={_id:new mongoose.Types.ObjectId(s._id)};
    const simulated=await collection.updateOne(parent,{$set:{status:'processing',runToken:'interrupted-test-run',leaseUntil:new Date(Date.now()+60000)}});
    assert.equal(simulated.matchedCount,1,'TEST_DB_URI must match the API test database');
    await own('POST','/api/screening/'+s._id+'/run',409,{});
    await collection.updateOne(parent,{$set:{leaseUntil:new Date(0)}});
    const recovered=await own('POST','/api/screening/'+s._id+'/run',200,{});
    assert.equal(recovered.session.status,'completed');
  } finally {await db.close();}
});

test('reviewed skills, missing duration and document counts survive reruns', async () => {
  const {token} = await client()('POST','/api/auth/register',201,{name:'Reviewer',email:randomUUID()+'@example.test',password:randomUUID()});
  const own = client(token);
  const session = await own('POST','/api/screening/draft',200,{key:randomUUID(),title:'Corrections',description:'Required: React and TypeScript\nOptional: Java\nRequired: 3 years experience'});
  const sid=session._id;
  const resume=await own('POST','/api/resumes/parse-and-upload',200,upload(sid,['profile.docx'],'file'));
  const corrected=await own('POST','/api/candidates',201,{sessionId:sid,name:'Updated',resumeId:resume.resumeId,skills:['Java']});
  const manualInput={sessionId:sid,name:'Manual',clientKey:randomUUID()};
  const manual=await own('POST','/api/candidates',201,manualInput);
  assert.equal((await own('POST','/api/candidates',201,manualInput))._id,manual._id);
  await own('POST','/api/candidates',409,{...manualInput,name:'Other'});
  const rerun=await own('POST','/api/screening/'+sid+'/run',200,{});
  assert.equal(rerun.session.resumeCount,1);
  for(const original of [corrected,manual]){
    const current=rerun.candidates.find(c=>c._id===original._id);
    assert.deepEqual(current.criteria,original.criteria);
    assert.equal(current.score,original.score);
  }
  assert.deepEqual(corrected.matchedSkills,['java']);
  assert.equal(manual.criteria.find(c=>c.group==='experience').outcome,'missing evidence');
  await own('DELETE','/api/screening/'+sid,200);
});

test('failed rubric publication rolls back and can be retried', {skip: !process.env.TEST_DB_URI}, async()=>{
  const mongoose=require('mongoose');
  const db=await mongoose.createConnection(process.env.TEST_DB_URI).asPromise();
  const publicRequest=client();
  const {token}=await publicRequest('POST','/api/auth/register',201,{name:'Rollback',email:randomUUID()+'@example.test',password:randomUUID()});
  const own=client(token);
  const input={key:randomUUID(),title:'Original',description:'Required: Java'};
  const session=await own('POST','/api/screening/draft',200,input);
  const root='/api/screening/'+session._id;
  try {
    await own('POST','/api/screening/draft',409,{...input,description:'Required: SQL'});
    await own('POST','/api/candidates',201,{sessionId:session._id,name:'Test profile',skills:['Java']});
    const before=await own('POST',root+'/run',200,{});
    const collection=db.collection('candidates');
    const {_id}=await collection.findOne({sessionId:new mongoose.Types.ObjectId(session._id)});
    await collection.updateOne({_id},{$unset:{name:1}});
    const changes={jobChanges:{title:'Edited',description:'Required: SQL'}};
    await own('POST',root+'/run',400,changes);
    const failed=await own('GET',root,200);
    assert.equal(failed.jobId.title,'Original');
    assert.equal(failed.rubricVersion,before.session.rubricVersion);
    assert.equal((await collection.findOne({_id})).score,100);
    await collection.updateOne({_id},{$set:{name:'Test profile'}});
    assert.equal((await own('POST',root+'/run',200,changes)).candidates[0].score,0);
    await own('DELETE',root,200);
    await own('GET','/api/jobs/'+session.jobId._id,404);
  } finally {await db.close();}
});

test('signing out revokes only the current login', async()=>{
  const pub=client(), email=randomUUID()+'@example.test',password=randomUUID();
  const first=client((await pub('POST','/api/auth/register',201,{name:'Logout',email,password})).token);
  const second=client((await pub('POST','/api/auth/login',200,{email,password})).token);
  await first('POST','/api/auth/logout',200,{});
  await first('GET','/api/auth/me',401);
  await second('GET','/api/auth/me',200);
});

test('account defaults and shared import-job cleanup',async()=>{
  const {token}=await client()('POST','/api/auth/register',201,{name:'Preferences',email:randomUUID()+'@example.test',password:randomUUID()});
  const own=client(token);
  const weights={skills:70,experience:10,education:10,keyword:10};
  await own('PUT','/api/auth/me/settings',400,{settings:{scoringWeights:{skills:110}}});
  await own('PUT','/api/auth/me/settings',200,{settings:{scoringWeights:weights}});
  const draft=await own('POST','/api/screening/draft',200,{key:randomUUID(),title:'Shared job',description:'Required: SQL'});
  assert.deepEqual(draft.weights,weights);
  const job='/api/jobs/'+draft.jobId._id;
  const shared=await own('POST','/api/screening',201,{jobId:draft.jobId._id});
  await own('DELETE','/api/screening/'+draft._id,200);
  await own('GET',job,200);
  await own('DELETE','/api/screening/'+shared._id,200);
  await own('GET',job,404);
});

test('retention preserves active sessions and jobs with surviving references',{skip:!process.env.TEST_DB_URI},async()=>{
  const mongoose=require('mongoose');
  const dbName='hw_retention_'+randomUUID().replaceAll('-','');
  await mongoose.connect(process.env.TEST_DB_URI,{dbName});
  try {
    const {expireAbandonedDrafts,expireCompletedSessions}=require('../src/lib/pipeline-cleanup');
    const Job=require('../src/modules/jobs/job.model');
    const Session=require('../src/modules/screening/session.model');
    const Candidate=require('../src/modules/candidates/candidate.model');
    const Resume=require('../src/modules/resumes/resume.model');
    const owner=new mongoose.Types.ObjectId();
    const job=await Job.create({title:'Retention',description:'SQL',createdBy:owner,importCreated:true});
    const sessions=await Session.create(['pending','completed','processing','completed'].map(status=>({status,createdBy:owner,jobId:job._id,importHash:'fixture'})));
    await Candidate.create({name:'Expired',score:0,sessionId:sessions[1]._id});
    await Resume.create({uploadedBy:owner,fileName:'fixture',sessionId:sessions[1]._id});
    await Session.collection.updateMany({_id:{$in:sessions.slice(0,3).map(s=>s._id)}},{$set:{updatedAt:new Date(0)}});
    await expireAbandonedDrafts(24);
    await expireCompletedSessions(30);
    assert.equal(await Session.countDocuments(),2);
    assert.equal(await Candidate.countDocuments(),0);
    assert.equal(await Resume.countDocuments(),0);
    assert.equal(await Job.countDocuments(),1);
    assert.ok(await Session.exists({_id:sessions[2]._id}));
    assert.ok(await Session.exists({_id:sessions[3]._id}));
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
