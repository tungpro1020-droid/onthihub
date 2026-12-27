import * as db from '../db.js';
import {
  getCodeforcesRank,
  getPublicDisplayName,
  getTierByXp,
  renderCfHandle,
} from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { getSubjectById, navigate, refreshData, state, triggerRender } from '../store.js';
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

let roomFilter = 'all'; // 'all' | 'ongoing' | 'open' | 'settled' | 'mine'
let countdownTimer = null;

function isRoomSettled(ch) {
  if (!ch) return false;
  if (ch.status === 'settled') return true;
  if (ch.expires_at && new Date(ch.expires_at).getTime() <= Date.now()) return true;
  return false;
}

function formatCountdown(expiresAt) {
  if (!expiresAt) return '';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Đã hết giờ';
  const totalSec = Math.floor(diffMs / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d} ngày ${h}g`;
  if (h > 0) return `${h}g ${m}p`;
  if (m > 0) return `${m}p ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function stopCountdownLoop() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startCountdownLoop() {
  stopCountdownLoop();
  countdownTimer = setInterval(() => {
    if (state.route !== 'ranked') {
      stopCountdownLoop();
      return;
    }
    const nodes = document.querySelectorAll('[data-rk-countdown]');
    if (!nodes.length) return;
    let anyExpired = false;
    nodes.forEach((el) => {
      const iso = el.getAttribute('data-rk-countdown');
      const msLeft = new Date(iso).getTime() - Date.now();
      if (msLeft <= 0) {
        anyExpired = true;
        el.textContent = 'Đang chốt Elo...';
        el.classList.add('is-urgent');
      } else {
        el.textContent = `Còn ${formatCountdown(iso)}`;
        el.classList.toggle('is-urgent', msLeft < 15 * 60 * 1000);
      }
    });
    if (anyExpired) {
      stopCountdownLoop();
      invalidateLeaderboardCache();
      ensureChallengesLoaded(true);
    }
  }, 1000);
}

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

  const settledCount = challenges.filter((c) => isRoomSettled(c)).length;
  const ongoingCount = challenges.filter((c) => !isRoomSettled(c) && (c.entries || []).length > 0).length;
  const openCount = challenges.filter((c) => !isRoomSettled(c) && (c.entries || []).length === 0).length;
  const mineCount = challenges.filter((c) => c.creator_id === user?.id).length;

  const filtered = challenges.filter((ch) => {
    const settled = isRoomSettled(ch);
    const hasEntries = (ch.entries || []).length > 0;
    if (roomFilter === 'ongoing') return !settled && hasEntries;
    if (roomFilter === 'open') return !settled && !hasEntries;
    if (roomFilter === 'settled') return settled;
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
        <p class="page-subtitle">Đua điểm + tốc độ có thời hạn đóng phòng — hết giờ tự động chốt xếp hạng & chia Elo đối kháng công bằng.</p>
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
            <button class="filter-pill ${roomFilter === 'settled' ? 'active' : ''}" data-rk-filter="settled">Đã kết thúc (${settledCount})</button>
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
        <p class="empty-desc">${challenges.length === 0 ? 'Hãy tạo phòng đầu tiên, chọn giờ đóng phòng & gửi mã cho bạn bè cùng đua điểm!' : 'Đổi bộ lọc sang "Tất cả" hoặc tạo một phòng thách đấu mới.'}</p>
        <button class="btn btn-primary btn-sm mt-2" id="ranked-empty-create-btn">${icon('plus', 15)} Tạo phòng ngay</button>
      </div>
    ` : `
      <div class="grid grid-2 mb-4">
        ${filtered.map((ch) => {
          const sub = getSubjectById(ch.subject_id);
          const entries = ch.entries || [];
          const settled = isRoomSettled(ch);
          const isOngoing = !settled && entries.length > 0;
          const myEntry = entries.find((e) => e.user_id === user?.id);
          const hasOtherEntries = entries.some((e) => e.user_id !== user?.id);
          const isCreator = ch.creator_id === user?.id;
          const isAdmin = user?.role === 'admin';
          const canCloseEarly = !settled && (isAdmin || (isCreator && entries.length >= 2));
          const canDel = isAdmin || (!settled && isCreator && !hasOtherEntries);
          const msLeft = ch.expires_at ? new Date(ch.expires_at).getTime() - Date.now() : 0;
          const expStr = ch.expires_at ? new Date(ch.expires_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : '';
          const settledStr = ch.settled_at ? new Date(ch.settled_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }) : expStr;

          return `
            <div class="card card-hover ranked-room-card ${settled ? 'is-settled' : ''} flex-col gap-3">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <div class="flex items-center gap-2 flex-wrap mb-1">
                    <span class="ranked-status-pill ${settled ? 'settled' : isOngoing ? 'ongoing' : 'open'}">
                      <span class="ranked-status-dot"></span>
                      ${settled ? (ch.ended_early ? 'Đã chốt sớm' : 'Đã kết thúc') : isOngoing ? `Đang diễn ra (${entries.length})` : 'Mới mở'}
                    </span>
                    ${!settled && ch.expires_at ? `
                      <span class="ranked-countdown-pill ${msLeft < 15 * 60 * 1000 ? 'is-urgent' : ''}" data-rk-countdown="${escapeHtml(ch.expires_at)}" title="Đóng phòng lúc ${escapeHtml(expStr)}">
                        Còn ${formatCountdown(ch.expires_at)}
                      </span>
                    ` : ''}
                    <span class="badge badge-primary mono" style="font-size:12px;">${escapeHtml(ch.code)}</span>
                    ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                  </div>
                  <h3 class="exam-card-title">${escapeHtml(ch.title)}</h3>
                  <div class="text-xs text-muted mt-1">
                    ${ch.question_ids.length} câu • ${ch.duration_minutes} phút • Tạo bởi <strong>${escapeHtml(ch.creator_label || 'Học sinh')}</strong>
                    ${settled
                      ? ` • Chốt lúc <strong>${escapeHtml(settledStr)}</strong>`
                      : expStr ? ` • Đóng lúc <strong>${escapeHtml(expStr)}</strong>` : ''}
                  </div>
                </div>
                <div class="flex gap-1">
                  <button class="btn-icon" data-rk-copy="${escapeHtml(ch.code)}" title="Sao chép mã phòng">${icon('copy', 16)}</button>
                  ${canDel ? `<button class="btn-icon" data-rk-del="${escapeHtml(ch.id)}" title="Xóa phòng">${icon('trash', 16)}</button>` : ''}
                </div>
              </div>

              <div class="card-soft" style="padding:10px 12px;">
                <div class="flex items-center justify-between gap-2 mb-2">
                  <span class="text-xs fw-700 text-muted">${settled ? `KẾT QUẢ CHỐT ELO (${entries.length} bạn)` : `BẢNG TẠM THỜI (${entries.length} bạn)`}</span>
                  ${!settled ? `<span class="text-xs text-muted">Elo chốt khi đóng phòng</span>` : ''}
                </div>
                ${entries.length === 0 ? `<div class="text-xs text-muted">Chưa có ai nộp bài${settled ? ' khi phòng kết thúc.' : ' — hãy là người mở màn!'}</div>` : entries.slice(0, 8).map((e, i) => `
                  <div class="flex items-center justify-between gap-2 text-sm" style="padding:5px 0;${i > 0 ? 'border-top:1px solid var(--border);' : ''}">
                    <div class="flex items-center gap-2" style="min-width:0;">
                      <span class="fw-700" style="width:22px;flex-shrink:0;">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}</span>
                      <button type="button" class="cf-handle-btn fw-600" data-rk-profile="${escapeHtml(e.user_id)}">${renderCfHandle(e.display_name, e.elo_rating || 1200, e.rated_attempts_count ?? 0)}</button>${e.user_id === user?.id ? ' <span class="badge badge-primary" style="font-size:9.5px;padding:0 5px;">Bạn</span>' : ''}
                    </div>
                    <div class="flex items-center gap-2" style="flex-shrink:0;">
                      ${settled
                        ? (e.elo_delta !== null && e.elo_delta !== undefined
                          ? `<span class="rk-elo-chip ${Number(e.elo_delta) >= 0 ? 'pos' : 'neg'}" title="${e.elo_before} → ${e.elo_after}">${Number(e.elo_delta) >= 0 ? '+' : ''}${e.elo_delta} Elo</span>`
                          : `<span class="text-xs text-muted" title="Không đủ điều kiện tính Elo">—</span>`)
                        : (e.is_eligible_elo === false ? `<span class="text-xs text-muted" title="Không tính Elo (bỏ >50% hoặc đã xem đáp án)">Không Elo</span>` : '')}
                      <span class="text-xs text-muted mono">${formatDuration(e.duration_seconds)}</span>
                      <span class="badge ${Number(e.score) >= 8 ? 'badge-success' : 'badge-warning'}">${Number(e.score).toFixed(1)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>

              <div class="flex gap-2 flex-wrap">
                ${settled ? `
                  <button class="btn btn-secondary w-full" disabled style="opacity:0.75;">
                    ${icon('checkCircle', 15)} Đã chốt kết quả & Elo
                  </button>
                ` : `
                  <button class="btn btn-primary" style="flex:1;min-width:160px;" data-rk-start="${escapeHtml(ch.id)}">
                    ${icon('play', 15)} ${myEntry ? `Luyện lại (Điểm tạm: ${Number(myEntry.score).toFixed(1)})` : 'Nhận thách đấu ngay'}
                  </button>
                  ${canCloseEarly ? `
                    <button class="btn btn-secondary" data-rk-close="${escapeHtml(ch.id)}" title="Chốt bảng xếp hạng & chia Elo đối kháng ngay">
                      ${icon('flag', 15)} Chốt & đóng sớm
                    </button>
                  ` : ''}
                `}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `}

    <!-- Compact Rules Card -->
    <div class="card-soft">
      <div class="fw-700 text-sm mb-2">${icon('shield', 15, 'text-primary')} Quy tắc Đấu trường Ranked</div>
      <div class="grid grid-3 text-xs text-secondary" style="gap:10px;line-height:1.6;">
        <div><strong>1. Đóng phòng & chốt Elo công bằng:</strong> Lúc nộp bài chỉ lưu điểm & hạng tạm. Đúng giờ kết thúc (hoặc chủ phòng chốt sớm khi có ≥ 2 bạn), Elo đối kháng mới tính đồng loạt cho tất cả.</div>
        <div><strong>2. Trộn đề giữ thứ tự phần:</strong> Câu hỏi & đáp án tự trộn nhưng giữ đúng thứ tự Trắc nghiệm → Đúng/Sai → Trả lời ngắn.</div>
        <div><strong>3. Công bằng tuyệt đối:</strong> Chỉ lần nộp đầu tiên được ghi lên phòng; bài nộp sau khi hết hạn hoặc xem đáp án trước trong 24h sẽ không tính Elo.</div>
      </div>
    </div>
  `;
}

export function bindRankedEvents() {
  startCountdownLoop();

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

  document.querySelectorAll('[data-rk-close]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Chốt & đóng phòng thách đấu ngay?',
        message: 'Sau khi chốt, phòng sẽ ngừng nhận thêm bài mới và hệ thống sẽ tính điểm Elo đối kháng đồng loạt cho tất cả thí sinh đủ điều kiện.',
        confirmText: 'Chốt & tính Elo ngay',
      });
      if (!ok) return;
      try {
        const res = await db.closeChallengeRoom(btn.dataset.rkClose);
        if (!res?.ok) {
          showToast(res?.error || 'Không thể đóng phòng.', 'error');
          return;
        }
        invalidateLeaderboardCache();
        await refreshData();
        roomFilter = 'settled';
        showToast(`Đã chốt phòng & cập nhật Elo cho ${res.rated_count || 0} thí sinh!`, 'success', 5000);
        ensureChallengesLoaded(true);
      } catch (err) {
        showToast(err.message || 'Lỗi chốt phòng.', 'error');
      }
    });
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
