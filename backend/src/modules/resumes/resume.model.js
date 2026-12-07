const mongoose = require('mongoose');

const resumeSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScreeningSession', required: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    digest: String,
    expiresAt: Date,
    fileName: { type: String, required: true },
    mimeType: String,
    rawText: String, // Legacy records only
    signals: mongoose.Schema.Types.Mixed,
    parsed: {
      name: String,
      email: String,
      phone: String,
      skills: [String],
      experience: Number,
      education: String,
      college: String,
      recentCompany: String,
      recentRole: String,
      summary: String,
    },
    parseError: String,
  },
  { timestamps: true }
);

resumeSchema.index({ sessionId: 1 });

resumeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
resumeSchema.index({ sessionId: 1, digest: 1 }, { unique: true, partialFilterExpression: { digest: { $type: 'string' } } });
module.exports = mongoose.model('Resume', resumeSchema);
