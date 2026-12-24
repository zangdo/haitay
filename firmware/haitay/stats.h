// Thống kê trong một session. Ao kiểu csTimer: bỏ ceil(5 % n) lượt ở mỗi đầu rồi lấy trung bình.
#pragma once
#include <stdint.h>
#include <string.h>

const uint32_t NO_TIME = 0xFFFFFFFFu;

class SessionStats {
 public:
  static const uint16_t CAP = 1000;  // giữ 1000 lượt gần nhất của session trong RAM

  void clear() { n_ = 0; oldBest_ = NO_TIME; dropped_ = 0; }
  void add(uint32_t seq, uint32_t ms) {
    if (n_ == CAP) {
      if (!e_[0].del) { dropped_++; if (e_[0].ms < oldBest_) oldBest_ = e_[0].ms; }
      memmove(e_, e_ + 1, sizeof(E) * (CAP - 1));
      n_--;
    }
    e_[n_++] = {seq, ms, false};
  }
  void setDeleted(uint32_t seq, bool del) {
    for (int i = n_ - 1; i >= 0; i--) if (e_[i].seq == seq) { e_[i].del = del; return; }
  }
  uint32_t count() const { uint32_t c = dropped_; for (int i = 0; i < n_; i++) c += !e_[i].del; return c; }
  bool empty() const { return n_ == 0 && dropped_ == 0; }
  uint32_t best() const {
    uint32_t b = oldBest_;
    for (int i = 0; i < n_; i++) if (!e_[i].del && e_[i].ms < b) b = e_[i].ms;
    return b;
  }
  uint32_t average(uint8_t n) const {
    uint32_t w[100];
    uint8_t have = 0;
    for (int i = n_ - 1; i >= 0 && have < n; i--) if (!e_[i].del) w[have++] = e_[i].ms;
    if (have < n) return NO_TIME;
    for (uint8_t i = 1; i < n; i++) {
      uint32_t v = w[i];
      int j = i - 1;
      while (j >= 0 && w[j] > v) { w[j + 1] = w[j]; j--; }
      w[j + 1] = v;
    }
    uint8_t cut = (n + 19) / 20;
    uint64_t sum = 0;
    for (uint8_t i = cut; i < n - cut; i++) sum += w[i];
    uint32_t k = 10u * (n - 2 * cut);         // làm tròn tới phần trăm giây, giống web
    return (uint32_t)((sum + k / 2) / k) * 10;
  }

 private:
  struct E { uint32_t seq, ms; bool del; };
  E e_[CAP];
  int n_ = 0;
  uint32_t oldBest_ = NO_TIME, dropped_ = 0;
};
