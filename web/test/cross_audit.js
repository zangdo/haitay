// Independent cross-boundary QA regression suite for Haitay Web/Cloud/Firmware/Sim symmetry.
// Run: node code/web/test/cross_audit.js
const assert = require("assert");
const Link = require("../link.js");
const Stats = require("../stats.js");
const Store = require("../store.js");

function packRec(seq, ms, ts, session, flags) {
  const b = new Uint8Array(16);
  const v = new DataView(b.buffer);
  v.setUint32(0, seq, true);
  v.setUint32(4, ms, true);
  v.setUint32(8, ts, true);
  b[12] = session;
  b[13] = flags;
  v.setUint16(14, Link.crc16(b, 14), true);
  return b;
}

(async () => {
  let failed = 0;
  const checks = [
    ["Q1", "CRC-16/CCITT-FALSE check value == 0x29B1", () => {
      const data = Buffer.from("123456789");
      assert.strictEqual(Link.crc16(data, data.length), 0x29b1);
      return "0x29b1";
    }],
    ["Q2", "Inbox rejects missing record (1/2) on 9-byte END frame", async () => {
      const inbox = new Link.Inbox();
      const fLog = new Uint8Array(18);
      fLog[0] = 0x10; fLog[1] = 1; fLog.set(packRec(1, 10000, 1798000000, 1, 0), 2);
      inbox.frame(fLog);
      const fEnd = new Uint8Array(9);
      const dv = new DataView(fEnd.buffer);
      fEnd[0] = 0x11; dv.setUint32(1, 2, true); dv.setUint32(5, 2, true);
      inbox.frame(fEnd);
      let msg = "";
      try { await inbox.done; } catch (e) { msg = e.message; }
      assert.ok(/1\/2/.test(msg), `expected 1/2 error, got: ${msg}`);
      return "rejected 1/2";
    }],
    ["Q3", "Inbox accepts both 9-byte (firmware/sim) and legacy 5-byte END frames", async () => {
      const i9 = new Link.Inbox();
      const fLog = new Uint8Array(18);
      fLog[0] = 0x10; fLog[1] = 1; fLog.set(packRec(1, 10000, 1798000000, 1, 0), 2);
      i9.frame(fLog);
      const e9 = new Uint8Array(9);
      new DataView(e9.buffer).setUint32(1, 1, true);
      new DataView(e9.buffer).setUint32(5, 1, true);
      e9[0] = 0x11; i9.frame(e9);
      const r9 = await i9.done;
      assert.strictEqual(r9.records.length, 1);

      const i5 = new Link.Inbox();
      i5.frame(fLog);
      const e5 = new Uint8Array(5);
      e5[0] = 0x11; new DataView(e5.buffer).setUint32(1, 1, true);
      i5.frame(e5);
      const r5 = await i5.done;
      assert.strictEqual(r5.records.length, 1);
      return "9B + 5B ok";
    }],
    ["Q4", "toSessions preserves +2, DNF, and F_EDIT penalty/delete updates", () => {
      const F_EDIT = 16, F_DEL = 8;
      const recs = [
        Link.unpack(packRec(1, 9500, 1798000000, 1, 0)),
        Link.unpack(packRec(2, 8200, 1798000020, 1, 1)),              // +2
        Link.unpack(packRec(3, 12000, 1798000040, 1, 2)),             // DNF
        Link.unpack(packRec(4, 1, 1798000050, 1, F_EDIT | F_DEL)),    // delete seq 1
        Link.unpack(packRec(5, 2, 1798000060, 1, F_EDIT | 2)),        // change seq 2 -> DNF
      ];
      const ss = Link.toSessions(recs, { deviceId: "HT-1", bootId: 1, uptime: 100 }, 1798000100);
      const [s1, s2, s3] = ss[0].solves;
      assert.strictEqual(s1.del, true);
      assert.strictEqual(s2.pen, 2);
      assert.strictEqual(s3.pen, 2);
      return "pen + del replayed";
    }],
    ["Q5", "F_TIME_UNSET same-boot exact conversion & older-boot estimated flag", () => {
      const F_UNSET = 4;
      const rOld = Link.unpack(packRec(1, 12000, (1 << 20) | 10, 1, F_UNSET));
      const rCur = Link.unpack(packRec(2, 11000, (2 << 20) | 50, 1, F_UNSET));
      const now = 1798001000;
      const ss = Link.toSessions([rOld, rCur], { deviceId: "HT-1", bootId: 2, uptime: 100 }, now);
      assert.strictEqual(ss[0].solves[1].ts, now - 50);
      assert.strictEqual(ss[0].estimated, true);
      return `sameBoot=${ss[0].solves[1].ts}`;
    }],
    ["Q6", "Re-sync after lost ACK updates del=true and pen=1 (ON CONFLICT DO UPDATE)", async () => {
      const st = new Store.DemoStore();
      st.db = { user: "u1", topics: [], sessions: [] };
      const a1 = await st.importAll([{ deviceId: "HT-1", firstSeq: 1, topicId: null, startedAt: 1798000000, estimated: false, solves: [{ seq: 1, ms: 12000, ts: 1798000000, del: false, pen: 0 }] }]);
      assert.strictEqual(a1, 1);
      const a2 = await st.importAll([{ deviceId: "HT-1", firstSeq: 1, topicId: null, startedAt: 1798000000, estimated: false, solves: [{ seq: 1, ms: 12000, ts: 1798000000, del: true, pen: 1 }] }]);
      assert.strictEqual(a2, 0);
      assert.strictEqual(st.db.sessions[0].solves[0].del, true);
      assert.strictEqual(st.db.sessions[0].solves[0].pen, 1);
      return "updated idempotently";
    }],
    ["Q7", "Stats.ao matches sim U1 (1 DNF + 1 +2 = 9.83 s) and U2 (2 DNF = DNF)", () => {
      const solves1 = [
        { ms: 9500, pen: 0 }, { ms: 8200, pen: 1 }, { ms: 12000, pen: 2 },
        { ms: 8900, pen: 0 }, { ms: 9800, pen: 0 },
      ];
      assert.strictEqual(Stats.ao(solves1.map(Stats.eff), 5), 9830);
      const solves2 = [...solves1.slice(0, 4), { ms: 9800, pen: 2 }];
      assert.strictEqual(Stats.ao(solves2.map(Stats.eff), 5), Stats.DNF);
      assert.strictEqual(Stats.fmt(Stats.DNF), "DNF");
      return "9830 ms & DNF";
    }],
    ["Q8", "Stats.timeline provides Ao5, Ao12, and Ao100 rolling series (UC2 / F8)", () => {
      const solves = Array.from({ length: 105 }, (_, i) => ({ seq: i + 1, ms: 10000 + i * 10, ts: 1798000000 + i * 30, del: false, pen: 0 }));
      const tl = Stats.timeline([{ id: "s1", topicId: "t1", startedAt: 1798000000, estimated: false, solves }]);
      assert.strictEqual(tl[3].ao5, null);
      assert.ok(typeof tl[4].ao5 === "number");
      assert.ok(typeof tl[11].ao12 === "number");
      assert.ok(typeof tl[99].ao100 === "number");
      return `ao5=${tl[4].ao5}, ao12=${tl[11].ao12}, ao100=${tl[99].ao100}`;
    }],
    ["Q9", "DemoLink supports UC4 wipe() after ack()", async () => {
      Link.DemoLink.used = false;
      Link.DemoLink.wiped = false;
      const dl = new Link.DemoLink();
      const got = await dl.pull();
      assert.strictEqual(got.hasRecords, true);
      await dl.ack(got.last);
      const ok = await dl.wipe();
      assert.strictEqual(ok, true);
      assert.strictEqual(Link.DemoLink.wiped, true);
      return "wiped ok";
    }],
    ["Q10", "Stats.sessionStats excludes DNF from best/mean while counting it in Ao5", () => {
      const s = {
        id: "s1", topicId: "t1", startedAt: 1798000000, estimated: false,
        solves: [
          { seq: 1, ms: 9500, ts: 1, del: false, pen: 0 },
          { seq: 2, ms: 8200, ts: 2, del: false, pen: 1 }, // 10200
          { seq: 3, ms: 1000, ts: 3, del: false, pen: 2 }, // DNF (must not become best!)
          { seq: 4, ms: 8900, ts: 4, del: false, pen: 0 },
          { seq: 5, ms: 9800, ts: 5, del: false, pen: 0 },
        ],
      };
      const st = Stats.sessionStats(s);
      assert.strictEqual(st.best, 8900);
      assert.strictEqual(st.mean, 9600);
      assert.strictEqual(st.ao5, 9830);
      return `best=${st.best}, mean=${st.mean}, ao5=${st.ao5}`;
    }],
    ["Q11", "Re-sync with stale del=false/pen=0 does NOT overwrite web delete or penalty", async () => {
      const st = new Store.DemoStore();
      st.db = { user: "u1", topics: [], sessions: [] };
      await st.importAll([{ deviceId: "HT-1", firstSeq: 1, topicId: null, startedAt: 1798000000, estimated: false, solves: [{ seq: 1, ms: 12000, ts: 1798000000, del: false, pen: 0 }] }]);
      await st.setDeleted(st.db.sessions[0], 1, true);
      await st.setPenalty(st.db.sessions[0], 1, 1);
      await st.importAll([{ deviceId: "HT-1", firstSeq: 1, topicId: null, startedAt: 1798000000, estimated: false, solves: [{ seq: 1, ms: 12000, ts: 1798000000, del: false, pen: 0 }] }]);
      assert.strictEqual(st.db.sessions[0].solves[0].del, true, "web delete must not be resurrected");
      assert.strictEqual(st.db.sessions[0].solves[0].pen, 1, "web penalty must not be wiped");
      return "web edits preserved";
    }],
    ["Q12", "BleLink.wipe() awaits 0x12 notify and throws when device refuses wipe (0x12, 0)", async () => {
      const link = new Link.BleLink();
      let listener;
      link.dev = { gatt: { connected: true } };
      link.ctrlC = {
        writeValueWithResponse: async (dv) => {
          assert.strictEqual(dv.getUint8(0), 4);
          setTimeout(() => {
            const resp = new Uint8Array([0x12, 0]);
            listener({ target: { value: new DataView(resp.buffer) } });
          }, 10);
        },
      };
      link.logC = { addEventListener: (_, fn) => { listener = fn; } };
      link.logC.addEventListener("characteristicvaluechanged", (e) => {
        const v = e.target.value, b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        if (b[0] === 0x12 && link.wipeWaiter) { const fn = link.wipeWaiter; link.wipeWaiter = null; fn(b[1] === 1); }
      });
      let refused = false;
      try { await link.wipe(); } catch (e) { refused = /từ chối/.test(e.message); }
      assert.strictEqual(refused, true, "expected BleLink.wipe() to reject on 0x12 0x00");
      return "refusal caught";
    }],
    ["Q13", "Stats.recentWindow returns 10/5 Ao5 and 20/12 Ao12 shaded windows", () => {
      const solves = Array.from({ length: 25 }, (_, i) => ({
        seq: i + 1, ms: 20000 - i * 100, ts: 1798000000 + i * 30, del: false, pen: 0,
      }));
      const ss = [{ id: "s1", topicId: "t1", startedAt: 1798000000, estimated: false, solves }];
      const w5 = Stats.recentWindow(ss, 10, 5);
      const w12 = Stats.recentWindow(ss, 20, 12);
      assert.strictEqual(w5.points.length, 10);
      assert.strictEqual(w5.activeStart, 5);
      assert.strictEqual(w5.points.filter((p) => p.inActive).length, 5);
      assert.ok(w5.curAo < w5.prevAo, `expected improving Ao5: ${w5.prevAo} -> ${w5.curAo}`);
      assert.strictEqual(w12.points.length, 20);
      assert.strictEqual(w12.activeStart, 8);
      assert.strictEqual(w12.points.filter((p) => p.inActive).length, 12);
      assert.ok(w12.curAo < w12.prevAo, `expected improving Ao12: ${w12.prevAo} -> ${w12.curAo}`);
      return `Ao5 ${w5.prevAo}->${w5.curAo}, Ao12 ${w12.prevAo}->${w12.curAo}`;
    }],
    ["Q14", "Stats.dailyTrend aggregates count, best, mean, ao12 per day and handles DNF-only day", () => {
      const d1 = 1798000000, d2 = d1 + 86400;
      const ss = [
        {
          id: "s1", topicId: "t1", startedAt: d1, estimated: false,
          solves: Array.from({ length: 12 }, (_, i) => ({ seq: i + 1, ms: 15000 + i * 100, ts: d1 + i * 20, del: false, pen: 0 })),
        },
        {
          id: "s2", topicId: "t1", startedAt: d2, estimated: false,
          solves: [{ seq: 13, ms: 14000, ts: d2, del: false, pen: 2 }],
        },
      ];
      const days = Stats.dailyTrend(ss);
      assert.strictEqual(days.length, 2);
      assert.strictEqual(days[0].count, 12);
      assert.strictEqual(days[0].best, 15000);
      assert.ok(days[0].ao12 != null && isFinite(days[0].ao12));
      assert.strictEqual(days[1].count, 1);
      assert.strictEqual(days[1].best, null);
      assert.strictEqual(days[1].mean, null);
      return `day1=${days[0].count} solves (ao12=${days[0].ao12}), day2=DNF-safe`;
    }],
  ];

  for (const [id, desc, fn] of checks) {
    try {
      const info = await fn();
      console.log(`[PASS] ${id} ${desc}${info ? " — " + info : ""}`);
    } catch (e) {
      failed++;
      console.log(`[FAIL] ${id} ${desc} — ${e.message}`);
    }
  }
  console.log(`\n${checks.length - failed}/${checks.length} cross-boundary QA checks pass`);
  process.exit(failed ? 1 : 0);
})();
