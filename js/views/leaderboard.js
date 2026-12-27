import { renderCodeforcesRatingChart } from '../charts.js';
import * as db from '../db.js';
import {
  CF_RANKS,
  DAILY_XP_CAP,
  daysLeftInSeason,
  formatSeasonLabel,
  formatStudyHours,
  getCategoryMetricDisplay,
  getCodeforcesRank,
  getPublicDisplayName,
  getTierByXp,
  LEADERBOARD_CATEGORIES,
  MAX_STREAK_SHIELDS,
  renderCfHandle,
  SHIELD_COST_XP,
  sortRowsByCategory,
  TIERS,
} from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { getQuestionById, getSubjectById, navigate, refreshData, state, triggerRender } from '../store.js';
import { confirmDialog, openModal, showToast } from '../toast.js';
import { formatDuration, getInitials, shuffle, validateNickname } from '../utils.js';
import { startExamSession } from './exam.js';

let lbTab = 'ranking'; // 'ranking' | 'challenges'
let categoryId = 'elo';
let scope = 'season'; // 'season' | 'all'
let subjectFilter = 'all';
let gradeFilter = 'all';
let cachedRows = null;
let cachedChallenges = null;
let loadingLb = false;
let loadingChallenges = false;
let loadError = '';
let challengesError = '';
let lastFetchKey = '';

function getFetchKey() {
  return `${scope}|${subjectFilter}|${gradeFilter}|${state.user?.id}|${state.user?.xp_total}|${state.user?.elo_rating}|${state.user?.show_on_leaderboard}|${state.user?.use_nickname}|${state.user?.nickname}`;
}

export function getCachedChallenges() {
  return cachedChallenges;
}

export function isChallengesLoading() {
  return loadingChallenges;
}

export function getChallengesError() {
  return challengesError;
}

export async function ensureChallengesLoaded(force = false) {
  if (!force && cachedChallenges !== null) return;
  if (loadingChallenges) return;
  loadingChallenges = true;
  challengesError = '';
  try {
    cachedChallenges = await db.getChallengesWithEntries();
  } catch (err) {
    challengesError = err.message || 'Không tải được danh sách phòng thách đấu.';
    cachedChallenges = [];
  } finally {
    loadingChallenges = false;
    if (state.route === 'ranked' || state.route === 'leaderboard') triggerRender();
  }
}

export async function openUserRatingModal(userId) {
  openModal({
    title: 'Hồ sơ Elo Rating',
    wide: true,
    bodyHtml: `<div class="empty-state" style="padding:36px;"><div class="boot-spinner"></div><p class="text-muted text-sm">Đang tải biểu đồ Rating...</p></div>`,
    footerHtml: `<button class="btn btn-primary" data-modal-close>Đóng</button>`,
    onMount: async (root) => {
      const body = root.querySelector('.modal-body');
      try {
        const res = await db.getUserRatingHistory(userId);
        const prof = res?.profile;
        const hist = res?.history || [];
        if (!prof) throw new Error('Không tìm thấy hồ sơ thí sinh.');
        const rk = getCodeforcesRank(prof.elo_rating, prof.rated_attempts_count);
        const maxRk = getCodeforcesRank(prof.elo_max, prof.rated_attempts_count);
        body.innerHTML = `
          <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
            <div class="flex items-center gap-3">
              <div class="avatar" style="width:52px;height:52px;font-size:18px;background:${escapeHtml(prof.avatar_color || '#4F46E5')};">
                ${escapeHtml(getInitials(prof.display_name))}
              </div>
              <div>
                <div style="font-size:21px;">${renderCfHandle(prof.display_name, prof.elo_rating, prof.rated_attempts_count)}</div>
                <div class="flex items-center gap-2 flex-wrap mt-1">
                  <span class="cf-rank-badge" style="color:${rk.color};">${escapeHtml(rk.name)}</span>
                  <span class="text-xs text-muted">${escapeHtml(prof.grade_level)} • ${prof.rated_attempts_count} trận tính Elo</span>
                </div>
              </div>
            </div>
            <div class="flex gap-3">
              <div class="card-soft" style="padding:8px 12px;text-align:center;">
                <div class="text-xs text-muted">Rating</div>
                <div class="fw-800" style="font-size:18px;color:${rk.color};">${prof.rated_attempts_count > 0 ? prof.elo_rating : 'Unrated'}</div>
              </div>
              <div class="card-soft" style="padding:8px 12px;text-align:center;">
                <div class="text-xs text-muted">Max Rating</div>
                <div class="fw-800" style="font-size:18px;color:${maxRk.color};">${prof.rated_attempts_count > 0 ? prof.elo_max : '—'}</div>
              </div>
              <div class="card-soft" style="padding:8px 12px;text-align:center;">
                <div class="text-xs text-muted">Tổng XP</div>
                <div class="fw-800 text-primary" style="font-size:18px;">${Number(prof.xp_total || 0).toLocaleString('vi-VN')}</div>
              </div>
            </div>
          </div>
          ${renderCodeforcesRatingChart(hist, prof.elo_rating, prof.elo_max)}
          ${hist.length > 0 ? `
            <div class="table-wrap mt-4">
              <table class="data-table">
                <thead><tr><th>Bài thi / Trận đấu</th><th>Điểm</th><th>Elo cũ → mới</th><th style="text-align:right;">Thay đổi</th></tr></thead>
                <tbody>
                  ${hist.slice(-8).reverse().map((h) => `
                    <tr>
                      <td>
                        <div class="fw-600 text-sm">${escapeHtml(h.title)}</div>
                        <div class="text-xs text-muted">${new Date(h.created_at).toLocaleDateString('vi-VN')} • Đề ~${h.exam_rating}</div>
                      </td>
                      <td class="fw-700">${Number(h.score).toFixed(1)}</td>
                      <td class="mono text-sm">${h.rating_before} → <strong>${h.rating_after}</strong></td>
                      <td style="text-align:right;" class="${Number(h.rating_delta) >= 0 ? 'cf-delta-pos' : 'cf-delta-neg'}">${Number(h.rating_delta) >= 0 ? '+' : ''}${h.rating_delta}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : ''}
        `;
      } catch (err) {
        body.innerHTML = `<div class="card-soft text-danger text-sm">${escapeHtml(err.message)}</div>`;
      }
    },
  });
}

export function invalidateLeaderboardCache() {
  cachedRows = null;
  cachedChallenges = null;
  lastFetchKey = '';
  challengesError = '';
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
          <input class="input" name="nickname" maxlength="28" value="${escapeHtml(u.nickname || '')}" placeholder="Ví dụ: CáHeoHọcToán, MinhAnh2k9..." />
          <div id="lb-nick-error" class="text-xs text-danger mt-1" style="display:none;"></div>
          <div class="text-xs text-muted mt-1">Từ 2–28 ký tự. Không chứa từ ngữ tục tĩu hoặc mạo danh Admin/giáo viên.</div>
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
      const errEl = root.querySelector('#lb-nick-error');
      const isAdm = u.role === 'admin';
      const updatePrev = () => {
        const nickVal = form.nickname.value.trim();
        const err = validateNickname(nickVal, isAdm);
        if (errEl) {
          errEl.textContent = err || '';
          errEl.style.display = err ? 'block' : 'none';
        }
        prevEl.textContent = form.use_nickname.checked && nickVal && !err
          ? nickVal
          : (u.full_name || 'Học sinh');
      };
      form.nickname.addEventListener('input', updatePrev);
      form.use_nickname.addEventListener('change', updatePrev);

      root.querySelector('#save-lb-privacy-btn')?.addEventListener('click', async () => {
        const nickVal = form.nickname.value.trim();
        const err = validateNickname(nickVal, isAdm);
        if (err) {
          if (errEl) { errEl.textContent = err; errEl.style.display = 'block'; }
          return showToast(err, 'warning');
        }
        try {
          state.user = await db.updateProfile(u.id, {
            show_on_leaderboard: form.show_on_leaderboard.checked,
            nickname: nickVal,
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

export function openCreateChallengeModal() {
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

        <div class="grid grid-2" style="gap:10px;">
          <div class="field">
            <label class="field-label">Thời gian làm bài (phút)</label>
            <input class="input" type="number" name="duration_minutes" min="3" max="120" value="15" />
          </div>
          <div class="field">
            <label class="field-label">Phòng tự đóng & chốt Elo sau</label>
            <select class="select" name="close_preset" id="ch-close-preset">
              <option value="30">30 phút</option>
              <option value="60">1 giờ</option>
              <option value="120" selected>2 giờ (mặc định)</option>
              <option value="360">6 giờ</option>
              <option value="1440">24 giờ</option>
              <option value="4320">3 ngày</option>
              <option value="custom">Tự chọn ngày/giờ</option>
            </select>
          </div>
        </div>

        <div class="field" id="ch-custom-expiry-wrap" style="display:none;">
          <label class="field-label">Ngày giờ đóng phòng (15 phút → 7 ngày)</label>
          <input class="input" type="datetime-local" name="custom_expires_at" id="ch-custom-expires" />
        </div>

        <div class="card-soft text-xs text-secondary" style="padding:9px 11px;">
          ⚖️ Khi nộp bài hệ thống sẽ lưu <strong>điểm & hạng tạm thời</strong>. Đúng giờ đóng phòng (hoặc khi chủ phòng chốt sớm với ≥ 2 thí sinh), Elo đối kháng mới được tính công bằng cho tất cả.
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
      const closePreset = root.querySelector('#ch-close-preset');
      const customWrap = root.querySelector('#ch-custom-expiry-wrap');
      const customInput = root.querySelector('#ch-custom-expires');

      const pad = (n) => String(n).padStart(2, '0');
      const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
      if (customInput) {
        customInput.min = toLocalInput(new Date(Date.now() + 15 * 60 * 1000));
        customInput.max = toLocalInput(new Date(Date.now() + 7 * 86400 * 1000));
        customInput.value = toLocalInput(new Date(Date.now() + 2 * 3600 * 1000));
      }

      srcType.addEventListener('change', () => {
        root.querySelector('#ch-exam-wrap').style.display = srcType.value === 'exam' ? 'flex' : 'none';
        root.querySelector('#ch-random-wrap').style.display = srcType.value === 'random' ? 'grid' : 'none';
      });
      closePreset?.addEventListener('change', () => {
        if (customWrap) customWrap.style.display = closePreset.value === 'custom' ? 'flex' : 'none';
      });
      root.querySelector('#save-ch-btn')?.addEventListener('click', async () => {
        const title = form.title.value.trim();
        if (!title) return showToast('Vui lòng đặt tên phòng thách đấu.', 'warning');

        let expiresAtIso = null;
        if (closePreset?.value === 'custom') {
          const rawDt = customInput?.value;
          const dtMs = rawDt ? new Date(rawDt).getTime() : NaN;
          if (!Number.isFinite(dtMs)) {
            return showToast('Vui lòng chọn ngày giờ đóng phòng hợp lệ.', 'warning');
          }
          if (dtMs < Date.now() + 14 * 60 * 1000) {
            return showToast('Thời gian đóng phòng tối thiểu là 15 phút từ bây giờ.', 'warning');
          }
          if (dtMs > Date.now() + 7 * 86400 * 1000 + 60 * 1000) {
            return showToast('Thời gian đóng phòng tối đa là 7 ngày.', 'warning');
          }
          expiresAtIso = new Date(dtMs).toISOString();
        } else {
          const mins = Math.max(15, Number(closePreset?.value) || 120);
          expiresAtIso = new Date(Date.now() + mins * 60 * 1000).toISOString();
        }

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
            expires_at: expiresAtIso,
          });
          invalidateLeaderboardCache();
          close();
          showToast(`Đã tạo phòng ${created.code}! Phòng tự đóng & chốt Elo lúc ${new Date(created.expires_at).toLocaleString('vi-VN')}.`, 'success', 5200);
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
        <div class="fw-700 text-sm">Bảng Rank Elo Rating (tăng/giảm theo thực lực)</div>
        <div class="grid grid-2" style="gap:7px;">
          ${CF_RANKS.map((rk) => `
            <div class="card-soft flex items-center justify-between gap-2" style="padding:8px 11px;border-left:4px solid ${rk.color};">
              ${renderCfHandle(rk.name, rk.min, 1)}
              <span class="text-xs mono text-muted">${rk.max >= 9000 ? `${rk.min}+` : `${rk.min}–${rk.max}`}</span>
            </div>
          `).join('')}
        </div>
        <div class="fw-700 text-sm mt-2">Hạng mùa XP (chỉ tăng — đo độ chăm chỉ)</div>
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
          • <strong>Trần XP mỗi ngày:</strong> tối đa <strong>${DAILY_XP_CAP.toLocaleString('vi-VN')} XP/ngày</strong> (Flashcard đến hạn & bộ ≥3 thẻ: tối đa <strong>150 XP/ngày</strong>)<br/>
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
          <div class="card podium-card rank-${rank} ${row.is_me ? 'is-me' : ''} lb-row-clickable" data-open-cf-profile="${escapeHtml(row.user_id)}">
            <div class="podium-crown">${medal}</div>
            <div class="podium-avatar-wrap rank-${rank}">
              <div class="avatar podium-avatar" style="background:${escapeHtml(row.avatar_color || '#4F46E5')};">
                ${escapeHtml(getInitials(row.display_name))}
              </div>
              <span class="podium-rank-num">#${rank}</span>
            </div>
            <div class="podium-title-pill rank-${rank}">${escapeHtml(title)}</div>
            <div class="podium-name">${renderCfHandle(row.display_name, row.elo_rating || 1200, row.rated_attempts_count ?? 0)}${row.is_me ? ' <span class="badge badge-primary" style="font-size:10px;padding:1px 6px;">Bạn</span>' : ''}</div>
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
          <button class="tab-btn ${lbTab === 'challenges' ? 'active' : ''}" data-lb-tab="challenges">${icon('swords', 15)} Trận đấu (${challenges.length})</button>
        </div>
      </div>
    </div>

    <!-- Personal Rank / Tier / Streak Shield Strip -->
    ${(() => {
      const myElo = Math.round(Number(user?.elo_rating || 1200));
      const myEloMax = Math.round(Number(user?.elo_max || myElo));
      const myRated = Number(user?.rated_attempts_count || 0);
      const myCf = getCodeforcesRank(myElo, myRated);
      return `
    <div class="lb-hero mb-4">
      <div class="lb-tier-badge" style="background:color-mix(in srgb, ${myCf.color} 14%, transparent);color:${myCf.color};border:1px solid color-mix(in srgb, ${myCf.color} 35%, transparent);">
        <span style="font-size:24px;line-height:1;font-weight:900;">${myRated > 0 ? myElo : '—'}</span>
        <div>
          <div class="text-xs fw-700" style="text-transform:uppercase;letter-spacing:0.06em;opacity:0.85;">${escapeHtml(myCf.name)}</div>
          <div style="font-size:13px;font-weight:700;line-height:1.2;">${user?.role === 'admin' ? 'Admin' : renderCfHandle(getPublicDisplayName(user), myElo, myRated)}</div>
        </div>
      </div>

      <div style="flex:1;min-width:220px;">
        <div class="flex items-center justify-between text-sm mb-1 flex-wrap gap-2">
          <span><strong>${tier.emoji} ${tier.name}</strong> • <strong>${seasonXp.toLocaleString('vi-VN')} XP</strong> mùa <span class="text-muted">(Tổng: ${Number(user?.xp_total || 0).toLocaleString('vi-VN')} XP${myRated > 0 ? ` • Max Elo: ${myEloMax}` : ''})</span></span>
          <span class="text-xs fw-600">${tier.next ? `Còn ${tier.needed} XP lên ${tier.next.emoji} ${tier.next.name}` : 'Đã đạt bậc XP cao nhất!'}</span>
        </div>
        <div class="progress-track" style="height:9px;">
          <div class="progress-fill" style="width:${tier.progressPct}%;background:${tier.color};"></div>
        </div>
        <div class="flex items-center gap-3 mt-2 text-xs text-muted flex-wrap">
          <span>${myIndex >= 0 ? `Hạng hiện tại: <strong>#${myIndex + 1}</strong> (${activeCat.shortLabel})` : (user?.role === 'admin' ? 'Tài khoản Admin mặc định không nằm trên BXH học sinh' : (user?.show_on_leaderboard === false ? 'Bạn đang ở chế độ ẩn danh' : 'Chưa có dữ liệu hạng'))}</span>
          <span>•</span>
          <span>Bấm vào tên thí sinh để xem biểu đồ Elo Rating</span>
          ${aboveRow && myRow && categoryId === 'elo' && myRated > 0 ? `<span>• Còn <strong>${Math.max(1, (aboveRow.elo_rating || 1200) - (myRow.elo_rating || 1200))} Elo</strong> vượt qua ${escapeHtml(aboveRow.display_name)}!</span>` : ''}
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
      `;
    })()}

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
            <option value="season" ${scope === 'season' ? 'selected' : ''}>Mùa hiện tại</option>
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
                    <tr class="${row.is_me ? 'lb-row-me' : ''} lb-row-clickable" data-open-cf-profile="${escapeHtml(row.user_id)}" title="Bấm để xem biểu đồ Elo Rating">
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
                              ${renderCfHandle(row.display_name, row.elo_rating || 1200, row.rated_attempts_count ?? 0)}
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
      <div class="card mb-4 ranked-bridge-bar">
        <div class="flex items-center justify-between flex-wrap gap-3">
          <div class="flex items-center gap-3" style="min-width:220px;">
            <span class="kpi-icon" style="width:40px;height:40px;background:rgba(245,158,11,0.16);color:#F59E0B;">${icon('swords', 20)}</span>
            <div>
              <div class="fw-700 text-sm">Các trận đấu đang diễn ra & đã mở</div>
              <div class="text-xs text-muted">Muốn tạo phòng mới, nhập mã phòng hoặc leo Elo? Hãy vào sảnh Ranked riêng.</div>
            </div>
          </div>
          <button class="btn btn-primary btn-sm" id="lb-goto-ranked-btn">${icon('swords', 15)} Mở sảnh Ranked ${icon('arrowRight', 14)}</button>
        </div>
      </div>

      ${challenges.length === 0 ? `
        <div class="card empty-state">
          <div class="empty-icon">${icon('swords', 26)}</div>
          <p class="empty-title">Chưa có trận đấu nào đang diễn ra</p>
          <p class="empty-desc">Hiện chưa có phòng thách đấu nào được mở. Hãy qua sảnh Ranked để mở trận đầu tiên!</p>
          <button class="btn btn-primary btn-sm mt-2" id="lb-goto-ranked-empty-btn">${icon('swords', 15)} Đến sảnh Ranked</button>
        </div>
      ` : `
        <div class="grid grid-2">
          ${challenges.map((ch) => {
            const sub = getSubjectById(ch.subject_id);
            const entries = ch.entries || [];
            const isSettled = ch.status === 'settled' || (ch.expires_at && new Date(ch.expires_at).getTime() <= Date.now());
            const isOngoing = !isSettled && entries.length > 0;
            const msLeft = ch.expires_at ? Math.max(0, new Date(ch.expires_at).getTime() - Date.now()) : 0;
            const leftLabel = msLeft > 0
              ? (msLeft >= 86400000 ? `${Math.floor(msLeft / 86400000)}ng ${Math.floor((msLeft % 86400000) / 3600000)}g` : msLeft >= 3600000 ? `${Math.floor(msLeft / 3600000)}g ${Math.floor((msLeft % 3600000) / 60000)}p` : `${Math.max(1, Math.floor(msLeft / 60000))}p`)
              : 'Hết giờ';
            return `
              <div class="card flex-col gap-3">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="flex items-center gap-2 flex-wrap mb-1">
                      <span class="ranked-status-pill ${isSettled ? 'settled' : isOngoing ? 'ongoing' : 'open'}">
                        <span class="ranked-status-dot"></span>
                        ${isSettled ? 'Đã kết thúc' : isOngoing ? `Đang diễn ra (${entries.length} bạn)` : 'Mới mở • Chờ người đấu'}
                      </span>
                      ${!isSettled && ch.expires_at ? `<span class="ranked-countdown-pill ${msLeft < 900000 ? 'is-urgent' : ''}">Còn ${leftLabel}</span>` : ''}
                      <span class="badge badge-primary mono" style="font-size:11.5px;">${escapeHtml(ch.code)}</span>
                      ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                    </div>
                    <h3 class="exam-card-title">${escapeHtml(ch.title)}</h3>
                    <div class="text-xs text-muted mt-1">
                      ${ch.question_ids.length} câu • ${ch.duration_minutes} phút • Tạo bởi <strong>${escapeHtml(ch.creator_label || 'Học sinh')}</strong>
                    </div>
                  </div>
                  <button class="btn-icon" data-copy-ch="${escapeHtml(ch.code)}" title="Sao chép mã phòng">${icon('copy', 16)}</button>
                </div>

                <div class="card-soft" style="padding:10px 12px;">
                  <div class="text-xs fw-700 text-muted mb-2">${isSettled ? `KẾT QUẢ CHỐT ELO (${entries.length} bạn)` : `BẢNG TẠM THỜI (${entries.length} bạn đã nộp)`}</div>
                  ${entries.length === 0 ? `<div class="text-xs text-muted">Chưa có ai nộp bài trong phòng này.</div>` : entries.slice(0, 5).map((e, i) => `
                    <div class="flex items-center justify-between gap-2 text-sm" style="padding:5px 0;${i > 0 ? 'border-top:1px solid var(--border);' : ''}">
                      <div class="flex items-center gap-2">
                        <span class="fw-700" style="width:22px;">${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`}</span>
                        <button type="button" class="cf-handle-btn fw-600" data-open-cf-profile="${escapeHtml(e.user_id)}">${renderCfHandle(e.display_name, e.elo_rating || 1200, e.rated_attempts_count ?? 0)}</button>${e.user_id === user?.id ? ' <span class="badge badge-primary" style="font-size:9.5px;padding:0 5px;">Bạn</span>' : ''}
                      </div>
                      <div class="flex items-center gap-2">
                        ${isSettled && e.elo_delta !== null && e.elo_delta !== undefined ? `<span class="rk-elo-chip ${Number(e.elo_delta) >= 0 ? 'pos' : 'neg'}">${Number(e.elo_delta) >= 0 ? '+' : ''}${e.elo_delta}</span>` : ''}
                        <span class="text-xs text-muted mono">${formatDuration(e.duration_seconds)}</span>
                        <span class="badge ${Number(e.score) >= 8 ? 'badge-success' : 'badge-warning'}">${Number(e.score).toFixed(1)}</span>
                      </div>
                    </div>
                  `).join('')}
                </div>

                <button class="btn btn-soft btn-sm w-full" data-lb-open-ranked>
                  ${icon('swords', 14)} ${isSettled ? 'Xem chi tiết ở sảnh Ranked' : 'Tới sảnh Ranked để thách đấu'}
                </button>
              </div>
            `;
          }).join('')}
        </div>
      `}
    `}
  `;
}

export async function launchChallengeById(chId) {
  const ch = (cachedChallenges || []).find((c) => c.id === chId);
  if (!ch) return showToast('Không tìm thấy phòng thách đấu.', 'error');
  const expMs = ch.expires_at ? new Date(ch.expires_at).getTime() : Infinity;
  if (ch.status === 'settled' || expMs <= Date.now()) {
    invalidateLeaderboardCache();
    ensureChallengesLoaded(true);
    return showToast('Phòng thách đấu đã kết thúc và đã chốt kết quả Elo.', 'info', 4500);
  }
  const msLeft = expMs - Date.now();
  const durMs = (ch.duration_minutes || 15) * 60 * 1000;
  if (Number.isFinite(msLeft) && msLeft < durMs) {
    const minsLeft = Math.max(1, Math.floor(msLeft / 60000));
    const ok = await confirmDialog({
      title: 'Phòng sắp đóng!',
      message: `Phòng "${ch.title}" chỉ còn khoảng ${minsLeft} phút nữa là đóng & chốt Elo (ngắn hơn ${ch.duration_minutes} phút làm bài). Nếu nộp sau khi hết giờ sẽ không được ghi vào bảng phòng đấu. Bạn vẫn muốn vào thi?`,
      confirmText: 'Vào ngay',
    });
    if (!ok) return;
  }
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

  document.querySelectorAll('[data-open-cf-profile]').forEach((el) => {
    el.addEventListener('click', () => {
      const uidTarget = el.dataset.openCfProfile;
      if (uidTarget) openUserRatingModal(uidTarget);
    });
  });

  document.getElementById('buy-shield-btn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Đổi Khiên giữ chuỗi',
      message: `Dùng ${SHIELD_COST_XP} XP (trừ cả XP mùa và Tổng XP) để nhận 1 Khiên giữ chuỗi? Khiên sẽ tự kích hoạt nếu bạn lỡ bận 1 ngày không học.`,
      confirmText: 'Đổi ngay',
    });
    if (!ok) return;
    try {
      state.user = await db.buyStreakShield(state.user);
      await refreshData();
      invalidateLeaderboardCache();
      showToast(`Đã đổi +1 Khiên giữ chuỗi (-${SHIELD_COST_XP} XP)!`, 'success');
      triggerRender();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Challenge bridge actions (rooms-only tab in Leaderboard)
  document.getElementById('lb-goto-ranked-btn')?.addEventListener('click', () => navigate('ranked'));
  document.getElementById('lb-goto-ranked-empty-btn')?.addEventListener('click', () => navigate('ranked'));
  document.querySelectorAll('[data-lb-open-ranked]').forEach((btn) => {
    btn.addEventListener('click', () => navigate('ranked'));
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
}
