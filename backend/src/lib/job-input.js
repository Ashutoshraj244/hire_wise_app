const { fail } = require('../middleware/resources');
function validateJob(body, create) {
  for (const [key,max] of [['title',200],['description',20000],['company',200]]) {
    const value = body[key];
    if (value === undefined && (!create || key === 'company')) continue;
    if (typeof value !== 'string' || value.length > max || (key !== 'company' && !value.trim())) fail(400,'Invalid '+key);
  }
}
module.exports = { validateJob };
