/**
 * Reactive state store + hash router helpers for ÔnThiHub
 */
import * as db from './db.js';
import { todayIsoDate } from './utils.js';

const THEME_KEY = 'onthihub_theme';
const SEASON_KEY = 'onthihub_season';
const MOTION_KEY = 'onthihub_motion';
const SESSION_EXAM_KEY = 'onthihub_active_exam_v1';
const PENDING_ROUTE_KEY = 'onthihub_pending_route';

export function savePendingRoute(hashRoute) {
  const clean = String(hashRoute || '').replace(/^#\/?/, '').trim();
  if (!clean || clean === 'auth') return;
  try {
    sessionStorage.setItem(PENDING_ROUTE_KEY, clean);
  } catch {
    // ignore
  }
}

export function consumePendingRoute() {
  try {
    const val = sessionStorage.getItem(PENDING_ROUTE_KEY);
    if (val) {
      sessionStorage.removeItem(PENDING_ROUTE_KEY);
      return val;
    }
  } catch {
    // ignore
  }
  return null;
}

export const state = {
  user: null,
  backendMode: 'demo',
  theme: 'light',
  season: 'noel', // 'noel' | 'tet' | 'aurora' | 'classic'
  motion: 'on', // 'on' | 'off'
  route: 'dashboard',
  routeParam: '',
  subjects: [],
  topics: [],
  exams: [],
  questions: [],
  decks: [],
  flashcards: [],
  attempts: [],
  wrongAnswers: [],
  bookmarks: [],
  flashcardProgress: [],
  studySessions: [],
  examPins: [],
  examProgress: [],
  userCount: 0,
  activeExam: null, // { mode, title, exam_id, subject_id, questions, answers, flags, currentIndex, durationSeconds, remainingSeconds, instantFeedback, startedAt, submitted, result }
  activeDeckId: null,
  loading: true,
};

let renderListener = null;

export function onStateRender(fn) {
  renderListener = fn;
}

export function triggerRender() {
  if (typeof renderListener === 'function') renderListener();
}

export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  state.theme = saved || (prefersDark ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', state.theme);

  const savedSeason = localStorage.getItem(SEASON_KEY);
  const month = new Date().getMonth();
  const isDecember = month === 11;
  const isSpring = month === 0 || month === 1;
  state.season = savedSeason || (isDecember ? 'noel' : (isSpring ? 'tet' : 'aurora'));
  document.documentElement.setAttribute('data-season', state.season);

  const savedMotion = localStorage.getItem(MOTION_KEY);
  state.motion = savedMotion === 'off' ? 'off' : 'on';
  document.documentElement.setAttribute('data-motion', state.motion);
}

export function setMotion(mode) {
  const next = mode === 'off' ? 'off' : 'on';
  state.motion = next;
  localStorage.setItem(MOTION_KEY, next);
  document.documentElement.setAttribute('data-motion', next);
  triggerRender();
}

export function setSeason(seasonId) {
  const allowed = ['noel', 'tet', 'aurora', 'classic'];
  const next = allowed.includes(seasonId) ? seasonId : 'aurora';
  state.season = next;
  localStorage.setItem(SEASON_KEY, next);
  document.documentElement.setAttribute('data-season', next);
  triggerRender();
}

export function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem(THEME_KEY, state.theme);
  document.documentElement.setAttribute('data-theme', state.theme);
  triggerRender();
}

export async function refreshData() {
  if (!state.user) return;
  const freshUser = await db.getCurrentUser();
  if (freshUser) state.user = freshUser;
  const data = await db.loadAllData(state.user);
  state.subjects = data.subjects;
  state.topics = data.topics;
  state.exams = data.exams;
  state.questions = data.questions;
  state.decks = data.decks;
  state.flashcards = data.flashcards;
  state.attempts = data.attempts;
  state.wrongAnswers = data.wrongAnswers;
  state.bookmarks = data.bookmarks;
  state.flashcardProgress = data.flashcardProgress;
  state.studySessions = data.studySessions;
  state.examPins = Array.isArray(data.examPins) ? data.examPins : [];
  state.examProgress = Array.isArray(data.examProgress) ? data.examProgress : [];
  state.userCount = data.userCount || 0;
}

export function navigate(routePath) {
  const target = routePath.startsWith('#/') ? routePath : `#/${routePath.replace(/^\/+/, '')}`;
  if (window.location.hash === target) {
    parseHashRoute();
    triggerRender();
  } else {
    window.location.hash = target;
  }
}

export function parseHashRoute() {
  const raw = (window.location.hash || '').replace(/^#\/?/, '').trim();
  if (!raw) {
    state.route = state.user ? 'dashboard' : 'auth';
    state.routeParam = '';
    return;
  }
  const [first, ...rest] = raw.split('/');
  state.route = first || 'dashboard';
  state.routeParam = decodeURIComponent(rest.join('/'));
}

export function persistActiveExam() {
  if (!state.activeExam) {
    sessionStorage.removeItem(SESSION_EXAM_KEY);
    return;
  }
  try {
    sessionStorage.setItem(SESSION_EXAM_KEY, JSON.stringify(state.activeExam));
  } catch {
    // ignore storage limits
  }
}

export function restoreActiveExam() {
  try {
    const raw = sessionStorage.getItem(SESSION_EXAM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        state.activeExam = parsed;
      }
    }
  } catch {
    // ignore
  }
}

export function getSubjectById(id) {
  return state.subjects.find((s) => s.id === id) || null;
}

export function getTopicById(id) {
  return state.topics.find((t) => t.id === id) || null;
}

export function getQuestionById(id) {
  return state.questions.find((q) => q.id === id) || null;
}

export function isBookmarked(questionId) {
  return state.bookmarks.some((b) => b.question_id === questionId);
}

export function isExamPinned(examId) {
  return Array.isArray(state.examPins) && state.examPins.includes(examId);
}

export function getExamProgress(examId) {
  const hit = (state.examProgress || []).find((p) => p.exam_id === examId);
  if (!hit) {
    const qCnt = state.questions.filter((q) => q.exam_id === examId && q.is_published !== false).length;
    return { exam_id: examId, total_questions: qCnt, attempted_count: 0, mastered_count: 0, attempted_pct: 0, mastered_pct: 0 };
  }
  const total = Math.max(0, Number(hit.total_questions || 0));
  const attempted = Math.min(total, Number(hit.attempted_count || 0));
  const mastered = Math.min(total, Number(hit.mastered_count || 0));
  return {
    ...hit,
    total_questions: total,
    attempted_count: attempted,
    mastered_count: mastered,
    attempted_pct: total > 0 ? Math.round((attempted / total) * 100) : 0,
    mastered_pct: total > 0 ? Math.round((mastered / total) * 100) : 0,
  };
}

export function getDueWrongCount() {
  return state.wrongAnswers.filter((w) => !w.mastered && getQuestionById(w.question_id)).length;
}

export function getDueFlashcardsCount() {
  const now = Date.now();
  let count = 0;
  for (const card of state.flashcards) {
    const prog = state.flashcardProgress.find((p) => p.card_id === card.id);
    if (!prog || new Date(prog.due_at).getTime() <= now) {
      count += 1;
    }
  }
  return count;
}

export function getTodayQuestionsDone() {
  const today = todayIsoDate();
  return state.studySessions
    .filter((s) => s.study_date === today)
    .reduce((acc, s) => acc + (Number(s.questions_done) || 0), 0);
}

export function getTodayMinutesSpent() {
  const today = todayIsoDate();
  return state.studySessions
    .filter((s) => s.study_date === today)
    .reduce((acc, s) => acc + (Number(s.minutes_spent) || 0), 0);
}
