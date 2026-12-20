/**
 * Zero-dependency crisp SVG charts for Dashboard & Progress analytics
 */
import { escapeHtml } from './math.js';

export function renderProgressRing(percent, size = 78, stroke = 7, color = '#FFFFFF', trackColor = 'rgba(255,255,255,0.24)', label = '') {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);

  return `
    <div style="position:relative;width:${size}px;height:${size}px;display:grid;place-items:center;flex-shrink:0;">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg);">
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${trackColor}" stroke-width="${stroke}" />
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
          stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"
          style="transition:stroke-dashoffset 600ms cubic-bezier(0.22,1,0.36,1);" />
      </svg>
      <div style="position:absolute;text-align:center;line-height:1.1;">
        <div style="font-size:${size >= 110 ? 26 : 16}px;font-weight:800;">${escapeHtml(label || `${Math.round(clamped)}%`)}</div>
      </div>
    </div>
  `;
}

export function renderWeeklyBarChart(daysData) {
  // daysData: [{ label, value, active }]
  const maxVal = Math.max(10, ...daysData.map((d) => d.value));
  const w = 420;
  const h = 168;
  const padB = 30;
  const padT = 18;
  const chartH = h - padB - padT;
  const colW = w / daysData.length;

  const bars = daysData
    .map((d, i) => {
      const barW = Math.min(34, colW * 0.56);
      const barH = Math.max(d.value > 0 ? 8 : 3, (d.value / maxVal) * chartH);
      const x = i * colW + (colW - barW) / 2;
      const y = padT + (chartH - barH);
      const fill = d.active ? 'url(#barGradActive)' : (d.value > 0 ? 'var(--primary-soft)' : 'var(--bg-subtle)');
      const stroke = d.active ? 'none' : (d.value > 0 ? 'var(--primary-border)' : 'var(--border)');
      return `
        <g>
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}"
            rx="7" fill="${fill}" stroke="${stroke}" stroke-width="1">
            <title>${escapeHtml(`${d.label}: ${d.value} câu`)}</title>
          </rect>
          ${d.value > 0 ? `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-secondary)">${d.value}</text>` : ''}
          <text x="${(x + barW / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" font-weight="${d.active ? '700' : '500'}" fill="${d.active ? 'var(--primary-text)' : 'var(--text-muted)'}">${escapeHtml(d.label)}</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" style="max-height:190px;overflow:visible;" role="img" aria-label="Biểu đồ hoạt động 7 ngày gần đây">
      <defs>
        <linearGradient id="barGradActive" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#4F46E5" />
          <stop offset="100%" stop-color="#7C3AED" />
        </linearGradient>
      </defs>
      <line x1="8" y1="${padT + chartH}" x2="${w - 8}" y2="${padT + chartH}" stroke="var(--border)" stroke-width="1" />
      ${bars}
    </svg>
  `;
}

export function renderScoreTrendChart(attempts) {
  // attempts ordered chronologically ascending
  if (!attempts || attempts.length === 0) {
    return `<div class="text-muted text-sm" style="padding:28px 0;text-align:center;">Làm ít nhất 1 đề thi để xem biểu đồ xu hướng điểm số.</div>`;
  }
  const items = attempts.slice(-10);
  const w = 520;
  const h = 180;
  const padL = 34;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const pts = items.map((a, i) => {
    const x = items.length === 1 ? padL + innerW / 2 : padL + (i / (items.length - 1)) * innerW;
    const score = Math.max(0, Math.min(10, Number(a.score) || 0));
    const y = padT + (1 - score / 10) * innerH;
    return { x, y, score, title: a.title };
  });

  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = pts.length > 1
    ? `M ${pts[0].x.toFixed(1)},${padT + innerH} L ${polyline.replace(/ /g, ' L ')} L ${pts[pts.length - 1].x.toFixed(1)},${padT + innerH} Z`
    : '';

  const gridLines = [0, 2.5, 5, 7.5, 10]
    .map((val) => {
      const y = padT + (1 - val / 10) * innerH;
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="${val === 0 ? '' : '3 4'}" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--text-subtle)">${val}</text>
      `;
    })
    .join('');

  const dots = pts
    .map((p, idx) => `
      <g>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.8" fill="var(--surface)" stroke="var(--primary)" stroke-width="2.5">
          <title>${escapeHtml(`${p.title}: ${p.score.toFixed(1)}/10`)}</title>
        </circle>
        <text x="${p.x.toFixed(1)}" y="${(p.y - 10).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--primary-text)">${p.score.toFixed(1)}</text>
        <text x="${p.x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10.5" fill="var(--text-muted)">#${idx + 1}</text>
      </g>
    `)
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" style="max-height:210px;" role="img" aria-label="Xu hướng điểm số">
      <defs>
        <linearGradient id="scoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#4F46E5" stop-opacity="0.28" />
          <stop offset="100%" stop-color="#4F46E5" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridLines}
      ${area ? `<path d="${area}" fill="url(#scoreAreaGrad)" />` : ''}
      ${pts.length > 1 ? `<polyline points="${polyline}" fill="none" stroke="var(--primary)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />` : ''}
      ${dots}
    </svg>
  `;
}
