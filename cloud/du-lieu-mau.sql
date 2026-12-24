-- Đổ dữ liệu mẫu (45 ngày tập) vào MỘT tài khoản để trình diễn dashboard.
-- 1. Lên web bấm "Tạo tài khoản mới", đặt tên trùng với dòng "ten" bên dưới.
-- 2. Dán cả file này vào SQL Editor, bấm Run.
-- Chạy lại thì xóa dữ liệu mẫu cũ của tài khoản đó rồi tạo lại, ngày luôn tính lùi từ hôm nay.
-- Mọi session mẫu mang mã máy HT-DEMO nên không lẫn với dữ liệu đo thật.
do $$
declare
  ten constant text := 'demo';        -- tên đăng nhập của tài khoản mẫu
  uid uuid; sid uuid; topic uuid; ids uuid[] := '{}';
  names  text[]    := array['3x3', '4x4', '5x5'];
  colors text[]    := array['#ffd500', '#0046ad', '#ff5800'];
  t0     numeric[] := array[24500, 88000, 168000];   -- mức lúc mới tập (ms)
  t1     numeric[] := array[17200, 65000, 128000];   -- mức hướng tới (ms)
  often  numeric[] := array[0.86, 0.55, 0.42];       -- khả năng tập loại đó trong một ngày
  few    int[]     := array[18, 12, 12];
  many   int[]     := array[44, 21, 16];
  today  timestamp := date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh');
  back int; c int; k int; n int; ms int; seq bigint := 1; clock bigint; total int := 0; sessions_n int := 0;
  p numeric; level numeric; loose boolean; g float8;
begin
  select id into uid from auth.users where email = lower(ten) || '@haitay-user.com';
  if uid is null then
    raise exception 'Chưa có tài khoản "%". Lên web tạo tài khoản đó trước rồi chạy lại.', ten;
  end if;
  perform setseed(0.2026);
  delete from sessions where user_id = uid and device_id = 'HT-DEMO';

  for c in 1..3 loop
    select id into topic from topics where user_id = uid and name = names[c] order by created_at limit 1;
    if topic is null then
      insert into topics (user_id, name, color, created_at)
      values (uid, names[c], colors[c], now() + c * interval '1 millisecond') returning id into topic;
    end if;
    ids := ids || topic;
  end loop;

  for back in reverse 45..1 loop
    continue when back in (38, 31, 30, 17);          -- mấy ngày nghỉ
    p := 1 - back / 45.0;
    clock := extract(epoch from (today - back * interval '1 day' + interval '19 hours') at time zone 'Asia/Ho_Chi_Minh')::bigint
             + floor(random() * 4000)::int;
    for c in 1..3 loop
      loose := (back = 3 and c = 2) or (back = 2 and c in (1, 3)) or (back = 1 and c = 1);
      continue when not loose and (random() > often[c] and back not in (4, 6) or back <= 2);
      n := few[c] + floor(random() * (many[c] - few[c] + 1))::int;
      g := sqrt(-2 * ln(1 - random())) * cos(2 * pi() * random());
      level := (t1[c] + (t0[c] - t1[c]) * exp(-2.0 * p)) * (1 + 0.03 * g);
      insert into sessions (user_id, topic_id, device_id, first_seq, started_at, estimated)
      values (uid, case when loose then null else ids[c] end, 'HT-DEMO', seq, clock, back in (24, 41))
      returning id into sid;
      sessions_n := sessions_n + 1;
      for k in 1..n loop
        g := sqrt(-2 * ln(1 - random())) * cos(2 * pi() * random());
        ms := round(level * greatest(0.76, exp((case c when 1 then 0.115 when 2 then 0.085 else 0.07 end) * g)
              + case when k <= 5 then 0.07 * (1 - (k - 1) / 6.0) else 0 end      -- chưa nóng tay
              + case when k > 30 then 0.035 else 0 end                          -- bắt đầu mỏi
              + case when random() < 0.03 then 0.35 else 0 end));               -- hỏng một lượt
        clock := clock + ceil(ms / 1000.0)::int;
        insert into solves (user_id, device_id, seq, session_id, time_ms, ts, deleted)
        values (uid, 'HT-DEMO', seq, sid, ms, clock, random() < 0.02);
        clock := clock + 20 + floor(random() * 25)::int;
        seq := seq + 1; total := total + 1;
      end loop;
      clock := clock + 240 + floor(random() * 600)::int;
    end loop;
  end loop;
  raise notice 'Xong: % session, % lượt.', sessions_n, total;
end $$;

-- Bảng tóm tắt để kiểm tra (chủ đề trống = Chưa phân loại).
select coalesce(t.name, 'Chưa phân loại') as chu_de, count(distinct s.id) as so_session, count(*) as so_luot,
       round(min(v.time_ms) / 1000.0, 2) as nhanh_nhat, round(avg(v.time_ms) / 1000.0, 2) as trung_binh,
       to_char(to_timestamp(min(s.started_at)) at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI') as tu,
       to_char(to_timestamp(max(v.ts)) at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI') as den
from sessions s join solves v on v.session_id = s.id left join topics t on t.id = s.topic_id
where s.device_id = 'HT-DEMO'
group by t.name order by t.name nulls last;
