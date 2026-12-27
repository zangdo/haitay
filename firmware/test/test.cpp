// Kiểm thử phần logic của firmware ngay trên máy tính, không cần bo:
//   g++ -std=c++17 -O2 -o test test.cpp && ./test
#include "../haitay/rtc.h"
#include <time.h>
#ifdef _WIN32
static inline struct tm *gmtime_r(const time_t *t, struct tm *out) { return gmtime_s(out, t) == 0 ? out : nullptr; }
#endif
#include <cstdio>
#include <map>
#include <random>
#include <stdexcept>
#include <vector>
#include "../haitay/flashlog.h"
#include "../haitay/stats.h"
#include "../haitay/tftprobe.h"
#include "../haitay/timing.h"

std::mt19937 rng(20261225);
int rnd(int a, int b) { return std::uniform_int_distribution<int>(a, b)(rng); }
int failed = 0;
void ok(const char *name, bool c) { printf("%s %s\n", c ? "PASS" : "FAIL", name); failed += !c; }

struct Cut {};
struct RamFlash : FlashDev {  // giống flash thật: ghi chỉ hạ được bit 1 xuống 0, muốn lên 1 phải xóa cả khối
  std::vector<uint8_t> m;
  int cutIn = -1;  // rút điện sau bấy nhiêu byte nữa
  explicit RamFlash(uint32_t n) : m(n, 0xFF) {}
  bool read(uint32_t a, void *b, uint32_t n) override { memcpy(b, &m[a], n); return true; }
  bool write(uint32_t a, const void *b, uint32_t n) override {
    for (uint32_t i = 0; i < n; i++) {
      if (cutIn == 0) { m[a + i] &= ((const uint8_t *)b)[i] | rnd(0, 255); cutIn = -1; throw Cut(); }
      if (cutIn > 0) cutIn--;
      m[a + i] &= ((const uint8_t *)b)[i];
    }
    return true;
  }
  bool erase(uint32_t a) override {
    if (cutIn >= 0 && rnd(0, 3) == 0) { for (uint32_t i = 0; i < 4096; i++) if (rnd(0, 1)) m[a + i] = 0xFF; cutIn = -1; throw Cut(); }
    memset(&m[a], 0xFF, 4096);
    return true;
  }
};

void testFlash() {
  RamFlash f(4 * 4096);  // 1024 ô cho nhanh quay vòng
  FlashLog log; uint32_t nvsAck = 0;
  log.begin(&f, f.m.size(), nvsAck);
  std::map<uint32_t, uint32_t> saved;  // seq -> thời gian, những bản ghi đã báo "lưu xong"
  int cuts = 0, lost = 0, reuse = 0, refused = 0; uint32_t top = 0;
  for (int i = 0; i < 60000; i++) {
    uint32_t ms = rnd(5000, 60000);
    try {
      if (rnd(0, 9) == 0) f.cutIn = rnd(0, 15);
      if (rnd(0, 5) == 0) log.maintain();
      uint32_t s = log.append(ms, 1, 1, 0);
      f.cutIn = -1;
      if (s) { if (s <= top) reuse++; top = s; saved[s] = ms; } else refused++;
    } catch (Cut &) {
      cuts++; f.cutIn = -1;
      FlashLog again; again.begin(&f, f.m.size(), nvsAck); log = again;
    }
    if (rnd(0, 400) == 0) { nvsAck = log.head - rnd(0, 20) * (log.head > 30); log.ack(nvsAck); nvsAck = log.lastAck; }
    if (i % 50 == 0) for (auto it = saved.begin(); it != saved.end();) {
      if (it->first <= nvsAck) { it = saved.erase(it); continue; }
      Record r; if (!log.get(it->first, r) || r.timeMs != it->second) lost++;
      ++it;
    }
  }
  printf("  %d lần rút điện, %d lần từ chối vì đầy\n", cuts, refused);
  ok("rút điện: không mất bản ghi nào đã lưu mà chưa lên cloud", lost == 0 && cuts > 3000);
  ok("số thứ tự lượt không bao giờ lặp", reuse == 0);

  RamFlash g(2 * 4096); FlashLog l; l.begin(&g, g.m.size(), 0); uint32_t n = 0;
  while (l.append(1000, 1, 1, 0)) n++;
  ok("đầy mà chưa đồng bộ thì từ chối, không ghi đè", n == 512 && l.full());
  l.ack(n); ok("đồng bộ xong thì ghi tiếp được", !l.full() && l.append(1, 1, 1, 0) == 513);
  ok("WIPE bị từ chối khi còn bản ghi chưa đồng bộ", !l.wipeAcked());
  l.ack(513); ok("WIPE xóa sạch flash sau khi ACK hết", l.wipeAcked());
  FlashLog b; b.begin(&g, g.m.size(), 513); ok("sau WIPE và bật lại vẫn giữ seq đơn điệu", b.head == 513 && b.append(2000, 1, 2, 0) == 514);
}

void testTiming() {
  int missed = 0, bad = 0; double sum = 0, worst = 0; const int N = 500;
  PadFilter pl(true), pr(true); TimingCore c(1500, 5); int64_t t = 0;
  // Pad giả: số thô khoảng 200, có tay thì tụt 25 %, nhiễu vài đơn vị, chip cập nhật 2 ms một lần
  double lv[2] = {200, 210}; uint32_t hold[2] = {200, 210};
  auto step = [&](bool a, bool b) {
    t++;
    if (t % 2 == 0) for (int p = 0; p < 2; p++) hold[p] = (uint32_t)(lv[p] * ((p ? b : a) ? 0.75 : 1) + rnd(-3, 3));
    lv[0] += 0.00001; bool x = pl.update(hold[0], 60), y = pr.update(hold[1], 60);
    return c.feed(x, y, t * 1000, true);
  };
  for (int i = 0; i < 500; i++) step(false, false);
  for (int k = 0; k < N; k++) {
    for (int i = 0; i < rnd(200, 600); i++) step(false, false);
    int second = rnd(0, 60); for (int i = 0; i < second; i++) step(true, false);
    for (int i = 0; i < rnd(1700, 2500); i++) step(true, true);
    int solve = rnd(3000, 25000), lag = rnd(0, 40), lead = rnd(30, 200); bool done = false; int64_t t0 = t;
    for (; t - t0 < solve;) { int64_t d = t - t0; done |= step(false, d < lag || d >= solve - lead); }
    for (int i = 0; i < 300; i++) done |= step(true, true);
    if (!done) { missed++; continue; }
    double e = (double)c.solveMs - solve; sum += e; if (fabs(e) > worst) worst = fabs(e); if (fabs(e) > 10) bad++;
  }
  printf("  %d lượt, lệch trung bình %.2f ms, lệch nhiều nhất %.0f ms\n", N, sum / N, worst);
  ok("không bỏ sót lượt nào", missed == 0); ok("mọi lượt lệch dưới 10 ms", bad == 0);

  for (int i = 0; i < 500; i++) step(false, false); c.toIdle();
  bool armed = false; for (int i = 0; i < 1300; i++) { step(true, true); armed |= c.state == READY; }
  for (int i = 0; i < 50; i++) step(false, false);
  ok("giữ chưa đủ 1,5 giây thì không chạy", !armed && c.state == IDLE);
  TimingCore z(1500, 5); int64_t u = 0; auto feed = [&](bool a, bool b, int n) { bool d = false; for (int i = 0; i < n; i++) d |= z.feed(a, b, (u += 1000), true); return d; };
  feed(1, 1, 1600); feed(0, 0, 3600000); ok("một lượt dài 60 phút vẫn đúng", feed(1, 1, 50) && z.solveMs == 3600000);
  feed(0, 0, 50); feed(1, 1, 1600); bool ghost = false;
  for (int i = 0; i < 5; i++) { ghost |= feed(1, 0, 6 + i * 12); ghost |= feed(1, 1, 8 + i * 5); }
  ok("tay nảy lúc nhấc không sinh lượt 0,01 giây", !ghost && z.state == READY);
  feed(0, 0, 9000); ok("sau khi nảy vẫn đo đúng lượt thật", feed(1, 1, 50) && z.solveMs == 9000);
  feed(1, 1, 5000); ok("chưa nhấc tay thì không tự vào lượt mới", z.state == STOPPED);
}

void testStats() {
  SessionStats s; s.clear(); uint32_t a[] = {9500, 10200, 99999, 8900, 9800}; for (int i = 0; i < 5; i++) s.add(i + 1, a[i]);
  ok("Ao5 khớp với web (9.83)", s.average(5) == 9830 && s.average(12) == NO_TIME && s.best() == 8900 && s.mean() == 27680);
  s.setDeleted(4, true); ok("bỏ lượt thì Ao5 và kỷ lục đổi theo", s.average(5) == NO_TIME && s.best() == 9500 && s.count() == 4);
  s.setDeleted(4, false); ok("lấy lại lượt đã bỏ", s.average(5) == 9830);
  // +2 và DNF khớp chuẩn csTimer / code/sim/haitay/stats.py (U1, U2)
  SessionStats p; p.clear();
  p.add(1, 9500, PEN_OK); p.add(2, 8200, PEN_PLUS2); p.add(3, 12000, PEN_DNF); p.add(4, 8900, PEN_OK); p.add(5, 9800, PEN_OK);
  ok("Ao5 có 1 DNF và 1 +2 vẫn ra 9.83 (khớp sim U1)", p.average(5) == 9830 && p.best() == 8900 && p.mean() == 9600);
  p.setState(5, PEN_DNF, false);
  ok("Ao5 có 2 DNF thành DNF (khớp sim U2)", p.average(5) == DNF_TIME);
}

struct FakeRtc {  // mô phỏng thanh ghi của hai loại chip
  uint8_t r[64] = {}; bool is3231, dead = false;
  explicit FakeRtc(bool k) : is3231(k) { if (k) { r[0x0F] = 0x88; r[0x12] = 0x40; } else r[0] = 0x80; }
  bool read(uint8_t a, uint8_t *b, uint8_t n) { if (dead) return false; for (int i = 0; i < n; i++) b[i] = r[a + i]; return true; }
  bool write(uint8_t a, const uint8_t *b, uint8_t n) { if (dead) return false; for (int i = 0; i < n; i++) if (!(is3231 && a + i >= 0x11)) r[a + i] = b[i]; return true; }
};
void testRtc() {
  for (int k = 0; k < 2; k++) {
    FakeRtc f(k); RtcChip<FakeRtc> c(f); uint32_t t = 0; uint8_t ram = f.r[0x12];
    ok(k ? "nhận ra DS3231" : "nhận ra DS1307", c.begin() && c.kind == (k ? RTC_KIND_DS3231 : RTC_KIND_DS1307) && f.r[0x12] == ram);
    ok("chip chưa đặt giờ thì không tin giờ của nó", !c.get(t));
    bool same = true; for (uint32_t u = 1767225600u; u < 4070908800u; u += 86400u * 3 + 4567) same &= c.set(u) && c.get(t) && t == u;
    ok("đặt và đọc lại đúng, từ 2026 đến 2098", same);
    time_t u = 1798156800; tm g; gmtime_r(&u, &g); c.set(u); ok("đúng ngày giờ trong thanh ghi", f.r[4] == ((g.tm_mday / 10) << 4 | g.tm_mday % 10) && f.r[5] == ((g.tm_mon + 1) / 10 << 4 | (g.tm_mon + 1) % 10));
    if (k) f.r[0x0F] |= 0x80; else f.r[0] |= 0x80;
    ok("mất giờ vì hết pin thì biết", !c.get(t));
    c.set(u); f.r[1] = 0xFF; ok("số vô lý thì bỏ", !c.get(t));
    f.dead = true; ok("rút dây thì không treo", !c.set(u) && !c.begin());
  }
}

// Phần cứng cảm ứng giả: bộ đếm tăng dần trong lúc đo, cờ xong chỉ bật khi đo hết, và tắt chậm 10 us sau khi ra lệnh đo lại.
struct FakeTouch {
  int full = 250; int64_t dur, begin = 0; bool autoRun; int64_t gap = 107;
  FakeTouch(int64_t d, bool a) : dur(d), autoRun(a) {}
  int64_t age(int64_t us) const { return autoRun ? (us - begin) % (dur + gap) : us - begin; }
  bool done(int64_t us) const { int64_t a = age(us); return a >= dur || (!autoRun && a < 10); }
  int raw(int64_t us) const { int64_t a = age(us); return a >= dur ? full : (int)(full * a / dur); }
};
void testPacer() {
  // Cách cũ: chip tự đo, đọc lúc nào cũng được. Phải thấy đúng cái lỗi nhấp nháy trong video.
  FakeTouch old(890, true); PadFilter a(true); int flips = 0; bool was = false;
  for (int64_t t = 0; t < 5000000; t += 1000) { int v = old.raw(t + 900); if (!v) continue; bool o = a.update(v, 60); flips += o != was; was = o; }
  ok("đọc giữa chừng thì chạm ảo (tái hiện lỗi)", flips > 5);
  for (int dur : {650, 750, 880, 1200}) {
    FakeTouch h(dur, false); MeasurePacer p; PadFilter f(true); std::mt19937 g(dur); int64_t late = 0; int part = 0, fake = 0, reads = 0, gapMax = 0; int64_t last = 1000, touchAt = 0; bool on = false;
    for (int64_t k = 1; k <= 60000; k++) {
      late = g() % 200 == 0 ? g() % 4000 : g() % 40;                       // thỉnh thoảng nhịp tới trễ rồi dồn lại
      int64_t t = std::max(k * 1000 + late, last + 15); last = t;
      if (k == 50000) { h.full = 150; }                                     // đặt tay
      auto s = p.tick(t, h.done(t));
      if (s == MeasurePacer::READ_AND_START) { int v = h.raw(t); reads++; if (v != 250 && v != 150) part++; on = f.update(v, 60); if (on && k < 50000) fake++; if (on && !touchAt) touchAt = k; }
      if (s != MeasurePacer::WAIT) h.begin = t;
    }
    char n[120]; snprintf(n, sizeof n, "đo %d us: %d lần đọc, 0 số dở, 0 chạm ảo, nhận tay sau %d ms", dur, reads, (int)(touchAt - 50000)); (void)gapMax;
    ok(n, !part && !fake && reads > (dur < 950 ? 55000 : 28000) && touchAt >= 50000 && touchAt - 50000 <= 6);
  }
  MeasurePacer p; p.tick(1000, true); ok("phần cứng đứng thì ra lệnh đo lại", p.tick(15000, false) == MeasurePacer::WAIT && p.tick(22001, false) == MeasurePacer::RESTART);
}

// Màn ILI9341 giả, nối tiếp 4 dây, SDA hai chiều. Báo lỗi nếu hai bên cùng lái một dây.
struct FakeLcd {
  TftPins w; bool alive = true; int lag = 0; bool isOut[40] = {}, lv[40] = {};
  uint8_t colmod = 0x66, sh = 0, cmd = 0; int n = 0, outBits = -1, clash = 0, cur = 1;
  void out(uint8_t p) { isOut[p] = true; if (alive && p == w.sda && outBits >= 0 && !lv[w.cs]) clash++; }
  void in(uint8_t p) { isOut[p] = false; }
  void wait() {}
  bool level(uint8_t p) { return isOut[p] ? lv[p] : (alive && p == w.sda && outBits >= 0) ? cur : true; }
  int get(uint8_t p) { return level(p); }
  void set(uint8_t p, int v) {
    bool sck0 = level(w.sck); lv[p] = v; bool sck1 = level(w.sck);
    if (!alive) return;
    if (level(w.cs)) { n = 0; sh = 0; outBits = -1; return; }
    if (!sck0 && sck1 && outBits < 0) {
      sh = sh << 1 | level(w.sda);
      if (++n == 8) { n = 0; if (!level(w.dc)) { cmd = sh; if (cmd == 0x0C || cmd == 0x0A) outBits = 0; } else if (cmd == 0x3A) colmod = sh & 0x77; }
    } else if (sck0 && !sck1 && outBits >= 0) {
      if (isOut[w.sda]) clash++;
      int i = outBits++ - lag; cur = i >= 0 && i < 8 ? (cmd == 0x0C ? colmod : 0x9C) >> (7 - i) & 1 : 0;
    }
  }
};
void testProbe() {
  const uint8_t pins[8] = {5, 16, 23, 18, 17, 19, 4, 15}; int good = 0, all = 0, clash = 0;
  for (int lag = 0; lag < 2; lag++) for (uint8_t a : pins) for (uint8_t b : pins) for (uint8_t c : pins) for (uint8_t d : pins) {
    if (a == b || a == c || a == d || b == c || b == d || c == d || (all++ % 7)) continue;
    FakeLcd l; l.w = {a, b, c, d}; l.lag = lag; TftProbe<FakeLcd> q(l); TftPins p = {5, 16, 23, 18};
    bool y = q.find(p, pins, 8); clash += l.clash;
    good += y && p.cs == a && p.dc == b && p.sda == c && p.sck == d && q.value(p, 0x0C) == 0x55 && q.value(p, 0x0A) == 0x9C;
  }
  char n[120]; snprintf(n, sizeof n, "tìm đúng dây màn trong %d/480 kiểu cắm lẫn", good); ok(n, good == 480 && !clash);
  FakeLcd l; l.w = {5, 16, 23, 18}; l.alive = false; TftProbe<FakeLcd> q(l); TftPins p = {5, 16, 23, 18};
  ok("màn không trả lời thì giữ sơ đồ mặc định", !q.find(p, pins, 8) && p.cs == 5 && p.sck == 18);
}

int main(int argc, char **argv) {
  if (argc > 1) {  // in một nhật ký ra dạng USB để bộ kiểm thử web đọc
    RamFlash f(4 * 4096); FlashLog l; l.begin(&f, f.m.size(), 0);
    for (int i = 0; i < 20; i++) l.append(15000 + i, (7u << 20) | (100 + i * 40), i < 12 ? 1 : 2, F_TIME_UNSET);
    f.cutIn = 9; try { l.append(1, 1, 2, 0); } catch (Cut &) {} FlashLog m; m.begin(&f, f.m.size(), 0);
    m.append(3, 0, 2, F_EDIT | F_DELETED); m.append(18000, (7u << 20) | 1000, 2, F_TIME_UNSET);
    uint32_t n = 0; for (uint32_t s = 1; s <= m.head; s++) { Record r; uint8_t raw[16]; if (m.get(s, r, raw)) { printf("REC "); for (uint8_t b : raw) printf("%02x", b); puts(""); n++; } }
    printf("END %u %u\n", m.head, n);
    return 0;
  }
  testFlash(); testTiming(); testPacer(); testProbe(); testStats(); testRtc();
  puts(failed ? "CÓ LỖI" : "TẤT CẢ ĐẠT");
  return failed;
}
