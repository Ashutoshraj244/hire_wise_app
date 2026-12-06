const {performance} = require('node:perf_hooks');
const cases = require('./corpus.json');
const baseline = require('./baseline');
const baselineParser = require('./baseline-parser').parseResume;
const improved = require('../src/lib/scorer');
function dcg(grades) {
  return grades.reduce((sum, grade, i) => sum + (2**grade-1)/Math.log2(i+2),0);
}
function evaluate(cases,parse,score) {
  let tp=0, fp=0, fn=0, precisionK=0, recallK=0, ndcg=0;
  const errors=[];
  const start=performance.now();
  for (const job of cases) {
    const ranked=job.profiles.map(([id,text,labels,grade])=>{
      const parsed=parse(text);
      const extra=parsed.skills.filter(s=>!labels.includes(s));
      const missing=labels.filter(s=>!parsed.skills.includes(s));
      tp+=parsed.skills.length-extra.length;
      fp+=extra.length; fn+=missing.length;
      if (extra.length||missing.length) errors.push({id,extra,missing});
      return {id,grade,score:score(parsed,text,job.jd).total};
    }).sort((a,b)=>b.score-a.score || a.id.localeCompare(b.id));
    const top=ranked.slice(0,2).map(r=>r.grade);
    const hits=top.filter(g=>g>=2).length;
    precisionK+=hits/2;
    recallK+=hits/ranked.filter(r=>r.grade>=2).length;
    ndcg+=dcg(top)/dcg(ranked.map(r=>r.grade).sort((a,b)=>b-a).slice(0,2));
  }
  const round=x=>Number(x.toFixed(3));
  return {precision:round(tp/(tp+fp)),recall:round(tp/(tp+fn)),f1:round(2*tp/(2*tp+fp+fn)),
    precisionAt2:round(precisionK/cases.length),recallAt2:round(recallK/cases.length),ndcgAt2:round(ndcg/cases.length),
    elapsedMs:round(performance.now()-start),errors};
}
for(const split of ['development','evaluation']) {
  const subset=cases.filter(j=>j.split===split);
  const baselineMetrics = evaluate(subset,baselineParser,baseline.scoreWithText);
  const metrics = evaluate(subset,text=>({skills:Object.keys(improved.evidence(text).skills)}),improved.scoreWithText);
  console.log(JSON.stringify({split,baseline:baselineMetrics,improved:metrics},null,2));
  if (split === 'evaluation' && !(metrics.f1 >= 0.974 && metrics.ndcgAt2 >= 1)) {
    throw new Error('Synthetic evaluation regression');
  }
}
