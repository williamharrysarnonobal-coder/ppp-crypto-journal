-- Feed comments (owner 2026-11-30): short notes added later under a day's
-- post in the Feed, like comments on a Facebook post. One row per comment.
-- Safe to run again.

create table if not exists feed_comments (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) default auth.uid(),
  day date not null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists feed_comments_user_day on feed_comments (user_id, day);

alter table feed_comments enable row level security;

drop policy if exists "own feed comments select" on feed_comments;
create policy "own feed comments select" on feed_comments for select
  using (auth.uid() = user_id and is_approved_user());
drop policy if exists "own feed comments insert" on feed_comments;
create policy "own feed comments insert" on feed_comments for insert
  with check (auth.uid() = user_id and is_approved_user());
drop policy if exists "own feed comments update" on feed_comments;
create policy "own feed comments update" on feed_comments for update
  using (auth.uid() = user_id and is_approved_user())
  with check (auth.uid() = user_id and is_approved_user());
drop policy if exists "own feed comments delete" on feed_comments;
create policy "own feed comments delete" on feed_comments for delete
  using (auth.uid() = user_id and is_approved_user());
