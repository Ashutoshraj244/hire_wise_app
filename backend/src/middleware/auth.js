const {createHash} = require('node:crypto');
const {signingKey} = require('../lib/config');
const Expiry = require('../modules/auth/expiry.model');
const jwt = require('jsonwebtoken');

async function requireAuth(req,res,next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return res.status(401).json({message:'Missing or invalid token'});
  const token = header.slice(7);
  try { req.user = jwt.verify(token,signingKey()); }
  catch { return res.status(401).json({message:'Token expired or invalid'}); }
  req.tokenKey = 'logout:' + createHash('sha256').update(token).digest('hex');
  try {
    if (await Expiry.exists({_id:req.tokenKey})) return res.status(401).json({message:'Signed out'});
    next();
  } catch (err) { next(err); }
}
module.exports = {requireAuth};
