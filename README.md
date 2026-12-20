# ÔnThiHub — Nền tảng ôn thi thông minh cho học sinh

**ÔnThiHub** là ứng dụng web ôn thi đa môn hiện đại (hỗ trợ công thức Toán - Lý - Hóa bằng **LaTeX/KaTeX**), tích hợp sẵn **Backend thật với Supabase** và sẵn sàng deploy tự động lên **GitHub Pages** hoặc **Vercel**.

## Tính năng chính

- **Đăng nhập / Đăng ký / Quên mật khẩu**: Bảo mật bằng Supabase Auth (hoặc dùng thử ngay bằng Chế độ Demo Offline lưu `localStorage`).
- **Luyện đề đa chế độ**:
  - **Giải nguyên đề**: Phòng thi tập trung có đồng hồ đếm ngược, bảng chọn câu hỏi, gắn cờ xem lại, phím tắt (`←/→`, `A-D`, `F`), tự động chấm điểm thang 10 và xem lời giải chi tiết.
  - **Giải theo dạng / Chuyên đề**: Lọc theo môn học, nhiều chuyên đề cùng lúc, độ khó, số lượng câu, trộn đề, chọn chế độ **Xem giải ngay** hoặc **Tự kiểm tra**.
  - Hỗ trợ 3 dạng câu hỏi: **Trắc nghiệm 4 lựa chọn (A-D)**, **Đúng / Sai**, và **Trả lời ngắn** (hỗ trợ dấu `,` / `.` và nhiều đáp án tương đương).
- **Sổ tay câu sai**: Tự động gom mọi câu làm sai/bỏ qua, đếm số lần sai, ghi chú cá nhân, đánh dấu đã nắm vững, in phiếu ôn và nút **Ôn lại câu sai ngay**.
- **Flashcard thông minh (SM-2)**: Hiệu ứng lật thẻ 3D mượt mà, công thức LaTeX, phát âm Tiếng Anh (TTS), lịch nhắc lại ngắt quãng SM-2, tạo bộ thẻ cá nhân hoặc bộ thẻ công khai (Admin).
- **Tiến độ, Thành tích & Pomodoro**: Biểu đồ 7 ngày gần nhất, xu hướng điểm số, chuỗi ngày học (streak), mục tiêu ngày, huy hiệu thành tích, xuất lịch sử CSV, đồng hồ Pomodoro tích hợp.
- **Trang Admin quản trị đề thi**:
  - Soạn câu hỏi + lời giải với **xem trước LaTeX trực tiếp (Live Preview)**.
  - **Nhập hàng loạt** bằng văn bản nhanh (`Câu 1: ... A. ... Đáp án: ... Lời giải: ...`) hoặc tải file `.json` (có sẵn mẫu tại `sample-data/mau-nhap-de.json`).
  - Quản lý môn học, chuyên đề, đề thi (mở/bản nháp), sao lưu toàn bộ dữ liệu ra JSON.
- **Giao diện Sáng / Tối** tối ưu cho học buổi tối, tương thích hoàn hảo Máy tính / Tablet / Điện thoại.

## Chạy thử ngay trên máy (không cần cài Node.js!)

Vì dự án được xây dựng theo kiến trúc **Zero-build Modern ES Modules**, bạn có thể chạy ngay bằng Python 3.12 sẵn có:

```powershell
python -m http.server 8000
```

Sau đó mở trình duyệt tại `http://localhost:8000`.

### Tài khoản Demo (khi chưa kết nối Supabase)
- **Học sinh**: `hocsinh@onthihub.vn` / `123456`
- **Admin**: `admin@onthihub.vn` / `admin123`

## Hướng dẫn cài đặt, kết nối Supabase & đẩy lên GitHub

Xem hướng dẫn chi tiết từng bước trong file **[GUIDE.md](./GUIDE.md)**.
