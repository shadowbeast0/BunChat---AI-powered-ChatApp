create table if not exists public.bc_rows (
  kind text not null,
  id text not null,
  data jsonb not null,
  primary key (kind, id)
);

alter table public.bc_rows enable row level security;
revoke all on public.bc_rows from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('bunchat', 'bunchat', true, 52428800)
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit;
