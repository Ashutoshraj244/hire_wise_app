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
    const excerptAt = index => line.slice(Math.max(0,index-50),index+125).trim();
    for (const [name, regex] of patterns) {
      const match = regex.exec(line);
      if (!match) continue;
      if (name === 'spring' && /^spring\s+(?:semester|term|break)\b/i.test(line.slice(match.index).trimStart())) continue;
      if (name === 'go' && /^go\s+(?:to|with|through|ahead|back|on)\b/i.test(line.slice(match.index).trimStart())) continue;
      const prefix = line.slice(0,match.index + 1);
      const negated = /\b(?:never\s+(?:used|worked with)|no|without|lack(?:ing)?)(?:\s+experience\s+(?:in|with))?\s*$/i.test(prefix);
      const target = negated ? negative : skills;
      target[name] ??= line.slice(Math.max(0,match.index - 50),match.index + 110).trim();
    }
    const years = line.match(/\b(\d{1,2}(?:\.\d+)?)\+?\s+years?(?:\s+of)?\s+(?:(?:professional|relevant|work|industry|software)\s+)?experience\b/i);
    if (years && Number(years[1]) <= 60 && (!experience || Number(years[1]) > experience.value)) {
      experience = { value: Number(years[1]), excerpt:excerptAt(years.index) };
    }
    const degree = line.match(/\b(doctorate|ph\.?d|master(?:['’]s|s)(?: degree)?|master of|bachelor(?:['’]s|s)(?: degree)?|bachelor of)\b/i);
    if (degree && !/\b(?:no|without|pursuing|seeking)\s+(?:a\s+)?$/i.test(line.slice(0,degree.index))) {
      const value = /^(ph|doc)/i.test(degree[1]) ? 3 : /^master/i.test(degree[1]) ? 2 : 1;
      if (!education || value > education.value) education = { value, excerpt:excerptAt(degree.index) };
    }
  }
  return { skills, negative, experience, education };
}

function rubric(description) {
  let optional = false;
  const required = new Set(), preferred = new Set();
  const mandatoryLines = [], preferredLines = [];
  for (const line of description.split(/\r?\n/)) {
    if (/^\s*(nice to have|optional|preferred)\b/i.test(line)) optional = true;
    if (/^\s*(requirements|required|must.have)\b/i.test(line)) optional = false;
    (optional ? preferredLines : mandatoryLines).push(line);
    const target = optional ? preferred : required;
    const remaining = line.replace(/([\w.+#-]+(?:\s+or\s+[\w.+#-]+)+)/gi, phrase => {
      const alternatives = phrase.split(/\s+or\s+/i).map(term => Object.keys(evidence(term).skills)[0]);
      if (alternatives.some(skill => !skill)) return phrase;
      target.add(alternatives.join(' or '));
      return '';
    });
    for (const skill of Object.keys(evidence(remaining).skills)) target.add(skill);
  }
  for (const skill of required) preferred.delete(skill);
  const criteria = evidence(mandatoryLines.join('\n'));
  const preferences = evidence(preferredLines.join('\n'));
  return { required: [...required], optional: [...preferred], years: criteria.experience?.value, degree: criteria.education?.value, preferredDegree: preferences.education?.value, preferredYears: preferences.experience?.value };
}

function profileEvidence(profile) {
  const years = profile.experience == null ? '' : profile.experience + ' years experience';
  const signals = evidence((profile.skills || []).join(', '));
  signals.experience = evidence(years).experience;
  signals.education = evidence(profile.education || '').education;
  return signals;
}
const VERSION = 'evidence-2';
function scoreEvidence(found, jd, weights = { skills: 50, keyword: 10, experience: 25, education: 15 }) {
  const job = rubric(jd);
  const criteria = [];
  function add(group, label, fraction, excerpt, divisor = 1) {
    criteria.push({ group, label, fraction, evidence: excerpt || null, weight: weights[group] / divisor,
      outcome: !excerpt ? 'missing evidence' : fraction === 1 ? 'met' : 'below requirement' });
  }
  for (const [group, skills] of [['skills', job.required], ['keyword', job.optional]]) {
    const divisor = skills.length + (group === 'keyword' ? Number(!!job.preferredDegree) + Number(!!job.preferredYears) : 0);
    for (const skill of skills) {
      const options = skill.split(' or ');
      const matched = options.find(option => found.skills[option]);
      add(group, skill, Number(!!matched), found.skills[matched] || found.negative?.[skill], divisor);
    }
    if (group === 'keyword' && job.preferredDegree) add(group, 'Preferred ' + ['','Bachelor','Master','Doctorate'][job.preferredDegree], Number(found.education?.value >= job.preferredDegree), found.education?.excerpt, divisor);
    if (group === 'keyword' && job.preferredYears) add(group, 'Preferred ' + job.preferredYears + ' years', Math.min(1,(found.experience?.value || 0)/job.preferredYears), found.experience?.excerpt, divisor);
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
    matchedSkills: skills.flatMap(s => s.split(' or ').filter(option => found.skills[option])), missingSkills: skills.filter(s => !s.split(' or ').some(option => found.skills[option])) };
}
function scoreWithText(parsed, text, jd, weights) { return scoreEvidence(evidence(text),jd,weights); }
module.exports = { profileEvidence, scoreEvidence, scoreWithText, rubric, evidence, VERSION };
