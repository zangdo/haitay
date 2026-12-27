// Thống kê trong một session. Ao kiểu csTimer: bỏ ceil(5 % n) lượt ở mỗi đầu rồi lấy trung bình.
// Hỗ trợ +2 (+2000 ms) và DNF (vô cực) khớp với code/sim/haitay/stats.py và code/wokwi/sketch.ino.
#pragma once
#include <stdint.h>
#include <string.h>

const uint32_t DNF_TIME = 0xFFFFFFFEu;
const uint32_t NO_TIME = 0xFFFFFFFFu;
const uint32_t DNF_TIME = 0xFFFFFFFEu;  // lớn hơn mọi thời gian thật, nên khi sắp xếp luôn là lượt chậm nhất

// Thời gian sau khi phạt. pen: 0 không phạt, 1 cộng 2 giây, 2 không tính (DNF)
inline uint32_t penalized(uint32_t ms, uint8_t pen) { return pen == 2 ? DNF_TIME : pen == 1 ? ms + 2000 : ms; }

inline uint32_t effectiveMs(uint32_t ms, uint8_t pen) {
  return pen == 2 ? DNF_TIME : ms + (pen == 1 ? 2000u : 0u);
}

class SessionStats {
 public:
  static const uint16_t CAP = 1000;  // giữ 1000 lượt gần nhất của session trong RAM

  void clear() { n_ = 0; oldBest_ = NO_TIME; dropped_ = 0; oldFinite_ = 0; oldSum_ = 0; }
  void add(uint32_t seq, uint32_t ms, uint8_t pen = 0) {
    if (n_ == CAP) {
      if (!e_[0].del) { dropped_++; uint32_t t = time(0); if (t != DNF_TIME && t < oldBest_) oldBest_ = t; }
      memmove(e_, e_ + 1, sizeof(E) * (CAP - 1));
      n_--;
    }
    e_[n_++] = {seq, ms, false, 0};
  }
  void set(uint32_t seq, bool del, uint8_t pen) {
    for (int i = n_ - 1; i >= 0; i--) if (e_[i].seq == seq) { e_[i].del = del; e_[i].pen = pen; return; }
  }
  uint32_t count() const { uint32_t c = dropped_; for (int i = 0; i < n_; i++) c += !e_[i].del; return c; }
  bool empty() const { return n_ == 0 && dropped_ == 0; }
  uint32_t best() const {
    uint32_t b = oldBest_;
    for (int i = 0; i < n_; i++) if (!e_[i].del && time(i) != DNF_TIME && time(i) < b) b = time(i);
    return b;
  }
  uint32_t mean() const {
    uint64_t sum = oldSum_;
    uint32_t cnt = oldFinite_;
    for (int i = 0; i < n_; i++) {
      if (e_[i].del) continue;
      uint32_t eff = effectiveMs(e_[i].ms, e_[i].pen);
      if (eff != DNF_TIME) { sum += eff; cnt++; }
    }
    return cnt ? (uint32_t)((sum + cnt / 2) / cnt) : NO_TIME;
  }
  uint32_t average(uint8_t n) const {
    uint32_t w[100];
    uint8_t have = 0;
    for (int i = n_ - 1; i >= 0 && have < n; i--) if (!e_[i].del) w[have++] = time(i);
    if (have < n) return NO_TIME;
    for (uint8_t i = 1; i < n; i++) {
      uint32_t v = w[i];
      int j = i - 1;
      while (j >= 0 && w[j] > v) { w[j + 1] = w[j]; j--; }
      w[j + 1] = v;
    }
    uint8_t cut = (n + 19) / 20;
    if (w[n - cut - 1] == DNF_TIME) return DNF_TIME;  // quá nhiều DNF, bỏ lượt chậm nhất vẫn còn
    uint64_t sum = 0;
    for (uint8_t i = cut; i < n - cut; i++) sum += w[i];
    uint32_t k = 10u * (n - 2 * cut);         // làm tròn tới phần trăm giây, giống web
    return (uint32_t)((sum + k / 2) / k) * 10;
  }

 private:
  uint32_t time(int i) const { return penalized(e_[i].ms, e_[i].pen); }
  struct E { uint32_t seq, ms; bool del; uint8_t pen; };
  E e_[CAP];
  int n_ = 0;
  uint32_t oldBest_ = NO_TIME, dropped_ = 0, oldFinite_ = 0;
  uint64_t oldSum_ = 0;
};
