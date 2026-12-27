// Bản ghi 16 byte, little-endian, giữ nguyên định dạng của code/sim/haitay/proto.py:
//   seq u32 | time_ms u32 | ts u32 | session u8 | flags u8 | crc16 u16
// Bản ghi sửa (F_EDIT) dùng time_ms để trỏ tới seq của lượt bị sửa.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>

const uint8_t REC_SIZE = 16;
const uint8_t PEN_MASK = 0b11;        // 0 = OK, 1 = +2, 2 = DNF
const uint8_t PEN_OK = 0, PEN_PLUS2 = 1, PEN_DNF = 2;
const uint8_t F_TIME_UNSET = 1 << 2;  // ts = (boot_id << 20) | số giây từ lúc bật máy
const uint8_t F_DELETED = 1 << 3;
const uint8_t F_EDIT = 1 << 4;

struct Record {
  uint32_t seq, timeMs, ts;
  uint8_t session, flags;
};

inline uint16_t crc16(const uint8_t *d, size_t n) {  // CRC-16/CCITT-FALSE
  uint16_t crc = 0xFFFF;
  while (n--) {
    crc ^= (uint16_t)(*d++) << 8;
    for (int b = 0; b < 8; b++) crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
  }
  return crc;
}
inline void put32(uint8_t *p, uint32_t v) { for (int i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (8 * i)); }
inline uint32_t get32(const uint8_t *p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
inline void packRecord(uint8_t out[REC_SIZE], const Record &r) {
  put32(out, r.seq); put32(out + 4, r.timeMs); put32(out + 8, r.ts);
  out[12] = r.session; out[13] = r.flags;
  uint16_t c = crc16(out, 14);
  out[14] = c & 0xFF; out[15] = c >> 8;
}
inline bool unpackRecord(const uint8_t *in, Record &r) {
  r.seq = get32(in); r.timeMs = get32(in + 4); r.ts = get32(in + 8);
  r.session = in[12]; r.flags = in[13];
  return r.seq != 0 && r.seq != 0xFFFFFFFFu && crc16(in, 14) == (uint16_t)(in[14] | (in[15] << 8));
}
