const multer = require('multer');
const {asyncHandler} = require('./errorHandler');
const upload = multer({ limits: { files: 20, fileSize: 5*1024*1024, fields: 1, fieldSize: 128, parts: 22 } });
let active = 0;
function capacity(req,res,next) {
  if (active >= 2) return res.status(429).json({ message: 'Upload capacity reached' });
  active++;
  let released = false;
  req.releaseUpload = () => {
    if (!released) { released = true; active--; }
  };
  res.once('close', () => { if (!req.parsingUpload) req.releaseUpload(); });
  next();
}
function parseUpload(handler) {
  return asyncHandler(async (req,res) => {
    if (res.destroyed) return;
    req.parsingUpload = true;
    try { await handler(req,res); }
    finally { req.releaseUpload(); }
  });
}
module.exports = { upload, capacity, parseUpload };
