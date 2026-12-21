import * as db from '../db.js';
import {
  getCodeforcesRank,
  getPublicDisplayName,
  getTierByXp,
  renderCfHandle,
} from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { getSubjectById, navigate, state, triggerRender } from '../store.js';
import { confirmDialog, showToast } from '../toast.js';
import { formatDuration } from '../utils.js';
import {
  ensureChallengesLoaded,
  getCachedChallenges,
  getChallengesError,
  invalidateLeaderboardCache,
  isChallengesLoading,
  launchChallengeById,
  openCreateChallengeModal,
  openUserRatingModal,
} from './leaderboard.js';

let roomFilter = 'all'; // 'all' | 'ongoing' | 'open' | 'mine'

export function renderRankedView() {
  ensureChallengesLoaded();
  const user = state.user;
  const myElo = Math.round(Number(user?.elo_rating || 1200));
  const myEloMax = Math.round(Number(user?.elo_max || myElo));
  const myRated = Number(user?.rated_attempts_count || 0);
  const myCf = getCodeforcesRank(myElo, myRated);
  const tier = getTierByXp(user?.xp_season || 0);

  const challenges = getCachedChallenges() || [];
  const loading = isChallengesLoading() && getCachedChallenges() === null;
  const loadErr = getChallengesError();

  const ongoingCount = challenges.filter((c) => (c.entries || []).length > 0).length;
  const openCount = challenges.length - ongoingCount;
  const mineCount = challenges.filter((c) => c.creator_id === user?.id).length;

  const filtered = challenges.filter((ch) => {
    const hasEntries = (ch.entries || []).length > 0;
    if (roomFilter === 'ongoing') return hasEntries;
    if (roomFilter === 'open') return !hasEntries;
    if (roomFilter === 'mine') return ch.creator_id === user?.id;
    return true;
  });

  return `
    <div class="page-header">
      <div>
        <div class="flex items-center gap-2 flex-wrap">
          <h1 class="page-title">Ranked · Đấu trường Thách đấu</h1>
          <span class="ranked-live-badge"><span class="ranked-status-dot"></span> LIVE</span>
        </div>
        <p class="page-subtitle">Tạo phòng đua điểm + tốc độ cùng bạn bè, nhập mã thách đấu và bứt phá bậc Elo Rating của bạn.</p>
      </div>
      <div class="flex gap-2 flex-wrap">
        <button class="btn btn-secondary btn-sm" id="ranked-goto-lb-btn">${icon('award', 15)} Bảng xếp hạng</button>
        <button class="btn btn-primary btn-sm" id="ranked-create-btn">${icon('plus', 15)} Tạo phòng thách đấu</button>
      </div>
    </div>

    <!-- Glowing Ranked Hero Card -->
    <div class="ranked-hero mb-4">
      <div class="ranked-hero-rank">
        <div class="ranked-elo-orb" style="--elo-color:${myCf.color};">
          <span class="ranked-elo-num">${myRated > 0 ? myElo : '—'}</span>
          <span class="ranked-elo-lbl">ELO</span>
        </div>
        <div>
          <div class="text-xs fw-700" style="text-transform:uppercase;letter-spacing:0.08em;opacity:0.86;">${escapeHtml(myCf.name)}</div>
          <div class="ranked-hero-name">${user?.role === 'admin' ? escapeHtml(user?.full_name || 'Admin') : renderCfHandle(getPublicDisplayName(user), myElo, myRated, 'cf-handle-hero')}</div>
          <div class="flex items-center gap-2 flex-wrap mt-1 text-xs" style="opacity:0.9;">
            <span>${myRated > 0 ? `Max Elo: <strong>${myEloMax}</strong>` : 'Hoàn thành 1 bài tính giờ để mở Elo'}</span>
            <span>•</span>
            <span>${myRated} trận Rated</span>
            <span>•</span>
            <span>${tier.emoji} ${tier.name}</span>
          </div>
        </div>
      </div>

      <div class="ranked-hero-actions">
        <button class="btn ranked-cta-btn" id="ranked-hero-create-btn">${icon('swords', 16)} Tạo phòng mới</button>
        <button class="btn hero-btn-glass" id="ranked-goto-exams-btn">${icon('play', 15)} Thi đề tính Elo</button>
      </div>
    </div>

    <!-- Quick Join by Code + Room Stats -->
    <div class="card mb-4">
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div class="flex items-center gap-2 flex-wrap" style="flex:1;min-width:260px;">
          <input class="input mono" id="ranked-join-code-input" placeholder="Nhập mã phòng (vd: HOA11-AB12)" style="max-width:260px;text-transform:uppercase;" />
          <button class="btn btn-primary" id="ranked-join-code-btn">${icon('play', 15)} Vào thách đấu</button>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <div class="filter-pills">
            <button class="filter-pill ${roomFilter === 'all' ? 'active' : ''}" data-rk-filter="all">Tất cả (${challenges.length})</button>
            <button class="filter-pill ${roomFilter === 'ongoing' ? 'active' : ''}" data-rk-filter="ongoing">Đang diễn ra (${ongoingCount})</button>
            <button class="filter-pill ${roomFilter === 'open' ? 'active' : ''}" data-rk-filter="open">Mới mở (${openCount})</button>
            <button class="filter-pill ${roomFilter === 'mine' ? 'active' : ''}" data-rk-filter="mine">Của tôi (${mineCount})</button>
          </div>
          <button class="btn-icon" id="ranked-refresh-btn" title="Tải lại danh sách phòng">${icon('refresh', 16)}</button>
        </div>
      </div>
    </div>

    ${loadErr ? `
      <div class="card-soft mb-4 flex items-center justify-between gap-2 flex-wrap" style="border-color:var(--danger-border);background:var(--danger-soft);color:var(--danger-text);">
        <span>${escapeHtml(loadErr)}</span>
        <button class="btn btn-secondary btn-sm" id="ranked-retry-btn">Thử lại</button>
      </div>
    ` : ''}

    ${loading ? `
      <div class="card empty-state"><div class="boot-spinner"></div><p class="text-muted">Đang tải sảnh Ranked...</p></div>
    ` : filtered.length === 0 ? `
      <div class="card empty-state mb-4">
        <div class="empty-icon" style="background:rgba(245,158,11,0.14);color:#F59E0B;">${icon('swords', 26)}</div>
        <p class="empty-title">${challenges.length === 0 ? 'Chưa có phòng thách đấu nào đang mở' : 'Không có phòng phù hợp bộ lọc'}</p>
        <p class="empty-desc">${challenges.length === 0 ? 'Hãy tạo phòng đầu tiên và gửi mã cho bạn bè cùng đua điểm + tốc độ ngay tối nay!' : 'Đổi bộ lọc sang "Tất cả" hoặc tạo một phòng thách đấu mới.'}</p>
        <button class="btn btn-primary btn-sm mt-2" id="ranked-empty-create-btn">${icon('plus', 15)} Tạo phòng ngay</button>
      </div>
    ` : `
      <div class="grid grid-2 mb-4">
        ${filtered.map((ch) => {
          const sub = getSubjectById(ch.subject_id);
          const entries = ch.entries || [];
          const isOngoing = entries.length > 0;
          const myEntry = entries.find((e) => e.user_id === user?.id);
          const hasOtherEntries = entries.some((e) => e.user_id !== user?.id);
          const canDel = user?.role === 'admin' || (ch.creator_id === user?.id && !hasOtherEntries);
          return `
            <div class="card card-hover ranked-room-card flex-col gap-3">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="flex items-center gap-2 flex-wrap mb-1">
                    <span class="ranked-status-pill ${isOngoing ? 'ongoing' : 'open'}">
                      <span class="ranked-status-dot"></span>
                      ${isOngoing ? `Đang diễn ra (${entries.length})` : 'Mới mở'}
                    </span>
                    <span class="badge badge-primary mono" style="font-size:12px;">${escapeHtml(ch.code)}</span>
                    ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                  </div>
                  <h3 class="exam-card-title">${escapeHtml(ch.title)}</h3>
                  <div class="text-xs text-muted mt-1">
                    ${ch.question_ids.length} câu • ${ch.duration_minutes} phút • Tạo bởi <strong>${escapeHtml(ch.creator_label || 'Học sinh')}</strong>
                  </div>
                </div>
                <div class="flex gap-1">
                  <button class="btn-icon" data-rk-copy="${escapeHtml(ch.code)}" title="Sao chép mã phòng">${icon('copy', 16)}</button>
                  ${canDel ? `<button class="btn-icon" data-rk-del="${escapeHtml(ch.id)}" title="Xóa phòng">${icon('trash', 16)}</button>` : ''}
                </div>
              </div>

              <div class="card-soft" style="padding:10px 12px;">
                <div class="text-xs fw-700 text-muted mb-2">BẢNG XẾP HẠNG PHÒNG ĐẤU (${entries.length} bạn)</div>
                ${entries.length === 0 ? `<div class="text-xs text-muted">Chưa có ai nộp bài — hãy là người mở màn!</div>` : entries.slice(0, 5).map((e, i) => `
                  <div class="flex items-center justify-between gap-2 text-sm" style="padding:5px 0;${i > 0 ? 'border-top:1px solid var(--border);' : ''}">
                    <div class="flex items-center gap-2">
                      <span class="fw-700" style="width:22px;">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}</span>
                      <button type="button" class="cf-handle-btn fw-600" data-rk-profile="${escapeHtml(e.user_id)}">${renderCfHandle(e.display_name, e.elo_rating || 1200, e.rated_attempts_count ?? 0)}</button>${e.user_id === user?.id ? ' <span class="badge badge-primary" style="font-size:9.5px;padding:0 5px;">Bạn</span>' : ''}
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="text-xs text-muted mono">${formatDuration(e.duration_seconds)}</span>
                      <span class="badge ${Number(e.score) >= 8 ? 'badge-success' : 'badge-warning'}">${Number(e.score).toFixed(1)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>

              <button class="btn btn-primary w-full" data-rk-start="${escapeHtml(ch.id)}">
                ${icon('play', 15)} ${myEntry ? `Luyện lại (Điểm chính thức: ${Number(myEntry.score).toFixed(1)})` : 'Nhận thách đấu ngay'}
              </button>
            </div>
          `;
        }).join('')}
      </div>
    `}

    <!-- Compact Rules Card -->
    <div class="card-soft">
      <div class="fw-700 text-sm mb-2">${icon('shield', 15, 'text-primary')} Quy tắc Đấu trường Ranked</div>
      <div class="grid grid-3 text-xs text-secondary" style="gap:10px;line-height:1.6;">
        <div><strong>1. Công bằng tuyệt đối:</strong> Chỉ lần nộp đầu tiên của mỗi phòng được ghi lên bảng đấu chính thức.</div>
        <div><strong>2. Trộn đề 3 phần:</strong> Câu hỏi & đáp án tự trộn ngẫu nhiên nhưng giữ thứ tự Trắc nghiệm → Đúng/Sai → Trả lời ngắn.</div>
        <div><strong>3. Tăng/giảm Elo:</strong> Điểm Elo thay đổi theo thực lực so với độ khó đề; mỗi tài khoản tạo tối đa 5 phòng/ngày.</div>
      </div>
    </div>
  `;
}

export function bindRankedEvents() {
  document.getElementById('ranked-goto-lb-btn')?.addEventListener('click', () => navigate('leaderboard'));
  document.getElementById('ranked-goto-exams-btn')?.addEventListener('click', () => navigate('exam-system'));

  const openCreate = () => openCreateChallengeModal();
  document.getElementById('ranked-create-btn')?.addEventListener('click', openCreate);
  document.getElementById('ranked-hero-create-btn')?.addEventListener('click', openCreate);
  document.getElementById('ranked-empty-create-btn')?.addEventListener('click', openCreate);

  const doRefresh = () => {
    invalidateLeaderboardCache();
    ensureChallengesLoaded(true);
  };
  document.getElementById('ranked-refresh-btn')?.addEventListener('click', doRefresh);
  document.getElementById('ranked-retry-btn')?.addEventListener('click', doRefresh);

  document.querySelectorAll('[data-rk-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      roomFilter = btn.dataset.rkFilter;
      triggerRender();
    });
  });

  const joinByCode = () => {
    const raw = (document.getElementById('ranked-join-code-input')?.value || '').trim().toUpperCase();
    if (!raw) return showToast('Vui lòng nhập mã phòng thách đấu.', 'warning');
    const found = (getCachedChallenges() || []).find((c) => c.code.toUpperCase() === raw);
    if (!found) return showToast(`Không tìm thấy phòng có mã "${raw}".`, 'error');
    launchChallengeById(found.id);
  };
  document.getElementById('ranked-join-code-btn')?.addEventListener('click', joinByCode);
  document.getElementById('ranked-join-code-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinByCode();
  });

  document.querySelectorAll('[data-rk-start]').forEach((btn) => {
    btn.addEventListener('click', () => launchChallengeById(btn.dataset.rkStart));
  });

  document.querySelectorAll('[data-rk-profile]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uidTarget = btn.dataset.rkProfile;
      if (uidTarget) openUserRatingModal(uidTarget);
    });
  });

  document.querySelectorAll('[data-rk-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.rkCopy;
      try {
        await navigator.clipboard.writeText(code);
        showToast(`Đã sao chép mã phòng: ${code}`, 'success');
      } catch {
        showToast(`Mã phòng: ${code}`, 'info');
      }
    });
  });

  document.querySelectorAll('[data-rk-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xóa phòng thách đấu',
        message: 'Xóa phòng này cùng bảng điểm thách đấu bên trong?',
        confirmText: 'Xóa phòng',
        danger: true,
      });
      if (!ok) return;
      try {
        await db.deleteChallenge(btn.dataset.rkDel);
        invalidateLeaderboardCache();
        showToast('Đã xóa phòng thách đấu.', 'info');
        ensureChallengesLoaded(true);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
