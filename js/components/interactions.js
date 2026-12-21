/**
 * Global Mouse Interaction & Floating LaTeX Physics Engine for ÔnThiHub
 * - Real KaTeX floating formulas with parallax + cursor repulsion physics
 * - Cursor spotlight glow on Auth page
 * - Magnetic buttons + cursor sheen + expanding click ripples
 * - Smooth 3D perspective tilt + specular glare on interactive cards
 * Automatically respects prefers-reduced-motion & touch-only devices.
 */

const REDUCED_MOTION = () =>
  typeof document !== 'undefined' &&
  document.documentElement.getAttribute('data-motion') === 'off';

const FINE_POINTER = () =>
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(hover: hover) and (pointer: fine)').matches;

// Shared cursor coordinates for both LaTeX float physics & Noel snow breeze
export const pointer = {
  x: -9999,
  y: -9999,
  vx: 0,
  vy: 0,
  active: false,
  normX: 0, // -1..1
  normY: 0, // -1..1
};

const MAGNETIC_SELECTOR = '.btn-primary, .hero-btn-white, .hero-btn-glass, .season-trigger, .lb-cat-pill.active';
const SPOTLIGHT_BTN_SELECTOR = '.btn, .season-trigger, .lb-cat-pill';
const TILT_CARD_SELECTOR = '.auth-feature-item, .exam-card, .deck-card, .podium-card, .kpi-card, .quick-action-tile, .auth-card';
const RIPPLE_SELECTOR = '.btn, .season-trigger, .lb-cat-pill, .tab-btn, .option-item, .tf-btn, .rating-btn';

let globalBound = false;
let activeTiltEl = null;
let activeMagEl = null;

function resetMagnetic(el) {
  if (!el) return;
  el.style.transform = '';
  el.classList.remove('is-magnetic');
}

function resetTilt(el) {
  if (!el) return;
  el.classList.remove('is-tilting');
  el.style.transform = '';
}

function spawnRipple(target, clientX, clientY) {
  if (REDUCED_MOTION() || target.disabled) return;
  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 2.1;
  const ripple = document.createElement('span');
  ripple.className = 'ui-ripple';
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  ripple.style.left = `${clientX - rect.left}px`;
  ripple.style.top = `${clientY - rect.top}px`;
  target.appendChild(ripple);
  setTimeout(() => ripple.remove(), 580);
}

export function initGlobalInteractions() {
  if (globalBound || typeof document === 'undefined') return;
  globalBound = true;

  // 1. Track mouse globally for snow breeze, LaTeX repulsion, spotlight, magnets, and tilt
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    if (pointer.active) {
      pointer.vx = (e.clientX - pointer.x) * 0.45;
      pointer.vy = (e.clientY - pointer.y) * 0.45;
    }
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    pointer.normX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    pointer.normY = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;

    if (REDUCED_MOTION() || !FINE_POINTER()) return;

    // Spotlight on Auth page
    const authPage = document.querySelector('.auth-page');
    if (authPage) {
      authPage.classList.add('cursor-active');
    }

    // Button cursor sheen + magnetic pull
    const spotBtn = e.target.closest?.(SPOTLIGHT_BTN_SELECTOR);
    if (spotBtn && !spotBtn.disabled) {
      const r = spotBtn.getBoundingClientRect();
      spotBtn.style.setProperty('--mx', `${e.clientX - r.left}px`);
      spotBtn.style.setProperty('--my', `${e.clientY - r.top}px`);
    }

    const magBtn = e.target.closest?.(MAGNETIC_SELECTOR);
    if (activeMagEl && activeMagEl !== magBtn) {
      resetMagnetic(activeMagEl);
      activeMagEl = null;
    }
    if (magBtn && !magBtn.disabled) {
      const r = magBtn.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      magBtn.classList.add('is-magnetic');
      magBtn.style.transform = `translate3d(${(dx * 5.5).toFixed(2)}px, ${(dy * 4.2 - 1.5).toFixed(2)}px, 0) scale(1.025)`;
      activeMagEl = magBtn;
    }

    // Subtle 3D tilt + specular glare on cards
    const card = e.target.closest?.(TILT_CARD_SELECTOR);
    if (activeTiltEl && activeTiltEl !== card) {
      resetTilt(activeTiltEl);
      activeTiltEl = null;
    }
    if (card) {
      const r = card.getBoundingClientRect();
      const px = (e.clientX - r.left) / Math.max(1, r.width);
      const py = (e.clientY - r.top) / Math.max(1, r.height);
      const isAuthCard = card.classList.contains('auth-card');
      const maxDeg = isAuthCard ? 2.4 : 6.5;
      const rotY = (px - 0.5) * maxDeg * 2;
      const rotX = (0.5 - py) * maxDeg * 2;
      card.classList.add('tilt-card', 'is-tilting');
      card.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
      card.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(${isAuthCard ? -2 : -4}px)`;
      activeTiltEl = card;
    }
  }, { passive: true });

  document.addEventListener('pointerleave', () => {
    pointer.active = false;
    pointer.vx = 0;
    pointer.vy = 0;
    resetMagnetic(activeMagEl);
    activeMagEl = null;
    resetTilt(activeTiltEl);
    activeTiltEl = null;
    document.querySelector('.auth-page')?.classList.remove('cursor-active');
  });

  // 2. Crisp click ripple wave on buttons, tabs, pills, exam choices (skip on small phones for instant tap feel)
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && window.innerWidth < 768) return;
    const el = e.target.closest?.(RIPPLE_SELECTOR);
    if (el) spawnRipple(el, e.clientX, e.clientY);
  }, { passive: true });
}

// ---- FLOATING REAL LATEX PHYSICS LOOP ----
let latexRafId = null;
let floatNodes = [];
let spotX = 0;
let spotY = 0;

export function hydrateLatexFloats() {
  const els = document.querySelectorAll('.latex-float-item[data-latex]');
  els.forEach((el) => {
    if (el.dataset.rendered === '1') return;
    const expr = el.dataset.latex;
    if (window.katex && typeof window.katex.renderToString === 'function') {
      try {
        el.innerHTML = window.katex.renderToString(expr, {
          displayMode: false,
          throwOnError: false,
          strict: false,
          trust: false,
        });
        el.dataset.rendered = '1';
      } catch {
        el.textContent = el.dataset.fallback || expr;
      }
    } else if (!el.innerHTML.trim()) {
      el.textContent = el.dataset.fallback || expr;
    }
  });
}

function stopLatexPhysics() {
  if (latexRafId) {
    cancelAnimationFrame(latexRafId);
    latexRafId = null;
  }
  floatNodes = [];
}

function tickLatexPhysics(ts) {
  const page = document.querySelector('.auth-page');
  if (!page || !floatNodes.length) {
    stopLatexPhysics();
    return;
  }

  // Upgrade plain fallbacks automatically as soon as deferred KaTeX finishes loading
  if (window.katex && floatNodes.some((n) => n.el.dataset.rendered !== '1')) {
    hydrateLatexFloats();
  }

  const t = ts * 0.001;
  const pageRect = page.getBoundingClientRect();

  // Smooth cursor spotlight follow
  const spotEl = page.querySelector('.cursor-spotlight');
  if (spotEl && pointer.active) {
    const targetX = pointer.x - pageRect.left;
    const targetY = pointer.y - pageRect.top;
    if (spotX === 0 && spotY === 0) {
      spotX = targetX;
      spotY = targetY;
    } else {
      spotX += (targetX - spotX) * 0.1;
      spotY += (targetY - spotY) * 0.1;
    }
    spotEl.style.left = `${spotX.toFixed(1)}px`;
    spotEl.style.top = `${spotY.toFixed(1)}px`;
  }

  for (const n of floatNodes) {
    // Base gentle orbital drift
    const driftX = Math.sin(t * n.speed + n.phase) * n.ampX;
    const driftY = Math.cos(t * n.speed * 0.85 + n.phase) * n.ampY;
    const parX = pointer.active ? pointer.normX * 20 * n.depth : 0;
    const parY = pointer.active ? pointer.normY * 14 * n.depth : 0;

    // Anchor center in viewport coords
    const anchorX = pageRect.left + (n.baseLeftPct / 100) * pageRect.width + driftX + parX;
    const anchorY = pageRect.top + (n.baseTopPct / 100) * pageRect.height + driftY + parY;

    // Magnetic cursor repulsion within 175px
    let repX = 0;
    let repY = 0;
    let targetScale = 1;
    let near = false;

    if (pointer.active) {
      const dx = anchorX - pointer.x;
      const dy = anchorY - pointer.y;
      const dist = Math.hypot(dx, dy);
      const radius = 175;
      if (dist < radius && dist > 1) {
        const force = (1 - dist / radius);
        const eased = force * force;
        repX = (dx / dist) * eased * 58;
        repY = (dy / dist) * eased * 48;
        targetScale = 1 + eased * 0.18;
        near = force > 0.18;
      }
    }

    // Smooth spring/lerp damping
    n.curX += (driftX + parX + repX - n.curX) * 0.12;
    n.curY += (driftY + parY + repY - n.curY) * 0.12;
    n.curScale += (targetScale - n.curScale) * 0.14;
    const rot = n.baseRot + Math.sin(t * n.speed * 0.7 + n.phase) * 5 + (near ? n.curX * 0.08 : 0);

    n.el.style.transform = `translate3d(${n.curX.toFixed(1)}px, ${n.curY.toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${n.curScale.toFixed(3)})`;
    n.el.classList.toggle('is-near', near);
  }

  latexRafId = requestAnimationFrame(tickLatexPhysics);
}

export function syncFloatingLatex() {
  hydrateLatexFloats();
  const page = document.querySelector('.auth-page');
  const items = page ? Array.from(page.querySelectorAll('.latex-float-item')) : [];
  if (!page || !items.length) {
    stopLatexPhysics();
    return;
  }

  // Keep gentle static layout if OS asks for reduced motion (NEVER hide formulas!)
  if (REDUCED_MOTION()) {
    stopLatexPhysics();
    items.forEach((el) => {
      el.classList.remove('css-bob');
      const r = parseFloat(el.dataset.rot) || 0;
      el.style.transform = `rotate(${r}deg)`;
    });
    return;
  }

  // Hand off transform animation from CSS bob to 60fps JS physics loop cleanly
  items.forEach((el) => el.classList.remove('css-bob'));

  floatNodes = items.map((el, i) => ({
    el,
    baseLeftPct: parseFloat(el.dataset.left) || 10,
    baseTopPct: parseFloat(el.dataset.top) || 10,
    depth: parseFloat(el.dataset.depth) || 0.7,
    baseRot: parseFloat(el.dataset.rot) || 0,
    ampX: 8 + (i % 4) * 5,
    ampY: 12 + (i % 3) * 6,
    speed: 0.42 + (i % 5) * 0.11,
    phase: i * 1.17,
    curX: 0,
    curY: 0,
    curScale: 1,
  }));

  if (!latexRafId) {
    latexRafId = requestAnimationFrame(tickLatexPhysics);
  }
}
