import * as db from '../db.js';
import {
  daysLeftInSeason,
  formatSeasonLabel,
  formatStudyHours,
  getCategoryMetricDisplay,
  getPublicDisplayName,
  getTierByXp,
  LEADERBOARD_CATEGORIES,
  MAX_STREAK_SHIELDS,
  SHIELD_COST_XP,
  sortRowsByCategory,
  TIERS,
} from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { getQuestionById, getSubjectById, refreshData, state, triggerRender } from '../store.js';
import { confirmDialog, openModal, showToast } from '../toast.js';
import { formatDuration, getInitials, shuffle } from '../utils.js';
import { startExamSession } from './exam.js';

let lbTab = 'ranking'; // 'ranking' | 'challenges'
let categoryId = 'overall';
let scope = 'season'; // 'season' | 'all'
let subjectFilter = 'all';
let gradeFilter = 'all';
let cachedRows = null;
let cachedChallenges = null;
let loadingLb = false;
let loadError = '';
let lastFetchKey = '';

function getFetchKey() {
  return `${scope}|${subjectFilter}|${gradeFilter}|${state.user?.id}|${state.user?.xp_total}|${state.user?.show_on_leaderboard}|${state.user?.use_nickname}|${state.user?.nickname}`;
}

export function invalidateLeaderboardCache() {
  cachedRows = null;
  cachedChallenges = null;
  lastFetchKey = '';
}

async function ensureLeaderboardLoaded() {
  const key = getFetchKey();
  if (cachedRows && cachedChallenges && lastFetchKey === key) return;
  if (loadingLb) return;
  loadingLb = true;
  loadError = '';
  try {
    const [rows, chs] = await Promise.all([
      db.getLeaderboard({ scope, subjectId: subjectFilter, gradeLevel: gradeFilter }, state.user),
      db.getChallengesWithEntries(),
    ]);
    cachedRows = rows;
    cachedChallenges = chs;
    lastFetchKey = key;
  } catch (err) {
    loadError = err.message || 'Không tải được bảng xếp hạng.';
    cachedRows = [];
    cachedChallenges = [];
    lastFetchKey = key;
  } finally {
    loadingLb = false;
    if (state.route === 'leaderboard') triggerRender();
  }
}

function openPrivacyModal() {
  const u = state.user;
  openModal({
    title: 'Hiển thị trên Bảng xếp hạng & Quyền riêng tư',
    bodyHtml: `
      <form id="lb-privacy-form" class="flex-col gap-3">
        <label class="card-soft flex items-center gap-3" style="cursor:pointer;">
          <input type="checkbox" name="show_on_leaderboard" ${u.show_on_leaderboard !== false ? 'checked' : ''} />
          <div>
            <div class="fw-700 text-sm">Hiển thị tôi trên Bảng xếp hạng</div>
            <div class="text-xs text-muted">Tắt tùy chọn này nếu bạn muốn tự ôn tập riêng tư (chỉ mình bạn thấy hạng của bạn).</div>
          </div>
        </label>

        <div class="field">
          <label class="field-label">Biệt danh (Nickname)</label>
          <input class="input" name="nickname" maxlength="32" value="${escapeHtml(u.nickname || '')}" placeholder="Ví dụ: CáHeoHọcToán, MinhAnh2k9..." />
        </div>

        <label class="flex items-center gap-2 text-sm" style="cursor:pointer;">
          <input type="checkbox" name="use_nickname" ${u.use_nickname ? 'checked' : ''} />
          <span>Dùng <strong>Biệt danh</strong> thay cho tên thật trên bảng xếp hạng</span>
        </label>

        <div class="field">
          <label class="field-label">Môn học yêu thích</label>
          <select class="select" name="favorite_subject_id">
            <option value="">— Chưa chọn —</option>
            ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${u.favorite_subject_id === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>

        <div class="card-soft text-xs text-muted">
          <strong>Xem trước tên hiển thị:</strong> <span id="lb-name-preview" class="fw-700 text-primary">${escapeHtml(getPublicDisplayName(u))}</span>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" data-modal-close>Hủy</button>
      <button class="btn btn-primary" id="save-lb-privacy-btn">${icon('save', 15)} Lưu cài đặt</button>
    `,
    onMount: (root, close) => {
      const form = root.querySelector('#lb-privacy-form');
      const prevEl = root.querySelector('#lb-name-preview');
      const updatePrev = () => {
        prevEl.textContent = form.use_nickname.checked && form.nickname.value.trim()
          ? form.nickname.value.trim()
          : (u.full_name || 'Học sinh');
      };
      form.nickname.addEventListener('input', updatePrev);
      form.use_nickname.addEventListener('change', updatePrev);

      root.querySelector('#save-lb-privacy-btn')?.addEventListener('click', async () => {
        try {
          state.user = await db.updateProfile(u.id, {
            show_on_leaderboard: form.show_on_leaderboard.checked,
            nickname: form.nickname.value.trim(),
            use_nickname: form.use_nickname.checked,
            favorite_subject_id: form.favorite_subject_id.value || null,
          });
          invalidateLeaderboardCache();
          close();
          showToast('Đã cập nhật cài đặt hiển thị bảng xếp hạng!', 'success');
          triggerRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    },
  });
}

function openCreateChallengeModal() {
  const publishedExams = state.exams.filter((e) => e.is_published !== false);
  openModal({
    title: 'Tạo phòng thách đấu bạn bè',
    bodyHtml: `
      <form id="ch-create-form" class="flex-col gap-3">
        <div class="field">
          <label class="field-label">Tên phòng thách đấu *</label>
          <input class="input" name="title" required placeholder="Ví dụ: Đua tốc độ Đạo hàm tối nay!" />
        </div>
        <div class="field">
          <label class="field-label">Nguồn đề thi</label>
          <select class="select" name="source_type" id="ch-src-type">
            <option value="exam">Chọn từ đề thi có sẵn</option>
            <option value="random">Trộn ngẫu nhiên câu hỏi theo môn</option>
          </select>
        </div>

        <div id="ch-exam-wrap" class="field">
          <label class="field-label">Chọn đề thi</label>
          <select class="select" name="exam_id">
            ${publishedExams.map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.title)} (${state.questions.filter((q) => q.exam_id === e.id).length} câu)</option>`).join('')}
          </select>
        </div>

        <div id="ch-random-wrap" class="grid grid-2" style="display:none;">
          <div class="field">
            <label class="field-label">Môn học</label>
            <select class="select" name="subject_id">
              ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Số câu hỏi</label>
            <select class="select" name="question_count">
              <option value="5">5 câu nhanh</option>
              <option value="10" selected>10 câu</option>
              <option value="15">15 câu</option>
            </select>
          </div>
        </div>

        <div class="field">
          <label class="field-label">Thời gian giới hạn (phút)</label>
          <input class="input" type="number" name="duration_minutes" min="3" max="120" value="15" />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" data-modal-close>Hủy</button>
      <button class="btn btn-primary" id="save-ch-btn">${icon('sparkles', 15)} Tạo phòng & Lấy mã</button>
    `,
    onMount: (root, close) => {
      const form = root.querySelector('#ch-create-form');
      const srcType = root.querySelector('#ch-src-type');
      srcType.addEventListener('change', () => {
        root.querySelector('#ch-exam-wrap').style.display = srcType.value === 'exam' ? 'flex' : 'none';
        root.querySelector('#ch-random-wrap').style.display = srcType.value === 'random' ? 'grid' : 'none';
      });
      root.querySelector('#save-ch-btn')?.addEventListener('click', async () => {
        const title = form.title.value.trim();
        if (!title) return showToast('Vui lòng đặt tên phòng thách đấu.', 'warning');

        let qIds = [];
        let examId = null;
        let subId = null;
        if (srcType.value === 'exam') {
          examId = form.exam_id.value;
          const ex = state.exams.find((e) => e.id === examId);
          subId = ex?.subject_id || null;
          qIds = state.questions.filter((q) => q.exam_id === examId).map((q) => q.id);
        } else {
          subId = form.subject_id.value;
          const cnt = Number(form.question_count.value) || 10;
          qIds = shuffle(state.questions.filter((q) => q.subject_id === subId && q.is_published !== false))
            .slice(0, cnt)
            .map((q) => q.id);
        }

        if (!qIds.length) return showToast('Nguồn đề này chưa có câu hỏi nào.', 'warning');
        const sub = getSubjectById(subId);
        try {
          const created = await db.createChallenge(state.user, {
            title,
            exam_id: examId,
            subject_id: subId,
            subject_code: sub?.code || 'THI',
            question_ids: qIds,
            duration_minutes: Number(form.duration_minutes.value) || 15,
          });
          invalidateLeaderboardCache();
          close();
          showToast(`Đã tạo phòng ${created.code}! Chia sẻ mã này cho bạn bè nhé.`, 'success', 4500);
          triggerRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    },
  });
}

function openTierGuideModal() {
  openModal({
    title: 'Hệ thống Hạng bậc mùa giải & Điểm XP',
    bodyHtml: `
      <div class="flex-col gap-3">
        <p class="text-sm text-secondary" style="margin:0;">
          Điểm <strong>XP Mùa</strong> được đặt lại mỗi tháng để học sinh mới luôn có cơ hội leo top, trong khi <strong>Tổng XP</strong> được lưu trọn đời!
        </p>
        <div class="grid grid-2" style="gap:8px;">
          ${TIERS.map((t) => `
            <div class="card-soft flex items-center gap-3" style="padding:10px 12px;border-left:4px solid ${t.color};">
              <span style="font-size:22px;">${t.emoji}</span>
              <div>
                <div class="fw-700 text-sm">${t.name}</div>
                <div class="text-xs text-muted">Từ ${t.minXp.toLocaleString('vi-VN')} XP</div>
              </div>
            </div>
          `).join('')}
        </div>
        <div class="card-soft text-xs text-secondary" style="line-height:1.75;">
          <strong>Cách kiếm XP công bằng (chống cày điểm):</strong><br/>
          • Đúng câu Dễ / TB / Khó: <strong>+8 / +10 / +15 XP</strong> (Đúng/Sai 4 ý: tối đa <strong>+20 XP</strong>; câu bỏ trống = <strong>0 XP</strong>)<br/>
          • <strong>Combo</strong> đúng liên tiếp ≥3 / ≥5 / ≥10 câu: thưởng <strong>+5 / +10 / +15 XP/câu</strong><br/>
          • Hoàn thành đề thi lần đầu (≥50% câu, đủ thời gian): <strong>+25 XP</strong> • Đạt 10/10: thưởng thêm <strong>+40 XP</strong><br/>
          • <strong>Làm lại cùng câu hỏi:</strong> lần đầu <strong>100% XP</strong>, ngày hôm sau <strong>30% XP</strong>, làm lại trong cùng ngày <strong>0 XP</strong><br/>
          • <strong>Trần XP mỗi ngày:</strong> tối đa <strong>500 XP/ngày</strong> (Flashcard đến hạn & bộ ≥3 thẻ: tối đa <strong>150 XP/ngày</strong>)<br/>
          • <strong>Diệt câu sai:</strong> thưởng <strong>+10 XP/câu</strong> (1 lần duy nhất) khi làm đúng lại sau <strong>≥6 giờ</strong><br/>
          • <strong>Pomodoro:</strong> xác thực thời gian thực ở máy chủ (tối đa <strong>8 phiên/ngày</strong>)<br/>
          • <strong>Chế độ Xem giải ngay:</strong> giảm XP (50% tối đa), không tính <strong>Điểm TB / BXH / điểm tuyệt đối</strong><br/>
          • <strong>Phòng thách đấu:</strong> chỉ tính <strong>lần nộp đầu tiên</strong> làm điểm chính thức; tối đa tạo 5 phòng/ngày<br/>
          • Đổi <strong>${SHIELD_COST_XP} XP</strong> lấy 1 <strong>Khiên giữ chuỗi</strong> (tự bảo vệ streak khi bận 1 ngày).
        </div>
      </div>
    `,
    footerHtml: `<button class="btn btn-primary" data-modal-close>Đã hiểu</button>`,
  });
}

function renderPodium(topThree, cat) {
  if (!topThree.length) return '';
  // Visual order on desktop: [2nd, 1st, 3rd]
  const ordered = [
    topThree[1] ? { row: topThree[1], rank: 2 } : null,
    topThree[0] ? { row: topThree[0], rank: 1 } : null,
    topThree[2] ? { row: topThree[2], rank: 3 } : null,
  ].filter(Boolean);

  return `
    <div class="podium-grid mb-4">
      ${ordered.map(({ row, rank }) => {
        const tier = getTierByXp(row.xp_season || row.xp_total);
        const metric = getCategoryMetricDisplay(cat.id, row);
        const title = cat.titles[rank - 1] || `Top ${rank}`;
        const medal = rank === 1 ? '👑' : rank === 2 ? '🥈' : '🥉';
        return `
          <div class="card podium-card rank-${rank} ${row.is_me ? 'is-me' : ''}">
            <div class="podium-crown">${medal}</div>
            <div class="podium-avatar-wrap rank-${rank}">
              <div class="avatar podium-avatar" style="background:${escapeHtml(row.avatar_color || '#4F46E5')};">
                ${escapeHtml(getInitials(row.display_name))}
              </div>
              <span class="podium-rank-num">#${rank}</span>
            </div>
            <div class="podium-title-pill rank-${rank}">${escapeHtml(title)}</div>
            <div class="podium-name">${escapeHtml(row.display_name)}${row.is_me ? ' <span class="badge badge-primary" style="font-size:10px;padding:1px 6px;">Bạn</span>' : ''}</div>
            <div class="text-xs text-muted">${escapeHtml(row.grade_level)} • ${tier.emoji} ${tier.name}</div>
            <div class="podium-metric">${escapeHtml(metric.main)}</div>
            <div class="text-xs text-muted">${escapeHtml(metric.sub)}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function renderLeaderboardView() {
  ensureLeaderboardLoaded();
  const user = state.user;
  const seasonXp = Number(user?.xp_season || 0);
  const tier = getTierByXp(seasonXp);
  const shields = Number(user?.streak_shields || 0);
  const activeCat = LEADERBOARD_CATEGORIES.find((c) => c.id === categoryId) || LEADERBOARD_CATEGORIES[0];

  const rawRows = cachedRows || [];
  const sortedRows = sortRowsByCategory(rawRows, categoryId, scope);
  const myIndex = sortedRows.findIndex((r) => r.is_me);
  const myRow = myIndex >= 0 ? sortedRows[myIndex] : null;
  const aboveRow = myIndex > 0 ? sortedRows[myIndex - 1] : null;
  const topThree = sortedRows.slice(0, 3);
  const challenges = cachedChallenges || [];

  const gradeOptions = ['all', 'Lớp 12', 'Lớp 11', 'Lớp 10', 'Lớp 9', 'Đại học / Chứng chỉ'];

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Bảng xếp hạng & Thách đấu</h1>
        <p class="page-subtitle">${formatSeasonLabel()} • Còn <strong>${daysLeftInSeason()} ngày</strong> kết thúc mùa giải (reset XP mùa đầu tháng mới).</p>
      </div>
      <div class="flex gap-2 flex-wrap">
        <button class="btn btn-secondary btn-sm" id="lb-tier-guide-btn">${icon('info', 15)} Cách tính XP & Hạng</button>
        <button class="btn btn-secondary btn-sm" id="lb-privacy-btn">${icon('user', 15)} ${user?.use_nickname ? `Biệt danh: ${escapeHtml(user.nickname)}` : 'Tên & Quyền riêng tư'}</button>
        <div class="tabs">
          <button class="tab-btn ${lbTab === 'ranking' ? 'active' : ''}" data-lb-tab="ranking">${icon('award', 15)} Xếp hạng</button>
          <button class="tab-btn ${lbTab === 'challenges' ? 'active' : ''}" data-lb-tab="challenges">${icon('sparkles', 15)} Thách đấu (${challenges.length})</button>
        </div>
      </div>
    </div>

    <!-- Personal Rank / Tier / Streak Shield Strip -->
    <div class="lb-hero mb-4">
      <div class="lb-tier-badge" style="background:${tier.bg};color:${tier.color};">
        <span style="font-size:30px;line-height:1;">${tier.emoji}</span>
        <div>
          <div class="text-xs fw-700" style="text-transform:uppercase;letter-spacing:0.06em;opacity:0.8;">Hạng mùa của bạn</div>
          <div style="font-size:19px;font-weight:800;line-height:1.2;">${tier.name}</div>
        </div>
      </div>

      <div style="flex:1;min-width:220px;">
        <div class="flex items-center justify-between text-sm mb-1 flex-wrap gap-2">
          <span><strong>${seasonXp.toLocaleString('vi-VN')} XP</strong> mùa này <span class="text-muted">(Tổng: ${Number(user?.xp_total || 0).toLocaleString('vi-VN')} XP)</span></span>
          <span class="text-xs fw-600">${tier.next ? `Còn ${tier.needed} XP lên ${tier.next.emoji} ${tier.next.name}` : 'Đã đạt bậc cao nhất!'}</span>
        </div>
        <div class="progress-track" style="height:9px;">
          <div class="progress-fill" style="width:${tier.progressPct}%;background:${tier.color};"></div>
        </div>
        <div class="flex items-center gap-3 mt-2 text-xs text-muted flex-wrap">
          <span>${myIndex >= 0 ? `Hạng hiện tại: <strong>#${myIndex + 1}</strong> (${activeCat.shortLabel})` : (user?.role === 'admin' ? 'Tài khoản Admin mặc định không nằm trên BXH học sinh' : (user?.show_on_leaderboard === false ? 'Bạn đang ở chế độ ẩn danh' : 'Chưa có dữ liệu hạng'))}</span>
          <span>•</span>
          <span>Combo kỷ lục: <strong>x${user?.best_combo || 0}</strong></span>
          ${aboveRow && myRow && categoryId === 'overall' ? `<span>• Còn <strong>${Math.max(1, aboveRow.xp_value - myRow.xp_value)} XP</strong> vượt qua ${escapeHtml(aboveRow.display_name)}!</span>` : ''}
        </div>
      </div>

      <div class="shield-box">
        <div class="flex items-center gap-2">
          <span style="font-size:22px;">🛡️</span>
          <div>
            <div class="fw-700 text-sm">Khiên giữ chuỗi: ${shields}/${MAX_STREAK_SHIELDS}</div>
            <div class="text-xs text-muted">Tự cứu streak khi bận 1 ngày</div>
          </div>
        </div>
        <button class="btn btn-soft btn-sm" id="buy-shield-btn" ${shields >= MAX_STREAK_SHIELDS || Number(user?.xp_total || 0) < SHIELD_COST_XP ? 'disabled' : ''}>
          Đổi 1 Khiên (${SHIELD_COST_XP} XP)
        </button>
      </div>
    </div>

    ${loadError ? `<div class="card-soft mb-4 flex items-center justify-between gap-2 flex-wrap" style="border-color:var(--danger-border);background:var(--danger-soft);color:var(--danger-text);"><span>${escapeHtml(loadError)}</span><button class="btn btn-secondary btn-sm" id="lb-retry-btn">Thử lại</button></div>` : ''}

    ${lbTab === 'ranking' ? `
      <!-- 8 Category Pills -->
      <div class="lb-cat-strip mb-3">
        ${LEADERBOARD_CATEGORIES.map((c) => `
          <button class="lb-cat-pill ${c.id === categoryId ? 'active' : ''}" data-lb-cat="${c.id}">
            ${icon(c.icon, 15)}
            <span>${escapeHtml(c.label)}</span>
          </button>
        `).join('')}
      </div>

      <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
        <div class="text-sm text-secondary" style="max-width:560px;">
          ${icon(activeCat.icon, 14, 'text-primary')} <strong>${escapeHtml(activeCat.label)}:</strong> ${escapeHtml(activeCat.desc)}
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <select class="select" id="lb-scope-select" style="width:auto;min-width:140px;">
            <option value="season" ${scope === 'season' ? 'selected' : ''}>Mùa này (Tháng)</option>
            <option value="all" ${scope === 'all' ? 'selected' : ''}>Tất cả thời gian</option>
          </select>
          <select class="select" id="lb-grade-select" style="width:auto;min-width:130px;">
            ${gradeOptions.map((g) => `<option value="${g}" ${gradeFilter === g ? 'selected' : ''}>${g === 'all' ? 'Tất cả lớp' : g}</option>`).join('')}
          </select>
          <select class="select" id="lb-subject-select" style="width:auto;min-width:145px;">
            <option value="all" ${subjectFilter === 'all' ? 'selected' : ''}>Tất cả môn</option>
            ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${subjectFilter === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      ${loadingLb && !cachedRows ? `
        <div class="card empty-state"><div class="boot-spinner"></div><p class="text-muted">Đang tải bảng xếp hạng...</p></div>
      ` : sortedRows.length === 0 ? `
        <div class="card empty-state">
          <div class="empty-icon">${icon('award', 26)}</div>
          <p class="empty-title">Chưa có thí sinh nào phù hợp bộ lọc</p>
          <p class="empty-desc">Hãy chọn "Tất cả lớp / Tất cả môn" hoặc hoàn thành bài luyện đầu tiên để lên bảng!</p>
        </div>
      ` : `
        ${renderPodium(topThree, activeCat)}

        <div class="card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:66px;">Hạng</th>
                  <th>Thí sinh</th>
                  <th>Bậc</th>
                  <th>Giờ học</th>
                  <th>Bài làm</th>
                  <th>Điểm TB</th>
                  <th>Chuỗi</th>
                  <th style="text-align:right;">${escapeHtml(activeCat.shortLabel)}</th>
                </tr>
              </thead>
              <tbody>
                ${sortedRows.map((row, idx) => {
                  const rank = idx + 1;
                  const t = getTierByXp(row.xp_season || row.xp_total);
                  const fav = getSubjectById(row.favorite_subject_id);
                  const metric = getCategoryMetricDisplay(activeCat.id, row);
                  const topTitle = rank <= 3 ? activeCat.titles[rank - 1] : '';
                  return `
                    <tr class="${row.is_me ? 'lb-row-me' : ''}">
                      <td>
                        <span class="lb-rank-chip rank-${rank <= 3 ? rank : 'other'}">${rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`}</span>
                      </td>
                      <td>
                        <div class="flex items-center gap-2">
                          <div class="avatar ${rank <= 3 ? `avatar-ring-${rank}` : ''}" style="width:34px;height:34px;font-size:12px;background:${escapeHtml(row.avatar_color || '#4F46E5')};">
                            ${escapeHtml(getInitials(row.display_name))}
                          </div>
                          <div>
                            <div class="fw-700 text-sm flex items-center gap-1 flex-wrap">
                              ${escapeHtml(row.display_name)}
                              ${row.is_me ? '<span class="badge badge-primary" style="font-size:10px;padding:1px 6px;">Bạn</span>' : ''}
                              ${row.hidden_self ? '<span class="badge badge-neutral" style="font-size:10px;padding:1px 6px;">Ẩn</span>' : ''}
                              ${topTitle ? `<span class="badge badge-warning" style="font-size:10px;padding:1px 6px;">${escapeHtml(topTitle)}</span>` : ''}
                            </div>
                            <div class="text-xs text-muted">${escapeHtml(row.grade_level)}${fav ? ` • Thích ${escapeHtml(fav.name)}` : ''}</div>
                          </div>
                        </div>
                      </td>
                      <td><span class="badge" style="background:${t.bg};color:${t.color};">${t.emoji} ${t.name}</span></td>
                      <td class="text-sm">${formatStudyHours(row.total_minutes)}</td>
                      <td class="text-sm">${row.attempts_count} bài <span class="text-xs text-muted">(${row.questions_done} câu)</span></td>
                      <td class="fw-600 text-sm">${row.attempts_count > 0 ? Number(row.avg_score).toFixed(1) : '—'}</td>
                      <td class="text-sm">${row.streak_count} ngày</td>
                      <td style="text-align:right;">
                        <div class="fw-800 text-primary">${escapeHtml(metric.main)}</div>
                        <div class="text-xs text-muted">${escapeHtml(metric.sub)}</div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}
    ` : `
      <div class="card mb-4">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div class="flex items-center gap-2 flex-wrap" style="flex:1;min-width:260px;">
            <input class="input mono" id="join-ch-code-input" placeholder="Nhập mã phòng (vd: TOAN-PRO1)" style="max-width:250px;text-transform:uppercase;" />
            <button class="btn btn-secondary" id="join-ch-code-btn">${icon('play', 15)} Vào thách đấu</button>
          </div>
          <button class="btn btn-primary" id="create-ch-btn">${icon('plus', 16)} Tạo phòng thách đấu mới</button>
        </div>
      </div>

      ${challenges.length === 0 ? `
        <div class="card empty-state">
          <div class="empty-icon">${icon('sparkles', 26)}</div>
          <p class="empty-title">Chưa có phòng thách đấu nào đang mở</p>
          <p class="empty-desc">Tạo phòng đầu tiên và gửi mã cho bạn bè cùng đua điểm + tốc độ!</p>
        </div>
      ` : `
        <div class="grid grid-2">
          ${challenges.map((ch) => {
            const sub = getSubjectById(ch.subject_id);
            const entries = ch.entries || [];
            const myEntry = entries.find((e) => e.user_id === user?.id);
            const hasOtherEntries = entries.some((e) => e.user_id !== user?.id);
            const canDel = user?.role === 'admin' || (ch.creator_id === user?.id && !hasOtherEntries);
            return `
              <div class="card flex-col gap-3">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="flex items-center gap-2 flex-wrap mb-1">
                      <span class="badge badge-primary mono" style="font-size:12px;">${escapeHtml(ch.code)}</span>
                      ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                      <span class="text-xs text-muted">${ch.question_ids.length} câu • ${ch.duration_minutes} phút</span>
                    </div>
                    <h3 class="exam-card-title">${escapeHtml(ch.title)}</h3>
                    <div class="text-xs text-muted">Tạo bởi: <strong>${escapeHtml(ch.creator_label || 'Học sinh')}</strong></div>
                  </div>
                  <div class="flex gap-1">
                    <button class="btn-icon" data-copy-ch="${escapeHtml(ch.code)}" title="Sao chép mã phòng">${icon('copy', 16)}</button>
                    ${canDel ? `<button class="btn-icon" data-del-ch="${escapeHtml(ch.id)}" title="Xóa phòng">${icon('trash', 16)}</button>` : ''}
                  </div>
                </div>

                <div class="card-soft" style="padding:10px 12px;">
                  <div class="text-xs fw-700 text-muted mb-2">BẢNG XẾP HẠNG PHÒNG ĐẤU (${entries.length} bạn)</div>
                  ${entries.length === 0 ? `<div class="text-xs text-muted">Chưa có ai nộp bài — hãy là người mở màn!</div>` : entries.slice(0, 5).map((e, i) => `
                    <div class="flex items-center justify-between gap-2 text-sm" style="padding:5px 0;${i > 0 ? 'border-top:1px solid var(--border);' : ''}">
                      <div class="flex items-center gap-2">
                        <span class="fw-700" style="width:22px;">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}</span>
                        <span class="fw-600">${escapeHtml(e.display_name)}${e.user_id === user?.id ? ' <span class="badge badge-primary" style="font-size:9.5px;padding:0 5px;">Bạn</span>' : ''}</span>
                      </div>
                      <div class="flex items-center gap-2">
                        <span class="text-xs text-muted mono">${formatDuration(e.duration_seconds)}</span>
                        <span class="badge ${Number(e.score) >= 8 ? 'badge-success' : 'badge-warning'}">${Number(e.score).toFixed(1)}</span>
                      </div>
                    </div>
                  `).join('')}
                </div>

                <button class="btn btn-primary w-full" data-start-ch="${escapeHtml(ch.id)}">
                  ${icon('play', 15)} ${myEntry ? `Luyện lại (Điểm chính thức: ${Number(myEntry.score).toFixed(1)})` : 'Nhận thách đấu ngay'}
                </button>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `}
  `;
}

function launchChallengeById(chId) {
  const ch = (cachedChallenges || []).find((c) => c.id === chId);
  if (!ch) return showToast('Không tìm thấy phòng thách đấu.', 'error');
  const qs = (ch.question_ids || []).map((id) => getQuestionById(id)).filter(Boolean);
  if (!qs.length) return showToast('Các câu hỏi trong phòng này không còn tồn tại.', 'warning');
  startExamSession({
    mode: 'exam',
    exam_id: ch.exam_id || null,
    subject_id: ch.subject_id || null,
    challenge_id: ch.id,
    challenge_code: ch.code,
    title: `[Thách đấu ${ch.code}] ${ch.title}`,
    questions: qs,
    durationSeconds: (ch.duration_minutes || 15) * 60,
    instantFeedback: false,
  });
}

export function bindLeaderboardEvents() {
  document.querySelectorAll('[data-lb-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      lbTab = btn.dataset.lbTab;
      triggerRender();
    });
  });

  document.querySelectorAll('[data-lb-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      categoryId = btn.dataset.lbCat;
      triggerRender();
    });
  });

  document.getElementById('lb-scope-select')?.addEventListener('change', (e) => {
    scope = e.target.value;
    invalidateLeaderboardCache();
    triggerRender();
  });
  document.getElementById('lb-grade-select')?.addEventListener('change', (e) => {
    gradeFilter = e.target.value;
    invalidateLeaderboardCache();
    triggerRender();
  });
  document.getElementById('lb-subject-select')?.addEventListener('change', (e) => {
    subjectFilter = e.target.value;
    invalidateLeaderboardCache();
    triggerRender();
  });

  document.getElementById('lb-tier-guide-btn')?.addEventListener('click', openTierGuideModal);
  document.getElementById('lb-privacy-btn')?.addEventListener('click', openPrivacyModal);
  document.getElementById('lb-retry-btn')?.addEventListener('click', () => {
    invalidateLeaderboardCache();
    triggerRender();
  });

  document.getElementById('buy-shield-btn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Đổi Khiên giữ chuỗi',
      message: `Dùng ${SHIELD_COST_XP} Tổng XP để nhận 1 Khiên giữ chuỗi? Khiên sẽ tự kích hoạt nếu bạn lỡ bận 1 ngày không học.`,
      confirmText: 'Đổi ngay',
    });
    if (!ok) return;
    try {
      state.user = await db.buyStreakShield(state.user);
      await refreshData();
      invalidateLeaderboardCache();
      showToast('Đã nhận +1 Khiên giữ chuỗi! Chuỗi ngày của bạn được bảo vệ.', 'success');
      triggerRender();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Challenge arena actions
  document.getElementById('create-ch-btn')?.addEventListener('click', openCreateChallengeModal);

  document.getElementById('join-ch-code-btn')?.addEventListener('click', () => {
    const raw = (document.getElementById('join-ch-code-input')?.value || '').trim().toUpperCase();
    if (!raw) return showToast('Vui lòng nhập mã phòng thách đấu.', 'warning');
    const found = (cachedChallenges || []).find((c) => c.code.toUpperCase() === raw);
    if (!found) return showToast(`Không tìm thấy phòng có mã "${raw}".`, 'error');
    launchChallengeById(found.id);
  });

  document.querySelectorAll('[data-start-ch]').forEach((btn) => {
    btn.addEventListener('click', () => launchChallengeById(btn.dataset.startCh));
  });

  document.querySelectorAll('[data-copy-ch]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.copyCh;
      try {
        await navigator.clipboard.writeText(code);
        showToast(`Đã sao chép mã phòng: ${code}`, 'success');
      } catch {
        showToast(`Mã phòng: ${code}`, 'info');
      }
    });
  });

  document.querySelectorAll('[data-del-ch]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xóa phòng thách đấu',
        message: 'Xóa phòng này cùng bảng điểm thách đấu bên trong?',
        confirmText: 'Xóa phòng',
        danger: true,
      });
      if (!ok) return;
      await db.deleteChallenge(btn.dataset.delCh);
      invalidateLeaderboardCache();
      showToast('Đã xóa phòng thách đấu.', 'info');
      triggerRender();
    });
  });
}
