-- =========================================================
-- BookLoop - Book Exchange Application
-- PostgreSQL / Supabase Database Schema
-- =========================================================

-- 1. USER TABLE
-- Stores user information and location
CREATE TABLE public."user" (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password TEXT NOT NULL,
    phone VARCHAR(20),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 2. BOOK TABLE
-- Stores information about books
CREATE TABLE public.book (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    author VARCHAR(150) NOT NULL,
    isbn VARCHAR(20),
    category VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 3. LISTING TABLE
-- Connects users with books they own or want
CREATE TABLE public.listing (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    book_id UUID NOT NULL,
    listing_type VARCHAR(10) NOT NULL
        CHECK (listing_type IN ('OFFER', 'WANTED')),
    condition VARCHAR(30),
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_listing_user
        FOREIGN KEY (user_id)
        REFERENCES public."user"(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_listing_book
        FOREIGN KEY (book_id)
        REFERENCES public.book(id)
        ON DELETE RESTRICT
);


-- 4. EXCHANGE TABLE
-- Stores exchange requests between users
CREATE TABLE public.exchange (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id UUID NOT NULL,
    receiver_id UUID NOT NULL,
    requested_listing_id UUID NOT NULL,
    offered_listing_id UUID NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'COMPLETED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_exchange_requester
        FOREIGN KEY (requester_id)
        REFERENCES public."user"(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_exchange_receiver
        FOREIGN KEY (receiver_id)
        REFERENCES public."user"(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_exchange_requested_listing
        FOREIGN KEY (requested_listing_id)
        REFERENCES public.listing(id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_exchange_offered_listing
        FOREIGN KEY (offered_listing_id)
        REFERENCES public.listing(id)
        ON DELETE RESTRICT,

    CONSTRAINT chk_different_users
        CHECK (requester_id <> receiver_id),

    CONSTRAINT chk_different_listings
        CHECK (requested_listing_id <> offered_listing_id)
);


-- 5. MESSAGE TABLE
-- Stores messages related to exchanges
CREATE TABLE public.message (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID NOT NULL,
    exchange_id UUID NOT NULL,
    message_text TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_message_sender
        FOREIGN KEY (sender_id)
        REFERENCES public."user"(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_message_exchange
        FOREIGN KEY (exchange_id)
        REFERENCES public.exchange(id)
        ON DELETE CASCADE
);


-- 6. REVIEW TABLE
-- Stores reviews after completed exchanges
CREATE TABLE public.review (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exchange_id UUID NOT NULL,
    reviewer_id UUID NOT NULL,
    reviewed_user_id UUID NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT fk_review_exchange
        FOREIGN KEY (exchange_id)
        REFERENCES public.exchange(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_review_reviewer
        FOREIGN KEY (reviewer_id)
        REFERENCES public."user"(id)
        ON DELETE CASCADE,

    CONSTRAINT fk_review_reviewed_user
        FOREIGN KEY (reviewed_user_id)
        REFERENCES public."user"(id)
        ON DELETE CASCADE,

    CONSTRAINT chk_different_review_users
        CHECK (reviewer_id <> reviewed_user_id),

    CONSTRAINT unique_review_per_user_per_exchange
        UNIQUE (exchange_id, reviewer_id)
);
