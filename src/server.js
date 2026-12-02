const config = require('./config'); // validates env vars first
const { pool } = require('./db');
const app = require('./app');

async function start() {
  // Fail fast with a clear message if the database is unreachable.
  try {
    await pool.query('SELECT 1');
  } catch (err) {
    console.error('Cannot connect to the database. Check DATABASE_URL and DATABASE_SSL in your .env.');
    console.error('Reason:', err.message);
    process.exit(1);
  }

  const server = app.listen(config.port, () => {
    console.log(`BookLoop API running on http://localhost:${config.port} (${config.env})`);
  });

  const shutdown = () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
