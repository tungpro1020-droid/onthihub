import {
  bindSeasonPickerEvents,
  renderAppAtmosphere,
  renderSeasonPicker,
  renderTopbarLights,
  SANTA_HAT_SVG,
  TET_BLOSSOM_SVG,
} from './atmosphere.js';
import * as db from '../db.js';
import { getTierByXp, renderCfHandle } from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import {
  getDueFlashcardsCount,
  getDueWrongCount,
  navigate,
  refreshData,
  state,
  toggleTheme,
  triggerRender,
} from '../store.js';
import { confirmDialog, openModal, showToast } from '../toast.js';
import { getEffectiveStreak, getInitials } from '../utils.js';
import { openCommandPalette } from './command-palette.js';
import { getPomodoroLabel, isPomodoroRunning, togglePomodoroPanel } from './pomodoro.js';

const ROUTE_TITLES = {
  dashboard: 'Tổng quan ôn thi',
  practice: 'Luyện đề & Giải theo dạng',
  'exam-system': 'Hệ thống đề thi',
  outline: 'Đề cương đề thi',
  exam: 'Phòng thi trực tuyến',
  wrong: 'Sổ tay câu sai',
  flashcards: 'Flashcard ghi nhớ',
  'study-room': 'Phòng tự học',
  ranked: 'Ranked · Thách đấu',
  leaderboard: 'Bảng xếp hạng',
  progress: 'Tiến độ & Thành tích',
  admin: 'Quản trị đề thi',
};

export function renderShell(innerHtml, animateEnter = true) {
  const user = state.user;
  const wrongCount = getDueWrongCount();
  const dueCards = getDueFlashcardsCount();
  const isAdmin = user?.role === 'admin';
  const activeRoute = state.route === 'exam' ? 'practice' : (state.route === 'outline' ? 'exam-system' : state.route);
  const title = ROUTE_TITLES[state.route] || 'ÔnThiHub';
  const tier = getTierByXp(user?.xp_season || 0);

  const navItem = (route, ic, label, badgeHtml = '') => `
    <a href="#/${route}" class="nav-link ${activeRoute === route ? 'active' : ''}" data-nav-link>
      ${icon(ic, 19)}
      <span>${label}</span>
      ${badgeHtml}
    </a>
  `;

  return `
    <div class="app-shell">
      ${renderAppAtmosphere()}
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <aside class="sidebar" id="app-sidebar" aria-label="Điều hướng chính">
        <a href="#/dashboard" class="sidebar-brand">
          <div class="brand-mark">${SANTA_HAT_SVG}${TET_BLOSSOM_SVG}${icon('grad', 22)}</div>
          <div>
            <div class="brand-name">ÔnThiHub</div>
            <div class="brand-tag">Ôn thi thông minh</div>
          </div>
        </a>

        <nav class="sidebar-nav">
          <div class="nav-section-label">Học tập</div>
          ${navItem('dashboard', 'home', 'Tổng quan')}
          ${navItem('practice', 'book', 'Luyện đề')}
          ${navItem('exam-system', 'layers', 'Hệ thống đề thi', state.exams.length > 0 ? `<span class="nav-badge primary">${state.exams.filter((e) => e.is_published !== false || isAdmin).length}</span>` : '')}
          ${navItem('wrong', 'wrong', 'Sổ tay câu sai', wrongCount > 0 ? `<span class="nav-badge">${wrongCount}</span>` : '')}
          ${navItem('flashcards', 'cards', 'Flashcard', dueCards > 0 ? `<span class="nav-badge primary">${dueCards}</span>` : '')}
          ${navItem('study-room', 'coffee', 'Phòng tự học')}
          <a href="#/ranked" class="nav-link nav-link-ranked ${activeRoute === 'ranked' ? 'active' : ''}" data-nav-link>
            ${icon('swords', 19)}
            <span>Ranked · Thách đấu</span>
            <span class="ranked-nav-pill">HOT</span>
          </a>
          ${navItem('leaderboard', 'award', 'Bảng xếp hạng')}
          ${navItem('progress', 'chart', 'Tiến độ & Lịch sử')}

          ${isAdmin ? `
            <div class="nav-section-label">Quản lý</div>
            ${navItem('admin', 'shield', 'Trang Admin')}
          ` : ''}
        </nav>

        <div class="sidebar-footer">
          <button class="backend-pill" id="backend-status-btn" title="Xem trạng thái kết nối dữ liệu">
            <span class="status-dot ${state.backendMode === 'supabase' ? 'live' : 'demo'}"></span>
            <span style="font-weight:600;">${state.backendMode === 'supabase' ? 'Đã kết nối Supabase' : 'Chế độ Demo (Local)'}</span>
            <span style="margin-left:auto;color:var(--text-subtle);">${icon('info', 14)}</span>
          </button>

          <div class="user-card">
            <div class="avatar" style="background:${escapeHtml(user?.avatar_color || '#4F46E5')};">
              ${escapeHtml(getInitials(user?.full_name))}
            </div>
            <div class="user-info">
              <div class="user-name">${isAdmin ? escapeHtml(user?.full_name || 'Admin') : renderCfHandle(user?.full_name, user?.elo_rating || 1200, user?.rated_attempts_count ?? 0)}</div>
              <div class="user-role">${isAdmin ? 'Quản trị viên' : escapeHtml(user?.grade_level || 'Học sinh')}</div>
            </div>
            <button class="btn-icon" id="logout-btn" title="Đăng xuất" aria-label="Đăng xuất">
              ${icon('logout', 17)}
            </button>
          </div>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <button class="btn-icon mobile-menu-btn" id="mobile-menu-btn" aria-label="Mở menu">${icon('menu', 20)}</button>
            <div class="topbar-title">${escapeHtml(title)}</div>
          </div>

          <div class="topbar-right">
            <button type="button" class="cmdk-trigger-btn" id="topbar-cmdk-btn" title="Tìm nhanh đề thi & chức năng (Ctrl+K)" aria-label="Tìm nhanh">
              ${icon('search', 15)}
              <span class="hide-mobile">Tìm nhanh</span>
              <kbd class="cmdk-kbd hide-mobile">Ctrl K</kbd>
            </button>
            ${renderSeasonPicker('topbar')}
            <button class="pomodoro-pill ${isPomodoroRunning() ? 'running' : ''}" id="topbar-pomo-pill" title="Bật đồng hồ tập trung Pomodoro">
              ${icon('timer', 15)}
              <span class="pomo-pill-text hide-mobile">${isPomodoroRunning() ? getPomodoroLabel() : 'Pomodoro'}</span>
            </button>
            <a href="#/leaderboard" class="tier-top-pill hide-mobile" style="background:${tier.bg};color:${tier.color};" title="Hạng mùa & Điểm XP">
              <span>${tier.emoji}</span>
              <span>${Number(user?.xp_season || 0).toLocaleString('vi-VN')} XP</span>
            </a>
            <div class="streak-pill" title="Chuỗi ngày ôn tập liên tiếp${Number(user?.streak_shields || 0) > 0 ? ` • Có ${user.streak_shields} Khiên giữ chuỗi` : ''}">
              ${icon('flame', 15)}
              <span>${getEffectiveStreak(user)}${Number(user?.streak_shields || 0) > 0 ? ` 🛡️` : ''}</span>
            </div>
            <button class="btn-icon" id="theme-toggle-btn" title="Đổi giao diện Sáng / Tối" aria-label="Đổi giao diện">
              ${icon(state.theme === 'dark' ? 'sun' : 'moon', 18)}
            </button>
          </div>
          ${renderTopbarLights()}
        </header>

        <main class="main-content ${animateEnter ? 'view-enter' : ''}">
          ${innerHtml}
        </main>
      </div>

      <nav class="mobile-bottom-nav" aria-label="Điều hướng di động">
        <a href="#/dashboard" class="mobile-nav-item ${activeRoute === 'dashboard' ? 'active' : ''}">${icon('home', 19)}<span>Trang chủ</span></a>
        <a href="#/practice" class="mobile-nav-item ${activeRoute === 'practice' ? 'active' : ''}">${icon('book', 19)}<span>Luyện đề</span></a>
        <a href="#/leaderboard" class="mobile-nav-item ${activeRoute === 'leaderboard' ? 'active' : ''}">${icon('award', 19)}<span>Xếp hạng</span></a>
        <a href="#/wrong" class="mobile-nav-item ${activeRoute === 'wrong' ? 'active' : ''}">${icon('wrong', 19)}<span>Câu sai</span></a>
        <a href="#/flashcards" class="mobile-nav-item ${activeRoute === 'flashcards' ? 'active' : ''}">${icon('cards', 19)}<span>Thẻ nhớ</span></a>
      </nav>
    </div>
  `;
}

export function bindShellEvents() {
  bindSeasonPickerEvents();
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const closeDrawer = () => {
    sidebar?.classList.remove('open');
    backdrop?.classList.remove('open');
  };

  document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
    sidebar?.classList.toggle('open');
    backdrop?.classList.toggle('open');
  });
  backdrop?.addEventListener('click', closeDrawer);
  document.querySelectorAll('[data-nav-link]').forEach((el) => el.addEventListener('click', closeDrawer));

  document.getElementById('theme-toggle-btn')?.addEventListener('click', toggleTheme);
  document.getElementById('topbar-pomo-pill')?.addEventListener('click', togglePomodoroPanel);
  document.getElementById('topbar-cmdk-btn')?.addEventListener('click', openCommandPalette);

  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Đăng xuất',
      message: 'Bạn có chắc muốn đăng xuất khỏi tài khoản hiện tại?',
      confirmText: 'Đăng xuất',
    });
    if (!ok) return;
    await db.signOut();
    state.user = null;
    state.activeExam = null;
    navigate('auth');
    showToast('Đã đăng xuất thành công.', 'info');
  });

  document.getElementById('backend-status-btn')?.addEventListener('click', () => {
    const isLive = state.backendMode === 'supabase';
    openModal({
      title: isLive ? 'Đã kết nối Supabase' : 'Đang chạy chế độ Demo (LocalStorage)',
      bodyHtml: isLive
        ? `<div class="flex-col gap-3">
            <div class="card-soft" style="border-left:4px solid var(--success);">
              <div class="fw-700">Đồng bộ đám mây đang hoạt động</div>
              <p class="text-sm text-secondary" style="margin:6px 0 0;">
                Tài khoản, đề thi, câu sai, flashcard và tiến độ của tất cả học sinh được lưu an toàn trên PostgreSQL của Supabase.
              </p>
            </div>
          </div>`
        : `<div class="flex-col gap-3">
            <p class="text-sm text-secondary" style="margin:0;line-height:1.65;">
              Hiện ứng dụng đang lưu dữ liệu trực tiếp trên trình duyệt của bạn (<code>localStorage</code>) để bạn trải nghiệm đầy đủ mọi tính năng ngay lập tức.
            </p>
            <div class="card-soft">
              <div class="fw-700 text-sm mb-2">Cách bật Backend Supabase miễn phí:</div>
              <ol class="text-sm text-secondary" style="margin:0;padding-left:18px;line-height:1.7;">
                <li>Tạo project miễn phí tại <strong>supabase.com</strong>.</li>
                <li>Chạy file <code>supabase/schema.sql</code> và <code>supabase/seed.sql</code> trong SQL Editor.</li>
                <li>Dán <code>SUPABASE_URL</code> và <code>SUPABASE_ANON_KEY</code> vào <code>js/config.js</code>.</li>
                <li>Đẩy lên GitHub là mọi học sinh dùng chung dữ liệu thật!</li>
              </ol>
            </div>
            <p class="text-xs text-muted" style="margin:0;">Xem chi tiết từng bước trong file <code>GUIDE.md</code>.</p>
          </div>`,
      footerHtml: isLive
        ? `<button class="btn btn-primary" data-modal-close>Đóng</button>`
        : `<button class="btn btn-danger btn-sm" id="reset-demo-btn">Khôi phục dữ liệu mẫu</button>
           <button class="btn btn-primary" data-modal-close>Đã hiểu</button>`,
      onMount: (root, close) => {
        root.querySelector('#reset-demo-btn')?.addEventListener('click', async () => {
          const ok = await confirmDialog({
            title: 'Khôi phục dữ liệu mẫu',
            message: 'Thao tác này sẽ xóa các thay đổi tạm trong trình duyệt và nạp lại đề thi/tài khoản mẫu ban đầu.',
            confirmText: 'Khôi phục',
            danger: true,
          });
          if (!ok) return;
          await db.resetLocalDemoData();
          state.user = null;
          state.activeExam = null;
          close();
          navigate('auth');
          showToast('Đã khôi phục dữ liệu mẫu ban đầu.', 'success');
        });
      },
    });
  });

  // Expose quick refresh helper
  void refreshData;
  void triggerRender;
}
