function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.code === 11000) return res.status(409).json({ message: 'Record already exists' });
  if (err.name === 'MulterError') return res.status(413).json({ message: 'Upload exceeds configured limits' });
  if (['CastError','ValidationError'].includes(err.name)) return res.status(400).json({ message: 'Invalid record fields' });
  const status = err.status || 500;
  if (status >= 500) console.error('Request failed', req.method, err.name);
  res.status(status).json({ message: status < 500 && err.expose ? err.message : status < 500 ? 'Invalid request' : 'Internal server error' });
}
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req,res,next)).catch(next);
}
module.exports = { errorHandler, asyncHandler };
