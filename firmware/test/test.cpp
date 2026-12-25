// Kiểm thử phần logic của firmware ngay trên máy tính, không cần bo:
//   g++ -std=c++17 -O2 -o test test.cpp && ./test
#include "../haitay/rtc.h"
#include <time.h>
#include <cstdio>
#include <map>
#include <random>
#include <stdexcept>
#include <vector>
#include "../haitay/flashlog.h"
#include "../haitay/stats.h"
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
  FlashLog b; b.begin(&g, g.m.size(), 512); ok("bật lại vẫn nhớ đúng chỗ", b.head == 513);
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
  feed(1, 1, 5000); ok("chưa nhấc tay thì không tự vào lượt mới", z.state == STOPPED);
}

void testStats() {
  SessionStats s; s.clear(); uint32_t a[] = {9500, 10200, 99999, 8900, 9800}; for (int i = 0; i < 5; i++) s.add(i + 1, a[i]);
  ok("Ao5 khớp với web (9.83)", s.average(5) == 9830 && s.average(12) == NO_TIME && s.best() == 8900);
  s.setDeleted(4, true); ok("bỏ lượt thì Ao5 và kỷ lục đổi theo", s.average(5) == NO_TIME && s.best() == 9500 && s.count() == 4);
  s.setDeleted(4, false); ok("lấy lại lượt đã bỏ", s.average(5) == 9830);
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
  testFlash(); testTiming(); testStats(); testRtc();
  puts(failed ? "CÓ LỖI" : "TẤT CẢ ĐẠT");
  return failed;
}
