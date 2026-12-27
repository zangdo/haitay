// Mọi con số trên dashboard tính ở đây, từ dữ liệu thô:
//   session = { id, topicId, startedAt (giây unix), estimated, solves: [{ seq, ms, ts, del, pen }] }
// Lượt đã bỏ (del) không tham gia phép tính nào. ms luôn là số đo gốc; phạt chỉ cộng lúc tính (eff).
// pen: 0 không phạt, 1 cộng 2 giây, 2 DNF. DNF là vô cực: tính vào Ao như lượt chậm nhất, không tính vào trung bình.
(function (root) {
  const live = (s) => s.solves.filter((x) => !x.del);
  const eff = (x) => (x.pen === 2 ? Infinity : x.pen === 1 ? x.ms + 2000 : x.ms), effs = (s) => live(s).map(eff), fin = (a) => a.filter(isFinite);
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const sd = (a) => {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1));
  };
  const quantile = (a, q) => {
    if (!a.length) return null;
    const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p);
    return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i);
  };

  // Ao: bỏ 5 % nhanh nhất và 5 % chậm nhất (làm tròn lên), lấy trung bình phần còn lại.
  function ao(times, n) {
    if (times.length < n) return null;
    const w = times.slice(-n).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), cut = Math.ceil(0.05 * n);  // không dùng a - b vì hai DNF trừ nhau ra NaN
    if (w[n - cut - 1] === Infinity) return Infinity;
    return Math.round(mean(w.slice(cut, n - cut)) / 10) * 10;
  }
  const rolling = (times, n) => times.map((_, i) => ao(times.slice(Math.max(0, i + 1 - n), i + 1), n));
  const minOf = (a) => a.reduce((m, x) => (x != null && (m == null || x < m) ? x : m), null);

  function sessionStats(s) {
    const t = effs(s), f = fin(t);
    return {
      count: t.length, dropped: s.solves.length - t.length, dnf: t.length - f.length,
      mean: mean(f), best: minOf(t), sd: sd(f), q1: quantile(f, 0.25), q3: quantile(f, 0.75),
      ao5: minOf(rolling(t, 5)), ao12: minOf(rolling(t, 12)), total: f.reduce((x, y) => x + y, 0),
    };
  }

  const byTime = (sessions) => [...sessions].sort((a, b) => a.startedAt - b.startedAt || a.solves[0]?.seq - b.solves[0]?.seq);

  // Mọi lượt của chủ đề theo thứ tự thời gian. Ao5 và Ao12 không vắt qua hai session, Ao100 thì có.
  function timeline(sessions) {
    const out = [];
    byTime(sessions).forEach((s, si) => {
      const l = live(s), t = l.map(eff), r5 = rolling(t, 5), r12 = rolling(t, 12);
      l.forEach((x, i) => out.push({ ms: t[i], pen: x.pen || 0, ts: x.ts, session: s, si, inSession: i + 1, ao5: r5[i], ao12: r12[i], ao100: null }));
    });
    const all = out.map((x) => x.ms);
    out.forEach((x, i) => { x.ao100 = i >= 99 ? ao(all.slice(i - 99, i + 1), 100) : null; });
    return out;
  }

  function summary(sessions) {
    const st = sessions.map(sessionStats), tl = timeline(sessions), t = tl.map((x) => x.ms);
    // "Phong độ": trung bình cắt của 100 lượt gần nhất; chưa đủ thì lùi về 12 rồi 5.
    const n = [100, 12, 5].find((k) => t.length >= k) || null;
    const form = n ? ao(t, n) : null;
    const before = n && t.length >= 2 * n ? ao(t.slice(0, -n), n) : null;
    return {
      solves: t.length, sessions: sessions.length, total: fin(t).reduce((x, y) => x + y, 0),
      best: minOf(t), ao5: minOf(st.map((x) => x.ao5)), ao12: minOf(st.map((x) => x.ao12)),
      ao100: minOf(tl.map((x) => x.ao100)), formN: n, form, formBefore: before,
    };
  }

  // Những lần phá kỷ lục một lượt và Ao5, cũ trước mới sau.
  function records(sessions) {
    const single = [], avg5 = [];
    let b1 = Infinity, b5 = Infinity;
    byTime(sessions).forEach((s) => {
      const l = live(s), t = l.map(eff), r5 = rolling(t, 5);
      l.forEach((x, i) => {
        if (t[i] < b1) { single.push({ ms: t[i], by: b1 === Infinity ? null : b1 - t[i], ts: x.ts, session: s }); b1 = t[i]; }
        if (r5[i] != null && r5[i] < b5) { avg5.push({ ms: r5[i], by: b5 === Infinity ? null : b5 - r5[i], ts: x.ts, session: s }); b5 = r5[i]; }
      });
    });
    return { single, avg5 };
  }

  function histogram(all, target = 16) {
    const times = fin(all);
    if (!times.length) return { step: 1000, bins: [] };
    // Vài lượt quá chậm không được kéo giãn cả biểu đồ: gộp phần trên phân vị 99 vào cột cuối.
    const lo = Math.min(...times), hi = Math.max(quantile(times, 0.99), lo + 1);
    const steps = [100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 30000, 60000];
    const step = steps.find((s) => (hi - lo) / s <= target) || 60000;
    const from = Math.floor(lo / step) * step, n = Math.max(1, Math.floor((hi - from) / step) + 1);
    const bins = Array.from({ length: n }, (_, i) => ({ from: from + i * step, to: from + (i + 1) * step, count: 0, open: false }));
    times.forEach((t) => {
      const i = Math.floor((t - from) / step);
      if (i >= n) bins[n - 1].open = true;
      bins[Math.min(i, n - 1)].count++;
    });
    return { step, bins };
  }

  // Trong một session, lượt đầu có chậm hơn, lượt cuối có mệt không?
  // Mỗi lượt so với trung bình của chính session đó, rồi gom theo vị trí.
  const GROUPS = [[1, 5], [6, 10], [11, 20], [21, 30], [31, 50], [51, Infinity]];
  function withinSession(sessions) {
    const acc = GROUPS.map(() => ({ d: [], s: new Set() }));
    sessions.forEach((s) => {
      const t = effs(s);
      if (t.length < 12) return;
      const m = mean(fin(t));
      t.forEach((x, i) => {
        if (!isFinite(x)) return;
        const g = GROUPS.findIndex(([a, b]) => i + 1 >= a && i + 1 <= b);
        acc[g].d.push(x - m); acc[g].s.add(s.id);
      });
    });
    return GROUPS.map(([a, b], i) => ({ label: b === Infinity ? `${a}+` : `${a}–${b}`, from: a, diff: mean(acc[i].d), sessions: acc[i].s.size, solves: acc[i].d.length }))
      .filter((g) => g.sessions >= 3);
  }

  const dayKey = (ts) => { const d = new Date(ts * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  function perDay(sessions) {
    const m = new Map();
    sessions.forEach((s) => { const k = dayKey(s.startedAt); m.set(k, (m.get(k) || 0) + live(s).length); });
    return m;
  }

  // Vài câu nhận xét. Câu nào chưa đủ dữ liệu thì không nói.
  function insights(sessions, now) {
    const out = [], D = 86400, sec = (ms) => (Math.abs(ms) / 1000).toFixed(2) + " giây";
    const pick = (a, b) => sessions.filter((s) => s.startedAt > now - a * D && s.startedAt <= now - b * D).flatMap((s) => fin(effs(s)));
    const cur = pick(14, 0), prev = pick(28, 14);
    if (cur.length >= 30 && prev.length >= 30) {
      const d = mean(cur) - mean(prev), noise = 2 * Math.sqrt(sd(cur) ** 2 / cur.length + sd(prev) ** 2 / prev.length);
      if (Math.abs(d) <= noise) out.push({ kind: "flat", text: `Hai tuần nay tốc độ gần như không đổi so với hai tuần trước (chênh ${sec(d)}). Thử đổi bài tập nếu muốn bứt lên.` });
      else if (d < 0) out.push({ kind: "good", text: `Hai tuần nay nhanh hơn hai tuần trước ${sec(d)} mỗi lượt. Cách tập hiện tại đang hiệu quả.` });
      else out.push({ kind: "bad", text: `Hai tuần nay chậm hơn hai tuần trước ${sec(d)} mỗi lượt. Nên giảm số lượt và tập lại công thức.` });
    }
    const w = withinSession(sessions), avg = mean(sessions.flatMap((s) => fin(effs(s))));
    const first = w.find((g) => g.from === 1), late = w.filter((g) => g.from >= 21).pop();
    if (first && first.diff > avg * 0.02) out.push({ kind: "tip", text: `5 lượt đầu mỗi session thường chậm hơn ${sec(first.diff)}. Khởi động vài lượt trước khi tính giờ nghiêm túc.` });
    if (late && late.diff > avg * 0.02) out.push({ kind: "tip", text: `Từ lượt ${late.from} trở đi thường chậm hơn ${sec(late.diff)}. Có thể tay đã mỏi, nên nghỉ giữa chừng.` });
    const t = fin(timeline(sessions).map((x) => x.ms));
    if (t.length >= 200) {
      const a = sd(t.slice(-100)) / mean(t.slice(-100)), b = sd(t.slice(-200, -100)) / mean(t.slice(-200, -100));
      if (a < b * 0.85) out.push({ kind: "good", text: "100 lượt gần nhất đều tay hơn hẳn 100 lượt trước đó." });
      else if (a > b * 1.2) out.push({ kind: "bad", text: "100 lượt gần nhất thất thường hơn 100 lượt trước đó: có lượt rất nhanh nhưng cũng nhiều lượt hỏng nhịp." });
    }
    return out.slice(0, 3);
  }

  // 15360 -> "15.36", 65360 -> "1:05.36". Một lượt thì cắt bớt, trung bình thì làm tròn (như luật WCA).
  function fmt(ms, round) {
    if (ms === Infinity) return "DNF";
    if (ms == null || !isFinite(ms)) return "–";
    const cs = round ? Math.round(ms / 10) : Math.floor(ms / 10), s = Math.floor(cs / 100), h = Math.floor(s / 3600);
    const c = String(cs % 100).padStart(2, "0"), two = (x) => String(x).padStart(2, "0");
    if (h) return `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}.${c}`;
    return s >= 60 ? `${Math.floor(s / 60)}:${two(s % 60)}.${c}` : `${s}.${c}`;
  }

  // Cửa sổ các lượt mới nhất để thấy Ao hiện tại từ đâu ra: lấy total lượt cuối, trong đó n lượt cuối là phần đang tính.
  // Ao ở đây tính nối tiếp qua các session, giống ô Phong độ. prev là Ao của đúng n lượt liền trước.
  function recentWindow(sessions, total, n) {
    const tl = timeline(sessions), t = tl.map((x) => x.ms), from = Math.max(0, tl.length - total), at = (i) => (i + 1 >= n ? ao(t.slice(i + 1 - n, i + 1), n) : null);
    const points = tl.slice(from).map((p, i) => ({ ms: p.ms, pen: p.pen, ts: p.ts, ao: at(from + i), active: from + i >= tl.length - n }));
    return { n, points, cur: at(tl.length - 1), prev: at(tl.length - 1 - n) };
  }

  // Mỗi ngày tập một dòng. Ngày lấy theo lúc bắt đầu session, giống Lịch tập. ao12 và ao100 là giá trị ở lượt cuối ngày.
  function daily(sessions) {
    const m = new Map();
    timeline(sessions).forEach((p) => {
      const k = dayKey(p.session.startedAt);
      if (!m.has(k)) m.set(k, { day: k, ts: p.session.startedAt, t: [], ao100: null });
      const d = m.get(k); d.t.push(p.ms); d.ao100 = p.ao100;
    });
    return [...m.values()].map((d) => ({ day: d.day, ts: d.ts, count: d.t.length, best: minOf(fin(d.t)), mean: mean(fin(d.t)), ao12: ao(d.t, 12), ao100: d.ao100 }));
  }

  root.Stats = { live, eff, mean, sd, quantile, ao, rolling, sessionStats, byTime, timeline, summary, records, histogram, withinSession, dayKey, perDay, recentWindow, daily, insights, fmt };
  if (typeof module !== "undefined") module.exports = root.Stats;
})(typeof window !== "undefined" ? window : globalThis);
