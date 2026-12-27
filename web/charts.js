// Biểu đồ SVG tự vẽ, không dùng thư viện. Mỗi hàm nhận một thẻ div và dữ liệu đã tính ở stats.js.
(function (root) {
  const { fmt } = root.Stats, esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const tip = () => document.getElementById("tip");
  function showTip(x, y, text) {
    const t = tip(); t.hidden = false; t.textContent = text;
    const w = t.offsetWidth, h = t.offsetHeight;
    t.style.left = Math.max(6, Math.min(innerWidth - w - 6, x - w / 2)) + "px";
    t.style.top = (y - h - 14 < 6 ? y + 18 : y - h - 14) + "px";
  }
  const hideTip = () => { tip().hidden = true; };

  // Vạch chia tròn số trên trục
  function ticks(lo, hi, n) {
    const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw), out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-6; v += step) out.push(v);
    return out;
  }
  const axisSec = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}` : String(+(ms / 1000).toFixed(1)));

  // Vẽ lại khi khung đổi bề rộng
  const jobs = new WeakMap(), ro = new ResizeObserver((es) => es.forEach((e) => { const j = jobs.get(e.target); if (j && Math.abs(j.w - e.contentRect.width) > 1) j.run(); }));
  function draw(el, fn) { const j = { w: 0, run() { j.w = el.clientWidth; if (j.w > 40) fn(j.w); } }; jobs.set(el, j); ro.observe(el); j.run(); }
  const svg = (w, h, label, body) => `<svg viewBox="0 0 ${w} ${h}" height="${h}" role="img" aria-label="${esc(label)}">${body}</svg>`;

  function frame(w, h, lo, hi, m, unit) {
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (h - m.t - m.b);
    const g = ticks(lo, hi, 5).map((v) => `<line x1="${m.l}" x2="${w - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${axisSec(v)}</text>`).join("");
    return { y, g: g + `<text x="${m.l - 8}" y="${m.t - 9}" text-anchor="end">${unit}</text>` };
  }
  // Rê chuột hoặc chạm: tìm điểm gần nhất theo chiều ngang, kẻ một đường dọc
  function hover(el, w, h, m, xs, text, onclick) {
    const s = el.querySelector("svg"), line = s.querySelector(".cross");
    const at = (e) => { const r = s.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * w; let b = 0; xs.forEach((x, i) => { if (Math.abs(x - px) < Math.abs(xs[b] - px)) b = i; }); return { i: b, r }; };
    s.onpointermove = (e) => { const { i, r } = at(e); line.setAttribute("x1", xs[i]); line.setAttribute("x2", xs[i]); line.style.opacity = 1; showTip(r.left + (xs[i] / w) * r.width, r.top + 24, text(i)); };
    s.onpointerleave = () => { line.style.opacity = 0; hideTip(); };
    if (onclick) { s.style.cursor = "pointer"; s.onclick = (e) => { hideTip(); onclick(at(e).i); }; }
  }
  const cross = (h, m) => `<line class="cross" y1="${m.t}" y2="${h - m.b}" stroke="var(--ink-2)" style="opacity:0"/>`;
  const path = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const dm = (ts) => { const d = new Date(ts * 1000); return `${d.getDate()}/${d.getMonth() + 1}`; };
  function xLabels(n, x, w, h, m, label) {
    const k = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - m.l - m.r) / 70)))), out = [];
    for (let i = n - 1; i >= 0; i -= k) out.push(`<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${label(i)}</text>`);
    return out.join("");
  }

  // Mỗi session một điểm: đường trung bình, dải nửa số lượt ở giữa, chấm lượt nhanh nhất
  function progress(el, rows, onpick) {
    draw(el, (w) => {
      const h = 300, m = { l: 44, r: 18, t: 26, b: 28 }, all = rows.flatMap((r) => [r.best, r.q1, r.q3, r.mean]);
      const pad = (Math.max(...all) - Math.min(...all)) * 0.08 || 500, f = frame(w, h, Math.max(0, Math.min(...all) - pad), Math.max(...all) + pad, m, "giây");
      const x = (i) => (rows.length === 1 ? w / 2 : m.l + 8 + (i / (rows.length - 1)) * (w - m.l - m.r - 16)), n = rows.length, rad = n > 45 ? 3 : 4;
      const band = path(rows.map((r, i) => [x(i), f.y(r.q3)])) + path([...rows].reverse().map((r, i) => [x(n - 1 - i), f.y(r.q1)])).replace("M", "L") + "Z";
      const b = rows.reduce((a, r, i) => (r.best < rows[a].best ? i : a), 0);
      el.innerHTML = svg(w, h, `Trung bình từng session, từ ${fmt(rows[0].mean, 1)} tới ${fmt(rows[n - 1].mean, 1)} giây`,
        f.g + `<path d="${band}" fill="var(--band)"/>` + cross(h, m) +
        rows.map((r, i) => `<circle cx="${x(i)}" cy="${f.y(r.best)}" r="${rad}" fill="var(--s2)" stroke="var(--surface)" stroke-width="1.5"/>`).join("") +
        `<path d="${path(rows.map((r, i) => [x(i), f.y(r.mean)]))}" fill="none" stroke="var(--s1)" stroke-width="2" stroke-linejoin="round"/>` + (n === 1 ? `<circle cx="${x(0)}" cy="${f.y(rows[0].mean)}" r="5" fill="var(--s1)"/>` : "") +
        `<text class="v" x="${Math.min(x(b), w - m.r - 16)}" y="${f.y(rows[b].best) + 19}" text-anchor="middle">${fmt(rows[b].best)}</text>` +
        xLabels(n, x, w, h, m, (i) => dm(rows[i].startedAt)));
      hover(el, w, h, m, rows.map((_, i) => x(i)), (i) => `${root.App.when(rows[i].startedAt)}\nTrung bình ${fmt(rows[i].mean, 1)}, nhanh nhất ${fmt(rows[i].best)}\n${rows[i].count} lượt`, onpick);
    });
  }

  // Từng lượt một: chấm mờ là lượt lẻ, ba đường là Ao5, Ao12 và Ao100. Quá 400 lượt thì thôi vẽ Ao5 vì nó che hết hai đường kia
  function solves(el, tl) {
    draw(el, (w) => {
      const h = 300, m = { l: 44, r: 18, t: 26, b: 28 }, t = tl.map((p) => p.ms).filter(isFinite), lo = Math.min(...t), hi = Math.max(root.Stats.quantile(t, 0.99), lo + 500), pad = (hi - lo) * 0.05;
      const f = frame(w, h, Math.max(0, lo - pad), hi + pad, m, "giây"), n = tl.length, x = (i) => (n === 1 ? w / 2 : m.l + 4 + (i / (n - 1)) * (w - m.l - m.r - 8)), cy = (v) => f.y(Math.min(v, hi + pad));
      const line = (key, col, wide = 2) => { let d = "", on = false; tl.forEach((p, i) => { if (p[key] == null || !isFinite(p[key]) || (key !== "ao100" && i && tl[i - 1].si !== p.si)) on = false; if (p[key] != null && isFinite(p[key])) { d += `${on ? "L" : "M"}${x(i).toFixed(1)},${cy(p[key]).toFixed(1)}`; on = true; } }); return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${wide}" stroke-linejoin="round"/>`; };
      el.innerHTML = svg(w, h, `${n} lượt giải theo thứ tự thời gian`, f.g + `<path d="${tl.map((p, i) => (isFinite(p.ms) ? `M${x(i).toFixed(1)},${cy(p.ms).toFixed(1)}h0` : "")).join("")}" stroke="var(--dot)" stroke-width="${n > 600 ? 2.4 : 4}" stroke-linecap="round" opacity=".7"/>` + cross(h, m) + (n <= 400 ? line("ao5", "var(--s3)", 1.4) : "") + line("ao12", "var(--s1)") + line("ao100", "var(--s2)") + xLabels(n, x, w, h, m, (i) => dm(tl[i].ts)));
      hover(el, w, h, m, tl.map((_, i) => x(i)), (i) => `${root.App.when(tl[i].ts)}\nLượt này ${fmt(tl[i].ms)}${tl[i].pen === 1 ? " (đã phạt +2)" : ""}\nAo5 ${fmt(tl[i].ao5, 1)}, Ao12 ${fmt(tl[i].ao12, 1)}, Ao100 ${fmt(tl[i].ao100, 1)}`);
    });
  }

  function columns(el, bars, { h = 210, label, tipText, min = 0, axis, ref, every, colorOf }) {
    draw(el, (w) => {
      const m = { l: 44, r: ref ? 10 : 6, t: 24, b: bars.some((q) => q.v < 0) ? 46 : 26 }, v = bars.map((b) => b.v), lo = Math.min(min, ...v), hi = Math.max(...v, min + 1), f0 = axis ? frame(w, h, lo, hi * 1.06, m, axis) : null;
      const y = f0 ? f0.y : (q) => m.t + (1 - (q - lo) / (hi - lo)) * (h - m.t - m.b), left = f0 ? m.l : 4, slot = (w - left - m.r) / bars.length, bw = Math.min(24 + (bars.length < 9 ? 20 : 0), Math.max(1.5, slot - 2)), x = (i) => left + slot * (i + 0.5), y0 = y(Math.max(lo, 0)), top = bars.reduce((a, b, i) => (b.v > bars[a].v ? i : a), 0);
      const rect = (b, i) => { const a = y(b.v), up = b.v >= 0, H = Math.max(1, Math.abs(y0 - a)), r = Math.min(4, bw / 2, H), X = x(i) - bw / 2; const d = up ? `M${X},${y0}v${-(H - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${H - r}z` : `M${X},${y0}v${H - r}q0,${r} ${r},${r}h${bw - 2 * r}q${r},0 ${r},${-r}v${-(H - r)}z`; return `<path d="${d}" fill="${colorOf ? colorOf(b) : "var(--s1)"}"/>`; };
      const skip = every || Math.ceil((bars.length * 46) / (w - left));
      el.innerHTML = svg(w, h, label, (f0 ? f0.g : "") + bars.map(rect).join("") + `<line x1="${left}" x2="${w - m.r}" y1="${y0}" y2="${y0}" stroke="var(--ink-2)"/>` +
        bars.map((b, i) => (b.text && (b.always || i === top) ? `<text class="v" x="${x(i)}" y="${b.v >= 0 ? y(b.v) - 7 : y(b.v) + 16}" text-anchor="middle">${b.text}</text>` : "")).join("") +
        (ref ? `<line x1="${left}" x2="${w - m.r}" y1="${y(ref.v)}" y2="${y(ref.v)}" stroke="var(--ink-2)" stroke-width="1.5" stroke-dasharray="6 4"/><text class="v" x="${w - m.r}" y="${m.t - 9}" text-anchor="end">${ref.text}</text>` : "") +
        bars.map((b, i) => (i % skip === 0 ? `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${b.x}</text>` : "")).join("") + cross(h, m));
      hover(el, w, h, m, bars.map((_, i) => x(i)), tipText);
    });
  }

  function calendar(el, map, end, weeks) {
    const last = new Date(end * 1000); last.setHours(0, 0, 0, 0);
    const start = new Date(last); start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - 7 * (weeks - 1));
    const max = Math.max(...map.values(), 1), cells = [];
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(start); d.setDate(d.getDate() + i);
      const n = map.get(root.Stats.dayKey(d / 1000)) || 0, k = n ? Math.min(4, Math.ceil((n / max) * 4)) : 0;
      cells.push(d > last ? `<i class="x"></i>` : `<i style="background:var(--h${k})" data-t="${d.getDate()}/${d.getMonth() + 1}: ${n ? n + " lượt" : "không tập"}"></i>`);
    }
    el.innerHTML = `<div class="calw"><div class="dn"><span>T2</span><span></span><span>T4</span><span></span><span>T6</span><span></span><span>CN</span></div><div class="cal" role="img" aria-label="Lịch tập ${weeks} tuần gần nhất, ${map.size} ngày có tập">${cells.join("")}</div></div>`;
    const cal = el.querySelector(".cal"); el.firstChild.scrollLeft = 9999;
    cal.onpointermove = (e) => { const t = e.target.dataset.t; if (t) { const r = e.target.getBoundingClientRect(); showTip(r.left + 8, r.top, t); } else hideTip(); };
    cal.onpointerleave = hideTip;
  }
  // Các lượt mới nhất: mỗi cột một lượt, n lượt đang tính vào Ao nằm trên nền tô, đường là Ao chạy tới lượt đó
  function recent(el, win) {
    const p = win.points, k = p.length, ok = [...p.flatMap((q) => [q.ms, q.ao]), win.prev].filter((v) => v != null && isFinite(v));
    if (!ok.length) { el.innerHTML = `<p class="muted">Chưa có lượt hợp lệ để vẽ.</p>`; return; }
    draw(el, (w) => {
      const h = 220, m = { l: 44, r: 8, t: 26, b: 26 }, f = frame(w, h, 0, Math.max(...ok) * 1.08, m, "giây"), slot = (w - m.l - m.r) / k, bw = Math.min(30, slot * 0.68), x = (i) => m.l + slot * (i + 0.5), y0 = h - m.b;
      const cut = p.findIndex((q) => q.active), sx = m.l + slot * cut;
      const bar = (q, i) => {
        const X = x(i) - bw / 2;
        if (!isFinite(q.ms)) return `<rect x="${X}" y="${m.t + 6}" width="${bw}" height="${y0 - m.t - 6}" rx="4" fill="none" stroke="var(--bad)" stroke-dasharray="3 3"/>` + (bw >= 11 ? `<text transform="translate(${x(i) + 4},${y0 - 8}) rotate(-90)" style="fill:var(--bad)">DNF</text>` : "");
        const a = f.y(q.ms), r = Math.min(4, bw / 2);
        return `<path d="M${X},${y0}V${a + r}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}V${y0}z" fill="${q.active ? "var(--s1)" : "var(--dot)"}"/>`;
      };
      let d = "", on = false;
      p.forEach((q, i) => { const good = q.ao != null && isFinite(q.ao); if (good) d += `${on ? "L" : "M"}${x(i).toFixed(1)},${f.y(q.ao).toFixed(1)}`; on = good; });
      const one = /^M[^L]+$/.test(d) && p[k - 1].ao != null && isFinite(p[k - 1].ao) ? `<circle cx="${x(k - 1)}" cy="${f.y(p[k - 1].ao)}" r="4" fill="var(--s2)"/>` : "";
      el.innerHTML = svg(w, h, `Ao${win.n} hiện tại ${fmt(win.cur, 1)}, tính từ ${Math.min(win.n, k)} lượt mới nhất`,
        `<rect x="${sx}" y="${m.t}" width="${w - m.r - sx}" height="${y0 - m.t}" fill="var(--band)"/>` + f.g + p.map(bar).join("") + cross(h, m) +
        `<path d="${d}" fill="none" stroke="var(--surface)" stroke-width="5" stroke-linejoin="round" opacity=".85"/><path d="${d}" fill="none" stroke="var(--s2)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>` + one +
        xLabels(k, x, w, h, m, (i) => (i === k - 1 ? "Mới nhất" : `−${k - 1 - i}`)));
      hover(el, w, h, m, p.map((_, i) => x(i)), (i) => `${root.App.when(p[i].ts)}\nLượt này ${fmt(p[i].ms)}${p[i].pen === 1 ? " (đã phạt +2)" : ""}\nAo${win.n} tới lượt này ${fmt(p[i].ao, 1)}`);
    });
  }

  // Mỗi ngày tập một điểm. Thời gian ở khung trên, số lượt ở khung dưới, chung trục ngày nhưng mỗi khung một thước đo riêng.
  function daily(el, days) {
    const ok = days.flatMap((d) => [d.best, d.mean, d.ao12, d.ao100]).filter((v) => v != null && isFinite(v));
    if (!ok.length) { el.innerHTML = `<p class="muted">Chưa có lượt hợp lệ để vẽ.</p>`; return; }
    draw(el, (w) => {
      const h = 370, m = { l: 44, r: 14, t: 26, b: 128 }, lo = Math.min(...ok), hi = Math.max(...ok), pad = (hi - lo) * 0.08 || 500, f = frame(w, h, Math.max(0, lo - pad), hi + pad, m, "giây");
      const n = days.length, iw = w - m.l - m.r, slot = iw / n, x = (i) => m.l + slot * (i + 0.5), y0 = h - 28, H = 62, top = Math.max(...days.map((d) => d.count)), bw = Math.min(24, Math.max(1.5, slot - 2));
      const line = (key, col, more = "") => { let d = "", on = false; days.forEach((q, i) => { const v = q[key], good = v != null && isFinite(v); if (good) d += `${on ? "L" : "M"}${x(i).toFixed(1)},${f.y(v).toFixed(1)}h0`; on = good; }); return `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ${more}/>`; };
      const cols = days.map((d, i) => { const b = Math.max(2, (d.count / top) * H), r = Math.min(4, bw / 2, b), X = x(i) - bw / 2; return `<path d="M${X},${y0}v${-(b - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${b - r}z" fill="var(--dot)"/>`; }).join("");
      el.innerHTML = svg(w, h, `Thời gian giải và số lượt theo ${n} ngày tập`, f.g +
        `<text x="${m.l - 8}" y="${y0 - H - 10}" text-anchor="end">lượt</text>` + [0, top].map((v) => `<line x1="${m.l}" x2="${w - m.r}" y1="${y0 - (v / top) * H}" y2="${y0 - (v / top) * H}" stroke="var(--line)"/><text x="${m.l - 8}" y="${y0 - (v / top) * H + 4}" text-anchor="end">${v}</text>`).join("") + cols +
        `<line class="cross" y1="${m.t}" y2="${y0}" stroke="var(--ink-2)" style="opacity:0"/>` +
        line("ao100", "var(--s4)", 'stroke-dasharray="6 4"') + line("ao12", "var(--s3)") + line("mean", "var(--s1)") +
        days.map((d, i) => (d.best == null ? "" : `<circle cx="${x(i)}" cy="${f.y(d.best)}" r="${n > 45 ? 3 : 4}" fill="var(--s2)" stroke="var(--surface)" stroke-width="1.5"/>`)).join("") +
        xLabels(n, x, w, h, m, (i) => dm(days[i].ts)));
      hover(el, w, h, m, days.map((_, i) => x(i)), (i) => { const d = days[i]; return `Ngày ${d.day.split("-").reverse().join("/")}, ${d.count} lượt\nTrung bình ${fmt(d.mean, 1)}, nhanh nhất ${fmt(d.best)}\nCuối ngày: Ao12 ${fmt(d.ao12, 1)}, Ao100 ${fmt(d.ao100, 1)}`; });
    });
  }

  root.Charts = { progress, solves, columns, calendar, recent, daily, axisSec, esc, hideTip };
})(window);
