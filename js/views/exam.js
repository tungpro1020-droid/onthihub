import { renderProgressRing } from '../charts.js';
import * as db from '../db.js';
import { calculateAttemptXpBreakdown, getTierByXp } from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml, renderRichText } from '../math.js';
import {
  getSubjectById,
  getTopicById,
  isBookmarked,
  navigate,
  persistActiveExam,
  refreshData,
  state,
  triggerRender,
} from '../store.js';
import { confirmDialog, showToast } from '../toast.js';
import {
  calculateExamScore,
  checkAnswer,
  difficultyLabel,
  evaluateQuestion,
  formatAnswerText,
  formatDuration,
  getTf4Parts,
  isQuestionAnswered,
  questionTypeLabel,
} from '../utils.js';

let examTimerId = null;
let reviewFilter = 'all'; // 'all' | 'wrong' | 'correct'
let showHint = false;
let keyHandlerBound = null;

function stopExamTimer() {
  if (examTimerId) {
    clearInterval(examTimerId);
    examTimerId = null;
  }
}

export function cleanupExamRoom() {
  stopExamTimer();
  if (keyHandlerBound) {
    document.removeEventListener('keydown', keyHandlerBound);
    keyHandlerBound = null;
  }
}

export function startExamSession({ mode, exam_id = null, subject_id = null, challenge_id = null, challenge_code = null, title, questions, durationSeconds = 0, instantFeedback = false }) {
  stopExamTimer();
  showHint = false;
  reviewFilter = 'all';
  state.activeExam = {
    mode,
    exam_id,
    subject_id,
    challenge_id,
    challenge_code,
    title,
    questions,
    answers: {},
    revealed: {}, // used in instantFeedback mode
    flags: [],
    currentIndex: 0,
    durationSeconds,
    remainingSeconds: durationSeconds,
    elapsedSeconds: 0,
    instantFeedback,
    startedAt: Date.now(),
    submitted: false,
    result: null,
  };
  persistActiveExam();
  navigate('exam');
}

function startExamClock() {
  stopExamTimer();
  const s = state.activeExam;
  if (!s || s.submitted) return;

  examTimerId = setInterval(() => {
    const cur = state.activeExam;
    if (!cur || cur.submitted || state.route !== 'exam') {
      stopExamTimer();
      return;
    }
    cur.elapsedSeconds = Math.floor((Date.now() - cur.startedAt) / 1000);
    if (cur.durationSeconds > 0) {
      cur.remainingSeconds = Math.max(0, cur.durationSeconds - cur.elapsedSeconds);
      const timerEl = document.getElementById('exam-timer-display');
      if (timerEl) {
        timerEl.textContent = formatDuration(cur.remainingSeconds);
        timerEl.parentElement?.classList.toggle('urgent', cur.remainingSeconds <= 60);
      }
      if (cur.remainingSeconds <= 0) {
        stopExamTimer();
        showToast('Hết giờ làm bài! Hệ thống đang tự động nộp bài.', 'warning', 4000);
        submitExam(true);
      }
    } else {
      const timerEl = document.getElementById('exam-timer-display');
      if (timerEl) timerEl.textContent = formatDuration(cur.elapsedSeconds);
    }
  }, 1000);
}

async function submitExam(skipConfirm = false) {
  const s = state.activeExam;
  if (!s || s.submitted) return;

  const answeredCount = s.questions.filter((q) => isQuestionAnswered(q, s.answers[q.id])).length;
  const unanswered = s.questions.length - answeredCount;

  if (!skipConfirm) {
    const ok = await confirmDialog({
      title: 'Nộp bài & chấm điểm',
      message: unanswered > 0
        ? `Bạn còn ${unanswered} câu chưa trả lời. Bạn vẫn muốn nộp bài ngay chứ?`
        : 'Bạn đã hoàn thành tất cả câu hỏi. Sẵn sàng nộp bài và xem lời giải chi tiết?',
      confirmText: 'Nộp bài ngay',
    });
    if (!ok) return;
  }

  stopExamTimer();

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;
  const wrongResults = [];
  const correctIds = [];

  for (const q of s.questions) {
    const ans = s.answers[q.id];
    const evalRes = evaluateQuestion(q, ans);
    if (!evalRes.partialAnswered) {
      skippedCount += 1;
      wrongResults.push({ question_id: q.id, user_answer: '' });
    } else if (evalRes.isCorrect) {
      correctCount += 1;
      correctIds.push(q.id);
    } else {
      wrongCount += 1;
      wrongResults.push({ question_id: q.id, user_answer: String(ans ?? '') });
    }
  }

  const total = s.questions.length;
  const { score } = calculateExamScore(s.questions, s.answers);
  const durationSec = Math.max(1, Math.floor((Date.now() - s.startedAt) / 1000));
  const xpInfo = calculateAttemptXpBreakdown(s.questions, s.answers, s.mode);
  const prevTier = getTierByXp(state.user?.xp_season || 0);

  s.submitted = true;
  s.result = {
    total,
    correctCount,
    wrongCount,
    skippedCount,
    score,
    durationSec,
    xpInfo,
  };
  persistActiveExam();

  try {
    await db.saveAttempt(
      state.user,
      {
        mode: s.mode,
        exam_id: s.exam_id,
        subject_id: s.subject_id,
        title: s.title,
        total_questions: total,
        correct_count: correctCount,
        wrong_count: wrongCount,
        skipped_count: skippedCount,
        score,
        duration_seconds: durationSec,
        question_ids: s.questions.map((q) => q.id),
        answers: s.answers,
      },
      wrongResults,
      correctIds
    );
    const freshAfterAttempt = await db.getCurrentUser();
    const updatedUser = await db.awardXp(freshAfterAttempt || state.user, xpInfo.totalXp, xpInfo.maxCombo);
    if (updatedUser) state.user = updatedUser;
    if (s.challenge_id) {
      await db.submitChallengeEntry(state.user, s.challenge_id, {
        score,
        correct_count: correctCount,
        total_questions: total,
        duration_seconds: durationSec,
      });
    }
    const { invalidateLeaderboardCache } = await import('./leaderboard.js');
    invalidateLeaderboardCache();
    await refreshData();
    const newTier = getTierByXp(state.user?.xp_season || 0);
    if (newTier.id !== prevTier.id && newTier.minXp > prevTier.minXp) {
      showToast(`THĂNG HẠNG! Bạn vừa lên bậc ${newTier.emoji} ${newTier.name}!`, 'success', 5500);
    } else if (s.challenge_id) {
      showToast(`Đã ghi nhận ${score.toFixed(1)}đ lên phòng thách đấu ${s.challenge_code || ''}! (+${xpInfo.totalXp} XP)`, 'success', 4800);
    } else if (wrongResults.length > 0) {
      showToast(`+${xpInfo.totalXp} XP! Đã lưu ${wrongResults.length} câu sai vào Sổ tay.`, 'info', 4200);
    } else {
      showToast(`Xuất sắc 100%! Nhận +${xpInfo.totalXp} XP (Combo max x${xpInfo.maxCombo})!`, 'success', 4800);
    }
  } catch (err) {
    showToast(`Không lưu được kết quả lên máy chủ: ${err.message}`, 'error');
  }

  triggerRender();
}

export function renderExamView() {
  const s = state.activeExam;
  if (!s || !Array.isArray(s.questions) || s.questions.length === 0) {
    return `
      <div class="card empty-state">
        <div class="empty-icon">${icon('book', 26)}</div>
        <p class="empty-title">Chưa có phiên làm bài nào đang mở</p>
        <p class="empty-desc">Hãy chọn một đề thi hoặc luyện theo chuyên đề để bắt đầu.</p>
        <button class="btn btn-primary mt-2" id="back-to-practice-empty">Chọn đề luyện ngay</button>
      </div>
    `;
  }

  if (s.submitted && s.result) {
    return renderExamResults(s);
  }

  const q = s.questions[s.currentIndex];
  const sub = getSubjectById(q.subject_id);
  const topic = getTopicById(q.topic_id);
  const diff = difficultyLabel(q.difficulty);
  const userAns = s.answers[q.id];
  const isRevealed = Boolean(s.instantFeedback && s.revealed[q.id]);
  const isCorrect = isRevealed && checkAnswer(q, userAns);
  const flagged = s.flags.includes(q.id);
  const bookmarked = isBookmarked(q.id);
  const answeredCount = s.questions.filter((item) => isQuestionAnswered(item, s.answers[item.id])).length;
  const progressPct = Math.round((answeredCount / s.questions.length) * 100);
  const timerValue = s.durationSeconds > 0 ? s.remainingSeconds : s.elapsedSeconds;
  let liveCombo = 0;
  if (s.instantFeedback) {
    for (let i = s.currentIndex; i >= 0; i--) {
      const qi = s.questions[i];
      if (!s.revealed[qi.id]) continue;
      if (checkAnswer(qi, s.answers[qi.id])) liveCombo += 1;
      else break;
    }
  }

  return `
    <div class="exam-room-header">
      <div class="flex items-center gap-3" style="min-width:0;flex:1;">
        <button class="btn btn-ghost btn-sm" id="exit-exam-btn" title="Thoát phòng thi">${icon('arrowLeft', 16)} Thoát</button>
        <div style="min-width:0;">
          <div class="fw-700" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:440px;">${escapeHtml(s.title)}</div>
          <div class="flex items-center gap-2 text-xs text-muted">
            <span>Đã trả lời ${answeredCount}/${s.questions.length} câu (${progressPct}%)</span>
            ${s.instantFeedback ? `<span class="badge badge-info" style="padding:1px 7px;font-size:10.5px;">Xem giải ngay</span>` : ''}
            ${liveCombo >= 2 ? `<span class="combo-pill">🔥 Combo x${liveCombo}</span>` : ''}
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <div class="exam-timer ${s.durationSeconds > 0 && s.remainingSeconds <= 60 ? 'urgent' : ''}">
          ${icon('clock', 16)}
          <span id="exam-timer-display">${formatDuration(timerValue)}</span>
        </div>
        <button class="btn btn-primary" id="submit-exam-btn">${icon('check', 16)} Nộp bài</button>
      </div>
    </div>

    <div class="progress-track mb-4" style="height:6px;">
      <div class="progress-fill" style="width:${progressPct}%;"></div>
    </div>

    <div class="exam-layout">
      <div class="card question-card">
        <div class="question-top">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="question-num">Câu ${s.currentIndex + 1} / ${s.questions.length}</span>
            ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
            ${topic ? `<span class="badge badge-primary">${escapeHtml(topic.name)}</span>` : ''}
            <span class="badge ${diff.cls}">${diff.label}</span>
          </div>

          <div class="flex items-center gap-1">
            <button class="btn btn-sm ${flagged ? 'btn-soft' : 'btn-ghost'}" id="flag-q-btn" title="Đặt cờ xem lại (Phím F)">
              ${icon('flag', 15)} ${flagged ? 'Đã gắn cờ' : 'Xem lại'}
            </button>
            <button class="btn-icon" id="bookmark-q-btn" title="${bookmarked ? 'Bỏ đánh dấu' : 'Lưu vào câu yêu thích'}" style="color:${bookmarked ? 'var(--warning)' : 'var(--text-muted)'};">
              ${icon('bookmark', 17)}
            </button>
          </div>
        </div>

        <div class="text-xs text-muted mb-2 fw-600">${questionTypeLabel(q.type)}</div>
        <div class="question-body rich-text">${renderRichText(q.content)}</div>

        ${q.type === 'mcq' ? `
          <div class="options-list">
            ${(q.options || []).map((opt, idx) => {
              const letter = 'ABCD'[idx];
              const isSelected = String(userAns) === String(idx);
              const isRightOpt = String(q.correct_answer) === String(idx);
              let cls = '';
              if (isRevealed) {
                if (isRightOpt) cls = 'correct';
                else if (isSelected && !isRightOpt) cls = 'wrong';
              } else if (isSelected) {
                cls = 'selected';
              }
              return `
                <button class="option-item ${cls}" data-pick-opt="${idx}" ${isRevealed ? 'disabled' : ''}>
                  <span class="option-letter">${letter}</span>
                  <div class="rich-text" style="flex:1;padding-top:3px;">${renderRichText(opt)}</div>
                  ${isRevealed && isRightOpt ? `<span class="text-success" style="margin-top:4px;">${icon('checkCircle', 19)}</span>` : ''}
                  ${isRevealed && isSelected && !isRightOpt ? `<span class="text-danger" style="margin-top:4px;">${icon('wrong', 19)}</span>` : ''}
                </button>
              `;
            }).join('')}
          </div>
        ` : q.type === 'tf4' ? `
          <div class="text-xs text-muted mb-2">Thang điểm chuẩn Bộ GD&ĐT: đúng 1 ý <strong>0,1đ</strong> • 2 ý <strong>0,25đ</strong> • 3 ý <strong>0,5đ</strong> • 4 ý <strong>1,0đ</strong></div>
          <div class="tf4-list">
            ${(() => {
              const actual = getTf4Parts(userAns);
              const expected = getTf4Parts(q.correct_answer);
              return (q.options || []).slice(0, 4).map((stmt, idx) => {
                const picked = actual[idx];
                const rightVal = expected[idx];
                const okSub = isRevealed && picked === rightVal;
                const rowCls = isRevealed ? (okSub ? 'row-correct' : 'row-wrong') : '';
                return `
                  <div class="tf4-row ${rowCls}">
                    <div class="tf4-statement">
                      <span class="tf4-key">${'abcd'[idx]}</span>
                      <div class="rich-text" style="flex:1;">${renderRichText(stmt)}</div>
                    </div>
                    <div class="tf4-actions">
                      <button type="button" class="tf4-pill ${isRevealed ? (rightVal === 'T' ? 'correct' : (picked === 'T' ? 'wrong' : '')) : (picked === 'T' ? 'selected' : '')}"
                        data-pick-tf4="${idx}" data-val="T" ${isRevealed ? 'disabled' : ''}>Đúng</button>
                      <button type="button" class="tf4-pill ${isRevealed ? (rightVal === 'F' ? 'correct' : (picked === 'F' ? 'wrong' : '')) : (picked === 'F' ? 'selected' : '')}"
                        data-pick-tf4="${idx}" data-val="F" ${isRevealed ? 'disabled' : ''}>Sai</button>
                    </div>
                  </div>
                `;
              }).join('');
            })()}
          </div>
          ${isRevealed ? (() => {
            const ev = evaluateQuestion(q, userAns, true);
            return `<div class="mt-2 text-sm fw-700 ${ev.isCorrect ? 'text-success' : 'text-warning'}">Đúng ${ev.correctSubs}/4 ý → +${ev.earnedPoints.toFixed(2).replace(/\.?0+$/, '')} điểm</div>`;
          })() : ''}
        ` : q.type === 'tf' ? `
          <div class="tf-grid">
            ${[
              { val: 'true', label: 'Đúng' },
              { val: 'false', label: 'Sai' },
            ].map((item) => {
              const isSelected = String(userAns) === item.val;
              const isRightOpt = String(q.correct_answer).toLowerCase() === item.val;
              let cls = '';
              if (isRevealed) {
                if (isRightOpt) cls = 'correct';
                else if (isSelected && !isRightOpt) cls = 'wrong';
              } else if (isSelected) cls = 'selected';
              return `
                <button class="tf-btn ${cls}" data-pick-tf="${item.val}" ${isRevealed ? 'disabled' : ''}>
                  ${item.val === 'true' ? icon('checkCircle', 18) : icon('wrong', 18)}
                  <span>${item.label}</span>
                </button>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="flex gap-2 flex-wrap items-center">
            <input type="text" class="input" id="short-answer-input" value="${escapeHtml(userAns || '')}"
              placeholder="Nhập đáp án của bạn (ví dụ: 0.4 hoặc 9)" style="max-width:340px;" ${isRevealed ? 'disabled' : ''} />
            ${s.instantFeedback && !isRevealed ? `<button class="btn btn-primary" id="check-short-btn">Kiểm tra</button>` : ''}
          </div>
          ${isRevealed ? `
            <div class="mt-2 text-sm fw-600 ${isCorrect ? 'text-success' : 'text-danger'}">
              ${isCorrect ? 'Chính xác!' : `Chưa đúng. Đáp án đúng: ${escapeHtml(formatAnswerText(q, q.correct_answer))}`}
            </div>
          ` : ''}
        `}

        ${q.hint && !isRevealed ? `
          <div class="mt-3">
            <button class="btn btn-ghost btn-sm" id="toggle-hint-btn">
              ${icon('lightbulb', 15)} ${showHint ? 'Ẩn gợi ý' : 'Xem gợi ý'}
            </button>
            ${showHint ? `<div class="hint-box rich-text"><strong>Gợi ý:</strong> ${renderRichText(q.hint)}</div>` : ''}
          </div>
        ` : ''}

        ${s.instantFeedback && !isRevealed && q.type !== 'short' && (q.type === 'tf4' ? getTf4Parts(userAns).some(Boolean) : userAns !== undefined) ? `
          <div class="mt-3">
            <button class="btn btn-soft btn-sm" id="reveal-now-btn">${icon('eye', 15)} Kiểm tra đáp án & Xem lời giải</button>
          </div>
        ` : ''}

        ${isRevealed ? `
          <div class="explanation-box ${isCorrect ? 'is-correct' : 'is-wrong'}">
            <div class="explanation-title ${isCorrect ? 'text-success' : 'text-danger'}">
              ${isCorrect ? `${icon('checkCircle', 17)} Trả lời chính xác!` : `${icon('wrong', 17)} Chưa chính xác — Đáp án đúng là:`}
              ${!isCorrect ? `<span class="rich-text" style="color:var(--text);">${renderRichText(formatAnswerText(q, q.correct_answer))}</span>` : ''}
            </div>
            <div class="rich-text text-sm" style="color:var(--text);">
              <strong>Lời giải chi tiết:</strong><br/>
              ${q.explanation ? renderRichText(q.explanation) : '<span class="text-muted">Chưa có lời giải cho câu này.</span>'}
            </div>
          </div>
        ` : ''}

        <div class="question-nav-bar">
          <button class="btn btn-secondary" id="prev-q-btn" ${s.currentIndex === 0 ? 'disabled' : ''}>
            ${icon('arrowLeft', 16)} Câu trước
          </button>
          <div class="text-xs text-muted hide-mobile">
            Phím tắt: <span class="kbd">←</span> <span class="kbd">→</span> chuyển câu • <span class="kbd">A–D</span> chọn đáp án • <span class="kbd">F</span> gắn cờ
          </div>
          ${s.currentIndex < s.questions.length - 1 ? `
            <button class="btn btn-primary" id="next-q-btn">Câu tiếp ${icon('arrowRight', 16)}</button>
          ` : `
            <button class="btn btn-success" id="finish-exam-btn">${icon('check', 16)} Hoàn tất & Nộp bài</button>
          `}
        </div>
      </div>

      <aside class="card palette-card">
        <div class="flex items-center justify-between">
          <h3 class="section-title">Danh sách câu hỏi</h3>
          <span class="badge badge-neutral">${answeredCount}/${s.questions.length}</span>
        </div>

        <div class="palette-grid">
          ${s.questions.map((item, idx) => {
            const a = s.answers[item.id];
            const hasAns = isQuestionAnswered(item, a);
            const rev = s.instantFeedback && s.revealed[item.id];
            const cls = [
              'palette-btn',
              idx === s.currentIndex ? 'current' : '',
              rev ? (checkAnswer(item, a) ? 'correct' : 'wrong') : (hasAns ? 'answered' : ''),
              s.flags.includes(item.id) ? 'flagged' : '',
            ].join(' ');
            return `<button class="${cls}" data-jump-q="${idx}">${idx + 1}</button>`;
          }).join('')}
        </div>

        <div class="legend-row mb-3">
          <span class="legend-item"><span class="legend-dot" style="background:var(--primary-soft);border:1px solid var(--primary-border);"></span>Đã làm</span>
          <span class="legend-item"><span class="legend-dot" style="background:var(--warning);"></span>Xem lại</span>
          <span class="legend-item"><span class="legend-dot" style="background:var(--bg);border:1px solid var(--border-strong);"></span>Chưa làm</span>
        </div>

        <button class="btn btn-primary w-full" id="palette-submit-btn">${icon('check', 16)} Nộp bài (${answeredCount}/${s.questions.length})</button>
      </aside>
    </div>
  `;
}

function renderExamResults(s) {
  const { total, correctCount, wrongCount, skippedCount, score, durationSec, xpInfo } = s.result;
  const ringColor = score >= 8 ? '#059669' : score >= 5 ? '#D97706' : '#E11D48';
  const verdict = score >= 9 ? 'Xuất sắc! Phong độ đỉnh cao!'
    : score >= 8 ? 'Rất tốt! Tiếp tục giữ vững nhé!'
    : score >= 6.5 ? 'Khá ổn, ôn lại các câu sai để bứt phá!'
    : score >= 5 ? 'Đạt yêu cầu, cần luyện thêm chuyên đề yếu.'
    : 'Đừng nản! Xem kỹ lời giải và làm lại các câu sai nhé.';

  const wrongQuestions = s.questions.filter((q) => !checkAnswer(q, s.answers[q.id]));
  const filteredList = s.questions.filter((q) => {
    const ok = checkAnswer(q, s.answers[q.id]);
    if (reviewFilter === 'wrong') return !ok;
    if (reviewFilter === 'correct') return ok;
    return true;
  });

  return `
    <div class="result-hero">
      <div class="score-ring-wrap">
        ${renderProgressRing(score * 10, 128, 10, ringColor, 'var(--border)', score.toFixed(1))}
      </div>
      <div style="flex:1;min-width:240px;">
        <span class="badge ${score >= 8 ? 'badge-success' : score >= 5 ? 'badge-warning' : 'badge-danger'} mb-2">
          Kết quả bài làm
        </span>
        <h1 class="page-title" style="margin-bottom:6px;">${escapeHtml(verdict)}</h1>
        <p class="text-secondary text-sm" style="margin:0 0 12px;">${escapeHtml(s.title)} • Thời gian làm bài: <strong>${formatDuration(durationSec)}</strong></p>
        ${xpInfo ? `
          <div class="xp-reward-strip mb-3">
            <span class="xp-total-badge">+${xpInfo.totalXp} XP</span>
            <span class="text-xs text-secondary">Cơ bản: +${xpInfo.baseXp}</span>
            ${xpInfo.comboXp > 0 ? `<span class="text-xs fw-700 text-warning">🔥 Combo x${xpInfo.maxCombo}: +${xpInfo.comboXp}</span>` : ''}
            ${xpInfo.perfectBonus > 0 ? `<span class="text-xs fw-700 text-success">🎯 Điểm tuyệt đối: +${xpInfo.perfectBonus}</span>` : ''}
            ${xpInfo.reviewBonus > 0 ? `<span class="text-xs fw-700 text-primary">🛡️ Sửa sai: +${xpInfo.reviewBonus}</span>` : ''}
          </div>
        ` : ''}
        <div class="flex gap-2 flex-wrap">
          ${wrongQuestions.length > 0 ? `
            <button class="btn btn-danger" id="retry-wrong-btn">
              ${icon('refresh', 16)} Làm lại ${wrongQuestions.length} câu sai ngay
            </button>
          ` : ''}
          <button class="btn btn-primary" id="retry-all-btn">${icon('play', 16)} Làm lại toàn bộ</button>
          <button class="btn btn-soft" id="goto-leaderboard-btn">${icon('award', 16)} ${s.challenge_id ? 'Xem bảng thách đấu' : 'Xem bảng xếp hạng'}</button>
          <button class="btn btn-secondary" id="goto-wrong-bank-btn">${icon('wrong', 16)} Sổ tay câu sai</button>
          <button class="btn btn-ghost" id="back-practice-btn">${icon('arrowLeft', 16)} Danh sách đề</button>
        </div>
      </div>
    </div>

    <div class="grid grid-4 mb-4">
      <div class="card kpi-card">
        <div><div class="kpi-label">Trả lời đúng</div><div class="kpi-value text-success">${correctCount}</div></div>
        <div class="kpi-icon" style="background:var(--success-soft);color:var(--success);">${icon('checkCircle', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Trả lời sai</div><div class="kpi-value text-danger">${wrongCount}</div></div>
        <div class="kpi-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('wrong', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Bỏ qua</div><div class="kpi-value text-warning">${skippedCount}</div></div>
        <div class="kpi-icon" style="background:var(--warning-soft);color:var(--warning);">${icon('alert', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Độ chính xác</div><div class="kpi-value">${total ? Math.round((correctCount / total) * 100) : 0}%</div></div>
        <div class="kpi-icon" style="background:var(--primary-soft);color:var(--primary);">${icon('target', 20)}</div>
      </div>
    </div>

    <div class="flex items-center justify-between flex-wrap gap-2 mb-3">
      <h2 class="section-title">Chi tiết đáp án & lời giải</h2>
      <div class="tabs">
        <button class="tab-btn ${reviewFilter === 'all' ? 'active' : ''}" data-rev-filter="all">Tất cả (${total})</button>
        <button class="tab-btn ${reviewFilter === 'wrong' ? 'active' : ''}" data-rev-filter="wrong">Sai / Bỏ qua (${wrongQuestions.length})</button>
        <button class="tab-btn ${reviewFilter === 'correct' ? 'active' : ''}" data-rev-filter="correct">Đúng (${correctCount})</button>
      </div>
    </div>

    <div class="flex-col gap-3">
      ${filteredList.map((q) => {
        const idx = s.questions.findIndex((x) => x.id === q.id);
        const userAns = s.answers[q.id];
        const ok = checkAnswer(q, userAns);
        const topic = getTopicById(q.topic_id);
        return `
          <div class="card" style="border-left:4px solid ${ok ? 'var(--success)' : 'var(--danger)'};">
            <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
              <div class="flex items-center gap-2">
                <span class="badge ${ok ? 'badge-success' : 'badge-danger'}">Câu ${idx + 1}: ${ok ? 'Đúng' : 'Sai'}</span>
                ${topic ? `<span class="badge badge-neutral">${escapeHtml(topic.name)}</span>` : ''}
              </div>
            </div>
            <div class="rich-text fw-600 mb-3" style="font-size:15.5px;">${renderRichText(q.content)}</div>
            <div class="answer-compare mb-3">
              <div class="compare-box ${ok ? 'right-ans' : 'user-wrong'}">
                <div class="text-xs fw-700 text-muted mb-1">Lựa chọn của bạn</div>
                <div class="rich-text fw-600">${renderRichText(formatAnswerText(q, userAns))}</div>
              </div>
              <div class="compare-box right-ans">
                <div class="text-xs fw-700 text-muted mb-1">Đáp án đúng</div>
                <div class="rich-text fw-600">${renderRichText(formatAnswerText(q, q.correct_answer))}</div>
              </div>
            </div>
            ${q.explanation ? `
              <div class="card-soft">
                <div class="text-xs fw-700 text-primary mb-1">Lời giải chi tiết</div>
                <div class="rich-text text-sm">${renderRichText(q.explanation)}</div>
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function bindExamEvents() {
  const s = state.activeExam;
  document.getElementById('back-to-practice-empty')?.addEventListener('click', () => navigate('practice'));
  if (!s) return;

  if (keyHandlerBound) {
    document.removeEventListener('keydown', keyHandlerBound);
    keyHandlerBound = null;
  }

  if (s.submitted) {
    stopExamTimer();
    document.querySelectorAll('[data-rev-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        reviewFilter = btn.dataset.revFilter;
        triggerRender();
      });
    });
    document.getElementById('retry-wrong-btn')?.addEventListener('click', () => {
      const wrongQs = s.questions.filter((q) => !checkAnswer(q, s.answers[q.id]));
      startExamSession({
        mode: 'wrong_review',
        exam_id: null,
        subject_id: s.subject_id,
        title: `Ôn lại câu sai: ${s.title}`,
        questions: wrongQs,
        durationSeconds: 0,
        instantFeedback: true,
      });
    });
    document.getElementById('retry-all-btn')?.addEventListener('click', () => {
      startExamSession({
        mode: s.mode,
        exam_id: s.exam_id,
        subject_id: s.subject_id,
        title: s.title,
        questions: s.questions,
        durationSeconds: s.durationSeconds,
        instantFeedback: s.instantFeedback,
      });
    });
    document.getElementById('goto-wrong-bank-btn')?.addEventListener('click', () => {
      state.activeExam = null;
      persistActiveExam();
      navigate('wrong');
    });
    document.getElementById('goto-leaderboard-btn')?.addEventListener('click', () => {
      state.activeExam = null;
      persistActiveExam();
      navigate('leaderboard');
    });
    document.getElementById('back-practice-btn')?.addEventListener('click', () => {
      state.activeExam = null;
      persistActiveExam();
      navigate('practice');
    });
    return;
  }

  // Active exam mode
  startExamClock();
  const q = s.questions[s.currentIndex];

  const goIndex = (newIdx) => {
    if (newIdx < 0 || newIdx >= s.questions.length) return;
    s.currentIndex = newIdx;
    showHint = false;
    persistActiveExam();
    triggerRender();
  };

  document.getElementById('exit-exam-btn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Thoát phòng thi?',
      message: 'Tiến độ bài làm hiện tại sẽ không được chấm điểm nếu bạn thoát.',
      confirmText: 'Thoát',
      danger: true,
    });
    if (!ok) return;
    cleanupExamRoom();
    state.activeExam = null;
    persistActiveExam();
    navigate('practice');
  });

  document.getElementById('submit-exam-btn')?.addEventListener('click', () => submitExam(false));
  document.getElementById('palette-submit-btn')?.addEventListener('click', () => submitExam(false));
  document.getElementById('finish-exam-btn')?.addEventListener('click', () => submitExam(false));

  document.getElementById('prev-q-btn')?.addEventListener('click', () => goIndex(s.currentIndex - 1));
  document.getElementById('next-q-btn')?.addEventListener('click', () => goIndex(s.currentIndex + 1));

  document.querySelectorAll('[data-jump-q]').forEach((btn) => {
    btn.addEventListener('click', () => goIndex(Number(btn.dataset.jumpQ)));
  });

  document.getElementById('flag-q-btn')?.addEventListener('click', () => {
    const idx = s.flags.indexOf(q.id);
    if (idx >= 0) s.flags.splice(idx, 1);
    else s.flags.push(q.id);
    persistActiveExam();
    triggerRender();
  });

  document.getElementById('bookmark-q-btn')?.addEventListener('click', async () => {
    const cur = isBookmarked(q.id);
    const next = await db.toggleBookmark(state.user, q.id, cur);
    await refreshData();
    showToast(next ? 'Đã lưu câu hỏi vào danh sách đánh dấu.' : 'Đã bỏ đánh dấu câu hỏi.', 'info', 2000);
    triggerRender();
  });

  document.getElementById('toggle-hint-btn')?.addEventListener('click', () => {
    showHint = !showHint;
    triggerRender();
  });

  document.querySelectorAll('[data-pick-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      s.answers[q.id] = btn.dataset.pickOpt;
      if (s.instantFeedback) s.revealed[q.id] = true;
      persistActiveExam();
      triggerRender();
    });
  });

  document.querySelectorAll('[data-pick-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      s.answers[q.id] = btn.dataset.pickTf;
      if (s.instantFeedback) s.revealed[q.id] = true;
      persistActiveExam();
      triggerRender();
    });
  });

  document.querySelectorAll('[data-pick-tf4]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.pickTf4);
      const val = btn.dataset.val;
      const parts = getTf4Parts(s.answers[q.id]);
      parts[idx] = val;
      s.answers[q.id] = parts.join(',');
      if (s.instantFeedback && parts.every((p) => p === 'T' || p === 'F')) {
        s.revealed[q.id] = true;
      }
      persistActiveExam();
      triggerRender();
    });
  });

  document.getElementById('short-answer-input')?.addEventListener('input', (e) => {
    s.answers[q.id] = e.target.value;
    persistActiveExam();
  });
  document.getElementById('short-answer-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && s.instantFeedback && !s.revealed[q.id]) {
      s.revealed[q.id] = true;
      persistActiveExam();
      triggerRender();
    }
  });
  document.getElementById('check-short-btn')?.addEventListener('click', () => {
    s.revealed[q.id] = true;
    persistActiveExam();
    triggerRender();
  });
  document.getElementById('reveal-now-btn')?.addEventListener('click', () => {
    s.revealed[q.id] = true;
    persistActiveExam();
    triggerRender();
  });

  keyHandlerBound = (e) => {
    if (state.route !== 'exam' || !state.activeExam || state.activeExam.submitted) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.key === 'ArrowRight') goIndex(s.currentIndex + 1);
    else if (e.key === 'ArrowLeft') goIndex(s.currentIndex - 1);
    else if (e.key.toLowerCase() === 'f') {
      const i = s.flags.indexOf(q.id);
      if (i >= 0) s.flags.splice(i, 1);
      else s.flags.push(q.id);
      persistActiveExam();
      triggerRender();
    } else if (q.type === 'mcq' && !(s.instantFeedback && s.revealed[q.id])) {
      const map = { a: '0', b: '1', c: '2', d: '3', '1': '0', '2': '1', '3': '2', '4': '3' };
      const pick = map[e.key.toLowerCase()];
      if (pick !== undefined && q.options?.[Number(pick)] !== undefined) {
        s.answers[q.id] = pick;
        if (s.instantFeedback) s.revealed[q.id] = true;
        persistActiveExam();
        triggerRender();
      }
    }
  };
  document.addEventListener('keydown', keyHandlerBound);
}
