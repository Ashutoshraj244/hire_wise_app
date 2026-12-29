const { createHash } = require('node:crypto');
const { evidence } = require('../../lib/scorer');
const Resume = require('./resume.model');
const { extractText, parseResume } = require('./resume.parser');

async function readResume(buffer, fileName, mimeType) {
  const text = await extractText(buffer, fileName);
  const digest = createHash('sha256').update(buffer).digest('hex');
  const parsed = parseResume(text);
  let redacted = text;
  for (const field of [parsed.email, parsed.phone]) {
    if (field) redacted = redacted.replaceAll(field, '');
  }
  return { digest, fileName, mimeType, parsed, signals: evidence(redacted) };
}

async function saveResume(session, owner, data, staged, tx) {
  const filter = { sessionId: session._id, uploadedBy: owner, digest: data.digest };
  let resume = await Resume.findOne(filter).session(tx);
  if (!resume) {
    const expiresAt = staged ? new Date(Date.now() + 3600000) : undefined;
    resume = new Resume({ ...data, ...filter, expiresAt });
  }
  if (!staged) resume.expiresAt = undefined;
  await resume.save({ session: tx });
  if (!staged) {
    session.resumeCount = await Resume.countDocuments({ sessionId: session._id, expiresAt: null }).session(tx);
    await session.save({ session: tx });
  }
  return resume;
}

module.exports = { readResume, saveResume };
