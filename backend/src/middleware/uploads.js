const multer = require('multer');
const upload = multer({ limits: { files: 20, fileSize: 5*1024*1024, fields: 1, fieldSize: 128, parts: 22 } });
let active = 0;
function capacity(req,res,next) {
  if (active >= 2) return res.status(429).json({ message: 'Upload capacity reached' });
  active++;
  res.once('close', () => active--);
  next();
}
module.exports = { upload, capacity };
