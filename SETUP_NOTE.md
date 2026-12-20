# Ghi chú triển khai ÔnThiHub (Supabase + GitHub)

*Cập nhật lần cuối: 2026-12-20*

---

## 1. Những gì tôi đã làm xong (theo từng bước)

1. **Tạo Project Supabase thật**
   - Tổ chức: **`tungpro1020-droid's Org`** (`kxfccnuzzjjvfhoqrypf`)
   - Tên project: **`onthihub`** (`project_id`: `kshzoauejelnchyrbymh`)
   - Region: **Singapore (`ap-southeast-1`)** — tối ưu tốc độ cho Việt Nam
   - PostgreSQL `17`, trạng thái: **`ACTIVE_HEALTHY`**
   - Project URL: `https://kshzoauejelnchyrbymh.supabase.co`

2. **Chạy Migration tạo Database & Bảo mật RLS**
   - Áp dụng migration `initial_onthihub_schema` từ [`supabase/schema.sql`](./supabase/schema.sql) (14 bảng: `profiles`, `subjects`, `topics`, `exams`, `questions`, `attempts`, `wrong_answers`, `bookmarks`, `flashcard_decks`, `flashcards`, `flashcard_progress`, `study_sessions`, `challenges`, `challenge_entries`).
   - Tạo schema `private` chứa các hàm đặc quyền (`is_admin`, `handle_new_user`, `protect_profile_role`, `set_updated_at`), đặt `SET search_path = ''`, chặn gọi từ `PUBLIC`/`anon`.
   - Áp dụng migration bổ sung `add_challenges_exam_index` tạo index cho khóa ngoại `public.challenges(exam_id)` (đã đồng bộ lại vào [`schema.sql`](./supabase/schema.sql) và [`migration_leaderboard.sql`](./supabase/migration_leaderboard.sql)).

3. **Nạp dữ liệu mẫu ban đầu (`seed.sql`)**
   - Đã nạp và xác minh số lượng dòng thực tế trong Supabase:
     - `subjects`: **4** môn (Toán học, Vật lý, Hóa học, Tiếng Anh)
     - `topics`: **11** chuyên đề / dạng bài
     - `exams`: **4** đề thi mẫu
     - `questions`: **16** câu hỏi (MCQ, Đúng/Sai, Trả lời ngắn kèm LaTeX & lời giải)
     - `flashcard_decks`: **2** bộ thẻ công khai
     - `flashcards`: **8** thẻ nhớ

4. **Kiểm tra bảo mật & hiệu năng (Supabase Advisors + RLS Test)**
   - **Test RLS thực tế với role `anon` (`RLS_ANON_CHECK_PASSED`)**: khách chưa đăng nhập đọc được đủ `4` môn công khai và **`0`** dòng `profiles` riêng tư.
   - **Performance Advisor**: **0 lỗi khóa ngoại thiếu index** *(chỉ còn 24 cảnh báo INFO `unused_index` bình thường do database mới tạo chưa có lưu lượng thực)*.
   - **Security Advisor**: **0 lỗi RLS / search_path**. Chỉ có 2 cảnh báo `WARN` **có chủ đích** cho 2 RPC dành riêng cho người dùng đã đăng nhập (`public.get_leaderboard` và `public.buy_streak_shield` — cả 2 đều kiểm tra `auth.uid() IS NULL`, thu hồi quyền khỏi `PUBLIC`/`anon`, và không trả email riêng tư). Chi tiết tham khảo: [Database Linter 0029](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).

5. **Kết nối Frontend với Supabase thật**
   - Điền `SUPABASE_URL` và **Publishable key (`sb_publishable_...`)** (khuyến nghị mới nhất của Supabase thay cho legacy `anon` key, **không chứa `service_role` key**) vào [`js/config.js`](./js/config.js).
   - Đặt `SHOW_DEMO_CREDENTIALS: false` để ẩn khung tài khoản demo khi chạy thật.
   - Nâng cấp CDN `@supabase/supabase-js` trong [`js/db.js`](./js/db.js) lên bản ghim **`2.102.0`** (theo docs Supabase chính thức, hỗ trợ đầy đủ `sb_publishable_...` và built-in retry cho truy vấn PostgREST).

6. **Kiểm tra mã nguồn & Chuẩn bị Git**
   - Chạy kiểm tra tĩnh + HTTP cục bộ: **22 file JS**, **3 file CSS**, **2 file JSON**, toàn bộ import/export/icon và **27/27 tài nguyên `200 OK`**.
   - Đã khởi tạo Git branch `main` và `git add .` toàn bộ file an toàn (không có `.env` hay secret key).

---

## 2. Việc bạn cần làm tiếp theo

### Bước 1 — Tạo repository trên GitHub & Push code
1. Vào https://github.com/new → đặt tên repo (vd: `onthihub`) → chọn **Public** *(nếu dùng GitHub Pages miễn phí)* → **không tích** "Add a README file" → bấm **Create repository**.
2. Mở cửa sổ **PowerShell mới** tại `d:\Tung Personal Project\Education system` rồi chạy:
   ```powershell
   git config --global user.name "Ten Cua Ban"
   git config --global user.email "email_github@gmail.com"
   git commit -m "Initial commit: OnThiHub connected to Supabase"
   git remote add origin https://github.com/TEN_GITHUB_CUA_BAN/onthihub.git
   git push -u origin main
   ```
   *(Lần đầu push, cửa sổ đăng nhập GitHub Credential Manager sẽ bật lên — bạn chỉ cần đăng nhập trên trình duyệt.)*

### Bước 2 — Bật Website Online (chọn 1 trong 2)
- **Cách A — GitHub Pages** *(khuyên dùng, đã cấu hình sẵn [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml))*:
  - Vào repo GitHub → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
  - Đợi tab **Actions** chạy xanh (~30 giây). Web chạy tại: `https://TEN_GITHUB_CUA_BAN.github.io/onthihub/`
- **Cách B — Vercel**:
  - Đăng nhập https://vercel.com bằng GitHub → **Import** repo `onthihub` → giữ mặc định → **Deploy**.

### Bước 3 — Cấu hình URL xác thực trên Supabase
1. Mở [Supabase Dashboard](https://supabase.com/dashboard/project/kshzoauejelnchyrbymh) → **Authentication → URL Configuration**.
2. **Site URL**: điền URL website thật (vd `https://TEN_GITHUB_CUA_BAN.github.io/onthihub/` hoặc URL Vercel).
3. **Redirect URLs**: thêm cả 2 dòng:
   - `http://localhost:8000/**`
   - `https://URL_WEBSITE_CUA_BAN/**`
4. *(Tùy chọn khi test nhanh)* Nếu muốn học sinh đăng ký xong dùng ngay không cần mở email xác nhận, vào **Authentication → Sign In / Providers → Email** → tắt **Confirm email** *(nhớ bật lại khi chạy chính thức để hạn chế spam)*.

### Bước 4 — Tạo tài khoản & Cấp quyền Admin cho bạn
1. Mở web (local `http://localhost:8000` hoặc URL online) → tab **Đăng ký** → tạo tài khoản bằng email thật của bạn *(xác nhận email nếu chưa tắt Confirm email)*.
2. Vào **Supabase Dashboard → SQL Editor** và chạy:
   ```sql
   UPDATE public.profiles
   SET role = 'admin'
   WHERE email = 'email_cua_ban@gmail.com';
   ```
3. Tải lại trang web (`F5`) → mục **Trang Admin** sẽ xuất hiện! Từ đây bạn có thể nhập đề, câu hỏi, lời giải, bộ Flashcard công khai và tạo phòng thách đấu trực tiếp.

### Bước 5 — Cập nhật `GITHUB_REPO_URL` (tùy chọn)
Sửa `GITHUB_REPO_URL` trong [`js/config.js`](./js/config.js) thành link repo thật của bạn, rồi chạy:
```powershell
git add .
git commit -m "Update GitHub repo URL"
git push
```

---

## Lưu ý nhỏ
- **Khi test trên `http://localhost:8000` ngay bây giờ**: nhớ bấm `Ctrl + Shift + R` (hard reload) để trình duyệt tải [`js/config.js`](./js/config.js) mới → góc dưới thanh bên sẽ chuyển từ vàng (**Chế độ Demo**) sang xanh (**Đã kết nối Supabase**)!
- **Mỗi khi có bộ đề mới**: gửi file/text/ảnh cho tôi, tôi có thể thêm **thẳng vào Supabase `onthihub`** giúp bạn!
- **Bảo mật**: `sb_publishable_...` trong [`js/config.js`](./js/config.js) là khóa công khai dành riêng cho frontend (an toàn khi đẩy lên GitHub vì toàn bộ dữ liệu đã được khóa bằng RLS). **Tuyệt đối không** đưa `service_role` / `sb_secret_...` key vào code hay GitHub.
