const express = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { validate, idParams, uuid, z } = require('../middleware/validate');
const { asyncHandler, forbidden, notFound, conflict } = require('../utils/errors');
const { httpUrl } = require('../utils/schemas');

const router = express.Router();
router.use(authenticate);

const CONDITIONS = ['NEW', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR'];

const LISTING_SELECT = `
  SELECT l.id, l.listing_type, l.condition, l.photo_url, l.is_available, l.created_at,
         b.id AS book_id, b.title, b.author, b.isbn, b.category,
         l.user_id AS owner_id, u.full_name AS owner_name
  FROM public.listing l
  JOIN public.book b   ON b.id = l.book_id
  JOIN public."user" u ON u.id = l.user_id`;

// "List a book" page: send an existing book_id, OR the book's details to create it.
const createBody = z
  .object({
    listing_type: z.enum(['OFFER', 'WANTED'], { errorMap: () => ({ message: 'listing_type must be OFFER or WANTED' }) }),
    book_id: uuid('book_id').optional(),
    book: z
      .object({
        title: z.string().trim().min(1, 'book.title is required').max(255),
        author: z.string().trim().min(1, 'book.author is required').max(150),
        isbn: z.string().trim().regex(/^[0-9Xx-]{10,17}$/, 'isbn must be 10-17 characters: digits, X or -').optional(),
        category: z.string().trim().min(1).max(100).optional(),
      })
      .optional(),
    condition: z.enum(CONDITIONS, { errorMap: () => ({ message: `condition must be one of: ${CONDITIONS.join(', ')}` }) }).optional(),
    photo_url: httpUrl.optional(),
  })
  .refine((v) => Boolean(v.book_id) !== Boolean(v.book), { message: 'Send either book_id or book (not both, not neither)', path: ['book_id'] });

const updateBody = z
  .object({
    condition: z.enum(CONDITIONS).optional(),
    photo_url: httpUrl.nullable().optional(),
    is_available: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update');

const listQuery = z.object({
  type: z.enum(['OFFER', 'WANTED']).optional(),
  book_id: uuid('book_id').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

// POST /api/listings
router.post(
  '/',
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const { listing_type, book_id, book, condition, photo_url } = req.body;

    const id = await withTransaction(async (client) => {
      let bookId = book_id;

      if (bookId) {
        const found = await client.query('SELECT 1 FROM public.book WHERE id = $1', [bookId]);
        if (!found.rowCount) throw notFound('Book not found');
      } else {
        // Reuse a book with the same ISBN, or the same title+author, instead of duplicating it.
        const dup = await client.query(
          `SELECT id FROM public.book
           WHERE ($1::text IS NOT NULL AND isbn = $1)
              OR (lower(title) = lower($2) AND lower(author) = lower($3))
           LIMIT 1`,
          [book.isbn ?? null, book.title, book.author]
        );
        if (dup.rows[0]) {
          bookId = dup.rows[0].id;
        } else {
          const ins = await client.query(
            'INSERT INTO public.book (title, author, isbn, category) VALUES ($1, $2, $3, $4) RETURNING id',
            [book.title, book.author, book.isbn ?? null, book.category ?? null]
          );
          bookId = ins.rows[0].id;
        }
      }

      const ins = await client.query(
        `INSERT INTO public.listing (user_id, book_id, listing_type, condition, photo_url)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [req.user.id, bookId, listing_type, condition ?? null, photo_url ?? null]
      );
      return ins.rows[0].id;
    });

    const { rows } = await query(`${LISTING_SELECT} WHERE l.id = $1`, [id]);
    res.status(201).json({ listing: rows[0] });
  })
);

// GET /api/listings/mine   ("my books" page)
router.get(
  '/mine',
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${LISTING_SELECT} WHERE l.user_id = $1 ORDER BY l.created_at DESC`, [req.user.id]);
    res.json({ count: rows.length, listings: rows });
  })
);

// GET /api/listings?type=OFFER&book_id=...   (everyone's available listings)
router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { type, book_id, limit, offset } = req.validatedQuery;
    const where = ['l.is_available = TRUE'];
    const params = [];
    if (type) {
      params.push(type);
      where.push(`l.listing_type = $${params.length}`);
    }
    if (book_id) {
      params.push(book_id);
      where.push(`l.book_id = $${params.length}`);
    }
    params.push(limit, offset);
    const { rows } = await query(
      `${LISTING_SELECT} WHERE ${where.join(' AND ')}
       ORDER BY l.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ count: rows.length, limit, offset, listings: rows });
  })
);

// GET /api/listings/:id
router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${LISTING_SELECT} WHERE l.id = $1`, [req.params.id]);
    if (!rows[0]) throw notFound('Listing not found');
    res.json({ listing: rows[0] });
  })
);

// PATCH /api/listings/:id   (owner only)
router.patch(
  '/:id',
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    const owner = await query('SELECT user_id FROM public.listing WHERE id = $1', [req.params.id]);
    if (!owner.rows[0]) throw notFound('Listing not found');
    if (owner.rows[0].user_id !== req.user.id) throw forbidden('You can only edit your own listings');

    const fields = Object.entries(req.body);
    const sets = fields.map(([k], i) => `${k} = $${i + 1}`);
    const params = [...fields.map(([, v]) => v), req.params.id];
    await query(`UPDATE public.listing SET ${sets.join(', ')} WHERE id = $${params.length}`, params);

    const { rows } = await query(`${LISTING_SELECT} WHERE l.id = $1`, [req.params.id]);
    res.json({ listing: rows[0] });
  })
);

// DELETE /api/listings/:id   (owner or ADMIN)
router.delete(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const owner = await query('SELECT user_id FROM public.listing WHERE id = $1', [req.params.id]);
    if (!owner.rows[0]) throw notFound('Listing not found');
    if (owner.rows[0].user_id !== req.user.id && req.user.role !== 'ADMIN') {
      throw forbidden('You can only delete your own listings');
    }
    try {
      await query('DELETE FROM public.listing WHERE id = $1', [req.params.id]);
    } catch (err) {
      if (err.code === '23503') {
        throw conflict('This listing is part of a swap request, so it cannot be deleted. Set is_available to false instead.');
      }
      throw err;
    }
    res.status(204).end();
  })
);

module.exports = router;
