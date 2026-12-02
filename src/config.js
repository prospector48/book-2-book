// Loads and validates environment variables once, at startup.
// Secrets live ONLY in the environment (.env locally, host settings in production).
require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name} (see .env.example)`);
  }
  return value.trim();
}

function int(name, fallback, { min, max } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || (min !== undefined && n < min) || (max !== undefined && n > max)) {
    throw new Error(`Environment variable ${name} must be an integer between ${min} and ${max}`);
  }
  return n;
}

const jwtSecret = required('JWT_SECRET');
if (jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long');
}

const config = {
  env: process.env.NODE_ENV || 'development',
  port: int('PORT', 3000, { min: 1, max: 65535 }),
  databaseUrl: required('DATABASE_URL'),
  databaseSsl: (process.env.DATABASE_SSL || 'true').toLowerCase() !== 'false',
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
  bcryptRounds: int('BCRYPT_ROUNDS', 12, { min: 10, max: 15 }),
  corsOrigins: (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
};

config.isProd = config.env === 'production';

module.exports = config;
