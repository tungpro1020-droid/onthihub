# Hướng dẫn chi tiết: Cài đặt công cụ, kết nối Supabase & đẩy lên GitHub / Vercel

Tài liệu này liệt kê **tất cả phần mềm cần cài kèm phiên bản khuyến nghị**, cách chạy kiểm tra trên máy, cách kết nối **Supabase miễn phí** để nhiều học sinh dùng chung dữ liệu thật, và cách **upload lên GitHub + deploy online**.

---

## 1. Tình trạng máy hiện tại & Những gì cần cài

> **Lưu ý kiến trúc quan trọng:** Dự án **ÔnThiHub** được viết theo chuẩn **Zero-build (HTML5 + CSS3 + ES Modules JavaScript + KaTeX CDN + Supabase JS v2 CDN)** nên bạn **không bắt buộc phải cài Node.js hay chạy bước build `npm run build` phức tạp** mà vẫn deploy thẳng lên GitHub Pages và Vercel cực kỳ nhanh và ổn định.

| Công cụ | Trạng thái trên máy bạn | Phiên bản khuyến nghị | Bắt buộc? | Mục đích |
| :--- | :--- | :--- | :--- | :--- |
| **Python** | Đã có (`3.12.2`) | `3.10+` | Có (để test local) | Chạy server cục bộ `python -m http.server 8000` |
| **Git for Windows** | **Chưa cài** | `2.45+` (mới nhất 64-bit) | **Bắt buộc** | Quản lý phiên bản code và đẩy lên GitHub |
| **VS Code** | Đã có (thấy trong PATH) | Mới nhất | Khuyến nghị | Chỉnh sửa `js/config.js` và xem code |
| **GitHub CLI (`gh`)** | Chưa cài | `2.60+` | Tùy chọn | Tạo repo & push nhanh bằng dòng lệnh |
| **Node.js (LTS)** | Chưa cài | `22.x LTS` (kèm `npm 10+`) | Không bắt buộc | Chỉ cần nếu sau này bạn muốn chuyển sang React/Vite hoặc dùng Supabase CLI |

### Cách cài nhanh bằng `winget` trên Windows PowerShell

Mở **Windows PowerShell** (không cần Administrator nếu không hỏi) và chạy:

```powershell
# Bắt buộc: Cài Git để kết nối & đẩy code lên GitHub
winget install --id Git.Git -e --source winget

# Tùy chọn (nên có nếu làm việc nhiều với GitHub): Cài GitHub CLI
winget install --id GitHub.cli -e --source winget

# Tùy chọn (chỉ cài nếu muốn dùng thêm npm/Vite/Supabase CLI sau này)
winget install --id OpenJS.NodeJS.LTS -e --source winget
```

Sau khi cài xong, **đóng và mở lại cửa sổ PowerShell / VS Code**, rồi kiểm tra:

```powershell
git --version
# Nếu đã cài thêm:
gh --version
node -v
npm -v
```

> Hoặc tải bộ cài trực tiếp:
> - Git: https://git-scm.com/download/win
> - GitHub CLI: https://cli.github.com/
> - Node.js 22 LTS: https://nodejs.org/

---

## 2. Chạy thử web ngay tại máy (Local)

Mở PowerShell tại thư mục dự án (`d:\Tung Personal Project\Education system`) và chạy:

```powershell
python -m http.server 8000
```

Mở trình duyệt vào địa chỉ: **http://localhost:8000**

*(Không mở trực tiếp file `index.html` bằng double-click `file://` vì trình duyệt chặn ES Modules theo chính sách bảo mật CORS.)*

Tài khoản dùng thử ở chế độ **Demo (LocalStorage)**:
- Học sinh mẫu: `hocsinh@onthihub.vn` / `123456`
- Admin mẫu: `admin@onthihub.vn` / `admin123`

---

## 3. Tạo & Kết nối Backend Supabase miễn phí (Đa người dùng thật)

### Bước 3.1: Tạo Project trên Supabase
1. Truy cập https://supabase.com → đăng nhập bằng tài khoản **GitHub** (rất tiện).
2. Bấm **New project**.
3. Đặt tên (vd: `onthihub`), đặt **Database Password** (lưu lại ở nơi an toàn), chọn Region gần Việt Nam (**Singapore - `ap-southeast-1`**), gói **Free**.
4. Chờ 1–2 phút để Supabase khởi tạo xong database.

### Bước 3.2: Tạo bảng dữ liệu & bảo mật (RLS)
1. Trong Supabase Dashboard, vào mục **SQL Editor** → **New query**.
2. Mở file [`supabase/schema.sql`](./supabase/schema.sql) trong dự án, copy **toàn bộ nội dung**, dán vào SQL Editor và bấm **Run**.
3. (Khuyên dùng để có dữ liệu khởi đầu) Tạo query mới, copy toàn bộ file [`supabase/seed.sql`](./supabase/seed.sql), dán vào và bấm **Run**.

### Bước 3.3: Lấy `SUPABASE_URL` và `SUPABASE_ANON_KEY`
1. Vào **Project Settings** → **API** (hoặc nút **Connect**).
2. Copy 2 giá trị:
   - **Project URL** (dạng `https://xxxxxxxxxxxx.supabase.co`)
   - **`anon` / `publishable` public key** (chuỗi dài bắt đầu bằng `eyJ...` hoặc `sb_publishable_...`)

> **CẢNH BÁO BẢO MẬT:**
> - **CHỈ** dán `anon` / `publishable` key vào frontend!
> - **TUYỆT ĐỐI KHÔNG** dán `service_role` / `secret` key vào `js/config.js` hay đẩy lên GitHub.

### Bước 3.4: Dán vào file `js/config.js`
Mở [`js/config.js`](./js/config.js) và điền:

```js
export const APP_CONFIG = {
  appName: 'ÔnThiHub',
  version: '1.0.0',
  SUPABASE_URL: 'https://YOUR_PROJECT_ID.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIs...',
  SHOW_DEMO_CREDENTIALS: false, // Tắt khung tài khoản demo khi chạy thật
  GITHUB_REPO_URL: 'https://github.com/TEN_GITHUB_CUA_BAN/onthihub',
};
```

### Bước 3.5: Cấu hình Email & Redirect URL cho Auth
1. Vào **Authentication** → **URL Configuration**:
   - **Site URL**: Điền URL website sau khi deploy (ví dụ `https://ten-cua-ban.github.io/onthihub/` hoặc `https://onthihub.vercel.app/`).
   - **Redirect URLs**: Thêm cả `http://localhost:8000/**` (để test máy) và URL production của bạn.
2. *(Tùy chọn cho test nhanh)* Nếu muốn học sinh đăng ký xong dùng được ngay mà không cần bấm xác nhận email, vào **Authentication** → **Sign In / Providers** → **Email** → tắt **Confirm email** (khi vận hành chính thức nên bật lại để tránh spam).

### Bước 3.6: Cấp quyền Admin cho tài khoản của bạn
1. Mở web lên, chuyển sang tab **Đăng ký** và tạo tài khoản bằng email thật của bạn.
2. Quay lại **Supabase Dashboard** → **SQL Editor**, chạy lệnh:

```sql
UPDATE public.profiles
SET role = 'admin'
WHERE email = 'email_cua_ban@gmail.com';
```

3. Quay lại web, tải lại trang (`F5`) → mục **Trang Admin** sẽ xuất hiện trên thanh bên!
   - Bạn có thể nhập đề, câu hỏi, lời giải kèm công thức LaTeX.
   - Ở mục **Flashcard**, khi Admin bấm tạo/sửa bộ thẻ sẽ có thêm tùy chọn **"Công khai cho tất cả học sinh"**.

---

## 4. Upload mã nguồn lên GitHub

### Bước 4.1: Cấu hình thông tin Git (làm 1 lần duy nhất trên máy)
```powershell
git config --global user.name "Ten Cua Ban"
git config --global user.email "email_github@gmail.com"
```

### Bước 4.2: Tạo Repository mới trên GitHub
1. Vào https://github.com/new
2. Đặt tên repo (ví dụ: `onthihub`).
3. Chọn **Public** (bắt buộc nếu dùng GitHub Pages gói Free).
4. **Không** tích chọn "Add a README file" (vì dự án đã có sẵn).
5. Bấm **Create repository**.

### Bước 4.3: Khởi tạo Git và đẩy code lên GitHub
Mở PowerShell tại `d:\Tung Personal Project\Education system`:

```powershell
git init -b main
git add .
git commit -m "Initial commit: OnThiHub exam prep platform"
git remote add origin https://github.com/TEN_GITHUB_CUA_BAN/onthihub.git
git push -u origin main
```

*(Lần đầu push, Git Credential Manager sẽ bật cửa sổ để bạn đăng nhập GitHub qua trình duyệt — rất an toàn và không cần gõ mật khẩu tay.)*

> Nếu sau này bạn sửa đề, cập nhật giao diện hoặc sửa `js/config.js`, chỉ cần chạy 3 lệnh:
> ```powershell
> git add .
> git commit -m "Mo ta thay doi"
> git push
> ```

---

## 5. Deploy website online (Chọn 1 trong 2 cách miễn phí)

### Cách A: GitHub Pages (Tự động qua GitHub Actions — đã cấu hình sẵn!)
File `.github/workflows/deploy.yml` đã có sẵn trong dự án.
1. Trên trang repo GitHub của bạn, vào **Settings** → **Pages**.
2. Ở mục **Build and deployment** → **Source**, chọn **GitHub Actions**.
3. Quay lại tab **Actions**, đợi workflow **Deploy ÔnThiHub to GitHub Pages** chạy xong dấu tích xanh (khoảng 20–30 giây).
4. Trang web sẽ online tại:
   `https://TEN_GITHUB_CUA_BAN.github.io/onthihub/`

### Cách B: Vercel (Tốc độ nhanh toàn cầu, tên miền gọn đẹp)
File `vercel.json` đã có sẵn trong dự án.
1. Đăng nhập https://vercel.com bằng tài khoản **GitHub**.
2. Bấm **Add New...** → **Project** → chọn repo `onthihub` → bấm **Import**.
3. Để mặc định (Framework Preset: **Other**, Build Command: để trống, Output Directory: để trống).
4. Bấm **Deploy**.
5. Website online sau ~20 giây tại: `https://onthihub.vercel.app/` (và mỗi lần `git push`, Vercel tự cập nhật ngay!).

---

## 6. Mẹo bảo mật & nâng cấp về sau

- **Chống lộ đáp án trong bài kiểm tra tính điểm cao:** Hiện tại câu hỏi và đáp án được bảo vệ bởi RLS cho mục đích **tự ôn tập** (hiển thị ngay để tốc độ nhanh nhất). Nếu sau này bạn tổ chức thi kiểm tra nghiêm ngặt không muốn học sinh mở DevTools xem JSON đáp án, bạn có thể chuyển bước chấm điểm vào **Supabase Edge Function** và chỉ trả lời giải sau khi nộp bài.
- **Nhập đề siêu tốc:** Dùng file mẫu [`sample-data/mau-nhap-de.json`](./sample-data/mau-nhap-de.json) để test chức năng **Nhập hàng loạt (JSON)** trong Trang Admin, hoặc dùng tab **Dán văn bản nhanh** theo mẫu `Câu 1: ... A. ... B. ... C. ... D. ... Đáp án: ... Lời giải: ...`.
- **Sao lưu định kỳ:** Bấm nút **Sao lưu JSON** trong Trang Admin và lưu vào thư mục repo (hoặc Drive) để không bao giờ mất ngân hàng đề.
