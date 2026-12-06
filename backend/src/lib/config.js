function signingKey() {
  const key = process.env.JWT_SECRET;
  if (!key || Buffer.byteLength(key) < 32 || !key.trim() || key === 'change_this_in_production_please') {
    throw new Error('Configure JWT_SECRET with a random secret of at least 32 bytes');
  }
  return key;
}
module.exports = { signingKey };
