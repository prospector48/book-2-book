const jwt = require('jsonwebtoken');
const config = require('../config');
const { query } = require('../db');
const { unauthorized, forbidden, asyncHandler } = require('../utils/errors');

function signToken(user) {
  return jwt.sign({ role: user.role }, config.jwtSecret, {
    subject: user.id,
    expiresIn: config.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

// Requires header:  Authorization: Bearer <token>
// Loads the user from the database on every request, so a deleted user or a
// changed role takes effect immediately instead of when the token expires.
const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw unauthorized('Missing token. Send the header "Authorization: Bearer <token>"');
  }

  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (err) {
    throw unauthorized(err.name === 'TokenExpiredError' ? 'Your session has expired. Please log in again.' : 'Invalid token');
  }

  const { rows } = await query(
    'SELECT id, full_name, email, role, phone, latitude, longitude, created_at FROM public."user" WHERE id = $1',
    [payload.sub]
  );
  if (!rows[0]) throw unauthorized('This account no longer exists');

  req.user = rows[0];
  next();
});

// Use AFTER authenticate:  router.get('/x', authenticate, requireRole('ADMIN'), handler)
const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(forbidden(`This action requires the role: ${roles.join(' or ')}`));
    }
    next();
  };

module.exports = { signToken, authenticate, requireRole };
