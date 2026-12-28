import { renderProgressRing, renderWeeklyBarChart } from '../charts.js';
import { getCodeforcesRank, getTierByXp, renderCfHandle } from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import {
  getDueFlashcardsCount,
  getDueWrongCount,
  getExamProgress,
  getSubjectById,
  getTodayMinutesSpent,
  getTodayQuestionsDone,
  navigate,
  state,
} from '../store.js';
import { startExamSession } from './exam.js';
import { daysAgoIso, formatDateTimeVi, formatDuration, getEffectiveStreak, todayIsoDate } from '../utils.js';

function getWeeklyData() {
  const labels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const iso = daysAgoIso(i);
    const d = new Date(iso + 'T00:00:00');
    const qSum = state.studySessions
      .filter((s) => s.study_date === iso)
      .reduce((acc, s) => acc + (Number(s.questions_done) || 0), 0);
    out.push({
      label: i === 0 ? 'Hôm nay' : labels[d.getDay()],
      value: qSum,
      active: i === 0,
    });
  }
  return out;
}

function getSubjectMastery() {
  return state.subjects.map((sub) => {
    let total = 0;
    let correct = 0;
    for (const att of state.attempts) {
      if (att.subject_id === sub.id) {
        total += Number(att.total_questions || 0);
        correct += Number(att.correct_count || 0);
      }
    }
    const pct = total > 0 ? Math.round((correct / total) * 100) : 0;
    const bankCount = state.questions.filter((q) => q.subject_id === sub.id && q.is_published !== false).length;
    return { sub, total, correct, pct, bankCount };
  });
}

export function renderDashboardView() {
  const user = state.user;
  const todayQ = getTodayQuestionsDone();
  const todayMin = getTodayMinutesSpent();
  const goal = Number(user?.daily_goal || 20);
  const goalPct = Math.min(100, Math.round((todayQ / goal) * 100));
  const wrongDue = getDueWrongCount();
  const fcDue = getDueFlashcardsCount();
  const rankedAttempts = state.attempts.filter((a) => a.is_ranked !== false);
  const completedAttempts = rankedAttempts.filter((a) => a.is_completed !== false);
  const avgScore = rankedAttempts.length
    ? (rankedAttempts.reduce((a, b) => a + Number(b.score || 0), 0) / rankedAttempts.length).toFixed(1)
    : '—';
  const totalQuestionsDone = state.attempts.reduce((a, b) => a + Number(b.total_questions || 0), 0);
  const weekly = getWeeklyData();
  const mastery = getSubjectMastery();
  const recentAttempts = state.attempts.slice(0, 5);
  const tier = getTierByXp(user?.xp_season || 0);
  const cfRank = getCodeforcesRank(user?.elo_rating || 1200, user?.rated_attempts_count ?? 0);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Chào buổi sáng' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối';

  const pinnedExams = (state.examPins || [])
    .map((id) => state.exams.find((e) => e.id === id))
    .filter((e) => e && (e.is_published !== false || user?.role === 'admin'));

  return `
    <div class="hero-banner">
      <div>
        <div class="text-xs fw-700" style="text-transform:uppercase;letter-spacing:0.08em;opacity:0.85;margin-bottom:6px;">
          ${escapeHtml(user?.role === 'admin' ? 'Quản trị viên' : (user?.grade_level || 'Học sinh'))} • ${escapeHtml(todayIsoDate().split('-').reverse().join('/'))}
        </div>
        <h1 class="hero-greeting">${greet}, ${user?.role === 'admin' ? escapeHtml(user?.full_name || 'bạn') : renderCfHandle(user?.full_name, user?.elo_rating || 1200, user?.rated_attempts_count ?? 0, 'cf-handle-hero')}!</h1>
        <p class="hero-desc">
          ${todayQ >= goal
            ? 'Tuyệt vời! Bạn đã hoàn thành mục tiêu hôm nay. Hãy ôn nhanh câu sai hoặc flashcard để ghi nhớ lâu hơn.'
            : `Hôm nay bạn đã làm <strong>${todayQ}/${goal}</strong> câu (${todayMin} phút). Còn ${goal - todayQ} câu nữa để chạm mục tiêu ngày!`}
        </p>
        <div class="flex gap-2 flex-wrap">
          <button class="btn hero-btn-white" data-go="practice">${icon('play', 16)} Luyện đề ngay</button>
          <button class="btn hero-btn-glass" data-go="leaderboard">${icon('award', 16)} ${cfRank.isUnrated ? `${tier.emoji} ${tier.name} (Unrated)` : `${cfRank.short} • ${Math.round(Number(user?.elo_rating || 1200))} Elo`}</button>
          ${wrongDue > 0
            ? `<button class="btn hero-btn-glass" data-go="wrong">${icon('wrong', 16)} Ôn ${wrongDue} câu sai</button>`
            : `<button class="btn hero-btn-glass" data-go="flashcards">${icon('cards', 16)} Mở Flashcard</button>`}
          ${user?.role === 'admin'
            ? `<button class="btn hero-btn-glass" data-go="admin">${icon('plus', 16)} Nhập đề mới</button>`
            : ''}
        </div>
      </div>

      <div class="goal-ring-box">
        ${renderProgressRing(goalPct, 82, 7.5, '#FFFFFF', 'rgba(255,255,255,0.24)')}
        <div class="text-xs fw-700" style="opacity:0.95;">Mục tiêu hôm nay</div>
        <div class="text-xs" style="opacity:0.8;">${todayQ}/${goal} câu hỏi</div>
      </div>
    </div>

    <div class="grid grid-4 mb-4">
      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Điểm trung bình</div>
          <div class="kpi-value">${avgScore}</div>
          <div class="kpi-foot">${completedAttempts.length} bài hoàn thành • ${state.attempts.length} tổng lượt</div>
        </div>
        <div class="kpi-icon" style="background:var(--primary-soft);color:var(--primary);">${icon('target', 21)}</div>
      </div>

      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Câu sai cần ôn</div>
          <div class="kpi-value ${wrongDue > 0 ? 'text-danger' : 'text-success'}">${wrongDue}</div>
          <div class="kpi-foot">${wrongDue > 0 ? 'Chưa nắm vững' : 'Đã sạch sổ câu sai!'}</div>
        </div>
        <div class="kpi-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('wrong', 21)}</div>
      </div>

      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Flashcard đến hạn</div>
          <div class="kpi-value">${fcDue}</div>
          <div class="kpi-foot">Trên tổng ${state.flashcards.length} thẻ nhớ</div>
        </div>
        <div class="kpi-icon" style="background:var(--info-soft);color:var(--info);">${icon('cards', 21)}</div>
      </div>

      <div class="card kpi-card">
        <div>
          <div class="kpi-label">Chuỗi ngày học</div>
          <div class="kpi-value">${getEffectiveStreak(user)} <span class="text-sm text-muted fw-600">ngày</span></div>
          <div class="kpi-foot">Kỷ lục: ${user?.longest_streak || 0} ngày • ${totalQuestionsDone} câu</div>
        </div>
        <div class="kpi-icon" style="background:var(--warning-soft);color:var(--warning);">${icon('flame', 21)}</div>
      </div>
    </div>

    <div class="dashboard-split mb-4">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="section-title">Nhịp độ ôn tập 7 ngày gần đây</h2>
            <div class="text-xs text-muted">Tổng số câu hỏi đã luyện tập theo từng ngày</div>
          </div>
          <button class="btn btn-ghost btn-sm" data-go="progress">Xem chi tiết ${icon('chevronRight', 15)}</button>
        </div>
        ${renderWeeklyBarChart(weekly)}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="section-title">Việc nên làm tiếp theo</h2>
            <div class="text-xs text-muted">Gợi ý thông minh để tối ưu điểm số</div>
          </div>
        </div>
        <div class="flex-col gap-2">
          <button class="quick-action-tile" data-go="wrong">
            <div class="kpi-icon" style="background:var(--danger-soft);color:var(--danger);width:38px;height:38px;">${icon('refresh', 18)}</div>
            <div style="flex:1;min-width:0;">
              <div class="fw-700 text-sm">Khắc phục ${wrongDue} câu từng làm sai</div>
              <div class="text-xs text-muted">Ôn lại đúng điểm yếu trước khi làm đề mới</div>
            </div>
            ${icon('chevronRight', 16, 'text-muted')}
          </button>
          <button class="quick-action-tile" data-go="flashcards">
            <div class="kpi-icon" style="background:var(--primary-soft);color:var(--primary);width:38px;height:38px;">${icon('cards', 18)}</div>
            <div style="flex:1;min-width:0;">
              <div class="fw-700 text-sm">Lật ${fcDue} thẻ Flashcard đến hạn</div>
              <div class="text-xs text-muted">Thuật toán SM-2 nhắc đúng thời điểm sắp quên</div>
            </div>
            ${icon('chevronRight', 16, 'text-muted')}
          </button>
          <button class="quick-action-tile" data-go="practice">
            <div class="kpi-icon" style="background:var(--success-soft);color:var(--success);width:38px;height:38px;">${icon('layers', 18)}</div>
            <div style="flex:1;min-width:0;">
              <div class="fw-700 text-sm">Luyện tập theo chuyên đề / dạng bài</div>
              <div class="text-xs text-muted">Chọn lọc ${state.topics.length} dạng bài với ${state.questions.length} câu hỏi</div>
            </div>
            ${icon('chevronRight', 16, 'text-muted')}
          </button>
        </div>
      </div>
    </div>

    ${pinnedExams.length > 0 ? `
      <div class="card mb-4 pinned-exams-section">
        <div class="card-header">
          <div class="flex items-center gap-2">
            <span class="kpi-icon" style="width:30px;height:30px;background:var(--warning-soft);color:var(--warning);">${icon('pin', 15)}</span>
            <div>
              <h2 class="section-title">Bộ đề đã ghim</h2>
              <div class="text-xs text-muted">Truy cập nhanh các bộ đề quan trọng bạn đang ôn</div>
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" data-go="exam-system">Xem kho đề ${icon('chevronRight', 15)}</button>
        </div>
        <div class="grid grid-3" style="gap:10px;">
          ${pinnedExams.slice(0, 6).map((ex) => {
            const sub = getSubjectById(ex.subject_id);
            const prog = getExamProgress(ex.id);
            return `
              <div class="card-soft flex-col gap-2" style="padding:12px;">
                <div class="flex items-center justify-between gap-1">
                  <span class="badge badge-neutral" style="font-size:10.5px;">${escapeHtml(sub?.name || 'Đa môn')}</span>
                  <span class="text-xs fw-700 text-primary">${prog.mastered_pct}%</span>
                </div>
                <div class="fw-700 text-sm" style="line-height:1.35;">${escapeHtml(ex.title)}</div>
                <div class="progress-track" style="height:5px;">
                  <div class="progress-fill" style="width:${prog.mastered_pct}%;"></div>
                </div>
                <div class="exam-mode-actions">
                  <button type="button" class="btn btn-primary btn-sm" data-dash-exam="${escapeHtml(ex.id)}">${icon('timer', 13)} Thi thử</button>
                  <button type="button" class="btn btn-soft btn-sm" data-dash-study="${escapeHtml(ex.id)}">${icon('lightbulb', 13)} Học</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : ''}

    <div class="dashboard-split">
      <div class="card">
        <div class="card-header">
          <h2 class="section-title">Lịch sử làm bài gần đây</h2>
          <button class="btn btn-ghost btn-sm" data-go="progress">Tất cả ${icon('chevronRight', 15)}</button>
        </div>
        ${recentAttempts.length === 0 ? `
          <div class="empty-state" style="padding:28px 16px;">
            <div class="empty-icon">${icon('book', 24)}</div>
            <p class="empty-title">Chưa có bài làm nào</p>
            <p class="empty-desc">Bắt đầu một đề thi hoặc luyện theo dạng để ghi nhận tiến độ của bạn.</p>
            <button class="btn btn-primary btn-sm mt-2" data-go="practice">Làm đề đầu tiên</button>
          </div>
        ` : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Bài làm</th>
                  <th>Môn</th>
                  <th>Kết quả</th>
                  <th>Điểm</th>
                </tr>
              </thead>
              <tbody>
                ${recentAttempts.map((att) => {
                  const sub = getSubjectById(att.subject_id);
                  const scoreNum = Number(att.score || 0);
                  const badgeCls = scoreNum >= 8 ? 'badge-success' : scoreNum >= 5 ? 'badge-warning' : 'badge-danger';
                  return `
                    <tr>
                      <td>
                        <div class="fw-600">${escapeHtml(att.title)}</div>
                        <div class="text-xs text-muted">${formatDateTimeVi(att.created_at)} • ${formatDuration(att.duration_seconds)}</div>
                      </td>
                      <td>${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : 'Tổng hợp'}</td>
                      <td><span class="fw-600">${att.correct_count}/${att.total_questions}</span></td>
                      <td><span class="badge ${badgeCls}">${scoreNum.toFixed(1)}</span></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="section-title">Độ nắm vững theo môn</h2>
        </div>
        ${mastery.map(({ sub, total, pct, bankCount }) => `
          <div class="subject-row">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="subject-dot" style="background:${escapeHtml(sub.color)};"></span>
                <span class="fw-700 text-sm">${escapeHtml(sub.name)}</span>
                <span class="text-xs text-muted">(${bankCount} câu)</span>
              </div>
              <span class="fw-700 text-sm">${total > 0 ? `${pct}%` : 'Chưa luyện'}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${total > 0 ? pct : 0}%;background:${escapeHtml(sub.color)};"></div>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

export function bindDashboardEvents() {
  document.querySelectorAll('[data-go]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.go));
  });
  const launch = (examId, instantFeedback) => {
    const exam = state.exams.find((e) => e.id === examId);
    if (!exam) return;
    const qs = state.questions.filter((q) => q.exam_id === exam.id).sort((a, b) => (a.question_order || 0) - (b.question_order || 0));
    if (!qs.length) return;
    startExamSession({
      mode: 'exam',
      exam_id: exam.id,
      subject_id: exam.subject_id,
      title: instantFeedback ? `[Luyện tập] ${exam.title}` : exam.title,
      questions: qs,
      durationSeconds: instantFeedback ? 0 : exam.duration_minutes * 60,
      instantFeedback,
    });
  };
  document.querySelectorAll('[data-dash-exam]').forEach((btn) => {
    btn.addEventListener('click', () => launch(btn.dataset.dashExam, false));
  });
  document.querySelectorAll('[data-dash-study]').forEach((btn) => {
    btn.addEventListener('click', () => launch(btn.dataset.dashStudy, true));
  });
}
