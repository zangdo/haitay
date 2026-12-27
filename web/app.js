(function (root) {
  const S = root.Stats, C = root.Charts, L = root.Link, { fmt } = S, { esc } = C, $ = (q, el = document) => el.querySelector(q);
  const cfg = root.HAITAY_CONFIG || {}, cloud = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  let store, me, data = { topics: [], sessions: [] }, view = null, range = 0, mode = "session", more = false;
  const NONE = "none", now = () => Math.floor(Date.now() / 1000), p2 = (n) => String(n).padStart(2, "0");
  const when = (ts) => { const d = new Date(ts * 1000); return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const span = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60} phút`; };
  const vi = String, sticker = (t) => (t ? `<span class="sticker" style="background:${esc(t.color)}"></span>` : `<span class="sticker none"></span>`);
  const inTopic = (id) => data.sessions.filter((s) => (s.topicId || NONE) === id);
  try { const saved = localStorage.getItem("haitay-theme"); if (saved === "light" || saved === "dark") document.documentElement.dataset.theme = saved; } catch (e) {}
  const isDark = () => document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  function toggleTheme() {
    const next = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("haitay-theme", next); } catch (e) {}
    const b = $("#theme"); if (b) b.textContent = next === "dark" ? "☀ Sáng" : "☾ Tối";
  }
  function toast(t) { const e = $("#toast"); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { e.hidden = true; }, 5000); }
  async function attempt(fn) { try { return await fn(); } catch (e) { toast(e.message); throw e; } }
  async function reload() { data = await store.load(); if (view !== NONE && !data.topics.some((t) => t.id === view)) view = data.topics[0] ? data.topics[0].id : NONE; render(); }

  // Bấm nút hoặc gõ Enter trong ô nhập
  function onSubmit(f, fn) {
    f.onsubmit = (e) => e.preventDefault();
    f.querySelectorAll("button:not([data-x])").forEach((b) => { b.type = "button"; b.onclick = () => fn(b); });
    f.onkeydown = (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); fn(null); } };
  }

  // ---------- đăng nhập ----------
  function login() {
    const hand = `<svg class="hand" viewBox="0 0 64 72" aria-hidden="true"><path d="M20 68c-7-6-12-15-15-24-1-4 4-6 7-3l6 8V14c0-5 7-5 7 0v20V8c0-5 7-5 7 0v26V11c0-5 7-5 7 0v24V18c0-5 7-5 7 0v30c0 9-3 15-8 20z" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>`;
    $("#app").innerHTML = `<div class="login"><div style="text-align:center"><h1 class="brand">Haitay</h1><p class="muted">Đo từng giây, thấy từng tiến bộ.</p></div>
      <div class="mat"><div class="pad">${hand}</div><div class="lcd"><form>
        <label>Tên đăng nhập<input name="u" required autocomplete="username" pattern="[A-Za-z0-9_]{3,20}" title="3 đến 20 ký tự: chữ không dấu, số, gạch dưới"></label>
        ${cloud ? `<label>Mật khẩu<input name="p" type="password" required minlength="6" autocomplete="current-password"></label>` : ""}
        <p class="err small" hidden></p><button class="primary" value="in">${cloud ? "Đăng nhập" : "Vào dùng thử"}</button>${cloud ? `<button class="plain" value="up">Tạo tài khoản mới</button>` : ""}
      </form></div><div class="pad"><span style="transform:scaleX(-1);display:block">${hand}</span></div></div>
      ${cloud ? "" : `<p class="muted small" style="max-width:52ch;text-align:center">Đang ở chế độ dùng thử với dữ liệu mẫu, gõ tên nào cũng được. Điền khóa Supabase vào config.js để lưu lên cloud.</p>`}</div>`;
    const go = async (up) => {
      const f = $("form"), err = $(".err", f); if (!f.reportValidity()) return; err.hidden = true;
      f.querySelectorAll("button").forEach((b) => { b.disabled = true; });
      try { await store[up ? "signUp" : "signIn"](f.u.value, f.p && f.p.value); me = f.u.value; await reload(); }
      catch (x) { err.textContent = x.message; err.hidden = false; f.querySelectorAll("button").forEach((b) => { b.disabled = false; }); }
    };
    onSubmit($("form"), (b) => go(b && b.value === "up"));
  }

  // ---------- khung trang ----------
  function render() {
    C.hideTip();
    const loose = inTopic(NONE).length;
    $("#app").innerHTML = `<header class="top"><div class="in"><div class="row"><span class="brand grow">Haitay</span>
        <button class="primary" id="pull">Cập nhật từ thiết bị</button><button class="plain" id="theme" aria-label="Đổi giao diện sáng tối">${isDark() ? "☀ Sáng" : "☾ Tối"}</button><span class="muted small me">${esc(me)}</span><button class="plain" id="out">Đăng xuất</button></div>
        <nav aria-label="Chủ đề">${data.topics.map((t) => `<button data-v="${t.id}" ${view === t.id ? 'aria-current="page"' : ""}>${sticker(t)}${esc(t.name)}</button>`).join("")}
        ${loose || view === NONE ? `<button data-v="${NONE}" ${view === NONE ? 'aria-current="page"' : ""}>${sticker()}Chưa phân loại (${loose})</button>` : ""}
        <button id="add">+ Chủ đề mới</button></nav></div></header><main></main>`;
    document.querySelectorAll("[data-v]").forEach((b) => { b.onclick = () => { view = b.dataset.v; more = false; render(); }; });
    $("#add").onclick = async () => { const n = await ask("Chủ đề mới", "Ví dụ: 5x5, Megaminx, 3x3 một tay", "", "Tạo chủ đề"); if (n) await attempt(async () => { view = (await store.addTopic(n)).id; await reload(); }); };
    $("#theme").onclick = toggleTheme;
    $("#out").onclick = async () => { await store.signOut(); login(); };
    $("#pull").onclick = importFlow;
    view === NONE ? loosePage($("main")) : topicPage($("main"), data.topics.find((t) => t.id === view));
  }

  // ---------- dashboard của một chủ đề ----------
  function topicPage(main, topic) {
    const all = inTopic(topic.id).filter((s) => S.live(s).length), list = S.byTime(range ? all.filter((s) => s.startedAt > now() - range * 86400) : all);
    const head = `<div class="row"><h1 class="grow row">${sticker(topic)}${esc(topic.name)}</h1>
      <div class="seg" role="group" aria-label="Khoảng thời gian">${[[0, "Tất cả"], [30, "30 ngày"], [7, "7 ngày"]].map(([d, n]) => `<button data-r="${d}" aria-pressed="${range === d}">${n}</button>`).join("")}</div>
      <button class="plain" id="ren">Đổi tên</button><button class="plain danger" id="del">Xóa chủ đề</button></div>`;
    const wire = () => {
      main.querySelectorAll("[data-r]").forEach((b) => { b.onclick = () => { range = +b.dataset.r; render(); }; });
      $("#ren").onclick = async () => { const n = await ask("Đổi tên chủ đề", "Tên mới", topic.name, "Lưu tên"); if (n) await attempt(async () => { await store.renameTopic(topic.id, n); await reload(); }); };
      $("#del").onclick = async () => { if (await sure(`Xóa chủ đề ${topic.name}?`, `${inTopic(topic.id).length} session bên trong không mất, chúng chuyển về Chưa phân loại.`, "Xóa chủ đề")) await attempt(async () => { await store.deleteTopic(topic.id); await reload(); }); };
    };
    if (!list.length) {
      main.innerHTML = head + `<div class="panel"><h2>${all.length ? "Không có lượt nào trong khoảng này" : "Chủ đề này chưa có session nào"}</h2><p class="muted">${all.length ? "Chọn khoảng dài hơn để xem lại." : "Tập xong, bấm nút Đồng bộ trên Haitay rồi bấm “Cập nhật từ thiết bị” ở góc trên."}</p></div>`;
      return wire();
    }
    const a = S.summary(list), tl = S.timeline(list), rows = list.map((s) => ({ ...s, ...S.sessionStats(s) })), rec = S.records(list), notes = S.insights(list, now()), ws = S.withinSession(list), hist = S.histogram(tl.map((x) => x.eff));
    const w5 = S.recentWindow(list, 10, 5), w12 = S.recentWindow(list, 20, 12), days = S.dailyTrend(list);
    const deltaText = (w) => {
      if (w.curAo == null) return `Cần tối thiểu ${w.activeN} lượt`;
      if (w.prevAo == null || !isFinite(w.curAo) || !isFinite(w.prevAo)) return `Ao${w.activeN} hiện tại: ${fmt(w.curAo, 1)}`;
      const d = w.curAo - w.prevAo;
      return Math.abs(d) < 10 ? `Ngang mức trước (${fmt(w.curAo, 1)})` : `${d < 0 ? "▼ Nhanh hơn" : "▲ Chậm hơn"} ${fmt(Math.abs(d), 1)}s so với trước (${fmt(w.prevAo, 1)} → ${fmt(w.curAo, 1)})`;
    };
    const diff = a.formBefore == null || !isFinite(a.form) || !isFinite(a.formBefore) ? null : a.form - a.formBefore;
    main.innerHTML = head + `
      <section class="mat" aria-label="Tóm tắt">
        <div class="pad"><span class="lab">Lượt nhanh nhất</span><span class="num">${fmt(a.best)}</span></div>
        <div class="lcd"><span class="lab">${a.formN ? `Phong độ: Ao${a.formN} mới nhất` : "Lượt gần nhất"}</span><div class="num">${fmt(a.formN ? a.form : tl[tl.length - 1].ms, !!a.formN)}</div>
          <span class="lab">${diff == null ? `Cần ít nhất ${2 * (a.formN || 5)} lượt để so với trước đó` : Math.abs(diff) < 10 ? `Ngang với ${a.formN} lượt trước đó` : `${diff < 0 ? "▼ Nhanh hơn" : "▲ Chậm hơn"} ${fmt(Math.abs(diff), 1)} giây so với ${a.formN} lượt trước đó`}</span></div>
        <div class="pad"><span class="lab">Ao5 tốt nhất</span><span class="num">${fmt(a.ao5, 1)}</span></div>
      </section>
      <section class="facts">${[["Ao12 tốt nhất", fmt(a.ao12, 1)], ["Ao100 tốt nhất", fmt(a.ao100, 1)], ["Số lượt", vi(a.solves)], ["Số session", vi(a.sessions)], ["Tổng thời gian giải", span(a.total)]].map(([l, v]) => `<div><div class="muted small">${l}</div><div class="num">${v}</div></div>`).join("")}</section>
      ${notes.length ? `<ul class="notes" aria-label="Nhận xét">${notes.map((n) => `<li class="${n.kind}"><b aria-hidden="true">${{ good: "▼", bad: "▲", flat: "=", tip: "!" }[n.kind]}</b><span>${n.text}</span></li>`).join("")}</ul>` : ""}
      <section class="panel"><div class="head"><div><h2>Tiến bộ</h2><p class="muted small">${mode === "session" ? "Mỗi điểm là một session. Bấm vào để xem từng lượt." : "Mỗi chấm mờ là một lượt giải."} Càng thấp càng nhanh.</p></div>
        <div class="seg" role="group" aria-label="Cách xem">${[["session", "Theo session"], ["solve", "Theo lượt"]].map(([k, n]) => `<button data-m="${k}" aria-pressed="${mode === k}">${n}</button>`).join("")}</div></div>
        <div class="legend">${mode === "session" ? `<span><i class="l" style="background:var(--s1)"></i>Trung bình</span><span><i class="a"></i>Một nửa số lượt nằm trong dải này</span><span><i class="d" style="background:var(--s2)"></i>Lượt nhanh nhất</span>` : `<span><i class="d" style="background:var(--dot)"></i>Từng lượt</span><span><i class="l" style="background:#009b48"></i>Ao5</span><span><i class="l" style="background:var(--s1)"></i>Ao12</span><span><i class="l" style="background:var(--s2)"></i>Ao100</span>`}</div><div id="c1"></div></section>
      <div class="two">
        <section class="panel"><div class="head"><div><h2>Ao5 gần nhất</h2><p class="muted small">10 lượt gần nhất (vùng tô nền: 5 lượt tính Ao5 hiện tại) · ${deltaText(w5)}</p></div></div><div id="cAo5"></div></section>
        <section class="panel"><div class="head"><div><h2>Ao12 gần nhất</h2><p class="muted small">20 lượt gần nhất (vùng tô nền: 12 lượt tính Ao12 hiện tại) · ${deltaText(w12)}</p></div></div><div id="cAo12"></div></section>
      </div>
      <section class="panel"><div class="head"><div><h2>Xu hướng theo ngày</h2><p class="muted small">Số lượt giải mỗi ngày (cột nền) cùng kết quả Best, Trung bình và Ao12 trong ngày</p></div></div>
        <div class="legend"><span><i class="a"></i>Số lượt/ngày</span><span><i class="l" style="background:var(--s1)"></i>Trung bình ngày</span><span><i class="d" style="background:var(--s2)"></i>Best ngày</span><span><i class="l" style="background:#009b48"></i>Ao12 ngày</span>${days.some((d) => d.ao100 != null) ? `<span><i class="l" style="background:#7c3aed"></i>Ao100</span>` : ""}</div><div id="cDaily"></div></section>
      <div class="two"><section class="panel"><div class="head"><div><h2>Thường giải mất bao lâu</h2><p class="muted small">Số lượt rơi vào mỗi khoảng thời gian</p></div></div><div id="c2"></div></section>
        <section class="panel"><div class="head"><div><h2>Nhịp trong một session</h2><p class="muted small">Lượt thứ mấy thì nhanh hay chậm hơn trung bình của chính session đó</p></div></div><div id="c3"></div></section></div>
      <div class="two"><section class="panel"><div class="head"><h2>Các lần phá kỷ lục</h2></div><ul class="pb">${[...rec.single].reverse().slice(0, 6).map((r) => `<li><span class="num">${fmt(r.ms)}</span><span class="muted small">${when(r.ts)}</span><span class="small">${r.by == null ? "lượt đầu tiên" : `nhanh hơn ${fmt(r.by)}`}</span></li>`).join("")}</ul></section>
        <section class="panel"><div class="head"><div><h2>Lịch tập</h2><p class="muted small">Ô càng đậm, hôm đó tập càng nhiều</p></div></div><div id="c4"></div></section></div>
      <section class="panel"><div class="head"><div><h2>Các session</h2><p class="muted small">Đánh số theo thứ tự thời gian trong chủ đề</p></div></div>${table(rows, all)}</section>`;
    wire();
    main.querySelectorAll("[data-m]").forEach((b) => { b.onclick = () => { mode = b.dataset.m; render(); }; });
    if (mode === "session") C.progress($("#c1"), rows, (i) => detail(rows[i].id)); else C.solves($("#c1"), tl);
    C.aoWindow($("#cAo5"), w5, { label: "Xu hướng Ao5 trong 10 lượt gần nhất", accent: "#009b48" });
    C.aoWindow($("#cAo12"), w12, { label: "Xu hướng Ao12 trong 20 lượt gần nhất", accent: "var(--s1)" });
    C.dailyCombo($("#cDaily"), days);
    C.columns($("#c2"), hist.bins.map((b) => ({ v: b.count, x: C.axisSec(b.from) + (b.open ? "+" : ""), text: vi(b.count), b })), { label: "Phân bố thời gian giải", tipText: (i) => { const b = hist.bins[i]; return `${b.open ? `Từ ${C.axisSec(b.from)} giây trở lên` : `${C.axisSec(b.from)} đến ${C.axisSec(b.to)} giây`}\n${b.count} lượt (${Math.round((b.count / a.solves) * 100)} %)`; } });
    if (ws.length >= 2) C.columns($("#c3"), ws.map((g) => ({ v: g.diff, x: g.label, text: `${g.diff > 0 ? "+" : "−"}${(Math.abs(g.diff) / 1000).toFixed(2)}`, always: true })), { label: "Chênh lệch so với trung bình session, theo vị trí lượt", every: 1, colorOf: (b) => (b.v > 0 ? "var(--s2)" : "var(--s1)"), tipText: (i) => `Lượt ${ws[i].label}: ${ws[i].diff > 0 ? "chậm" : "nhanh"} hơn ${(Math.abs(ws[i].diff) / 1000).toFixed(2)} giây\nTính từ ${ws[i].sessions} session` });
    else $("#c3").innerHTML = `<p class="muted">Cần ít nhất 3 session có từ 12 lượt trở lên.</p>`;
    C.calendar($("#c4"), S.perDay(list), now(), range === 7 ? 2 : range === 30 ? 5 : Math.min(26, Math.max(8, Math.ceil((now() - list[0].startedAt) / 604800) + 1)));
    wireTable(main);
  }

  function table(rows, all) {
    const num = new Map(S.byTime(all).map((s, i) => [s.id, i + 1]));
    const show = more ? rows : rows.slice(-10);
    return `<div class="tw"><table><thead><tr><th>Session</th><th>Lượt</th><th>Trung bình</th><th>Nhanh nhất</th><th>Ao5 tốt nhất</th><th>Ao12 tốt nhất</th><th>Độ lệch</th></tr></thead><tbody>${[...show].reverse().map((r) => `<tr class="go" data-s="${r.id}"><td><button class="link">#${num.get(r.id)}</button> ${when(r.startedAt)}${r.estimated ? " (ước lượng)" : ""}</td><td>${r.count}</td><td class="num">${fmt(r.mean, 1)}</td><td class="num">${fmt(r.best)}</td><td class="num">${fmt(r.ao5, 1)}</td><td class="num">${fmt(r.ao12, 1)}</td><td class="num">${fmt(r.sd, 1)}</td></tr>`).join("")}</tbody></table></div>${rows.length > show.length ? `<p style="margin-top:12px"><button id="more">Xem cả ${rows.length} session</button></p>` : ""}`;
  }
  function wireTable(el) { const m = $("#more"); if (m) m.onclick = () => { more = true; const y = scrollY; render(); scrollTo(0, y); }; el.querySelectorAll("tr[data-s]").forEach((r) => { r.onclick = () => detail(r.dataset.s); }); }

  const options = (sel, extra = "") => data.topics.map((t) => `<option value="${t.id}" ${sel === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("") + `<option value="${NONE}" ${sel === NONE ? "selected" : ""}>Chưa phân loại</option>` + extra;

  function loosePage(main) {
    const list = S.byTime(inTopic(NONE)).reverse();
    main.innerHTML = `<div><h1>Chưa phân loại</h1><p class="muted">Chọn chủ đề cho từng session, nó sẽ được tính vào dashboard của chủ đề đó.</p></div>` + (list.length ? `<section class="panel">${list.map((s) => { const r = S.sessionStats(s); return `<div class="imp"><div><button class="link" data-o="${s.id}">${when(s.startedAt)}</button><div class="muted small">${r.count} lượt, trung bình ${fmt(r.mean, 1)}, nhanh nhất ${fmt(r.best)}</div></div><select data-s="${s.id}" aria-label="Chủ đề của session ${when(s.startedAt)}">${options(NONE)}</select></div>`; }).join("")}</section>` : `<div class="panel"><p>Mọi session đều đã có chủ đề.</p></div>`);
    main.querySelectorAll("[data-o]").forEach((b) => { b.onclick = () => detail(b.dataset.o); });
    main.querySelectorAll("select").forEach((x) => { x.onchange = () => attempt(async () => { await store.moveSession(x.dataset.s, x.value); toast(`Đã chuyển vào ${data.topics.find((t) => t.id === x.value).name}`); await reload(); }); });
  }

  // ---------- hộp thoại ----------
  const dlg = () => $("#dlg");
  function open(html) { const d = dlg(); C.hideTip(); d.innerHTML = `<div class="stack">${html}</div>`; if (!d.open) d.showModal(); return d; }
  const closeDlg = () => dlg().close();
  function form(html, read) { return new Promise((ok) => { const d = open(html); let v = null; d.onclose = () => { d.onclose = null; ok(v); }; const f = $("form", d); onSubmit(f, () => { if (f.reportValidity()) { v = read(f); d.close(); } }); $("[data-x]", d).onclick = () => d.close(); }); }
  const ask = (title, hint, value, go) => form(`<h2>${title}</h2><form class="stack"><input name="v" required maxlength="40" value="${esc(value)}" placeholder="${esc(hint)}" aria-label="${title}"><div class="row end"><button type="button" data-x>Thôi</button><button class="primary">${go}</button></div></form>`, (f) => f.v.value.trim());
  const sure = (title, text, go) => form(`<h2>${esc(title)}</h2><p>${esc(text)}</p><form class="row end"><button type="button" data-x>Thôi</button><button class="danger">${go}</button></form>`, () => true);

  function detail(id) {
    const s = data.sessions.find((x) => x.id === id), r = S.sessionStats(s), l = S.live(s), fl = l.filter((x) => isFinite(S.eff(x)));
    const penLab = (p) => (p === 1 ? "+2" : p === 2 ? "DNF" : "OK");
    const d = open(`<div class="row"><h2 class="grow">Session ${when(s.startedAt)}</h2><button data-x>Đóng</button></div>
      <div class="facts" style="padding:0">${[["Lượt", r.count], ["Trung bình", fmt(r.mean, 1)], ["Nhanh nhất", fmt(r.best)], ["Ao5 tốt nhất", fmt(r.ao5, 1)], ["Ao12 tốt nhất", fmt(r.ao12, 1)]].map(([a, b]) => `<div><div class="muted small">${a}</div><div class="num">${b}</div></div>`).join("")}</div>
      <div id="cd"></div><div class="row"><label class="row">Chủ đề <select>${options(s.topicId || NONE)}</select></label><span class="grow"></span><button class="danger" id="ds">Xóa session</button></div>
      <div class="tw"><table><thead><tr><th>Lượt</th><th>Thời gian</th><th>Lúc</th><th>Trạng thái</th><th></th></tr></thead><tbody>${s.solves.map((x, i) => `<tr class="${x.del ? "off" : ""}"><td>${i + 1}</td><td class="num">${fmt(S.eff(x))}${x.pen === 1 ? "+" : ""}</td><td>${when(x.ts).slice(11)}</td><td><button class="link" data-pen="${x.seq}">${penLab(x.pen || 0)}</button></td><td><button class="link" data-q="${x.seq}">${x.del ? "Lấy lại" : "Bỏ lượt"}</button></td></tr>`).join("")}</tbody></table></div>`);
    if (fl.length) C.columns($("#cd"), fl.map((x, i) => ({ v: S.eff(x), x: i + 1, ms: S.eff(x) })), { h: 190, axis: "giây", label: "Thời gian từng lượt trong session", ref: { v: r.mean, text: `Trung bình ${fmt(r.mean, 1)}` }, tipText: (i) => `Lượt ${s.solves.indexOf(fl[i]) + 1}: ${fmt(S.eff(fl[i]))}` });
    $("[data-x]", d).onclick = closeDlg;
    $("select", d).onchange = (e) => attempt(async () => { await store.moveSession(id, e.target.value === NONE ? null : e.target.value); closeDlg(); toast("Đã chuyển session"); await reload(); });
    $("#ds").onclick = async () => { if (await sure("Xóa session này?", `${s.solves.length} lượt sẽ mất hẳn khỏi cloud, không lấy lại được.`, "Xóa session")) await attempt(async () => { await store.deleteSession(id); await reload(); }); };
    d.querySelectorAll("[data-pen]").forEach((b) => { b.onclick = () => attempt(async () => { const x = s.solves.find((y) => y.seq === +b.dataset.pen); await store.setPenalty(s, x.seq, ((x.pen || 0) + 1) % 3); await reload(); detail(id); }); });
    d.querySelectorAll("[data-q]").forEach((b) => { b.onclick = () => attempt(async () => { const x = s.solves.find((y) => y.seq === +b.dataset.q); await store.setDeleted(s, x.seq, !x.del); await reload(); detail(id); }); });
  }

  // ---------- cập nhật từ thiết bị ----------
  function importFlow() {
    const ways = [[L.BleLink, "Bluetooth", "Bấm nút Đồng bộ trên Haitay trước, rồi chọn máy trong danh sách hiện ra."], [L.UsbLink, "Cáp USB", "Cắm cáp vào máy tính rồi chọn cổng của bo ESP32."]];
    if (store.demo) ways.push([L.DemoLink, "Thiết bị giả", "Thử màn này khi chưa có phần cứng: ba session dựng sẵn."]);
    const d = open(`<div class="row"><h2 class="grow">Cập nhật từ thiết bị</h2><button data-x>Đóng</button></div>
      ${ways.map(([K, n, t], i) => `<div class="row"><div class="grow"><b>${n}</b><div class="muted small">${K.supported ? t : "Trình duyệt này không hỗ trợ. Mở trang bằng Chrome hoặc Edge trên máy tính, hoặc Chrome trên Android (chỉ Bluetooth)."}</div></div><button class="${K.supported ? "primary" : ""}" data-w="${i}" ${K.supported ? "" : "disabled"}>Kết nối</button></div>`).join("")}<p id="st" class="muted" role="status"></p>`);
    $("[data-x]", d).onclick = closeDlg;
    d.querySelectorAll("[data-w]").forEach((b) => { b.onclick = async () => {
      const st = $("#st"), link = new ways[+b.dataset.w][0](); d.querySelectorAll("[data-w]").forEach((x) => { x.disabled = true; }); st.className = "muted"; st.textContent = "Đang kết nối…";
      try { await link.connect(); const got = await link.pull((n) => { st.textContent = `Đang nhận: ${n} bản ghi`; }); choose(link, got); }
      catch (e) { await link.close(); st.className = "err"; st.textContent = e.name === "NotFoundError" ? "Chưa chọn thiết bị nào." : e.message; d.querySelectorAll("[data-w]").forEach((x) => { x.disabled = false; }); }
    }; });
  }

  // Đoán chủ đề theo tốc độ: chỉ gợi ý khi gần hẳn với một chủ đề (lệch dưới 25 %)
  function guess(m) {
    let best = null;
    data.topics.forEach((t) => { const a = S.summary(inTopic(t.id)), f = a.form; if (f) { const g = Math.abs(Math.log(m / f)); if (g < 0.25 && (!best || g < best.g)) best = { id: t.id, g }; } });
    return best ? best.id : NONE;
  }
  const local = (ts) => { const d = new Date(ts * 1000); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };

  function choose(link, got) {
    const list = got.sessions.filter((s) => s.solves.length);
    if (!list.length) {
      if (got.hasRecords && got.last) link.ack(got.last).catch(() => {});
      link.close();
      const d = open(`<h2>Không có gì mới</h2><p>Mọi lượt trên ${esc(got.info.deviceId)} đều đã được cập nhật trước đó.</p><div class="row end"><button class="primary" data-x>Xong</button></div>`);
      $("[data-x]", d).onclick = closeDlg;
      return;
    }
    list.forEach((s) => { s.r = S.sessionStats(s); s.pick = s.r.mean ? guess(s.r.mean) : NONE; });
    const d = open(`<div><h2>${list.length} session trên ${esc(got.info.deviceId)}</h2><p class="muted">Chọn chủ đề cho từng session. Chưa nhớ ra thì cứ để Chưa phân loại, sau này chuyển cũng được.</p></div>
      <div>${list.map((s, i) => `<div class="imp"><div><b>${s.estimated ? `<input type="datetime-local" data-t="${i}" value="${local(s.startedAt)}" aria-label="Giờ bắt đầu">` : when(s.startedAt)}</b><div class="muted small">${s.r.count} lượt, trung bình ${fmt(s.r.mean, 1)}, nhanh nhất ${fmt(s.r.best)}${s.pick !== NONE ? ". Chủ đề gợi ý theo tốc độ" : ""}${s.estimated ? ". Máy bị mất giờ, hãy sửa lại cho đúng" : ""}</div></div><select data-i="${i}" aria-label="Chủ đề">${options(s.pick, `<option value="drop">Vứt, không lưu</option>`)}</select></div>`).join("")}</div>
      <label class="row small"><input type="checkbox" id="wipeAfter"> Chuyển người dùng sau khi lưu (xóa sạch bộ nhớ máy cho người kế tiếp)</label>
      <p class="small" id="warn"></p><div class="row end"><button id="keep">Để nguyên trên máy</button><button class="primary" id="go">Cập nhật tất cả</button></div>`);
    const warn = () => { const n = list.filter((s) => s.pick === "drop").length; $("#warn").textContent = n ? `${n} session sẽ bị xóa khỏi máy mà không lưu lại ở đâu.` : "Lưu xong lên cloud thì dữ liệu này mới được xóa khỏi máy."; $("#warn").className = n ? "small err" : "small muted"; };
    warn();
    d.querySelectorAll("select").forEach((x) => { x.onchange = () => { list[+x.dataset.i].pick = x.value; warn(); }; });
    $("#keep").onclick = () => { link.close(); closeDlg(); toast("Chưa cập nhật gì. Dữ liệu vẫn nguyên trên máy."); };
    $("#go").onclick = async () => {
      const go = $("#go"), keep = $("#keep"), doWipe = $("#wipeAfter").checked; go.disabled = keep.disabled = true; go.textContent = "Đang lưu lên cloud…";
      d.querySelectorAll("[data-t]").forEach((x) => { const s = list[+x.dataset.t], t = Math.floor(new Date(x.value).getTime() / 1000); if (t && Math.abs(t - s.startedAt) >= 60) { const k = t - s.startedAt; s.solves.forEach((y) => { y.ts += k; }); s.startedAt = t; s.estimated = false; } });
      const save = list.filter((s) => s.pick !== "drop").map((s) => ({ ...s, topicId: s.pick === NONE ? null : s.pick }));
      let added;
      try { added = save.length ? await store.importAll(save) : 0; }
      catch (e) { $("#warn").textContent = `${e.message} Chưa lưu được nên máy vẫn giữ nguyên dữ liệu.`; $("#warn").className = "small err"; go.disabled = keep.disabled = false; go.textContent = "Thử lại"; return; }
      let msg = `Đã cập nhật ${added} lượt từ ${save.length} session.`;
      try {
        await link.ack(got.last);
        if (doWipe && link.wipe) { await link.wipe(); msg += " Đã xóa sạch bộ nhớ máy cho người dùng kế tiếp."; }
      } catch (e) { msg += " Máy chưa nhận được xác nhận, lần sau nó sẽ gửi lại và không bị trùng."; }
      link.close(); closeDlg(); const f = save.find((s) => s.topicId); if (f) view = f.topicId; toast(msg); await reload();
    };
  }

  root.App = { when };
  (async () => {
    if (cloud) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"; s.onload = ok; s.onerror = no; document.head.append(s); }).catch(() => { document.body.textContent = "Không tải được thư viện Supabase. Kiểm tra mạng rồi tải lại trang."; throw new Error("supabase"); });
    store = cloud ? new root.Store.CloudStore(cfg) : new root.Store.DemoStore();
    me = await store.user();
    me ? await reload().catch(() => login()) : login();
  })();
})(window);
