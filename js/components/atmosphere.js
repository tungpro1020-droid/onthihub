/**
 * Seasonal Atmosphere module for ÔnThiHub
 * - Manages gentle snowfall canvas in Noel mode (0% CPU when switched off!)
 * - Renders floating subject symbols & animated Aurora orbs on Auth page
 * - Renders compact Season Switcher popover (Noel / Aurora / Classic)
 */
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { setSeason, state } from '../store.js';
import { pointer } from './interactions.js';

export const SEASON_OPTIONS = [
  { id: 'noel', emoji: '🎄', label: 'Noel ấm áp', desc: 'Tuyết rơi nhẹ, đỏ – xanh thông – vàng kim' },
  { id: 'aurora', emoji: '✨', label: 'Đa sắc Aurora', desc: 'Gradient trôi chậm & biểu tượng bay' },
  { id: 'classic', emoji: '📘', label: 'Tối giản', desc: 'Giao diện học thuật tập trung cao' },
];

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

const LATEX_FLOATS = [
  { latex: '\\int_0^1 x^2\\,dx', fallback: '∫ x² dx', top: '8%', left: '34%', size: '13.5px', color: '#6366F1', depth: 1.15, rot: -5, bare: false },
  { latex: 'e^{i\\pi}+1=0', fallback: 'e^(iπ)+1=0', top: '16%', left: '58%', size: '13.5px', color: '#D9264B', depth: 0.95, rot: 4, bare: false },
  { latex: '\\frac{-b\\pm\\sqrt{\\Delta}}{2a}', fallback: '(-b±√Δ)/2a', top: '78%', left: '52%', size: '13px', color: '#0F766E', depth: 1.25, rot: -4, bare: false },
  { latex: '\\sin^2 x+\\cos^2 x=1', fallback: 'sin²x+cos²x=1', top: '86%', left: '26%', size: '12.5px', color: '#D97706', depth: 0.8, rot: 3, bare: false },
  { latex: '\\lim_{x\\to 0}\\frac{\\sin x}{x}=1', fallback: 'lim sin(x)/x = 1', top: '10%', left: '78%', size: '12.5px', color: '#0284C7', depth: 1.1, rot: -6, bare: false },
  { latex: '\\sum_{k=1}^{n} k', fallback: '∑ k', top: '42%', left: '52%', size: '15px', color: '#7C3AED', depth: 1.35, rot: 6, bare: false },
  { latex: 'f\'(x)', fallback: "f'(x)", top: '62%', left: '53%', size: '15px', color: '#E11D48', depth: 0.9, rot: -8, bare: false },
  { latex: '\\vec{F}=m\\vec{a}', fallback: 'F = ma', top: '84%', left: '79%', size: '13.5px', color: '#059669', depth: 1.05, rot: 5, bare: false },
  { latex: '\\lambda=\\frac{v}{f}', fallback: 'λ = v/f', top: '48%', left: '90%', size: '13px', color: '#0891B2', depth: 0.85, rot: -7, bare: false },
  { latex: '\\log_2(x)', fallback: 'log₂(x)', top: '28%', left: '49%', size: '13.5px', color: '#D97706', depth: 0.75, rot: -3, bare: false },
  { latex: '\\pi', fallback: 'π', top: '7%', left: '22%', size: '34px', color: '#D9264B', depth: 1.4, rot: -10, bare: true },
  { latex: '\\infty', fallback: '∞', top: '69%', left: '8%', size: '32px', color: '#0F766E', depth: 1.2, rot: 8, bare: true },
  { latex: '\\Delta', fallback: 'Δ', top: '31%', left: '91%', size: '34px', color: '#D97706', depth: 1.3, rot: -8, bare: true },
  { latex: '\\Omega', fallback: 'Ω', top: '91%', left: '66%', size: '28px', color: '#6366F1', depth: 0.9, rot: 6, bare: true },
  { latex: '\\sqrt{x}', fallback: '√x', top: '5%', left: '51%', size: '24px', color: '#0284C7', depth: 0.7, rot: -5, bare: true },
  { latex: 'E=mc^2', fallback: 'E=mc²', top: '69%', left: '90%', size: '14px', color: '#BE123C', depth: 1.1, rot: 4, bare: false },
];

export function renderAuthAtmosphere() {
  const isNoel = state.season === 'noel';
  const colorPalette = isNoel
    ? ['#D9264B', '#0F766E', '#D97706', '#BE123C', '#15803D', '#B45309']
    : ['#6366F1', '#0891B2', '#DB2777', '#7C3AED', '#059669', '#D97706'];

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
          class="latex-float-item ${f.bare ? 'is-bare' : ''}"
          data-latex="${escapeHtml(f.latex)}"
          data-fallback="${escapeHtml(f.fallback)}"
          data-top="${parseFloat(f.top)}"
          data-left="${parseFloat(f.left)}"
          data-depth="${f.depth}"
          data-rot="${f.rot}"
          style="top:${f.top};left:${f.left};font-size:${f.size};--float-color:${colorPalette[i % colorPalette.length]};"
        >${escapeHtml(f.fallback)}</span>
      `).join('')}
    </div>
  `;
}

export function renderSeasonPicker(idSuffix = 'main') {
  const current = SEASON_OPTIONS.find((o) => o.id === state.season) || SEASON_OPTIONS[0];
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
    window.addEventListener('resize', sizeCanvas);
  }
}

function sizeCanvas() {
  if (!canvasEl) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvasEl.width = w * dpr;
  canvasEl.height = h * dpr;
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const count = w < 640 ? 22 : 38;
  flakes = Array.from({ length: count }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.5 + Math.random() * 2.8,
    vy: 0.42 + Math.random() * 0.9,
    vx: (Math.random() - 0.5) * 0.35,
    wobble: Math.random() * Math.PI * 2,
    wobbleSpeed: 0.008 + Math.random() * 0.015,
    gold: Math.random() < 0.2,
    alpha: 0.42 + Math.random() * 0.45,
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
  if (state.season !== 'noel') {
    stopSnow();
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isLight = state.theme === 'light';

  ctx.clearRect(0, 0, w, h);
  for (const f of flakes) {
    f.wobble += f.wobbleSpeed;
    f.x += f.vx + Math.sin(f.wobble) * 0.28;
    f.y += f.vy;

    // Gentle breeze push away from mouse cursor
    if (pointer.active) {
      const dx = f.x - pointer.x;
      const dy = f.y - pointer.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 115 && dist > 1) {
        const push = (1 - dist / 115) * 2.2;
        f.x += (dx / dist) * push + pointer.vx * 0.08;
        f.y += (dy / dist) * push * 0.6;
      }
    }

    if (f.y > h + 8) {
      f.y = -8;
      f.x = Math.random() * w;
    }
    if (f.x > w + 8) f.x = -8;
    if (f.x < -8) f.x = w + 8;

    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    if (f.gold) {
      ctx.fillStyle = `rgba(251, 191, 36, ${isLight ? f.alpha * 0.65 : f.alpha})`;
    } else {
      ctx.fillStyle = isLight
        ? `rgba(217, 70, 90, ${f.alpha * 0.32})`
        : `rgba(241, 245, 249, ${f.alpha})`;
    }
    ctx.fill();
  }
  rafId = requestAnimationFrame(tickSnow);
}

export function syncSnowCanvas() {
  document.body.classList.toggle('in-exam-room', state.route === 'exam');
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (state.season !== 'noel' || reduced) {
    stopSnow();
    return;
  }
  ensureCanvas();
  if (!rafId) {
    rafId = requestAnimationFrame(tickSnow);
  }
}
