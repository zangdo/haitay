// Hỏi màn ILI9341 xem có đó không, và tìm xem bốn dây CS, DC, SDA, SCK đang cắm ở chân nào của ESP32.
// Chỉ làm được với màn có dây SDA hai chiều (như màn trên bo STM32F429I-DISC1). Màn đỏ 2,2" tách riêng dây đọc
// nên không bao giờ trả lời ở đây; khi đó máy dùng sơ đồ chân mặc định.
// Cách hỏi: ghi hai giá trị khác nhau vào thanh ghi kiểu điểm ảnh (3Ah) rồi đọc lại (0Ch). Khớp cả hai mới tính.
#pragma once
#include <stdint.h>

struct TftPins { uint8_t cs, dc, sda, sck; };

// Io cần có: out(pin), in(pin), set(pin, mức), get(pin), wait()
template <class Io> class TftProbe {
 public:
  explicit TftProbe(Io &io) : io_(io) {}

  void write(const TftPins &p, uint8_t cmd, uint8_t data) {
    begin(p);
    io_.set(p.dc, 0); byte(p, cmd);
    io_.set(p.dc, 1); byte(p, data);
    io_.set(p.cs, 1);
  }
  // 16 bit sau lệnh đọc. Màn trả lời ngay từ bit đầu, vài loại chậm một nhịp.
  uint16_t read(const TftPins &p, uint8_t cmd) {
    begin(p);
    io_.set(p.dc, 0); byte(p, cmd);
    io_.in(p.sda);  // nhả dây trước khi SCK xuống, vì lúc đó màn bắt đầu lái dây
    io_.set(p.dc, 1);
    uint16_t v = 0;
    for (int i = 0; i < 16; i++) {
      io_.set(p.sck, 0); io_.wait();
      v = (uint16_t)(v << 1 | (io_.get(p.sda) ? 1 : 0));
      io_.set(p.sck, 1); io_.wait();
    }
    io_.set(p.cs, 1); io_.wait();
    io_.set(p.sck, 0);
    io_.out(p.sda);
    return v;
  }
  bool answers(const TftPins &p) {
    write(p, 0x3A, 0x66);
    uint16_t a = read(p, 0x0C);
    write(p, 0x3A, 0x55);
    uint16_t b = read(p, 0x0C);
    return (uint8_t)(a >> 8) == 0x66 && (uint8_t)(b >> 8) == 0x55 ? (shift_ = 8, true)
         : (uint8_t)(a >> 7) == 0x66 && (uint8_t)(b >> 7) == 0x55 ? (shift_ = 7, true) : false;
  }
  uint8_t value(const TftPins &p, uint8_t cmd) { return (uint8_t)(read(p, cmd) >> shift_); }  // gọi sau khi answers() đã đúng

  // Thử `p` trước, không được thì thử mọi cách cắm bốn dây vào n chân ứng viên. Trả về false và giữ nguyên p nếu không thấy.
  bool find(TftPins &p, const uint8_t *pins, int n) {
    idle(pins, n);
    if (answers(p)) return true;
    idle(pins, n);
    for (int a = 0; a < n; a++) for (int b = 0; b < n; b++) for (int c = 0; c < n; c++) for (int d = 0; d < n; d++) {
      if (a == b || a == c || a == d || b == c || b == d || c == d) continue;
      TftPins t = {pins[a], pins[b], pins[c], pins[d]};
      bool yes = answers(t);
      if (!yes) for (uint8_t q : {t.cs, t.dc, t.sda, t.sck}) io_.in(q);
      if (yes) { p = t; return true; }
    }
    return false;
  }

 private:
  Io &io_;
  uint8_t shift_ = 8;
  void idle(const uint8_t *pins, int n) { for (int i = 0; i < n; i++) io_.in(pins[i]); }
  void begin(const TftPins &p) {
    io_.set(p.cs, 1); io_.set(p.sck, 0);
    io_.out(p.cs); io_.out(p.sck); io_.out(p.dc); io_.out(p.sda);
    io_.wait();
    io_.set(p.cs, 0); io_.wait();
  }
  void byte(const TftPins &p, uint8_t v) {
    for (int i = 7; i >= 0; i--) {
      io_.set(p.sck, 0); io_.set(p.sda, v >> i & 1); io_.wait();
      io_.set(p.sck, 1); io_.wait();
    }
  }
};
