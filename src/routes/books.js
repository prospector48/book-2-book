const express = require('express');
const { query } = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { validate, idParams, z } = require('../middleware/validate');
const { asyncHandler, badRequest, notFound } = require('../utils/errors');
const { latitude, longitude } = require('../utils/schemas');

const router = express.Router();
router.use(authenticate);

// Escape % _ \ so a user typing "50%" searches for the text, not a wildcard.
const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');

const bookFields = {
  title: z.string({ required_error: 'title is required' }).trim().min(1, 'title is required').max(255),
  author: z.string({ required_error: 'author is required' }).trim().min(1, 'author is required').max(150),
  isbn: z.string().trim().regex(/^[0-9Xx-]{10,17}$/, 'isbn must be 10-17 characters: digits, X or -').optional(),
  category: z.string().trim().min(1).max(100).optional(),
};
const createBookBody = z.object(bookFields);
const updateBookBody = z.object(bookFields).partial().refine((v) => Object.keys(v).length > 0, 'Send at least one field to update');

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const nearbyQuery = z.object({
  q: z.string({ required_error: 'q (title or author to search for) is required' }).trim().min(2, 'q must be at least 2 characters').max(100),
  // lat/lng are optional: if missing we use the location saved on the user's profile
  lat: latitude.optional(),
  lng: longitude.optional(),
  radius_km: z.coerce.number().positive('radius_km must be greater than 0').max(500, 'radius_km must be 500 or less').default(25),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// GET /api/books/nearby?q=harry&lat=30.04&lng=31.23&radius_km=25
// Available OFFER listings matching the title/author, nearest first.
// Must be declared BEFORE "/:id" or "nearby" would be read as an id.
router.get(
  '/nearby',
  validate({ query: nearbyQuery }),
  asyncHandler(async (req, res) => {
    const { q, radius_km, limit } = req.validatedQuery;
    let { lat, lng } = req.validatedQuery;

    if ((lat === undefined) !== (lng === undefined)) {
      throw badRequest('Send both lat and lng, or neither');
    }
    if (lat === undefined) {
      lat = req.user.latitude;
      lng = req.user.longitude;
      if (lat === null || lng === null) {
        throw badRequest('No location available. Send lat and lng, or save your location with PATCH /api/users/me');
      }
    }

    const { rows } = await query(
      `SELECT listing_id, book_id, title, author, condition, photo_url,
              owner_id, owner_name, round(distance_km::numeric, 2)::float AS distance_km
       FROM public.find_nearby_offers($1, $2, $3, $4, $5)
       LIMIT $6`,
      [escapeLike(q), lat, lng, radius_km, req.user.id, limit]
    );

    res.json({ query: q, center: { lat, lng }, radius_km, count: rows.length, results: rows });
  })
);

// GET /api/books?q=&category=&limit=&offset=
router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { q, category, limit, offset } = req.validatedQuery;
    const where = [];
    const params = [];
    if (q) {
      params.push(`%${escapeLike(q)}%`);
      where.push(`(title ILIKE $${params.length} OR author ILIKE $${params.length} OR isbn ILIKE $${params.length})`);
    }
    if (category) {
      params.push(category);
      where.push(`lower(category) = lower($${params.length})`);
    }
    params.push(limit, offset);
    const { rows } = await query(
      `SELECT id, title, author, isbn, category, created_at
       FROM public.book
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY title
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ count: rows.length, limit, offset, books: rows });
  })
);

// GET /api/books/:id
router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT id, title, author, isbn, category, created_at FROM public.book WHERE id = $1', [req.params.id]);
    if (!rows[0]) throw notFound('Book not found');
    res.json({ book: rows[0] });
  })
);

// POST /api/books  -> add a book to the catalogue (reuses it if the ISBN already exists)
router.post(
  '/',
  validate({ body: createBookBody }),
  asyncHandler(async (req, res) => {
    const { title, author, isbn, category } = req.body;

    if (isbn) {
      const dup = await query('SELECT id, title, author, isbn, category, created_at FROM public.book WHERE isbn = $1 LIMIT 1', [isbn]);
      if (dup.rows[0]) return res.status(200).json({ book: dup.rows[0], existing: true });
    }

    const { rows } = await query(
      `INSERT INTO public.book (title, author, isbn, category)
       VALUES ($1, $2, $3, $4)
       RETURNING id, title, author, isbn, category, created_at`,
      [title, author, isbn ?? null, category ?? null]
    );
    res.status(201).json({ book: rows[0], existing: false });
  })
);

// PATCH /api/books/:id  (ADMIN only: fix typos in the shared catalogue)
router.patch(
  '/:id',
  requireRole('ADMIN'),
  validate({ params: idParams, body: updateBookBody }),
  asyncHandler(async (req, res) => {
    const fields = Object.entries(req.body);
    const sets = fields.map(([k], i) => `${k} = $${i + 1}`);
    const params = [...fields.map(([, v]) => v), req.params.id];
    const { rows } = await query(
      `UPDATE public.book SET ${sets.join(', ')} WHERE id = $${params.length}
       RETURNING id, title, author, isbn, category, created_at`,
      params
    );
    if (!rows[0]) throw notFound('Book not found');
    res.json({ book: rows[0] });
  })
);

// DELETE /api/books/:id  (ADMIN only; fails with 409 if listings still use the book)
router.delete(
  '/:id',
  requireRole('ADMIN'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { rowCount } = await query('DELETE FROM public.book WHERE id = $1', [req.params.id]);
    if (!rowCount) throw notFound('Book not found');
    res.status(204).end();
  })
);

module.exports = router;
