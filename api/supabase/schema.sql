begin;

create table if not exists public.artists (
  slug text primary key,
  name text not null,
  kind text not null check (kind in ('group', 'solo')),
  rank integer not null unique,
  era text not null,
  roles text not null,
  origin text not null,
  genre text not null,
  summary text not null,
  bio text not null,
  highlights text not null,
  tags text[] not null,
  image text,
  initials text not null
);

create table if not exists public.albums (
  slug text primary key,
  title text not null,
  artist_slug text not null references public.artists(slug),
  artist_name text not null,
  rank integer not null unique,
  year integer not null,
  format text not null check (format in ('Mono', 'Stereo', 'Solo')),
  catalog text not null,
  label text not null,
  track_count integer not null check (track_count > 0),
  cover text not null,
  artwork text not null,
  selection_art text,
  collection_art text,
  studio text,
  producer text,
  sides text[] not null,
  edition text not null,
  source_url text check (source_url like 'https://%')
);

create table if not exists public.tracks (
  id text primary key,
  album_slug text not null references public.albums(slug),
  title text not null,
  position integer not null check (position > 0),
  side integer not null check (side in (1, 2)),
  duration text not null check (duration ~ '^[0-9]+:[0-5][0-9]$'),
  credit text not null,
  description text,
  annotation text,
  writer text,
  writing_note text,
  source_url text check (source_url like 'https://%'),
  check (writing_note is null or source_url is not null),
  unique (album_slug, position)
);

alter table public.albums add column if not exists summary text;
alter table public.tracks add column if not exists writing_source_url text check (writing_source_url like 'https://%');

create index if not exists albums_artist_slug_idx on public.albums(artist_slug);

alter table public.artists enable row level security;
alter table public.albums enable row level security;
alter table public.tracks enable row level security;

revoke all privileges on public.artists, public.albums, public.tracks from public, anon, authenticated;
grant select on public.artists, public.albums, public.tracks to anon, authenticated;

drop policy if exists catalog_read on public.artists;
drop policy if exists catalog_read on public.albums;
drop policy if exists catalog_read on public.tracks;
create policy catalog_read on public.artists for select to anon, authenticated using (true);
create policy catalog_read on public.albums for select to anon, authenticated using (true);
create policy catalog_read on public.tracks for select to anon, authenticated using (true);

create table if not exists public.album_comments (
  id uuid primary key default gen_random_uuid(),
  album_slug text not null references public.albums(slug) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000 and body ~ '[^[:space:]]'),
  owner_hash text not null check (owner_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

create index if not exists album_comments_album_created_idx
  on public.album_comments(album_slug, created_at desc, id desc);

alter table public.album_comments enable row level security;
revoke all privileges on public.album_comments from public, anon, authenticated;

create or replace function public.list_album_comments(target_album text, viewer text)
returns table (id uuid, album_slug text, body text, created_at timestamptz, updated_at timestamptz, can_edit boolean)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.album_slug, c.body, c.created_at, c.updated_at,
    coalesce(c.owner_hash = viewer, false)
  from public.album_comments c
  where c.album_slug = target_album
  order by c.created_at desc, c.id desc;
$$;

create or replace function public.write_album_comment(
  action text, target_album text, comment_id uuid, comment_body text, viewer text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  saved public.album_comments;
begin
  if viewer is null or viewer !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid comment owner' using errcode = '22023';
  end if;

  case action
    when 'create' then
      insert into public.album_comments (album_slug, body, owner_hash)
      values (target_album, comment_body, viewer)
      returning * into saved;
    when 'update' then
      update public.album_comments
      set body = comment_body, updated_at = now()
      where id = comment_id and album_slug = target_album and owner_hash = viewer
      returning * into saved;
    when 'delete' then
      delete from public.album_comments
      where id = comment_id and album_slug = target_album and owner_hash = viewer
      returning * into saved;
    else
      raise exception 'Invalid comment action' using errcode = '22023';
  end case;

  if not found then
    return null;
  end if;
  return (to_jsonb(saved) - 'owner_hash') || jsonb_build_object('can_edit', true);
end;
$$;

revoke all on function public.list_album_comments(text, text) from public;
revoke all on function public.write_album_comment(text, text, uuid, text, text) from public;
grant execute on function public.list_album_comments(text, text) to anon, authenticated;
grant execute on function public.write_album_comment(text, text, uuid, text, text) to anon, authenticated;

commit;
