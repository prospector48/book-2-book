const express = require('express');
const { query, withTransaction } = require('../db');
const { authenticate } = require('../middleware/auth');
const { validate, idParams, uuid, z } = require('../middleware/validate');
const { asyncHandler, badRequest, forbidden, notFound, conflict } = require('../utils/errors');

const router = express.Router();
router.use(authenticate);

const STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'COMPLETED'];

const createBody = z.object({
  requested_listing_id: uuid('requested_listing_id'), // the book you want (someone else's OFFER)
  offered_listing_id: uuid('offered_listing_id'), //   the book you give (your own OFFER)
});

const statusBody = z.object({
  status: z.enum(['ACCEPTED', 'REJECTED', 'COMPLETED'], {
    errorMap: () => ({ message: 'status must be ACCEPTED, REJECTED or COMPLETED' }),
  }),
});

const listQuery = z.object({
  direction: z.enum(['incoming', 'outgoing', 'all']).default('all'),
  status: z.enum(STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const EXCHANGE_SELECT = `
  SELECT e.id, e.status, e.created_at,
         e.requester_id, ru.full_name AS requester_name, ru.phone AS requester_phone,
         e.receiver_id,  vu.full_name AS receiver_name,  vu.phone AS receiver_phone,
         e.requested_listing_id, rb.title AS requested_title, rb.author AS requested_author,
         e.offered_listing_id,   ob.title AS offered_title,   ob.author AS offered_author
  FROM public.exchange e
  JOIN public."user" ru ON ru.id = e.requester_id
  JOIN public."user" vu ON vu.id = e.receiver_id
  JOIN public.listing rl ON rl.id = e.requested_listing_id
  JOIN public.book rb    ON rb.id = rl.book_id
  JOIN public.listing ol ON ol.id = e.offered_listing_id
  JOIN public.book ob    ON ob.id = ol.book_id`;

// Turns a DB row into the JSON the "my swap requests" page needs.
// The other person's phone number is shown only after the swap is accepted.
function shape(row, viewer) {
  const isRequester = row.requester_id === viewer.id;
  const isReceiver = row.receiver_id === viewer.id;
  const revealed = row.status === 'ACCEPTED' || row.status === 'COMPLETED';
  const other = isRequester
    ? { id: row.receiver_id, full_name: row.receiver_name, phone: row.receiver_phone }
    : { id: row.requester_id, full_name: row.requester_name, phone: row.requester_phone };

  return {
    id: row.id,
    status: row.status,
    created_at: row.created_at,
    direction: isRequester ? 'outgoing' : isReceiver ? 'incoming' : null,
    requested_book: { listing_id: row.requested_listing_id, title: row.requested_title, author: row.requested_author },
    offered_book: { listing_id: row.offered_listing_id, title: row.offered_title, author: row.offered_author },
    requester: { id: row.requester_id, full_name: row.requester_name },
    receiver: { id: row.receiver_id, full_name: row.receiver_name },
    other_user: isRequester || isReceiver ? { id: other.id, full_name: other.full_name, phone: revealed ? other.phone : null } : null,
  };
}

// POST /api/exchanges   (ask someone to swap)
router.post(
  '/',
  validate({ body: createBody }),
  asyncHandler(async (req, res) => {
    const { requested_listing_id, offered_listing_id } = req.body;
    if (requested_listing_id === offered_listing_id) throw badRequest('You must offer a different listing than the one you request');

    const id = await withTransaction(async (client) => {
      const { rows } = await client.query(
        'SELECT id, user_id, listing_type, is_available FROM public.listing WHERE id = ANY($1::uuid[]) FOR UPDATE',
        [[requested_listing_id, offered_listing_id]]
      );
      const wanted = rows.find((r) => r.id === requested_listing_id);
      const mine = rows.find((r) => r.id === offered_listing_id);

      if (!wanted) throw notFound('The book you want to request was not found');
      if (!mine) throw notFound('The book you are offering was not found');
      if (wanted.listing_type !== 'OFFER') throw badRequest('You can only request a listing of type OFFER');
      if (!wanted.is_available) throw conflict('That book is no longer available');
      if (wanted.user_id === req.user.id) throw badRequest('You cannot request your own book');
      if (mine.user_id !== req.user.id) throw forbidden('You can only offer a book from your own listings');
      if (mine.listing_type !== 'OFFER') throw badRequest('The book you offer must be a listing of type OFFER');
      if (!mine.is_available) throw conflict('The book you are offering is not marked as available');

      const dup = await client.query(
        `SELECT 1 FROM public.exchange
         WHERE status = 'PENDING' AND requested_listing_id = $1 AND offered_listing_id = $2`,
        [requested_listing_id, offered_listing_id]
      );
      if (dup.rowCount) throw conflict('You already have a pending request for this swap');

      const ins = await client.query(
        `INSERT INTO public.exchange (requester_id, receiver_id, requested_listing_id, offered_listing_id)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [req.user.id, wanted.user_id, requested_listing_id, offered_listing_id]
      );
      return ins.rows[0].id;
    });

    const { rows } = await query(`${EXCHANGE_SELECT} WHERE e.id = $1`, [id]);
    res.status(201).json({ exchange: shape(rows[0], req.user) });
  })
);

// GET /api/exchanges?direction=incoming|outgoing|all&status=PENDING   ("my swap requests" page)
router.get(
  '/',
  validate({ query: listQuery }),
  asyncHandler(async (req, res) => {
    const { direction, status, limit, offset } = req.validatedQuery;
    const params = [req.user.id];
    const where = [];

    if (direction === 'incoming') where.push('e.receiver_id = $1');
    else if (direction === 'outgoing') where.push('e.requester_id = $1');
    else where.push('(e.requester_id = $1 OR e.receiver_id = $1)');

    if (status) {
      params.push(status);
      where.push(`e.status = $${params.length}`);
    }
    params.push(limit, offset);

    const { rows } = await query(
      `${EXCHANGE_SELECT} WHERE ${where.join(' AND ')}
       ORDER BY e.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({ count: rows.length, limit, offset, exchanges: rows.map((r) => shape(r, req.user)) });
  })
);

// GET /api/exchanges/:id   (only the two people involved, or an ADMIN)
router.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${EXCHANGE_SELECT} WHERE e.id = $1`, [req.params.id]);
    const row = rows[0];
    if (!row) throw notFound('Swap request not found');
    const involved = row.requester_id === req.user.id || row.receiver_id === req.user.id;
    if (!involved && req.user.role !== 'ADMIN') throw forbidden('This swap request is not yours');
    res.json({ exchange: shape(row, req.user) });
  })
);

// PATCH /api/exchanges/:id/status
//   receiver:           PENDING  -> ACCEPTED | REJECTED
//   requester/receiver: ACCEPTED -> COMPLETED  (both books are then marked unavailable)
router.patch(
  '/:id/status',
  validate({ params: idParams, body: statusBody }),
  asyncHandler(async (req, res) => {
    const { status: next } = req.body;

    await withTransaction(async (client) => {
      const found = await client.query('SELECT * FROM public.exchange WHERE id = $1 FOR UPDATE', [req.params.id]);
      const ex = found.rows[0];
      if (!ex) throw notFound('Swap request not found');

      const isRequester = ex.requester_id === req.user.id;
      const isReceiver = ex.receiver_id === req.user.id;
      if (!isRequester && !isReceiver) throw forbidden('This swap request is not yours');

      if (next === 'ACCEPTED' || next === 'REJECTED') {
        if (!isReceiver) throw forbidden('Only the owner of the requested book can accept or reject');
        if (ex.status !== 'PENDING') throw conflict(`This request is already ${ex.status}`);
      } else {
        if (ex.status !== 'ACCEPTED') throw conflict('Only an ACCEPTED swap can be completed');
      }

      const listingIds = [ex.requested_listing_id, ex.offered_listing_id];

      if (next === 'ACCEPTED') {
        const l = await client.query('SELECT is_available FROM public.listing WHERE id = ANY($1::uuid[]) FOR UPDATE', [listingIds]);
        if (l.rows.length !== 2 || l.rows.some((r) => !r.is_available)) {
          throw conflict('One of the books is no longer available, so this swap cannot be accepted');
        }
      }

      await client.query('UPDATE public.exchange SET status = $1 WHERE id = $2', [next, ex.id]);

      if (next === 'COMPLETED') {
        await client.query('UPDATE public.listing SET is_available = FALSE WHERE id = ANY($1::uuid[])', [listingIds]);
        // Other open requests for these two books can no longer be fulfilled.
        await client.query(
          `UPDATE public.exchange SET status = 'REJECTED'
           WHERE status = 'PENDING' AND id <> $1
             AND (requested_listing_id = ANY($2::uuid[]) OR offered_listing_id = ANY($2::uuid[]))`,
          [ex.id, listingIds]
        );
      }
    });

    const { rows } = await query(`${EXCHANGE_SELECT} WHERE e.id = $1`, [req.params.id]);
    res.json({ exchange: shape(rows[0], req.user) });
  })
);

// DELETE /api/exchanges/:id   (requester cancels their own PENDING request)
router.delete(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT requester_id, status FROM public.exchange WHERE id = $1', [req.params.id]);
    const ex = rows[0];
    if (!ex) throw notFound('Swap request not found');
    if (ex.requester_id !== req.user.id) throw forbidden('Only the person who made the request can cancel it');
    if (ex.status !== 'PENDING') throw conflict(`A ${ex.status} request cannot be cancelled`);
    await query("DELETE FROM public.exchange WHERE id = $1 AND status = 'PENDING'", [req.params.id]);
    res.status(204).end();
  })
);

module.exports = router;
