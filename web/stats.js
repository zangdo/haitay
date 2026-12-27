// Mọi con số trên dashboard tính ở đây, từ dữ liệu thô:
//   session = { id, topicId, startedAt (giây unix), estimated, solves: [{ seq, ms, ts, del, pen }] }
// Lượt đã bỏ (del) không tham gia phép tính nào. pen: 0=OK, 1=+2 (+2000 ms), 2=DNF (Infinity).
(function (root) {
  const DNF = Infinity;
  const live = (s) => s.solves.filter((x) => !x.del);
  const eff = (x) => (x.pen === 2 ? DNF : x.ms + (x.pen === 1 ? 2000 : 0));
  const fin = (a) => a.filter((x) => x != null && isFinite(x));
  const mean = (a) => { const f = fin(a); return f.length ? f.reduce((x, y) => x + y, 0) / f.length : null; };
  const sd = (a) => {
    const f = fin(a);
    if (f.length < 2) return null;
    const m = mean(f);
    return Math.sqrt(f.reduce((x, y) => x + (y - m) ** 2, 0) / (f.length - 1));
  };
  const quantile = (a, q) => {
    const f = fin(a);
    if (!f.length) return null;
    const s = [...f].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p);
    return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i);
  };

  // Ao kiểu csTimer/WCA: bỏ ceil(5 % n) ở mỗi đầu; còn DNF trong phần giữ thì cả Ao thành DNF.
  function ao(times, n) {
    if (times.length < n) return null;
    const w = times.slice(-n).sort((a, b) => a - b), cut = Math.ceil(0.05 * n), kept = w.slice(cut, n - cut);
    if (!isFinite(kept[kept.length - 1])) return DNF;
    return Math.round(mean(kept) / 10) * 10;
  }
  const rolling = (times, n) => times.map((_, i) => ao(times.slice(Math.max(0, i + 1 - n), i + 1), n));
  const minOf = (a) => a.reduce((m, x) => (x != null && isFinite(x) && (m == null || x < m) ? x : m), null);

  function sessionStats(s) {
    const e = live(s).map(eff), f = fin(e);
    return {
      count: e.length, dropped: s.solves.length - e.length,
      mean: mean(f), best: minOf(f), sd: sd(f), q1: quantile(f, 0.25), q3: quantile(f, 0.75),
      ao5: minOf(rolling(e, 5)), ao12: minOf(rolling(e, 12)), total: f.reduce((x, y) => x + y, 0),
    };
  }

  const byTime = (sessions) => [...sessions].sort((a, b) => a.startedAt - b.startedAt || a.solves[0]?.seq - b.solves[0]?.seq);

  // Mọi lượt của chủ đề theo thứ tự thời gian. Ao5 và Ao12 không vắt qua hai session, Ao100 thì có.
  function timeline(sessions) {
    const out = [];
    byTime(sessions).forEach((s, si) => {
      const l = live(s), e = l.map(eff), r5 = rolling(e, 5), r12 = rolling(e, 12);
      l.forEach((x, i) => out.push({ ms: x.ms, pen: x.pen || 0, eff: e[i], ts: x.ts, session: s, si, inSession: i + 1, ao5: r5[i], ao12: r12[i], ao100: null }));
    });
    const all = out.map((x) => x.eff);
    out.forEach((x, i) => { x.ao100 = i >= 99 ? ao(all.slice(i - 99, i + 1), 100) : null; });
    return out;
  }

  function summary(sessions) {
    const st = sessions.map(sessionStats), tl = timeline(sessions), e = tl.map((x) => x.eff), f = fin(e);
    const n = [100, 12, 5].find((k) => e.length >= k) || null;
    const form = n ? ao(e, n) : null;
    const before = n && e.length >= 2 * n ? ao(e.slice(0, -n), n) : null;
    return {
      solves: e.length, sessions: sessions.length, total: f.reduce((x, y) => x + y, 0),
      best: minOf(f), ao5: minOf(st.map((x) => x.ao5)), ao12: minOf(st.map((x) => x.ao12)),
      ao100: minOf(tl.map((x) => x.ao100)), formN: n, form, formBefore: before,
    };
  }

  function records(sessions) {
    const single = [], avg5 = [];
    let b1 = Infinity, b5 = Infinity;
    byTime(sessions).forEach((s) => {
      const l = live(s), e = l.map(eff), r5 = rolling(e, 5);
      l.forEach((x, i) => {
        if (isFinite(e[i]) && e[i] < b1) { single.push({ ms: e[i], by: b1 === Infinity ? null : b1 - e[i], ts: x.ts, session: s }); b1 = e[i]; }
        if (r5[i] != null && isFinite(r5[i]) && r5[i] < b5) { avg5.push({ ms: r5[i], by: b5 === Infinity ? null : b5 - r5[i], ts: x.ts, session: s }); b5 = r5[i]; }
      });
    });
    return { single, avg5 };
  }

  function histogram(times, target = 16) {
    const f = fin(times);
    if (!f.length) return { step: 1000, bins: [] };
    const lo = Math.min(...f), hi = Math.max(quantile(f, 0.99), lo + 1);
    const steps = [100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 30000, 60000];
    const step = steps.find((s) => (hi - lo) / s <= target) || 60000;
    const from = Math.floor(lo / step) * step, n = Math.max(1, Math.floor((hi - from) / step) + 1);
    const bins = Array.from({ length: n }, (_, i) => ({ from: from + i * step, to: from + (i + 1) * step, count: 0, open: false }));
    f.forEach((t) => {
      const i = Math.floor((t - from) / step);
      if (i >= n) bins[n - 1].open = true;
      bins[Math.min(i, n - 1)].count++;
    });
    return { step, bins };
  }

  const GROUPS = [[1, 5], [6, 10], [11, 20], [21, 30], [31, 50], [51, Infinity]];
  function withinSession(sessions) {
    const acc = GROUPS.map(() => ({ d: [], s: new Set() }));
    sessions.forEach((s) => {
      const t = fin(live(s).map(eff));
      if (t.length < 12) return;
      const m = mean(t);
      t.forEach((x, i) => {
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

  // Cửa sổ N lượt gần nhất (ví dụ 10 lượt cho Ao5, 20 lượt cho Ao12) với vùng highlight activeN lượt bên phải.
  function recentWindow(sessions, totalN, activeN) {
    const tl = timeline(sessions);
    if (!tl.length) return { totalN, activeN, activeStart: 0, curAo: null, prevAo: null, points: [] };
    const start = Math.max(0, tl.length - totalN);
    const pts = tl.slice(start);
    const activeStart = Math.max(0, pts.length - activeN);
    const allEff = tl.map((x) => x.eff);
    const points = pts.map((p, i) => {
      const idx = start + i;
      const a = idx + 1 >= activeN ? ao(allEff.slice(idx + 1 - activeN, idx + 1), activeN) : null;
      return { ms: p.ms, eff: p.eff, pen: p.pen, ts: p.ts, ao: a, inActive: i >= activeStart };
    });
    const curAo = pts.length >= activeN ? ao(pts.slice(-activeN).map((x) => x.eff), activeN) : null;
    let prevAo = null;
    if (pts.length >= 2 * activeN) prevAo = ao(pts.slice(0, activeN).map((x) => x.eff), activeN);
    else if (activeStart > 0 && points[activeStart - 1].ao != null) prevAo = points[activeStart - 1].ao;
    return { totalN, activeN, activeStart, curAo, prevAo, points };
  }

  // Tổng hợp theo ngày: mỗi ngày solve bao nhiêu lượt và kết quả (best, mean, Ao5, Ao12, Ao100) ra sao.
  function dailyTrend(sessions) {
    const tl = timeline(sessions);
    const byDay = new Map();
    tl.forEach((p) => {
      const k = dayKey(p.ts);
      if (!byDay.has(k)) byDay.set(k, { day: k, ts: p.ts, effs: [], ao100: null });
      const d = byDay.get(k);
      d.effs.push(p.eff);
      if (p.ao100 != null) d.ao100 = p.ao100;
    });
    return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => {
      const f = fin(d.effs);
      return {
        day: d.day, ts: d.ts, count: d.effs.length,
        best: minOf(f), mean: mean(f),
        ao5: ao(d.effs, 5), ao12: ao(d.effs, 12), ao100: d.ao100,
      };
    });
  }

  function insights(sessions, now) {
    const out = [], D = 86400, sec = (ms) => (Math.abs(ms) / 1000).toFixed(2) + " giây";
    const pick = (a, b) => fin(sessions.filter((s) => s.startedAt > now - a * D && s.startedAt <= now - b * D).flatMap((s) => live(s).map(eff)));
    const cur = pick(14, 0), prev = pick(28, 14);
    if (cur.length >= 30 && prev.length >= 30) {
      const d = mean(cur) - mean(prev), noise = 2 * Math.sqrt(sd(cur) ** 2 / cur.length + sd(prev) ** 2 / prev.length);
      if (Math.abs(d) <= noise) out.push({ kind: "flat", text: `Hai tuần nay tốc độ gần như không đổi so với hai tuần trước (chênh ${sec(d)}). Thử đổi bài tập nếu muốn bứt lên.` });
      else if (d < 0) out.push({ kind: "good", text: `Hai tuần nay nhanh hơn hai tuần trước ${sec(d)} mỗi lượt. Cách tập hiện tại đang hiệu quả.` });
      else out.push({ kind: "bad", text: `Hai tuần nay chậm hơn hai tuần trước ${sec(d)} mỗi lượt. Nên giảm số lượt và tập lại công thức.` });
    }
    const w = withinSession(sessions), avg = mean(sessions.flatMap((s) => live(s).map(eff)));
    const first = w.find((g) => g.from === 1), late = w.filter((g) => g.from >= 21).pop();
    if (avg && first && first.diff > avg * 0.02) out.push({ kind: "tip", text: `5 lượt đầu mỗi session thường chậm hơn ${sec(first.diff)}. Khởi động vài lượt trước khi tính giờ nghiêm túc.` });
    if (avg && late && late.diff > avg * 0.02) out.push({ kind: "tip", text: `Từ lượt ${late.from} trở đi thường chậm hơn ${sec(late.diff)}. Có thể tay đã mỏi, nên nghỉ giữa chừng.` });
    const t = fin(timeline(sessions).map((x) => x.eff));
    if (t.length >= 200) {
      const a = sd(t.slice(-100)) / mean(t.slice(-100)), b = sd(t.slice(-200, -100)) / mean(t.slice(-200, -100));
      if (a < b * 0.85) out.push({ kind: "good", text: "100 lượt gần nhất đều tay hơn hẳn 100 lượt trước đó." });
      else if (a > b * 1.2) out.push({ kind: "bad", text: "100 lượt gần nhất thất thường hơn 100 lượt trước đó: có lượt rất nhanh nhưng cũng nhiều lượt hỏng nhịp." });
    }
    return out.slice(0, 3);
  }

  // 15360 -> "15.36", 65360 -> "1:05.36", Infinity -> "DNF".
  function fmt(ms, round) {
    if (ms === DNF) return "DNF";
    if (ms == null || !isFinite(ms)) return "–";
    const cs = round ? Math.round(ms / 10) : Math.floor(ms / 10), s = Math.floor(cs / 100), h = Math.floor(s / 3600);
    const c = String(cs % 100).padStart(2, "0"), two = (x) => String(x).padStart(2, "0");
    if (h) return `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}.${c}`;
    return s >= 60 ? `${Math.floor(s / 60)}:${two(s % 60)}.${c}` : `${s}.${c}`;
  }

  root.Stats = { DNF, live, eff, mean, sd, quantile, ao, rolling, sessionStats, byTime, timeline, summary, records, histogram, withinSession, dayKey, perDay, recentWindow, dailyTrend, insights, fmt };
  if (typeof module !== "undefined") module.exports = root.Stats;
})(typeof window !== "undefined" ? window : globalThis);
