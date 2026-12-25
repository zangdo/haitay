// Đồng hồ thời gian thực DS1307 hoặc DS3231, tự nhận loại nào đang cắm.
// Hai chip cùng địa chỉ I2C 0x68 và cùng cách xếp 7 thanh ghi giờ, chỉ khác chỗ báo "đã mất giờ".
#pragma once
#include <stdint.h>

enum RtcKind : uint8_t { RTC_NONE, RTC_KIND_DS1307, RTC_KIND_DS3231 };

// Bus cần có: bool read(reg, buf, n) và bool write(reg, buf, n); trả về false nếu chip không trả lời.
template <class Bus>
struct RtcChip {
  Bus &bus;
  RtcKind kind = RTC_NONE;
  explicit RtcChip(Bus &b) : bus(b) {}

  const char *name() const { return kind == RTC_KIND_DS1307 ? "DS1307" : kind == RTC_KIND_DS3231 ? "DS3231" : "khong"; }

  bool begin() {
    kind = RTC_NONE;
    uint8_t old, probe, back;
    if (!bus.read(0x12, &old, 1)) return false;
    probe = old ^ 0x2A;  // ô 0x12 ghi được trên DS1307 (RAM), còn trên DS3231 là nhiệt độ, chỉ đọc
    if (!bus.write(0x12, &probe, 1) || !bus.read(0x12, &back, 1)) return false;
    kind = back == probe ? RTC_KIND_DS1307 : RTC_KIND_DS3231;
    if (kind == RTC_KIND_DS1307) bus.write(0x12, &old, 1);
    return true;
  }

  // Đọc giờ UTC. Trả về false khi chip chưa được đặt giờ, đã mất giờ (hết pin) hoặc đọc ra số vô lý.
  bool get(uint32_t &unixUtc) {
    uint8_t r[7], st;
    if (kind == RTC_NONE || !bus.read(0x00, r, 7)) return false;
    if (kind == RTC_KIND_DS1307 && (r[0] & 0x80)) return false;                             // CH: đồng hồ đang dừng
    if (kind == RTC_KIND_DS3231 && (!bus.read(0x0F, &st, 1) || (st & 0x80))) return false;  // OSF: từng dừng
    if (r[2] & 0x40) return false;  // chế độ 12 giờ: không phải giờ do Haitay đặt
    int s = bcd(r[0]), mi = bcd(r[1]), h = bcd(r[2]), d = bcd(r[4]), mo = bcd(r[5] & 0x1F), y = bcd(r[6]);
    if (s < 0 || s > 59 || mi < 0 || mi > 59 || h < 0 || h > 23 || d < 1 || d > 31 || mo < 1 || mo > 12 || y < 26) return false;
    unixUtc = (uint32_t)(days(2000 + y, mo, d) * 86400L + h * 3600L + mi * 60 + s);
    return true;
  }

  // Đặt giờ rồi đọc lại cho chắc.
  bool set(uint32_t unixUtc) {
    if (kind == RTC_NONE) return false;
    uint32_t t = unixUtc % 86400, z = unixUtc / 86400 + 719468, era = z / 146097, doe = z - era * 146097;
    uint32_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365, doy = doe - (365 * yoe + yoe / 4 - yoe / 100), mp = (5 * doy + 2) / 153;
    uint32_t d = doy - (153 * mp + 2) / 5 + 1, mo = mp < 10 ? mp + 3 : mp - 9, y = yoe + era * 400 + (mo <= 2);
    if (y < 2026 || y > 2099) return false;
    uint8_t r[7] = {hex(t % 60), hex(t / 60 % 60), hex(t / 3600), (uint8_t)((unixUtc / 86400 + 4) % 7 + 1), hex(d), hex(mo), hex(y - 2000)};
    if (!bus.write(0x00, r, 7)) return false;
    if (kind == RTC_KIND_DS3231) {
      uint8_t ctl = 0x1C, st = 0;  // cho chạy bằng pin, xóa cờ mất giờ
      if (!bus.write(0x0E, &ctl, 1) || !bus.write(0x0F, &st, 1)) return false;
    }
    uint32_t back;
    return get(back) && back - unixUtc <= 2;
  }

 private:
  static int bcd(uint8_t v) { return (v & 15) > 9 || (v >> 4) > 9 ? -1 : (v >> 4) * 10 + (v & 15); }
  static uint8_t hex(uint32_t v) { return (uint8_t)(v / 10 << 4 | v % 10); }
  static long days(int y, int m, int d) {  // số ngày từ 1/1/1970
    y -= m <= 2;
    long era = y / 400, yoe = y - era * 400, doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    return era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  }
};
