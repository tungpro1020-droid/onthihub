/**
 * Phòng Tự Học (Study Room) — `#/study-room` and `#/study-room/<CODE>`
 * - Minimum 1 hour (60 min) focus goal; custom focus & break minutes.
 * - Break time does NOT count toward study hours or XP.
 * - Choose any of the 9 subjects OR `Chép bài trên lớp` (100% hours & streak, 50% XP).
 * - 3 Spaces: Cá nhân (Solo), Phòng cộng đồng (PUBLIC), Phòng riêng tư (invite code, 1 room at a time).
 * - Voice Chat (No Camera) via WebRTC Mesh + Supabase Realtime signaling, Discord-style mic controls.
 * - Anti-idle Option A: each completed focus block pauses & requires confirmation before logging.
 */
import {
  AMBIENT_TRACKS,
  getAmbientState,
  playStudyChime,
  setAmbientTrack,
  setAmbientVolume,
  stopAmbient,
} from '../components/ambient-audio.js';
import {
  getVoiceState,
  isVoiceActiveInRoom,
  joinVoice,
  leaveVoice,
  listMicrophones,
  MAX_VOICE_PEERS,
  onVoiceLimitReached,
  onVoiceStateChange,
  setOutputVolume,
  switchMicrophone,
  toggleDeafen,
  toggleMute,
} from '../components/voice-chat.js';
import { renderProgressRing } from '../charts.js';
import * as db from '../db.js';
import { getPublicDisplayName } from '../gamification.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { getSubjectById, navigate, refreshData, state, triggerRender } from '../store.js';
import { confirmDialog, showToast } from '../toast.js';
import { formatDuration, getInitials, uid } from '../utils.js';

const STORAGE_KEY = 'onthihub_study_room_v1';

const GOAL_PRESETS = [
  { minutes: 60, label: '1 giờ' },
  { minutes: 90, label: '1.5 giờ' },
  { minutes: 120, label: '2 giờ' },
  { minutes: 180, label: '3 giờ' },
  { minutes: 240, label: '4 giờ' },
];
const FOCUS_PRESETS = [25, 45, 50, 60];
const BREAK_PRESETS = [5, 10, 15];

/**
 * Splits exact `goalMinutes` into focus blocks (10..90 min each) totaling exact `goalMinutes`.
 * Break blocks are NOT counted toward study hours or XP.
 */
export function buildStudyPlan(goalMinutes, focusMinutes = 25, breakMinutes = 5) {
  const goal = Math.min(360, Math.max(60, Math.round(Number(goalMinutes) || 60)));
  const focus = Math.min(90, Math.max(15, Math.round(Number(focusMinutes) || 25)));
  const brk = Math.min(30, Math.max(3, Math.round(Number(breakMinutes) || 5)));

  const focusBlocks = [];
  let rem = goal;
  while (rem > 0) {
    if (rem >= focus) {
      focusBlocks.push(focus);
      rem -= focus;
    } else if (rem < 10 && focusBlocks.length > 0) {
      const last = focusBlocks[focusBlocks.length - 1];
      if (last + rem <= 90) {
        focusBlocks[focusBlocks.length - 1] = last + rem;
      } else {
        const totalTail = last + rem;
        const first = Math.floor(totalTail / 2);
        focusBlocks[focusBlocks.length - 1] = first;
        focusBlocks.push(totalTail - first);
      }
      rem = 0;
    } else {
      focusBlocks.push(rem);
      rem = 0;
    }
  }

  return {
    goalMinutes: goal,
    focusMinutes: focus,
    breakMinutes: brk,
    focusBlocks,
    breakCount: Math.max(0, focusBlocks.length - 1),
    totalBreakMinutes: Math.max(0, focusBlocks.length - 1) * brk,
  };
}

function normalizeSetupMode(val) {
  if (val === 'together' || val === 'community') return 'community';
  if (val === 'private') return 'private';
  return 'solo';
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

const persisted = loadDraft();

// Setup wizard state
let setupGoalMins = Number(persisted?.setup?.goalMinutes || 60);
let setupFocusMins = Number(persisted?.setup?.focusMinutes || 25);
let setupBreakMins = Number(persisted?.setup?.breakMinutes || 5);
let setupActivity = persisted?.setup?.activityType === 'copy_notes' ? 'copy_notes' : 'study';
let setupSubjectId = persisted?.setup?.subjectId || '';
let setupRoomMode = normalizeSetupMode(persisted?.setup?.roomMode);
let setupTrack = persisted?.setup?.ambientTrack || 'rain';
let setupGoalNote = persisted?.setup?.goalNote || '';

// Private room creation/join form state
let privateSubTab = 'create'; // 'create' | 'join'
let privateTitle = '';
let privateMaxMembers = 6;
let joinCodeInput = '';
let lastHandledInviteParam = '';
let communityInfo = null;
let myServerRoom = null;
let roomInfoLoadedFor = '';
let roomBusy = false;

// Active session state
let session = persisted?.session || null;
let todos = Array.isArray(persisted?.todos) ? persisted.todos : [];
let tickTimerId = null;
let isConfirming = false;
let presenceHandle = null;
let currentPresenceRoomId = '';
let onlinePeers = [];
let summaryData = null;

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      setup: {
        goalMinutes: setupGoalMins,
        focusMinutes: setupFocusMins,
        breakMinutes: setupBreakMins,
        activityType: setupActivity,
        subjectId: setupSubjectId,
        roomMode: setupRoomMode,
        ambientTrack: setupTrack,
        goalNote: setupGoalNote,
      },
      session,
      todos,
    }));
  } catch {
    // ignore quota
  }
}

export function isStudyRoomActive() {
  return Boolean(session && !summaryData);
}

function getActiveRoomObj() {
  if (!session || session.roomMode === 'solo') return null;
  if (session.room && session.room.id) return session.room;
  return {
    id: 'community',
    code: 'PUBLIC',
    title: 'Phòng học cộng đồng',
    is_public: true,
    is_owner: false,
    max_members: 500,
  };
}

function stopTick() {
  if (tickTimerId) {
    clearInterval(tickTimerId);
    tickTimerId = null;
  }
}

function leavePresence() {
  if (presenceHandle) {
    presenceHandle.leave();
    presenceHandle = null;
  }
  currentPresenceRoomId = '';
  onlinePeers = [];
}

function buildPresencePayload() {
  const user = state.user;
  const sub = session?.subjectId ? getSubjectById(session.subjectId) : null;
  const room = getActiveRoomObj();
  return {
    user_id: user?.id || 'anon',
    display_name: getPublicDisplayName(user || { full_name: 'Học sinh' }),
    avatar_color: user?.avatar_color || '#4F46E5',
    grade_level: user?.grade_level || '',
    activity_type: session?.activityType || 'study',
    subject_name: session?.activityType === 'copy_notes' ? 'Chép bài trên lớp' : (sub?.name || 'Tự học'),
    phase: session?.awaitingConfirm ? 'confirm' : (session?.phase || 'focus'),
    block_idx: (session?.blockIndex || 0) + 1,
    block_total: session?.focusBlocks?.length || 1,
    focus_minutes: session?.focusBlocks?.[session?.blockIndex || 0] || 25,
    joined_at: session?.startedSessionAt || new Date().toISOString(),
    is_owner: Boolean(room?.owner_id && room.owner_id === user?.id),
    onRoomClosed: handleRemoteRoomClosed,
  };
}

async function handleRemoteRoomClosed(payload = {}) {
  if (!session || !session.room || session.room.is_public) return;
  const by = payload?.by ? ` (${payload.by})` : '';
  leaveVoice();
  leavePresence();
  stopTick();
  stopAmbient();
  session = null;
  myServerRoom = null;
  roomInfoLoadedFor = '';
  saveState();
  showToast(`Chủ phòng${by} đã đóng phòng riêng tư. Bạn đã được đưa về sảnh phòng học.`, 'info', 5200);
  if (state.route === 'study-room') triggerRender();
}

function syncPresenceConnection() {
  const room = getActiveRoomObj();
  if (!session || !room || !state.user) {
    leavePresence();
    return;
  }
  if (presenceHandle && currentPresenceRoomId !== room.id) {
    leavePresence();
  }
  if (!presenceHandle) {
    currentPresenceRoomId = room.id;
    presenceHandle = db.joinStudyRoomPresence(room.id, buildPresencePayload(), (list) => {
      onlinePeers = list;
      updatePeersDom();
    });
  } else {
    presenceHandle.update(buildPresencePayload());
  }
}

export function cleanupStudyRoom() {
  stopTick();
  stopAmbient();
  leaveVoice();
  leavePresence();
}

// Keep voice DOM updated without re-rendering the entire study room timer
onVoiceStateChange(() => {
  if (state.route !== 'study-room' || !session) return;
  updateVoiceDockDom();
  updatePeersDom();
});
onVoiceLimitReached((limit) => {
  showToast(`Kênh Voice đã đạt tối đa ${limit} người tham gia cùng lúc.`, 'warning', 4800);
});

function updateVoiceDockDom() {
  const wrap = document.getElementById('sr-voice-dock');
  if (!wrap) return;
  wrap.innerHTML = renderVoiceDockInner();
  bindVoiceDockButtons();
}

function updatePeersDom() {
  const box = document.getElementById('sr-peers-list');
  const cnt = document.getElementById('sr-peers-count');
  if (cnt) cnt.textContent = `${onlinePeers.length}`;
  if (box) box.innerHTML = renderPeersHtml();
}

function startCountdownTick() {
  stopTick();
  if (!session || !session.running || session.awaitingConfirm) return;
  tickTimerId = setInterval(() => {
    if (!session || !session.running || state.route !== 'study-room') {
      stopTick();
      return;
    }
    const rem = Math.max(0, Math.ceil((session.endAt - Date.now()) / 1000));
    session.remainingSeconds = rem;
    if (rem <= 0) {
      session.running = false;
      session.endAt = 0;
      if (session.phase === 'focus') {
        session.awaitingConfirm = true;
        playStudyChime('focus_done');
        showToast('Hết hiệp tập trung! Hãy bấm "Xác nhận xong hiệp" để ghi nhận giờ học & XP.', 'success', 5500);
        saveState();
        syncPresenceConnection();
        triggerRender();
      } else {
        playStudyChime('break_done');
        advanceToNextFocusBlock(false);
        showToast('Hết giờ nghỉ! Sẵn sàng bắt đầu hiệp tập trung tiếp theo chưa?', 'info', 4800);
      }
      return;
    }
    updateClockDom();
  }, 1000);
}

function updateClockDom() {
  if (!session) return;
  const totalSec = session.blockTotalSeconds || 1;
  const elapsedSec = Math.max(0, totalSec - session.remainingSeconds);
  const blockPct = Math.round((elapsedSec / totalSec) * 100);

  const timeEl = document.getElementById('sr-clock-time');
  if (timeEl) timeEl.textContent = formatDuration(session.remainingSeconds);

  const ringEl = document.getElementById('sr-clock-ring');
  if (ringEl) {
    const color = session.phase === 'break' ? 'var(--success)' : (session.awaitingConfirm ? 'var(--warning)' : 'var(--primary)');
    ringEl.innerHTML = renderProgressRing(blockPct, 240, 12, color, 'var(--border)', formatDuration(session.remainingSeconds));
  }

  const goalSec = (session.goalMinutes || 60) * 60;
  const doneSec = (session.completedFocusMinutes || 0) * 60;
  const curFocusSec = session.phase === 'focus' ? elapsedSec : 0;
  const overallPct = Math.min(100, Math.round(((doneSec + curFocusSec) / goalSec) * 100));
  const doneMinsDisplay = Math.min(session.goalMinutes, Math.floor((doneSec + curFocusSec) / 60));

  const bar = document.getElementById('sr-overall-fill');
  if (bar) bar.style.width = `${overallPct}%`;
  const txt = document.getElementById('sr-overall-text');
  if (txt) txt.textContent = `${doneMinsDisplay} / ${session.goalMinutes} phút (${overallPct}%)`;
}

function advanceToNextFocusBlock(autoStart = false) {
  if (!session) return;
  const nextIdx = session.blockIndex + 1;
  if (nextIdx >= session.focusBlocks.length) {
    finishEntireSession();
    return;
  }
  const mins = session.focusBlocks[nextIdx];
  session.phase = 'focus';
  session.blockIndex = nextIdx;
  session.blockTotalSeconds = mins * 60;
  session.remainingSeconds = mins * 60;
  session.serverSessionId = null;
  session.running = Boolean(autoStart);
  session.awaitingConfirm = false;
  session.endAt = autoStart ? Date.now() + mins * 60 * 1000 : 0;
  saveState();
  syncPresenceConnection();
  triggerRender();
  if (autoStart) startCountdownTick();
}

function finishEntireSession() {
  stopTick();
  const s = session;
  summaryData = {
    goalMinutes: s.goalMinutes,
    completedFocusMinutes: s.completedFocusMinutes,
    completedBlocks: s.completedBlocks,
    totalBlocks: s.focusBlocks.length,
    xpEarned: s.xpEarnedSession || 0,
    activityType: s.activityType,
    subjectId: s.subjectId,
    todosDone: todos.filter((t) => t.done).length,
    todosTotal: todos.length,
  };
  leaveVoice();
  leavePresence();
  session = null;
  saveState();
  triggerRender();
}

async function handleStartOrPause() {
  if (!session || session.awaitingConfirm) return;
  if (session.running) {
    stopTick();
    session.running = false;
    session.endAt = 0;
    saveState();
    syncPresenceConnection();
    triggerRender();
    return;
  }

  if (session.phase === 'focus' && !session.serverSessionId && state.user) {
    const mins = session.focusBlocks[session.blockIndex];
    try {
      const started = await db.startPomodoroSession(mins, {
        subject_id: session.subjectId,
        activity_type: session.activityType,
      });
      session.serverSessionId = started.session_id;
    } catch (err) {
      showToast(err.message || 'Không khởi tạo được phiên học trên server.', 'error');
      return;
    }
  }

  session.running = true;
  session.endAt = Date.now() + session.remainingSeconds * 1000;
  saveState();
  syncPresenceConnection();
  triggerRender();
  startCountdownTick();
}

async function handleConfirmCompletedBlock() {
  if (!session || !session.awaitingConfirm || isConfirming) return;
  isConfirming = true;
  const btn = document.getElementById('sr-confirm-block-btn');
  if (btn) btn.disabled = true;

  const mins = session.focusBlocks[session.blockIndex];
  const isCopy = session.activityType === 'copy_notes';
  try {
    const res = await db.completePomodoroSession(session.serverSessionId, mins, {
      subject_id: session.subjectId,
      activity_type: session.activityType,
    });
    const gainedXp = Number(res?.xp_awarded || 0);
    session.completedFocusMinutes = Number(session.completedFocusMinutes || 0) + mins;
    session.completedBlocks = Number(session.completedBlocks || 0) + 1;
    session.xpEarnedSession = Number(session.xpEarnedSession || 0) + gainedXp;
    session.serverSessionId = null;
    session.awaitingConfirm = false;

    const { invalidateLeaderboardCache } = await import('./leaderboard.js');
    invalidateLeaderboardCache();
    await refreshData();

    if (res?.shield_used) {
      showToast('🛡️ Đã tự động dùng 1 Khiên giữ chuỗi để bảo vệ streak!', 'info', 4800);
    }
    if (res?.daily_limit_reached) {
      showToast(`Đã ghi nhận +${mins} phút ${isCopy ? 'chép bài' : 'tự học'} (đạt trần 8 hiệp XP/ngày).`, 'info', 4500);
    } else {
      showToast(`Xác nhận xong hiệp ${mins}p! +${gainedXp} XP${isCopy ? ' (chép bài: 50% XP, 100% giờ)' : ''}.`, 'success', 4500);
    }

    if (session.blockIndex >= session.focusBlocks.length - 1) {
      finishEntireSession();
    } else {
      const bMins = session.breakMinutes || 5;
      session.phase = 'break';
      session.blockTotalSeconds = bMins * 60;
      session.remainingSeconds = bMins * 60;
      session.running = true;
      session.endAt = Date.now() + bMins * 60 * 1000;
      saveState();
      syncPresenceConnection();
      triggerRender();
      startCountdownTick();
    }
  } catch (err) {
    showToast(err.message || 'Không ghi nhận được hiệp học.', 'error', 4500);
  } finally {
    isConfirming = false;
    if (btn) btn.disabled = false;
  }
}

function buildLocalSession(roomObj = null) {
  const plan = buildStudyPlan(setupGoalMins, setupFocusMins, setupBreakMins);
  const firstMins = plan.focusBlocks[0];
  const modeVal = roomObj ? (roomObj.is_public ? 'community' : 'private') : 'solo';
  return {
    goalMinutes: plan.goalMinutes,
    focusMinutes: plan.focusMinutes,
    breakMinutes: plan.breakMinutes,
    focusBlocks: plan.focusBlocks,
    blockIndex: 0,
    completedBlocks: 0,
    completedFocusMinutes: 0,
    xpEarnedSession: 0,
    phase: 'focus',
    blockTotalSeconds: firstMins * 60,
    remainingSeconds: firstMins * 60,
    running: false,
    awaitingConfirm: false,
    endAt: 0,
    serverSessionId: null,
    activityType: setupActivity,
    subjectId: setupActivity === 'copy_notes' ? null : (setupSubjectId || state.subjects[0]?.id || null),
    roomMode: modeVal,
    room: roomObj,
    goalNote: setupGoalNote.trim(),
    startedSessionAt: new Date().toISOString(),
  };
}

async function fetchLobbyRoomInfo() {
  if (!state.user || roomInfoLoadedFor === state.user.id) return;
  roomInfoLoadedFor = state.user.id;
  try {
    const [comm, mine] = await Promise.all([
      db.getCommunityStudyRoomInfo(),
      db.getMyStudyRoom(),
    ]);
    communityInfo = comm || null;
    myServerRoom = mine?.room || null;
    if (state.route === 'study-room' && !session) {
      triggerRender();
    }
  } catch {
    // ignore transient error
  }
}

async function enterWithRoomFlow(kind, forceSwitch = false) {
  if (roomBusy) return;
  roomBusy = true;
  try {
    if (kind === 'solo') {
      // Single-room rule: leave server room when entering solo
      if (myServerRoom) {
        const ok = await confirmDialog({
          title: 'Rời phòng học hiện tại?',
          message: `Bạn đang tham gia "${myServerRoom.title}". Vào chế độ Cá nhân sẽ rời phòng cũ.`,
          confirmText: 'Chuyển sang Cá nhân',
        });
        if (!ok) return;
        await db.leaveStudyRoom();
        myServerRoom = null;
      }
      summaryData = null;
      session = buildLocalSession(null);
      saveState();
      if (setupTrack && setupTrack !== 'off') setAmbientTrack(setupTrack);
      triggerRender();
      return;
    }

    if (kind === 'community') {
      const res = await db.joinStudyRoomByCode('PUBLIC', forceSwitch);
      if (res?.needs_switch) {
        const ok = await confirmDialog({
          title: 'Chuyển phòng học?',
          message: `Mỗi tài khoản chỉ tham gia 1 phòng tại 1 thời điểm. Bạn muốn rời "${res.current_room_title}" để vào "${res.target_room_title}"?`,
          confirmText: 'Chuyển phòng',
        });
        if (ok) {
          roomBusy = false;
          return enterWithRoomFlow('community', true);
        }
        return;
      }
      if (!res?.ok) {
        showToast(res?.error || 'Không vào được phòng cộng đồng.', 'error');
        return;
      }
      myServerRoom = res.room;
      summaryData = null;
      session = buildLocalSession(res.room);
      saveState();
      if (setupTrack && setupTrack !== 'off') setAmbientTrack(setupTrack);
      syncPresenceConnection();
      triggerRender();
      return;
    }

    if (kind === 'private-create') {
      const cleanTitle = (privateTitle || '').trim();
      if (cleanTitle.length < 2) {
        showToast('Vui lòng đặt tên phòng riêng tư (tối thiểu 2 ký tự).', 'warning');
        return;
      }
      const res = await db.createPrivateStudyRoom({
        title: cleanTitle,
        subjectId: setupActivity === 'copy_notes' ? null : (setupSubjectId || null),
        maxMembers: privateMaxMembers,
        forceSwitch,
      });
      if (res?.needs_switch) {
        const ok = await confirmDialog({
          title: 'Chuyển sang phòng riêng tư mới?',
          message: `Mỗi tài khoản chỉ tham gia 1 phòng tại 1 thời điểm. Bạn muốn rời "${res.current_room_title}" để tạo và vào "${res.target_room_title}"?`,
          confirmText: 'Tạo & chuyển phòng',
        });
        if (ok) {
          roomBusy = false;
          return enterWithRoomFlow('private-create', true);
        }
        return;
      }
      if (!res?.ok) {
        showToast(res?.error || 'Không tạo được phòng riêng tư.', 'error');
        return;
      }
      myServerRoom = res.room;
      summaryData = null;
      session = buildLocalSession(res.room);
      saveState();
      if (setupTrack && setupTrack !== 'off') setAmbientTrack(setupTrack);
      syncPresenceConnection();
      showToast(`Đã tạo phòng "${res.room.title}" • Mã mời: ${res.room.code}`, 'success', 4800);
      triggerRender();
      return;
    }

    if (kind === 'private-join') {
      const cleanCode = (joinCodeInput || '').trim().replace(/^SR-/i, '').toUpperCase();
      if (!cleanCode) {
        showToast('Vui lòng nhập mã mời phòng học.', 'warning');
        return;
      }
      const res = await db.joinStudyRoomByCode(cleanCode, forceSwitch);
      if (res?.needs_switch) {
        const ok = await confirmDialog({
          title: 'Chuyển phòng học?',
          message: `Mỗi tài khoản chỉ tham gia 1 phòng tại 1 thời điểm. Bạn muốn rời "${res.current_room_title}" để vào "${res.target_room_title}"?`,
          confirmText: 'Chuyển phòng',
        });
        if (ok) {
          roomBusy = false;
          return enterWithRoomFlow('private-join', true);
        }
        return;
      }
      if (!res?.ok) {
        showToast(res?.error || 'Không vào được phòng riêng tư.', 'error', 4600);
        return;
      }
      myServerRoom = res.room;
      summaryData = null;
      session = buildLocalSession(res.room);
      if (window.location.hash.includes('/study-room/')) {
        window.history.replaceState({}, document.title, `${window.location.pathname}#/study-room`);
        state.routeParam = '';
      }
      saveState();
      if (setupTrack && setupTrack !== 'off') setAmbientTrack(setupTrack);
      syncPresenceConnection();
      showToast(`Đã tham gia "${res.room.title}"!`, 'success');
      triggerRender();
    }
  } catch (err) {
    showToast(err.message || 'Có lỗi khi xử lý phòng học.', 'error', 4500);
  } finally {
    roomBusy = false;
  }
}

function getInviteUrl(code) {
  const base = window.location.href.split('#')[0];
  return `${base}#/study-room/${encodeURIComponent(code)}`;
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(okMsg, 'success');
  }
}

function renderVoiceDockInner() {
  const room = getActiveRoomObj();
  if (!room) return '';
  const vs = getVoiceState();
  const inThisVoice = vs.active && vs.roomId === room.id;

  if (state.backendMode !== 'supabase') {
    return `
      <div class="sr-voice-header">
        <div class="flex items-center gap-2">
          ${icon('mic', 15, 'text-muted')}
          <span class="fw-700 text-sm">Voice Chat (không cam)</span>
        </div>
        <span class="badge badge-neutral">Cần Supabase</span>
      </div>
      <div class="text-xs text-muted">Voice chat hoạt động trực tuyến qua WebRTC khi kết nối Supabase.</div>
    `;
  }

  if (!inThisVoice) {
    return `
      <div class="sr-voice-header">
        <div class="flex items-center gap-2">
          ${icon('mic', 15, 'text-primary')}
          <span class="fw-700 text-sm">Voice Chat (không cam)</span>
        </div>
        <span class="badge badge-neutral">Tối đa ${MAX_VOICE_PEERS} người</span>
      </div>
      <div class="text-xs text-muted mb-2">
        Chỉ truyền âm thanh (không bật camera). Có nút Tắt/Bật mic, Điếc tiếng và đổi thiết bị micro ngay khi đang học.
      </div>
      <button type="button" class="btn btn-primary btn-sm w-full" id="sr-voice-join-btn" ${vs.connecting ? 'disabled' : ''}>
        ${icon('mic', 15)} ${vs.connecting ? 'Đang kết nối micro...' : 'Vào Voice (không cam)'}
      </button>
    `;
  }

  const voiceCount = vs.peers.length || 1;
  const micList = vs.devices.length ? vs.devices : [{ deviceId: '', label: 'Microphone mặc định' }];
  const meSpeaking = vs.speakingIds.has(String(state.user?.id || ''));

  return `
    <div class="sr-voice-header">
      <div class="flex items-center gap-2" style="min-width:0;">
        <span class="sr-voice-status-dot ${meSpeaking ? 'speaking' : ''}"></span>
        <span class="fw-800 text-xs text-success" style="letter-spacing:0.02em;">Voice đã kết nối</span>
        ${vs.relayEnabled
          ? `<span class="badge badge-success" style="font-size:9.5px;padding:1px 5px;" title="Đang bật TURN Relay (${escapeHtml(vs.relayProvider)}) — xuyên 4G/Wi-Fi trường">TURN</span>`
          : `<span class="badge badge-warning" style="font-size:9.5px;padding:1px 5px;" title="Chưa cấu hình TURN Secret trên Supabase — có thể bị chặn bởi 4G/Wi-Fi trường">STUN</span>`}
      </div>
      <span class="badge badge-success">${voiceCount}/${MAX_VOICE_PEERS}</span>
    </div>

    <div class="sr-voice-controls">
      <button type="button" class="sr-vbtn ${vs.muted ? 'danger' : 'active'}" id="sr-voice-mute-btn" title="${vs.muted ? 'Bật micro' : 'Tắt micro'}">
        ${icon(vs.muted ? 'micOff' : 'mic', 17)}
        <span>${vs.muted ? 'Mở mic' : 'Tắt mic'}</span>
      </button>
      <button type="button" class="sr-vbtn ${vs.deafened ? 'danger' : ''}" id="sr-voice-deafen-btn" title="${vs.deafened ? 'Bật lại âm thanh người khác' : 'Tắt toàn bộ tiếng (Deafen)'}">
        ${icon(vs.deafened ? 'headphonesOff' : 'headphones', 17)}
        <span>${vs.deafened ? 'Bỏ điếc' : 'Deafen'}</span>
      </button>
      <button type="button" class="sr-vbtn leave" id="sr-voice-leave-btn" title="Rời kênh Voice">
        ${icon('phoneOff', 17)}
        <span>Rời</span>
      </button>
    </div>

    <div class="sr-voice-device-row">
      <label class="text-xs text-muted fw-600" for="sr-mic-select">${icon('mic', 12)} Thiết bị Micro</label>
      <select id="sr-mic-select" class="input sr-mic-select">
        ${micList.map((d) => `
          <option value="${escapeHtml(d.deviceId)}" ${d.deviceId === vs.selectedDeviceId ? 'selected' : ''}>${escapeHtml(d.label)}</option>
        `).join('')}
      </select>
    </div>

    <div class="flex items-center gap-2 mt-2">
      <span class="text-xs text-muted" style="white-space:nowrap;">${icon(vs.deafened || vs.outputVolume === 0 ? 'volumeOff' : 'volume', 13)} Âm lượng bạn bè</span>
      <input type="range" min="0" max="1" step="0.05" value="${vs.outputVolume}" id="sr-voice-out-vol" class="sr-volume-slider" style="flex:1;width:auto;" />
    </div>
  `;
}

function bindVoiceDockButtons() {
  const room = getActiveRoomObj();
  if (!room) return;

  document.getElementById('sr-voice-join-btn')?.addEventListener('click', async () => {
    const vs = getVoiceState();
    if (vs.peers.length >= MAX_VOICE_PEERS) {
      showToast(`Kênh Voice đã đủ tối đa ${MAX_VOICE_PEERS} người.`, 'warning');
      return;
    }
    try {
      await joinVoice(room.id, {
        user_id: state.user.id,
        display_name: getPublicDisplayName(state.user),
        avatar_color: state.user.avatar_color || '#4F46E5',
        joined_at: new Date().toISOString(),
      });
      await listMicrophones();
      updateVoiceDockDom();
      showToast('Đã vào kênh Voice (chỉ âm thanh, không cam).', 'success');
    } catch (err) {
      showToast(err.message || 'Không vào được Voice.', 'error', 5200);
      updateVoiceDockDom();
    }
  });

  document.getElementById('sr-voice-mute-btn')?.addEventListener('click', () => {
    toggleMute();
  });

  document.getElementById('sr-voice-deafen-btn')?.addEventListener('click', () => {
    toggleDeafen();
  });

  document.getElementById('sr-voice-leave-btn')?.addEventListener('click', () => {
    leaveVoice();
    showToast('Đã rời kênh Voice.', 'info');
  });

  document.getElementById('sr-mic-select')?.addEventListener('change', async (e) => {
    const devId = e.target.value;
    try {
      await switchMicrophone(devId);
      showToast('Đã chuyển sang thiết bị micro mới!', 'success');
    } catch (err) {
      showToast(err.message || 'Không đổi được micro.', 'error', 4800);
      updateVoiceDockDom();
    }
  });

  document.getElementById('sr-voice-out-vol')?.addEventListener('input', (e) => {
    setOutputVolume(Number(e.target.value));
  });
}

function renderPeersHtml() {
  if (!onlinePeers.length) {
    return `<div class="text-xs text-muted" style="padding:10px 0;text-align:center;">
      ${state.backendMode === 'supabase' ? 'Hiện chỉ có mình bạn trong phòng — cứ yên tâm tập trung nhé!' : 'Chế độ Offline/Demo không đồng bộ danh sách trực tuyến.'}
    </div>`;
  }

  const vs = getVoiceState();
  const room = getActiveRoomObj();
  const voiceMap = new Map();
  if (vs.active && room && vs.roomId === room.id) {
    for (const vp of vs.peers) voiceMap.set(String(vp.user_id), vp);
  }

  return onlinePeers.map((p) => {
    const pid = String(p.user_id || '');
    const isMe = pid === String(state.user?.id || '');
    const vp = voiceMap.get(pid);
    const inVoice = Boolean(vp);
    const isSpeaking = inVoice && vs.speakingIds.has(pid) && !vp.muted && !vp.deafened;
    const cState = vs.connStates?.[pid];
    const statusTxt = p.phase === 'break' ? 'Đang nghỉ' : (p.phase === 'confirm' ? 'Chờ xác nhận' : `Hiệp ${p.block_idx || 1}/${p.block_total || 1}`);
    const ownerTag = Boolean(room?.owner_id && room.owner_id === pid);

    return `
      <div class="sr-peer-row ${isMe ? 'is-me' : ''} ${isSpeaking ? 'is-speaking' : ''}">
        <div class="sr-peer-avatar-wrap ${isSpeaking ? 'is-speaking' : ''}">
          <div class="avatar" style="width:34px;height:34px;font-size:12px;background:${escapeHtml(p.avatar_color || '#4F46E5')};">
            ${escapeHtml(getInitials(p.display_name || 'HS'))}
          </div>
          ${ownerTag ? `<span class="sr-owner-crown" title="Chủ phòng">${icon('crown', 10)}</span>` : ''}
        </div>
        <div style="min-width:0;flex:1;">
          <div class="fw-700 text-xs flex items-center gap-1" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.display_name || 'Học sinh')}</span>
            ${isMe ? '<span class="badge badge-primary" style="font-size:9.5px;padding:1px 5px;flex-shrink:0;">Bạn</span>' : ''}
          </div>
          <div class="text-xs text-muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(p.subject_name || 'Tự học')} • ${statusTxt}
          </div>
        </div>
        <div class="flex items-center gap-1" style="flex-shrink:0;">
          ${inVoice ? `
            ${vp.deafened
              ? `<span class="sr-vbadge muted" title="Đang tắt tiếng (Deafen)">${icon('headphonesOff', 12)}</span>`
              : vp.muted
                ? `<span class="sr-vbadge muted" title="Đã tắt mic">${icon('micOff', 12)}</span>`
                : `<span class="sr-vbadge ${isSpeaking ? 'speaking' : 'live'}" title="${isSpeaking ? 'Đang nói' : 'Mic đang bật'}">${icon('mic', 12)}</span>`}
            ${!isMe && cState === 'failed' ? `<span class="sr-conn-dot failed" title="Kết nối Voice yếu hoặc bị chặn NAT"></span>` : ''}
            ${!isMe && cState === 'connecting' ? `<span class="sr-conn-dot connecting" title="Đang kết nối Voice..."></span>` : ''}
          ` : ''}
          <span class="sr-live-dot ${p.phase === 'break' ? 'break' : ''}" title="${statusTxt}"></span>
        </div>
      </div>
    `;
  }).join('');
}

function renderSetupView() {
  if (!setupSubjectId && state.subjects.length) setupSubjectId = state.subjects[0].id;
  const plan = buildStudyPlan(setupGoalMins, setupFocusMins, setupBreakMins);
  const estXpPerMin = setupActivity === 'copy_notes' ? 0.55 : 1.1;
  const estXp = Math.round(plan.goalMinutes * estXpPerMin);
  const enterLabel = setupRoomMode === 'community'
    ? 'Vào phòng cộng đồng'
    : setupRoomMode === 'private'
      ? (privateSubTab === 'create' ? 'Tạo & vào phòng riêng tư' : 'Tham gia bằng mã mời')
      : 'Vào phòng tự học cá nhân';

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Phòng tự học</h1>
        <p class="page-subtitle">Pomodoro tùy chỉnh, âm thanh nền, phòng riêng tư mời bạn và Voice Chat (không cam).</p>
      </div>
      <div class="flex gap-2 items-center flex-wrap">
        <span class="badge badge-info">${icon('coffee', 13)} Tối thiểu 1 giờ</span>
        <span class="badge badge-success">${icon('mic', 13)} Voice Chat</span>
      </div>
    </div>

    ${myServerRoom ? `
      <div class="card-soft mb-4 sr-active-room-alert">
        <div class="flex items-center gap-2 flex-wrap" style="min-width:0;">
          <span class="badge ${myServerRoom.is_public ? 'badge-primary' : 'badge-warning'}">
            ${myServerRoom.is_public ? 'Cộng đồng' : 'Riêng tư'}
          </span>
          <span class="text-sm fw-700">Bạn đang ở trong phòng: ${escapeHtml(myServerRoom.title)}</span>
          ${!myServerRoom.is_public ? `<span class="badge badge-neutral">Mã: ${escapeHtml(myServerRoom.code)}</span>` : ''}
        </div>
        <div class="flex gap-2 flex-wrap">
          <button type="button" class="btn btn-primary btn-sm" id="sr-rejoin-room-btn">${icon('play', 14)} Vào lại phòng</button>
          <button type="button" class="btn btn-ghost btn-sm" id="sr-leave-server-room-btn">Rời phòng cũ</button>
        </div>
      </div>
    ` : ''}

    <div class="sr-setup-grid">
      <div class="card flex-col gap-4">
        <!-- Step 1: Total goal hours -->
        <div>
          <div class="field-label mb-2">1. Hôm nay bạn định học bao nhiêu tiếng? (tối thiểu 1 giờ)</div>
          <div class="filter-pills mb-2">
            ${GOAL_PRESETS.map((p) => `
              <button type="button" class="filter-pill ${setupGoalMins === p.minutes ? 'active' : ''}" data-sr-goal="${p.minutes}">${p.label}</button>
            `).join('')}
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <input id="sr-goal-input" class="input" type="number" min="60" max="360" step="15" value="${setupGoalMins}" style="width:120px;" />
            <span class="text-sm text-secondary">phút tập trung (${(setupGoalMins / 60).toFixed(1).replace(/\.0$/, '')} giờ) — <strong>không tính thời gian nghỉ</strong></span>
          </div>
        </div>

        <!-- Step 2: Custom Pomodoro focus / break -->
        <div class="grid grid-2" style="gap:14px;">
          <div class="card-soft" style="padding:12px 14px;">
            <div class="field-label mb-2">2a. Thời gian học mỗi hiệp (phút)</div>
            <div class="filter-pills mb-2">
              ${FOCUS_PRESETS.map((m) => `
                <button type="button" class="filter-pill ${setupFocusMins === m ? 'active' : ''}" data-sr-focus="${m}">${m}p</button>
              `).join('')}
            </div>
            <input id="sr-focus-input" class="input" type="number" min="15" max="90" value="${setupFocusMins}" />
          </div>
          <div class="card-soft" style="padding:12px 14px;">
            <div class="field-label mb-2">2b. Thời gian nghỉ mỗi hiệp (phút)</div>
            <div class="filter-pills mb-2">
              ${BREAK_PRESETS.map((m) => `
                <button type="button" class="filter-pill ${setupBreakMins === m ? 'active' : ''}" data-sr-break="${m}">${m}p</button>
              `).join('')}
            </div>
            <input id="sr-break-input" class="input" type="number" min="3" max="30" value="${setupBreakMins}" />
            <div class="text-xs text-muted mt-1">Giờ nghỉ không cộng vào giờ học &amp; XP.</div>
          </div>
        </div>

        <!-- Step 3: Subject or Copy class notes -->
        <div>
          <div class="field-label mb-2">3. Bạn đang học môn gì?</div>
          <div class="sr-subject-grid">
            <button type="button" class="sr-sub-chip sr-copy-chip ${setupActivity === 'copy_notes' ? 'active' : ''}" data-sr-copy="1">
              <span class="sr-sub-icon">${icon('pen', 16)}</span>
              <span class="flex-col" style="text-align:left;">
                <span class="fw-700 text-sm">Chép bài trên lớp</span>
                <span class="text-xs text-muted">100% giờ &amp; streak • 50% XP</span>
              </span>
            </button>
            ${state.subjects.map((s) => `
              <button type="button" class="sr-sub-chip ${setupActivity === 'study' && setupSubjectId === s.id ? 'active' : ''}" data-sr-subject="${escapeHtml(s.id)}">
                <span class="sr-sub-icon" style="background:${escapeHtml(s.color)}1E;color:${escapeHtml(s.color)};">${icon(s.icon || 'book', 16)}</span>
                <span class="fw-700 text-sm">${escapeHtml(s.name)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Step 4: Study Space (Solo / Community / Private) -->
        <div>
          <div class="field-label mb-2">4. Chọn không gian học (chỉ vào 1 phòng tại 1 thời điểm)</div>
          <div class="sr-space-grid">
            <button type="button" class="sr-space-card ${setupRoomMode === 'solo' ? 'active' : ''}" data-sr-mode="solo">
              <span class="sr-space-icon">${icon('user', 18)}</span>
              <div class="fw-700 text-sm">Cá nhân</div>
              <div class="text-xs text-muted">Tối giản tuyệt đối, không voice</div>
            </button>
            <button type="button" class="sr-space-card ${setupRoomMode === 'community' ? 'active' : ''}" data-sr-mode="community">
              <span class="sr-space-icon">${icon('users', 18)}</span>
              <div class="fw-700 text-sm flex items-center gap-1">
                Cộng đồng
                ${communityInfo?.member_count > 0 ? `<span class="badge badge-success" style="font-size:10px;padding:1px 5px;">${communityInfo.member_count}</span>` : ''}
              </div>
              <div class="text-xs text-muted">Học chung &amp; Voice chat mở</div>
            </button>
            <button type="button" class="sr-space-card ${setupRoomMode === 'private' ? 'active' : ''}" data-sr-mode="private">
              <span class="sr-space-icon">${icon('lock', 18)}</span>
              <div class="fw-700 text-sm">Riêng tư</div>
              <div class="text-xs text-muted">Tạo phòng &amp; mời bạn qua mã</div>
            </button>
          </div>

          ${setupRoomMode === 'private' ? `
            <div class="card-soft mt-3 sr-private-panel">
              <div class="tabs mb-3" style="display:grid;grid-template-columns:1fr 1fr;">
                <button type="button" class="tab-btn ${privateSubTab === 'create' ? 'active' : ''}" data-sr-ptab="create" style="justify-content:center;">
                  ${icon('plus', 14)} Tạo phòng mới
                </button>
                <button type="button" class="tab-btn ${privateSubTab === 'join' ? 'active' : ''}" data-sr-ptab="join" style="justify-content:center;">
                  ${icon('key', 14)} Nhập mã mời
                </button>
              </div>
              ${privateSubTab === 'create' ? `
                <div class="grid grid-2" style="gap:10px;">
                  <div class="field">
                    <label class="field-label" for="sr-private-title">Tên phòng học</label>
                    <input id="sr-private-title" class="input" maxlength="80" value="${escapeHtml(privateTitle)}" placeholder="VD: Nhóm ôn Lý 11 tối nay" />
                  </div>
                  <div class="field">
                    <label class="field-label" for="sr-private-max">Số bạn tối đa (2–12)</label>
                    <input id="sr-private-max" class="input" type="number" min="2" max="12" value="${privateMaxMembers}" />
                  </div>
                </div>
                <div class="text-xs text-muted mt-2">Sau khi tạo, bạn sẽ nhận mã mời 6 ký tự và link gửi nhanh cho bạn bè.</div>
              ` : `
                <div class="field">
                  <label class="field-label" for="sr-join-code">Mã phòng riêng tư (6 ký tự)</label>
                  <input id="sr-join-code" class="input" maxlength="12" value="${escapeHtml(joinCodeInput)}" placeholder="VD: K7M9P2" style="text-transform:uppercase;letter-spacing:0.12em;font-weight:800;" />
                </div>
                <div class="text-xs text-muted mt-2">Chỉ người có mã mới tham gia được. Mỗi tài khoản ở tối đa 1 phòng cùng lúc.</div>
              `}
            </div>
          ` : ''}
        </div>

        <!-- Step 5: Ambient audio -->
        <div>
          <div class="field-label mb-2">5. Âm thanh nền (tùy chọn)</div>
          <div class="filter-pills">
            ${AMBIENT_TRACKS.map((t) => `
              <button type="button" class="filter-pill ${setupTrack === t.id ? 'active' : ''}" data-sr-track="${t.id}" style="padding:5px 10px;font-size:12px;">
                ${t.emoji} ${t.label}
              </button>
            `).join('')}
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="sr-goal-note">Mục tiêu ngắn buổi học (tùy chọn)</label>
          <input id="sr-goal-note" class="input" maxlength="120" value="${escapeHtml(setupGoalNote)}" placeholder="Ví dụ: Chép xong bài 3 Sinh học & làm 10 câu ôn tập..." />
        </div>
      </div>

      <!-- Summary preview card -->
      <aside class="card flex-col gap-3" style="align-self:start;position:sticky;top:76px;">
        <div class="text-xs fw-800 text-primary" style="text-transform:uppercase;letter-spacing:0.06em;">Lộ trình buổi tự học</div>
        <div class="sr-plan-summary">
          <div class="fw-800" style="font-size:28px;line-height:1.1;">${plan.goalMinutes} <span class="text-sm text-muted fw-600">phút học</span></div>
          <div class="text-xs text-muted mt-1">+ ${plan.totalBreakMinutes} phút nghỉ (${plan.breakCount} lần nghỉ — không tính giờ/XP)</div>
        </div>

        <div class="sr-timeline-preview">
          ${plan.focusBlocks.map((m, idx) => `
            <div class="sr-tl-row">
              <span class="badge badge-primary">Hiệp ${idx + 1}</span>
              <span class="fw-700 text-sm">${m} phút tập trung</span>
              ${idx < plan.focusBlocks.length - 1 ? `<span class="text-xs text-muted" style="margin-left:auto;">→ nghỉ ${plan.breakMinutes}p</span>` : ''}
            </div>
          `).join('')}
        </div>

        <div class="card-soft text-xs text-secondary" style="padding:10px 12px;line-height:1.6;">
          <div><strong>Không gian:</strong> ${setupRoomMode === 'community' ? 'Phòng cộng đồng (có Voice)' : setupRoomMode === 'private' ? 'Phòng riêng tư (mã mời + Voice)' : 'Cá nhân (yên tĩnh)'}</div>
          <div><strong>Chế độ:</strong> ${setupActivity === 'copy_notes' ? 'Chép bài trên lớp (50% XP, 100% giờ & streak)' : `Học môn ${escapeHtml(getSubjectById(setupSubjectId)?.name || '—')} (100% XP & giờ)`}</div>
          <div><strong>Ước tính XP:</strong> ~${estXp} XP (trong trần 8 hiệp/ngày &amp; 2.000 XP/ngày)</div>
          <div><strong>Chống treo máy:</strong> Hết mỗi hiệp cần bấm xác nhận để lưu giờ &amp; XP.</div>
        </div>

        <button type="button" class="btn btn-primary btn-lg w-full" id="sr-enter-btn" ${roomBusy ? 'disabled' : ''}>
          ${icon('play', 17)} ${enterLabel}
        </button>
      </aside>
    </div>
  `;
}

function renderSummaryView() {
  const s = summaryData;
  const sub = s.subjectId ? getSubjectById(s.subjectId) : null;
  const actLabel = s.activityType === 'copy_notes' ? 'Chép bài trên lớp' : (sub?.name || 'Tự học');
  return `
    <div class="card sr-summary-card">
      <div style="font-size:48px;line-height:1;">🎉</div>
      <h1 class="page-title mt-2">Hoàn thành buổi tự học!</h1>
      <p class="page-subtitle">Tuyệt vời — bạn đã giữ trọn sự tập trung qua ${s.completedBlocks}/${s.totalBlocks} hiệp học.</p>

      <div class="grid grid-3 mt-4 mb-4" style="max-width:560px;width:100%;">
        <div class="card-soft">
          <div class="text-xs text-muted">Thời gian tập trung</div>
          <div class="fw-800 text-primary" style="font-size:24px;">${s.completedFocusMinutes}p</div>
        </div>
        <div class="card-soft">
          <div class="text-xs text-muted">Nội dung</div>
          <div class="fw-700 text-sm mt-1">${escapeHtml(actLabel)}</div>
        </div>
        <div class="card-soft">
          <div class="text-xs text-muted">XP nhận được</div>
          <div class="fw-800 text-success" style="font-size:24px;">+${s.xpEarned}</div>
        </div>
      </div>

      ${s.todosTotal > 0 ? `<div class="text-sm text-secondary mb-4">Checklist hoàn thành: <strong>${s.todosDone}/${s.todosTotal}</strong> việc.</div>` : ''}

      <div class="flex gap-2 flex-wrap justify-center">
        <button type="button" class="btn btn-primary" id="sr-new-session-btn">${icon('plus', 15)} Bắt đầu buổi mới</button>
        <button type="button" class="btn btn-secondary" id="sr-goto-progress-btn">${icon('chart', 15)} Xem thống kê theo môn</button>
        <button type="button" class="btn btn-ghost" id="sr-goto-dash-btn">Về Tổng quan</button>
      </div>
    </div>
  `;
}

function renderActiveRoom() {
  const s = session;
  const room = getActiveRoomObj();
  const isPrivate = Boolean(room && !room.is_public);
  const isOwner = Boolean(room && room.owner_id && room.owner_id === state.user?.id);
  const sub = s.subjectId ? getSubjectById(s.subjectId) : null;
  const actLabel = s.activityType === 'copy_notes' ? 'Chép bài trên lớp' : (sub?.name || 'Tự học');
  const totalSec = s.blockTotalSeconds || 1;
  const elapsedSec = Math.max(0, totalSec - s.remainingSeconds);
  const blockPct = Math.round((elapsedSec / totalSec) * 100);
  const goalSec = (s.goalMinutes || 60) * 60;
  const doneSec = (s.completedFocusMinutes || 0) * 60;
  const curFocusSec = s.phase === 'focus' ? elapsedSec : 0;
  const overallPct = Math.min(100, Math.round(((doneSec + curFocusSec) / goalSec) * 100));
  const doneMinsDisplay = Math.min(s.goalMinutes, Math.floor((doneSec + curFocusSec) / 60));
  const ringColor = s.phase === 'break' ? 'var(--success)' : (s.awaitingConfirm ? 'var(--warning)' : 'var(--primary)');
  const amb = getAmbientState();
  const isFull = Boolean(document.fullscreenElement);

  return `
    <div class="sr-room-wrap">
      <!-- Minimal distraction-free topbar -->
      <header class="sr-topbar">
        <div class="flex items-center gap-2 flex-wrap">
          <button type="button" class="btn btn-ghost btn-sm" id="sr-exit-btn">
            ${icon('arrowLeft', 15)} Rời phòng
          </button>
          ${room ? `
            <span class="badge ${isPrivate ? 'badge-warning' : 'badge-info'}">
              ${isPrivate ? `${icon('lock', 12)} ${escapeHtml(room.title)}` : `${icon('users', 12)} Cộng đồng`}
            </span>
          ` : ''}
          <span class="badge ${s.activityType === 'copy_notes' ? 'badge-warning' : 'badge-primary'}">
            ${s.activityType === 'copy_notes' ? '📝 Chép bài (50% XP)' : escapeHtml(actLabel)}
          </span>
          ${s.goalNote ? `<span class="text-xs text-muted hide-mobile">• ${escapeHtml(s.goalNote)}</span>` : ''}
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          ${isPrivate && isOwner ? `
            <button type="button" class="btn btn-danger btn-sm" id="sr-close-private-btn">
              ${icon('trash', 14)} Đóng phòng
            </button>
          ` : ''}
          <button type="button" class="btn-icon" id="sr-fullscreen-btn" title="${isFull ? 'Thoát toàn màn hình' : 'Toàn màn hình'}">
            ${icon(isFull ? 'minimize' : 'maximize', 17)}
          </button>
        </div>
      </header>

      ${isPrivate ? `
        <section class="sr-invite-banner">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs fw-700 text-muted">MÃ MỜI PHÒNG RIÊNG TƯ</span>
            <span class="sr-invite-code">${escapeHtml(room.code)}</span>
            <span class="badge badge-neutral">Tối đa ${room.max_members || 8} người</span>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" class="btn btn-secondary btn-sm" id="sr-copy-code-btn">${icon('copy', 13)} Sao chép mã</button>
            <button type="button" class="btn btn-primary btn-sm" id="sr-copy-link-btn">${icon('share', 13)} Sao chép link mời</button>
          </div>
        </section>
      ` : ''}

      <!-- Overall Goal Progress Strip -->
      <section class="sr-progress-banner">
        <div class="flex items-center justify-between gap-2 flex-wrap mb-2">
          <span class="fw-700 text-sm">Tiến độ mục tiêu giờ học (không tính giờ nghỉ)</span>
          <span class="fw-800 text-sm text-primary" id="sr-overall-text">${doneMinsDisplay} / ${s.goalMinutes} phút (${overallPct}%)</span>
        </div>
        <div class="progress-track" style="height:10px;">
          <div class="progress-fill" id="sr-overall-fill" style="width:${overallPct}%;"></div>
        </div>
        <div class="sr-segments-row mt-2">
          ${s.focusBlocks.map((m, i) => {
            const st = i < s.completedBlocks ? 'done' : (i === s.blockIndex && s.phase === 'focus' ? 'active' : '');
            return `<div class="sr-segment ${st}" title="Hiệp ${i + 1}: ${m} phút">H${i + 1} • ${m}p</div>`;
          }).join('')}
        </div>
      </section>

      <div class="sr-main-grid">
        <!-- Center Focus Timer -->
        <section class="card sr-timer-stage ${s.phase === 'break' ? 'is-break' : ''} ${s.awaitingConfirm ? 'is-confirm' : ''}">
          <div class="badge ${s.awaitingConfirm ? 'badge-warning' : s.phase === 'break' ? 'badge-success' : 'badge-primary'}" style="font-size:12.5px;padding:5px 14px;">
            ${s.awaitingConfirm
              ? `Xong hiệp ${s.blockIndex + 1}/${s.focusBlocks.length} • Chờ xác nhận`
              : s.phase === 'break'
                ? `Nghỉ giải lao (${s.breakMinutes}p) • Không tính giờ & XP`
                : `Hiệp ${s.blockIndex + 1}/${s.focusBlocks.length} • Tập trung (${s.focusBlocks[s.blockIndex]}p)`}
          </div>

          <div class="sr-clock-ring" id="sr-clock-ring">
            ${renderProgressRing(blockPct, 240, 12, ringColor, 'var(--border)', formatDuration(s.remainingSeconds))}
          </div>

          ${s.awaitingConfirm ? `
            <div class="card-soft mb-3" style="max-width:440px;background:var(--warning-soft);border:1px solid var(--warning-border);text-align:center;">
              <div class="fw-700 text-sm mb-1">Chống treo máy: Xác nhận bạn đã hoàn thành hiệp này</div>
              <div class="text-xs text-secondary">Bấm nút bên dưới để lưu <strong>+${s.focusBlocks[s.blockIndex]} phút</strong>${s.activityType === 'copy_notes' ? ' (+50% XP)' : ' (+XP)'} và chuyển sang giờ nghỉ.</div>
            </div>
            <button type="button" class="btn btn-primary btn-lg" id="sr-confirm-block-btn">
              ${icon('checkCircle', 18)} Xác nhận xong hiệp (${s.focusBlocks[s.blockIndex]}p)
            </button>
          ` : s.phase === 'break' ? `
            <div class="flex gap-2 flex-wrap justify-center">
              <button type="button" class="btn ${s.running ? 'btn-secondary' : 'btn-primary'} btn-lg" id="sr-toggle-btn">
                ${icon(s.running ? 'pause' : 'play', 17)} ${s.running ? 'Tạm dừng nghỉ' : 'Tiếp tục nghỉ'}
              </button>
              <button type="button" class="btn btn-primary btn-lg" id="sr-skip-break-btn">
                ${icon('arrowRight', 17)} Vào hiệp tiếp theo
              </button>
            </div>
          ` : `
            <div class="flex gap-2 flex-wrap justify-center">
              <button type="button" class="btn ${s.running ? 'btn-secondary' : 'btn-primary'} btn-lg" id="sr-toggle-btn">
                ${icon(s.running ? 'pause' : 'play', 17)} ${s.running ? 'Tạm dừng' : (s.remainingSeconds < s.blockTotalSeconds ? 'Tiếp tục' : 'Bắt đầu hiệp')}
              </button>
              <button type="button" class="btn btn-ghost btn-lg" id="sr-reset-block-btn" title="Đặt lại hiệp hiện tại">
                ${icon('refresh', 17)}
              </button>
            </div>
          `}

          <!-- Ambient Audio Bar -->
          <div class="sr-ambient-bar">
            <div class="flex items-center gap-1 flex-wrap justify-center">
              ${AMBIENT_TRACKS.map((t) => `
                <button type="button" class="filter-pill ${amb.track === t.id ? 'active' : ''}" data-sr-amb="${t.id}" style="padding:5px 10px;font-size:12px;">
                  ${t.emoji} ${t.label}
                </button>
              `).join('')}
            </div>
            <div class="flex items-center gap-2" style="min-width:140px;">
              <span class="text-muted">${icon(amb.track === 'off' || amb.volume === 0 ? 'volumeOff' : 'volume', 15)}</span>
              <input type="range" min="0" max="1" step="0.05" value="${amb.volume}" id="sr-volume-slider" class="sr-volume-slider" aria-label="Âm lượng âm nền" />
            </div>
          </div>
        </section>

        <!-- Side Panel: Voice Dock + Peers + Checklist -->
        <aside class="flex-col gap-3">
          ${room ? `
            <div class="card sr-voice-dock" id="sr-voice-dock">
              ${renderVoiceDockInner()}
            </div>

            <div class="card">
              <div class="flex items-center justify-between mb-2">
                <h3 class="section-title" style="font-size:14.5px;">${icon('users', 15)} ${isPrivate ? 'Thành viên phòng' : 'Đang cùng tự học'}</h3>
                <span class="badge badge-success" id="sr-peers-count">${onlinePeers.length}</span>
              </div>
              <div class="flex-col gap-2" id="sr-peers-list">
                ${renderPeersHtml()}
              </div>
              <div class="text-xs text-muted mt-2">
                Vòng sáng xanh quanh avatar hiện khi bạn hoặc bạn bè đang nói. Không lộ email cá nhân.
              </div>
            </div>
          ` : ''}

          <div class="card">
            <div class="flex items-center justify-between mb-2">
              <h3 class="section-title" style="font-size:14.5px;">Checklist buổi học</h3>
              <span class="badge badge-neutral">${todos.filter((t) => t.done).length}/${todos.length}</span>
            </div>
            <form id="sr-todo-form" class="flex gap-2 mb-2">
              <input class="input" id="sr-todo-input" placeholder="Thêm việc cần làm..." maxlength="100" style="padding:8px 10px;font-size:13px;" />
              <button type="submit" class="btn btn-primary btn-sm">${icon('plus', 15)}</button>
            </form>
            <div class="flex-col gap-1" id="sr-todo-list">
              ${todos.length === 0 ? `<p class="text-xs text-muted" style="margin:6px 0;">Chưa có việc nào. Thêm mục tiêu nhỏ để tập trung hơn!</p>` : todos.map((t) => `
                <div class="sr-todo-row ${t.done ? 'done' : ''}">
                  <label class="flex items-center gap-2" style="flex:1;min-width:0;cursor:pointer;">
                    <input type="checkbox" data-sr-todo-toggle="${escapeHtml(t.id)}" ${t.done ? 'checked' : ''} />
                    <span class="text-sm">${escapeHtml(t.text)}</span>
                  </label>
                  <button type="button" class="btn-icon" data-sr-todo-del="${escapeHtml(t.id)}" title="Xóa" style="width:26px;height:26px;">${icon('x', 13)}</button>
                </div>
              `).join('')}
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;
}

export function renderStudyRoomView() {
  if (summaryData) return renderSummaryView();
  if (session) return renderActiveRoom();
  return renderSetupView();
}

export function bindStudyRoomEvents() {
  if (summaryData) {
    document.getElementById('sr-new-session-btn')?.addEventListener('click', () => {
      summaryData = null;
      triggerRender();
    });
    document.getElementById('sr-goto-progress-btn')?.addEventListener('click', () => {
      summaryData = null;
      navigate('progress');
    });
    document.getElementById('sr-goto-dash-btn')?.addEventListener('click', () => {
      summaryData = null;
      navigate('dashboard');
    });
    return;
  }

  // Handle deep-link invite code `#/study-room/<CODE>`
  const inviteParam = (state.routeParam || '').trim().toUpperCase();
  if (inviteParam && inviteParam !== lastHandledInviteParam) {
    lastHandledInviteParam = inviteParam;
    joinCodeInput = inviteParam;
    setupRoomMode = 'private';
    privateSubTab = 'join';
    if (!session) {
      saveState();
      triggerRender();
      return;
    }
    showToast(`Bạn nhận được mã mời "${inviteParam}". Hãy rời phòng hiện tại nếu muốn chuyển sang phòng đó.`, 'info', 5200);
  }

  if (!session) {
    fetchLobbyRoomInfo();

    document.getElementById('sr-rejoin-room-btn')?.addEventListener('click', () => {
      if (!myServerRoom) return;
      summaryData = null;
      session = buildLocalSession(myServerRoom);
      saveState();
      if (setupTrack && setupTrack !== 'off') setAmbientTrack(setupTrack);
      syncPresenceConnection();
      triggerRender();
    });

    document.getElementById('sr-leave-server-room-btn')?.addEventListener('click', async () => {
      try {
        await db.leaveStudyRoom();
        myServerRoom = null;
        showToast('Đã rời phòng học cũ.', 'info');
        triggerRender();
      } catch (err) {
        showToast(err.message || 'Không rời được phòng cũ.', 'error');
      }
    });

    document.querySelectorAll('[data-sr-goal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupGoalMins = Number(btn.dataset.srGoal) || 60;
        saveState();
        triggerRender();
      });
    });
    document.getElementById('sr-goal-input')?.addEventListener('change', (e) => {
      setupGoalMins = Math.min(360, Math.max(60, Math.round(Number(e.target.value) || 60)));
      saveState();
      triggerRender();
    });
    document.querySelectorAll('[data-sr-focus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupFocusMins = Number(btn.dataset.srFocus) || 25;
        saveState();
        triggerRender();
      });
    });
    document.getElementById('sr-focus-input')?.addEventListener('change', (e) => {
      setupFocusMins = Math.min(90, Math.max(15, Math.round(Number(e.target.value) || 25)));
      saveState();
      triggerRender();
    });
    document.querySelectorAll('[data-sr-break]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupBreakMins = Number(btn.dataset.srBreak) || 5;
        saveState();
        triggerRender();
      });
    });
    document.getElementById('sr-break-input')?.addEventListener('change', (e) => {
      setupBreakMins = Math.min(30, Math.max(3, Math.round(Number(e.target.value) || 5)));
      saveState();
      triggerRender();
    });
    document.querySelectorAll('[data-sr-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupActivity = 'copy_notes';
        saveState();
        triggerRender();
      });
    });
    document.querySelectorAll('[data-sr-subject]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupActivity = 'study';
        setupSubjectId = btn.dataset.srSubject;
        saveState();
        triggerRender();
      });
    });
    document.querySelectorAll('[data-sr-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupRoomMode = normalizeSetupMode(btn.dataset.srMode);
        saveState();
        triggerRender();
      });
    });
    document.querySelectorAll('[data-sr-ptab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        privateSubTab = btn.dataset.srPtab === 'join' ? 'join' : 'create';
        triggerRender();
      });
    });
    document.getElementById('sr-private-title')?.addEventListener('input', (e) => {
      privateTitle = e.target.value;
    });
    document.getElementById('sr-private-max')?.addEventListener('change', (e) => {
      privateMaxMembers = Math.min(12, Math.max(2, Math.round(Number(e.target.value) || 6)));
    });
    document.getElementById('sr-join-code')?.addEventListener('input', (e) => {
      joinCodeInput = e.target.value.toUpperCase();
    });
    document.querySelectorAll('[data-sr-track]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setupTrack = btn.dataset.srTrack;
        saveState();
        triggerRender();
      });
    });
    document.getElementById('sr-goal-note')?.addEventListener('input', (e) => {
      setupGoalNote = e.target.value;
      saveState();
    });
    document.getElementById('sr-enter-btn')?.addEventListener('click', () => {
      if (setupRoomMode === 'community') enterWithRoomFlow('community');
      else if (setupRoomMode === 'private') enterWithRoomFlow(privateSubTab === 'join' ? 'private-join' : 'private-create');
      else enterWithRoomFlow('solo');
    });
    return;
  }

  // Active Study Room bindings
  if (session.running && session.endAt > 0) {
    const rem = Math.max(0, Math.ceil((session.endAt - Date.now()) / 1000));
    session.remainingSeconds = rem;
    if (rem <= 0 && session.phase === 'focus') {
      session.running = false;
      session.awaitingConfirm = true;
      session.endAt = 0;
      saveState();
    } else if (rem <= 0 && session.phase === 'break') {
      advanceToNextFocusBlock(false);
      return;
    } else {
      startCountdownTick();
    }
  }
  syncPresenceConnection();
  bindVoiceDockButtons();

  const room = getActiveRoomObj();
  if (room && !room.is_public) {
    document.getElementById('sr-copy-code-btn')?.addEventListener('click', () => {
      copyText(room.code, `Đã sao chép mã phòng: ${room.code}`);
    });
    document.getElementById('sr-copy-link-btn')?.addEventListener('click', () => {
      copyText(getInviteUrl(room.code), 'Đã sao chép link mời bạn bè!');
    });
    document.getElementById('sr-close-private-btn')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Đóng phòng riêng tư này?',
        message: 'Tất cả thành viên đang trong phòng sẽ rời phòng & ngắt Voice.',
        confirmText: 'Đóng phòng',
        danger: true,
      });
      if (!ok) return;
      try {
        if (presenceHandle) {
          await presenceHandle.broadcastClosed(getPublicDisplayName(state.user));
        }
        const res = await db.closePrivateStudyRoom(room.id);
        if (!res?.ok) {
          showToast(res?.error || 'Không đóng được phòng.', 'error');
          return;
        }
        stopTick();
        stopAmbient();
        leaveVoice();
        leavePresence();
        if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
        session = null;
        myServerRoom = null;
        roomInfoLoadedFor = '';
        saveState();
        showToast('Đã đóng phòng riêng tư.', 'info');
        triggerRender();
      } catch (err) {
        showToast(err.message || 'Lỗi đóng phòng.', 'error');
      }
    });
  }

  document.getElementById('sr-toggle-btn')?.addEventListener('click', handleStartOrPause);
  document.getElementById('sr-confirm-block-btn')?.addEventListener('click', handleConfirmCompletedBlock);
  document.getElementById('sr-skip-break-btn')?.addEventListener('click', () => advanceToNextFocusBlock(false));

  document.getElementById('sr-reset-block-btn')?.addEventListener('click', async () => {
    const elapsed = session.blockTotalSeconds - session.remainingSeconds;
    if (elapsed > 120) {
      const ok = await confirmDialog({
        title: 'Đặt lại hiệp này?',
        message: 'Thời gian đã chạy trong hiệp hiện tại sẽ quay về từ đầu.',
        confirmText: 'Đặt lại',
        danger: true,
      });
      if (!ok) return;
    }
    stopTick();
    session.running = false;
    session.endAt = 0;
    session.serverSessionId = null;
    session.remainingSeconds = session.blockTotalSeconds;
    saveState();
    triggerRender();
  });

  document.getElementById('sr-exit-btn')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Rời phòng tự học?',
      message: session.completedBlocks > 0
        ? `Bạn đã hoàn thành ${session.completedBlocks} hiệp (${session.completedFocusMinutes} phút đã lưu). Hiệp đang chạy chưa xong sẽ hủy${isVoiceActiveInRoom(room?.id) ? ' và ngắt Voice' : ''}.`
        : `Phiên đang chạy chưa hoàn thành hiệp nào nên sẽ không được cộng giờ/XP${room ? ' và sẽ rời khỏi phòng hiện tại' : ''}.`,
      confirmText: 'Rời phòng',
    });
    if (!ok) return;
    stopTick();
    stopAmbient();
    leaveVoice();
    leavePresence();
    if (room) {
      try {
        await db.leaveStudyRoom();
      } catch {
        // ignore
      }
    }
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    session = null;
    myServerRoom = null;
    roomInfoLoadedFor = '';
    saveState();
    triggerRender();
  });

  document.getElementById('sr-fullscreen-btn')?.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {
        showToast('Trình duyệt không hỗ trợ chế độ toàn màn hình.', 'info');
      });
    }
  });

  document.querySelectorAll('[data-sr-amb]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.srAmb;
      setAmbientTrack(t);
      setupTrack = t;
      saveState();
      document.querySelectorAll('[data-sr-amb]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.getElementById('sr-volume-slider')?.addEventListener('input', (e) => {
    setAmbientVolume(Number(e.target.value));
  });

  document.getElementById('sr-todo-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('sr-todo-input');
    const txt = inp?.value.trim();
    if (!txt) return;
    todos.push({ id: uid('td'), text: txt.slice(0, 100), done: false });
    saveState();
    triggerRender();
  });
  document.querySelectorAll('[data-sr-todo-toggle]').forEach((chk) => {
    chk.addEventListener('change', () => {
      const hit = todos.find((t) => t.id === chk.dataset.srTodoToggle);
      if (hit) hit.done = chk.checked;
      saveState();
      triggerRender();
    });
  });
  document.querySelectorAll('[data-sr-todo-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      todos = todos.filter((t) => t.id !== btn.dataset.srTodoDel);
      saveState();
      triggerRender();
    });
  });
}
