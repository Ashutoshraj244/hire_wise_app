require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const connectDB = require('./database/connect');

const authRoutes = require('./modules/auth/auth.routes');
const resumeRoutes = require('./modules/resumes/resume.routes');
const jobRoutes = require('./modules/jobs/job.routes');
const screeningRoutes = require('./modules/screening/screening.routes');
const candidateRoutes = require('./modules/candidates/candidate.routes');

const { errorHandler } = require('./middleware/errorHandler');

require('./lib/config').signingKey();
const mongoose = require('mongoose');
const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors({ origin: (process.env.CLIENT_URL || 'http://localhost:3000').split(',').map(origin => origin.trim()) }));
app.use(morgan('dev'));
app.set('query parser','simple');
app.use(express.json({limit:102400}));
app.use(express.urlencoded({ extended: false, limit:102400 }));

// Express 5 leaves the body undefined for requests without a payload.
app.use((req,res,next) => { req.body ??= {}; next(); });

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/resumes', resumeRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/screening', screeningRoutes);
app.use('/api/candidates', candidateRoutes);

app.get('/health', (_, res) => res.json({ status: 'ok', ts: new Date() }));

app.get('/ready', async (_, res) => {
  try {
    await mongoose.connection.db.admin().command({ ping: 1 }, { timeoutMS: 1500 });
    res.json({ status: 'ready' });
  } catch { res.status(503).json({ status:'unavailable' }); }
});
app.use(errorHandler);

async function start() {
  await require('node:util').promisify(require('node:child_process').execFile)('pdftotext',['-v'],{timeout:5000});
  const expiry = Number(process.env.ABANDONED_DRAFT_HOURS || 0);
  if (!Number.isSafeInteger(expiry) || expiry < 0) throw new Error('Invalid ABANDONED_DRAFT_HOURS');
  const retention = Number(process.env.COMPLETED_SESSION_RETENTION_DAYS || 0);
  if (!Number.isSafeInteger(retention) || retention < 0) throw new Error('Invalid COMPLETED_SESSION_RETENTION_DAYS');
  await connectDB();
  const hello = await mongoose.connection.db.admin().command({hello:1});
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB must support transactions. Use a replica set.');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const server = app.listen(PORT, '0.0.0.0', () => console.log('API ready on port', PORT));
  let sweeping = false;
  const sweep = (expiry || retention) && setInterval(async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      const cleanup = require('./lib/pipeline-cleanup');
      if (expiry) await cleanup.expireAbandonedDrafts(expiry);
      if (retention) await cleanup.expireCompletedSessions(retention);
    }
    catch (err) { console.error('Draft cleanup failed', err.name); }
    finally { sweeping = false; }
  },3600000);
  function stop() {
    if (sweep) clearInterval(sweep);
    const timeout = setTimeout(() => process.exit(1), 15000);
    timeout.unref();
    server.close(async () => { await mongoose.disconnect(); clearTimeout(timeout); });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
start().catch(err => { console.error('Startup failed:', err.message); process.exit(1); });
