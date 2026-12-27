// Haitay: đồng hồ bấm giờ luyện Rubik. Firmware cho ESP32 DevKit V1 + TFT 2.2" ILI9341.
//
// Các file:  config.h    chân cắm, con số chỉnh được
//            timing.h    lọc cảm ứng, chống nảy, máy trạng thái đo giờ
//            record.h    bản ghi 16 byte và CRC
//            flashlog.h  nhật ký trong flash, chịu được rút điện
//            tftprobe.h  hỏi màn hình, tìm dây màn cắm ở chân nào
//            stats.h     Ao5, Ao12, Ao100 trong session
//            app.cpp     phần cứng: pad, màn hình, nút, đồng hồ, Bluetooth, USB
//
// Luồng: esp_timer lấy mẫu hai pad mỗi 1 ms, đóng dấu giờ rồi xếp vào hàng đợi. loop() lấy ra xử lý.
// Màn hình có vẽ chậm thì mẫu chỉ chờ trong hàng đợi, mốc giờ không bị ảnh hưởng.
#include <Arduino.h>

#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <SPI.h>
#include <Wire.h>
#include <driver/touch_pad.h>
#include <esp_mac.h>
#include <esp_partition.h>
#include <esp_random.h>
#include <esp_timer.h>
#include <hal/touch_sensor_ll.h>
#include <sys/time.h>

#include "config.h"
#include "flashlog.h"
#include "rtc.h"
#include "stats.h"
#include "tftprobe.h"
#include "timing.h"

// ---------------------------------------------------------------- flash
struct PartitionDev : FlashDev {
  const esp_partition_t *p = nullptr;
  bool read(uint32_t a, void *b, uint32_t n) override { return esp_partition_read(p, a, b, n) == ESP_OK; }
  bool write(uint32_t a, const void *b, uint32_t n) override { return esp_partition_write(p, a, b, n) == ESP_OK; }
  bool erase(uint32_t a) override { return esp_partition_erase_range(p, a, FlashLog::SECTOR) == ESP_OK; }
} flashDev;
FlashLog solveLog;
Preferences prefs;

// ---------------------------------------------------------------- trạng thái chung
TimingCore core(ARM_MS, DEBOUNCE);
SessionStats stats;
String deviceId;
uint16_t bootId = 0, padThreshold = PAD_ON_PERMILLE;
uint8_t session = 1;
uint32_t sessionStart = 0;     // giờ của lượt đầu session, 0 = chưa có lượt nào hoặc chưa biết giờ
uint32_t unsentSolves = 0;
uint32_t lastSeq = 0, lastMs = NO_TIME;
uint8_t lastPen = PEN_OK;
bool lastDropped = false, saveFailed = false;
uint32_t messageUntil = 0;
char message[24] = "";

void say(const char *text, uint32_t ms = 2500) {
  strlcpy(message, text, sizeof message);
  messageUntil = millis() + ms;
}

// ---------------------------------------------------------------- giờ
struct WireBus {  // đọc ghi thanh ghi của chip đồng hồ qua I2C 100 kHz
  bool read(uint8_t reg, uint8_t *b, uint8_t n) {
    Wire.beginTransmission(0x68);
    Wire.write(reg);
    if (Wire.endTransmission() || Wire.requestFrom((uint8_t)0x68, n) != n) return false;
    for (uint8_t i = 0; i < n; i++) b[i] = Wire.read();
    return true;
  }
  bool write(uint8_t reg, const uint8_t *b, uint8_t n) {
    Wire.beginTransmission(0x68);
    Wire.write(reg);
    Wire.write(b, n);
    return Wire.endTransmission() == 0;
  }
} wireBus;
RtcChip<WireBus> rtc(wireBus);
bool timeSet = false;

uint32_t uptimeS() { return (uint32_t)(esp_timer_get_time() / 1000000); }
uint32_t nowUnix() { return timeSet ? (uint32_t)time(nullptr) : 0; }

void setClock(uint32_t unixUtc, bool alsoRtc) {
  timeval tv = {(time_t)unixUtc, 0};
  settimeofday(&tv, nullptr);
  timeSet = true;
  if (alsoRtc && (rtc.kind != RTC_NONE || rtc.begin()))
    Serial.printf("# %s %s\n", rtc.name(), rtc.set(unixUtc) ? "da dat gio" : "KHONG dat duoc gio, xem lai day va pin");
}

// Giờ đóng dấu cho bản ghi. Chưa biết giờ thì ghi "lần bật thứ mấy, giây thứ mấy" để web quy đổi sau.
uint32_t stamp(uint8_t &flags) {
  if (timeSet) return nowUnix();
  flags |= F_TIME_UNSET;
  return ((uint32_t)(bootId & 0xFFF) << 20) | (uptimeS() & 0xFFFFF);
}

// ---------------------------------------------------------------- lấy mẫu pad
// Không dùng touchRead() của Arduino: trên ESP32 thường nó quét khoảng 30 ms một lần rồi lọc thêm 10 ms,
// quá chậm để bấm giờ. Ở đây cứ mỗi 1 ms: đọc kết quả lần đo vừa xong của cả hai pad, rồi ra lệnh đo lần kế.
// Một lần đo mất khoảng 0,8 ms nên luôn kịp xong trước nhịp sau.
#if !CONFIG_IDF_TARGET_ESP32
#error "Ban nay viet cho ESP32 thuong (WROOM-32). Trong Arduino IDE chon bo: DOIT ESP32 DEVKIT V1"
#endif
PadFilter padL(true), padR(true);
touch_pad_t chL, chR;

void padInit() {
  chL = (touch_pad_t)digitalPinToTouchChannel(PIN_PAD_L);
  chR = (touch_pad_t)digitalPinToTouchChannel(PIN_PAD_R);
  touch_pad_init();
  touch_pad_set_voltage(TOUCH_HVOLT_2V7, TOUCH_LVOLT_0V5, TOUCH_HVOLT_ATTEN_1V);
  touch_pad_set_measurement_clock_cycles(0x1800);  // 6144 nhịp 8 MHz: khoảng 0,75 ms, hai pad đo cùng lúc
  touch_pad_config(chL, 0);
  touch_pad_config(chR, 0);
  // Driver để sẵn chế độ đo theo lệnh, và gỡ pad khỏi danh sách đo sau khi khai báo, nên phải thêm lại
  uint16_t both = (1 << chL) | (1 << chR);
  touch_pad_set_group_mask(both, both, both);
  touch_ll_start_sw_meas();
}

struct Sample { int64_t us; bool l, r; };
const uint16_t QSIZE = 1024;                    // chứa được 1 giây, dài hơn lần xóa flash lâu nhất
Sample queue_[QSIZE];
volatile uint32_t qHead = 0, qTail = 0, qDrops = 0;
volatile bool recalL = false, recalR = false;

void sampleCb(void *) {
  int64_t us = esp_timer_get_time();
  if (recalL) { padL.reset(); recalL = false; }
  if (recalR) { padR.reset(); recalR = false; }
  static MeasurePacer pacer;
  uint32_t vl = 0, vr = 0;
  MeasurePacer::Step step = pacer.tick(us, touch_ll_meas_is_done());
  if (step == MeasurePacer::READ_AND_START) { vl = touch_ll_read_raw_data(chL); vr = touch_ll_read_raw_data(chR); }
  if (step != MeasurePacer::WAIT) touch_ll_start_sw_meas();
  // Số 0 là nhịp này chưa có kết quả mới: giữ trạng thái cũ
  bool l = vl ? padL.update(vl, padThreshold) : padL.on, r = vr ? padR.update(vr, padThreshold) : padR.on;
  uint32_t h = qHead, t = __atomic_load_n(&qTail, __ATOMIC_ACQUIRE);
  if (h - t >= QSIZE) { qDrops = qDrops + 1; return; }
  queue_[h % QSIZE] = {us, l, r};
  __atomic_store_n(&qHead, h + 1, __ATOMIC_RELEASE);
}

// ---------------------------------------------------------------- session và lượt giải
void loadSession() {  // dựng lại session đang dở sau khi bật máy
  stats.clear();
  unsentSolves = 0;
  sessionStart = 0;
  Record r;
  for (uint32_t s = solveLog.lastAck + 1; s <= solveLog.head; s++) {
    if (!solveLog.get(s, r)) continue;
    if (r.flags & F_EDIT) { stats.setState(r.timeMs, r.flags & PEN_MASK, r.flags & F_DELETED); continue; }
    unsentSolves++;
    if (r.session != session) continue;
    if (stats.count() == 0 && !sessionStart && !(r.flags & F_TIME_UNSET)) sessionStart = r.ts;
    stats.add(s, r.timeMs, r.flags & PEN_MASK);
  }
}

void newSession(bool force) {
  if (!force && !stats.empty()) force = true;
  if (!force) { say("Session dang trong"); return; }  // không tạo session rỗng
  session = session % 255 + 1;
  prefs.putUChar("session", session);
  stats.clear();
  sessionStart = 0;
  lastSeq = 0;
  lastMs = NO_TIME;
  lastPen = PEN_OK;
  lastDropped = false;
  core.toIdle();
}

void saveSolve(uint32_t ms) {
  uint8_t flags = 0;
  uint32_t ts = stamp(flags), seq = solveLog.append(ms, ts, session, flags);
  lastMs = ms;
  lastPen = PEN_OK;
  lastDropped = false;
  lastSeq = seq;
  saveFailed = seq == 0;
  if (!seq) return;
  if (stats.empty() && timeSet) sessionStart = ts;
  stats.add(seq, ms, PEN_OK);
  unsentSolves++;
  Serial.printf("# solve seq=%lu ms=%lu session=%u\n", (unsigned long)seq, (unsigned long)ms, session);
}

// Xoay trạng thái lượt vừa giải: OK -> +2 -> DNF -> Bỏ lượt -> OK (khớp nút SELECT của Wokwi).
void cycleLastStatus() {
  if ((core.state != STOPPED && core.state != IDLE) || !lastSeq) return;
  uint8_t nextPen = lastPen;
  bool nextDrop = lastDropped;
  if (lastDropped) { nextDrop = false; nextPen = PEN_OK; }
  else if (lastPen == PEN_OK) nextPen = PEN_PLUS2;
  else if (lastPen == PEN_PLUS2) nextPen = PEN_DNF;
  else { nextDrop = true; nextPen = PEN_OK; }
  uint8_t flags = F_EDIT | (nextPen & PEN_MASK) | (nextDrop ? F_DELETED : 0);
  uint32_t ts = stamp(flags);
  if (!solveLog.append(lastSeq, ts, session, flags)) { say("Loi ghi flash"); return; }
  lastPen = nextPen;
  lastDropped = nextDrop;
  stats.setState(lastSeq, lastPen, lastDropped);
}

void editSeq(uint32_t targetSeq, uint8_t pen, bool del) {
  if (!targetSeq || targetSeq > solveLog.head) { Serial.println("# seq khong hop le"); return; }
  uint8_t flags = F_EDIT | (pen & PEN_MASK) | (del ? F_DELETED : 0);
  uint32_t ts = stamp(flags);
  if (!solveLog.append(targetSeq, ts, session, flags)) { Serial.println("# loi ghi flash"); return; }
  if (targetSeq == lastSeq) { lastPen = pen & PEN_MASK; lastDropped = del; }
  stats.setState(targetSeq, pen & PEN_MASK, del);
  Serial.printf("# edited seq=%lu pen=%u del=%u\n", (unsigned long)targetSeq, pen & PEN_MASK, del ? 1 : 0);
}

// ---------------------------------------------------------------- giao thức đồng bộ (chung cho Bluetooth và USB)
// Info (JSON) -> TIME -> SYNC -> các bản ghi -> END(seq cuối, số bản ghi) -> ACK(seq cuối) [-> WIPE]
// Chỉ ACK mới cho phép xóa, và web chỉ gửi ACK sau khi cloud đã lưu xong.
enum Cmd : uint8_t { CMD_SYNC = 1, CMD_ACK = 2, CMD_SET_TIME = 3, CMD_WIPE = 4 };
enum Via : uint8_t { VIA_NONE, VIA_BLE, VIA_USB };
struct { Via via = VIA_NONE; uint32_t next = 0, last = 0, count = 0; } tx;
QueueHandle_t cmdQueue;
struct CmdMsg { uint8_t op; uint32_t arg; Via via; };

bool syncMode = false;
uint32_t syncSince = 0, ackExitAt = 0;
volatile bool bleConnected = false, exitSyncOnDrop = false;
volatile uint16_t bleMtu = 23;
NimBLECharacteristic *chInfo = nullptr, *chLog = nullptr;
bool bleReady = false;
void stopSync();

String infoJson() {
  char b[176];
  snprintf(b, sizeof b, "{\"id\":\"%s\",\"fw\":\"%s\",\"boot\":%u,\"up\":%lu,\"n\":%lu,\"rtc\":\"%s\",\"t\":%lu}", deviceId.c_str(), FW_VERSION, bootId & 0xFFF, (unsigned long)uptimeS(), (unsigned long)unsentSolves, rtc.name(), (unsigned long)nowUnix());
  return b;
}

#define UUID_HT(n) "4a17a100-7e1d-4c0b-9b52-00000000000" n
struct InfoCb : NimBLECharacteristicCallbacks {
  void onRead(NimBLECharacteristic *c, NimBLEConnInfo &) override { c->setValue(std::string(infoJson().c_str())); }
} infoCb;
struct CtrlCb : NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo &) override {
    NimBLEAttValue v = c->getValue();
    if (v.size() != 5) return;
    CmdMsg m = {v.data()[0], get32(v.data() + 1), VIA_BLE};
    xQueueSend(cmdQueue, &m, 0);  // loop() mới là nơi xử lý, để không đụng flash từ hai luồng
  }
} ctrlCb;
struct ServerCb : NimBLEServerCallbacks {
  void onConnect(NimBLEServer *, NimBLEConnInfo &) override { bleConnected = true; Serial.println("# bluetooth da ket noi"); }
  void onMTUChange(uint16_t mtu, NimBLEConnInfo &) override { bleMtu = mtu; }
  void onDisconnect(NimBLEServer *, NimBLEConnInfo &, int) override {
    bleConnected = false;
    Serial.println("# bluetooth ngat");
    bleMtu = 23;
    if (ackExitAt) { exitSyncOnDrop = true; return; }
    if (syncMode) NimBLEDevice::startAdvertising();
  }
} serverCb;

void startBle() {
  NimBLEDevice::init(deviceId.c_str());
  NimBLEDevice::setMTU(247);
  NimBLEServer *srv = NimBLEDevice::createServer();
  srv->setCallbacks(&serverCb, false);
  NimBLEService *svc = srv->createService(UUID_HT("0"));
  chInfo = svc->createCharacteristic(UUID_HT("1"), NIMBLE_PROPERTY::READ);
  chInfo->setCallbacks(&infoCb);
  chLog = svc->createCharacteristic(UUID_HT("3"), NIMBLE_PROPERTY::NOTIFY);
  svc->createCharacteristic(UUID_HT("4"), NIMBLE_PROPERTY::WRITE)->setCallbacks(&ctrlCb);
  srv->start();
  NimBLEAdvertising *ad = NimBLEDevice::getAdvertising();
  ad->addServiceUUID(UUID_HT("0"));
  ad->enableScanResponse(true);
  ad->setName(deviceId.c_str());
  bleReady = true;
}

void startSync() {
  if (!bleReady) startBle();
  NimBLEDevice::startAdvertising();
  syncMode = true;
  ackExitAt = 0;
  exitSyncOnDrop = false;
  syncSince = millis();
  core.toIdle();
  Serial.printf("# bluetooth mo, ten %s\n", deviceId.c_str());
}
void stopSync() {
  syncMode = false;
  ackExitAt = 0;
  exitSyncOnDrop = false;
  if (tx.via == VIA_BLE) tx.via = VIA_NONE;
  if (!bleReady) return;
  NimBLEDevice::stopAdvertising();
  for (uint16_t h : NimBLEDevice::getServer()->getPeerDevices()) NimBLEDevice::getServer()->disconnect(h);
}

void applyAck(uint32_t seq, Via via) {
  uint32_t before = unsentSolves, oldAck = solveLog.lastAck;
  solveLog.ack(seq);
  prefs.putUInt("ack", solveLog.lastAck);
  if (via == VIA_USB) Serial.printf("ACKED %lu\n", (unsigned long)solveLog.lastAck);
  if (solveLog.lastAck == oldAck) return;
  newSession(true);  // phần đã lên cloud coi như xong, giải tiếp là session mới
  loadSession();
  char t[24];
  snprintf(t, sizeof t, "Da gui %lu luot", (unsigned long)(before - unsentSolves));
  say(t, 5000);
}

void applyWipe(Via via) {
  bool ok = solveLog.wipeAcked();
  if (ok) {
    prefs.putUInt("ack", solveLog.lastAck);
    newSession(true);
    loadSession();
    say("Da xoa may", 4000);
  }
  if (via == VIA_USB) Serial.println(ok ? "WIPED" : "WIPE_REFUSED");
  else if (bleConnected && chLog) { uint8_t f[2] = {0x12, (uint8_t)(ok ? 1 : 0)}; chLog->notify(f, 2); }
}

void runCommand(const CmdMsg &m) {
  syncSince = millis();
  switch (m.op) {
    case CMD_SYNC:
      tx.via = m.via; tx.next = solveLog.lastAck + 1; tx.last = solveLog.head; tx.count = 0;
      break;
    case CMD_ACK: applyAck(m.arg, m.via); break;
    case CMD_SET_TIME:
      if (m.arg > 1700000000u) setClock(m.arg, true);
      break;
    case CMD_WIPE: applyWipe(m.via); break;
  }
}

// Gửi vài khung mỗi vòng loop, để màn hình và cảm ứng không bị đứng
void pumpTx() {
  for (int burst = 0; burst < 4 && tx.via != VIA_NONE; burst++) {
    uint8_t f[2 + 15 * REC_SIZE], n = 0;
    uint32_t s = tx.next;
    uint8_t per = tx.via == VIA_USB ? 8 : min(15, max(1, (bleMtu - 5) / REC_SIZE));
    Record r;
    for (; s <= tx.last && n < per; s++) if (solveLog.get(s, r, f + 2 + n * REC_SIZE)) n++;  // seq hỏng thì bỏ qua
    if (tx.via == VIA_USB) {
      for (uint8_t i = 0; i < n; i++) {
        char line[2 * REC_SIZE + 1];
        for (uint8_t k = 0; k < REC_SIZE; k++) sprintf(line + 2 * k, "%02x", f[2 + i * REC_SIZE + k]);
        Serial.printf("REC %s\n", line);
      }
      tx.count += n; tx.next = s;
      if (s > tx.last) { Serial.printf("END %lu %lu\n", (unsigned long)tx.last, (unsigned long)tx.count); tx.via = VIA_NONE; }
      continue;
    }
    if (!bleConnected) { tx.via = VIA_NONE; return; }
    if (n) {
      f[0] = 0x10; f[1] = n;
      if (!chLog->notify(f, 2 + n * REC_SIZE)) return;  // hàng đợi Bluetooth đầy: vòng sau gửi lại đúng khung này
      tx.count += n; tx.next = s;
    } else {
      f[0] = 0x11; put32(f + 1, tx.last); put32(f + 5, tx.count);
      if (!chLog->notify(f, 9)) return;
      tx.via = VIA_NONE;
    }
  }
}

// ---------------------------------------------------------------- lệnh gõ qua cổng USB
bool rawStream = false;
char tftNote[72] = "";
void tftStart();
void clearScreen();
void wireTest();
void readSerial() {
  static char line[40];
  static uint8_t n = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n' && c != '\r') { if (n < sizeof line - 1) line[n++] = c; continue; }
    line[n] = 0;
    if (!n) continue;
    n = 0;
    uint32_t arg = strchr(line, ' ') ? strtoul(strchr(line, ' ') + 1, nullptr, 10) : 0;
    if (!strcmp(line, "INFO")) Serial.printf("INFO %s\n", infoJson().c_str());
    else if (!strcmp(line, "SYNC")) runCommand({CMD_SYNC, 0, VIA_USB});
    else if (!strncmp(line, "ACK ", 4)) runCommand({CMD_ACK, arg, VIA_USB});
    else if (!strncmp(line, "TIME ", 5)) runCommand({CMD_SET_TIME, arg, VIA_USB});
    else if (!strcmp(line, "WIPE")) runCommand({CMD_WIPE, 0, VIA_USB});
    else if (!strncmp(line, "EDIT ", 5)) {
      char modeStr[8] = "";
      unsigned long seqArg = 0;
      if (sscanf(line + 5, "%lu %7s", &seqArg, modeStr) == 2) {
        if (!strcmp(modeStr, "OK")) editSeq(seqArg, PEN_OK, false);
        else if (!strcmp(modeStr, "+2")) editSeq(seqArg, PEN_PLUS2, false);
        else if (!strcmp(modeStr, "DNF")) editSeq(seqArg, PEN_DNF, false);
        else if (!strcmp(modeStr, "DEL")) editSeq(seqArg, PEN_OK, true);
        else Serial.println("# EDIT <seq> <OK|+2|DNF|DEL>");
      } else Serial.println("# EDIT <seq> <OK|+2|DNF|DEL>");
    }
    else if (!strcmp(line, "RAW")) { rawStream = !rawStream; if (rawStream) Serial.printf("# man: %s\n", tftNote); }  // bật/tắt in số đo pad
    else if (!strcmp(line, "MAN")) { tftStart(); clearScreen(); }           // tìm và cài lại màn hình
    else if (!strcmp(line, "WIRE")) wireTest();                             // dò dây: đầu dây chạm GND là hiện tên chân
    else if (!strcmp(line, "CAL")) { recalL = true; recalR = true; }        // lấy lại mức nền, nhớ bỏ tay ra
    else if (!strncmp(line, "THR ", 4) && arg >= 5 && arg <= 800) {         // đổi ngưỡng chạm, nhớ cả sau khi tắt máy
      padThreshold = arg;
      prefs.putUShort("thr", padThreshold);
      Serial.printf("# nguong cham = %u phan nghin\n", padThreshold);
    } else Serial.println("# lenh: INFO SYNC ACK n TIME unix WIPE EDIT seq OK|+2|DNF|DEL RAW CAL THR n MAN WIRE");
  }
}

// ---------------------------------------------------------------- màn hình 240x320, dựng dọc
// Chân của màn chỉ biết chắc sau khi hỏi màn, nên đối tượng tft được dựng lúc khởi động chứ không dựng sẵn.
alignas(Adafruit_ILI9341) uint8_t tftMem[sizeof(Adafruit_ILI9341)];
Adafruit_ILI9341 &tft = *reinterpret_cast<Adafruit_ILI9341 *>(tftMem);
const uint8_t WIRE_PINS[8] = {PIN_TFT_CS, PIN_TFT_DC, PIN_TFT_MOSI, PIN_TFT_SCK, PIN_TFT_RST, 19, 4, 15};  // chân màn và các chân trống sát bên

struct GpioIo {
  void out(uint8_t p) { pinMode(p, OUTPUT); }
  void in(uint8_t p) { pinMode(p, INPUT_PULLUP); }
  void set(uint8_t p, int v) { gpio_set_level((gpio_num_t)p, v); }
  int get(uint8_t p) { return gpio_get_level((gpio_num_t)p); }
  void wait() { delayMicroseconds(1); }
};

void tftStart() {
  SPI.end();
  GpioIo io;
  TftProbe<GpioIo> probe(io);
  TftPins p = {(uint8_t)PIN_TFT_CS, (uint8_t)PIN_TFT_DC, (uint8_t)PIN_TFT_MOSI, (uint8_t)PIN_TFT_SCK};
  bool found = probe.find(p, WIRE_PINS, 8);
  // Màn có trả lời thì khởi động lại nó bằng lệnh. Không trả lời thì dùng sơ đồ mặc định và chân RESET.
  new (tftMem) Adafruit_ILI9341(p.cs, p.dc, found ? -1 : PIN_TFT_RST);
  uint32_t hz = TFT_HZ;
  uint8_t power = 0;
  for (; ; hz /= 4) {  // gửi xong đọc lại xem màn đã bật thật chưa; chưa thì gửi chậm hơn
    SPI.begin(p.sck, -1, p.sda, p.cs);
    tft.begin(hz);
    if (!found) break;
    SPI.end();
    power = probe.value(p, 0x0A);
    bool ok = probe.value(p, 0x0C) == 0x55 && (power & 0x14) == 0x14;  // đúng kiểu điểm ảnh, đã thức, đã bật hình
    SPI.begin(p.sck, -1, p.sda, p.cs);
    if (ok || hz < 1000000) break;
  }
  if (found) snprintf(tftNote, sizeof tftNote, "co CS=%u DC=%u SDI=%u SCK=%u kHz=%lu nguon=%02X", p.cs, p.dc, p.sda, p.sck, (unsigned long)(hz / 1000), power);
  else strlcpy(tftNote, "khong tra loi", sizeof tftNote);
  Serial.printf("# man: %s\n", tftNote);
  tft.setRotation(0);
  for (uint16_t c : {ILI9341_RED, ILI9341_GREEN, ILI9341_BLUE}) { tft.fillScreen(c); delay(150); }  // nháy ba màu để biết màn nhận được lệnh
  tft.setTextWrap(false);
}

// Dò dây không cần đồng hồ đo: các chân được kéo lên, đầu kia của dây chạm GND thì chân đó xuống thấp.
// Gõ dòng bất kỳ để thoát; máy tự khởi động lại.
void wireTest() {
  SPI.end();
  for (uint8_t p : WIRE_PINS) pinMode(p, INPUT_PULLUP);
  while (!Serial.available()) {
    unsigned low = 0;
    for (int t = 0; t < 50; t++) { for (int i = 0; i < 8; i++) if (digitalRead(WIRE_PINS[i]) == LOW) low |= 1u << i; delay(1); }
    Serial.printf("W:%u\n", low);
  }
  ESP.restart();
}
const uint16_t BLACK = ILI9341_BLACK, WHITE = ILI9341_WHITE, GREY = 0x8C71;

// Một dòng chữ nhớ nội dung cũ của nó: không đổi thì không vẽ, đổi thì đè chữ mới lên nên không nháy
struct Field {
  int16_t x, y;
  uint8_t size, width;  // width: số ký tự tối đa của dòng
  char prev[24];
  uint16_t prevColor;
};
Field fTop = {8, 10, 2, 19, "", 0}, fSub = {8, 32, 2, 19, "", 0}, fBig = {0, 76, 6, 6, "", 0};
Field fRow[5] = {{8, 158, 2, 19, "", 0}, {8, 186, 2, 19, "", 0}, {8, 214, 2, 19, "", 0}, {8, 242, 2, 19, "", 0}, {8, 290, 2, 19, "", 0}};

void clearScreen() {
  tft.fillScreen(BLACK);
  for (Field *f : {&fTop, &fSub, &fBig, &fRow[0], &fRow[1], &fRow[2], &fRow[3], &fRow[4]}) { f->prev[0] = 0; f->prevColor = 0; }
}
void draw(Field &f, const char *text, uint16_t color) {
  if (f.prevColor == color && !strcmp(f.prev, text)) return;
  char pad[24];
  uint8_t w = max((size_t)strlen(text), strlen(f.prev));
  snprintf(pad, sizeof pad, "%-*s", min<int>(w, 23), text);
  strlcpy(f.prev, text, sizeof f.prev);
  f.prevColor = color;
  tft.setTextSize(f.size);
  tft.setTextColor(color, BLACK);
  tft.setCursor(f.x, f.y);
  tft.print(pad);
}
void drawBig(const char *text, uint16_t color) {  // số to, canh giữa, tự nhỏ lại khi dài
  static uint8_t lastLen = 0;
  uint8_t len = strlen(text), size = len <= 5 ? 7 : len <= 6 ? 6 : len <= 7 ? 5 : 4;
  if (len != lastLen) { tft.fillRect(0, 70, 240, 66, BLACK); fBig.prev[0] = 0; fBig.prevColor = 0; lastLen = len; }
  fBig.size = size;
  fBig.x = (240 - len * 6 * size + size) / 2;
  fBig.y = 70 + (60 - 8 * size) / 2;
  draw(fBig, text, color);
}

void fmtMs(char *b, size_t n, uint32_t ms) {
  if (ms == NO_TIME) { strlcpy(b, "-", n); return; }
  if (ms == DNF_TIME) { strlcpy(b, "DNF", n); return; }
  uint32_t cs = ms / 10, s = cs / 100;
  if (s >= 3600) snprintf(b, n, "%lu:%02lu:%02lu", (unsigned long)(s / 3600), (unsigned long)(s / 60 % 60), (unsigned long)(s % 60));
  else if (s >= 60) snprintf(b, n, "%lu:%02lu.%02lu", (unsigned long)(s / 60), (unsigned long)(s % 60), (unsigned long)(cs % 100));
  else snprintf(b, n, "%lu.%02lu", (unsigned long)s, (unsigned long)(cs % 100));
}

void drawScreen() {
  static uint8_t lastPage = 255;
  uint8_t page = syncMode ? 2 : core.state == RUNNING ? 1 : 0;
  if (page != lastPage) { clearScreen(); lastPage = page; }
  char t[24], v[16];

  if (page == 1) {  // đang giải: chỉ hiện số cho đỡ rối mắt
    fmtMs(v, sizeof v, (uint32_t)((esp_timer_get_time() - core.startUs) / 1000));
    drawBig(v, WHITE);
    return;
  }
  if (page == 2) {
    draw(fTop, "Dong bo Bluetooth", ILI9341_CYAN);
    draw(fSub, deviceId.c_str(), GREY);
    draw(fRow[0], tx.via != VIA_NONE ? "Dang gui..." : bleConnected ? "Da ket noi" : "Dang cho web...", WHITE);
    snprintf(t, sizeof t, "Chua gui: %lu", (unsigned long)unsentSolves);
    draw(fRow[1], t, WHITE);
    draw(fRow[4], "Bam lai de thoat", GREY);
    return;
  }

  if (sessionStart || timeSet) {  // tên session là giờ bắt đầu
    time_t local = (time_t)(sessionStart ? sessionStart : nowUnix()) + TZ_OFFSET_S;
    tm d;
    gmtime_r(&local, &d);
    snprintf(t, sizeof t, "%02d/%02d %02d:%02d", d.tm_mday, d.tm_mon + 1, d.tm_hour, d.tm_min);
  } else strlcpy(t, "Chua co gio", sizeof t);
  draw(fTop, t, GREY);
  // Kết quả vừa xoay nằm yên trên màn hình cho tới khi sẵn sàng lượt mới: lúc đó số lượt mới tăng và số về 0.00
  bool ready = core.state == READY, arming = core.state == ARMING;
  snprintf(t, sizeof t, "Luot %lu", (unsigned long)stats.count() + (ready ? 1 : 0));
  draw(fSub, t, ready ? ILI9341_GREEN : GREY);

  bool full = solveLog.full();
  if (ready || lastMs == NO_TIME) fmtMs(v, sizeof v, 0);
  else if (lastPen == PEN_DNF && !lastDropped) strlcpy(v, "DNF", sizeof v);
  else if (lastPen == PEN_PLUS2 && !lastDropped) { fmtMs(v, sizeof v, lastMs + 2000); strlcat(v, "+", sizeof v); }
  else fmtMs(v, sizeof v, lastMs);
  drawBig(v, ready ? ILI9341_GREEN : arming ? ILI9341_YELLOW : saveFailed || lastDropped || lastPen == PEN_DNF ? ILI9341_RED : lastPen == PEN_PLUS2 ? ILI9341_YELLOW : core.state == STOPPED ? ILI9341_CYAN : WHITE);
  const struct { const char *name; uint32_t ms; } rows[3] = {{"Ao5  ", stats.average(5)}, {"Ao12 ", stats.average(12)}, {"Ao100", stats.average(100)}};
  for (int i = 0; i < 3; i++) {
    fmtMs(v, sizeof v, rows[i].ms);
    snprintf(t, sizeof t, "%s  %s", rows[i].name, v);
    draw(fRow[i], t, WHITE);
  }
  char vb[10], vm[10];
  fmtMs(vb, sizeof vb, stats.best());
  fmtMs(vm, sizeof vm, stats.mean());
  snprintf(t, sizeof t, "B %s M %s", vb, vm);
  draw(fRow[3], t, WHITE);
  if (ready) draw(fRow[4], "San sang, nhac tay", ILI9341_GREEN);
  else if (arming) draw(fRow[4], "Giu yen hai tay...", ILI9341_YELLOW);
  else if (full) draw(fRow[4], "CAN DONG BO", ILI9341_RED);
  else if (saveFailed) draw(fRow[4], "LUU LOI", ILI9341_RED);
  else if ((int32_t)(messageUntil - millis()) > 0) draw(fRow[4], message, ILI9341_CYAN);
  else if (lastDropped) draw(fRow[4], "Da bo luot nay", ILI9341_RED);
  else if (lastPen == PEN_PLUS2) draw(fRow[4], "Phat +2 giay", ILI9341_YELLOW);
  else if (lastPen == PEN_DNF) draw(fRow[4], "Danh dau DNF", ILI9341_RED);
  else { snprintf(t, sizeof t, "Chua gui: %lu", (unsigned long)unsentSolves); draw(fRow[4], t, GREY); }
}

// ---------------------------------------------------------------- nút bấm
struct Button {
  uint8_t pin;
  bool down;
  uint32_t since;
  bool pressed() {  // true đúng một lần cho mỗi lần nhấn
    bool d = digitalRead(pin) == LOW;
    if (d == down || millis() - since < 30) return false;
    down = d;
    since = millis();
    return d;
  }
} btnDiscard = {PIN_DISCARD, false, 0}, btnSession = {PIN_SESSION, false, 0}, btnSync = {PIN_SYNC, false, 0}, btnBoot = {PIN_BOOT, false, 0};

// ---------------------------------------------------------------- tự dò dây màn hình
// Giữ BOOT 3 giây để chạy. Đèn xanh chớp mỗi lần thử. Máy lần lượt giả sử 5 dây tín hiệu bị cắm lẫn nhau theo mọi cách
// (120 cách, đúng sơ đồ thử trước, rồi tới đổi chỗ 2 dây). Cách nào khớp thì màn hiện chữ, ghi rõ dây nào đang ở chân nào.
// Gửi bằng phần mềm nên chậm và chịu được dây xấu. Đang hiện chữ mà giữ BOOT thì đứng lại. Xong thì máy tự khởi động lại.
void screenTest() {
  const int8_t pins[5] = {PIN_TFT_CS, PIN_TFT_RST, PIN_TFT_DC, PIN_TFT_MOSI, PIN_TFT_SCK};
  const char *names[5] = {"CS", "RESET", "DC", "SDI", "SCK"};
  SPI.end();

  // Chân bị chập: kéo lên mà vẫn thấp là chập GND; kéo chân này xuống mà chân kia xuống theo là hai dây chập nhau
  for (int8_t p : pins) pinMode(p, INPUT_PULLUP);
  delay(5);
  bool low[5];
  for (int i = 0; i < 5; i++) {
    low[i] = !digitalRead(pins[i]);
    if (low[i]) Serial.printf("# day %s (D%d) chap GND\n", names[i], pins[i]);
  }
  for (int i = 0; i < 5; i++) {
    pinMode(pins[i], OUTPUT);
    digitalWrite(pins[i], LOW);
    delay(2);
    for (int j = i + 1; j < 5; j++)
      if (!low[i] && !low[j] && !digitalRead(pins[j])) Serial.printf("# day %s va %s chap nhau\n", names[i], names[j]);
    pinMode(pins[i], INPUT_PULLUP);
    delay(2);
  }

  int n = 0;
  for (int moved = 0; moved <= 5; moved++) {  // số dây lệch chỗ: 0, 2, 3, 4, 5
    for (int code = 0; code < 3125; code++) {
      int at[5], used = 0, off = 0, c = code;
      for (int i = 0; i < 5; i++) { at[i] = c % 5; c /= 5; used |= 1 << at[i]; off += at[i] != i; }
      if (used != 31 || off != moved) continue;
      n++;
      digitalWrite(PIN_LED, n & 1);
      Serial.printf("# thu %d/120: CS=D%d RESET=D%d DC=D%d SDI=D%d SCK=D%d\n", n, pins[at[0]], pins[at[1]], pins[at[2]], pins[at[3]], pins[at[4]]);
      Adafruit_ILI9341 t(pins[at[0]], pins[at[2]], pins[at[3]], pins[at[4]], pins[at[1]], -1);  // cs, dc, mosi, sclk, rst, miso
      t.begin();
      if (n == 1) for (uint16_t color : {ILI9341_RED, ILI9341_GREEN, ILI9341_BLUE}) { t.fillScreen(color); delay(700); }
      t.fillRect(0, 0, 240, 170, BLACK);
      t.setTextSize(2);
      t.setTextColor(WHITE);
      t.setCursor(8, 8);
      t.print(moved ? "DAY BI LAN CHO" : "DAY DUNG HET");
      for (int i = 0; i < 5; i++) {
        t.setCursor(8, 40 + i * 24);
        t.setTextColor(at[i] == i ? ILI9341_GREEN : ILI9341_RED);
        t.printf("%-5s dang o D%d", names[i], pins[at[i]]);
      }
      delay(900);
      while (digitalRead(PIN_BOOT) == LOW) delay(20);
    }
  }
  ESP.restart();
}

// ----------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  for (uint8_t p : {PIN_DISCARD, PIN_SESSION, PIN_SYNC, PIN_BOOT}) pinMode(p, INPUT_PULLUP);
  if (PIN_LED >= 0) pinMode(PIN_LED, OUTPUT);

  tftStart();
  clearScreen();

  prefs.begin("haitay");
  if (!prefs.isKey("id")) {
    // Mã máy gồm địa chỉ chip và một số ngẫu nhiên sinh lúc flash còn trắng. Nhờ vậy, nếu flash bị xóa sạch
    // và số thứ tự lượt chạy lại từ 1, cloud vẫn thấy đây là "máy mới" và không bỏ nhầm lượt mới.
    uint8_t mac[6];
    char id[16];
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(id, sizeof id, "HT-%02X%02X-%04X", mac[4], mac[5], (unsigned)(esp_random() & 0xFFFF));
    prefs.putString("id", id);
  }
  deviceId = prefs.getString("id");
  bootId = (prefs.getUShort("boot", 0) + 1) & 0xFFF;
  prefs.putUShort("boot", bootId);
  session = prefs.getUChar("session", 1);
  padThreshold = prefs.getUShort("thr", PAD_ON_PERMILLE);

  Wire.begin(PIN_SDA, PIN_SCL);
  uint32_t rtcNow;
  if (rtc.begin() && rtc.get(rtcNow)) setClock(rtcNow, false);  // không cắm đồng hồ thì bỏ qua, máy vẫn chạy

  flashDev.p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, (esp_partition_subtype_t)0x99, "solvelog");
  if (!flashDev.p) {
    drawBig("LOI", ILI9341_RED);
    draw(fRow[0], "Thieu phan vung", WHITE);
    Serial.println("# LOI: khong thay phan vung solvelog. File partitions.csv phai nam canh app.cpp");
    while (true) delay(1000);
  }
  solveLog.begin(&flashDev, flashDev.p->size, prefs.getUInt("ack", 0));
  loadSession();

  cmdQueue = xQueueCreate(8, sizeof(CmdMsg));
  padInit();
  delay(300);  // cảm ứng cần chút thời gian ổn định; lúc này chưa đặt tay lên pad
  esp_timer_create_args_t a = {};
  a.callback = sampleCb;
  a.name = "pads";
  esp_timer_handle_t h;
  esp_timer_create(&a, &h);
  esp_timer_start_periodic(h, 1000);
  Serial.printf("# haitay %s id=%s seq=%lu ack=%lu chua_gui=%lu rtc=%s gio=%s\n", FW_VERSION, deviceId.c_str(), (unsigned long)solveLog.head, (unsigned long)solveLog.lastAck, (unsigned long)unsentSolves, rtc.name(), timeSet ? "co" : "chua");
}

void loop() {
  // 1. Đo giờ: xử lý hết các mẫu đang chờ
  bool allowArm = !syncMode && !solveLog.full() && tx.via == VIA_NONE;
  uint32_t head = __atomic_load_n(&qHead, __ATOMIC_ACQUIRE);
  while (qTail != head) {
    Sample s = queue_[qTail % QSIZE];
    __atomic_store_n(&qTail, qTail + 1, __ATOMIC_RELEASE);
    if (core.feed(s.l, s.r, s.us, allowArm)) saveSolve(core.solveMs);
  }
  if (PIN_LED >= 0) digitalWrite(PIN_LED, syncMode ? bleConnected || millis() / 250 % 2 : core.state == READY);

  static uint32_t bootUp = 0;
  if (digitalRead(PIN_BOOT) == HIGH) bootUp = millis();
  else if (millis() - bootUp > 3000) {
    while (digitalRead(PIN_BOOT) == LOW) { digitalWrite(PIN_LED, millis() / 60 % 2); delay(10); }  // đèn chớp nhanh: thả tay ra là chạy
    screenTest();
  }

  // 2. Nút, lệnh, đồng bộ. Lúc đang giữ tay hay đang giải thì không làm gì khác.
  bool calm = core.state == IDLE || core.state == STOPPED;
  bool bD = btnDiscard.pressed(), bS = btnSession.pressed(), bY = btnSync.pressed(), bB = btnBoot.pressed();
  if (calm) {
    if (bD && !syncMode) cycleLastStatus();
    if (bS && !syncMode) newSession(false);
    if (bY || bB) { if (syncMode) stopSync(); else startSync(); }
    readSerial();
    CmdMsg m;
    while (xQueueReceive(cmdQueue, &m, 0)) {
      runCommand(m);
      if (m.op == CMD_ACK && m.via == VIA_BLE) ackExitAt = millis() + 2000;  // giữ 2 giây chờ WIPE tùy chọn, rồi tự thoát
      if (m.op == CMD_WIPE) { ackExitAt = 0; delay(150); stopSync(); }
    }
    pumpTx();
    if (syncMode && (exitSyncOnDrop || (ackExitAt && (int32_t)(millis() - ackExitAt) >= 0))) stopSync();
    if (syncMode && !bleConnected && millis() - syncSince > SYNC_IDLE_MS) stopSync();
  }

  // 3. Màn hình 10 lần mỗi giây
  static uint32_t drawn = 0, maintained = 0, stuckL = 0, stuckR = 0;
  if (millis() - drawn >= 100) { drawn = millis(); drawScreen(); }

  // 4. Việc vặt lúc rảnh: xóa sẵn flash, gỡ pad kẹt
  if (calm && !core.padOn(0) && !core.padOn(1) && millis() - maintained > 2000) { maintained = millis(); solveLog.maintain(); }
  if (!calm || !core.padOn(0) || core.padOn(1)) stuckL = millis();
  if (!calm || !core.padOn(1) || core.padOn(0)) stuckR = millis();
  if (millis() - stuckL > PAD_STUCK_MS) { recalL = true; stuckL = millis(); }
  if (millis() - stuckR > PAD_STUCK_MS) { recalR = true; stuckR = millis(); }

  static uint32_t rawAt = 0;
  static uint8_t seen = 0;  // nút nào có nhấn kể từ lần in trước, để cú nhấn nhanh cũng không lọt
  if (rawStream) {
    const uint8_t pins[4] = {PIN_DISCARD, PIN_SESSION, PIN_SYNC, PIN_BOOT};
    for (int i = 0; i < 4; i++) if (digitalRead(pins[i]) == LOW) seen |= 1 << i;
  }
  if (rawStream && millis() - rawAt >= 50) {
    rawAt = millis();
    Serial.printf("L:%lu Lnen:%lu Lpm:%ld R:%lu Rnen:%lu Rpm:%ld nguong:%u nut:%u\n", (unsigned long)padL.raw, (unsigned long)padL.base, (long)padL.permille(), (unsigned long)padR.raw, (unsigned long)padR.base, (long)padR.permille(), padThreshold, seen);
    seen = 0;
  }
  delay(1);
}
