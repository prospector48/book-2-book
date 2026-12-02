const bcrypt = require('bcryptjs');
const express = require('express');
const rateLimit = require('express-rate-limit');

const config = require('../config');
const { query } = require('../db');
const { signToken, authenticate } = require('../middleware/auth');
const { validate, z } = require('../middleware/validate');
const { asyncHandler, conflict, unauthorized } = require('../utils/errors');
const { fullName, email, newPassword, phone, latitude, longitude } = require('../utils/schemas');

const router = express.Router();

// Slows down password guessing: 20 attempts per 15 minutes per IP.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Please try again in 15 minutes.' } },
});

// Columns that are safe to send to a client. password_hash is NEVER in this list.
const PUBLIC_USER_COLUMNS = 'id, full_name, email, role, phone, latitude, longitude, created_at';

// A real bcrypt hash used to burn the same time when the email does not exist,
// so attackers cannot discover which emails are registered by timing.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', config.bcryptRounds);

const registerBody = z
  .object({
    full_name: fullName,
    email,
    password: newPassword,
    phone: phone.optional(),
    latitude: latitude.optional(),
    longitude: longitude.optional(),
  })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    message: 'Send both latitude and longitude, or neither',
    path: ['latitude'],
  });

const loginBody = z.object({
  email,
  password: z.string({ required_error: 'password is required' }).min(1, 'password is required').max(72, 'password is too long'),
});

// POST /api/auth/register  -> always creates a normal USER.
// (Role is not accepted from the client. Admins are made with `npm run create-admin`.)
router.post(
  '/register',
  authLimiter,
  validate({ body: registerBody }),
  asyncHandler(async (req, res) => {
    const { full_name, email: mail, password, phone: tel, latitude: lat, longitude: lng } = req.body;

    const existing = await query('SELECT 1 FROM public."user" WHERE lower(email) = $1', [mail]);
    if (existing.rowCount > 0) throw conflict('An account with this email already exists');

    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    const { rows } = await query(
      `INSERT INTO public."user" (full_name, email, password_hash, phone, latitude, longitude)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${PUBLIC_USER_COLUMNS}`,
      [full_name, mail, passwordHash, tel ?? null, lat ?? null, lng ?? null]
    );

    const user = rows[0];
    res.status(201).json({ user, token: signToken(user) });
  })
);

// POST /api/auth/login
router.post(
  '/login',
  authLimiter,
  validate({ body: loginBody }),
  asyncHandler(async (req, res) => {
    const { email: mail, password } = req.body;

    const { rows } = await query(
      `SELECT ${PUBLIC_USER_COLUMNS}, password_hash FROM public."user" WHERE lower(email) = $1`,
      [mail]
    );
    const row = rows[0];

    const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
    if (!row || !ok) throw unauthorized('Incorrect email or password');

    const { password_hash, ...user } = row; // strip the hash before responding
    res.json({ user, token: signToken(user) });
  })
);

// GET /api/auth/me  -> who am I? (also a quick way to test a token)
router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
