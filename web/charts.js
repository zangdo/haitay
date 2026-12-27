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

  // Từng lượt một: chấm mờ là lượt lẻ, ba đường là Ao5, Ao12 và Ao100 (F8)
  function solves(el, tl) {
    draw(el, (w) => {
      const t = tl.map((p) => (p.eff != null ? p.eff : p.ms)).filter(isFinite);
      if (!t.length) { el.innerHTML = `<p class="muted">Chưa có lượt hợp lệ để vẽ biểu đồ.</p>`; return; }
      const h = 300, m = { l: 44, r: 18, t: 26, b: 28 }, lo = Math.min(...t), hi = Math.max(root.Stats.quantile(t, 0.99), lo + 500), pad = (hi - lo) * 0.05;
      const f = frame(w, h, Math.max(0, lo - pad), hi + pad, m, "giây"), n = tl.length, x = (i) => (n === 1 ? w / 2 : m.l + 4 + (i / (n - 1)) * (w - m.l - m.r - 8)), cy = (v) => f.y(Math.min(v, hi + pad));
      const line = (key, col, sw = 2) => { let d = "", on = false; tl.forEach((p, i) => { const v = p[key]; if (v == null || !isFinite(v) || ((key === "ao5" || key === "ao12") && i && tl[i - 1].si !== p.si)) on = false; if (v != null && isFinite(v)) { d += `${on ? "L" : "M"}${x(i).toFixed(1)},${cy(v).toFixed(1)}`; on = true; } }); return `<path d="${d}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round"/>`; };
      const dots = tl.map((p, i) => { const v = p.eff != null ? p.eff : p.ms; return isFinite(v) ? `M${x(i).toFixed(1)},${cy(v).toFixed(1)}h0` : ""; }).join("");
      el.innerHTML = svg(w, h, `${n} lượt giải theo thứ tự thời gian`, f.g + `<path d="${dots}" stroke="var(--dot)" stroke-width="${n > 600 ? 2.4 : 4}" stroke-linecap="round" opacity=".7"/>` + cross(h, m) + line("ao5", "#009b48", 1.5) + line("ao12", "var(--s1)") + line("ao100", "var(--s2)") + xLabels(n, x, w, h, m, (i) => dm(tl[i].ts)));
      hover(el, w, h, m, tl.map((_, i) => x(i)), (i) => `${root.App.when(tl[i].ts)}\nLượt này ${fmt(tl[i].eff != null ? tl[i].eff : tl[i].ms)}${tl[i].pen === 1 ? " (+2)" : ""}\nAo5 ${fmt(tl[i].ao5, 1)}, Ao12 ${fmt(tl[i].ao12, 1)}, Ao100 ${fmt(tl[i].ao100, 1)}`);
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
  // Cửa sổ gần nhất (10 lượt cho Ao5, 20 lượt cho Ao12): cột từng lượt + tô nền vùng bên phải + đường Ao
  function aoWindow(el, win, { label, accent = "#009b48" }) {
    const pts = win.points;
    if (!pts.length) { el.innerHTML = `<p class="muted">Chưa có dữ liệu.</p>`; return; }
    const vals = pts.flatMap((p) => [p.eff, p.ao]).concat([win.curAo, win.prevAo]).filter((v) => v != null && isFinite(v));
    if (!vals.length) { el.innerHTML = `<p class="muted">Chưa có lượt hợp lệ.</p>`; return; }
    draw(el, (w) => {
      const h = 225, m = { l: 44, r: 16, t: 24, b: 26 };
      const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.14 || 400;
      const f = frame(w, h, Math.max(0, lo - pad), hi + pad, m, "giây");
      const n = pts.length, plotW = w - m.l - m.r, slot = plotW / n;
      const bw = Math.min(28, Math.max(4, slot * 0.62));
      const x = (i) => m.l + slot * (i + 0.5), yBase = h - m.b;
      const shadeX = m.l + slot * win.activeStart;
      const shadeW = Math.max(0, w - m.r - shadeX);
      const bars = pts.map((p, i) => {
        const bx = x(i) - bw / 2;
        if (!isFinite(p.eff)) {
          return `<rect x="${bx.toFixed(1)}" y="${(m.t + 4).toFixed(1)}" width="${bw.toFixed(1)}" height="${(yBase - m.t - 4).toFixed(1)}" rx="3" fill="none" stroke="#b71234" stroke-dasharray="3 2" opacity=".75"/>` +
            `<text x="${x(i).toFixed(1)}" y="${(m.t + 15).toFixed(1)}" text-anchor="middle" font-size="9" fill="#b71234">DNF</text>`;
        }
        const ty = f.y(p.eff), bh = Math.max(2, yBase - ty), r = Math.min(3, bw / 2, bh);
        const fill = p.inActive ? "var(--s1)" : "var(--dot)";
        const op = p.inActive ? ".78" : ".5";
        return `<path d="M${bx.toFixed(1)},${yBase}V${(ty + r).toFixed(1)}Q${bx.toFixed(1)},${ty.toFixed(1)} ${(bx + r).toFixed(1)},${ty.toFixed(1)}H${(bx + bw - r).toFixed(1)}Q${(bx + bw).toFixed(1)},${ty.toFixed(1)} ${(bx + bw).toFixed(1)},${(ty + r).toFixed(1)}V${yBase}Z" fill="${fill}" opacity="${op}"/>`;
      }).join("");
      let aoPath = "", on = false;
      pts.forEach((p, i) => {
        if (p.ao == null || !isFinite(p.ao)) { on = false; return; }
        aoPath += `${on ? "L" : "M"}${x(i).toFixed(1)},${f.y(p.ao).toFixed(1)}`;
        on = true;
      });
      const prevLine = win.prevAo != null && isFinite(win.prevAo) && win.activeStart > 0
        ? `<line x1="${m.l}" x2="${shadeX.toFixed(1)}" y1="${f.y(win.prevAo).toFixed(1)}" y2="${f.y(win.prevAo).toFixed(1)}" stroke="var(--ink-2)" stroke-width="1.3" stroke-dasharray="4 3" opacity=".8"/>`
        : "";
      const curLine = win.curAo != null && isFinite(win.curAo)
        ? `<line x1="${shadeX.toFixed(1)}" x2="${w - m.r}" y1="${f.y(win.curAo).toFixed(1)}" y2="${f.y(win.curAo).toFixed(1)}" stroke="${accent}" stroke-width="1.6" stroke-dasharray="5 3"/>` +
          `<text class="v" x="${w - m.r - 4}" y="${(m.t + 12).toFixed(1)}" text-anchor="end" fill="${accent}">Ao${win.activeN}: ${fmt(win.curAo, 1)}</text>`
        : "";
      const xLbl = xLabels(n, x, w, h, m, (i) => (i === n - 1 ? "Mới" : `-${n - 1 - i}`));
      el.innerHTML = svg(w, h, label,
        f.g +
        `<rect x="${shadeX.toFixed(1)}" y="${m.t}" width="${shadeW.toFixed(1)}" height="${h - m.t - m.b}" fill="var(--band)" rx="4"/>` +
        (win.activeStart > 0 ? `<line x1="${shadeX.toFixed(1)}" x2="${shadeX.toFixed(1)}" y1="${m.t}" y2="${yBase}" stroke="var(--s1)" stroke-width="1" stroke-dasharray="3 3" opacity=".45"/>` : "") +
        bars + prevLine + curLine + cross(h, m) +
        (aoPath ? `<path d="${aoPath}" fill="none" stroke="${accent}" stroke-width="2.2" stroke-linejoin="round"/>` : "") +
        xLbl);
      hover(el, w, h, m, pts.map((_, i) => x(i)), (i) => {
        const p = pts[i];
        return `Lượt ${i + 1}/${n} (${p.inActive ? `trong ${win.activeN} lượt gần nhất` : "trước đó"})\nThời gian: ${fmt(p.eff)}${p.pen === 1 ? " (+2)" : ""}\nAo${win.activeN}: ${fmt(p.ao, 1)}`;
      });
    });
  }

  // Biểu đồ đa đường theo ngày + cột số lượt giải mỗi ngày (dual-axis)
  function dailyCombo(el, days) {
    if (!days.length) { el.innerHTML = `<p class="muted">Chưa có dữ liệu theo ngày.</p>`; return; }
    const timeVals = days.flatMap((d) => [d.best, d.mean, d.ao12, d.ao100]).filter((v) => v != null && isFinite(v));
    if (!timeVals.length) { el.innerHTML = `<p class="muted">Chưa có lượt hợp lệ để vẽ xu hướng ngày.</p>`; return; }
    draw(el, (w) => {
      const h = 280, m = { l: 44, r: 38, t: 26, b: 28 };
      const lo = Math.min(...timeVals), hi = Math.max(...timeVals), pad = (hi - lo) * 0.1 || 500;
      const f = frame(w, h, Math.max(0, lo - pad), hi + pad, m, "giây");
      const n = days.length, plotW = w - m.l - m.r, plotH = h - m.t - m.b;
      const x = (i) => (n === 1 ? m.l + plotW / 2 : m.l + 12 + (i / (n - 1)) * (plotW - 24));
      const maxC = Math.max(...days.map((d) => d.count), 1);
      const bw = Math.min(20, Math.max(3, (plotW / Math.max(n, 1)) * 0.55));
      const bars = days.map((d, i) => {
        const bh = Math.max(2, (d.count / maxC) * (plotH * 0.36));
        return `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${(h - m.b - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="var(--s1)" opacity=".16"/>`;
      }).join("");
      const rAxis = `<text x="${w - m.r + 6}" y="${m.t - 9}" text-anchor="start">lượt</text>` +
        `<text x="${w - m.r + 6}" y="${(h - m.b - plotH * 0.36 + 4).toFixed(1)}" text-anchor="start">${maxC}</text>` +
        `<text x="${w - m.r + 6}" y="${h - m.b + 4}" text-anchor="start">0</text>`;
      const line = (key, col, sw = 2, dash = "") => {
        let d = "", on = false;
        days.forEach((p, i) => {
          const v = p[key];
          if (v == null || !isFinite(v)) { on = false; return; }
          d += `${on ? "L" : "M"}${x(i).toFixed(1)},${f.y(v).toFixed(1)}`;
          on = true;
        });
        return d ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>` : "";
      };
      const bestDots = days.map((d, i) => (d.best != null && isFinite(d.best) ? `<circle cx="${x(i).toFixed(1)}" cy="${f.y(d.best).toFixed(1)}" r="${n > 35 ? 2.5 : 3.5}" fill="var(--s2)" stroke="var(--surface)" stroke-width="1"/>` : "")).join("");
      el.innerHTML = svg(w, h, `Xu hướng theo ngày trên ${n} ngày tập`,
        f.g + rAxis + bars + cross(h, m) +
        line("ao100", "#7c3aed", 1.8, "5 3") +
        line("ao12", "#009b48", 1.8) +
        line("mean", "var(--s1)", 2) +
        line("best", "var(--s2)", 1.4) +
        bestDots +
        xLabels(n, x, w, h, m, (i) => dm(days[i].ts)));
      hover(el, w, h, m, days.map((_, i) => x(i)), (i) => {
        const d = days[i];
        const parts = [`Ngày ${d.day.split("-").reverse().join("/")}`, `Số lượt: ${d.count}`, `Trung bình: ${fmt(d.mean, 1)} | Best: ${fmt(d.best)}`];
        if (d.ao12 != null) parts.push(`Ao12 ngày: ${fmt(d.ao12, 1)}`);
        if (d.ao100 != null) parts.push(`Ao100: ${fmt(d.ao100, 1)}`);
        return parts.join("\n");
      });
    });
  }

  root.Charts = { progress, solves, columns, calendar, aoWindow, dailyCombo, axisSec, esc, hideTip };
})(window);
