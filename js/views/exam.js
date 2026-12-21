import { renderProgressRing } from '../charts.js';
import * as db from '../db.js';
import { DAILY_XP_CAP, getCodeforcesRank, getTierByXp } from '../gamification.js';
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
  formatAnswerText,
  formatDuration,
  getTf4Parts,
  isQuestionAnswered,
  questionTypeLabel,
  difficultyLabel,
  shuffle,
} from '../utils.js';

const AFK_THRESHOLD_MS = 60000;
const NO_SHUFFLE_OPT_RE = /(?:^|[^\p{L}\p{N}])(tất cả|cả hai|cả ba|cả bốn|cả\s+[abcd]|không có đáp án|không đáp án nào|đáp án trên|phương án trên|câu trên|ý trên|mệnh đề trên|các ý trên|[abcd]\s*(?:,|và|&)\s*[abcd]\s*(?:đều|đúng|sai|chính xác))(?=[^\p{L}\p{N}]|$)/iu;
const SHORT_COMBO_OPT_RE = /^(?:cả\s*)?[abcd]\s*(?:,|và|&)\s*[abcd]\s*\.?$/iu;
const SECTION_META = {
  mcq: { code: 'Phần I', label: 'Trắc nghiệm A/B/C/D' },
  tf: { code: 'Phần II', label: 'Đúng / Sai' },
  short: { code: 'Phần III', label: 'Trả lời ngắn' },
};

function getQuestionSectionKey(q) {
  if (q?.type === 'mcq') return 'mcq';
  if (q?.type === 'tf' || q?.type === 'tf4') return 'tf';
  return 'short';
}

function shouldShuffleMcqOptions(q) {
  if (q?.type !== 'mcq' || !Array.isArray(q.options) || q.options.length !== 4) return false;
  return q.options.every((opt) => {
    const txt = String(opt ?? '').trim();
    if (!txt) return false;
    return !NO_SHUFFLE_OPT_RE.test(txt) && !SHORT_COMBO_OPT_RE.test(txt);
  });
}

function prepareGroupedQuestions(questions, shuffleQuestions = true, shuffleOptions = true) {
  const mcq = [];
  const tf = [];
  const short = [];
  for (const q of questions || []) {
    const sec = getQuestionSectionKey(q);
    if (sec === 'mcq') mcq.push(q);
    else if (sec === 'tf') tf.push(q);
    else short.push(q);
  }
  const ordered = [
    ...(shuffleQuestions ? shuffle(mcq) : mcq),
    ...(shuffleQuestions ? shuffle(tf) : tf),
    ...(shuffleQuestions ? shuffle(short) : short),
  ];
  const optionMaps = {};
  let shuffledAnyOptions = false;
  for (const q of ordered) {
    if (q?.type === 'mcq' && Array.isArray(q.options) && q.options.length > 0) {
      const base = q.options.map((_, i) => i);
      if (shuffleOptions && shouldShuffleMcqOptions(q)) {
        const perm = shuffle(base);
        optionMaps[q.id] = perm;
        if (perm.some((v, i) => v !== i)) shuffledAnyOptions = true;
      } else {
        optionMaps[q.id] = base;
      }
    }
  }
  const partCount = [mcq.length > 0, tf.length > 0, short.length > 0].filter(Boolean).length;
  return { ordered, optionMaps, partCount, shuffledAnyOptions };
}

function getMcqOptionOrder(s, q) {
  const len = Array.isArray(q?.options) ? q.options.length : 0;
  const mapped = s?.optionMaps?.[q?.id];
  if (Array.isArray(mapped) && mapped.length === len) return mapped;
  return Array.from({ length: len }, (_, i) => i);
}

function formatAnswerForSession(s, q, rawAnswer) {
  if (q?.type === 'mcq' && rawAnswer !== undefined && rawAnswer !== null && String(rawAnswer).trim() !== '') {
    const origIdx = Number(rawAnswer);
    const order = getMcqOptionOrder(s, q);
    const dispIdx = order.indexOf(origIdx);
    const letter = ['A', 'B', 'C', 'D'][dispIdx >= 0 ? dispIdx : origIdx];
    const opt = Array.isArray(q.options) ? q.options[origIdx] : '';
    return letter ? `${letter}. ${opt ?? ''}` : String(rawAnswer);
  }
  return formatAnswerText(q, rawAnswer);
}

let examTimerId = null;
let reviewFilter = 'all'; // 'all' | 'wrong' | 'correct'
let showHint = false;
let keyHandlerBound = null;
let activityHandlerBound = null;
let visibilityHandlerBound = null;
let swipeStageEl = null;
let touchStartHandlerBound = null;
let touchEndHandlerBound = null;
let touchCancelHandlerBound = null;
let lastActivityAt = Date.now();
let isAfkNow = false;
let isStartingSession = false;
let isSubmitting = false;
let isRevealing = false;
let isSliding = false;
let slideSwapTimer = null;
let slideCleanTimer = null;

function prefersReducedMotion() {
  return document.documentElement.getAttribute('data-motion') === 'off';
}

function clearSlideTimers() {
  if (slideSwapTimer) {
    clearTimeout(slideSwapTimer);
    slideSwapTimer = null;
  }
  if (slideCleanTimer) {
    clearTimeout(slideCleanTimer);
    slideCleanTimer = null;
  }
  isSliding = false;
}

function playChoicePop(el) {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove('choice-pop');
  void el.offsetWidth;
  el.classList.add('choice-pop');
  el.addEventListener('animationend', () => el.classList.remove('choice-pop'), { once: true });
}

function stopExamTimer() {
  if (examTimerId) {
    clearInterval(examTimerId);
    examTimerId = null;
  }
}

function unbindActivityListeners() {
  if (activityHandlerBound) {
    ['mousemove', 'pointerdown', 'keydown', 'scroll', 'touchstart', 'input'].forEach((ev) => {
      document.removeEventListener(ev, activityHandlerBound, { passive: true });
    });
    activityHandlerBound = null;
  }
  if (visibilityHandlerBound) {
    document.removeEventListener('visibilitychange', visibilityHandlerBound);
    visibilityHandlerBound = null;
  }
}

function bindActivityListeners() {
  unbindActivityListeners();
  lastActivityAt = Date.now();
  isAfkNow = Boolean(document.hidden);

  activityHandlerBound = () => {
    lastActivityAt = Date.now();
    if (isAfkNow && !document.hidden) {
      isAfkNow = false;
      const badge = document.getElementById('exam-afk-badge');
      if (badge) badge.style.display = 'none';
    }
  };
  visibilityHandlerBound = () => {
    if (document.hidden) {
      isAfkNow = true;
    } else {
      lastActivityAt = Date.now();
      isAfkNow = false;
    }
    const badge = document.getElementById('exam-afk-badge');
    if (badge) badge.style.display = isAfkNow ? 'inline-flex' : 'none';
  };

  ['mousemove', 'pointerdown', 'keydown', 'scroll', 'touchstart', 'input'].forEach((ev) => {
    document.addEventListener(ev, activityHandlerBound, { passive: true });
  });
  document.addEventListener('visibilitychange', visibilityHandlerBound);
}

function unbindSwipeListeners() {
  if (swipeStageEl) {
    if (touchStartHandlerBound) swipeStageEl.removeEventListener('touchstart', touchStartHandlerBound);
    if (touchEndHandlerBound) swipeStageEl.removeEventListener('touchend', touchEndHandlerBound);
    if (touchCancelHandlerBound) swipeStageEl.removeEventListener('touchcancel', touchCancelHandlerBound);
  }
  swipeStageEl = null;
  touchStartHandlerBound = null;
  touchEndHandlerBound = null;
  touchCancelHandlerBound = null;
}

export function cleanupExamRoom() {
  stopExamTimer();
  unbindActivityListeners();
  unbindSwipeListeners();
  clearSlideTimers();
  if (keyHandlerBound) {
    document.removeEventListener('keydown', keyHandlerBound);
    keyHandlerBound = null;
  }
}

function getRevealForQuestion(s, q) {
  if (!s || !q) return null;
  return s.revealedData?.[q.id] || null;
}

function getResultReview(s, q) {
  if (!s || !q) return null;
  return s.result?.reviews?.[q.id] || null;
}

export async function startExamSession({
  mode,
  exam_id = null,
  subject_id = null,
  challenge_id = null,
  challenge_code = null,
  title,
  questions,
  durationSeconds = 0,
  instantFeedback = false,
  shuffleQuestions = true,
  shuffleOptions = true,
}) {
  if (isStartingSession) return;
  if (!Array.isArray(questions) || !questions.length) {
    showToast('Không có câu hỏi nào để bắt đầu.', 'warning');
    return;
  }

  isStartingSession = true;
  stopExamTimer();
  showHint = false;
  reviewFilter = 'all';

  const { ordered: groupedQuestions, optionMaps } = prepareGroupedQuestions(
    questions,
    shuffleQuestions,
    shuffleOptions,
  );

  try {
    const serverSess = await db.startExamSessionServer({
      mode,
      exam_id,
      subject_id,
      challenge_id,
      title,
      question_ids: groupedQuestions.map((q) => q.id),
      durationSeconds,
      instantFeedback,
    });

    const effectiveInstant = Boolean(serverSess?.is_instant);
    const effectiveDuration = Number(serverSess?.duration_seconds ?? durationSeconds) || 0;
    const serverStartMs = serverSess?.started_at ? new Date(serverSess.started_at).getTime() : Date.now();

    state.activeExam = {
      session_id: serverSess?.session_id || null,
      mode,
      exam_id,
      subject_id,
      challenge_id,
      challenge_code,
      title: challenge_id ? `[Thách đấu ${challenge_code || ''}] ${String(title || '').replace(/^\[Thách đấu [^\]]+\]\s*/, '')}` : title,
      questions: groupedQuestions,
      optionMaps,
      shuffled: Boolean(shuffleQuestions || shuffleOptions),
      shuffleQuestions: Boolean(shuffleQuestions),
      shuffleOptions: Boolean(shuffleOptions),
      answers: {},
      revealed: {},
      revealedData: {},
      flags: [],
      currentIndex: 0,
      durationSeconds: effectiveDuration,
      remainingSeconds: effectiveDuration,
      elapsedSeconds: 0,
      activeSeconds: 0,
      instantFeedback: effectiveInstant,
      startedAt: Number.isFinite(serverStartMs) ? serverStartMs : Date.now(),
      submitted: false,
      result: null,
    };
    persistActiveExam();
    navigate('exam');
  } catch (err) {
    showToast(`Không thể mở phiên làm bài: ${err.message}`, 'error');
  } finally {
    isStartingSession = false;
  }
}

function startExamClock() {
  stopExamTimer();
  const s = state.activeExam;
  if (!s || s.submitted) return;
  bindActivityListeners();
  let tickCount = 0;

  examTimerId = setInterval(() => {
    const cur = state.activeExam;
    if (!cur || cur.submitted || state.route !== 'exam') {
      stopExamTimer();
      unbindActivityListeners();
      return;
    }
    tickCount += 1;
    cur.elapsedSeconds = Math.max(0, Math.floor((Date.now() - cur.startedAt) / 1000));

    // AFK detection: tab hidden OR no interaction for 60s pauses active study time ONLY
    const afk = Boolean(document.hidden || (Date.now() - lastActivityAt) >= AFK_THRESHOLD_MS);
    if (afk !== isAfkNow) {
      isAfkNow = afk;
      const badge = document.getElementById('exam-afk-badge');
      if (badge) badge.style.display = afk ? 'inline-flex' : 'none';
    }
    if (!afk) {
      cur.activeSeconds = Number(cur.activeSeconds || 0) + 1;
    }
    if (tickCount % 5 === 0) {
      persistActiveExam();
    }

    const timerWrap = document.getElementById('exam-timer-display')?.parentElement;
    if (timerWrap) {
      timerWrap.title = `Thời gian tập trung tính giờ học: ${formatDuration(cur.activeSeconds || 0)}${afk ? ' (đang tạm dừng do AFK)' : ''}`;
    }

    if (cur.durationSeconds > 0) {
      cur.remainingSeconds = Math.max(0, cur.durationSeconds - cur.elapsedSeconds);
      const timerEl = document.getElementById('exam-timer-display');
      if (timerEl) {
        timerEl.textContent = formatDuration(cur.remainingSeconds);
        timerEl.parentElement?.classList.toggle('urgent', cur.remainingSeconds <= 60);
      }
      if (cur.remainingSeconds <= 0) {
        stopExamTimer();
        unbindActivityListeners();
        showToast('Hết giờ làm bài! Hệ thống đang tự động nộp bài.', 'warning', 4000);
        submitExam(true);
      }
    } else {
      const timerEl = document.getElementById('exam-timer-display');
      if (timerEl) timerEl.textContent = formatDuration(cur.activeSeconds || 0);
    }
  }, 1000);
}

function computeLiveCombo(s) {
  let liveCombo = 0;
  if (s?.instantFeedback) {
    for (let i = s.currentIndex; i >= 0; i--) {
      const qi = s.questions[i];
      const ri = getRevealForQuestion(s, qi);
      if (!s.revealed[qi.id] || !ri) continue;
      if (ri.is_correct) liveCombo += 1;
      else break;
    }
  }
  return liveCombo;
}

function renderRevealNowSlotHtml(s, q, isRevealed, userAns) {
  if (!s.instantFeedback || isRevealed || q.type === 'short') return '';
  const hasPick = q.type === 'tf4' ? getTf4Parts(userAns).some(Boolean) : userAns !== undefined;
  if (!hasPick) return '';
  return `
    <div class="mt-3">
      <button class="btn btn-soft btn-sm" id="reveal-now-btn">${icon('eye', 15)} Kiểm tra đáp án & Xem lời giải</button>
    </div>
  `;
}

function renderQuestionCardInner(s) {
  const q = s.questions[s.currentIndex];
  const sub = getSubjectById(q.subject_id);
  const topic = getTopicById(q.topic_id);
  const diff = difficultyLabel(q.difficulty);
  const userAns = s.answers[q.id];
  const rev = getRevealForQuestion(s, q);
  const isRevealed = Boolean(s.instantFeedback && s.revealed[q.id] && rev);
  const isCorrect = isRevealed && Boolean(rev.is_correct);
  const flagged = s.flags.includes(q.id);
  const bookmarked = isBookmarked(q.id);
  const secInfo = SECTION_META[getQuestionSectionKey(q)];
  const mcqOrder = q.type === 'mcq' ? getMcqOptionOrder(s, q) : [];

  return `
        <div class="question-top">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="question-num">Câu ${s.currentIndex + 1} / ${s.questions.length}</span>
            <span class="badge badge-info" title="${secInfo.label}">${secInfo.code}</span>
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

        <div class="text-xs text-muted mb-2 fw-600">${secInfo.code}: ${questionTypeLabel(q.type)}</div>
        <div class="question-body rich-text">${renderRichText(q.content)}</div>

        ${q.type === 'mcq' ? `
          <div class="options-list">
            ${mcqOrder.map((origIdx, dispIdx) => {
              const opt = q.options[origIdx];
              const letter = 'ABCD'[dispIdx] || String(dispIdx + 1);
              const isSelected = String(userAns) === String(origIdx);
              const isRightOpt = isRevealed && String(rev.correct_answer) === String(origIdx);
              let cls = '';
              if (isRevealed) {
                if (isRightOpt) cls = 'correct';
                else if (isSelected && !isRightOpt) cls = 'wrong';
              } else if (isSelected) {
                cls = 'selected';
              }
              return `
                <button class="option-item ${cls}" data-pick-opt="${origIdx}" ${isRevealed ? 'disabled' : ''}>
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
              const expected = isRevealed ? getTf4Parts(rev.correct_answer) : ['', '', '', ''];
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
          ${isRevealed ? `
            <div class="mt-2 text-sm fw-700 ${rev.is_correct ? 'text-success' : 'text-warning'}">
              Đúng ${Number(rev.correct_subs || 0)}/4 ý → +${Number(rev.earned_points || 0).toFixed(2).replace(/\.?0+$/, '')} điểm
            </div>
          ` : ''}
        ` : q.type === 'tf' ? `
          <div class="tf-grid">
            ${[
              { val: 'true', label: 'Đúng' },
              { val: 'false', label: 'Sai' },
            ].map((item) => {
              const isSelected = String(userAns) === item.val;
              const isRightOpt = isRevealed && String(rev.correct_answer).toLowerCase() === item.val;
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
              ${isCorrect ? 'Chính xác!' : `Chưa đúng. Đáp án đúng: ${escapeHtml(formatAnswerText(q, rev.correct_answer))}`}
            </div>
          ` : ''}
        `}

        ${q.hint && !isRevealed ? `
          <div class="mt-3">
            <button class="btn btn-ghost btn-sm" id="toggle-hint-btn">
              ${icon('lightbulb', 15)} ${showHint ? 'Ẩn gợi ý' : 'Xem gợi ý'}
            </button>
            <div id="hint-box-slot">${showHint ? `<div class="hint-box rich-text"><strong>Gợi ý:</strong> ${renderRichText(q.hint)}</div>` : ''}</div>
          </div>
        ` : ''}

        <div id="reveal-now-slot">${renderRevealNowSlotHtml(s, q, isRevealed, userAns)}</div>

        ${isRevealed ? `
          <div class="explanation-box ${isCorrect ? 'is-correct' : 'is-wrong'}">
            <div class="explanation-title ${isCorrect ? 'text-success' : 'text-danger'}">
              ${isCorrect ? `${icon('checkCircle', 17)} Trả lời chính xác!` : `${icon('wrong', 17)} Chưa chính xác — Đáp án đúng là:`}
              ${!isCorrect ? `<span class="rich-text" style="color:var(--text);">${renderRichText(formatAnswerForSession(s, q, rev.correct_answer))}</span>` : ''}
            </div>
            <div class="rich-text text-sm" style="color:var(--text);">
              <strong>Lời giải chi tiết:</strong><br/>
              ${rev.explanation ? renderRichText(rev.explanation) : '<span class="text-muted">Chưa có lời giải cho câu này.</span>'}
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
          <div class="swipe-hint-mobile">Vuốt ← → đổi câu</div>
          ${s.currentIndex < s.questions.length - 1 ? `
            <button class="btn btn-primary" id="next-q-btn">Câu tiếp ${icon('arrowRight', 16)}</button>
          ` : `
            <button class="btn btn-success" id="finish-exam-btn">${icon('check', 16)} Hoàn tất & Nộp bài</button>
          `}
        </div>
  `;
}

function updateProgressAndPaletteInPlace(s) {
  if (!s) return;
  const answeredCount = s.questions.filter((item) => isQuestionAnswered(item, s.answers[item.id])).length;
  const total = s.questions.length;
  const progressPct = total ? Math.round((answeredCount / total) * 100) : 0;

  const progressText = document.getElementById('exam-progress-text');
  if (progressText) progressText.textContent = `Đã trả lời ${answeredCount}/${total} câu (${progressPct}%)`;

  const progressFill = document.getElementById('exam-progress-fill');
  if (progressFill) progressFill.style.width = `${progressPct}%`;

  const comboSlot = document.getElementById('exam-combo-slot');
  if (comboSlot) {
    const liveCombo = computeLiveCombo(s);
    comboSlot.innerHTML = liveCombo >= 2 ? `<span class="combo-pill">🔥 Combo x${liveCombo}</span>` : '';
  }

  const paletteBadge = document.getElementById('palette-count-badge');
  if (paletteBadge) paletteBadge.textContent = `${answeredCount}/${total}`;

  const paletteSubmit = document.getElementById('palette-submit-btn');
  if (paletteSubmit) paletteSubmit.innerHTML = `${icon('check', 16)} Nộp bài (${answeredCount}/${total})`;

  document.querySelectorAll('[data-jump-q]').forEach((btn) => {
    const idx = Number(btn.dataset.jumpQ);
    const item = s.questions[idx];
    if (!item) return;
    const hasAns = isQuestionAnswered(item, s.answers[item.id]);
    const ri = getRevealForQuestion(s, item);
    const revDone = s.instantFeedback && s.revealed[item.id] && ri;
    btn.className = [
      'palette-btn',
      idx === s.currentIndex ? 'current' : '',
      revDone ? (ri.is_correct ? 'correct' : 'wrong') : (hasAns ? 'answered' : ''),
      s.flags.includes(item.id) ? 'flagged' : '',
    ].filter(Boolean).join(' ');
  });
}

function updateFlagButtonInPlace(s, q) {
  const btn = document.getElementById('flag-q-btn');
  if (!btn || !q) return;
  const flagged = s.flags.includes(q.id);
  btn.classList.toggle('btn-soft', flagged);
  btn.classList.toggle('btn-ghost', !flagged);
  btn.innerHTML = `${icon('flag', 15)} ${flagged ? 'Đã gắn cờ' : 'Xem lại'}`;
  playChoicePop(btn);
}

function updateRevealSlotInPlace(s, q) {
  const slot = document.getElementById('reveal-now-slot');
  if (!slot || !q) return;
  const rev = getRevealForQuestion(s, q);
  const isRevealed = Boolean(s.instantFeedback && s.revealed[q.id] && rev);
  slot.innerHTML = renderRevealNowSlotHtml(s, q, isRevealed, s.answers[q.id]);
  document.getElementById('reveal-now-btn')?.addEventListener('click', async () => {
    await revealPracticeQuestion(s, q);
  });
}

function swapQuestionCard(s, direction = 'none', newIdx = null) {
  const card = document.getElementById('exam-question-card');
  if (!card) {
    if (newIdx !== null) s.currentIndex = newIdx;
    showHint = false;
    persistActiveExam();
    triggerRender();
    return;
  }

  const applySwap = (enterCls) => {
    if (newIdx !== null) {
      s.currentIndex = newIdx;
      showHint = false;
      persistActiveExam();
    }
    card.innerHTML = renderQuestionCardInner(s);
    card.classList.remove('q-exit-left', 'q-exit-right', 'q-enter-from-right', 'q-enter-from-left');
    bindQuestionCardEvents(s);
    updateProgressAndPaletteInPlace(s);
    if (enterCls) {
      void card.offsetWidth;
      card.classList.add(enterCls);
      slideCleanTimer = setTimeout(() => {
        card.classList.remove('q-enter-from-right', 'q-enter-from-left');
        slideCleanTimer = null;
        isSliding = false;
      }, 260);
    } else {
      isSliding = false;
    }
  };

  if (direction === 'none' || prefersReducedMotion()) {
    clearSlideTimers();
    applySwap(null);
    return;
  }

  clearSlideTimers();
  isSliding = true;
  const exitCls = direction === 'next' ? 'q-exit-left' : 'q-exit-right';
  const enterCls = direction === 'next' ? 'q-enter-from-right' : 'q-enter-from-left';
  card.classList.remove('q-exit-left', 'q-exit-right', 'q-enter-from-right', 'q-enter-from-left');
  void card.offsetWidth;
  card.classList.add(exitCls);

  slideSwapTimer = setTimeout(() => {
    slideSwapTimer = null;
    if (!card.isConnected || state.route !== 'exam' || !state.activeExam || state.activeExam.submitted) {
      isSliding = false;
      return;
    }
    applySwap(enterCls);
  }, 150);
}

async function revealPracticeQuestion(s, q) {
  if (!s || !q || !s.instantFeedback || s.revealed[q.id] || isRevealing) return;
  isRevealing = true;
  try {
    const ans = s.answers[q.id] ?? '';
    const data = await db.checkPracticeAnswer(q.id, ans);
    s.revealedData = s.revealedData || {};
    s.revealedData[q.id] = data;
    s.revealed[q.id] = true;
    persistActiveExam();
    swapQuestionCard(s, 'none');
  } catch (err) {
    showToast(`Không kiểm tra được đáp án: ${err.message}`, 'error');
  } finally {
    isRevealing = false;
  }
}

async function submitExam(skipConfirm = false) {
  const s = state.activeExam;
  if (!s || s.submitted || isSubmitting) return;

  const answeredCount = s.questions.filter((q) => isQuestionAnswered(q, s.answers[q.id])).length;
  const unanswered = s.questions.length - answeredCount;

  if (!skipConfirm) {
    const totalQ = s.questions.length;
    const isLowCompletion = !s.instantFeedback && totalQ > 0 && answeredCount * 2 < totalQ;
    const ok = await confirmDialog(isLowCompletion ? {
      title: 'Cảnh báo nộp bài sớm',
      danger: true,
      confirmText: 'Vẫn nộp bài',
      bodyHtml: `
        <div class="card-soft mb-3" style="background:var(--danger-soft);border:1.5px solid var(--danger-border);color:var(--danger-text);font-size:13.5px;line-height:1.6;">
          <strong>Bạn mới làm ${answeredCount}/${totalQ} câu (dưới 50% đề)!</strong><br/>
          • Đáp án &amp; lời giải của <strong>${unanswered} câu bỏ trống sẽ bị ẩn</strong> để chống xem trước đề.<br/>
          • Lượt nộp này vẫn được tính là <strong>lần đầu làm đề</strong>, nên nếu làm lại sau sẽ <strong>không tính BXH, Elo hay Số bài đã làm</strong>.
        </div>
        <p style="margin:0;color:var(--text-secondary);font-size:13.5px;">Bạn có chắc chắn muốn nộp bài ngay bây giờ không?</p>
      `,
    } : {
      title: 'Nộp bài & chấm điểm',
      message: unanswered > 0
        ? `Bạn còn ${unanswered} câu chưa trả lời. (Câu bỏ trống sẽ không nhận XP.) Bạn vẫn muốn nộp bài ngay chứ?`
        : 'Bạn đã hoàn thành tất cả câu hỏi. Sẵn sàng nộp bài và xem lời giải chi tiết?',
      confirmText: 'Nộp bài ngay',
    });
    if (!ok) return;
  }

  isSubmitting = true;
  stopExamTimer();
  const prevTier = getTierByXp(state.user?.xp_season || 0);
  const prevCfRank = getCodeforcesRank(state.user?.elo_rating || 1200, state.user?.rated_attempts_count ?? 0);

  const submitBtn = document.getElementById('submit-exam-btn');
  const paletteBtn = document.getElementById('palette-submit-btn');
  const finishBtn = document.getElementById('finish-exam-btn');
  [submitBtn, paletteBtn, finishBtn].forEach((b) => { if (b) b.disabled = true; });

  try {
    const res = await db.submitExamAttemptServer(state.user, s, s.answers);
    s.submitted = true;
    s.result = {
      attempt_id: res.attempt_id,
      total: Number(res.total || s.questions.length),
      correctCount: Number(res.correct_count || 0),
      wrongCount: Number(res.wrong_count || 0),
      skippedCount: Number(res.skipped_count || 0),
      answeredCount: Number(res.answered_count || 0),
      score: Number(res.score || 0),
      durationSec: Number(res.duration_seconds || 1),
      activeSec: Number(res.active_seconds ?? res.duration_seconds ?? 0),
      isCompleted: Boolean(res.is_completed),
      minutesSpent: Number(res.minutes_spent || 0),
      isRanked: Boolean(res.is_ranked),
      isInstant: Boolean(res.is_instant),
      anyRecentReveal: Boolean(res.any_recent_reveal),
      answersHiddenCount: Number(res.answers_hidden_count || 0),
      challengeRecorded: Boolean(res.challenge_recorded),
      challengeAlreadyScored: Boolean(res.challenge_already_scored),
      xpInfo: res.xp_info || { totalXp: 0, baseXp: 0, comboXp: 0, completionBonus: 0, perfectBonus: 0, reviewBonus: 0, maxCombo: 0, capped: false },
      eloInfo: res.elo_info || { rated: false, before: 1200, after: 1200, delta: 0, maxRating: 1200, examRating: 1350, ratedCount: 0 },
      reviews: res.reviews || {},
    };
    persistActiveExam();

    const { invalidateLeaderboardCache } = await import('./leaderboard.js');
    invalidateLeaderboardCache();
    await refreshData();

    const newTier = getTierByXp(state.user?.xp_season || 0);
    const newCfRank = getCodeforcesRank(state.user?.elo_rating || 1200, state.user?.rated_attempts_count ?? 0);
    const xpGain = s.result.xpInfo.totalXp || 0;
    const eloRes = s.result.eloInfo;
    if (res.shield_used) {
      showToast('🛡️ Đã tự động dùng 1 Khiên giữ chuỗi để bảo vệ streak của bạn!', 'info', 5200);
    }
    if (eloRes?.rated && !prevCfRank.isUnrated && newCfRank.min > prevCfRank.min) {
      showToast(`RANK UP! Chúc mừng bạn vừa thăng hạng: ${prevCfRank.name} → ${newCfRank.name} (${eloRes.after})!`, 'success', 6000);
    } else if (newTier.id !== prevTier.id && newTier.minXp > prevTier.minXp) {
      showToast(`THĂNG HẠNG! Bạn vừa lên bậc ${newTier.emoji} ${newTier.name}!`, 'success', 5500);
    } else if (s.challenge_id) {
      if (s.result.challengeAlreadyScored) {
        showToast(`Lượt luyện thêm hoàn tất (+${xpGain} XP). Bảng thách đấu vẫn giữ điểm lần nộp đầu tiên của bạn.`, 'info', 5000);
      } else {
        showToast(`Đã ghi nhận ${s.result.score.toFixed(1)}đ lên phòng thách đấu ${s.challenge_code || ''}! (+${xpGain} XP)`, 'success', 4800);
      }
    } else if (s.result.xpInfo.capped) {
      showToast(`Bạn đã chạm trần ${DAILY_XP_CAP.toLocaleString('vi-VN')} XP hôm nay! Nhận +${xpGain} XP.`, 'info', 4800);
    } else if (s.result.wrongCount + s.result.skippedCount > 0) {
      showToast(`Đã chấm ${s.result.score.toFixed(1)}đ (+${xpGain} XP). Câu chưa đúng được lưu vào Sổ tay.`, 'info', 4200);
    } else {
      showToast(`Xuất sắc 100%! Nhận +${xpGain} XP (Combo max x${s.result.xpInfo.maxCombo})!`, 'success', 4800);
    }
  } catch (err) {
    showToast(err.message || 'Không thể nộp bài lúc này.', 'error', 5000);
    startExamClock();
  } finally {
    isSubmitting = false;
    [submitBtn, paletteBtn, finishBtn].forEach((b) => { if (b) b.disabled = false; });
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

  const answeredCount = s.questions.filter((item) => isQuestionAnswered(item, s.answers[item.id])).length;
  const progressPct = Math.round((answeredCount / s.questions.length) * 100);
  const timerValue = s.durationSeconds > 0 ? s.remainingSeconds : s.elapsedSeconds;
  const liveCombo = computeLiveCombo(s);

  return `
    <div class="exam-room-header">
      <div class="flex items-center gap-3" style="min-width:0;flex:1;">
        <button class="btn btn-ghost btn-sm" id="exit-exam-btn" title="Thoát phòng thi">${icon('arrowLeft', 16)} Thoát</button>
        <div style="min-width:0;">
          <div class="fw-700" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:440px;">${escapeHtml(s.title)}</div>
          <div class="flex items-center gap-2 text-xs text-muted flex-wrap">
            <span id="exam-progress-text">Đã trả lời ${answeredCount}/${s.questions.length} câu (${progressPct}%)</span>
            ${s.shuffled ? `<span class="badge badge-neutral" style="padding:1px 7px;font-size:10.5px;">${icon('shuffle', 11)} Đã trộn 3 phần</span>` : ''}
            ${s.instantFeedback ? `<span class="badge badge-info" style="padding:1px 7px;font-size:10.5px;">Xem giải ngay (không tính BXH)</span>` : ''}
            <span id="exam-combo-slot">${liveCombo >= 2 ? `<span class="combo-pill">🔥 Combo x${liveCombo}</span>` : ''}</span>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <span class="badge badge-warning" id="exam-afk-badge" style="display:${isAfkNow ? 'inline-flex' : 'none'};" title="Không có thao tác > 60s hoặc rời tab — tạm dừng tính giờ học">
          AFK • Dừng tính giờ học
        </span>
        <div class="exam-timer ${s.durationSeconds > 0 && s.remainingSeconds <= 60 ? 'urgent' : ''}" title="Thời gian tập trung tính giờ học: ${formatDuration(s.activeSeconds || 0)}">
          ${icon('clock', 16)}
          <span id="exam-timer-display">${formatDuration(s.durationSeconds > 0 ? timerValue : (s.activeSeconds || 0))}</span>
        </div>
        <button class="btn btn-primary" id="submit-exam-btn">${icon('check', 16)} Nộp bài</button>
      </div>
    </div>

    <div class="progress-track mb-4" style="height:6px;">
      <div class="progress-fill" id="exam-progress-fill" style="width:${progressPct}%;"></div>
    </div>

    <div class="exam-layout">
      <div class="question-stage" id="question-stage">
        <div class="card question-card" id="exam-question-card">
          ${renderQuestionCardInner(s)}
        </div>
      </div>

      <aside class="card palette-card">
        <div class="flex items-center justify-between">
          <h3 class="section-title">Danh sách câu hỏi</h3>
          <span class="badge badge-neutral" id="palette-count-badge">${answeredCount}/${s.questions.length}</span>
        </div>

        <div class="palette-grid">
          ${s.questions.map((item, idx) => {
            const a = s.answers[item.id];
            const hasAns = isQuestionAnswered(item, a);
            const ri = getRevealForQuestion(s, item);
            const revDone = s.instantFeedback && s.revealed[item.id] && ri;
            const cls = [
              'palette-btn',
              idx === s.currentIndex ? 'current' : '',
              revDone ? (ri.is_correct ? 'correct' : 'wrong') : (hasAns ? 'answered' : ''),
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
  const { total, correctCount, wrongCount, skippedCount, score, durationSec, activeSec, isCompleted, minutesSpent, isRanked, isInstant, anyRecentReveal, challengeAlreadyScored, xpInfo, eloInfo } = s.result;
  const ringColor = score >= 8 ? '#059669' : score >= 5 ? '#D97706' : '#E11D48';
  const verdict = score >= 9 ? 'Xuất sắc! Phong độ đỉnh cao!'
    : score >= 8 ? 'Rất tốt! Tiếp tục giữ vững nhé!'
    : score >= 6.5 ? 'Khá ổn, ôn lại các câu sai để bứt phá!'
    : score >= 5 ? 'Đạt yêu cầu, cần luyện thêm chuyên đề yếu.'
    : 'Đừng nản! Xem kỹ lời giải và làm lại các câu sai nhé.';

  const wrongQuestions = s.questions.filter((q) => !getResultReview(s, q)?.is_correct);
  const filteredList = s.questions.filter((q) => {
    const ok = Boolean(getResultReview(s, q)?.is_correct);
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
        <div class="flex items-center gap-2 flex-wrap mb-2">
          <span class="badge ${score >= 8 ? 'badge-success' : score >= 5 ? 'badge-warning' : 'badge-danger'}">
            Kết quả bài làm
          </span>
          ${isRanked
            ? `<span class="badge badge-primary">Được tính BXH</span>`
            : `<span class="badge badge-neutral">${isInstant ? 'Luyện tập (Xem giải ngay)' : anyRecentReveal ? 'Không xếp hạng (đã xem đáp án trong 24h)' : 'Lượt luyện lại (không tính Điểm TB)'}</span>`}
          ${!isCompleted ? `<span class="badge badge-warning">Chưa làm hết câu — chưa tính "Số bài đã làm"</span>` : ''}
          ${challengeAlreadyScored ? `<span class="badge badge-warning">Thách đấu giữ điểm lần 1</span>` : ''}
        </div>
        <h1 class="page-title" style="margin-bottom:6px;">${escapeHtml(verdict)}</h1>
        <p class="text-secondary text-sm" style="margin:0 0 12px;">
          ${escapeHtml(s.title)} • Thời gian: <strong>${formatDuration(durationSec)}</strong>${typeof activeSec === 'number' && activeSec < durationSec - 15 ? ` (tập trung: <strong>${formatDuration(activeSec)}</strong>)` : ''}${minutesSpent > 0 ? ` • +${minutesSpent} phút học` : ' • chưa đủ 1 phút tập trung'}
        </p>
        ${(xpInfo || eloInfo?.rated) ? `
          <div class="xp-reward-strip mb-3">
            ${xpInfo ? `<span class="xp-total-badge">+${xpInfo.totalXp} XP</span>` : ''}
            ${eloInfo?.rated ? (() => {
              const d = Number(eloInfo.delta || 0);
              const rk = getCodeforcesRank(eloInfo.after, Math.max(1, Number(eloInfo.ratedCount || 1)));
              return `<span class="cf-rank-badge" style="color:${rk.color};">Elo: ${eloInfo.before} → ${eloInfo.after} (<span class="${d >= 0 ? 'cf-delta-pos' : 'cf-delta-neg'}">${d >= 0 ? '+' : ''}${d}</span>) • ${rk.short}</span>`;
            })() : ''}
            ${xpInfo ? `<span class="text-xs text-secondary">Cơ bản: +${xpInfo.baseXp}</span>` : ''}
            ${xpInfo?.comboXp > 0 ? `<span class="text-xs fw-700 text-warning">🔥 Combo x${xpInfo.maxCombo}: +${xpInfo.comboXp}</span>` : ''}
            ${xpInfo?.completionBonus > 0 ? `<span class="text-xs fw-700 text-primary">Hoàn thành: +${xpInfo.completionBonus}</span>` : ''}
            ${xpInfo?.perfectBonus > 0 ? `<span class="text-xs fw-700 text-success">🎯 Điểm tuyệt đối: +${xpInfo.perfectBonus}</span>` : ''}
            ${xpInfo?.reviewBonus > 0 ? `<span class="text-xs fw-700 text-primary">🛡️ Sửa sai: +${xpInfo.reviewBonus}</span>` : ''}
            ${xpInfo?.capped ? `<span class="text-xs fw-700 text-danger">Đã chạm trần ${DAILY_XP_CAP.toLocaleString('vi-VN')} XP/ngày</span>` : ''}
          </div>
        ` : ''}
        <div class="flex gap-2 flex-wrap">
          ${wrongQuestions.length > 0 ? `
            <button class="btn btn-danger" id="retry-wrong-btn">
              ${icon('refresh', 16)} Làm lại ${wrongQuestions.length} câu chưa đúng trọn vẹn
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
        <div><div class="kpi-label">Đúng trọn vẹn</div><div class="kpi-value text-success">${correctCount}</div></div>
        <div class="kpi-icon" style="background:var(--success-soft);color:var(--success);">${icon('checkCircle', 20)}</div>
      </div>
      <div class="card kpi-card">
        <div><div class="kpi-label">Sai / Một phần</div><div class="kpi-value text-danger">${wrongCount}</div></div>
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
        <button class="tab-btn ${reviewFilter === 'wrong' ? 'active' : ''}" data-rev-filter="wrong">Chưa đúng trọn vẹn (${wrongQuestions.length})</button>
        <button class="tab-btn ${reviewFilter === 'correct' ? 'active' : ''}" data-rev-filter="correct">Đúng (${correctCount})</button>
      </div>
    </div>

    ${s.result.answersHiddenCount > 0 ? `
      <div class="card-soft mb-3" style="background:var(--danger-soft);border:1px solid var(--danger-border);color:var(--danger-text);font-size:13.5px;line-height:1.55;">
        <strong>Đã ẩn đáp án &amp; lời giải của ${s.result.answersHiddenCount} câu bỏ trống</strong> vì bài nộp chưa đạt 50% số câu. Hãy làm lại nghiêm túc tối thiểu 50% đề để mở đầy đủ lời giải nhé!
      </div>
    ` : ''}

    <div class="flex-col gap-3">
      ${filteredList.map((q) => {
        const idx = s.questions.findIndex((x) => x.id === q.id);
        const userAns = s.answers[q.id];
        const rev = getResultReview(s, q) || {};
        const ok = Boolean(rev.is_correct);
        const isHidden = Boolean(rev.answers_hidden);
        const isPartialTf4 = q.type === 'tf4' && !ok && Number(rev.correct_subs || 0) > 0;
        const topic = getTopicById(q.topic_id);
        const badgeCls = ok ? 'badge-success' : isHidden ? 'badge-neutral' : isPartialTf4 ? 'badge-warning' : 'badge-danger';
        const badgeText = ok
          ? `Câu ${idx + 1}: Đúng`
          : isHidden
            ? `Câu ${idx + 1}: Bỏ trống (đã ẩn đáp án)`
            : isPartialTf4
              ? `Câu ${idx + 1}: Đúng ${rev.correct_subs}/4 ý (+${Number(rev.earned_points || 0).toFixed(2).replace(/\.?0+$/, '')}đ)`
              : `Câu ${idx + 1}: Sai`;
        const borderColor = ok ? 'var(--success)' : isHidden ? 'var(--border-strong)' : isPartialTf4 ? 'var(--warning)' : 'var(--danger)';
        return `
          <div class="card" style="border-left:4px solid ${borderColor};">
            <div class="flex items-center justify-between flex-wrap gap-2 mb-2">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="badge ${badgeCls}">${badgeText}</span>
                ${topic ? `<span class="badge badge-neutral">${escapeHtml(topic.name)}</span>` : ''}
              </div>
            </div>
            <div class="rich-text fw-600 mb-3" style="font-size:15.5px;">${renderRichText(q.content)}</div>
            <div class="answer-compare mb-3">
              <div class="compare-box ${ok ? 'right-ans' : 'user-wrong'}">
                <div class="text-xs fw-700 text-muted mb-1">Lựa chọn của bạn</div>
                <div class="rich-text fw-600">${renderRichText(formatAnswerForSession(s, q, userAns))}</div>
              </div>
              <div class="compare-box ${isHidden ? '' : 'right-ans'}">
                <div class="text-xs fw-700 text-muted mb-1">Đáp án đúng</div>
                <div class="rich-text fw-600 ${isHidden ? 'text-muted' : ''}">${isHidden ? 'Đã ẩn (nộp dưới 50% số câu)' : renderRichText(formatAnswerForSession(s, q, rev.correct_answer))}</div>
              </div>
            </div>
            ${!isHidden && rev.explanation ? `
              <div class="card-soft">
                <div class="text-xs fw-700 text-primary mb-1">Lời giải chi tiết</div>
                <div class="rich-text text-sm">${renderRichText(rev.explanation)}</div>
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function goIndex(s, newIdx) {
  if (!s || isSliding || newIdx === s.currentIndex || newIdx < 0 || newIdx >= s.questions.length) return;
  const dir = newIdx > s.currentIndex ? 'next' : 'prev';
  swapQuestionCard(s, dir, newIdx);
}

function bindQuestionCardEvents(s) {
  const q = s.questions[s.currentIndex];
  const card = document.getElementById('exam-question-card');
  if (!q || !card) return;

  document.getElementById('prev-q-btn')?.addEventListener('click', () => goIndex(s, s.currentIndex - 1));
  document.getElementById('next-q-btn')?.addEventListener('click', () => goIndex(s, s.currentIndex + 1));
  document.getElementById('finish-exam-btn')?.addEventListener('click', () => submitExam(false));

  document.getElementById('flag-q-btn')?.addEventListener('click', () => {
    const idx = s.flags.indexOf(q.id);
    if (idx >= 0) s.flags.splice(idx, 1);
    else s.flags.push(q.id);
    persistActiveExam();
    updateFlagButtonInPlace(s, q);
    updateProgressAndPaletteInPlace(s);
  });

  document.getElementById('bookmark-q-btn')?.addEventListener('click', async () => {
    const btn = document.getElementById('bookmark-q-btn');
    const cur = isBookmarked(q.id);
    const next = await db.toggleBookmark(state.user, q.id, cur);
    await refreshData();
    if (btn && btn.isConnected) {
      btn.style.color = next ? 'var(--warning)' : 'var(--text-muted)';
      btn.title = next ? 'Bỏ đánh dấu' : 'Lưu vào câu yêu thích';
      playChoicePop(btn);
    }
    showToast(next ? 'Đã lưu câu hỏi vào danh sách đánh dấu.' : 'Đã bỏ đánh dấu câu hỏi.', 'info', 2000);
  });

  document.getElementById('toggle-hint-btn')?.addEventListener('click', () => {
    showHint = !showHint;
    const btn = document.getElementById('toggle-hint-btn');
    const slot = document.getElementById('hint-box-slot');
    if (btn) {
      btn.innerHTML = `${icon('lightbulb', 15)} ${showHint ? 'Ẩn gợi ý' : 'Xem gợi ý'}`;
      playChoicePop(btn);
    }
    if (slot) {
      slot.innerHTML = showHint ? `<div class="hint-box rich-text"><strong>Gợi ý:</strong> ${renderRichText(q.hint)}</div>` : '';
    }
  });

  card.querySelectorAll('[data-pick-opt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (s.instantFeedback && s.revealed[q.id]) return;
      s.answers[q.id] = btn.dataset.pickOpt;
      persistActiveExam();
      if (s.instantFeedback) {
        playChoicePop(btn);
        await revealPracticeQuestion(s, q);
      } else {
        card.querySelectorAll('[data-pick-opt]').forEach((b) => b.classList.toggle('selected', b === btn));
        playChoicePop(btn);
        updateProgressAndPaletteInPlace(s);
      }
    });
  });

  card.querySelectorAll('[data-pick-tf]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (s.instantFeedback && s.revealed[q.id]) return;
      s.answers[q.id] = btn.dataset.pickTf;
      persistActiveExam();
      if (s.instantFeedback) {
        playChoicePop(btn);
        await revealPracticeQuestion(s, q);
      } else {
        card.querySelectorAll('[data-pick-tf]').forEach((b) => b.classList.toggle('selected', b === btn));
        playChoicePop(btn);
        updateProgressAndPaletteInPlace(s);
      }
    });
  });

  card.querySelectorAll('[data-pick-tf4]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (s.instantFeedback && s.revealed[q.id]) return;
      const idx = Number(btn.dataset.pickTf4);
      const val = btn.dataset.val;
      const parts = getTf4Parts(s.answers[q.id]);
      parts[idx] = val;
      s.answers[q.id] = parts.join(',');
      persistActiveExam();

      btn.closest('.tf4-actions')?.querySelectorAll('[data-pick-tf4]').forEach((b) => {
        b.classList.toggle('selected', b === btn);
      });
      playChoicePop(btn);
      updateProgressAndPaletteInPlace(s);

      if (s.instantFeedback && parts.every((p) => p === 'T' || p === 'F')) {
        await revealPracticeQuestion(s, q);
      } else if (s.instantFeedback) {
        updateRevealSlotInPlace(s, q);
      }
    });
  });

  document.getElementById('short-answer-input')?.addEventListener('input', (e) => {
    s.answers[q.id] = e.target.value;
    persistActiveExam();
    updateProgressAndPaletteInPlace(s);
  });
  document.getElementById('short-answer-input')?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' && s.instantFeedback && !s.revealed[q.id]) {
      await revealPracticeQuestion(s, q);
    }
  });
  document.getElementById('check-short-btn')?.addEventListener('click', async () => {
    await revealPracticeQuestion(s, q);
  });
  document.getElementById('reveal-now-btn')?.addEventListener('click', async () => {
    await revealPracticeQuestion(s, q);
  });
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
      const wrongQs = s.questions.filter((q) => !getResultReview(s, q)?.is_correct);
      startExamSession({
        mode: 'wrong_review',
        exam_id: null,
        subject_id: s.subject_id,
        title: `Ôn lại câu chưa đúng: ${s.title}`,
        questions: wrongQs,
        durationSeconds: 0,
        instantFeedback: false,
        shuffleQuestions: true,
        shuffleOptions: true,
      });
    });
    document.getElementById('retry-all-btn')?.addEventListener('click', () => {
      startExamSession({
        mode: s.mode,
        exam_id: s.exam_id,
        subject_id: s.subject_id,
        challenge_id: s.challenge_id,
        challenge_code: s.challenge_code,
        title: s.title,
        questions: s.questions,
        durationSeconds: s.durationSeconds,
        instantFeedback: s.instantFeedback,
        shuffleQuestions: s.shuffleQuestions !== false,
        shuffleOptions: s.shuffleOptions !== false,
      });
    });
    document.getElementById('goto-wrong-bank-btn')?.addEventListener('click', () => {
      state.activeExam = null;
      persistActiveExam();
      navigate('wrong');
    });
    document.getElementById('goto-leaderboard-btn')?.addEventListener('click', () => {
      const target = s.challenge_id ? 'ranked' : 'leaderboard';
      state.activeExam = null;
      persistActiveExam();
      navigate(target);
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
  bindQuestionCardEvents(s);

  // Touch swipe navigation on mobile & tablet
  unbindSwipeListeners();
  const stageEl = document.getElementById('question-stage');
  if (stageEl) {
    let sx = 0;
    let sy = 0;
    let st = 0;
    let ignoreSwipe = false;

    touchStartHandlerBound = (e) => {
      if (e.touches.length !== 1) {
        ignoreSwipe = true;
        return;
      }
      const target = e.target;
      ignoreSwipe = Boolean(target?.closest?.('input, textarea, select, .katex-display, .q-diagram, .table-wrap, button.palette-btn'));
      if (ignoreSwipe) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      st = Date.now();
    };
    touchEndHandlerBound = (e) => {
      if (ignoreSwipe || !e.changedTouches?.length) return;
      const cur = state.activeExam;
      if (state.route !== 'exam' || !cur || cur.submitted || isSliding) return;
      const dt = Date.now() - st;
      const dx = e.changedTouches[0].clientX - sx;
      const dy = e.changedTouches[0].clientY - sy;
      if (dt < 650 && Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.45) {
        if (dx < 0) goIndex(cur, cur.currentIndex + 1);
        else goIndex(cur, cur.currentIndex - 1);
      }
    };
    touchCancelHandlerBound = () => {
      ignoreSwipe = true;
    };

    stageEl.addEventListener('touchstart', touchStartHandlerBound, { passive: true });
    stageEl.addEventListener('touchend', touchEndHandlerBound, { passive: true });
    stageEl.addEventListener('touchcancel', touchCancelHandlerBound, { passive: true });
    swipeStageEl = stageEl;
  }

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

  document.querySelectorAll('[data-jump-q]').forEach((btn) => {
    btn.addEventListener('click', () => goIndex(s, Number(btn.dataset.jumpQ)));
  });

  keyHandlerBound = async (e) => {
    const cur = state.activeExam;
    if (state.route !== 'exam' || !cur || cur.submitted) return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const curQ = cur.questions[cur.currentIndex];
    if (!curQ) return;

    if (e.key === 'ArrowRight') goIndex(cur, cur.currentIndex + 1);
    else if (e.key === 'ArrowLeft') goIndex(cur, cur.currentIndex - 1);
    else if (e.key.toLowerCase() === 'f') {
      const i = cur.flags.indexOf(curQ.id);
      if (i >= 0) cur.flags.splice(i, 1);
      else cur.flags.push(curQ.id);
      persistActiveExam();
      updateFlagButtonInPlace(cur, curQ);
      updateProgressAndPaletteInPlace(cur);
    } else if (curQ.type === 'mcq' && !(cur.instantFeedback && cur.revealed[curQ.id])) {
      const map = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
      const dispIdx = map[e.key.toLowerCase()];
      const card = document.getElementById('exam-question-card');
      const dispBtns = card ? Array.from(card.querySelectorAll('[data-pick-opt]')) : [];
      const matchedBtn = dispIdx !== undefined ? dispBtns[dispIdx] : null;
      if (matchedBtn) {
        const origPick = matchedBtn.dataset.pickOpt;
        cur.answers[curQ.id] = origPick;
        persistActiveExam();
        if (cur.instantFeedback) {
          playChoicePop(matchedBtn);
          await revealPracticeQuestion(cur, curQ);
        } else {
          dispBtns.forEach((b) => b.classList.toggle('selected', b === matchedBtn));
          playChoicePop(matchedBtn);
          updateProgressAndPaletteInPlace(cur);
        }
      }
    }
  };
  document.addEventListener('keydown', keyHandlerBound);
}
