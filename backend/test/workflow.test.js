const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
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
