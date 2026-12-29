require('dotenv').config();

const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const mongoose = require('mongoose');
const Redis = require('ioredis');
const { Queue, Worker } = require('bullmq');
const connectDB = require('./database/connect');
const { mutateSession } = require('./lib/session-store');
const { readResume, saveResume } = require('./modules/resumes/ingest');
const { UploadBatch, UploadFile } = require('./modules/resumes/upload-batch.model');

const { scoreSession } = require('./modules/screening/score-session');

const queueName = 'resume-uploads';

async function processBatch({ data: { batchId } }) {
  const active = { _id: batchId, finishedAt: null, expiresAt: { $gt: new Date() } };
  const batch = await UploadBatch.findOne(active).lean();
  if (!batch) return;
  const pending = { batchId, result: null };

  for (;;) {
    const file = await UploadFile.findOne(pending).sort('position').select('+data');
    if (!file || file.expiresAt <= new Date()) break;
    const filter = { _id: file._id, result: null, expiresAt: { $gt: new Date() } };
    let data;
    try {
      data = await readResume(file.data, file.fileName, file.mimeType);
    } catch (err) {
      if (err.name !== 'DocumentError') throw err;
      await UploadFile.updateOne(filter, { $set: { result: { ok: false, error: err.message } }, $unset: { data: 1 } });
      continue;
    }

    await mutateSession(batch.sessionId, batch.owner, async (session, tx) => {
      if (!await UploadFile.exists(filter).session(tx)) return;
      const resume = await saveResume(session, batch.owner, data, false, tx);
      await UploadFile.updateOne(filter, { $set: { result: { ok: true, id: resume._id } }, $unset: { data: 1 } }, { session: tx });
    });
  }

  await mutateSession(batch.sessionId, batch.owner, async (session, tx) => {
    // A manual run owns this session until it commits or its lease expires.
    if (session.status === 'processing' && session.leaseUntil > new Date()) return;
    const completed = await UploadBatch.updateOne(
      { ...active, expiresAt: { $gt: new Date() } },
      { $set: { finishedAt: new Date(), scoring: 'done' } }, { session: tx },
    );
    if (completed.modifiedCount && await UploadFile.exists({ batchId, 'result.ok': true }).session(tx)) {
      await scoreSession(session, tx);
    }
  });
}

async function failBatch(batchId) {
  await mongoose.connection.transaction(async tx => {
    const batch = await UploadBatch.findOneAndUpdate(
      { _id: batchId, finishedAt: null }, { $set: { finishedAt: new Date(), scoring: 'failed' } }, { session: tx },
    );
    if (!batch) return;
    await UploadFile.updateMany({ batchId, result: null }, {
      $set: { result: { ok: false, error: 'Processing failed. Try uploading this file again.' } },
      $unset: { data: 1 },
    }, { session: tx });
  });
}

async function dispatchBatches(queue) {
  // Accepted uploads live in MongoDB so a Redis outage can't lose them.
  const batches = await UploadBatch.find({ finishedAt: null, expiresAt: { $gt: new Date() } })
    .sort('createdAt').limit(100).select('_id').lean();
  for (const { _id } of batches) {
    const job = await queue.getJob(_id);
    if (!job) {
      await queue.add('parse', { batchId: _id }, { jobId: _id });
    } else if (job.failedReason && await job.getState() === 'failed') {
      await failBatch(_id);
    }
  }
}

function logError(err) {
  console.error('Resume worker:', err.code || err.name);
}

async function start() {
  await promisify(execFile)('pdftotext', ['-v'], { timeout: 5000 });
  await connectDB();
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));

  const url = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  const producer = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  const consumer = new Redis(url, { maxRetriesPerRequest: null });
  producer.on('error', logError);
  consumer.on('error', logError);

  const queue = new Queue(queueName, {
    connection: producer,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      removeOnComplete: true,
      removeOnFail: { age: 24 * 60 * 60, count: 1000 },
    },
  });
  const worker = new Worker(queueName, processBatch, {
    connection: consumer, concurrency: 2, maxStalledCount: 2,
  });
  queue.on('error', logError);
  worker.on('error', logError);
  worker.on('failed', (job, err) => logError(err));

  let dispatch = null;
  const timer = setInterval(() => {
    if (producer.status !== 'ready' || dispatch) return;
    dispatch = dispatchBatches(queue).catch(logError).finally(() => { dispatch = null; });
  }, 2000);

  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    await dispatch;
    try {
      await Promise.all([worker.close(), queue.close()]);
    } finally {
      producer.disconnect();
      consumer.disconnect();
      await mongoose.disconnect();
    }
  }
  process.on('SIGINT', () => { stop().catch(logError); });
  process.on('SIGTERM', () => { stop().catch(logError); });
  await worker.waitUntilReady();
  console.log('Resume worker ready');
}

start().catch(err => {
  logError(err);
  process.exit(1);
});
