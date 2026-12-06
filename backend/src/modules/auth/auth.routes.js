const { signingKey } = require('../../lib/config');
const express = require('express');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const User = require('./user.model');
const { requireAuth } = require('../../middleware/auth');
const { asyncHandler } = require('../../middleware/errorHandler');

const {createHash, randomUUID} = require('node:crypto');
const Expiry = require('./expiry.model');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
router.use(['/login', '/register'], rateLimit({ windowMs: 600000, store:{
  async increment(key) {
    const now = Date.now();
    const end = (Math.floor(now / 600000)+1)*600000;
    const id = 'attempt:' + end + ':' + createHash('sha256').update(key).digest('hex');
    const row = await Expiry.findOneAndUpdate({_id:id},{$inc:{hits:1},$setOnInsert:{expiresAt:new Date(end)}},{upsert:true,new:true});
    return {totalHits:row.hits,resetTime:row.expiresAt};
  },
  async decrement() {}, // Successful and failed requests both count.
  async resetKey(key) {
    const end = (Math.floor(Date.now() / 600000)+1)*600000;
    await Expiry.deleteOne({_id:'attempt:' + end + ':' + createHash('sha256').update(key).digest('hex')});
  }
}, limit: 40, standardHeaders: 'draft-7', legacyHeaders: false, message: { message: 'Too many attempts. Try again later.' } }));

const validate = (rules) => [
  ...rules,
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ message: errors.array()[0].msg });
    next();
  },
];

function signToken(user) {
  return jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    signingKey(),
    { expiresIn: '4h', jwtid: randomUUID() }
  );
}

router.post(
  '/login',
  validate([
    body('email').isString().trim().isLength({max:254}).isEmail().withMessage('Valid email required'),
    body('password').isString().notEmpty().withMessage('Password required'),
  ]),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    res.json({ user, token: signToken(user) });
  })
);

router.post(
  '/register',
  validate([
    body('name').isString().trim().isLength({min:1,max:120}).withMessage('Name required'),
    body('email').isString().trim().isLength({max:254}).isEmail().withMessage('Valid email required'),
    body('password').isString().isLength({ min: 10 }).custom(p => Buffer.byteLength(p) <= 72).withMessage('Password must be 10 to 72 characters'),
  ]),
  asyncHandler(async (req, res) => {
    const { name, email, password } = req.body;
    const existing = await User.findOne({ email });
    if (existing) return res.status(409).json({ message: 'Email already registered' });
    const user = await User.create({ name, email, password });
    res.status(201).json({ user, token: signToken(user) });
  })
);

router.post('/logout',requireAuth,asyncHandler(async(req,res)=>{
  await Expiry.updateOne({_id:req.tokenKey},{$set:{expiresAt:new Date(req.user.exp*1000)}},{upsert:true});
  res.json({signedOut:true});
}));

// Validate stored token and return current user — used on app reload
router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user);
  })
);

// Update user profile settings
router.put(
  '/me/settings',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { name, department, company, settings } = req.body;
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    for (const [key,value] of Object.entries({name,department,company})) {
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length > 120 || (key === 'name' && !value.trim())) return res.status(400).json({message:'Invalid '+key});
      user[key] = value.trim();
    }
    if (settings !== undefined) {
      if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
          Object.keys(settings).some(k => !['bannerPreset','accentTheme','scoringWeights'].includes(k))) return res.status(400).json({message:'Invalid settings'});
      if (settings.accentTheme !== undefined && !/^#[a-f0-9]{6}$/i.test(settings.accentTheme)) return res.status(400).json({message:'Invalid theme color'});
      if (settings.bannerPreset !== undefined && !['ocean-gradient','indigo-gradient','sunset-gradient','charcoal-minimal','emerald-sky'].includes(settings.bannerPreset)) return res.status(400).json({message:'Invalid banner'});
      if (settings.scoringWeights !== undefined) require('../../lib/job-input').validateWeights(settings.scoringWeights);
      for (const [key,value] of Object.entries(settings)) user.set('settings.'+key,value);
    }

    await user.save();
    res.json(user);
  })
);

module.exports = router;
