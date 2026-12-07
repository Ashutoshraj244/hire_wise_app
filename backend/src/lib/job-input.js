const { fail } = require('../middleware/resources');
function validateJob(body, create) {
  for (const [key,max] of [['title',200],['description',20000],['company',200]]) {
    const value = body[key];
    if (value === undefined && (!create || key === 'company')) continue;
    if (typeof value !== 'string' || value.length > max || (key !== 'company' && !value.trim())) fail(400,'Invalid '+key);
  }
}
function validateWeights(weights) {
  const keys = ['skills','education','experience','keyword'];
  if (!weights || Object.keys(weights).length !== keys.length ||
      !keys.every(k => Number.isInteger(weights[k]) && weights[k] >= 0 && weights[k] <= 100) ||
      keys.reduce((sum,k) => sum + weights[k],0) !== 100) fail(400,'Four integer weights must total 100');
}
module.exports = { validateJob, validateWeights };
