/**
 * Seasonal Atmosphere module for ÔnThiHub
 * - Manages gentle snowfall (Noel), peach/apricot blossom petals (Tết), & drifting orbs (Aurora)
 * - Renders floating subject symbols & animated Aurora orbs on Auth page
 * - Renders compact Season Switcher popover (Noel / Tết / Aurora / Classic)
 */
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { setMotion, setSeason, state } from '../store.js';
import { pointer } from './interactions.js';

export const SEASON_OPTIONS = [
  { id: 'noel', emoji: '🎄', label: 'Noel ấm áp', desc: 'Tuyết rơi nhẹ, đỏ – xanh thông – vàng kim' },
  { id: 'tet', emoji: '🌸', label: 'Mùa Xuân · Tết', desc: 'Hoa đào – mai vàng rơi nhẹ, đỏ son ấm áp' },
  { id: 'aurora', emoji: '✨', label: 'Đa sắc Aurora', desc: 'Gradient trôi chậm & biểu tượng bay' },
  { id: 'classic', emoji: '📘', label: 'Tối giản', desc: 'Giao diện học thuật tập trung cao' },
];

export const TET_BLOSSOM_SVG = `
  <svg class="tet-blossom" viewBox="0 0 32 32" aria-hidden="true">
    <g transform="translate(16 16)">
      <ellipse cx="0" cy="-7.2" rx="4.2" ry="6.2" fill="#FDA4AF" transform="rotate(0)"/>
      <ellipse cx="0" cy="-7.2" rx="4.2" ry="6.2" fill="#FB7185" transform="rotate(72)"/>
      <ellipse cx="0" cy="-7.2" rx="4.2" ry="6.2" fill="#FDA4AF" transform="rotate(144)"/>
      <ellipse cx="0" cy="-7.2" rx="4.2" ry="6.2" fill="#FB7185" transform="rotate(216)"/>
      <ellipse cx="0" cy="-7.2" rx="4.2" ry="6.2" fill="#FDA4AF" transform="rotate(288)"/>
      <circle cx="0" cy="0" r="3.4" fill="#FBBF24"/>
      <circle cx="0" cy="0" r="1.4" fill="#B45309"/>
    </g>
  </svg>
`;

export const SANTA_HAT_SVG = `
  <svg class="santa-hat" viewBox="0 0 36 32" aria-hidden="true">
    <path d="M4 22 C8 8, 22 4, 30 14 L26 17 C21 12, 13 13, 9 22 Z" fill="#E11D48"/>
    <path d="M27 11 C31 11, 33 14, 32 18 L28 16 Z" fill="#BE123C"/>
    <circle cx="31" cy="18" r="3.6" fill="#FFFFFF"/>
    <rect x="2" y="20" width="22" height="5.5" rx="2.75" fill="#FFFFFF"/>
  </svg>
`;

export function renderTopbarLights() {
  const bulbs = ['b1', 'b2', 'b3', 'b4'];
  const items = Array.from({ length: 18 }, (_, i) => `<span class="fairy-bulb ${bulbs[i % 4]}"></span>`).join('');
  return `<div class="topbar-lights" aria-hidden="true">${items}</div>`;
}

// Carefully placed in wide open sky zones (top, bottom, seam, far-right) so formulas look rich & never touch text/card edges
const LATEX_FLOATS = [
  // Left hero open margins
  { latex: '\\int_0^1 x^2\\,dx', fallback: '∫ x² dx', top: '6%', left: '25%', size: '13.5px', depth: 1.15, rot: -5, bare: false, hideSm: true },
  { latex: '\\sqrt{x}', fallback: '√x', top: '12%', left: '15%', size: '24px', depth: 0.75, rot: -6, bare: true, hideSm: true },
  { latex: '\\pi', fallback: 'π', top: '5%', left: '42%', size: '34px', depth: 1.35, rot: -9, bare: true, hideSm: false },
  { latex: '\\sum_{k=1}^{n} k', fallback: '∑ k', top: '19%', left: '41%', size: '14px', depth: 1.25, rot: 5, bare: false, hideSm: true },
  { latex: '\\sin^2 x+\\cos^2 x=1', fallback: 'sin²x+cos²x=1', top: '85%', left: '31%', size: '12.5px', depth: 0.85, rot: 3, bare: false, hideSm: true },
  { latex: '\\infty', fallback: '∞', top: '83%', left: '46%', size: '32px', depth: 1.2, rot: 8, bare: true, hideSm: true },

  // Right panel open margins clearly outside div.auth-card
  { latex: 'e^{i\\pi}+1=0', fallback: 'e^(iπ)+1=0', top: '8%', left: '56%', size: '14px', depth: 1.05, rot: -4, bare: false, hideSm: false },
  { latex: '\\lim_{x\\to 0}\\frac{\\sin x}{x}=1', fallback: 'lim sin(x)/x = 1', top: '13%', left: '74%', size: '12.5px', depth: 1.15, rot: 4, bare: false, hideSm: false },
  { latex: '\\log_2(x)', fallback: 'log₂(x)', top: '34%', left: '54%', size: '13px', depth: 0.85, rot: -5, bare: false, hideSm: true },
  { latex: "f'(x)", fallback: "f'(x)", top: '54%', left: '54.5%', size: '14px', depth: 0.95, rot: -6, bare: false, hideSm: true },
  { latex: '\\frac{-b\\pm\\sqrt{\\Delta}}{2a}', fallback: '(-b±√Δ)/2a', top: '82%', left: '55%', size: '13px', depth: 1.2, rot: -4, bare: false, hideSm: false },
  { latex: '\\Delta', fallback: 'Δ', top: '31%', left: '92%', size: '34px', depth: 1.35, rot: 8, bare: true, hideSm: false },
  { latex: '\\lambda=\\frac{v}{f}', fallback: 'λ = v/f', top: '48%', left: '89.5%', size: '12.5px', depth: 0.95, rot: -5, bare: false, hideSm: true },
  { latex: 'E=mc^2', fallback: 'E=mc²', top: '67%', left: '89%', size: '13.5px', depth: 1.1, rot: 5, bare: false, hideSm: false },
  { latex: '\\vec{F}=m\\vec{a}', fallback: 'F = ma', top: '84%', left: '83%', size: '13.5px', depth: 1.05, rot: 4, bare: false, hideSm: false },
  { latex: '\\Omega', fallback: 'Ω', top: '90%', left: '71%', size: '30px', depth: 0.9, rot: -7, bare: true, hideSm: false },
];

export function renderAuthAtmosphere() {
  const isNoel = state.season === 'noel';
  const isTet = state.season === 'tet';
  const isDark = state.theme === 'dark';
  const colorPalette = isTet
    ? (isDark
      ? ['#FDA4AF', '#FCD34D', '#FB7185', '#FDE68A', '#F9A8D4', '#FDBA74']
      : ['#C81E3A', '#B45309', '#BE185D', '#D97706', '#DC2626', '#9F1239'])
    : isNoel
      ? (isDark
        ? ['#FDA4AF', '#6EE7B7', '#FCD34D', '#7DD3FC', '#FB7185', '#34D399']
        : ['#BE123C', '#0F766E', '#B45309', '#0369A1', '#D9264B', '#15803D'])
      : (isDark
        ? ['#A5B4FC', '#67E8F9', '#F9A8D4', '#C4B5FD', '#6EE7B7', '#FCD34D']
        : ['#4338CA', '#0E7490', '#BE185D', '#6D28D9', '#047857', '#B45309']);

  return `
    <div class="aurora-bg" aria-hidden="true">
      <div class="aurora-orb o1"></div>
      <div class="aurora-orb o2"></div>
      <div class="aurora-orb o3"></div>
      <div class="aurora-orb o4"></div>
    </div>
    <div class="cursor-spotlight" aria-hidden="true"></div>
    <div class="floating-symbols" aria-hidden="true">
      ${LATEX_FLOATS.map((f, i) => `
        <span
          class="latex-float-item css-bob ${f.bare ? 'is-bare' : ''} ${f.hideSm ? 'hide-sm' : ''}"
          data-latex="${escapeHtml(f.latex)}"
          data-fallback="${escapeHtml(f.fallback)}"
          data-top="${parseFloat(f.top)}"
          data-left="${parseFloat(f.left)}"
          data-depth="${f.depth}"
          data-rot="${f.rot}"
          style="top:${f.top};left:${f.left};font-size:${f.size};--float-color:${colorPalette[i % colorPalette.length]};--base-rot:${f.rot}deg;--bob-x:${(i % 2 ? -1 : 1) * (6 + (i % 3) * 4)}px;--bob-y:${-10 - (i % 4) * 4}px;--bob-dur:${9 + (i % 5) * 1.8}s;--bob-delay:-${(i * 0.9).toFixed(1)}s;"
        >${escapeHtml(f.fallback)}</span>
      `).join('')}
    </div>
  `;
}

export function renderAppAtmosphere() {
  return `
    <div class="app-atmosphere" aria-hidden="true">
      <div class="aurora-bg" style="display:block;">
        <div class="aurora-orb o1"></div>
        <div class="aurora-orb o2"></div>
        <div class="aurora-orb o3"></div>
        <div class="aurora-orb o4"></div>
      </div>
    </div>
  `;
}

export function renderSeasonPicker(idSuffix = 'main') {
  const current = SEASON_OPTIONS.find((o) => o.id === state.season) || SEASON_OPTIONS[0];
  const motionOn = state.motion !== 'off';
  return `
    <div class="season-picker" data-season-picker="${idSuffix}">
      <button type="button" class="season-trigger" data-season-toggle aria-haspopup="menu" aria-expanded="false" title="Đổi chủ đề màu sắc & hiệu ứng">
        <span>${current.emoji}</span>
        <span class="hide-mobile">${current.label}</span>
      </button>
      <div class="season-menu" role="menu">
        <div class="text-xs fw-700 text-muted" style="padding:5px 10px 3px;text-transform:uppercase;letter-spacing:0.06em;">Chủ đề & Hiệu ứng</div>
        ${SEASON_OPTIONS.map((opt) => `
          <button type="button" class="season-option ${opt.id === state.season ? 'active' : ''}" data-season-pick="${opt.id}" role="menuitem">
            <span style="font-size:18px;line-height:1;">${opt.emoji}</span>
            <div style="flex:1;min-width:0;">
              <div class="season-option-title">${opt.label}</div>
              <div class="season-option-desc">${opt.desc}</div>
            </div>
            ${opt.id === state.season ? icon('check', 15, 'text-primary') : ''}
          </button>
        `).join('')}
        <div style="height:1px;background:var(--border);margin:4px 8px;"></div>
        <button type="button" class="season-option ${motionOn ? 'active' : ''}" data-motion-toggle role="menuitem">
          <span style="font-size:16px;line-height:1;">${motionOn ? '✨' : '⏸️'}</span>
          <div style="flex:1;min-width:0;">
            <div class="season-option-title">Hiệu ứng chuyển động: ${motionOn ? 'Bật' : 'Tắt'}</div>
            <div class="season-option-desc">${motionOn ? 'Tuyết/hoa rơi, Aurora & công thức bay' : 'Chế độ tĩnh, tiết kiệm pin'}</div>
          </div>
        </button>
      </div>
    </div>
  `;
}

export function bindSeasonPickerEvents() {
  document.querySelectorAll('[data-season-picker]').forEach((wrap) => {
    const toggle = wrap.querySelector('[data-season-toggle]');
    const menu = wrap.querySelector('.season-menu');
    toggle?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !menu.classList.contains('open');
      document.querySelectorAll('.season-menu.open').forEach((m) => m.classList.remove('open'));
      menu.classList.toggle('open', willOpen);
      toggle.setAttribute('aria-expanded', String(willOpen));
    });
    wrap.querySelectorAll('[data-season-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        menu.classList.remove('open');
        setSeason(btn.dataset.seasonPick);
        syncSnowCanvas();
      });
    });
    wrap.querySelector('[data-motion-toggle]')?.addEventListener('click', () => {
      menu.classList.remove('open');
      setMotion(state.motion === 'off' ? 'on' : 'off');
      syncSnowCanvas();
    });
  });

  if (!window.__onthihubSeasonOutsideBound) {
    window.__onthihubSeasonOutsideBound = true;
    document.addEventListener('click', () => {
      document.querySelectorAll('.season-menu.open').forEach((m) => m.classList.remove('open'));
    });
  }
}

// ---- LIGHTWEIGHT 60FPS SNOWFALL CANVAS (NOEL MODE ONLY) ----
let rafId = null;
let flakes = [];
let canvasEl = null;
let ctx = null;
let resizeBound = false;

let resizeTimer = null;
function handleCanvasResize() {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeTimer = null;
    if (isPhoneViewport()) {
      stopSnow();
      return;
    }
    sizeCanvas();
    syncSnowCanvas();
  }, 180);
}

function ensureCanvas() {
  if (canvasEl && document.body.contains(canvasEl)) return;
  canvasEl = document.createElement('canvas');
  canvasEl.className = 'atmosphere-canvas';
  canvasEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvasEl);
  ctx = canvasEl.getContext('2d');
  sizeCanvas();
  if (!resizeBound) {
    resizeBound = true;
    window.addEventListener('resize', handleCanvasResize, { passive: true });
  }
}

function isPhoneViewport() {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

function isTabletOrTouch() {
  if (typeof window === 'undefined') return false;
  const coarse = Boolean(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
  return window.innerWidth <= 1024 || coarse;
}

function sizeCanvas() {
  if (!canvasEl) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  // Keep desktop/laptop 100% unchanged; cap tablet DPR=1 & lighter count; phone disables canvas in syncSnowCanvas
  const tablet = isTabletOrTouch();
  const dpr = tablet ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  canvasEl.width = w * dpr;
  canvasEl.height = h * dpr;
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const count = tablet ? 18 : 54;
  flakes = Array.from({ length: count }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.6 + Math.random() * 3.0,
    vy: 0.48 + Math.random() * 1.05,
    vx: (Math.random() - 0.5) * 0.45,
    wobble: Math.random() * Math.PI * 2,
    wobbleSpeed: 0.012 + Math.random() * 0.02,
    rot: Math.random() * Math.PI * 2,
    rotSpeed: (Math.random() - 0.5) * 0.04,
    isMai: Math.random() < 0.42, // Tết: ~42% golden hoa mai, ~58% pink hoa đào
    gold: Math.random() < 0.25,
    alpha: 0.50 + Math.random() * 0.45,
    hue: ['#A5B4FC', '#67E8F9', '#F9A8D4', '#C4B5FD', '#FCD34D'][Math.floor(Math.random() * 5)],
  }));
}

function stopSnow() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (ctx && canvasEl) {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function tickSnow() {
  if ((state.season !== 'noel' && state.season !== 'tet' && state.season !== 'aurora') || state.motion === 'off') {
    stopSnow();
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isLight = state.theme === 'light';
  const isNoel = state.season === 'noel';
  const isTet = state.season === 'tet';

  ctx.clearRect(0, 0, w, h);
  for (const f of flakes) {
    f.wobble += f.wobbleSpeed;
    f.rot += f.rotSpeed;
    f.x += f.vx + Math.sin(f.wobble) * (isTet ? 0.68 : isNoel ? 0.42 : 0.32);
    f.y += isTet ? f.vy * 0.88 : isNoel ? f.vy : -f.vy * 0.42;

    // Gentle breeze push away from mouse cursor
    if (pointer.active) {
      const dx = f.x - pointer.x;
      const dy = f.y - pointer.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 125 && dist > 1) {
        const push = (1 - dist / 125) * 2.4;
        f.x += (dx / dist) * push + pointer.vx * 0.08;
        f.y += (dy / dist) * push * 0.6;
      }
    }

    if ((isNoel || isTet) && f.y > h + 14) {
      f.y = -12;
      f.x = Math.random() * w;
    } else if (!isNoel && !isTet && f.y < -8) {
      f.y = h + 8;
      f.x = Math.random() * w;
    }
    if (f.x > w + 14) f.x = -12;
    if (f.x < -14) f.x = w + 12;

    if (isTet) {
      // Soft swaying Vietnamese hoa đào (pink) & hoa mai (golden) petals
      const rx = f.r * 2.1;
      const ry = f.r * 1.15 * (0.65 + 0.35 * Math.abs(Math.sin(f.wobble)));
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rot);
      ctx.globalAlpha = isLight ? f.alpha * 0.72 : f.alpha * 0.86;
      ctx.fillStyle = f.isMai
        ? (isLight ? '#F59E0B' : '#FCD34D')
        : (isLight ? '#F472B6' : '#FDA4AF');
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      continue;
    }

    const pulse = isNoel ? 1 : (0.55 + 0.45 * Math.sin(f.wobble * 2));
    ctx.beginPath();
    ctx.arc(f.x, f.y, isNoel ? f.r : f.r * (0.85 + pulse * 0.3), 0, Math.PI * 2);
    if (isNoel) {
      if (f.gold) {
        ctx.fillStyle = `rgba(251, 191, 36, ${isLight ? f.alpha * 0.72 : f.alpha})`;
      } else {
        ctx.fillStyle = isLight
          ? `rgba(217, 70, 90, ${f.alpha * 0.34})`
          : `rgba(248, 250, 252, ${f.alpha})`;
      }
    } else {
      ctx.globalAlpha = (isLight ? f.alpha * 0.42 : f.alpha * 0.7) * pulse;
      ctx.fillStyle = f.hue;
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  rafId = requestAnimationFrame(tickSnow);
}

export function syncSnowCanvas() {
  const inExam = Boolean(state.user && state.route === 'exam' && state.activeExam && !state.activeExam.submitted);
  document.body.classList.toggle('in-exam-room', inExam);
  const activeSeason = state.season === 'noel' || state.season === 'tet' || state.season === 'aurora';
  // Gói 3: disable continuous particle canvas on phones (< 768px) for zero lag; desktop/laptop untouched!
  if (!activeSeason || state.motion === 'off' || isPhoneViewport()) {
    stopSnow();
    return;
  }
  ensureCanvas();
  if (!rafId) {
    rafId = requestAnimationFrame(tickSnow);
  }
}
