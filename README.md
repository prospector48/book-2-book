# BookLoop back end (Express + PostgreSQL/Supabase)

## Run it
1. `npm install`
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL` and `JWT_SECRET` (32+ chars).
3. In the Supabase SQL editor run `sql/schema.sql` (fresh database), or `sql/update_from_old_schema.sql` then the INDEXES / FUNCTION / RLS sections of `schema.sql` (existing old database). Never both.
4. `npm start` (API on http://localhost:3000). Demo page: http://localhost:3000/search.html
5. Optional admin: set `ADMIN_EMAIL`, `ADMIN_PASSWORD` in `.env`, then `npm run create-admin`.

## Routes (all except register/login need `Authorization: Bearer <token>`)
| Method | Path | Who |
|---|---|---|
| POST | /api/auth/register, /api/auth/login | public |
| GET | /api/auth/me | user |
| GET/PATCH | /api/users/me | user (PATCH saves your location) |
| GET | /api/users/:id | user (public profile) |
| GET | /api/users, PATCH /api/users/:id/role, DELETE /api/users/:id | ADMIN |
| GET | /api/books, /api/books/:id | user |
| GET | /api/books/nearby?q=&lat=&lng=&radius_km= | user |
| POST | /api/books | user |
| PATCH/DELETE | /api/books/:id | ADMIN |
| POST/GET | /api/listings, GET /api/listings/mine, GET/PATCH/DELETE /api/listings/:id | user (owner for edits) |
| POST/GET | /api/exchanges, GET /api/exchanges/:id | user |
| PATCH | /api/exchanges/:id/status | receiver accepts/rejects; either completes |
| DELETE | /api/exchanges/:id | requester cancels a PENDING request |

## Test with curl
```bash
B=http://localhost:3000/api
curl -s $B/auth/register -H 'Content-Type: application/json' \
  -d '{"full_name":"Ali","email":"ali@x.com","password":"secret123","latitude":30.04,"longitude":31.23}'
TOKEN=$(curl -s $B/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"ali@x.com","password":"secret123"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')
curl -s $B/listings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"listing_type":"OFFER","condition":"GOOD","book":{"title":"Dune","author":"Frank Herbert"}}'
curl -s "$B/books/nearby?q=dune&radius_km=25" -H "Authorization: Bearer $TOKEN"
curl -s $B/exchanges?direction=incoming -H "Authorization: Bearer $TOKEN"
```
Search skips your own listings, so use a second account to see results.
