import { renderCodeforcesRatingChart, renderScoreTrendChart, renderXpHistoryChart } from '../charts.js';
import * as db from '../db.js';
import { getCodeforcesRank, renderCfHandle } from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml, renderRichText } from '../math.js';
import { getQuestionById, getSubjectById, navigate, refreshData, state, triggerRender } from '../store.js';
import { openModal, showToast } from '../toast.js';
import { downloadFile, formatAnswerText, formatDateTimeVi, formatDuration, getEffectiveStreak, validateNickname } from '../utils.js';

let chartTab = 'elo'; // 'elo' | 'xp' | 'score'
let ratingCache = { key: '', history: [], profile: null };
let xpCache = { key: '', points: [] };
let loadingCharts = false;

function getProgressChartKey() {
  return `${state.user?.id}|${state.user?.elo_rating}|${state.user?.xp_total}|${state.attempts.length}`;
}

async function ensureProgressChartsLoaded() {
  if (!state.user) return;
  const key = getProgressChartKey();
  if (ratingCache.key === key && xpCache.key === key) return;
  if (loadingCharts) return;
  loadingCharts = true;
  try {
    const [rh, xh] = await Promise.all([
      db.getUserRatingHistory(state.user.id),
      db.getMyXpHistory(30),
    ]);
    ratingCache = { key, history: rh?.history || [], profile: rh?.profile || null };
    xpCache = { key, points: Array.isArray(xh) ? xh : [] };
  } catch {
    ratingCache = { key, history: [], profile: null };
    xpCache = { key, points: [] };
  } finally {
    loadingCharts = false;
    if (state.route === 'progress') triggerRender();
  }
}

function computeBadges() {
  const attemptsCount = state.attempts.length;
  const bestScore = attemptsCount ? Math.max(...state.attempts.map((a) => Number(a.score || 0))) : 0;
  const streak = Math.max(Number(state.user?.streak_count || 0), Number(state.user?.longest_streak || 0));
  const masteredWrong = state.wrongAnswers.filter((w) => w.verified_mastered).length;
  const reviewedCards = state.flashcardProgress.length;
  const totalQ = state.attempts.reduce((a, b) => a + (Number(b.total_questions) || 0), 0);

  return [
    { icon: '🚀', title: 'Khởi động đầu tiên', desc: 'Hoàn thành 1 bài luyện tập', unlocked: attemptsCount >= 1 },
    { icon: '🎯', title: 'Điểm 10 tròn trĩnh', desc: 'Đạt 10/10 trong một đề thi', unlocked: bestScore >= 10 },
    { icon: '🔥', title: 'Kiên trì 7 ngày', desc: 'Duy trì chuỗi học 7 ngày liên tiếp', unlocked: streak >= 7 },
    { icon: '🧠', title: 'Chuyên gia Flashcard', desc: 'Đã ôn tập từ 5 thẻ nhớ trở lên', unlocked: reviewedCards >= 5 },
    { icon: '🛡️', title: 'Vượt qua lỗi sai', desc: 'Làm chủ 3 câu từng làm sai', unlocked: masteredWrong >= 3 },
    { icon: '🏆', title: 'Chăm chỉ 100 câu', desc: 'Giải tích lũy 100 câu hỏi', unlocked: totalQ >= 100 },
  ];
}

async function openAttemptReplayModal(attempt) {
  const qList = (attempt.question_ids || []).map((id) => getQuestionById(id)).filter(Boolean);
  let reviews = {};
  try {
    reviews = await db.getAttemptReview(attempt.id);
  } catch (err) {
    showToast(`Không tải được chi tiết lời giải: ${err.message}`, 'error');
  }
  openModal({
    title: `Xem lại: ${attempt.title}`,
    wide: true,
    bodyHtml: `
      <div class="flex items-center gap-3 flex-wrap mb-3">
        <span class="badge badge-primary">Điểm: ${Number(attempt.score || 0).toFixed(1)}/10</span>
        <span class="badge badge-success">Đúng: ${attempt.correct_count}/${attempt.total_questions}</span>
        ${attempt.is_ranked ? `<span class="badge badge-info">Tính BXH</span>` : `<span class="badge badge-neutral">Luyện tập / Lặp lại</span>`}
        ${Number(attempt.xp_awarded || 0) > 0 ? `<span class="badge badge-warning">+${attempt.xp_awarded} XP</span>` : ''}
        <span class="text-xs text-muted">${formatDateTimeVi(attempt.created_at)} • ${formatDuration(attempt.duration_seconds)}</span>
      </div>
      ${qList.length === 0 ? `<p class="text-muted text-sm">Một số câu hỏi của bài làm này đã bị xóa khỏi ngân hàng đề.</p>` : `
        <div class="flex-col gap-3">
          ${qList.map((q, idx) => {
            const ans = attempt.answers?.[q.id];
            const rev = reviews[q.id] || {};
            const ok = Boolean(rev.is_correct);
            const isHidden = Boolean(rev.answers_hidden);
            const isPartialTf4 = q.type === 'tf4' && !ok && Number(rev.correct_subs || 0) > 0;
            return `
              <div class="card-soft" style="border-left:4px solid ${ok ? 'var(--success)' : isHidden ? 'var(--border-strong)' : isPartialTf4 ? 'var(--warning)' : 'var(--danger)'};">
                <div class="flex items-center gap-2 mb-1">
                  <span class="badge ${ok ? 'badge-success' : isHidden ? 'badge-neutral' : isPartialTf4 ? 'badge-warning' : 'badge-danger'}">
                    Câu ${idx + 1}: ${ok ? 'Đúng' : isHidden ? 'Bỏ trống (đã ẩn đáp án)' : isPartialTf4 ? `Đúng ${rev.correct_subs}/4 ý` : 'Sai'}
                  </span>
                </div>
                <div class="rich-text fw-600 text-sm mb-2">${renderRichText(q.content)}</div>
                <div class="text-xs mb-1"><strong>Bạn chọn:</strong> <span class="${ok ? 'text-success' : 'text-danger'} rich-text">${renderRichText(formatAnswerText(q, ans))}</span></div>
                <div class="text-xs mb-2"><strong>Đáp án đúng:</strong> ${isHidden ? `<span class="text-muted">Đã ẩn (bài nộp dưới 50% số câu)</span>` : `<span class="text-success rich-text">${renderRichText(formatAnswerText(q, rev.correct_answer))}</span>`}</div>
                ${!isHidden && q.type === 'essay' && Array.isArray(rev.essay_breakdown) && rev.essay_breakdown.length ? `
                  <div class="essay-breakdown-card mb-2" style="padding:8px 10px;">
                    <div class="text-xs fw-700 mb-1">Barem ý: ${Math.round(Number(rev.score_ratio || 0) * 100)}% đầy đủ</div>
                    <div class="flex gap-1 flex-wrap">
                      ${rev.essay_breakdown.map((c) => `<span class="badge ${c.status === 'met' ? 'badge-success' : c.status === 'partial' ? 'badge-warning' : 'badge-danger'}" style="font-size:10.5px;">${c.status === 'met' ? '✓' : c.status === 'partial' ? '◐' : '×'} ${escapeHtml(c.label || '')}</span>`).join('')}
                    </div>
                  </div>
                ` : ''}
                ${!isHidden && rev.ai_feedback ? `<div class="writing-feedback-box ${ok ? 'ai-ok' : 'ai-warn'} mb-2"><strong>${rev.grade_method === 'ai' ? '✨ Nhận xét AI:' : 'Ghi chú:'}</strong> ${escapeHtml(rev.ai_feedback)}</div>` : ''}
                ${!isHidden && rev.audio_script ? `<details class="transcript-details mb-2"><summary>Xem transcript bài nghe</summary><div class="mt-1 rich-text text-xs">${renderRichText(rev.audio_script)}</div></details>` : ''}
                ${!isHidden && rev.explanation ? `<div class="text-xs text-secondary rich-text" style="border-top:1px solid var(--border);padding-top:6px;"><strong>Lời giải:</strong> ${renderRichText(rev.explanation)}</div>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      `}
    `,
    footerHtml: `<button class="btn btn-primary" data-modal-close>Đóng</button>`,
  });
}

export function renderProgressView() {
  ensureProgressChartsLoaded();
  const user = state.user;
  const chronoAttempts = [...state.attempts].reverse();
  const badges = computeBadges();
  const totalMinutes = state.studySessions.reduce((a, s) => a + (Number(s.minutes_spent) || 0), 0);
  const totalCards = state.studySessions.reduce((a, s) => a + (Number(s.cards_done) || 0), 0);
  const totalQ = state.attempts.reduce((a, b) => a + (Number(b.total_questions) || 0), 0);
  const totalCorrect = state.attempts.reduce((a, b) => a + (Number(b.correct_count) || 0), 0);
  const accuracy = totalQ > 0 ? Math.round((totalCorrect / totalQ) * 100) : 0;
  const eloNow = Math.round(Number(user?.elo_rating || 1200));
  const eloMax = Math.round(Number(user?.elo_max || eloNow));
  const ratedCnt = Number(user?.rated_attempts_count || 0);
  const cfRank = getCodeforcesRank(eloNow, ratedCnt);
  const maxRank = getCodeforcesRank(eloMax, ratedCnt);

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Tiến độ & Thành tích</h1>
        <p class="page-subtitle">Theo dõi xu hướng điểm số, điều chỉnh mục tiêu mỗi ngày và xem lại lịch sử bài làm.</p>
      </div>
      <button class="btn btn-secondary" id="export-history-csv-btn" ${state.attempts.length === 0 ? 'disabled' : ''}>
        ${icon('download', 16)} Xuất lịch sử CSV
      </button>
    </div>

    <div class="grid grid-4 mb-4">
      <div class="card kpi-card">
        <div><div class="kpi-label">Tổng câu đã giải</div><div class="kpi-value">${totalQ}</div><div class="kpi-foot">${totalCorrect} câu đúng</div></div>
        <div class="kpi-icon" style="background:var(--primary-soft);color:var(--primary);">${icon('fileText', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Độ chính xác chung</div><div class="kpi-value">${accuracy}%</div><div class="kpi-foot">Trên ${state.attempts.length} lượt thi</div></div>
        <div class="kpi-icon" style="background:var(--success-soft);color:var(--success);">${icon('target', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Tổng thời gian ôn</div><div class="kpi-value">${totalMinutes} <span class="text-sm text-muted fw-600">phút</span></div><div class="kpi-foot">${totalCards} lượt lật flashcard</div></div>
        <div class="kpi-icon" style="background:var(--info-soft);color:var(--info);">${icon('clock', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Kỷ lục chuỗi ngày</div><div class="kpi-value">${user?.longest_streak || 0} <span class="text-sm text-muted fw-600">ngày</span></div><div class="kpi-foot">Hiện tại: ${getEffectiveStreak(user)} ngày</div></div>
        <div class="kpi-icon" style="background:var(--warning-soft);color:var(--warning);">${icon('flame', 20)}</div>
      </div>
    </div>

    <div class="card mb-4" style="border-left:5px solid ${cfRank.color};">
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div class="text-xs fw-700 text-muted" style="text-transform:uppercase;letter-spacing:0.06em;">Hồ sơ Rank Elo & Aura</div>
          <div class="flex items-center gap-2 flex-wrap mt-1">
            <span style="font-size:22px;">${renderCfHandle(user?.full_name || 'Học sinh', eloNow, ratedCnt)}</span>
            <span class="cf-rank-badge" style="color:${cfRank.color};">${escapeHtml(cfRank.name)}</span>
          </div>
          <div class="text-xs text-muted mt-1">
            ${ratedCnt > 0
              ? `Rating hiện tại: <strong style="color:${cfRank.color};">${eloNow}</strong> • Cao nhất: <strong style="color:${maxRank.color};">${eloMax}</strong> (${maxRank.name}) • ${ratedCnt} trận tính Elo`
              : `Khởi điểm <strong>1200</strong> — hoàn thành 1 bài thi thật (không xem giải ngay) để mở rank!`}
          </div>
        </div>
        <div class="flex items-center gap-3 flex-wrap">
          <div style="text-align:right;">
            <div class="text-xs text-muted">XP tích lũy</div>
            <div class="fw-800 text-primary" style="font-size:20px;">${Number(user?.xp_total || 0).toLocaleString('vi-VN')} XP</div>
          </div>
          <div style="text-align:right;">
            <div class="text-xs text-muted">Mùa này</div>
            <div class="fw-700" style="font-size:16px;">${Number(user?.xp_season || 0).toLocaleString('vi-VN')} XP</div>
          </div>
        </div>
      </div>
    </div>

    <div class="dashboard-split mb-4">
      <div class="card">
        <div class="card-header flex-wrap gap-2">
          <div>
            <h2 class="section-title">${chartTab === 'elo' ? 'Biểu đồ Elo Rating' : chartTab === 'xp' ? 'Biểu đồ XP cá nhân (30 ngày)' : 'Xu hướng điểm số (10 bài gần nhất)'}</h2>
            <div class="text-xs text-muted">${chartTab === 'elo' ? 'Tăng/giảm theo độ khó đề, điểm bài thi thật và thách đấu' : chartTab === 'xp' ? 'XP chỉ tăng — đo độ chăm chỉ mỗi ngày' : 'Thang điểm 10 quy đổi tự động'}</div>
          </div>
          <div class="tabs">
            <button class="tab-btn ${chartTab === 'elo' ? 'active' : ''}" data-prog-chart="elo" style="padding:5px 10px;font-size:12px;">Elo</button>
            <button class="tab-btn ${chartTab === 'xp' ? 'active' : ''}" data-prog-chart="xp" style="padding:5px 10px;font-size:12px;">XP</button>
            <button class="tab-btn ${chartTab === 'score' ? 'active' : ''}" data-prog-chart="score" style="padding:5px 10px;font-size:12px;">Điểm</button>
          </div>
        </div>
        ${chartTab === 'elo'
          ? renderCodeforcesRatingChart(ratingCache.history, eloNow, eloMax)
          : chartTab === 'xp'
            ? renderXpHistoryChart(xpCache.points)
            : renderScoreTrendChart(chronoAttempts)}
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="section-title">Cài đặt mục tiêu học tập</h2>
        </div>
        <form id="profile-goal-form" class="flex-col gap-3">
          <div class="field">
            <label class="field-label">Tên hiển thị</label>
            <input class="input" name="full_name" value="${escapeHtml(user?.full_name || '')}" required />
          </div>
          <div class="field">
            <label class="field-label">Biệt danh (Nickname trên BXH)</label>
            <input class="input" name="nickname" maxlength="28" value="${escapeHtml(user?.nickname || '')}" placeholder="Ví dụ: CáHeoHọcToán, MinhAnh2k9..." />
            <div class="text-xs text-muted mt-1">Tự động lọc từ ngữ tục tĩu & mạo danh Admin/giáo viên.</div>
            <label class="flex items-center gap-2 text-xs mt-2" style="cursor:pointer;">
              <input type="checkbox" name="use_nickname" ${user?.use_nickname ? 'checked' : ''} />
              <span>Hiển thị bằng biệt danh này trên bảng xếp hạng</span>
            </label>
          </div>
          <div class="grid grid-2">
            <div class="field">
              <label class="field-label">Khối lớp</label>
              <input class="input" name="grade_level" value="${escapeHtml(user?.grade_level || '')}" placeholder="Để trống nếu không cần" />
            </div>
            <div class="field">
              <label class="field-label">Trường học</label>
              <input class="input" name="school" maxlength="120" value="${escapeHtml(user?.school || '')}" placeholder="VD: THPT Chuyên LQD" />
            </div>
          </div>
          <div class="field">
            <label class="field-label">Mục tiêu câu / ngày</label>
            <input class="input" type="number" min="5" max="200" name="daily_goal" value="${Number(user?.daily_goal || 20)}" />
          </div>
          <button class="btn btn-primary w-full" type="submit">${icon('save', 15)} Lưu cài đặt</button>
        </form>
      </div>
    </div>

    <div class="card mb-4">
      <div class="card-header flex-wrap gap-2">
        <div>
          <h2 class="section-title">Thời gian tự học theo môn &amp; Chép bài trên lớp</h2>
          <div class="text-xs text-muted">Tổng hợp từ các hiệp Pomodoro hoàn thành trong Phòng tự học (không tính thời gian nghỉ).</div>
        </div>
        <button class="btn btn-soft btn-sm" id="prog-goto-studyroom-btn">${icon('coffee', 14)} Vào Phòng tự học</button>
      </div>
      ${(() => {
        const pomoSessions = state.studySessions.filter((s) => s.kind === 'pomodoro' && Number(s.minutes_spent) > 0);
        if (!pomoSessions.length) {
          return `<div class="text-sm text-muted" style="padding:12px 0;">Chưa có phiên tự học Pomodoro nào. Vào <strong>Phòng tự học</strong> để bắt đầu tích lũy giờ học theo môn!</div>`;
        }
        const bucketMap = new Map();
        let totalPomoMins = 0;
        for (const s of pomoSessions) {
          const isCopy = s.activity_type === 'copy_notes';
          const key = isCopy ? '__copy_notes__' : (s.subject_id || '__general__');
          const mins = Number(s.minutes_spent) || 0;
          totalPomoMins += mins;
          if (!bucketMap.has(key)) {
            const sub = (!isCopy && s.subject_id) ? getSubjectById(s.subject_id) : null;
            bucketMap.set(key, {
              key,
              label: isCopy ? 'Chép bài trên lớp' : (sub?.name || 'Tự học chung'),
              color: isCopy ? '#D97706' : (sub?.color || '#4F46E5'),
              minutes: 0,
              sessions: 0,
            });
          }
          const b = bucketMap.get(key);
          b.minutes += mins;
          b.sessions += 1;
        }
        const rows = Array.from(bucketMap.values()).sort((a, b) => b.minutes - a.minutes);
        const maxMins = Math.max(1, ...rows.map((r) => r.minutes));
        const fmtHm = (m) => m >= 60 ? `${Math.floor(m / 60)}g ${m % 60 > 0 ? `${m % 60}p` : ''}`.trim() : `${m}p`;
        return `
          <div class="text-xs text-secondary mb-3">Tổng cộng: <strong>${fmtHm(totalPomoMins)}</strong> • <strong>${pomoSessions.length}</strong> hiệp tập trung</div>
          <div class="flex-col gap-2">
            ${rows.map((r) => {
              const pct = Math.max(4, Math.round((r.minutes / maxMins) * 100));
              const share = Math.round((r.minutes / Math.max(1, totalPomoMins)) * 100);
              return `
                <div class="study-stat-row">
                  <div class="flex items-center justify-between gap-2 mb-1">
                    <span class="fw-700 text-sm">${escapeHtml(r.label)}</span>
                    <span class="text-xs text-muted">${fmtHm(r.minutes)} • ${r.sessions} hiệp (${share}%)</span>
                  </div>
                  <div class="progress-track" style="height:8px;">
                    <div class="progress-fill" style="width:${pct}%;background:${escapeHtml(r.color)};"></div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      })()}
    </div>

    <div class="card mb-4">
      <div class="card-header">
        <h2 class="section-title">Huy hiệu thành tích (${badges.filter((b) => b.unlocked).length}/${badges.length})</h2>
      </div>
      <div class="grid grid-3">
        ${badges.map((b) => `
          <div class="badge-tile ${b.unlocked ? '' : 'locked'}">
            <div class="badge-medal">${b.icon}</div>
            <div>
              <div class="fw-700 text-sm">${escapeHtml(b.title)}</div>
              <div class="text-xs text-muted">${escapeHtml(b.desc)}</div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="section-title">Toàn bộ lịch sử làm bài (${state.attempts.length})</h2>
      </div>
      ${state.attempts.length === 0 ? `
        <p class="text-muted text-sm" style="margin:0;">Chưa có lịch sử làm bài nào.</p>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Đề / Chế độ</th>
                <th>Môn</th>
                <th>Đúng / Tổng</th>
                <th>Thời gian</th>
                <th>Điểm</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${state.attempts.map((att) => {
                const sub = getSubjectById(att.subject_id);
                const s = Number(att.score || 0);
                const modeLabel = att.mode === 'exam' ? 'Nguyên đề' : att.mode === 'wrong_review' ? 'Ôn câu sai' : att.mode === 'bookmarks' ? 'Đánh dấu' : 'Theo dạng';
                return `
                  <tr>
                    <td>
                      <div class="fw-600">${escapeHtml(att.title)}</div>
                      <div class="text-xs text-muted">${formatDateTimeVi(att.created_at)} • ${modeLabel}${att.is_completed === false ? ' • <span class="text-warning fw-600">Chưa làm hết</span>' : ''}</div>
                    </td>
                    <td>${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : 'Tổng hợp'}</td>
                    <td class="fw-600">${att.correct_count}/${att.total_questions}</td>
                    <td class="mono text-sm">
                      ${formatDuration(att.duration_seconds)}
                      ${att.active_seconds !== null && att.active_seconds !== undefined && att.active_seconds < att.duration_seconds - 15 ? `<div class="text-xs text-muted">Thực: ${formatDuration(att.active_seconds)}</div>` : ''}
                    </td>
                    <td>
                      <span class="badge ${s >= 8 ? 'badge-success' : s >= 5 ? 'badge-warning' : 'badge-danger'}">${s.toFixed(1)}</span>
                      ${att.elo_delta !== null && att.elo_delta !== undefined ? `<div class="text-xs ${Number(att.elo_delta) >= 0 ? 'cf-delta-pos' : 'cf-delta-neg'} mt-1">${Number(att.elo_delta) >= 0 ? '+' : ''}${att.elo_delta} Elo</div>` : ''}
                    </td>
                    <td style="text-align:right;"><button class="btn btn-secondary btn-sm" data-replay-attempt="${escapeHtml(att.id)}">${icon('eye', 14)} Xem lại</button></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;
}

export function bindProgressEvents() {
  document.getElementById('prog-goto-studyroom-btn')?.addEventListener('click', () => navigate('study-room'));

  document.querySelectorAll('[data-prog-chart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      chartTab = btn.dataset.progChart;
      triggerRender();
    });
  });

  document.getElementById('profile-goal-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const isAdm = state.user?.role === 'admin';
    const nickVal = form.nickname?.value?.trim() || '';
    const nickErr = validateNickname(nickVal, isAdm);
    if (nickErr) return showToast(nickErr, 'warning');
    try {
      state.user = await db.updateProfile(state.user.id, {
        full_name: form.full_name.value,
        nickname: nickVal,
        use_nickname: Boolean(form.use_nickname?.checked),
        grade_level: form.grade_level.value,
        school: form.school?.value || '',
        daily_goal: Number(form.daily_goal.value) || 20,
      });
      const { invalidateLeaderboardCache } = await import('./leaderboard.js');
      invalidateLeaderboardCache();
      await refreshData();
      showToast('Đã cập nhật hồ sơ & mục tiêu ngày!', 'success');
      triggerRender();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.querySelectorAll('[data-replay-attempt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const att = state.attempts.find((a) => a.id === btn.dataset.replayAttempt);
      if (att) openAttemptReplayModal(att);
    });
  });

  document.getElementById('export-history-csv-btn')?.addEventListener('click', () => {
    const header = ['Thoi gian', 'Bai lam', 'Che do', 'Mon', 'Dung', 'Tong', 'Diem', 'Thoi luong (s)'];
    const rows = state.attempts.map((a) => [
      `"${formatDateTimeVi(a.created_at)}"`,
      `"${String(a.title || '').replace(/"/g, '""')}"`,
      a.mode,
      getSubjectById(a.subject_id)?.name || 'Tong hop',
      a.correct_count,
      a.total_questions,
      Number(a.score || 0).toFixed(2),
      a.duration_seconds,
    ].join(','));
    const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
    downloadFile('lich-su-on-thi.csv', csv, 'text/csv;charset=utf-8');
    showToast('Đã tải xuống file lich-su-on-thi.csv!', 'success');
  });
}
