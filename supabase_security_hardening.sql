alter table public.coin_status enable row level security;
alter table public.sync_state  enable row level security;

revoke execute on function public.handle_new_user_access() from public, anon, authenticated;
revoke execute on function public.handle_new_user_profile() from public, anon, authenticated;
