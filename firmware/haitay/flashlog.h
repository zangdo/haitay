// Nhật ký lượt giải trong flash, chỉ ghi thêm, chịu được rút điện giữa chừng.
//
// Bản ghi seq n luôn nằm ở ô (n - 1) % slots. Flash chỉ xóa được cả khối 4 KB (256 ô), và chỉ
// xóa khi mọi bản ghi trong khối có seq <= lastAck, tức cloud đã lưu.
// Rút điện giữa lúc ghi để lại một ô dở: flash không ghi đè được ô đó, nên seq kế tiếp nhảy qua nó.
// Vì vậy dãy seq có thể có lỗ, và phía app không được đòi seq liên tục.
#pragma once
#include "record.h"

struct FlashDev {  // phần cứng cài đặt trong haitay.ino, bộ kiểm thử cài bằng RAM
  virtual bool read(uint32_t addr, void *buf, uint32_t n) = 0;
  virtual bool write(uint32_t addr, const void *buf, uint32_t n) = 0;
  virtual bool erase(uint32_t addr) = 0;  // một khối SECTOR byte
  virtual ~FlashDev() {}
};

class FlashLog {
 public:
  static const uint32_t SECTOR = 4096, PER_SECTOR = SECTOR / REC_SIZE;
  uint32_t head = 0;     // seq lớn nhất đã dùng
  uint32_t lastAck = 0;  // mọi seq <= lastAck đã nằm trên cloud

  void begin(FlashDev *dev, uint32_t bytes, uint32_t ack) {
    dev_ = dev;
    slots_ = bytes / REC_SIZE;
    lastAck = ack;
    head = ack;
    uint8_t buf[256];
    for (uint32_t s = 0; s < slots_; s += sizeof buf / REC_SIZE) {
      if (!dev_->read(s * REC_SIZE, buf, sizeof buf)) continue;
      for (uint32_t i = 0; i < sizeof buf / REC_SIZE; i++) {
        Record r;
        if (unpackRecord(buf + i * REC_SIZE, r) && (r.seq - 1) % slots_ == s + i && r.seq > head) head = r.seq;
      }
    }
    skipTorn();
  }

  uint32_t slots() const { return slots_; }

  bool get(uint32_t seq, Record &r, uint8_t *raw = nullptr) const {
    uint8_t b[REC_SIZE];
    if (seq == 0 || !dev_->read(slotAddr(seq), b, REC_SIZE)) return false;
    if (!unpackRecord(b, r) || r.seq != seq) return false;
    if (raw) memcpy(raw, b, REC_SIZE);
    return true;
  }

  // Ghi một bản ghi mới. Trả về seq, hoặc 0 khi đầy (toàn bản ghi chưa lên cloud) hay flash lỗi.
  uint32_t append(uint32_t timeMs, uint32_t ts, uint8_t session, uint8_t flags) {
    for (int tries = 0; tries < 3; tries++) {
      uint32_t seq = head + 1;
      if (!blank(seq)) {
        if ((seq - 1) % PER_SECTOR != 0) { head = seq; continue; }  // ô hỏng giữa khối: nhảy qua
        if (!eraseFor(seq)) return 0;
      }
      Record r = {seq, timeMs, ts, session, flags}, back;
      uint8_t b[REC_SIZE];
      packRecord(b, r);
      bool ok = dev_->write(slotAddr(seq), b, REC_SIZE);
      head = seq;
      if (ok && get(seq, back)) return seq;  // đọc lại đúng thì mới tính là đã lưu
    }
    return 0;
  }

  // Còn ghi được không? Màn hình hỏi hàm này trước khi cho giữ tay.
  bool full() const {
    uint32_t seq = head + 1;
    return (seq - 1) % PER_SECTOR == 0 && !blank(seq) && !sectorFree(seq);
  }

  void ack(uint32_t seq) {
    if (seq > head) seq = head;
    if (seq > lastAck) lastAck = seq;
  }

  // Gọi lúc máy rảnh: xóa sẵn khối kế tiếp, để lúc dừng đồng hồ không phải chờ flash (70 đến 500 ms).
  bool maintain() {
    uint32_t next = head + 1 + (PER_SECTOR - head % PER_SECTOR) % PER_SECTOR;  // seq đầu của khối kế
    if (blankSector(next) || !sectorFree(next)) return false;
    return dev_->erase(slotAddr(next));
  }

  // Xóa sạch mọi khối dữ liệu đã đồng bộ khi chuyển người dùng (UC4 / CMD_WIPE).
  // Từ chối nếu còn bản ghi chưa được cloud xác nhận (head > lastAck); giữ seq đơn điệu.
  bool wipeAcked() {
    if (head > lastAck) return false;
    uint32_t sectors = slots_ / PER_SECTOR;
    for (uint32_t s = 0; s < sectors; s++) {
      uint32_t first = s * PER_SECTOR + 1;
      if (!blankSector(first) && !dev_->erase(s * SECTOR)) return false;
    }
    return true;
  }

 private:
  FlashDev *dev_ = nullptr;
  uint32_t slots_ = 0;

  uint32_t slotAddr(uint32_t seq) const { return ((seq - 1) % slots_) * REC_SIZE; }

  bool blank(uint32_t seq) const {
    uint8_t b[REC_SIZE];
    if (!dev_->read(slotAddr(seq), b, REC_SIZE)) return false;
    for (uint8_t x : b) if (x != 0xFF) return false;
    return true;
  }
  bool blankSector(uint32_t first) const {
    uint8_t b[256];
    for (uint32_t a = 0; a < SECTOR; a += sizeof b) {
      if (!dev_->read(slotAddr(first) + a, b, sizeof b)) return false;
      for (uint8_t x : b) if (x != 0xFF) return false;
    }
    return true;
  }
  // Khối bắt đầu ở seq `first` chỉ được xóa khi không còn bản ghi nào chưa lên cloud.
  bool sectorFree(uint32_t first) const {
    for (uint32_t i = 0; i < PER_SECTOR; i++) {
      uint8_t b[REC_SIZE];
      Record r;
      if (!dev_->read(slotAddr(first + i), b, REC_SIZE)) return false;
      if (unpackRecord(b, r) && r.seq > lastAck) return false;
    }
    return true;
  }
  bool eraseFor(uint32_t seq) { return sectorFree(seq) && dev_->erase(slotAddr(seq)); }

  void skipTorn() {  // các ô dở ngay sau head, tính tới hết khối
    while (head % PER_SECTOR != 0 && !blank(head + 1)) head++;
  }
};
