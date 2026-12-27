// Chân cắm và các con số chỉnh được. Đổi phần cứng thì chỉ sửa file này.
// Bo: ESP32 DevKit V1 30 chân (WROOM-32). Màn: TFT 2.2" SPI 240x320, chip ILI9341.
#pragma once
#include <stdint.h>

#define FW_VERSION "1.3.0"

// ---- chân (chữ trên bo in là D32, D27...) ----
const uint8_t PIN_PAD_L = 32, PIN_PAD_R = 27;                    // dây từ pad mica, cắm thẳng, không điện trở kéo
const uint8_t PIN_DISCARD = 25, PIN_SESSION = 26, PIN_SYNC = 13; // nút nối xuống GND
const uint8_t PIN_PENALTY = 33;                                  // nút thứ tư: phạt +2 / DNF, cũng nối xuống GND. Chưa cắm thì thôi, không sao
const uint8_t PIN_BOOT = 0;                                      // nút BOOT có sẵn trên bo, cũng là Đồng bộ. Đừng giữ nó lúc cắm điện
const int8_t PIN_TFT_CS = 5, PIN_TFT_RST = 17, PIN_TFT_DC = 16;
const uint32_t TFT_HZ = 10000000;                                // tốc độ gửi hình; dây cắm dài mà để 40 MHz thì màn dễ trắng xóa
const int8_t PIN_TFT_MOSI = 23, PIN_TFT_SCK = 18;                // chân SPI mặc định của bo
const uint8_t PIN_SDA = 21, PIN_SCL = 22;                        // DS1307 hoặc DS3231, chưa có thì để trống
const int8_t PIN_LED = 2;                                        // đèn xanh có sẵn trên bo: sáng khi sẵn sàng bấm giờ;
                                                                 // lúc đồng bộ thì nháy là đang chờ, sáng hẳn là đã kết nối

// ---- đo giờ ----
const uint32_t ARM_MS = 1500;     // giữ hai tay bấy lâu thì sẵn sàng
const uint8_t DEBOUNCE = 5;       // số mẫu 1 ms giống nhau để công nhận một cạnh (hơn hai vòng quét cảm ứng).
                                  // Không làm chậm kết quả, vì mốc giờ lấy ở mẫu đầu tiên

// ---- pad cảm ứng ----
const uint16_t PAD_ON_PERMILLE = 120;    // lệch quá 12 % so với nền là chạm; 6 % thì mới hơ tay đã nhận. Chỉnh khi chạy bằng lệnh THR
const uint32_t PAD_STUCK_MS = 20000;     // một pad báo chạm hoài lúc máy rảnh: coi là kẹt, lấy lại mức nền

// ---- khác ----
const int32_t TZ_OFFSET_S = 7 * 3600;    // bên trong giữ giờ UTC, màn hình hiện giờ Việt Nam
const uint32_t SYNC_IDLE_MS = 180000;    // mở Bluetooth 3 phút không ai kết nối thì tự tắt
