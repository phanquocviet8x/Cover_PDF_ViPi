# CoverPDF

Trang web chuyển URL (ví dụ link in vận đơn Viettel Post) thành file PDF theo khổ giấy chọn sẵn: A4/A5/A6/A7/100×150/80×80, ngang hoặc dọc. Nhiều URL (mỗi dòng một link) được gộp thành một file PDF nhiều trang. Có tick lưu khổ giấy mặc định trên trình duyệt và bộ đếm số lượt đã cover.

Đang chạy tại https://pdf.sulashop.com (server sulashop, `/root/CoverPDF`, port 6854, service systemd `coverpdf`).

## Chạy

```bash
npm install
PORT=6854 node server.js
```

Yêu cầu Node.js 18+. Puppeteer sẽ tự tải Chrome khi cài.

## Cấu trúc

- `server.js` — HTTP server, API `POST /api/convert`, `GET /api/stats`, `GET /healthz`. Chặn địa chỉ nội bộ (SSRF) và giới hạn tần suất.
- `public/index.html` — giao diện.
- `public/logo.png` — logo Sula Shop nền trong suốt.
- `data/count.json` — bộ đếm lượt cover (không đưa lên git).
