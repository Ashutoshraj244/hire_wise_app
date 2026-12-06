const {test}=require('node:test');
const assert=require('node:assert/strict');
const {evidence,rubric,scoreWithText}=require('../src/lib/scorer');
const {extractText}=require('../src/modules/resumes/resume.parser');
test('aliases, punctuation, repeated and overlapping names',()=>{
  assert.deepEqual(Object.keys(evidence('JavaScript JS js C++ K8s').skills).sort(),['c++','javascript','kubernetes']);
  assert.deepEqual(Object.keys(evidence('digital goals commit systems').skills),[]);
  assert.equal(evidence('systems').education,null);
});
test('only configured evidence earns points',()=>{
  const jd='Required: Java\nOptional: SQL';
  assert.deepEqual(rubric(jd).required,['java']);
  assert.equal(scoreWithText({},'JavaScript',jd).total,0);
  const r=scoreWithText({},'Java',jd);
  assert.equal(r.criteria[1].outcome,'missing evidence');
  assert.equal(r.total,83);
});
test('invalid file declarations produce document errors',async()=>{
  await assert.rejects(extractText(Buffer.from('text'),'pretend.pdf'),{name:'DocumentError'});
});
test('omission, explicit negative and ambiguous degree terms',()=>{
  assert.equal(scoreWithText({},'No experience with Java','Required: Java').criteria[0].outcome,'below requirement');
  assert.equal(scoreWithText({},'JavaScript','Required: Java').criteria[0].outcome,'missing evidence');
  for (const text of ['Scrum Master','No bachelor\'s degree','Pursuing a master\'s degree']) assert.equal(evidence(text).education,null);
});
test('image-only PDF produces an actionable unsupported-document error',async()=>{
  const bytes=require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures/image-only.pdf'));
  await assert.rejects(extractText(bytes,'scan.pdf'),/No extractable text/);
});
