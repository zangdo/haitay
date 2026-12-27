// Đọc số đo pad qua USB (lệnh RAW của firmware), chấm pad và chạy đồng hồ thay cho màn hình.
(() => {
  // ---- phần tính toán, không đụng tới trang ----
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

  function parseRaw(line) {
    const m = /^L:(\d+) Lnen:(\d+) Lpm:(-?\d+) R:(\d+) Rnen:(\d+) Rpm:(-?\d+) nguong:(\d+)(?: nut:(\d+))?/.exec(line);
    return m && { l: +m[1], lpm: +m[3], r: +m[4], rpm: +m[6], thr: +m[7], btn: m[8] === undefined ? null : +m[8] };
  }

  // off, left, right: các mẫu lúc bỏ tay, chỉ tay trái, chỉ tay phải. Đơn vị: phần nghìn so với lúc bỏ tay.
  function judge({ off, left, right, thr }) {
    const l0 = median(off.map((s) => s.l)), r0 = median(off.map((s) => s.r));
    const bad = [];
    if (!l0) bad.push("Pad trái không ra số đo. Dây vào D32 có thể đang chạm GND hoặc chạm ốc.");
    if (!r0) bad.push("Pad phải không ra số đo. Dây vào D27 có thể đang chạm GND hoặc chạm ốc.");
    if (bad.length) return { ok: false, lines: bad };
    const drop = (set, k, base) => Math.round((base - median(set.map((s) => s[k]))) * 1000 / base);
    const noise = Math.round(Math.max(...off.map((s) => Math.max(Math.abs(s.l - l0) / l0, Math.abs(s.r - r0) / r0))) * 1000);
    let tl = drop(left, "l", l0), tr = drop(right, "r", r0), cl = drop(right, "l", l0), cr = drop(left, "r", r0);
    const swapped = cl > tl && cr > tr && Math.min(cl, cr) > 20;
    if (swapped) [tl, tr, cl, cr] = [cl, cr, tl, tr];
    const touch = Math.min(tl, tr), stray = Math.max(noise, cl, cr, 0);
    const out = { tl, tr, noise, cross: Math.max(cl, cr, 0), swapped, lines: [] };
    if (swapped) out.lines.push("Hai dây trái và phải đang đổi chỗ cho nhau. Không sao, đồng hồ vẫn chạy đúng.");
    const weak = (n, v, pin) => v < 20 && bad.push(`Pad ${n} gần như không nhận tay (${v}‰). Dây ${pin} chưa ăn vào mặt nhôm trần, hoặc đứt ở giữa.`);
    if (swapped) { weak("trái", tl, "D27"); weak("phải", tr, "D32"); } else { weak("trái", tl, "D32"); weak("phải", tr, "D27"); }
    if (bad.length) return { ...out, ok: false, lines: [...out.lines, ...bad] };
    // Ngưỡng dưới 1/5 lúc có tay thì mới hơ tay đã nhận.
    // Ngưỡng chạm phải thấp hơn hẳn lúc có tay; ngưỡng nhả (một nửa) phải cao hơn nhiễu và tay bên kia.
    const lo = Math.max(10, 2 * stray + 6, Math.round(touch * 0.2)), hi = Math.min(800, Math.floor(touch * 0.7));
    if (lo > hi) {
      out.lines.push(noise >= Math.max(cl, cr) ? "Số đo nhảy nhiều so với lúc có tay. Kiểm tra mối dây với nhôm, tách dây pad ra xa dây USB, rồi thử lại." : "Đặt một tay mà pad kia cũng nhận theo. Hai miếng nhôm hoặc hai dây pad đang quá gần hay chạm nhau.");
      return { ...out, ok: false };
    }
    out.ok = true;
    out.keep = thr >= lo && thr <= hi;
    out.best = out.keep ? thr : Math.round((lo + hi) / 2);
    return out;
  }

  const WIRES = [["D5", "phải tới CS (PC2)"], ["D16", "phải tới DC (PD13)"], ["D23", "phải tới SDI (PF9)"], ["D18", "phải tới SCK (PF7)"], ["D17", "RESET, không dùng với bo STM32"], ["D19", "không dùng"], ["D4", "không dùng"], ["D15", "không dùng"]];
  // Câu trả lời của firmware về màn hình, dịch ra tiếng Việt
  function screenNote(t) {
    const m = /^co CS=(\d+) DC=(\d+) SDI=(\d+) SCK=(\d+) kHz=(\d+) nguon=([0-9A-F]+)/.exec(t);
    if (!m) return { ok: false, text: "Màn không trả lời ESP32. Với màn đỏ 2,2 inch thì bình thường. Với màn trên bo STM32 thì còn dây đứt, lỏng hoặc sai chân: bấm Dò dây màn." };
    const got = m.slice(1, 5).map((x) => "D" + x), want = ["D5", "D16", "D23", "D18"], moved = ["CS", "DC", "SDI", "SCK"].map((n, i) => got[i] !== want[i] && `${n} đang ở ${got[i]} thay vì ${want[i]}`).filter(Boolean);
    const on = (parseInt(m[6], 16) & 0x14) === 0x14;
    return { ok: on, text: (on ? "Màn trả lời tốt và đã bật hình." : "Màn có trả lời nhưng chưa bật hình được. Kiểm tra nguồn của bo màn.") + (moved.length ? ` Dây bị lẫn: ${moved.join(", ")}. Máy đã tự chỉnh theo, không cần cắm lại.` : "") };
  }

  // Đếm số lần nhấn từng nút. Nút bị giữ quá 5 giây là kẹt: thường do cắm nhầm hai chân vốn thông nhau.
  class Buttons {
    constructor(n) { this.b = Array.from({ length: n }, () => ({ down: false, count: 0, since: 0 })); }
    feed(mask, now) { this.b.forEach((x, i) => { const d = !!(mask >> i & 1); if (d && !x.down) { x.count++; x.since = now; } x.down = d; }); }
    word(i, now) { const x = this.b[i]; return x.down ? (now - x.since > 5000 ? "kẹt, luôn báo nhấn" : "đang nhấn") : x.count ? `tốt, đã nhấn ${x.count} lần` : "chưa nhấn"; }
  }

  // Đồng hồ trên trang chỉ để nhìn; kết quả đúng tới mili giây là số firmware gửi về.
  class Mirror {
    constructor() { this.s = "idle"; this.l = this.r = false; this.t = 0; this.ms = 0; this.needRelease = false; }
    feed(x, now) {
      this.l = x.l > 0 && x.lpm > (this.l ? x.thr / 2 : x.thr); this.r = x.r > 0 && x.rpm > (this.r ? x.thr / 2 : x.thr);
      const both = this.l && this.r;
      if (!both) this.needRelease = false;
      if (this.s === "idle" || this.s === "done") { if (both && !this.needRelease) { this.s = "arming"; this.t = now; } }
      else if (this.s === "arming") { if (!both) this.s = "idle"; else if (now - this.t >= 1500) { this.s = "ready"; this.ms = 0; } }
      else if (this.s === "ready") { if (!both) { this.s = "run"; this.t = now; } }
      else if (this.s === "run" && both) { if (now - this.t < 200) this.s = "ready"; else this.stop(now - this.t); }
    }
    stop(ms) { this.ms = ms; this.s = "done"; this.needRelease = true; }
  }

  if (typeof module !== "undefined") { module.exports = { parseRaw, judge, Mirror, Buttons, screenNote }; return; }

  // ---- trang ----
  const $ = (id) => document.getElementById(id), { UsbLink } = window.Link, fmt = (ms) => (ms / 1000).toFixed(2);
  const p = (t, cls) => Object.assign(document.createElement("p"), { textContent: t, className: cls || "" });
  const mir = new Mirror(), btns = new Buttons(5);
  let link = null, take = null, lastAt = 0, askedAt = 0, latest = null, busy = false, heard = "", since = 0, wireAt = -1e9, wiring = false, wires = new Buttons(8);

  class Tap extends UsbLink {
    line(l) {
      if (l) heard = l;
      const x = parseRaw(l);
      if (x) {
        latest = x; lastAt = performance.now();
        if (take) take.push(x);
        mir.feed(x, lastAt);
        if (x.btn !== null) btns.feed(x.btn, lastAt);
        return;
      }
      const w = /^W:(\d+)/.exec(l);
      if (w) { wireAt = performance.now(); wires.feed(+w[1], wireAt); return; }
      if (l.startsWith("# man: ")) { const s = screenNote(l.slice(7)); $("tftMsg").textContent = s.text; $("tftMsg").className = s.ok ? "ok" : "err"; }
      const m = /^# solve seq=(\d+) ms=(\d+)/.exec(l);
      if (m) { mir.stop(+m[2]); $("last").textContent = `Máy đã lưu lượt ${m[1]}: ${(m[2] / 1000).toFixed(3)} giây`; }
      const e = /^# sua seq=(\d+) bo=(\d) phat=(\d)/.exec(l);
      if (e) $("last").textContent = `Lượt ${e[1]}: ` + (e[2] === "1" ? "đã bỏ" : e[3] === "1" ? `phạt +2, thành ${fmt(mir.ms + 2000)}` : e[3] === "2" ? "DNF, không tính" : "không phạt");
      super.line(l);
    }
  }

  const words = { idle: "Đặt hai tay lên pad", arming: "Giữ yên hai tay…", ready: "Sẵn sàng, nhấc tay", run: "Đang chạy", done: "Xong" };
  function paint() {
    if (!link) return;
    const now = performance.now(), live = now - lastAt < 1000 && latest;
    const wired = now - wireAt < 1000;
    if (wiring) document.querySelectorAll("#wires li").forEach((li, i) => { li.classList.toggle("on", wired && wires.b[i].down); });
    if (!live && !wiring && now - askedAt > 2000) { askedAt = now; link.send("RAW").catch(() => {}); }  // RAW là công tắc bật tắt, nên chỉ gửi khi không thấy số
    if (live) {
      for (const [k, on, raw, pm] of [["L", mir.l, latest.l, latest.lpm], ["R", mir.r, latest.r, latest.rpm]]) {
        $("p" + k).classList.toggle("on", on);
        $("v" + k).textContent = raw ? pm + "‰" : "0";
        $("t" + k).textContent = raw ? (on ? "có tay" : "không có tay") : "không ra số đo";
      }
      $("msg").textContent = `Đang đọc pad. Ngưỡng chạm: ${latest.thr}‰.`;
      document.querySelectorAll("#btns li").forEach((li, i) => {
        li.classList.toggle("on", btns.b[i].down);
        li.lastElementChild.textContent = latest.btn === null ? "cần firmware 1.2.6" : btns.word(i, now);
      });
      $("lcd").dataset.s = mir.s; $("st").textContent = words[mir.s];
      $("time").textContent = fmt(mir.s === "run" ? now - mir.t : mir.ms);
    } else if (wiring) $("msg").textContent = wired ? "Đang dò dây màn. Pad tạm ngừng đo." : "Đang chuyển sang dò dây…";
    else $("msg").textContent = now - since < 6000 ? "Đang chờ máy trả lời…"
      : heard ? `Máy có gửi chữ nhưng chưa có số đo pad. Bấm nút EN trên bo. Dòng cuối nhận được: “${heard.slice(0, 120)}”`
      : "Cổng đã mở nhưng máy im lặng. Bấm nút EN trên bo; vẫn im thì chọn nhầm cổng, hoặc cần nạp lại firmware.";
    $("run").disabled = !live || busy;
    $("thrGo").disabled = $("tftGo").disabled = !live || busy;
    $("wireGo").disabled = !(live || wiring) || busy;
    if (live && want && latest.thr === want) { $("thrMsg").textContent = `Máy đã lưu ngưỡng ${want}‰.`; want = 0; }
    else if (want && now - wantAt > 2500) { $("thrMsg").textContent = "Máy chưa nhận. Bỏ hai tay khỏi pad rồi bấm Lưu lại."; want = 0; }
    requestAnimationFrame(paint);
  }

  $("go").onclick = async () => {
    if (link) { const l = link; link = null; try { await l.send("RAW"); } catch (e) {} await l.close(); location.reload(); return; }
    const l = new Tap(); $("go").disabled = true; $("msg").textContent = "Đang mở cổng…";
    try { await l.connect(); link = l; askedAt = 0; since = performance.now(); $("go").textContent = "Ngắt kết nối"; paint(); }
    catch (e) { $("msg").textContent = e.name === "NotFoundError" ? "Chưa chọn cổng nào. Danh sách trống thì kiểm tra cáp USB, và mở trang này bằng Chrome." : "Không mở được cổng: " + e.message + ". Tắt trang nạp hoặc chương trình khác đang dùng cổng này."; }
    finally { $("go").disabled = false; }
  };
  if (/Claude\/|Electron\//.test(navigator.userAgent)) { $("go").disabled = true; $("msg").textContent = "Trang đang mở trong ứng dụng, ở đây không chọn được cổng USB. Chép địa chỉ này rồi mở bằng Chrome hoặc Edge: " + location.origin + location.pathname; }
  else if (!UsbLink.supported) { $("go").disabled = true; $("msg").textContent = "Trình duyệt này không đọc được USB. Mở bằng Chrome hoặc Edge trên máy tính."; }

  $("wires").append(...WIRES.map(([n, t]) => { const li = document.createElement("li"), b = document.createElement("b"), s = document.createElement("span"); b.textContent = n; s.textContent = t; s.className = "muted"; li.append(b, s); return li; }));
  $("tftGo").onclick = async () => { $("tftMsg").textContent = "Đang tìm màn…"; $("tftMsg").className = ""; await link.send("MAN"); };
  $("wireGo").onclick = async () => {
    wiring = !wiring;
    $("wire").hidden = !wiring; $("wireGo").textContent = wiring ? "Dừng dò dây" : "Dò dây màn";
    if (!wiring) { since = askedAt = performance.now(); latest = null; $("tftMsg").textContent = "Máy đang khởi động lại…"; $("tftMsg").className = ""; }
    await link.send(wiring ? "WIRE" : "X");
  };
  let want = 0, wantAt = 0;
  $("thr").oninput = () => { $("thrV").textContent = $("thr").value + "‰"; };
  $("thrGo").onclick = async () => { want = +$("thr").value; wantAt = performance.now(); $("thrMsg").textContent = "Đang lưu…"; await link.send("THR " + want); };

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function measure(text, first) {  // 2 giây để đổi tay, 2,5 giây lấy số
    const bar = Object.assign(document.createElement("progress"), { max: 45, value: 0 }), note = p("Chuẩn bị…", "muted");
    $("check").replaceChildren(p(text, "step"), note, bar);
    const got = [];
    for (let i = 1; i <= 45; i++) {
      if (i === 21) { note.textContent = "Đang đo, giữ yên."; take = got; }
      await wait(100); bar.value = i;
    }
    take = null;
    if (got.length < 15) throw new Error("Máy ngừng gửi số đo giữa chừng. Kiểm tra cáp USB rồi thử lại.");
    if (first) await link.send("CAL");  // vừa đo xong lúc bỏ tay: lấy luôn làm mức nền
    return got;
  }
  $("run").onclick = async () => {
    busy = true;
    try {
      const off = await measure("Bỏ cả hai tay ra khỏi pad", true), left = await measure("Đặt tay TRÁI lên pad trái, giữ yên"), right = await measure("Nhấc tay trái, đặt tay PHẢI lên pad phải, giữ yên");
      const r = judge({ off, left, right, thr: latest.thr });
      const kids = [p(r.ok ? "Hai pad hoạt động tốt." : "Pad chưa ổn.", r.ok ? "ok" : "err"), ...r.lines.map((t) => p(t))];
      if (r.tl !== undefined) kids.push(p(`Tay trái làm số đo giảm ${r.tl}‰, tay phải ${r.tr}‰. Lúc bỏ tay nhiễu ${r.noise}‰, tay bên kia lọt sang ${r.cross}‰.`, "muted"));
      if (r.ok && r.keep) kids.push(p(`Ngưỡng ${r.best}‰ đang dùng là hợp, không cần chỉnh.`));
      if (r.ok && !r.keep) {
        const b = Object.assign(document.createElement("button"), { className: "primary", textContent: `Đặt ngưỡng ${r.best}‰` });
        b.onclick = async () => { b.disabled = true; await link.send("THR " + r.best); b.textContent = `Đã lưu ngưỡng ${r.best}‰`; };
        kids.push(p(`Ngưỡng ${latest.thr}‰ đang dùng chưa hợp với pad này.`), b);
      }
      $("check").replaceChildren(...kids);
    } catch (e) { take = null; $("check").replaceChildren(p(e.message, "err")); }
    busy = false;
  };
})();
