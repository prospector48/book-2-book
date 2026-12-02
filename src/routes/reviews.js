const express = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');
const { validate, z } = require('../middleware/validate');
const { asyncHandler, forbidden, conflict, notFound } = require('../utils/errors');

const router = express.Router();
router.use(authenticate);

// GET /api/reviews?user_id=UUID
router.get('/', asyncHandler(async (req,res) => {
  const id = z.string().uuid().safeParse(req.query.user_id);
  if (!id.success) return res.status(400).json({error:{message:'A valid user_id is required'}});
  const {rows}=await query(
    `SELECT r.id,r.rating,r.comment,r.created_at,r.exchange_id,
            u.id AS reviewer_id,u.full_name AS reviewer_name
     FROM public.review r JOIN public."user" u ON u.id=r.reviewer_id
     WHERE r.reviewed_user_id=$1 ORDER BY r.created_at DESC LIMIT 100`,[id.data]);
  res.json({reviews:rows});
}));

// POST /api/reviews
router.post('/',validate({body:z.object({
  exchange_id:z.string().uuid(),
  rating:z.number().int().min(1).max(5),
  comment:z.string().trim().max(2000).optional()
})}),asyncHandler(async(req,res)=>{
  const {rows:exRows}=await query(
    "SELECT requester_id,receiver_id,status FROM public.exchange WHERE id=$1",[req.body.exchange_id]);
  const ex=exRows[0];
  if(!ex) throw notFound('Exchange not found');
  if(ex.status!=='COMPLETED') throw forbidden('Only completed exchanges can be reviewed');
  if(ex.requester_id!==req.user.id && ex.receiver_id!==req.user.id) throw forbidden('You are not part of this exchange');
  const reviewed=ex.requester_id===req.user.id?ex.receiver_id:ex.requester_id;
  try {
    const {rows}=await query(
      'INSERT INTO public.review (exchange_id,reviewer_id,reviewed_user_id,rating,comment) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [req.body.exchange_id,req.user.id,reviewed,req.body.rating,req.body.comment||null]);
    res.status(201).json({review:rows[0]});
  } catch(err) {
    if(err.code==='23505') throw conflict('You already reviewed this exchange');
    throw err;
  }
}));

module.exports=router;
