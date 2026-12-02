// Reusable zod field rules shared by several routes.
const { z } = require('zod');

const fullName = z
  .string({ required_error: 'full_name is required' })
  .trim()
  .min(2, 'full_name must be at least 2 characters')
  .max(100, 'full_name must be at most 100 characters');

const email = z
  .string({ required_error: 'email is required' })
  .trim()
  .toLowerCase()
  .max(255, 'email must be at most 255 characters')
  .email('email must be a valid email address');

// bcrypt only uses the first 72 bytes, so we cap the length there.
const newPassword = z
  .string({ required_error: 'password is required' })
  .min(8, 'password must be at least 8 characters')
  .max(72, 'password must be at most 72 characters')
  .regex(/[A-Za-z]/, 'password must contain at least one letter')
  .regex(/[0-9]/, 'password must contain at least one number');

// A blank phone box sends ""; treat that as "not provided".
const phone = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,20}$/, 'Phone must be 6-20 characters: digits, spaces, +, -, ( )')
    .optional()
);

const latitude = z.coerce.number({ invalid_type_error: 'latitude must be a number' }).min(-90, 'latitude must be between -90 and 90').max(90, 'latitude must be between -90 and 90');
const longitude = z.coerce.number({ invalid_type_error: 'longitude must be a number' }).min(-180, 'longitude must be between -180 and 180').max(180, 'longitude must be between -180 and 180');

const httpUrl = z
  .string()
  .trim()
  .max(2000, 'URL is too long')
  .url('must be a valid URL')
  .refine((u) => /^https?:\/\//i.test(u), 'URL must start with http:// or https://');

module.exports = { fullName, email, newPassword, phone, latitude, longitude, httpUrl };
