// Nơi lưu dữ liệu. Hai lớp cùng giao diện: DemoStore (trong trình duyệt) và CloudStore (Supabase).
(function (root) {
  const COLORS = ["#ffd500", "#e8e8e8", "#009b48", "#0046ad", "#ff5800", "#b71234"];  // sáu mặt khối Rubik
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "x" + Math.random().toString(36).slice(2) + Date.now().toString(36));

  class DemoStore {
    constructor() { this.demo = true; this.db = null; }
    save() { try { localStorage.setItem("haitay-demo", JSON.stringify(this.db)); } catch (e) {} }
    async user() {
      try { this.db = this.db || JSON.parse(localStorage.getItem("haitay-demo")); } catch (e) {}
      return this.db && this.db.user;
    }
    async signIn(name) { await this.user(); this.db = this.db || seed(); this.db.user = name; this.save(); }
    async signUp(name) { return this.signIn(name); }
    async signOut() { this.db.user = null; this.save(); }
    async load() { return { topics: this.db.topics, sessions: this.db.sessions }; }
    async addTopic(name) { const t = { id: uid(), name, color: COLORS[this.db.topics.length % 6] }; this.db.topics.push(t); this.save(); return t; }
    async renameTopic(id, name) { this.db.topics.find((t) => t.id === id).name = name; this.save(); }
    async deleteTopic(id) { this.db.topics = this.db.topics.filter((t) => t.id !== id); this.db.sessions.forEach((s) => { if (s.topicId === id) s.topicId = null; }); this.save(); }
    async moveSession(id, topicId) { this.db.sessions.find((s) => s.id === id).topicId = topicId; this.save(); }
    async deleteSession(id) { this.db.sessions = this.db.sessions.filter((s) => s.id !== id); this.save(); }
    async setDeleted(session, seq, del) { this.db.sessions.find((s) => s.id === session.id).solves.find((x) => x.seq === seq).del = del; this.save(); }
    async setPenalty(session, seq, pen) { this.db.sessions.find((s) => s.id === session.id).solves.find((x) => x.seq === seq).pen = pen; this.save(); }
    async importAll(list) {
      let added = 0;
      for (const n of list) {
        let s = this.db.sessions.find((x) => x.deviceId === n.deviceId && x.firstSeq === n.firstSeq);
        if (!s) { s = { id: uid(), deviceId: n.deviceId, firstSeq: n.firstSeq, topicId: n.topicId, startedAt: n.startedAt, estimated: n.estimated, solves: [] }; this.db.sessions.push(s); }
        const bySeq = new Map(s.solves.map((x) => [x.seq, x]));
        n.solves.forEach((x) => {
          const cur = bySeq.get(x.seq);
          if (cur) { cur.del = !!x.del; cur.pen = x.pen || 0; }
          else { s.solves.push({ ...x, pen: x.pen || 0 }); added++; }
        });
      }
      this.save();
      return added;
    }
  }

  class CloudStore {
    constructor(cfg) { this.sb = root.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey); }
    // Supabase đăng nhập bằng email, nên tên đăng nhập được ghép thành một địa chỉ giả, không gửi thư đi đâu.
    email(name) { return name.trim().toLowerCase() + "@haitay-user.com"; }
    check({ data, error }) {
      if (!error) return data;
      const m = error.message || "";
      if (/invalid login/i.test(m)) throw new Error("Sai tên hoặc mật khẩu.");
      if (/already registered/i.test(m)) throw new Error("Tên này có người dùng rồi, chọn tên khác nhé.");
      if (/password/i.test(m) && /6|short|weak/i.test(m)) throw new Error("Mật khẩu cần ít nhất 6 ký tự.");
      if (/fetch/i.test(m)) throw new Error("Không vào được cloud. Kiểm tra mạng, hoặc dự án Supabase đang tạm dừng.");
      throw new Error(m);
    }
    async user() { const { data } = await this.sb.auth.getSession(); return data.session && data.session.user.email.split("@")[0]; }
    async signIn(name, password) { this.check(await this.sb.auth.signInWithPassword({ email: this.email(name), password })); }
    async signUp(name, password) {
      const d = this.check(await this.sb.auth.signUp({ email: this.email(name), password }));
      if (!d.session) throw new Error("Supabase đang bật xác minh email. Vào Authentication > Sign In / Providers > Email, tắt “Confirm email”.");
    }
    async signOut() { await this.sb.auth.signOut(); }
    async all(table, cols, ...order) {  // Supabase trả tối đa 1000 dòng một lần, nên phải lật trang
      const out = [];
      for (let from = 0; ; from += 1000) {
        let q = this.sb.from(table).select(cols);
        order.forEach((o) => { q = q.order(o); });
        const rows = this.check(await q.range(from, from + 999));
        out.push(...rows);
        if (rows.length < 1000) return out;
      }
    }
    // Cloud tạo từ bản cũ chưa có cột phạt: vẫn xem được mọi thứ, chỉ chưa ghi được phạt.
    async solves() {
      const cols = "session_id,seq,time_ms,ts,deleted", by = ["session_id", "seq"];
      try { const rows = await this.all("solves", cols + ",penalty", ...by); this.noPenalty = false; return rows; }
      catch (e) { if (!/penalty/i.test(e.message)) throw e; }
      this.noPenalty = true;
      return this.all("solves", cols, ...by);
    }
    needPenalty() { if (this.noPenalty) throw new Error("Cloud chưa ghi được phạt +2 / DNF. Mở SQL Editor trên Supabase, chạy lại file cloud/schema.sql rồi tải lại trang."); }
    async load() {
      const [topics, ss, sv] = await Promise.all([
        this.all("topics", "id,name,color", "created_at", "id"),
        this.all("sessions", "id,topic_id,device_id,first_seq,started_at,estimated", "started_at", "id"),
        this.solves(),
      ]);
      const map = new Map(ss.map((s) => [s.id, { id: s.id, topicId: s.topic_id, deviceId: s.device_id, firstSeq: s.first_seq, startedAt: s.started_at, estimated: s.estimated, solves: [] }]));
      sv.forEach((x) => { const s = map.get(x.session_id); if (s) s.solves.push({ seq: x.seq, ms: x.time_ms, ts: x.ts, del: x.deleted, pen: x.penalty || 0 }); });
      this.n = topics.length;
      return { topics, sessions: [...map.values()] };
    }
    async addTopic(name) { const t = this.check(await this.sb.from("topics").insert({ name, color: COLORS[(this.n || 0) % 6] }).select("id,name,color").single()); this.n++; return t; }
    async renameTopic(id, name) { this.check(await this.sb.from("topics").update({ name }).eq("id", id)); }
    async deleteTopic(id) { this.check(await this.sb.from("topics").delete().eq("id", id)); }
    async moveSession(id, topicId) { this.check(await this.sb.from("sessions").update({ topic_id: topicId }).eq("id", id)); }
    async deleteSession(id) { this.check(await this.sb.from("sessions").delete().eq("id", id)); }
    async setDeleted(session, seq, del) { this.check(await this.sb.from("solves").update({ deleted: del }).eq("session_id", session.id).eq("seq", seq)); }
    async setPenalty(session, seq, pen) { this.needPenalty(); this.check(await this.sb.from("solves").update({ penalty: pen }).eq("session_id", session.id).eq("seq", seq)); }
    // Một lệnh, một giao dịch: hoặc vào hết, hoặc không vào gì. Trả về rồi mới được ACK thiết bị.
    async importAll(list) {
      if (list.some((s) => s.solves.some((x) => x.pen))) this.needPenalty();
      return this.check(await this.sb.rpc("import_sessions", {
        p: list.map((s) => ({ device_id: s.deviceId, first_seq: s.firstSeq, topic_id: s.topicId, started_at: s.startedAt, estimated: s.estimated, solves: s.solves.map((x) => [x.seq, x.ms, x.ts, x.del, x.pen || 0]) })),
      }));
    }
  }

  // Dữ liệu mẫu: một người tập 13 tuần, tiến bộ dần. Bộ sinh số có hạt giống nên lần nào cũng giống nhau.
  function seed() {
    let a = 20261225;
    const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const topics = [["3x3", 0], ["4x4", 3], ["Pyraminx", 2]].map(([name, c]) => ({ id: uid(), name, color: COLORS[c] }));
    const plan = [[topics[0].id, 58, 26500, 17900, 14, 46], [topics[1].id, 15, 78000, 62000, 6, 16], [topics[2].id, 13, 10800, 7300, 12, 34], [null, 2, 18600, 18200, 12, 20]];
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const sessions = []; let seq = 1;
    plan.forEach(([topicId, n, start, end, lo, hi], pi) => {
      for (let i = 0; i < n; i++) {
        const back = pi === 3 ? 3 - i : 91 - Math.floor((i + rnd() * 0.8) * (90 / n)), p = 1 - back / 91;
        const startedAt = Math.floor(today.getTime() / 1000) - Math.max(1, back) * 86400 + Math.round(19 * 3600 + rnd() * 10000);
        const level = end + (start - end) * Math.exp(-2.1 * p) * (1 + 0.035 * gauss()), count = lo + Math.floor(rnd() * (hi - lo));
        const solves = []; let ts = startedAt;
        for (let k = 0; k < count; k++) {
          const warm = k < 5 ? 0.07 * (1 - k / 6) : 0, tired = k > 30 ? 0.035 : 0;
          const ms = Math.round(level * Math.max(0.74, Math.exp(0.115 * gauss()) + warm + tired + (rnd() < 0.03 ? 0.35 : 0)));
          solves.push({ seq: seq++, ms, ts, del: rnd() < 0.02 }); ts += Math.round(ms / 1000) + 20 + Math.floor(rnd() * 25);
        }
        sessions.push({ id: uid(), topicId, deviceId: "HT-DEMO", firstSeq: solves[0].seq, startedAt, estimated: false, solves });
      }
    });
    return { user: null, topics, sessions };
  }

  root.Store = { DemoStore, CloudStore, seed, COLORS };
  if (typeof module !== "undefined") module.exports = root.Store;
})(typeof window !== "undefined" ? window : globalThis);
