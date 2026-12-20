# Hướng dẫn kích hoạt Brevo SMTP & Đăng nhập Google (ÔnThiHub)

Phần code frontend (`js/views/auth.js`, `js/db.js`, `js/app.js`, `css/views.css`) và trigger Database (`private.handle_new_user`) **đã sẵn sàng**. Bạn chỉ cần làm nốt phần kết nối khóa bảo mật trên dashboard (mất khoảng 5 phút).

> **Lưu ý bảo mật:** Tuyệt đối **không gửi** Brevo SMTP Key hoặc Google Client Secret vào khung chat. Hãy dán trực tiếp vào Supabase Dashboard.

---

## Phần 1 — Gắn Brevo SMTP (300 email/ngày miễn phí)

1. Đăng ký / đăng nhập tài khoản tại https://www.brevo.com (chọn gói **Free** — 300 email/ngày).
2. Vào **Senders, Domains & Dedicated IPs** → xác minh 1 địa chỉ email gửi đi (**Sender Email**) hoặc tên miền riêng (nếu bạn có).
3. Vào góc phải **Settings → SMTP & API → tab `SMTP`**:
   - Ghi lại **SMTP Login** (dạng `...@smtp-brevo.com`).
   - Bấm **Generate a new SMTP key** → sao chép **SMTP Key** (đây là *SMTP Password*, **không phải** mật khẩu đăng nhập Brevo hay API Key).
4. Mở **Supabase Dashboard** (project `onthihub` — `kshzoauejelnchyrbymh`) → **Authentication → Emails → SMTP Settings**:
   - Bật **Enable Custom SMTP**.
   - **Sender email:** Email bạn vừa xác minh ở bước 2.
   - **Sender name:** `ÔnThiHub`
   - **Host:** `smtp-relay.brevo.com`
   - **Port number:** `587`
   - **Username:** SMTP Login của Brevo (`...@smtp-brevo.com`).
   - **Password:** SMTP Key vừa tạo ở bước 3.
   - Bấm **Save changes**.
5. Vào **Authentication → Sign In / Providers → Email** → bật lại **Confirm email** → **Save**.
6. Vào **Authentication → Rate Limits** → kiểm tra giới hạn email đã tăng lên `30` (bạn có thể chỉnh cao hơn theo nhu cầu lớp học, trong ngưỡng 300 email/ngày của Brevo).

---

## Phần 2 — Bật nút "Tiếp tục với Google"

1. Mở https://console.cloud.google.com → tạo (hoặc chọn) 1 project (ví dụ: `OnThiHub`).
2. Vào **Google Auth Platform / OAuth consent screen**:
   - Chọn **External** → điền App name `ÔnThiHub`, email hỗ trợ (email của bạn), lưu lại.
   - Ở mục **Audience / Publishing status**, bấm **Publish app** (để mọi học sinh Gmail đều đăng nhập được, không bị chặn chế độ Testing 100 người dùng).
3. Vào **Credentials → Create Credentials → OAuth client ID**:
   - **Application type:** `Web application`
   - **Name:** `ÔnThiHub Web`
   - **Authorized JavaScript origins:** thêm cả 2 (nếu dùng cả 2 link):
     - `https://onthihub-ebon.vercel.app`
     - `https://tungpro1020-droid.github.io`
   - **Authorized redirect URIs (QUAN TRỌNG — dán chính xác):**
     - `https://kshzoauejelnchyrbymh.supabase.co/auth/v1/callback`
   - Bấm **Create** → sao chép **Client ID** và **Client Secret**.
4. Mở **Supabase Dashboard** → **Authentication → Sign In / Providers → Google**:
   - Bật **Enable Sign in with Google**.
   - Dán **Client ID** và **Client Secret** → bấm **Save**.
5. Mở **Supabase Dashboard** → **Authentication → URL Configuration**:
   - **Site URL:** `https://onthihub-ebon.vercel.app`
   - **Redirect URLs:** đảm bảo có:
     - `https://onthihub-ebon.vercel.app/**`
     - `https://tungpro1020-droid.github.io/onthihub/**`

*(Lưu ý kỹ thuật: Code đã bật `flowType: 'pkce'` để Google trả `?code=...` thay vì `#access_token=...`, nên không xung đột với đường dẫn `#/dashboard` của web.)*
