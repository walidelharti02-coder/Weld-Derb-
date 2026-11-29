create table if not exists public.city_scores (
  id uuid primary key default gen_random_uuid(),
  nickname text not null check (length(trim(nickname)) between 1 and 24),
  city text not null check (city in ('الدار البيضاء','الرباط','مراكش','طنجة','فاس','أكادير','وجدة','خريبكة','برشيد','مكناس')),
  score integer not null check (score >= 0)
);
create index if not exists city_scores_rank on public.city_scores(score desc);
alter table public.city_scores enable row level security;
revoke all on public.city_scores from anon, authenticated;
grant select, insert(nickname,city,score) on public.city_scores to anon, authenticated;
drop policy if exists read_scores on public.city_scores;
create policy read_scores on public.city_scores for select to anon, authenticated using (true);
drop policy if exists submit_scores on public.city_scores;
create policy submit_scores on public.city_scores for insert to anon, authenticated with check (true);
