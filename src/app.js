const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');

const config = require('./config');
const { notFoundHandler, errorHandler } = require('./utils/errors');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1); // correct client IP behind a host's proxy (needed by the rate limiter)

app.use(
  helmet({
    // The demo page in /public uses one inline script, so allow it.
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'script-src': ["'self'", "'unsafe-inline'"],
        'script-src-attr': ["'none'"],
      },
    },
  })
);

app.use(
  cors({
    origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/books', require('./routes/books'));
app.use('/api/listings', require('./routes/listings'));
app.use('/api/exchanges', require('./routes/exchanges'));

// Demo front-end page (search nearby books). Open http://localhost:3000/search.html
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
