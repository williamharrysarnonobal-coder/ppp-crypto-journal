alter table public.finance_recurring add column if not exists pauses jsonb not null default '[]'::jsonb;
