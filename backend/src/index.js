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
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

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
  await connectDB();
  const hello = await mongoose.connection.db.admin().command({hello:1});
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB must support transactions. Use a replica set.');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const server = app.listen(PORT, '0.0.0.0', () => console.log('API ready on port', PORT));
  function stop() {
    const timeout = setTimeout(() => process.exit(1), 15000);
    timeout.unref();
    server.close(async () => { await mongoose.disconnect(); clearTimeout(timeout); });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
start().catch(err => { console.error('Startup failed:', err.message); process.exit(1); });
