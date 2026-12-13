-- One row per phone. Only the reminder function (service role) can read or write.
create table if not exists public.pill_devices (
  id uuid primary key,
  sub jsonb,
  reminders jsonb not null default '[]',
  last_sent bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.pill_devices enable row level security;

create table if not exists public.pill_secrets (name text primary key, value text not null);
alter table public.pill_secrets enable row level security;
