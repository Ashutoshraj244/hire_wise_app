const mongoose = require('mongoose');

const uploadBatchSchema = new mongoose.Schema({
  _id: String,
  sessionId: { type: mongoose.Schema.Types.ObjectId, required: true },
  owner: { type: mongoose.Schema.Types.ObjectId, required: true },
  requestHash: { type: String, required: true },
  total: { type: Number, required: true },
  finishedAt: Date,
  scoring: { type: String, enum: ['done', 'failed'] },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true });

uploadBatchSchema.index({ finishedAt: 1, createdAt: 1 });
uploadBatchSchema.index({ sessionId: 1 });

const uploadFileSchema = new mongoose.Schema({
  batchId: { type: String, required: true },
  sessionId: { type: mongoose.Schema.Types.ObjectId, required: true },
  position: { type: Number, required: true },
  fileName: { type: String, required: true },
  mimeType: String,
  data: { type: Buffer, select: false },
  result: {
    type: new mongoose.Schema({
      ok: { type: Boolean, required: true },
      id: mongoose.Schema.Types.ObjectId,
      error: String,
    }, { _id: false }),
    default: null,
  },
  expiresAt: { type: Date, required: true, expires: 0 },
});

uploadFileSchema.index({ batchId: 1, position: 1 }, { unique: true });
uploadFileSchema.index({ sessionId: 1 });

module.exports = {
  UploadBatch: mongoose.model('UploadBatch', uploadBatchSchema),
  UploadFile: mongoose.model('UploadFile', uploadFileSchema),
};
