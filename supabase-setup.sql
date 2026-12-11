-- 行銷人沙龍自我介紹牆（免登入版）：在 xiaowang-jiji 的 SQL Editor 整段貼上執行
-- 認人方式：每個瀏覽器第一次進站時自己產生一把隨機鑰匙（secret）存在本機，
-- 新增／修改／刪除都要帶這把鑰匙，經由下面的函式檢查；鑰匙本身誰都讀不到。

-- 清掉上一版（需要匿名登入的那版）；表裡還沒有資料
drop policy if exists "salon-1212 insert own" on storage.objects;
drop policy if exists "salon-1212 delete own" on storage.objects;
drop policy if exists "salon-1212 select own" on storage.objects;
drop table if exists "1212".intros;

create schema if not exists "1212";
grant usage on schema "1212" to anon, authenticated;

create table "1212".intros (
  id uuid primary key default gen_random_uuid(),
  secret uuid not null unique,
  name text not null check (char_length(name) between 1 and 20),
  title text not null check (char_length(title) between 1 and 40),
  text text not null check (char_length(text) between 1 and 100),
  link text not null default '' check (link = '' or (link ~* '^https?://' and char_length(link) <= 300)),
  image text check (image ~ '^[0-9a-f-]{36}\.jpg$'),
  updated_at timestamptz not null default now()
);

alter table "1212".intros enable row level security;
-- 只能讀，而且讀不到 secret 欄；不能直接寫，寫入只能走下面的函式
grant select (id, name, title, link, text, image, updated_at) on "1212".intros to anon, authenticated;
create policy "intros read" on "1212".intros for select to anon, authenticated using (true);

-- 新增或修改自己那張（同一把鑰匙只會有一張）
-- p_keep_image = true 時沿用舊照片，否則換成 p_image（null ＝ 移除）
create function "1212".save_intro(p_secret uuid, p_name text, p_title text, p_text text, p_link text, p_image text, p_keep_image boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into "1212".intros as t (secret, name, title, text, link, image)
  values (p_secret, trim(p_name), trim(p_title), trim(p_text), coalesce(trim(p_link), ''), p_image)
  on conflict (secret) do update set
    name = excluded.name, title = excluded.title, text = excluded.text, link = excluded.link,
    image = case when p_keep_image then t.image else excluded.image end,
    updated_at = now()
  returning id into v_id;
  return v_id;
end $$;

create function "1212".delete_intro(p_secret uuid)
returns void language sql security definer set search_path = '' as $$
  delete from "1212".intros where secret = p_secret;
$$;

-- 這把鑰匙對應哪一張（網站用來標「自己的」）
create function "1212".my_intro_id(p_secret uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select id from "1212".intros where secret = p_secret;
$$;

grant execute on function "1212".save_intro(uuid, text, text, text, text, text, boolean) to anon, authenticated;
grant execute on function "1212".delete_intro(uuid) to anon, authenticated;
grant execute on function "1212".my_intro_id(uuid) to anon, authenticated;

-- 照片：bucket salon-1212（上一版已建好），任何人都只能「新增」，不能改、不能刪
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('salon-1212', 'salon-1212', true, 2097152, array['image/jpeg'])
on conflict (id) do nothing;
create policy "salon-1212 insert" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'salon-1212');
