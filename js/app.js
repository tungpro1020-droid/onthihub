import { syncSnowCanvas } from './components/atmosphere.js';
import { initCommandPalette } from './components/command-palette.js';
import { hydrateLatexFloats, initGlobalInteractions, syncFloatingLatex } from './components/interactions.js';
import { bindShellEvents, renderShell } from './components/layout.js';
import { renderPomodoro } from './components/pomodoro.js';
import * as db from './db.js';
import {
  consumePendingRoute,
  initTheme,
  navigate,
  onStateRender,
  parseHashRoute,
  refreshData,
  restoreActiveExam,
  savePendingRoute,
  state,
} from './store.js';
import { bindAdminEvents, renderAdminView } from './views/admin.js';
import { bindAuthEvents, renderAuthView, setAuthError } from './views/auth.js';
import { bindDashboardEvents, renderDashboardView } from './views/dashboard.js';
import { bindExamEvents, cleanupExamRoom, renderExamView } from './views/exam.js';
import { bindExamSystemEvents, renderExamSystemView } from './views/exam-system.js';
import { bindFlashcardsEvents, cleanupFlashcards, renderFlashcardsView } from './views/flashcards.js';
import { bindLeaderboardEvents, renderLeaderboardView } from './views/leaderboard.js';
import { bindOutlineEvents, renderOutlineView } from './views/outline.js';
import { bindPracticeEvents, renderPracticeView } from './views/practice.js';
import { bindProgressEvents, renderProgressView } from './views/progress.js';
import { bindRankedEvents, renderRankedView } from './views/ranked.js';
import { bindStudyRoomEvents, cleanupStudyRoom, isStudyRoomActive, renderStudyRoomView } from './views/study-room.js';
import { bindWrongBankEvents, renderWrongBankView } from './views/wrong-bank.js';

let lastRenderedRoute = '';

function renderApp() {
  const root = document.getElementById('app');
  if (!root) return;

  if (state.route !== 'exam') cleanupExamRoom();
  if (state.route !== 'flashcards') cleanupFlashcards();
  if (state.route !== 'study-room') cleanupStudyRoom();

  if (!state.user) {
    lastRenderedRoute = 'auth';
    document.body.classList.remove('in-exam-room', 'in-study-room');
    root.innerHTML = renderAuthView();
    bindAuthEvents();
    renderPomodoro();
    syncSnowCanvas();
    syncFloatingLatex();
    return;
  }

  document.body.classList.toggle(
    'in-exam-room',
    Boolean(state.route === 'exam' && state.activeExam && !state.activeExam.submitted),
  );
  document.body.classList.toggle(
    'in-study-room',
    Boolean(state.route === 'study-room' && isStudyRoomActive()),
  );

  const routeChanged = lastRenderedRoute !== state.route;
  lastRenderedRoute = state.route;

  let viewHtml = '';
  let bindFn = null;

  switch (state.route) {
    case 'practice':
      viewHtml = renderPracticeView();
      bindFn = bindPracticeEvents;
      break;
    case 'exam-system':
      viewHtml = renderExamSystemView();
      bindFn = bindExamSystemEvents;
      break;
    case 'outline':
      viewHtml = renderOutlineView();
      bindFn = bindOutlineEvents;
      break;
    case 'exam':
      viewHtml = renderExamView();
      bindFn = bindExamEvents;
      break;
    case 'wrong':
      viewHtml = renderWrongBankView();
      bindFn = bindWrongBankEvents;
      break;
    case 'flashcards':
      viewHtml = renderFlashcardsView();
      bindFn = bindFlashcardsEvents;
      break;
    case 'study-room':
      viewHtml = renderStudyRoomView();
      bindFn = bindStudyRoomEvents;
      break;
    case 'ranked':
      viewHtml = renderRankedView();
      bindFn = bindRankedEvents;
      break;
    case 'leaderboard':
      viewHtml = renderLeaderboardView();
      bindFn = bindLeaderboardEvents;
      break;
    case 'progress':
      viewHtml = renderProgressView();
      bindFn = bindProgressEvents;
      break;
    case 'admin':
      viewHtml = renderAdminView();
      bindFn = bindAdminEvents;
      break;
    case 'dashboard':
    default:
      viewHtml = renderDashboardView();
      bindFn = bindDashboardEvents;
      break;
  }

  root.innerHTML = renderShell(viewHtml, routeChanged);
  bindShellEvents();
  if (typeof bindFn === 'function') bindFn();
  renderPomodoro();
  syncSnowCanvas();
  syncFloatingLatex();
}

async function bootstrap() {
  initTheme();
  initGlobalInteractions();
  initCommandPalette();
  onStateRender(renderApp);

  const { mode } = await db.initDatabase();
  state.backendMode = mode;

  const params = new URLSearchParams(window.location.search);
  const oauthError = params.get('error_description') || params.get('error');
  const hadAuthParams = params.has('code') || params.has('error') || params.has('error_description');

  try {
    state.user = await db.getCurrentUser();
    if (state.user) {
      await refreshData();
      restoreActiveExam();
    } else if (oauthError) {
      setAuthError(/provider is not enabled|unsupported provider/i.test(oauthError)
        ? 'Đăng nhập Google chưa được bật trên Supabase. Vui lòng xem AUTH_SETUP_NOTE.md.'
        : decodeURIComponent(oauthError.replace(/\+/g, ' ')));
    }
  } catch (err) {
    console.error('Lỗi khởi tạo dữ liệu:', err);
  } finally {
    if (hadAuthParams && window.history?.replaceState) {
      window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.hash || ''}`);
    }
    state.loading = false;
  }

  window.addEventListener('hashchange', () => {
    parseHashRoute();
    if (!state.user && state.route !== 'auth') {
      savePendingRoute(window.location.hash);
      navigate('auth');
      return;
    }
    if (state.user && state.route === 'auth') {
      navigate(consumePendingRoute() || 'dashboard');
      return;
    }
    renderApp();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });

  parseHashRoute();
  if (!state.user) {
    if (state.route && state.route !== 'auth') {
      savePendingRoute(window.location.hash);
    }
    state.route = 'auth';
  } else {
    const pending = consumePendingRoute();
    if (pending && (!state.route || state.route === 'auth' || state.route === 'dashboard')) {
      navigate(pending);
    } else if (state.route === 'auth') {
      state.route = 'dashboard';
    }
  }

  // Re-render only if math placeholders rendered before deferred KaTeX finished loading
  window.addEventListener('load', () => {
    if (window.katex) {
      hydrateLatexFloats();
      if (document.querySelector('.math-fallback')) {
        renderApp();
      }
    }
  });

  renderApp();
}

bootstrap();
