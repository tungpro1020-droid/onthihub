import {
  bindSeasonPickerEvents,
  renderAuthAtmosphere,
  renderSeasonPicker,
  SANTA_HAT_SVG,
  TET_BLOSSOM_SVG,
} from '../components/atmosphere.js';
import { APP_CONFIG } from '../config.js';
import * as db from '../db.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { consumePendingRoute, navigate, refreshData, state, toggleTheme, triggerRender } from '../store.js';
import { showToast } from '../toast.js';

let authTab = 'login'; // 'login' | 'register' | 'forgot'
let busy = false;
let errorMsg = '';
let infoMsg = '';

export function setAuthError(msg) {
  errorMsg = String(msg || '');
  infoMsg = '';
}

const GOOGLE_ICON_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.73-4.96H1.26v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28v-3.1H1.26A12 12 0 0 0 0 12c0 1.94.46 3.77 1.26 5.38l4.01-3.1z"/><path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.26 6.62l4.01 3.1C6.22 6.87 8.87 4.76 12 4.76z"/></svg>`;

export function renderAuthView() {
  const showDemo = APP_CONFIG.SHOW_DEMO_CREDENTIALS && state.backendMode === 'demo';

  return `
    <div class="auth-page">
      ${renderAuthAtmosphere()}
      <section class="auth-hero">
        <div class="auth-hero-brand">
          <div class="brand-mark">${SANTA_HAT_SVG}${TET_BLOSSOM_SVG}${icon('grad', 22)}</div>
          <div>
            <div class="brand-name" style="font-size:20px;">ÔnThiHub</div>
            <div class="brand-tag">Nền tảng ôn thi đa môn</div>
          </div>
        </div>

        <div class="auth-hero-content">
          <div class="festive-banner-chip">${state.season === 'tet' ? '🌸 Chúc mừng năm mới — Vạn sự như ý, bứt phá điểm thi!' : '🎄 Chúc bạn mùa Noel an lành & bứt phá điểm thi!'}</div>
          <div class="auth-eyebrow">${icon('sparkles', 14)} Hỗ trợ công thức Toán - Lý - Hóa (LaTeX)</div>
          <h1 class="auth-hero-title">
            Ôn thi hiệu quả hơn, <span class="gradient-text">bứt phá điểm số</span> mỗi ngày.
          </h1>
          <p class="auth-hero-desc">
            Luyện đề thi nguyên đề hoặc theo từng dạng bài, tự động lưu lại câu sai để ôn lặp, học Flashcard thông minh theo thuật toán SM-2 và theo dõi tiến độ trực quan.
          </p>

          <div class="auth-features">
            <div class="auth-feature-item">
              <div class="auth-feature-icon" style="background:var(--primary-soft);color:var(--primary);">${icon('book', 18)}</div>
              <div>
                <p class="auth-feature-title">Nguyên đề & Theo dạng</p>
                <p class="auth-feature-desc">Bấm giờ như thi thật hoặc luyện từng chuyên đề có giải ngay.</p>
              </div>
            </div>
            <div class="auth-feature-item">
              <div class="auth-feature-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('wrong', 18)}</div>
              <div>
                <p class="auth-feature-title">Sổ tay câu sai</p>
                <p class="auth-feature-desc">Ghi chú lỗi hay gặp và làm lại riêng những câu chưa vững.</p>
              </div>
            </div>
            <div class="auth-feature-item">
              <div class="auth-feature-icon" style="background:var(--success-soft);color:var(--success);">${icon('cards', 18)}</div>
              <div>
                <p class="auth-feature-title">Flashcard lặp lại ngắt quãng</p>
                <p class="auth-feature-desc">Lật thẻ 3D mượt mà, hỗ trợ công thức và phát âm tiếng Anh.</p>
              </div>
            </div>
            <div class="auth-feature-item">
              <div class="auth-feature-icon" style="background:var(--warning-soft);color:var(--warning);">${icon('shield', 18)}</div>
              <div>
                <p class="auth-feature-title">Trang Admin quản lý đề</p>
                <p class="auth-feature-desc">Nhập đề kèm lời giải, xem trước LaTeX, nhập nhanh hàng loạt.</p>
              </div>
            </div>
          </div>
        </div>

        <div class="auth-hero-preview">
          <span class="badge ${state.backendMode === 'supabase' ? 'badge-success' : 'badge-warning'}">
            ${state.backendMode === 'supabase' ? 'Đang kết nối Supabase Realtime' : 'Sẵn sàng trải nghiệm Offline / Demo'}
          </span>
          <span>•</span>
          <span>Đa thiết bị (Máy tính, Tablet, Điện thoại)</span>
        </div>
      </section>

      <section class="auth-panel">
        <div class="auth-top-actions">
          ${renderSeasonPicker('auth')}
          <button class="btn-icon" id="auth-theme-btn" title="Đổi giao diện Sáng / Tối">
            ${icon(state.theme === 'dark' ? 'sun' : 'moon', 18)}
          </button>
        </div>

        <div class="auth-card">
          <div class="tabs w-full mb-4" style="display:grid;grid-template-columns:1fr 1fr;">
            <button class="tab-btn ${authTab === 'login' ? 'active' : ''}" data-auth-tab="login" style="justify-content:center;">Đăng nhập</button>
            <button class="tab-btn ${authTab === 'register' ? 'active' : ''}" data-auth-tab="register" style="justify-content:center;">Đăng ký</button>
          </div>

          ${authTab === 'login' ? `
            <h2 class="auth-card-title">Chào mừng trở lại</h2>
            <p class="auth-card-sub">Đăng nhập để tiếp tục lộ trình ôn thi của bạn.</p>
          ` : authTab === 'register' ? `
            <h2 class="auth-card-title">Tạo tài khoản miễn phí</h2>
            <p class="auth-card-sub">Lưu tiến độ, câu sai và bộ Flashcard cá nhân của bạn.</p>
          ` : `
            <h2 class="auth-card-title">Quên mật khẩu</h2>
            <p class="auth-card-sub">Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.</p>
          `}

          ${errorMsg ? `<div class="card-soft mb-3" style="background:var(--danger-soft);border-color:var(--danger-border);color:var(--danger-text);font-size:13px;">${escapeHtml(errorMsg)}</div>` : ''}
          ${infoMsg ? `<div class="card-soft mb-3" style="background:var(--success-soft);border-color:var(--success-border);color:var(--success-text);font-size:13px;">${escapeHtml(infoMsg)}</div>` : ''}

          ${authTab !== 'forgot' ? `
            <button type="button" class="btn btn-google w-full" id="google-login-btn" ${busy ? 'disabled' : ''}>
              ${GOOGLE_ICON_SVG}
              <span>${authTab === 'register' ? 'Đăng ký nhanh với Google' : 'Tiếp tục với Google'}</span>
            </button>
            <div class="auth-divider">hoặc dùng email</div>
          ` : ''}

          <form id="auth-form" class="flex-col gap-3">
            ${authTab === 'register' ? `
              <div class="field">
                <label class="field-label" for="auth-name">Họ và tên</label>
                <input id="auth-name" class="input" type="text" placeholder="Ví dụ: Nguyễn Minh Anh" required autocomplete="name" />
              </div>
              <div class="grid grid-2" style="gap:10px;">
                <div class="field">
                  <label class="field-label" for="auth-grade">Lớp / Khối</label>
                  <select id="auth-grade" class="select">
                    <option value="Lớp 12">Lớp 12 — THPT</option>
                    <option value="Lớp 11">Lớp 11</option>
                    <option value="Lớp 10">Lớp 10</option>
                    <option value="Lớp 9">Lớp 9 — Vào 10</option>
                    <option value="Đại học / Chứng chỉ">Đại học / CC</option>
                  </select>
                </div>
                <div class="field">
                  <label class="field-label" for="auth-school">Trường học</label>
                  <input id="auth-school" class="input" type="text" maxlength="120" placeholder="VD: THPT Chuyên LQD" autocomplete="organization" />
                </div>
              </div>
            ` : ''}

            <div class="field">
              <label class="field-label" for="auth-email">Email</label>
              <input id="auth-email" class="input" type="email" placeholder="hocsinh@gmail.com" required autocomplete="email" />
            </div>

            ${authTab !== 'forgot' ? `
              <div class="field">
                <div class="flex items-center justify-between">
                  <label class="field-label" for="auth-password">Mật khẩu</label>
                  ${authTab === 'login' ? `<button type="button" class="text-xs text-primary fw-600" id="goto-forgot-btn">Quên mật khẩu?</button>` : ''}
                </div>
                <input id="auth-password" class="input" type="password" placeholder="${authTab === 'register' ? 'Tối thiểu 6 ký tự' : 'Nhập mật khẩu'}" required minlength="6" autocomplete="${authTab === 'login' ? 'current-password' : 'new-password'}" />
              </div>
            ` : ''}

            <button type="submit" class="btn btn-primary btn-lg w-full mt-2" ${busy ? 'disabled' : ''}>
              ${busy ? 'Đang xử lý...' : authTab === 'login' ? 'Đăng nhập' : authTab === 'register' ? 'Tạo tài khoản' : 'Gửi email đặt lại'}
            </button>

            ${authTab === 'forgot' ? `
              <button type="button" class="btn btn-ghost w-full" data-auth-tab="login">Quay lại đăng nhập</button>
            ` : ''}
          </form>

          ${showDemo ? `
            <div class="auth-divider">hoặc dùng thử ngay</div>
            <div class="demo-box">
              <div class="demo-box-title">${icon('sparkles', 14, 'text-primary')} Tài khoản Demo có sẵn dữ liệu mẫu:</div>
              <div class="grid grid-2" style="gap:8px;">
                <button type="button" class="btn btn-secondary btn-sm" id="demo-student-btn">${icon('user', 14)} Học sinh mẫu</button>
                <button type="button" class="btn btn-soft btn-sm" id="demo-admin-btn">${icon('shield', 14)} Admin nhập đề</button>
              </div>
              <div class="text-xs text-muted">
                HS: <code>hocsinh@onthihub.vn</code> / <code>123456</code><br/>
                Admin: <code>admin@onthihub.vn</code> / <code>admin123</code>
              </div>
            </div>
          ` : ''}
        </div>
      </section>
    </div>
  `;
}

export function bindAuthEvents() {
  bindSeasonPickerEvents();
  document.getElementById('auth-theme-btn')?.addEventListener('click', toggleTheme);

  document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      authTab = btn.dataset.authTab;
      errorMsg = '';
      infoMsg = '';
      triggerRender();
    });
  });

  document.getElementById('goto-forgot-btn')?.addEventListener('click', () => {
    authTab = 'forgot';
    errorMsg = '';
    infoMsg = '';
    triggerRender();
  });

  const doDemoLogin = async (email, password) => {
    busy = true;
    errorMsg = '';
    triggerRender();
    try {
      state.user = await db.signIn({ email, password });
      await refreshData();
      showToast(`Xin chào ${state.user.full_name}!`, 'success');
      navigate(consumePendingRoute() || (state.user.role === 'admin' ? 'admin' : 'dashboard'));
    } catch (err) {
      errorMsg = err.message || 'Không thể đăng nhập tài khoản Demo.';
    } finally {
      busy = false;
      triggerRender();
    }
  };

  document.getElementById('demo-student-btn')?.addEventListener('click', () => doDemoLogin('hocsinh@onthihub.vn', '123456'));
  document.getElementById('demo-admin-btn')?.addEventListener('click', () => doDemoLogin('admin@onthihub.vn', 'admin123'));

  document.getElementById('google-login-btn')?.addEventListener('click', async () => {
    busy = true;
    errorMsg = '';
    infoMsg = '';
    triggerRender();
    try {
      await db.signInWithGoogle();
    } catch (err) {
      errorMsg = err.message || 'Không thể đăng nhập bằng Google.';
      busy = false;
      triggerRender();
    }
  });

  document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('auth-email')?.value || '';
    const password = document.getElementById('auth-password')?.value || '';
    const fullName = document.getElementById('auth-name')?.value || '';
    const gradeLevel = document.getElementById('auth-grade')?.value || 'Lớp 12';
    const school = document.getElementById('auth-school')?.value || '';

    busy = true;
    errorMsg = '';
    infoMsg = '';
    triggerRender();

    try {
      if (authTab === 'login') {
        state.user = await db.signIn({ email, password });
        await refreshData();
        showToast(`Chào mừng ${state.user.full_name} quay lại!`, 'success');
        navigate(consumePendingRoute() || 'dashboard');
      } else if (authTab === 'register') {
        const res = await db.signUp({ email, password, fullName, gradeLevel, school });
        if (res.needsEmailConfirm) {
          infoMsg = 'Đăng ký thành công! Vui lòng kiểm tra hộp thư email để xác nhận tài khoản trước khi đăng nhập.';
          authTab = 'login';
        } else {
          state.user = res.user;
          await refreshData();
          showToast('Tạo tài khoản thành công! Chúc bạn ôn thi thật tốt.', 'success');
          navigate(consumePendingRoute() || 'dashboard');
        }
      } else {
        await db.resetPassword(email);
        infoMsg = 'Đã gửi email hướng dẫn đặt lại mật khẩu. Vui lòng kiểm tra hộp thư.';
      }
    } catch (err) {
      errorMsg = err.message || 'Đã có lỗi xảy ra, vui lòng thử lại.';
    } finally {
      busy = false;
      triggerRender();
    }
  });
}
