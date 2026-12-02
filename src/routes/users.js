const express = require('express');
const { query, withTransaction } = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { validate, idParams, z } = require('../middleware/validate');
const { asyncHandler, badRequest, notFound } = require('../utils/errors');
const { fullName, phone, latitude, longitude } = require('../utils/schemas');

const router = express.Router();
router.use(authenticate);

const USER_COLUMNS = 'id, full_name, email, role, phone, latitude, longitude, created_at'; // never password_hash

const updateMeBody = z
  .object({
    full_name: fullName.optional(),
    phone: phone.nullable().optional(),
    latitude: latitude.optional(),
    longitude: longitude.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to update')
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    message: 'Send both latitude and longitude together',
    path: ['latitude'],
  });

const roleBody = z.object({
  role: z.enum(['USER', 'ADMIN'], { errorMap: () => ({ message: 'role must be USER or ADMIN' }) }),
});

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

// GET /api/users/me
router.get('/me', (req, res) => res.json({ user: req.user }));

// PATCH /api/users/me   (save your location so nearby search works without sending lat/lng)
router.patch(
  '/me',
  validate({ body: updateMeBody }),
  asyncHandler(async (req, res) => {
    const fields = Object.entries(req.body);
    const sets = fields.map(([k], i) => `${k} = $${i + 1}`);
    const params = [...fields.map(([, v]) => v), req.user.id];
    const { rows } = await query(`UPDATE public."user" SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${USER_COLUMNS}`, params);
    res.json({ user: rows[0] });
  })
);

// GET /api/users   (ADMIN: list/search users)
router.get(
  '/',
  requireRole('ADMIN'),
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { q, limit, offset } = req.validatedQuery;
    const params = [];
    let where = '';
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where = `WHERE full_name ILIKE $1 OR email ILIKE $1`;
    }
    params.push(limit, offset);
    const { rows } = await query(
      `SELECT ${USER_COLUMNS} FROM public."user" ${where}
       ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ count: rows.length, limit, offset, users: rows });
  })
);

// GET /api/users/:id   (public profile: no email, phone or location)
router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT u.id, u.full_name, u.created_at,
              COALESCE(round(avg(r.rating)::numeric, 2), 0)::float AS average_rating,
              count(r.id)::int AS review_count
       FROM public."user" u
       LEFT JOIN public.review r ON r.reviewed_user_id = u.id
       WHERE u.id = $1
       GROUP BY u.id`,
      [req.params.id]
    );
    if (!rows[0]) throw notFound('User not found');
    res.json({ user: rows[0] });
  })
);

// PATCH /api/users/:id/role   (ADMIN)
router.patch(
  '/:id/role',
  requireRole('ADMIN'),
  validate({ params: idParams, body: roleBody }),
  asyncHandler(async (req, res) => {
    if (req.params.id === req.user.id) throw badRequest('You cannot change your own role');
    const { rows } = await query(`UPDATE public."user" SET role = $1 WHERE id = $2 RETURNING ${USER_COLUMNS}`, [req.body.role, req.params.id]);
    if (!rows[0]) throw notFound('User not found');
    res.json({ user: rows[0] });
  })
);

// DELETE /api/users/:id   (ADMIN) - also removes that user's listings and swap requests
router.delete(
  '/:id',
  requireRole('ADMIN'),
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    if (req.params.id === req.user.id) throw badRequest('You cannot delete your own account here');
    const deleted = await withTransaction(async (client) => {
      // Swap requests block deleting listings (RESTRICT), so remove them first.
      await client.query('DELETE FROM public.exchange WHERE requester_id = $1 OR receiver_id = $1', [req.params.id]);
      const r = await client.query('DELETE FROM public."user" WHERE id = $1', [req.params.id]);
      return r.rowCount;
    });
    if (!deleted) throw notFound('User not found');
    res.status(204).end();
  })
);

module.exports = router;
