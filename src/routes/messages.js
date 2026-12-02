const express = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { validate, idParams, z } = require('../middleware/validate');
const { asyncHandler, forbidden, notFound, badRequest } = require('../utils/errors');

const router = express.Router();
router.use(authenticate);

async function participant(exchangeId, userId) {
  const { rows } = await query(
    'SELECT id, status FROM public.exchange WHERE id = $1 AND (requester_id = $2 OR receiver_id = $2)',
    [exchangeId, userId]
  );
  if (!rows[0]) throw notFound('Exchange not found');
  return rows[0];
}

// GET /api/messages?exchange_id=UUID
router.get('/', asyncHandler(async (req, res) => {
  const exchangeId = z.string().uuid().safeParse(req.query.exchange_id);
  if (!exchangeId.success) throw badRequest('A valid exchange_id is required');
  await participant(exchangeId.data, req.user.id);
  const { rows } = await query(
    `SELECT m.id, m.exchange_id, m.sender_id, u.full_name AS sender_name,
            m.message_text, m.created_at
     FROM public.message m JOIN public."user" u ON u.id = m.sender_id
     WHERE m.exchange_id = $1 ORDER BY m.created_at ASC LIMIT 300`,
    [exchangeId.data]
  );
  res.json({ messages: rows });
}));

// POST /api/messages
router.post('/', validate({ body: z.object({
  exchange_id: z.string().uuid(),
  message_text: z.string().trim().min(1).max(4000)
}) }), asyncHandler(async (req, res) => {
  const ex = await participant(req.body.exchange_id, req.user.id);
  if (ex.status === 'REJECTED') throw forbidden('Messaging is unavailable for rejected exchanges');
  const { rows } = await query(
    'INSERT INTO public.message (sender_id, exchange_id, message_text) VALUES ($1,$2,$3) RETURNING id, exchange_id, sender_id, message_text, created_at',
    [req.user.id, req.body.exchange_id, req.body.message_text]
  );
  res.status(201).json({ message: { ...rows[0], sender_name: req.user.full_name } });
}));

module.exports = router;
