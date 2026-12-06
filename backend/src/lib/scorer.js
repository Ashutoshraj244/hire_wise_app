// The first column is the canonical name. Explicit requirements share this dictionary.
const aliases = {
  javascript: ['js'], typescript: ['ts'], react: ['reactjs', 'react.js'], node: ['nodejs', 'node.js'],
  postgresql: ['postgres'], kubernetes: ['k8s'], 'c++': ['cpp'], 'c#': ['csharp'],
  excel: ['microsoft excel'], reconciliation: ['reconciliations'], bookkeeping: [],
};
for (const name of 'java angular vue express python django flask spring kotlin swift go rust php ruby rails graphql rest sql mysql mongodb redis aws gcp azure docker git jest redux webpack vite next tailwind css html figma linux terraform accounting payroll auditing'.split(' ')) aliases[name] ??= [];
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = Object.entries(aliases).map(([name, forms]) => [name,
  new RegExp('(?:^|[^\\w])(' + [name, ...forms].map(escape).join('|') + ')(?![\\w+#])', 'i')]);

function evidence(text) {
  const skills = {}, negative = {};
  let experience = null;
  let education = null;
  for (const line of text.split(/[\r\n]+/)) {
    const excerpt = line.trim().slice(0, 180);
    for (const [name, regex] of patterns) {
      const match = regex.exec(line);
      if (!match) continue;
      const prefix = line.slice(0,match.index + 1);
      const negated = /\b(?:no|without|lack(?:ing)?)(?:\s+experience\s+(?:in|with))?\s*$/i.test(prefix);
      const target = negated ? negative : skills;
      target[name] ??= line.slice(Math.max(0,match.index - 50),match.index + 110).trim();
    }
    const years = line.match(/\b(\d{1,2})\+?\s+years?(?:\s+of)?\s+(?:(?:professional|relevant|work|industry|software)\s+)?experience\b/i);
    if (years && Number(years[1]) <= 60 && (!experience || Number(years[1]) > experience.value)) {
      experience = { value: Number(years[1]), excerpt };
    }
    const degree = line.match(/\b(doctorate|ph\.?d|master(?:['’]s|s)(?: degree)?|master of|bachelor(?:['’]s|s)(?: degree)?|bachelor of)\b/i);
    if (degree && !/\b(?:no|without|pursuing|seeking)\s+(?:a\s+)?$/i.test(line.slice(0,degree.index))) {
      const value = /^(ph|doc)/i.test(degree[1]) ? 3 : /^master/i.test(degree[1]) ? 2 : 1;
      if (!education || value > education.value) education = { value, excerpt };
    }
  }
  return { skills, negative, experience, education };
}

function rubric(description) {
  let optional = false;
  const required = new Set(), preferred = new Set();
  for (const line of description.split(/\r?\n/)) {
    if (/^\s*(nice to have|optional|preferred)\b/i.test(line)) optional = true;
    if (/^\s*(requirements|required|must.have)\b/i.test(line)) optional = false;
    for (const skill of Object.keys(evidence(line).skills)) (optional ? preferred : required).add(skill);
  }
  for (const skill of required) preferred.delete(skill);
  const criteria = evidence(description);
  return { required: [...required], optional: [...preferred], years: criteria.experience?.value, degree: criteria.education?.value };
}

const VERSION = 'evidence-1';
function scoreEvidence(found, jd, weights = { skills: 50, keyword: 10, experience: 25, education: 15 }) {
  const job = rubric(jd);
  const criteria = [];
  function add(group, label, fraction, excerpt, divisor = 1) {
    criteria.push({ group, label, fraction, evidence: excerpt || null, weight: weights[group] / divisor,
      outcome: !excerpt ? 'missing evidence' : fraction === 1 ? 'met' : 'below requirement' });
  }
  for (const [group, skills] of [['skills', job.required], ['keyword', job.optional]]) {
    for (const skill of skills) add(group, skill, found.skills[skill] ? 1 : 0, found.skills[skill] || found.negative?.[skill], skills.length);
  }
  if (job.years) add('experience', job.years + ' years experience', Math.min(1, (found.experience?.value || 0) / job.years), found.experience?.excerpt);
  if (job.degree) add('education', ['','Bachelor','Master','Doctorate'][job.degree], Number(found.education?.value >= job.degree), found.education?.excerpt);
  const denominator = criteria.reduce((n,c) => n+c.weight, 0);
  const breakdown = { skills: 0, keyword: 0, education: 0, experience: 0 };
  for (const c of criteria) {
    c.points = denominator ? 100*c.weight*c.fraction/denominator : 0;
    breakdown[c.group] += c.points;
  }
  const total = Math.round(Object.values(breakdown).reduce((a,b) => a+b, 0));
  const skills = [...job.required, ...job.optional];
  return { total, breakdown, criteria, applicable: denominator > 0, version: VERSION,
    matchedSkills: skills.filter(s => found.skills[s]), missingSkills: skills.filter(s => !found.skills[s]) };
}
function scoreWithText(parsed, text, jd, weights) { return scoreEvidence(evidence(text),jd,weights); }
module.exports = { scoreEvidence, scoreWithText, rubric, evidence, VERSION };
