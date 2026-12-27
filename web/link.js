// Nói chuyện với thiết bị Haitay. Cùng một giao thức chạy trên hai đường: Bluetooth và cáp USB.
//
// Trình tự: kết nối -> đọc thông tin -> đặt giờ -> SYNC -> nhận các bản ghi -> kiểm đủ
//           -> người dùng chọn chủ đề -> cloud lưu XONG -> ACK(seq cuối) -> thiết bị mới được xóa.
(function (root) {
  const PEN_MASK = 3, F_UNSET = 4, F_DEL = 8, F_EDIT = 16;
  const CMD = { SYNC: 1, ACK: 2, SET_TIME: 3, WIPE: 4 };
  const UUID = (n) => `4a17a100-7e1d-4c0b-9b52-00000000000${n}`;

  function crc16(b, n) {
    let c = 0xffff;
    for (let i = 0; i < n; i++) { c ^= b[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
    return c;
  }
  function unpack(b) {
    const v = new DataView(b.buffer, b.byteOffset, 16);
    if (v.getUint16(14, true) !== crc16(b, 14)) return null;
    return { seq: v.getUint32(0, true), ms: v.getUint32(4, true), ts: v.getUint32(8, true), session: b[12], flags: b[13] };
  }

  // Bản ghi thô -> session. `info` có bootId, uptime để quy đổi giờ khi thiết bị chưa được đặt giờ.
  function toSessions(records, info, now) {
    const recs = [...new Map(records.map((r) => [r.seq, r])).values()].sort((a, b) => a.seq - b.seq);
    const solves = new Map(), sessions = [];
    let cur = null;
    for (const r of recs) {
      if (r.flags & F_EDIT) { const t = solves.get(r.ms); if (t) { t.del = !!(r.flags & F_DEL); t.pen = r.flags & PEN_MASK; } continue; }
      let ts = r.ts, known = true;
      if (r.flags & F_UNSET) {
        const boot = r.ts >>> 20, up = r.ts & 0xfffff;
        known = boot === (info.bootId & 0xfff);           // cùng lần bật máy thì tính ngược ra giờ đúng
        ts = known ? now - (info.uptime - up) : null;
      }
      if (!cur || cur.no !== r.session) { cur = { no: r.session, deviceId: info.deviceId, firstSeq: r.seq, solves: [], estimated: false }; sessions.push(cur); }
      const s = { seq: r.seq, ms: r.ms, ts, del: false, pen: r.flags & PEN_MASK };
      if (!known) cur.estimated = true;
      solves.set(r.seq, s); cur.solves.push(s);
    }
    // Lượt không rõ giờ: xếp ngay trước lượt có giờ kế tiếp, hoặc coi như vừa xong.
    let next = now;
    for (const s of [...sessions].reverse()) for (const x of [...s.solves].reverse()) {
      if (x.ts == null) x.ts = next - Math.ceil(x.ms / 1000) - 20;
      next = x.ts;
    }
    sessions.forEach((s) => { s.startedAt = s.solves[0].ts; });
    return sessions;
  }

  // Gom khung nhận được. Thiếu hay hỏng một bản ghi thì cả lần nhận coi như hỏng, không ACK.
  class Inbox {
    constructor() { this.recs = []; this.bad = 0; this.done = new Promise((ok, no) => { this.ok = ok; this.no = no; }); }
    record(bytes) { const r = unpack(bytes); if (r) this.recs.push(r); else this.bad++; this.onprogress && this.onprogress(this.recs.length); }
    end(last, count) {
      if (this.bad || this.recs.length !== count) this.no(new Error(`Nhận thiếu dữ liệu (${this.recs.length}/${count}). Thử lại nhé, máy vẫn giữ nguyên.`));
      else this.ok({ records: this.recs, last });
    }
    frame(b) {  // khung Bluetooth: 0x10 n [n bản ghi] | 0x11 seq_cuối(u32) [số_bản_ghi(u32)] | 0x12 wipe_ok(u8)
      if (b[0] === 0x10) for (let i = 0; i < b[1]; i++) this.record(b.slice(2 + 16 * i, 18 + 16 * i));
      else if (b[0] === 0x11) {
        const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        this.end(v.getUint32(1, true), b.byteLength >= 9 ? v.getUint32(5, true) : this.recs.length);
      } else if (b[0] === 0x12 && this.onwipe) this.onwipe(b[1] === 1);
    }
  }
  const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]);

  class BleLink {
    static get supported() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }
    async connect() {
      this.dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [UUID(0)] }] });
      await this.open();
    }
    async open() {
      const g = await this.dev.gatt.connect(), s = await g.getPrimaryService(UUID(0));
      [this.infoC, this.logC, this.ctrlC] = [await s.getCharacteristic(UUID(1)), await s.getCharacteristic(UUID(3)), await s.getCharacteristic(UUID(4))];
      await this.logC.startNotifications();
      this.logC.addEventListener("characteristicvaluechanged", (e) => {
        const v = e.target.value, b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        if (b[0] === 0x12 && this.wipeWaiter) { const fn = this.wipeWaiter; this.wipeWaiter = null; fn(b[1] === 1); return; }
        this.inbox && this.inbox.frame(b);
      });
    }
    async info() { return parseInfo(new TextDecoder().decode(await this.infoC.readValue())); }
    async cmd(op, arg = 0) {
      if (!this.dev.gatt.connected) await this.open();   // rớt kết nối trong lúc người dùng chọn chủ đề
      const b = new DataView(new ArrayBuffer(5)); b.setUint8(0, op); b.setUint32(1, arg, true);
      await this.ctrlC.writeValueWithResponse(b);
    }
    async pull(onprogress) { return pull(this, onprogress); }
    async ack(seq) { await this.cmd(CMD.ACK, seq); }
    async wipe() {
      const p = withTimeout(new Promise((ok) => { this.wipeWaiter = ok; }), 4000, "Máy không trả lời lệnh xóa bộ nhớ.");
      try { await this.cmd(CMD.WIPE, 0); } catch (e) { this.wipeWaiter = null; throw e; }
      const ok = await p;
      if (!ok) throw new Error("Máy từ chối xóa vì vẫn còn lượt chưa đồng bộ.");
      return true;
    }
    async close() { try { this.dev.gatt.disconnect(); } catch (e) {} }
  }

  class UsbLink {
    static get supported() { return !!navigator.serial; }
    async connect() {
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate: 115200 });
      // Hai chân DTR/RTS nối tới BOOT và EN của bo: nhả cả hai, nếu không bo tưởng nút BOOT đang bị giữ
      try { await this.port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch (e) {}
      this.waiters = [];
      this.loop();
      await new Promise((r) => setTimeout(r, 1500));      // mở cổng làm bo khởi động lại, đợi nó dậy
    }
    async loop() {
      const dec = new TextDecoder(); let buf = "";
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n")) >= 0) { this.line(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
        }
      } catch (e) {} finally { this.reader.releaseLock(); }
    }
    line(l) {
      if (l.startsWith("REC ") && this.inbox) this.inbox.record(Uint8Array.from(l.slice(4).match(/../g) || [], (h) => parseInt(h, 16)));
      else if (l.startsWith("END ") && this.inbox) { const [, a, b] = l.split(" "); this.inbox.end(+a, +b); }
      else for (const w of [...this.waiters]) if (l.startsWith(w.prefix)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.ok(l); }
    }
    expect(prefix) { return withTimeout(new Promise((ok) => this.waiters.push({ prefix, ok })), 4000, "Thiết bị không trả lời. Kiểm tra lại cáp và đúng cổng chưa."); }
    async send(s) { const w = this.port.writable.getWriter(); await w.write(new TextEncoder().encode(s + "\n")); w.releaseLock(); }
    async info() { const p = this.expect("INFO "); await this.send("INFO"); return parseInfo((await p).slice(5)); }
    async cmd(op, arg = 0) { await this.send({ 1: "SYNC", 2: "ACK " + arg, 3: "TIME " + arg, 4: "WIPE" }[op]); }
    async pull(onprogress) { return pull(this, onprogress); }
    async ack(seq) { const p = this.expect("ACKED "); await this.cmd(CMD.ACK, seq); await p; }
    async wipe() { const p = this.expect("WIPE"); await this.cmd(CMD.WIPE); const l = await p; if (l.startsWith("WIPE_REFUSED")) throw new Error("Máy vẫn còn lượt chưa đồng bộ nên không xóa."); return true; }
    async close() { try { await this.reader.cancel(); await this.port.close(); } catch (e) {} }
  }

  function parseInfo(json) { const j = JSON.parse(json); return { deviceId: j.id, fw: j.fw, bootId: j.boot, uptime: j.up, unsynced: j.n, rtc: j.rtc, time: j.t }; }
  async function pull(link, onprogress) {
    const now = Math.floor(Date.now() / 1000), info = await link.info();
    await link.cmd(CMD.SET_TIME, now);
    link.inbox = new Inbox(); link.inbox.onprogress = onprogress;
    await link.cmd(CMD.SYNC);
    const { records, last } = await withTimeout(link.inbox.done, 60000, "Đang nhận thì đứt. Máy vẫn giữ nguyên dữ liệu, thử lại nhé.");
    return { info, last, hasRecords: records.length > 0, sessions: toSessions(records, info, now) };
  }

  // Thiết bị giả cho chế độ dùng thử: ba session chưa cập nhật.
  class DemoLink {
    static get supported() { return true; }
    async connect() {}
    async close() {}
    async ack() { DemoLink.used = true; }
    async wipe() { DemoLink.used = true; DemoLink.wiped = true; return true; }
    async pull(onprogress) {
      if (DemoLink.used) return { info: { deviceId: "HT-DEMO" }, last: 0, hasRecords: false, sessions: [] };
      const now = Math.floor(Date.now() / 1000), mk = (no, ago, n, avg, from) => {
        const solves = []; let ts = now - ago;
        for (let i = 0; i < n; i++) { const ms = Math.round(avg * (0.88 + 0.3 * Math.random() ** 1.6 + (i < 3 ? 0.05 : 0))); solves.push({ seq: from + i, ms, ts, del: false, pen: 0 }); ts += Math.round(ms / 1000) + 25; }
        return { no, deviceId: "HT-DEMO", firstSeq: from, startedAt: solves[0].ts, estimated: false, solves };
      };
      const sessions = [mk(1, 11000, 32, 17600, 90001), mk(2, 6400, 12, 61500, 90033), mk(3, 3000, 20, 7300, 90045)];
      for (let i = 1; i <= 8; i++) { await new Promise((r) => setTimeout(r, 90)); onprogress && onprogress(i * 8); }
      return { info: { deviceId: "HT-DEMO" }, last: 90064, hasRecords: true, sessions };
    }
  }

  root.Link = { BleLink, UsbLink, DemoLink, Inbox, toSessions, unpack, crc16, UUID };
  if (typeof module !== "undefined") module.exports = root.Link;
})(typeof window !== "undefined" ? window : globalThis);
