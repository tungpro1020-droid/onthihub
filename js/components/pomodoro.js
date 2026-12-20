/**
 * Floating Pomodoro Focus Timer with Web Audio chime & study session logging
 */
import * as db from '../db.js';
import { icon } from '../icons.js';
import { state, refreshData } from '../store.js';
import { showToast } from '../toast.js';
import { formatDuration } from '../utils.js';

const PRESETS = [
  { id: 'focus25', label: 'Tập trung 25p', minutes: 25, kind: 'focus' },
  { id: 'focus50', label: 'Chuyên sâu 50p', minutes: 50, kind: 'focus' },
  { id: 'break5', label: 'Nghỉ ngắn 5p', minutes: 5, kind: 'break' },
];

const pomo = {
  open: false,
  running: false,
  presetId: 'focus25',
  totalSeconds: 25 * 60,
  remainingSeconds: 25 * 60,
  timerId: null,
};

function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.14);
      osc.stop(ctx.currentTime + i * 0.14 + 0.46);
    });
  } catch {
    // ignore audio block
  }
}

export function isPomodoroRunning() {
  return pomo.running;
}

export function getPomodoroLabel() {
  return formatDuration(pomo.remainingSeconds);
}

export function togglePomodoroPanel() {
  pomo.open = !pomo.open;
  renderPomodoro();
}

function updateTopbarPill() {
  const pill = document.getElementById('topbar-pomo-pill');
  if (!pill) return;
  pill.classList.toggle('running', pomo.running);
  const labelEl = pill.querySelector('.pomo-pill-text');
  if (labelEl) {
    labelEl.textContent = pomo.running ? formatDuration(pomo.remainingSeconds) : 'Pomodoro';
  }
}

function stopTimer() {
  if (pomo.timerId) {
    clearInterval(pomo.timerId);
    pomo.timerId = null;
  }
  pomo.running = false;
}

async function onComplete() {
  stopTimer();
  playChime();
  const preset = PRESETS.find((p) => p.id === pomo.presetId) || PRESETS[0];
  if (preset.kind === 'focus' && state.user) {
    const updated = await db.recordStudyActivity(state.user, { kind: 'pomodoro', minutes_spent: preset.minutes });
    if (updated?._shieldUsed) {
      showToast('🛡️ Đã tự động dùng 1 Khiên giữ chuỗi để bảo vệ streak của bạn!', 'info', 5200);
    }
    const { invalidateLeaderboardCache } = await import('../views/leaderboard.js');
    invalidateLeaderboardCache();
    await refreshData();
    const xpGain = Math.max(10, Math.round(preset.minutes * 1.1));
    showToast(`Hoàn thành ${preset.minutes} phút tập trung! Nhận +${xpGain} XP.`, 'success', 5000);
  } else {
    showToast('Hết giờ nghỉ! Sẵn sàng quay lại ôn tập chưa?', 'info', 4500);
  }
  pomo.remainingSeconds = pomo.totalSeconds;
  renderPomodoro();
  updateTopbarPill();
}

export function renderPomodoro() {
  const root = document.getElementById('pomodoro-root');
  if (!root) return;

  if (!pomo.open) {
    root.innerHTML = '';
    return;
  }

  const preset = PRESETS.find((p) => p.id === pomo.presetId) || PRESETS[0];
  const progressPct = Math.round(((pomo.totalSeconds - pomo.remainingSeconds) / pomo.totalSeconds) * 100);

  root.innerHTML = `
    <div class="pomodoro-panel">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2 fw-700" style="font-size:14px;">
          ${icon('timer', 17, 'text-primary')}
          <span>Đồng hồ Pomodoro</span>
        </div>
        <button class="btn-icon" data-pomo-close aria-label="Thu gọn">${icon('x', 16)}</button>
      </div>

      <div class="flex gap-1 mt-3" style="flex-wrap:wrap;">
        ${PRESETS.map((p) => `
          <button class="filter-pill ${p.id === pomo.presetId ? 'active' : ''}" data-pomo-preset="${p.id}" style="padding:4px 9px;font-size:11.5px;">
            ${p.label}
          </button>
        `).join('')}
      </div>

      <div class="pomodoro-time">${formatDuration(pomo.remainingSeconds)}</div>
      <div class="progress-track mb-3">
        <div class="progress-fill" style="width:${progressPct}%;${preset.kind === 'break' ? 'background:var(--success);' : ''}"></div>
      </div>

      <div class="flex gap-2">
        <button class="btn ${pomo.running ? 'btn-secondary' : 'btn-primary'} w-full" data-pomo-toggle>
          ${pomo.running ? 'Tạm dừng' : 'Bắt đầu'}
        </button>
        <button class="btn btn-secondary" data-pomo-reset title="Đặt lại">${icon('refresh', 16)}</button>
      </div>
      <p class="text-xs text-muted mt-2" style="margin-bottom:0;text-align:center;">
        ${preset.kind === 'focus' ? 'Hết phiên sẽ tự động cộng phút học vào tiến độ.' : 'Thư giãn mắt và uống một ngụm nước.'}
      </p>
    </div>
  `;

  root.querySelector('[data-pomo-close]')?.addEventListener('click', () => {
    pomo.open = false;
    renderPomodoro();
  });

  root.querySelectorAll('[data-pomo-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopTimer();
      const chosen = PRESETS.find((p) => p.id === btn.dataset.pomoPreset);
      if (chosen) {
        pomo.presetId = chosen.id;
        pomo.totalSeconds = chosen.minutes * 60;
        pomo.remainingSeconds = chosen.minutes * 60;
      }
      renderPomodoro();
      updateTopbarPill();
    });
  });

  root.querySelector('[data-pomo-reset]')?.addEventListener('click', () => {
    stopTimer();
    pomo.remainingSeconds = pomo.totalSeconds;
    renderPomodoro();
    updateTopbarPill();
  });

  root.querySelector('[data-pomo-toggle]')?.addEventListener('click', () => {
    if (pomo.running) {
      stopTimer();
    } else {
      pomo.running = true;
      pomo.timerId = setInterval(() => {
        pomo.remainingSeconds -= 1;
        if (pomo.remainingSeconds <= 0) {
          onComplete();
          return;
        }
        const timeEl = root.querySelector('.pomodoro-time');
        if (timeEl) timeEl.textContent = formatDuration(pomo.remainingSeconds);
        const fillEl = root.querySelector('.progress-fill');
        if (fillEl) {
          fillEl.style.width = `${Math.round(((pomo.totalSeconds - pomo.remainingSeconds) / pomo.totalSeconds) * 100)}%`;
        }
        updateTopbarPill();
      }, 1000);
    }
    renderPomodoro();
    updateTopbarPill();
  });
}
