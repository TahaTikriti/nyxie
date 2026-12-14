-- One row per phone. Only the reminder function (service role) can read or write.
create table if not exists public.pill_devices (
  id uuid primary key,
  sub jsonb,
  reminders jsonb not null default '[]',
  last_sent bigint not null default 0,
  ckey text,  -- hash of the shared code, on her phone only, so pokes can find it
  updated_at timestamptz not null default now()
);
alter table public.pill_devices enable row level security;

create table if not exists public.pill_secrets (name text primary key, value text not null);
alter table public.pill_secrets enable row level security;

-- Mascot pictures shared between phones, found by the hash of a sync code.
create table if not exists public.pill_pics (
  key text primary key,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.pill_pics enable row level security;

-- Her pill diary, backed up by her phone and found by the hash of the shared code.
create table if not exists public.pill_hist (
  key text not null,
  dev uuid not null,
  takes jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  primary key (key, dev)
);
alter table public.pill_hist enable row level security;

-- Little messages sent to her phone.
create table if not exists public.pill_pokes (
  id bigint generated always as identity primary key,
  key text not null,
  body text not null,
  sender text not null default '',
  at bigint not null
);
create index if not exists pill_pokes_key_at on public.pill_pokes (key, at desc);
alter table public.pill_pokes enable row level security;
