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
  countWords,
  formatAnswerText,
  formatDuration,
  getTf4Parts,
  isQuestionAnswered,
  parseAudioScriptTurns,
  questionTypeLabel,
  difficultyLabel,
  shuffle,
} from '../utils.js';

const AFK_THRESHOLD_MS = 60000;
const NO_SHUFFLE_OPT_RE = /(?:^|[^\p{L}\p{N}])(tất cả|cả hai|cả ba|cả bốn|cả\s+[abcd]|không có đáp án|không đáp án nào|đáp án trên|phương án trên|câu trên|ý trên|mệnh đề trên|các ý trên|[abcd]\s*(?:,|và|&)\s*[abcd]\s*(?:đều|đúng|sai|chính xác))(?=[^\p{L}\p{N}]|$)/iu;
const SHORT_COMBO_OPT_RE = /^(?:cả\s*)?[abcd]\s*(?:,|và|&)\s*[abcd]\s*\.?$/iu;
const SECTION_LABELS = {
  listening: 'Listening (Nghe hiểu)',
  mcq: 'Trắc nghiệm A/B/C/D',
  tf: 'Đúng / Sai',
  short: 'Trả lời ngắn',
  writing: 'Writing (Viết lại câu)',
  essay: 'Tự luận (Chấm theo ý)',
};
const ROMAN_NUMS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function renderEssayBreakdownHtml(rev) {
  const list = Array.isArray(rev?.essay_breakdown) ? rev.essay_breakdown : [];
  if (!list.length) return '';
  const pct = Math.round(Math.max(0, Math.min(1, Number(rev?.score_ratio ?? 0))) * 100);
  const statusMeta = {
    met: { text: 'Đạt ý', cls: 'badge-success' },
    partial: { text: 'Thiếu chi tiết', cls: 'badge-warning' },
    missing: { text: 'Chưa có', cls: 'badge-danger' },
  };
  return `
    <div class="essay-breakdown-card">
      <div class="flex items-center justify-between gap-2 flex-wrap mb-2">
        <span class="text-xs fw-700" style="color:var(--text);">Chấm theo ý (barem server)</span>
        <span class="badge ${pct >= 70 ? 'badge-success' : pct >= 35 ? 'badge-warning' : 'badge-danger'}">Độ đầy đủ: ${pct}%</span>
      </div>
      <div class="progress-track mb-2" style="height:6px;">
        <div class="progress-fill" style="width:${pct}%;background:${pct >= 70 ? 'var(--success)' : pct >= 35 ? 'var(--warning)' : 'var(--danger)'};"></div>
      </div>
      <div class="flex-col gap-2">
        ${list.map((c) => {
          const meta = statusMeta[c.status] || statusMeta.missing;
          const matched = Array.isArray(c.matched_keywords) ? c.matched_keywords : [];
          const missing = Array.isArray(c.missing_keywords) ? c.missing_keywords : [];
          return `
            <div class="essay-crit-row status-${escapeHtml(c.status || 'missing')}">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <span class="fw-600 text-sm">${escapeHtml(c.label || '')}</span>
                <div class="flex items-center gap-1">
                  ${Number(c.weight || 1) !== 1 ? `<span class="text-xs text-muted">×${c.weight}</span>` : ''}
                  <span class="badge ${meta.cls}">${meta.text}</span>
                </div>
              </div>
              ${(matched.length || missing.length) ? `
                <div class="essay-kw-row">
                  ${matched.map((k) => `<span class="essay-kw hit">✓ ${escapeHtml(k)}</span>`).join('')}
                  ${missing.map((k) => `<span class="essay-kw miss">○ ${escapeHtml(k)}</span>`).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function isListeningQuestion(q) {
  return Boolean(q && ((q.audio_group && String(q.audio_group).trim()) || (q.audio_url && String(q.audio_url).trim()) || (q.audio_script && String(q.audio_script).trim())));
}

function getQuestionPassageGroup(q) {
  const tags = Array.isArray(q?.tags) ? q.tags : [];
  const hit = tags.find((t) => typeof t === 'string' && t.startsWith('grp:'));
  return hit ? hit.slice(4) : '';
}

function getQuestionSectionKey(q) {
  if (isListeningQuestion(q)) return 'listening';
  if (q?.type === 'writing') return 'writing';
  if (q?.type === 'essay') return 'essay';
  if (q?.type === 'mcq') return 'mcq';
  if (q?.type === 'tf' || q?.type === 'tf4') return 'tf';
  return 'short';
}

function getSectionMetaMap(questions) {
  const present = new Set((questions || []).map(getQuestionSectionKey));
  const order = ['listening', 'mcq', 'tf', 'short', 'writing', 'essay'].filter((k) => present.has(k));
  const map = {};
  order.forEach((k, i) => {
    map[k] = { code: `Phần ${ROMAN_NUMS[i] || i + 1}`, label: SECTION_LABELS[k] };
  });
  return map;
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
  const listeningBuckets = new Map();
  const mcqBlocks = [];
  const mcqGroupMap = new Map();
  const tf = [];
  const short = [];
  const writing = [];
  const essay = [];

  for (const q of questions || []) {
    const sec = getQuestionSectionKey(q);
    if (sec === 'listening') {
      const gk = (q.audio_group || q.audio_url || q.id).trim();
      if (!listeningBuckets.has(gk)) listeningBuckets.set(gk, []);
      listeningBuckets.get(gk).push(q);
    } else if (sec === 'writing') {
      writing.push(q);
    } else if (sec === 'essay') {
      essay.push(q);
    } else if (sec === 'tf') {
      tf.push(q);
    } else if (sec === 'short') {
      short.push(q);
    } else {
      const pg = getQuestionPassageGroup(q);
      if (pg) {
        if (!mcqGroupMap.has(pg)) {
          const arr = [];
          mcqGroupMap.set(pg, arr);
          mcqBlocks.push(arr);
        }
        mcqGroupMap.get(pg).push(q);
      } else {
        mcqBlocks.push([q]);
      }
    }
  }

  const orderedListening = [];
  for (const arr of listeningBuckets.values()) {
    arr.sort((a, b) => (a.question_order || 0) - (b.question_order || 0));
    orderedListening.push(...arr);
  }
  const orderedMcq = (shuffleQuestions ? shuffle(mcqBlocks) : mcqBlocks).flatMap((blk) =>
    blk.length > 1 ? [...blk].sort((a, b) => (a.question_order || 0) - (b.question_order || 0)) : blk
  );
  const ordered = [
    ...orderedListening,
    ...orderedMcq,
    ...(shuffleQuestions ? shuffle(tf) : tf),
    ...(shuffleQuestions ? shuffle(short) : short),
    ...writing.sort((a, b) => (a.question_order || 0) - (b.question_order || 0)),
    ...essay.sort((a, b) => (a.question_order || 0) - (b.question_order || 0)),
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
  const partCount = new Set(ordered.map(getQuestionSectionKey)).size;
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
const VIEW_MODE_KEY = 'onthihub_exam_view_mode';
let examViewMode = (typeof localStorage !== 'undefined' && localStorage.getItem(VIEW_MODE_KEY) === 'scroll') ? 'scroll' : 'single';
const openHints = new Set();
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
let audioPlaybackRate = 0.95;
let ttsSessionId = 0;
let ttsPlayingGroup = '';
let ttsTurnIndex = 0;
let ttsTotalTurns = 0;
let isAiGrading = false;
let aiStatusNote = '';

function cleanupListeningPlayback() {
  ttsSessionId += 1;
  ttsPlayingGroup = '';
  ttsTurnIndex = 0;
  ttsTotalTurns = 0;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
  }
  document.querySelectorAll('.audio-html-el').forEach((el) => {
    try { el.pause(); } catch { /* ignore */ }
  });
}

function getEnglishVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return { female: null, male: null, fallback: null };
  const all = window.speechSynthesis.getVoices() || [];
  const en = all.filter((v) => /^en(-|_)/i.test(v.lang));
  const female = en.find((v) => /zira|samantha|victoria|karen|aria|jenny|sonia|libby|female|google uk english female|google us english/i.test(v.name)) || en[0] || null;
  const male = en.find((v) => v !== female && /david|mark|daniel|george|guy|ryan|thomas|male|google uk english male/i.test(v.name)) || en[1] || en[0] || null;
  return { female, male, fallback: en[0] || all[0] || null };
}

function updateAudioUiState(groupKey, isPlaying, turnIdx = 0, total = 0, labelText = '') {
  document.querySelectorAll(`[data-audio-play="${groupKey}"]`).forEach((playBtn) => {
    playBtn.classList.toggle('is-playing', isPlaying);
    playBtn.innerHTML = isPlaying ? `${icon('x', 14)} Dừng nghe` : `${icon('play', 14)} Nghe bài`;
  });
  document.querySelectorAll(`[data-audio-progress-fill="${groupKey}"]`).forEach((fill) => {
    if (total > 0) fill.style.width = `${isPlaying ? Math.min(100, Math.round(((turnIdx + 1) / total) * 100)) : 0}%`;
  });
  document.querySelectorAll(`[data-audio-status-text="${groupKey}"]`).forEach((status) => {
    status.textContent = labelText;
  });
}

function playTtsScript(s, q) {
  const groupKey = (q.audio_group || q.id).trim();
  if (ttsPlayingGroup === groupKey) {
    cleanupListeningPlayback();
    updateAudioUiState(groupKey, false, 0, ttsTotalTurns, 'Đã dừng phát');
    return;
  }
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    showToast('Trình duyệt chưa hỗ trợ giọng đọc tự động (TTS).', 'warning');
    return;
  }

  s.audioPlaysUsed = s.audioPlaysUsed || {};
  const used = Number(s.audioPlaysUsed[groupKey] || 0);
  const maxPlays = Math.max(0, Number(q.audio_max_plays ?? 2));
  const limitActive = !s.instantFeedback && !s.submitted && maxPlays > 0;
  if (limitActive && used >= maxPlays) {
    showToast(`Bạn đã dùng hết ${maxPlays} lượt nghe trong chế độ thi thật.`, 'warning');
    return;
  }

  const turns = parseAudioScriptTurns(q.audio_script);
  if (!turns.length) {
    showToast('Chưa có file âm thanh hoặc transcript cho bài nghe này.', 'warning');
    return;
  }

  if (limitActive) {
    s.audioPlaysUsed[groupKey] = used + 1;
    persistActiveExam();
    const left = Math.max(0, maxPlays - s.audioPlaysUsed[groupKey]);
    document.querySelectorAll(`[data-audio-plays-badge="${groupKey}"]`).forEach((remainEl) => {
      remainEl.textContent = left > 0 ? `Còn ${left}/${maxPlays} lượt nghe` : `Đã nghe đủ ${maxPlays}/${maxPlays} lượt`;
    });
  }

  cleanupListeningPlayback();
  const mySession = ttsSessionId;
  ttsPlayingGroup = groupKey;
  ttsTotalTurns = turns.length;
  const voices = getEnglishVoices();

  const speakNext = (idx) => {
    if (mySession !== ttsSessionId) return;
    if (idx >= turns.length) {
      ttsPlayingGroup = '';
      updateAudioUiState(groupKey, false, 0, turns.length, 'Đã phát xong bài nghe');
      if (limitActive && s.audioPlaysUsed[groupKey] >= maxPlays) {
        document.querySelectorAll(`[data-audio-play="${groupKey}"]`).forEach((playBtn) => {
          playBtn.disabled = true;
        });
      }
      return;
    }
    ttsTurnIndex = idx;
    const t = turns[idx];
    const utter = new SpeechSynthesisUtterance(t.text);
    utter.lang = 'en-US';
    utter.rate = audioPlaybackRate;
    const chosen = t.gender === 'female' ? voices.female : t.gender === 'male' ? voices.male : (idx % 2 === 0 ? voices.female : voices.male);
    if (chosen) utter.voice = chosen;
    utter.pitch = t.gender === 'female' ? 1.06 : t.gender === 'male' ? 0.94 : 1.0;

    updateAudioUiState(
      groupKey,
      true,
      idx,
      turns.length,
      `${t.speaker ? `${t.speaker} • ` : ''}Đoạn ${idx + 1}/${turns.length}`
    );

    utter.onend = () => {
      if (mySession !== ttsSessionId) return;
      setTimeout(() => speakNext(idx + 1), 240);
    };
    utter.onerror = () => {
      if (mySession !== ttsSessionId) return;
      ttsPlayingGroup = '';
      updateAudioUiState(groupKey, false, 0, turns.length, 'Lỗi phát âm thanh');
    };
    window.speechSynthesis.speak(utter);
  };

  speakNext(0);
}

function renderAudioPlayerHtml(s, q, isRevealed = false) {
  if (!isListeningQuestion(q)) return '';
  const groupKey = (q.audio_group || q.id).trim();
  const maxPlays = Math.max(0, Number(q.audio_max_plays ?? 2));
  const used = Number(s?.audioPlaysUsed?.[groupKey] || 0);
  const limitActive = !s?.instantFeedback && !s?.submitted && maxPlays > 0;
  const remaining = Math.max(0, maxPlays - used);
  const isPlayingThis = ttsPlayingGroup === groupKey;
  const hasRealAudio = Boolean(q.audio_url && String(q.audio_url).trim());
  const revScript = getRevealForQuestion(s, q)?.audio_script || q.audio_script || '';
  const disabledPlay = limitActive && remaining <= 0 && !isPlayingThis;

  return `
    <div class="audio-player-card">
      <div class="audio-player-head">
        <span class="audio-player-title">${icon('headphones', 16)} ${hasRealAudio ? 'Bài nghe (Audio)' : 'Bài nghe (Giọng đọc tiếng Anh TTS)'}</span>
        <span class="badge ${limitActive && remaining <= 0 ? 'badge-danger' : 'badge-info'}" data-audio-plays-badge="${escapeHtml(groupKey)}">
          ${limitActive ? (remaining > 0 ? `Còn ${remaining}/${maxPlays} lượt nghe` : `Đã nghe đủ ${maxPlays}/${maxPlays} lượt`) : 'Nghe không giới hạn'}
        </span>
      </div>

      ${hasRealAudio ? `
        <audio class="audio-html-el" data-audio-html controls preload="metadata" src="${escapeHtml(q.audio_url)}" data-audio-group="${escapeHtml(groupKey)}" data-max-plays="${limitActive ? maxPlays : 0}"></audio>
      ` : `
        <div class="audio-player-controls">
          <button type="button" class="audio-play-btn ${isPlayingThis ? 'is-playing' : ''}" data-audio-play="${escapeHtml(groupKey)}" ${disabledPlay ? 'disabled' : ''}>
            ${isPlayingThis ? `${icon('x', 14)} Dừng nghe` : `${icon('play', 14)} Nghe bài`}
          </button>
          <div class="audio-progress-wrap">
            <div class="audio-progress-bar">
              <div class="audio-progress-fill" data-audio-progress-fill="${escapeHtml(groupKey)}" style="width:${isPlayingThis && ttsTotalTurns > 0 ? Math.round(((ttsTurnIndex + 1) / ttsTotalTurns) * 100) : 0}%;"></div>
            </div>
            <div class="text-xs text-muted" data-audio-status-text="${escapeHtml(groupKey)}">${isPlayingThis ? `Đang phát đoạn ${ttsTurnIndex + 1}/${ttsTotalTurns}` : 'Nhấn "Nghe bài" • Không hiển thị transcript trong lúc thi'}</div>
          </div>
          <button type="button" class="audio-speed-btn" data-audio-speed-btn title="Đổi tốc độ đọc">${audioPlaybackRate}x</button>
        </div>
      `}

      ${isRevealed && revScript ? `
        <details class="transcript-details">
          <summary>Xem transcript bài nghe</summary>
          <div class="mt-2 rich-text text-xs" style="color:var(--text-secondary);">${renderRichText(revScript)}</div>
        </details>
      ` : ''}
    </div>
  `;
}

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
  cleanupListeningPlayback();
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
  openHints.clear();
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
      audioPlaysUsed: {},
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
  if (!s.instantFeedback || isRevealed || q.type === 'short' || q.type === 'writing' || q.type === 'essay') return '';
  const hasPick = q.type === 'tf4' ? getTf4Parts(userAns).some(Boolean) : userAns !== undefined;
  if (!hasPick) return '';
  return `
    <div class="mt-3">
      <button class="btn btn-soft btn-sm" data-reveal-now>${icon('eye', 15)} Kiểm tra đáp án & Xem lời giải</button>
    </div>
  `;
}

function renderQuestionCardInner(s, qIdx = s.currentIndex, isScrollMode = false) {
  const q = s.questions[qIdx];
  const sub = getSubjectById(q.subject_id);
  const topic = getTopicById(q.topic_id);
  const diff = difficultyLabel(q.difficulty);
  const userAns = s.answers[q.id];
  const rev = getRevealForQuestion(s, q);
  const isRevealed = Boolean(s.instantFeedback && s.revealed[q.id] && rev);
  const isCorrect = isRevealed && Boolean(rev.is_correct);
  const flagged = s.flags.includes(q.id);
  const bookmarked = isBookmarked(q.id);
  const hintOpen = openHints.has(q.id);
  const sectionMap = getSectionMetaMap(s.questions);
  const secInfo = sectionMap[getQuestionSectionKey(q)] || { code: 'Phần I', label: 'Trắc nghiệm' };
  const mcqOrder = q.type === 'mcq' ? getMcqOptionOrder(s, q) : [];

  return `
        <div class="question-top">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="question-num">Câu ${qIdx + 1} / ${s.questions.length}</span>
            <span class="badge badge-info" title="${secInfo.label}">${secInfo.code}</span>
            ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
            ${topic ? `<span class="badge badge-primary">${escapeHtml(topic.name)}</span>` : ''}
            <span class="badge ${diff.cls}">${diff.label}</span>
          </div>

          <div class="flex items-center gap-1">
            <button class="btn btn-sm ${flagged ? 'btn-soft' : 'btn-ghost'}" data-flag-btn title="Đặt cờ xem lại (Phím F)">
              ${icon('flag', 15)} ${flagged ? 'Đã gắn cờ' : 'Xem lại'}
            </button>
            <button class="btn-icon" data-bookmark-btn title="${bookmarked ? 'Bỏ đánh dấu' : 'Lưu vào câu yêu thích'}" style="color:${bookmarked ? 'var(--warning)' : 'var(--text-muted)'};">
              ${icon('bookmark', 17)}
            </button>
          </div>
        </div>

        <div class="text-xs text-muted mb-2 fw-600">${secInfo.code}: ${secInfo.label} • ${questionTypeLabel(q.type)}</div>
        ${renderAudioPlayerHtml(s, q, isRevealed)}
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
        ` : q.type === 'writing' ? `
          <div class="flex-col gap-2">
            <textarea class="input writing-textarea" data-short-input rows="2" spellcheck="false" autocomplete="off"
              placeholder="Nhập câu viết lại bằng tiếng Anh (hoặc phần điền vào chỗ trống)..." ${isRevealed ? 'disabled' : ''}>${escapeHtml(userAns || '')}</textarea>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-xs text-muted">Chấm tự động kết hợp AI (bỏ qua hoa/thường, dấu câu, dạng viết tắt). Chỉ dành cho Tiếng Anh.</span>
              ${s.instantFeedback && !isRevealed ? `<button class="btn btn-primary btn-sm" data-check-short>${isAiGrading ? 'Đang chấm...' : 'Kiểm tra & Chấm Writing'}</button>` : ''}
            </div>
          </div>
          ${isRevealed ? `
            <div class="writing-feedback-box ${isCorrect ? 'ai-ok' : (rev.grade_method === 'ai' ? 'ai-warn' : '')}">
              <div class="flex items-center gap-2 flex-wrap mb-1">
                <span class="badge ${rev.grade_method === 'ai' ? 'badge-primary' : 'badge-neutral'}">
                  ${rev.grade_method === 'ai' ? '✨ Đã chấm bằng AI' : 'Chấm theo đáp án chuẩn'}
                </span>
                <span class="fw-700 text-sm ${isCorrect ? 'text-success' : 'text-danger'}">
                  ${isCorrect ? 'Đúng ngữ pháp & sát nghĩa!' : 'Chưa khớp hoàn toàn'}
                </span>
              </div>
              ${rev.ai_feedback ? `<div class="text-xs" style="color:var(--text);">${escapeHtml(rev.ai_feedback)}</div>` : ''}
            </div>
          ` : ''}
        ` : q.type === 'essay' ? `
          <div class="flex-col gap-2">
            ${Array.isArray(q.essay_rubric) && q.essay_rubric.length ? `
              <div class="essay-hints-box">
                <div class="text-xs fw-700 text-muted mb-1">Gợi ý các ý cần nêu (${q.essay_rubric.length} ý):</div>
                <div class="flex gap-1 flex-wrap">
                  ${q.essay_rubric.map((c) => `<span class="badge badge-neutral">${escapeHtml(c.label || '')}${Number(c.weight || 1) !== 1 ? ` (×${c.weight})` : ''}</span>`).join('')}
                </div>
              </div>
            ` : ''}
            <textarea class="input essay-textarea" data-short-input rows="5"
              placeholder="Trình bày câu trả lời tự luận của bạn theo từng ý rõ ràng..." ${isRevealed ? 'disabled' : ''}>${escapeHtml(userAns || '')}</textarea>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-xs text-muted"><strong data-essay-wc>${countWords(userAns || '')}</strong> từ • Chấm tự động theo ý phía server (đạt ≥70% barem tính đúng trọn vẹn, thang 10.00).</span>
              ${s.instantFeedback && !isRevealed ? `<button class="btn btn-primary btn-sm" data-check-short>${isAiGrading ? 'Đang chấm...' : 'Kiểm tra & Chấm theo ý'}</button>` : ''}
            </div>
          </div>
          ${isRevealed ? `
            ${renderEssayBreakdownHtml(rev)}
            ${rev.ai_feedback ? `
              <div class="writing-feedback-box ${isCorrect ? 'ai-ok' : 'ai-warn'} mt-2">
                <strong>${rev.grade_method === 'ai' ? '✨ Nhận xét AI:' : 'Ghi chú:'}</strong> ${escapeHtml(rev.ai_feedback)}
              </div>
            ` : ''}
          ` : ''}
        ` : `
          <div class="flex gap-2 flex-wrap items-center">
            <input type="text" class="input" data-short-input value="${escapeHtml(userAns || '')}"
              placeholder="Nhập đáp án của bạn (ví dụ: 0.4 hoặc 9)" style="max-width:340px;" ${isRevealed ? 'disabled' : ''} />
            ${s.instantFeedback && !isRevealed ? `<button class="btn btn-primary" data-check-short>Kiểm tra</button>` : ''}
          </div>
          ${isRevealed ? `
            <div class="mt-2 text-sm fw-600 ${isCorrect ? 'text-success' : 'text-danger'}">
              ${isCorrect ? 'Chính xác!' : `Chưa đúng. Đáp án đúng: ${escapeHtml(formatAnswerText(q, rev.correct_answer))}`}
            </div>
          ` : ''}
        `}

        ${q.hint && !isRevealed ? `
          <div class="mt-3">
            <button class="btn btn-ghost btn-sm" data-toggle-hint>
              ${icon('lightbulb', 15)} ${hintOpen ? 'Ẩn gợi ý' : 'Xem gợi ý'}
            </button>
            <div data-hint-slot>${hintOpen ? `<div class="hint-box rich-text"><strong>Gợi ý:</strong> ${renderRichText(q.hint)}</div>` : ''}</div>
          </div>
        ` : ''}

        <div data-reveal-slot>${renderRevealNowSlotHtml(s, q, isRevealed, userAns)}</div>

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

        ${isScrollMode ? '' : `
          <div class="question-nav-bar">
            <button class="btn btn-secondary" data-prev-q ${qIdx === 0 ? 'disabled' : ''}>
              ${icon('arrowLeft', 16)} Câu trước
            </button>
            <div class="text-xs text-muted hide-mobile">
              Phím tắt: <span class="kbd">←</span> <span class="kbd">→</span> chuyển câu • <span class="kbd">A–D</span> chọn đáp án • <span class="kbd">F</span> gắn cờ
            </div>
            <div class="swipe-hint-mobile">Vuốt ← → đổi câu</div>
            ${qIdx < s.questions.length - 1 ? `
              <button class="btn btn-primary" data-next-q>Câu tiếp ${icon('arrowRight', 16)}</button>
            ` : `
              <button class="btn btn-success" data-finish-exam>${icon('check', 16)} Hoàn tất & Nộp bài</button>
            `}
          </div>
        `}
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

function updateFlagButtonInPlace(s, q, cardEl = document.getElementById('exam-question-card')) {
  const btn = cardEl?.querySelector('[data-flag-btn]');
  if (!btn || !q) return;
  const flagged = s.flags.includes(q.id);
  btn.classList.toggle('btn-soft', flagged);
  btn.classList.toggle('btn-ghost', !flagged);
  btn.innerHTML = `${icon('flag', 15)} ${flagged ? 'Đã gắn cờ' : 'Xem lại'}`;
  playChoicePop(btn);
}

function updateRevealSlotInPlace(s, q, cardEl, qIdx) {
  const slot = cardEl?.querySelector('[data-reveal-slot]');
  if (!slot || !q) return;
  const rev = getRevealForQuestion(s, q);
  const isRevealed = Boolean(s.instantFeedback && s.revealed[q.id] && rev);
  slot.innerHTML = renderRevealNowSlotHtml(s, q, isRevealed, s.answers[q.id]);
  slot.querySelector('[data-reveal-now]')?.addEventListener('click', async () => {
    await revealPracticeQuestion(s, q, qIdx);
  });
}

function refreshSingleCardInScroll(s, qIdx) {
  const card = document.getElementById(`exam-q-card-${qIdx}`);
  if (!card) return;
  card.innerHTML = renderQuestionCardInner(s, qIdx, true);
  bindQuestionCardEvents(s, card, qIdx);
  updateProgressAndPaletteInPlace(s);
}

function swapQuestionCard(s, direction = 'none', newIdx = null) {
  if (examViewMode === 'scroll') {
    const targetIdx = newIdx !== null ? newIdx : s.currentIndex;
    s.currentIndex = targetIdx;
    persistActiveExam();
    refreshSingleCardInScroll(s, targetIdx);
    return;
  }

  const prevQ = s.questions[s.currentIndex];
  const nextQ = newIdx !== null ? s.questions[newIdx] : prevQ;
  const prevGrp = (prevQ?.audio_group || '').trim();
  const nextGrp = (nextQ?.audio_group || '').trim();
  if (newIdx !== null && (!nextGrp || prevGrp !== nextGrp)) {
    cleanupListeningPlayback();
  }
  const card = document.getElementById('exam-question-card');
  if (!card) {
    if (newIdx !== null) s.currentIndex = newIdx;
    persistActiveExam();
    triggerRender();
    return;
  }

  const applySwap = (enterCls) => {
    if (newIdx !== null) {
      s.currentIndex = newIdx;
      persistActiveExam();
    }
    card.innerHTML = renderQuestionCardInner(s, s.currentIndex, false);
    card.classList.remove('q-exit-left', 'q-exit-right', 'q-enter-from-right', 'q-enter-from-left');
    bindQuestionCardEvents(s, card, s.currentIndex);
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

async function revealPracticeQuestion(s, q, qIdx = s.currentIndex) {
  if (!s || !q || !s.instantFeedback || s.revealed[q.id] || isRevealing) return;
  isRevealing = true;
  try {
    const ans = s.answers[q.id] ?? '';
    const data = await db.checkPracticeAnswer(q.id, ans);
    if ((q.type === 'writing' || q.type === 'essay') && data?.needs_ai_grade) {
      isAiGrading = true;
      const aiRes = await db.gradeWritingWithAi({ mode: 'practice', question_id: q.id, answer: ans });
      isAiGrading = false;
      if (aiRes?.ai_configured && aiRes?.grade) {
        data.grade_method = 'ai';
        data.ai_feedback = aiRes.grade.feedback || '';
        const newRatio = Math.max(Number(data.score_ratio || 0), Number(aiRes.grade.score_ratio || 0));
        data.score_ratio = newRatio;
        if (aiRes.grade.is_correct) {
          data.is_correct = true;
          data.earned_points = data.max_points;
        } else if (newRatio > 0 && q.type === 'essay') {
          data.earned_points = Number((Number(data.max_points || 1) * newRatio).toFixed(2));
        }
      } else if (!aiRes?.ai_configured && q.type === 'writing') {
        data.ai_feedback = 'Chế độ chấm AI chưa cấu hình API key (đang chấm theo đáp án chuẩn).';
      }
    }
    s.revealedData = s.revealedData || {};
    s.revealedData[q.id] = data;
    s.revealed[q.id] = true;
    persistActiveExam();
    if (examViewMode === 'scroll') {
      refreshSingleCardInScroll(s, qIdx);
    } else {
      swapQuestionCard(s, 'none');
    }
  } catch (err) {
    isAiGrading = false;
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
  cleanupListeningPlayback();
  aiStatusNote = '';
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
      writingPendingQids: Array.isArray(res.writing_pending_qids) ? res.writing_pending_qids : [],
      challengeRecorded: Boolean(res.challenge_recorded),
      challengeAlreadyScored: Boolean(res.challenge_already_scored),
      challengePendingElo: Boolean(res.challenge_pending_elo),
      challengeClosed: Boolean(res.challenge_closed),
      challengeExpiresAt: res.challenge_expires_at || null,
      xpInfo: res.xp_info || { totalXp: 0, baseXp: 0, comboXp: 0, completionBonus: 0, perfectBonus: 0, reviewBonus: 0, maxCombo: 0, capped: false },
      eloInfo: res.elo_info || { rated: false, pendingChallenge: false, before: 1200, after: 1200, delta: 0, maxRating: 1200, examRating: 1350, ratedCount: 0 },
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
    if (res.writing_pending_qids?.length > 0) {
      aiStatusNote = 'Đang kiểm tra khả năng chấm AI nâng cao cho câu tự luận / Writing...';
      db.gradeWritingWithAi({
        mode: 'attempt',
        attempt_id: res.attempt_id,
        question_ids: res.writing_pending_qids,
      }).then(async (aiRes) => {
        if (!state.activeExam || state.activeExam.result?.attempt_id !== res.attempt_id) return;
        if (!aiRes?.ai_configured) {
          aiStatusNote = 'Writing & Tự luận đang chấm theo đáp án chuẩn / barem ý phía server (Admin có thể bật AI nâng cao bằng GEMINI_API_KEY hoặc OPENAI_API_KEY trên Supabase).';
          triggerRender();
          return;
        }
        const upd = aiRes.updated;
        if (upd) {
          state.activeExam.result.score = Number(upd.score ?? state.activeExam.result.score);
          state.activeExam.result.correctCount = Number(upd.correct_count ?? state.activeExam.result.correctCount);
          state.activeExam.result.wrongCount = Number(upd.wrong_count ?? state.activeExam.result.wrongCount);
          if (upd.xp_delta > 0 && state.activeExam.result.xpInfo) {
            state.activeExam.result.xpInfo.totalXp += Number(upd.xp_delta);
          }
          const aiMap = upd.ai_reviews || {};
          for (const [qid, info] of Object.entries(aiMap)) {
            if (state.activeExam.result.reviews?.[qid]) {
              state.activeExam.result.reviews[qid].grade_method = 'ai';
              state.activeExam.result.reviews[qid].ai_feedback = info.feedback || '';
              if (info.is_correct) {
                state.activeExam.result.reviews[qid].is_correct = true;
                state.activeExam.result.reviews[qid].earned_points = state.activeExam.result.reviews[qid].max_points;
                state.activeExam.result.reviews[qid].score_ratio = 1;
              }
            }
          }
          persistActiveExam();
          await refreshData();
          aiStatusNote = 'AI đã chấm xong phần Writing / Tự luận và cập nhật điểm nếu có thay đổi.';
          showToast('AI đã hoàn tất rà soát phần tự luận!', 'success', 3800);
        } else {
          aiStatusNote = '';
        }
        triggerRender();
      }).catch(() => {
        aiStatusNote = '';
        triggerRender();
      });
    }

    if (res.shield_used) {
      showToast('🛡️ Đã tự động dùng 1 Khiên giữ chuỗi để bảo vệ streak của bạn!', 'info', 5200);
    }
    if (eloRes?.rated && !prevCfRank.isUnrated && newCfRank.min > prevCfRank.min) {
      showToast(`RANK UP! Chúc mừng bạn vừa thăng hạng: ${prevCfRank.name} → ${newCfRank.name} (${eloRes.after})!`, 'success', 6000);
    } else if (newTier.id !== prevTier.id && newTier.minXp > prevTier.minXp) {
      showToast(`THĂNG HẠNG! Bạn vừa lên bậc ${newTier.emoji} ${newTier.name}!`, 'success', 5500);
    } else if (s.challenge_id) {
      if (s.result.challengeClosed) {
        showToast(`Phòng thách đấu đã đóng trước khi bạn nộp — bài được lưu dạng luyện tập (+${xpGain} XP).`, 'warning', 5500);
      } else if (s.result.challengeAlreadyScored) {
        showToast(`Lượt luyện thêm hoàn tất (+${xpGain} XP). Bảng thách đấu vẫn giữ điểm lần nộp đầu tiên của bạn.`, 'info', 5000);
      } else if (s.result.challengePendingElo) {
        showToast(`Đã ghi nhận ${s.result.score.toFixed(1)}đ tạm thời trên phòng ${s.challenge_code || ''}! Elo đối kháng sẽ được chốt khi phòng kết thúc.`, 'success', 5600);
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
            ${s.shuffled ? `<span class="badge badge-neutral" style="padding:1px 7px;font-size:10.5px;">${icon('shuffle', 11)} Đã trộn theo phần</span>` : ''}
            ${s.instantFeedback
              ? `<span class="badge badge-info" style="padding:1px 7px;font-size:10.5px;">📖 Chế độ Học • Chấm ngay (không tính BXH)</span>`
              : `<span class="badge badge-primary" style="padding:1px 7px;font-size:10.5px;">⏱ Thi thử • Nộp xong mới chấm</span>`}
            <span id="exam-combo-slot">${liveCombo >= 2 ? `<span class="combo-pill">🔥 Combo x${liveCombo}</span>` : ''}</span>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2 flex-wrap">
        <div class="exam-view-switch" role="group" aria-label="Chế độ hiển thị câu hỏi">
          <button type="button" class="exam-view-btn ${examViewMode === 'single' ? 'active' : ''}" data-exam-view-mode="single" title="Xem từng câu một">
            ${icon('square', 13)} <span class="hide-mobile">Từng câu</span>
          </button>
          <button type="button" class="exam-view-btn ${examViewMode === 'scroll' ? 'active' : ''}" data-exam-view-mode="scroll" title="Kéo xuống xem toàn bộ danh sách câu">
            ${icon('list', 13)} <span class="hide-mobile">Danh sách</span>
          </button>
        </div>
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
        ${examViewMode === 'scroll' ? `
          <div class="question-scroll-list">
            ${s.questions.map((_, idx) => `
              <div class="card question-card question-scroll-card" id="exam-q-card-${idx}" data-q-idx="${idx}">
                ${renderQuestionCardInner(s, idx, true)}
              </div>
            `).join('')}
            <div class="card scroll-submit-bar">
              <div>
                <div class="fw-700 text-sm">Đã xem hết ${s.questions.length} câu hỏi</div>
                <div class="text-xs text-muted">Kiểm tra lại các câu chưa trả lời trên bảng số câu rồi bấm nộp bài.</div>
              </div>
              <button class="btn btn-success btn-lg" id="scroll-finish-exam-btn">${icon('check', 16)} Hoàn tất & Nộp bài</button>
            </div>
          </div>
        ` : `
          <div class="card question-card" id="exam-question-card">
            ${renderQuestionCardInner(s, s.currentIndex, false)}
          </div>
        `}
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
  const { total, correctCount, wrongCount, skippedCount, score, durationSec, activeSec, isCompleted, minutesSpent, isRanked, isInstant, anyRecentReveal, challengeAlreadyScored, challengePendingElo, challengeClosed, challengeExpiresAt, xpInfo, eloInfo } = s.result;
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
          ${challengeClosed ? `<span class="badge badge-danger">Phòng đã đóng trước khi nộp</span>` : ''}
          ${challengeAlreadyScored ? `<span class="badge badge-warning">Thách đấu giữ điểm lần 1</span>` : ''}
          ${challengePendingElo ? `<span class="badge badge-info">⏳ Elo đối kháng chốt lúc ${challengeExpiresAt ? escapeHtml(new Date(challengeExpiresAt).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })) : 'hết giờ phòng'}</span>` : ''}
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

    ${aiStatusNote ? `
      <div class="card-soft mb-3" style="background:var(--info-soft);border:1px solid color-mix(in srgb, var(--info) 30%, var(--border));color:var(--info-text);font-size:13px;">
        ✨ ${escapeHtml(aiStatusNote)}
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
        const isPartialEssay = q.type === 'essay' && !ok && Number(rev.score_ratio || 0) > 0;
        const topic = getTopicById(q.topic_id);
        const badgeCls = ok ? 'badge-success' : isHidden ? 'badge-neutral' : (isPartialTf4 || isPartialEssay) ? 'badge-warning' : 'badge-danger';
        const badgeText = ok
          ? `Câu ${idx + 1}: ${q.type === 'essay' ? `Đạt (${Math.round(Number(rev.score_ratio ?? 1) * 100)}%)` : 'Đúng'}`
          : isHidden
            ? `Câu ${idx + 1}: Bỏ trống (đã ẩn đáp án)`
            : isPartialTf4
              ? `Câu ${idx + 1}: Đúng ${rev.correct_subs}/4 ý (+${Number(rev.earned_points || 0).toFixed(2).replace(/\.?0+$/, '')}đ)`
              : isPartialEssay
                ? `Câu ${idx + 1}: Đạt ${Math.round(Number(rev.score_ratio || 0) * 100)}% (+${Number(rev.earned_points || 0).toFixed(2).replace(/\.?0+$/, '')}đ)`
                : `Câu ${idx + 1}: Sai`;
        const borderColor = ok ? 'var(--success)' : isHidden ? 'var(--border-strong)' : (isPartialTf4 || isPartialEssay) ? 'var(--warning)' : 'var(--danger)';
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
            ${!isHidden && q.type === 'essay' ? renderEssayBreakdownHtml(rev) : ''}
            ${!isHidden && rev.ai_feedback ? `
              <div class="writing-feedback-box ${ok ? 'ai-ok' : 'ai-warn'} mb-2">
                <strong>${rev.grade_method === 'ai' ? '✨ Nhận xét AI:' : 'Ghi chú:'}</strong> ${escapeHtml(rev.ai_feedback)}
              </div>
            ` : ''}
            ${!isHidden && rev.audio_script ? `
              <details class="transcript-details mb-2">
                <summary>Xem transcript bài nghe</summary>
                <div class="mt-2 rich-text text-xs" style="color:var(--text-secondary);">${renderRichText(rev.audio_script)}</div>
              </details>
            ` : ''}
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
  if (!s || newIdx < 0 || newIdx >= s.questions.length) return;
  if (examViewMode === 'scroll') {
    s.currentIndex = newIdx;
    persistActiveExam();
    updateProgressAndPaletteInPlace(s);
    const el = document.getElementById(`exam-q-card-${newIdx}`);
    if (el) {
      el.scrollIntoView({ behavior: prefersReducedMotion() ? 'instant' : 'smooth', block: 'start' });
      el.classList.remove('q-flash');
      void el.offsetWidth;
      el.classList.add('q-flash');
      setTimeout(() => el.classList.remove('q-flash'), 900);
    }
    return;
  }
  if (isSliding || newIdx === s.currentIndex) return;
  const dir = newIdx > s.currentIndex ? 'next' : 'prev';
  swapQuestionCard(s, dir, newIdx);
}

function bindQuestionCardEvents(s, card = document.getElementById('exam-question-card'), qIdx = s.currentIndex) {
  const q = s.questions[qIdx];
  if (!q || !card) return;

  card.querySelector('[data-prev-q]')?.addEventListener('click', () => goIndex(s, qIdx - 1));
  card.querySelector('[data-next-q]')?.addEventListener('click', () => goIndex(s, qIdx + 1));
  card.querySelector('[data-finish-exam]')?.addEventListener('click', () => submitExam(false));

  // Listening player controls (TTS & HTML5 Audio)
  card.querySelector('[data-audio-play]')?.addEventListener('click', () => playTtsScript(s, q));
  card.querySelector('[data-audio-speed-btn]')?.addEventListener('click', () => {
    const speeds = [0.85, 0.95, 1.1];
    const nextIdx = (speeds.indexOf(audioPlaybackRate) + 1) % speeds.length;
    audioPlaybackRate = speeds[nextIdx];
    document.querySelectorAll('[data-audio-speed-btn]').forEach((b) => { b.textContent = `${audioPlaybackRate}x`; });
  });
  const htmlAudio = card.querySelector('[data-audio-html]');
  if (htmlAudio) {
    const groupKey = htmlAudio.dataset.audioGroup || q.id;
    const maxP = Number(htmlAudio.dataset.maxPlays || 0);
    htmlAudio.addEventListener('play', () => {
      if (maxP > 0 && htmlAudio.currentTime < 1.0) {
        s.audioPlaysUsed = s.audioPlaysUsed || {};
        const used = Number(s.audioPlaysUsed[groupKey] || 0);
        if (used >= maxP) {
          htmlAudio.pause();
          showToast(`Bạn đã dùng hết ${maxP} lượt nghe trong chế độ thi thật.`, 'warning');
          return;
        }
        s.audioPlaysUsed[groupKey] = used + 1;
        persistActiveExam();
        const left = Math.max(0, maxP - s.audioPlaysUsed[groupKey]);
        document.querySelectorAll(`[data-audio-plays-badge="${groupKey}"]`).forEach((badge) => {
          badge.textContent = left > 0 ? `Còn ${left}/${maxP} lượt nghe` : `Đã nghe đủ ${maxP}/${maxP} lượt`;
        });
      }
    });
  }

  card.querySelector('[data-flag-btn]')?.addEventListener('click', () => {
    const idx = s.flags.indexOf(q.id);
    if (idx >= 0) s.flags.splice(idx, 1);
    else s.flags.push(q.id);
    persistActiveExam();
    updateFlagButtonInPlace(s, q, card);
    updateProgressAndPaletteInPlace(s);
  });

  card.querySelector('[data-bookmark-btn]')?.addEventListener('click', async () => {
    const btn = card.querySelector('[data-bookmark-btn]');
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

  card.querySelector('[data-toggle-hint]')?.addEventListener('click', () => {
    const isNowOpen = !openHints.has(q.id);
    if (isNowOpen) openHints.add(q.id);
    else openHints.delete(q.id);
    const btn = card.querySelector('[data-toggle-hint]');
    const slot = card.querySelector('[data-hint-slot]');
    if (btn) {
      btn.innerHTML = `${icon('lightbulb', 15)} ${isNowOpen ? 'Ẩn gợi ý' : 'Xem gợi ý'}`;
      playChoicePop(btn);
    }
    if (slot) {
      slot.innerHTML = isNowOpen ? `<div class="hint-box rich-text"><strong>Gợi ý:</strong> ${renderRichText(q.hint)}</div>` : '';
    }
  });

  card.querySelectorAll('[data-pick-opt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (s.instantFeedback && s.revealed[q.id]) return;
      s.currentIndex = qIdx;
      s.answers[q.id] = btn.dataset.pickOpt;
      persistActiveExam();
      if (s.instantFeedback) {
        playChoicePop(btn);
        await revealPracticeQuestion(s, q, qIdx);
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
      s.currentIndex = qIdx;
      s.answers[q.id] = btn.dataset.pickTf;
      persistActiveExam();
      if (s.instantFeedback) {
        playChoicePop(btn);
        await revealPracticeQuestion(s, q, qIdx);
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
      s.currentIndex = qIdx;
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
        await revealPracticeQuestion(s, q, qIdx);
      } else if (s.instantFeedback) {
        updateRevealSlotInPlace(s, q, card, qIdx);
      }
    });
  });

  card.querySelector('[data-short-input]')?.addEventListener('input', (e) => {
    s.currentIndex = qIdx;
    s.answers[q.id] = e.target.value;
    const wc = card.querySelector('[data-essay-wc]');
    if (wc) wc.textContent = String(countWords(e.target.value));
    persistActiveExam();
    updateProgressAndPaletteInPlace(s);
  });
  card.querySelector('[data-short-input]')?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter' && q.type !== 'writing' && q.type !== 'essay' && s.instantFeedback && !s.revealed[q.id]) {
      await revealPracticeQuestion(s, q, qIdx);
    }
  });
  card.querySelector('[data-check-short]')?.addEventListener('click', async () => {
    await revealPracticeQuestion(s, q, qIdx);
  });
  card.querySelector('[data-reveal-now]')?.addEventListener('click', async () => {
    await revealPracticeQuestion(s, q, qIdx);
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
  document.querySelectorAll('[data-exam-view-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.examViewMode === 'scroll' ? 'scroll' : 'single';
      if (next === examViewMode) return;
      examViewMode = next;
      try { localStorage.setItem(VIEW_MODE_KEY, next); } catch { /* ignore */ }
      triggerRender();
    });
  });

  if (examViewMode === 'scroll') {
    document.querySelectorAll('.question-scroll-card[data-q-idx]').forEach((cardEl) => {
      bindQuestionCardEvents(s, cardEl, Number(cardEl.dataset.qIdx));
    });
    document.getElementById('scroll-finish-exam-btn')?.addEventListener('click', () => submitExam(false));
  } else {
    bindQuestionCardEvents(s, document.getElementById('exam-question-card'), s.currentIndex);
  }

  // Touch swipe navigation on mobile & tablet (only in single-card mode!)
  unbindSwipeListeners();
  const stageEl = document.getElementById('question-stage');
  if (stageEl && examViewMode === 'single') {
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

    if (examViewMode === 'single' && e.key === 'ArrowRight') goIndex(cur, cur.currentIndex + 1);
    else if (examViewMode === 'single' && e.key === 'ArrowLeft') goIndex(cur, cur.currentIndex - 1);
    else if (e.key.toLowerCase() === 'f') {
      const i = cur.flags.indexOf(curQ.id);
      if (i >= 0) cur.flags.splice(i, 1);
      else cur.flags.push(curQ.id);
      persistActiveExam();
      const targetCard = examViewMode === 'scroll'
        ? document.getElementById(`exam-q-card-${cur.currentIndex}`)
        : document.getElementById('exam-question-card');
      updateFlagButtonInPlace(cur, curQ, targetCard);
      updateProgressAndPaletteInPlace(cur);
    } else if (curQ.type === 'mcq' && !(cur.instantFeedback && cur.revealed[curQ.id])) {
      const map = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
      const dispIdx = map[e.key.toLowerCase()];
      const card = examViewMode === 'scroll'
        ? document.getElementById(`exam-q-card-${cur.currentIndex}`)
        : document.getElementById('exam-question-card');
      const dispBtns = card ? Array.from(card.querySelectorAll('[data-pick-opt]')) : [];
      const matchedBtn = dispIdx !== undefined ? dispBtns[dispIdx] : null;
      if (matchedBtn) {
        const origPick = matchedBtn.dataset.pickOpt;
        cur.answers[curQ.id] = origPick;
        persistActiveExam();
        if (cur.instantFeedback) {
          playChoicePop(matchedBtn);
          await revealPracticeQuestion(cur, curQ, cur.currentIndex);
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
