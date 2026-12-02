-- =========================================================
-- Upgrade a database created with the OLD schema (old_schema.sql)
-- to the new one. Run this ONLY if your old tables already exist.
-- For a brand-new database, run schema.sql instead (not both).
-- Safe to run inside the Supabase SQL editor (runs as one transaction).
-- =========================================================
BEGIN;

-- 1. user: password -> password_hash, add role
-- Old rows held plain-text/unknown passwords. They cannot satisfy the new
-- bcrypt/argon2 check, so existing test users are removed (they must register again).
-- If you have real users, migrate them manually before running this.
DELETE FROM public."user";

ALTER TABLE public."user" RENAME COLUMN password TO password_hash;
ALTER TABLE public."user" ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'USER';
ALTER TABLE public."user" ADD CONSTRAINT chk_user_role CHECK (role IN ('USER', 'ADMIN'));
ALTER TABLE public."user" ADD CONSTRAINT chk_password_hash_format
    CHECK (password_hash ~ '^\$(2[aby]\$|argon2(id|i|d)\$)');
ALTER TABLE public."user" ADD CONSTRAINT chk_user_latitude  CHECK (latitude  BETWEEN -90 AND 90);
ALTER TABLE public."user" ADD CONSTRAINT chk_user_longitude CHECK (longitude BETWEEN -180 AND 180);
CREATE UNIQUE INDEX uq_user_email_lower ON public."user" (lower(email));

-- 2. listing: add photo_url
ALTER TABLE public.listing ADD COLUMN IF NOT EXISTS photo_url TEXT;

COMMIT;

-- 3. Now run the "INDEXES", "NEARBY SEARCH FUNCTION" and "ROW LEVEL SECURITY"
--    sections from the bottom of schema.sql.
