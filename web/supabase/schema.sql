-- Schema Supabase / PostgreSQL pour les offres signees (version 3 : lots de dragons).
-- A executer dans Supabase > SQL Editor. Peut etre relance sans risque.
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
  token_ids   text[] not null,                -- dragons donnes (+ dragons recus une fois l'echange fait)
  wants       jsonb not null default '[]',    -- dragons demandes : description, racine, numeros acceptables
  filled_token_ids text[],                    -- dragons donnes par la personne qui a accepte
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Mise a jour d'une base creee avec une version precedente (offres par espece) :
-- les anciennes offres ne sont plus executables avec le nouveau contrat ; on les supprime.
alter table public.offers add column if not exists wants jsonb not null default '[]';
alter table public.offers add column if not exists filled_token_ids text[];
delete from public.offers where not (offer ? 'wantRoots');
alter table public.offers drop column if exists species_root;
alter table public.offers drop column if exists species_label;
alter table public.offers drop column if exists maker_species;
alter table public.offers drop column if exists filled_token_id;
drop index if exists public.offers_species_idx;

create index if not exists offers_maker_idx  on public.offers (maker);
create index if not exists offers_taker_idx  on public.offers (taker);
create index if not exists offers_status_idx on public.offers (status);
create index if not exists offers_tokens_idx on public.offers using gin (token_ids);

-- RLS active SANS politique : aucune lecture/ecriture possible avec la cle publique "anon".
-- Seule la cle service_role (cote serveur Next.js) contourne RLS.
alter table public.offers enable row level security;
