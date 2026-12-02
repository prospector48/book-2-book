// Vercel serverless entry: every /api/* request is handled by the Express app.
// If the app cannot start (usually a missing environment variable), answer with a
// readable JSON error instead of an opaque crash.
let app;
let startupError;
try {
  app = require('../src/app');
} catch (err) {
  startupError = err;
  console.error('BookLoop failed to start:', err.message);
}

module.exports = (req, res) => {
  if (startupError) {
    res.status(500).json({
      error: {
        code: 'SERVER_NOT_CONFIGURED',
        message: `The server is not configured correctly: ${startupError.message}`,
      },
    });
    return;
  }
  return app(req, res);
};
