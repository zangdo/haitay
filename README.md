# Haitay

Timer luyện Rubik: thiết bị ESP32 đo giờ và lưu trong flash, web kéo dữ liệu về qua Bluetooth hoặc cáp USB, cloud giữ lịch sử lâu dài.

    web/        trang web (mở index.html là chạy)
    cloud/      schema.sql cho Supabase
    firmware/   haitay/ mở bằng Arduino IDE; test/ kiểm thử logic trên máy tính
    web-xem-thu.html   web gộp một file để xem nhanh (chạy gom-mot-file.py để tạo lại)

## 1. Web

Mở `web/index.html`. Khi `config.js` còn trống, web chạy dùng thử với dữ liệu mẫu, lưu trong trình duyệt.
Dùng Chrome hoặc Edge: Safari và Firefox không kết nối được thiết bị.

### Bật cloud
1. Tạo dự án ở supabase.com.
2. SQL Editor: dán cả `cloud/schema.sql`, bấm Run.
3. Authentication > Sign In / Providers, khung User Signups: tắt "Confirm email".
4. Project Settings > API: chép Project URL và khóa publishable vào `web/config.js`. Đừng dùng khóa secret / service_role.
5. Đưa thư mục `web/` lên GitHub Pages để có địa chỉ https. Bluetooth trên web chỉ chạy với https.

Muốn có tài khoản trình diễn: tạo tài khoản `demo` trên web, rồi chạy `cloud/du-lieu-mau.sql` trong SQL Editor (45 ngày dữ liệu giả lập).

Dự án Supabase miễn phí tự tạm dừng sau một tuần không dùng. Trước hôm bảo vệ nhớ mở lên kiểm tra.

### Nạp firmware không cần Arduino IDE
Mở `nap.html` trên web bằng Chrome hoặc Edge, cắm ESP32, bấm Nạp firmware. Trang đó cũng thử được Bluetooth với bo trần: nút BOOT trên bo dùng thay nút Đồng bộ.
Sửa firmware xong thì biên dịch lại và thay các file trong `web/fw/`.

## 2. Đấu dây (ESP32 30 chân + TFT 2.2" ILI9341)

| Màn hình | Chân trên bo |
|---|---|
| VCC | VIN (5 V; module có mạch hạ áp sẵn) |
| GND | GND |
| CS | D5 |
| RESET | D17 |
| DC/RS | D16 |
| SDI/MOSI | D23 |
| SCK | D18 |
| LED | 3V3 |
| SDO/MISO | để trống |

| Món khác | Chân trên bo |
|---|---|
| Pad trái, pad phải | D32, D27 (dây thẳng, không điện trở kéo) |
| Nút Bỏ lượt | D25 và GND |
| Nút phạt +2 / DNF | D33 và GND |
| Nút Session | D26 và GND |
| Nút Đồng bộ | D13 và GND |
| Đồng hồ DS1307 (Tiny RTC) hoặc DS3231 | VCC **3V3** (đừng cắm VIN), GND, SDA D21, SCL D22 |

## 3. Nạp firmware
1. Arduino IDE > Boards Manager: "esp32 by Espressif Systems", bản **3.0.7**.
2. Library Manager: Adafruit ILI9341, Adafruit GFX Library, NimBLE-Arduino (2.x).
3. Mở `firmware/haitay/haitay.ino`, chọn bo **DOIT ESP32 DEVKIT V1**, chọn cổng COM, Upload.
   Nếu máy không thấy cổng: cài driver CH340.
   Nếu kẹt ở "Connecting...": giữ nút BOOT trên bo tới khi nó bắt đầu ghi.
4. Lúc bật máy đừng đặt tay lên pad, máy đang lấy mức nền.

## 4. Chỉnh pad
Mở Serial Monitor (115200, Newline), gõ `RAW`. Mỗi dòng có `Lpm`, `Rpm`: độ lệch so với lúc không chạm, tính bằng phần nghìn.
- Bỏ tay ra: phải gần 0. Đặt tay lên: phải tăng rõ.
- Đặt ngưỡng ở khoảng một phần ba mức khi có tay. Ví dụ có tay lên 240 thì gõ `THR 80`. Máy nhớ luôn.
- `CAL` lấy lại mức nền. Gõ `RAW` lần nữa để tắt.

Các lệnh khác: `INFO`, `SYNC`, `ACK n` (cho phép xóa tới lượt n, đừng gõ tay), `TIME unix`.

## 5. Quy tắc giữ dữ liệu
- Dừng đồng hồ là ghi flash ngay. Rút điện chỉ có thể hỏng đúng bản đang ghi dở, CRC phát hiện được.
- Cloud lưu xong hết trong một giao dịch, web mới gửi ACK, máy mới được xóa. Gửi lại không bị trùng nhờ khóa (mã máy, số thứ tự lượt).
- Flash chứa khoảng 16.000 bản ghi. Đầy mà chưa đồng bộ thì máy hiện CAN DONG BO chứ không ghi đè.
- Chưa có RTC: máy mất giờ mỗi khi mất điện. Các lượt trong lần bật máy hiện tại vẫn quy ra giờ đúng khi đồng bộ, lượt cũ hơn thì web hỏi lại giờ.
