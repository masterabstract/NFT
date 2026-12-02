-- Schema Supabase / PostgreSQL pour les offres signees.
-- A executer dans Supabase > SQL Editor.
-- L'acces se fait UNIQUEMENT cote serveur avec la cle service_role (jamais exposee au navigateur).

create table if not exists public.offers (
  id          text primary key,               -- struct hash EIP-712 (0x...)
  offer       jsonb not null,                 -- offre complete (bigint en chaines)
  signature   text not null,
  status      text not null check (status in ('active','executed','cancelled','declined','expired','countered')),
  parent_id   text references public.offers(id),
  message     text check (char_length(message) <= 280),
  hidden      boolean not null default false,  -- masquee par un administrateur
  tx_hash     text,
  maker       text not null,                  -- adresse en minuscules
  taker       text not null,                  -- 0x000.. pour une offre ouverte
  token_ids   text[] not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists offers_maker_idx  on public.offers (maker);
create index if not exists offers_taker_idx  on public.offers (taker);
create index if not exists offers_status_idx on public.offers (status);
create index if not exists offers_tokens_idx on public.offers using gin (token_ids);

-- RLS active SANS politique : aucune lecture/ecriture possible avec la cle publique "anon".
-- Seule la cle service_role (cote serveur Next.js) contourne RLS.
alter table public.offers enable row level security;
