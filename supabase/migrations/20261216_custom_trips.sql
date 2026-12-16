-- Custom trips: quotes built by the team (PDF on WhatsApp) that the client
-- confirmed. Admin enters totals + inclusions + itinerary PDF; the client
-- opens /trip/{ref}?k={access_token} to see it and pay advance / balance.
-- Payments made outside the site (bank, cash, Alfa link) are recorded by
-- admin into the same ledger as website payments.

create table if not exists public.custom_trips (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  access_token text not null,
  user_id uuid references auth.users(id) on delete set null,
  title text not null,
  start_date date,
  end_date date,
  travellers integer check (travellers is null or travellers > 0),
  contact_name text not null,
  contact_email text,
  contact_phone text not null,
  total_amount integer not null check (total_amount > 0),
  advance_amount integer not null default 0 check (advance_amount >= 0),
  amount_paid integer not null default 0,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  inclusions text[] not null default '{}',
  exclusions text[] not null default '{}',
  itinerary_pdf_url text,
  itinerary_pdf_name text,
  notes text,
  payment_attempts integer not null default 0,
  pending_charge_amount integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (advance_amount <= total_amount)
);

create index if not exists custom_trips_user_id_idx on public.custom_trips (user_id);

create table if not exists public.custom_trip_payments (
  id uuid primary key default gen_random_uuid(),
  trip_ref text not null references public.custom_trips(ref) on delete cascade on update cascade,
  amount integer not null check (amount > 0),
  method text not null check (method in ('website', 'bank', 'cash', 'alfa_link', 'other')),
  paid_on date not null default current_date,
  reference text,
  note text,
  alfa_txn_ref text unique,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists custom_trip_payments_trip_ref_idx on public.custom_trip_payments (trip_ref);

-- amount_paid is always the ledger sum, so recording or deleting a payment
-- can never leave the trip total out of step.
create or replace function public.custom_trips_sync_amount_paid()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target text := coalesce(new.trip_ref, old.trip_ref);
begin
  update public.custom_trips
     set amount_paid = coalesce((select sum(amount) from public.custom_trip_payments where trip_ref = target), 0),
         updated_at = now()
   where ref = target;
  return null;
end;
$$;

drop trigger if exists custom_trip_payments_sync on public.custom_trip_payments;
create trigger custom_trip_payments_sync
after insert or update or delete on public.custom_trip_payments
for each row execute function public.custom_trips_sync_amount_paid();

-- Service-role only. No policies: anon and authenticated keys see nothing.
alter table public.custom_trips enable row level security;
alter table public.custom_trip_payments enable row level security;

-- Day-by-day plan shown on the client page: [{ "title": "...", "items": ["..."] }]
alter table public.custom_trips add column if not exists itinerary jsonb not null default '[]'::jsonb;

-- Reschedule history: the dates in force before the latest reschedule.
alter table public.custom_trips
  add column if not exists rescheduled_at timestamptz,
  add column if not exists rescheduled_from_start date,
  add column if not exists rescheduled_from_end date,
  add column if not exists reschedule_note text;

-- 'active' = automatic (status follows payments and dates); the rest are
-- admin overrides that the client sees as-is.
alter table public.custom_trips drop constraint if exists custom_trips_status_check;
alter table public.custom_trips add constraint custom_trips_status_check
  check (status in ('active', 'tentative', 'confirmed', 'ongoing', 'completed', 'cancelled'));

-- Which PDFs the client can download: the generated trip confirmation,
-- the uploaded brochure, or both (brochure only shows when one exists).
alter table public.custom_trips add column if not exists download_mode text not null default 'both'
  check (download_mode in ('both', 'generated', 'uploaded'));
