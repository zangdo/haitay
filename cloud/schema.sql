-- Haitay trên Supabase. Mở SQL Editor, dán cả file này, bấm Run. Chạy lại nhiều lần không sao.

create table if not exists topics (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null check (length(trim(name)) between 1 and 40),
  color      text not null default '#ffd500',
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  topic_id   uuid references topics on delete set null,   -- null = Chưa phân loại
  device_id  text not null,
  first_seq  bigint not null,
  started_at bigint not null,                             -- giây unix, UTC
  estimated  boolean not null default false,              -- giờ bắt đầu là ước lượng
  unique (user_id, device_id, first_seq)                  -- nhận diện session, thay cho giờ
);

create table if not exists solves (
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  device_id  text not null,
  seq        bigint not null,                             -- số thứ tự thiết bị cấp, không bao giờ lặp
  session_id uuid not null references sessions on delete cascade,
  time_ms    integer not null check (time_ms >= 0),
  ts         bigint not null,
  deleted    boolean not null default false,
  penalty    smallint not null default 0 check (penalty in (0, 1, 2)),  -- 0 không phạt, 1 cộng 2 giây, 2 DNF
  primary key (user_id, device_id, seq)                   -- gửi lại cũng không tạo bản trùng
);
-- Bảng tạo từ trước chưa có cột phạt thì thêm vào, dữ liệu cũ giữ nguyên và coi như không phạt.
alter table solves add column if not exists penalty smallint not null default 0 check (penalty in (0, 1, 2));
create index if not exists solves_by_session on solves (session_id, seq);

-- Mỗi người chỉ thấy và sửa được dữ liệu của mình.
alter table topics   enable row level security;
alter table sessions enable row level security;
alter table solves   enable row level security;
drop policy if exists own_topics on topics;
drop policy if exists own_sessions on sessions;
drop policy if exists own_solves on solves;
create policy own_topics   on topics   for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_sessions on sessions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_solves   on solves   for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on topics, sessions, solves to authenticated;

-- Nhập mọi session trong MỘT giao dịch: lỗi ở đâu thì không có gì được lưu.
-- Web chỉ gửi ACK cho thiết bị sau khi hàm này trả về. Kết quả là số lượt mới thêm.
create or replace function import_sessions(p jsonb) returns integer
language plpgsql security invoker set search_path = public as $$
declare
  s jsonb; sid uuid; n integer; added integer := 0;
begin
  if auth.uid() is null then raise exception 'chua dang nhap'; end if;
  for s in select * from jsonb_array_elements(p) loop
    insert into sessions (topic_id, device_id, first_seq, started_at, estimated)
    values ((select id from topics where id = (s->>'topic_id')::uuid),
            s->>'device_id', (s->>'first_seq')::bigint, (s->>'started_at')::bigint, (s->>'estimated')::boolean)
    on conflict (user_id, device_id, first_seq) do nothing;

    select id into strict sid from sessions
     where user_id = auth.uid() and device_id = s->>'device_id' and first_seq = (s->>'first_seq')::bigint;

    insert into solves (device_id, seq, session_id, time_ms, ts, deleted, penalty)
    select s->>'device_id', (x->>0)::bigint, sid, (x->>1)::integer, (x->>2)::bigint, (x->>3)::boolean, coalesce((x->>4)::smallint, 0)
      from jsonb_array_elements(s->'solves') x
    on conflict (user_id, device_id, seq) do update
      set deleted = excluded.deleted,
          penalty = excluded.penalty;
    get diagnostics n = row_count;
    added := added + n;
  end loop;
  return added;
end $$;
revoke execute on function import_sessions(jsonb) from public, anon;
grant execute on function import_sessions(jsonb) to authenticated;
notify pgrst, 'reload schema';  -- để web thấy cột mới ngay
