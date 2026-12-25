// Lõi đo giờ: lọc tín hiệu pad, chống nảy có lùi mốc, máy trạng thái. Không đụng tới phần cứng.
#pragma once
#include <stdint.h>

// Đổi số đo cảm ứng thô thành chạm / không chạm.
// Trên ESP32 thường, số thô GIẢM khi có tay; trên ESP32-S3 thì TĂNG. `falling` chọn chiều.
class PadFilter {
 public:
  uint32_t base = 0, raw = 0;
  bool on = false;

  explicit PadFilter(bool falling) : falling_(falling) {}
  void reset() { base = 0; on = false; }

  // Tay làm số đo lệch khỏi nền bao nhiêu phần nghìn (dương = có tay)
  int32_t permille() const {
    if (!base) return 0;
    int64_t d = (int64_t)raw - base;
    return (int32_t)((falling_ ? -d : d) * 1000 / base);
  }

  // Gọi mỗi 1 ms. onPm: ngưỡng chạm. Ngưỡng nhả bằng nửa ngưỡng chạm, để tín hiệu không chập chờn.
  bool update(uint32_t v, uint16_t onPm) {
    raw = v;
    if (base == 0) { base = v; fine_ = (int64_t)v << 12; return on = false; }
    int32_t pm = permille();
    on = on ? pm > onPm / 2 : pm > onPm;
    if (!on) {
      // Nền trôi theo nhiệt độ, độ ẩm: bám chậm (khoảng 4 s) về phía có tay, nhanh (0,1 s) về phía kia.
      int64_t d = ((int64_t)v << 12) - fine_;
      bool towardTouch = falling_ ? d < 0 : d > 0;
      fine_ += towardTouch ? d / 4096 : d / 128;
      base = (uint32_t)(fine_ >> 12);
    }
    return on;
  }

 private:
  bool falling_;
  int64_t fine_ = 0;
};

// Nhịp đo pad. Thanh ghi cảm ứng là bộ đếm đang chạy: đọc giữa chừng thì ra số dở dang, nhìn như có tay chạm.
// Vì vậy mỗi nhịp 1 ms chỉ đọc khi lần đo trước đã xong, đọc rồi mới cho đo lần kế.
class MeasurePacer {
 public:
  enum Step : uint8_t { WAIT, READ_AND_START, RESTART };
  Step tick(int64_t us, bool done) {
    int64_t age = us - started_;
    if (age < MIN_US) return WAIT;  // nhịp bù tới sát nhau: cờ "đo xong" có thể còn là của lần trước
    if (done) { started_ = us; return READ_AND_START; }
    if (age > STUCK_US) { started_ = us; return RESTART; }
    return WAIT;
  }

 private:
  static const int64_t MIN_US = 500, STUCK_US = 20000;
  int64_t started_ = 0;
};

enum State : uint8_t { IDLE, ARMING, READY, RUNNING, STOPPED };

class TimingCore {
 public:
  static const int64_t FALSE_START_US = 200000;  // kỷ lục nhanh nhất của mọi loại Rubik cũng trên 0,3 giây
  State state = IDLE;
  uint32_t solveMs = 0;
  int64_t startUs = 0, stopUs = 0;

  TimingCore(uint32_t armMs, uint8_t debounce) : armUs_((int64_t)armMs * 1000), deb_(debounce) {}

  bool padOn(uint8_t p) const { return pad_[p].stable; }
  void toIdle() { state = IDLE; needRelease_ = pad_[0].stable || pad_[1].stable; }

  // Nạp một mẫu 1 ms. Trả về true đúng ở mẫu mà một lượt giải vừa kết thúc.
  bool feed(bool left, bool right, int64_t us, bool allowArm) {
    bool raw[2] = {left, right}, confOn = false, confOff = false;
    int64_t onUs = 0, offUs = 0;
    for (int p = 0; p < 2; p++) {
      Pad &d = pad_[p];
      if (raw[p] != d.cand) { d.cand = raw[p]; d.run = 1; d.edgeUs = us; }
      else if (d.run < 255) d.run++;
      if (d.cand != d.stable && d.run >= deb_) {
        d.stable = d.cand;  // công nhận trễ vài ms, nhưng mốc giờ lấy từ mẫu đầu tiên
        if (d.stable) { if (!confOn || d.edgeUs > onUs) onUs = d.edgeUs; confOn = true; }
        else { if (!confOff || d.edgeUs > offUs) offUs = d.edgeUs; confOff = true; }
      }
    }
    bool both = pad_[0].stable && pad_[1].stable;
    if (!both) needRelease_ = false;
    switch (state) {
      case IDLE:
      case STOPPED:
        if (both && !needRelease_ && allowArm) { armSince_ = confOn ? onUs : us; state = ARMING; }
        break;
      case ARMING:
        if (!both) state = IDLE;
        else if (us - armSince_ >= armUs_) state = READY;
        break;
      case READY:
        if (!both) { startUs = confOff ? offUs : us; state = RUNNING; }  // nhấc một tay là chạy
        break;
      case RUNNING:
        if (both) {  // tay thứ hai chạm là dừng
          stopUs = confOn ? onUs : us;
          if (stopUs - startUs < FALSE_START_US) { state = READY; break; }  // tay nảy lúc nhấc, không phải một lượt giải
          solveMs = (uint32_t)((stopUs - startUs + 500) / 1000);
          state = STOPPED;
          needRelease_ = true;  // phải nhấc tay ra rồi mới vào lượt mới
          return true;
        }
        break;
    }
    return false;
  }

 private:
  struct Pad { bool stable = false, cand = false; uint8_t run = 255; int64_t edgeUs = 0; } pad_[2];
  int64_t armUs_, armSince_ = 0;
  uint8_t deb_;
  bool needRelease_ = false;
};
