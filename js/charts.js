/**
 * Zero-dependency crisp SVG charts for Dashboard & Progress analytics
 */
import { DAILY_XP_CAP } from './gamification.js';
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
        <div style="font-size:${size >= 200 ? 46 : size >= 110 ? 26 : 16}px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-0.02em;">${escapeHtml(label || `${Math.round(clamped)}%`)}</div>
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

const CF_CHART_BANDS = [
  { min: 0, max: 1200, color: '#CCCCCC', label: 'Newbie' },
  { min: 1200, max: 1400, color: '#77FF77', label: 'Pupil' },
  { min: 1400, max: 1600, color: '#77DDBB', label: 'Specialist' },
  { min: 1600, max: 1900, color: '#AAAAFF', label: 'Expert' },
  { min: 1900, max: 2100, color: '#FF88FF', label: 'CM' },
  { min: 2100, max: 2300, color: '#FFCC88', label: 'Master' },
  { min: 2300, max: 2400, color: '#FFBB55', label: 'IM' },
  { min: 2400, max: 2600, color: '#FF7777', label: 'GM' },
  { min: 2600, max: 3000, color: '#FF3333', label: 'IGM' },
  { min: 3000, max: 4200, color: '#AA0000', label: 'LGM' },
];

function cfDotColor(rating) {
  if (rating >= 2400) return '#FF0000';
  if (rating >= 2100) return '#FF8C00';
  if (rating >= 1900) return '#AA00AA';
  if (rating >= 1600) return '#0000FF';
  if (rating >= 1400) return '#03A89E';
  if (rating >= 1200) return '#008000';
  return '#808080';
}

export function renderCodeforcesRatingChart(history, currentRating = 1200, maxRating = 1200) {
  const list = Array.isArray(history) ? history : [];
  const points = list.length
    ? [
        {
          label: 'Start',
          title: 'Khởi đầu',
          rating: Number(list[0].rating_before || 1200),
          delta: 0,
          score: null,
          exam_rating: null,
          source: 'start',
          date: '',
        },
        ...list.map((h, i) => ({
          label: `#${i + 1}`,
          title: h.title || `Trận #${i + 1}`,
          rating: Number(h.rating_after || 1200),
          before: Number(h.rating_before || 1200),
          delta: Number(h.rating_delta || 0),
          score: h.score !== null && h.score !== undefined ? Number(h.score) : null,
          exam_rating: h.exam_rating ? Number(h.exam_rating) : null,
          source: h.source || 'exam',
          date: h.created_at ? new Date(h.created_at).toLocaleDateString('vi-VN') : '',
        })),
      ]
    : [{ label: 'Start', title: 'Chưa có trận tính Elo', rating: Number(currentRating || 1200), delta: 0, score: null, date: '' }];

  const allVals = [...points.map((p) => p.rating), Number(currentRating || 1200), Number(maxRating || 1200)];
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const yMin = Math.max(600, Math.floor((rawMin - 180) / 100) * 100);
  const yMax = Math.min(3600, Math.max(yMin + 600, Math.ceil((rawMax + 220) / 100) * 100));

  const w = 620;
  const h = 250;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const yOf = (r) => padT + (1 - (r - yMin) / Math.max(1, yMax - yMin)) * innerH;
  const xOf = (i) => (points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW);

  const bandsSvg = CF_CHART_BANDS
    .filter((b) => b.max > yMin && b.min < yMax)
    .map((b) => {
      const topR = Math.min(b.max, yMax);
      const botR = Math.max(b.min, yMin);
      const y = yOf(topR);
      const bh = Math.max(0, yOf(botR) - y);
      return `<rect x="${padL}" y="${y.toFixed(1)}" width="${innerW}" height="${bh.toFixed(1)}" fill="${b.color}" fill-opacity="0.32" />`;
    })
    .join('');

  const ticks = [1200, 1400, 1600, 1900, 2100, 2300, 2400, 2600, 3000].filter((t) => t >= yMin && t <= yMax);
  const gridSvg = ticks
    .map((t) => {
      const y = yOf(t);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="rgba(15,23,42,0.18)" stroke-width="1" stroke-dasharray="3 3" />
        <text x="${padL - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="600" fill="var(--text-muted)">${t}</text>
      `;
    })
    .join('');

  const coords = points.map((p, i) => ({ ...p, x: xOf(i), y: yOf(p.rating) }));
  const polyline = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const peakVal = Math.max(...points.map((p) => p.rating));
  const peakY = yOf(peakVal);

  const dotsSvg = coords
    .map((p, i) => {
      const color = cfDotColor(p.rating);
      const deltaStr = p.source === 'start' ? '' : ` (${p.delta >= 0 ? '+' : ''}${p.delta})`;
      const tip = p.source === 'start'
        ? `Khởi đầu: ${p.rating}`
        : `${p.date ? `${p.date} • ` : ''}${p.title}${p.score !== null ? ` • Điểm ${p.score.toFixed(1)}/10` : ''}${p.exam_rating ? ` (Đề ~${p.exam_rating})` : ''} • ${p.before} → ${p.rating}${deltaStr}`;
      return `
        <g>
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${i === coords.length - 1 ? 5.5 : 4.2}" fill="${i === coords.length - 1 ? '#FACC15' : '#FFFFFF'}" stroke="${color}" stroke-width="2.4">
            <title>${escapeHtml(tip)}</title>
          </circle>
          ${coords.length <= 12 ? `<text x="${p.x.toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtml(p.label)}</text>` : ''}
        </g>
      `;
    })
    .join('');

  const visibleLegend = CF_CHART_BANDS.filter((b) => b.max >= yMin && b.min <= yMax + 200);

  return `
    <div class="cf-chart-wrap">
      <svg viewBox="0 0 ${w} ${h}" width="100%" style="max-height:260px;border-radius:10px;border:1px solid var(--border);background:var(--surface);" role="img" aria-label="Biểu đồ Elo Rating">
        ${bandsSvg}
        ${gridSvg}
        ${list.length > 0 ? `<line x1="${padL}" y1="${peakY.toFixed(1)}" x2="${w - padR}" y2="${peakY.toFixed(1)}" stroke="#EAB308" stroke-width="1" stroke-dasharray="5 4" opacity="0.85" />` : ''}
        ${coords.length > 1 ? `<polyline points="${polyline}" fill="none" stroke="rgba(15,23,42,0.45)" stroke-width="4" stroke-linejoin="round" stroke-linecap="round" />` : ''}
        ${coords.length > 1 ? `<polyline points="${polyline}" fill="none" stroke="#FACC15" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />` : ''}
        ${dotsSvg}
        ${list.length === 0 ? `<text x="${(padL + innerW / 2).toFixed(1)}" y="${(padT + innerH / 2 - 14).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--text-secondary)">Hoàn thành bài thi tính giờ đầu tiên để có mốc Elo!</text>` : ''}
      </svg>
      <div class="cf-chart-legend">
        ${visibleLegend.map((b) => `
          <span class="cf-chart-legend-item">
            <span class="cf-chart-swatch" style="background:${b.band || b.color};"></span>
            <span>${b.label} (${b.min}+)</span>
          </span>
        `).join('')}
      </div>
    </div>
  `;
}

export function renderXpHistoryChart(xpPoints) {
  const list = Array.isArray(xpPoints) ? xpPoints : [];
  if (!list.length) {
    return `<div class="text-muted text-sm" style="padding:28px 0;text-align:center;">Chưa có dữ liệu XP theo ngày. Hãy hoàn thành 1 bài luyện hoặc Flashcard!</div>`;
  }
  const w = 620;
  const h = 230;
  const padL = 48;
  const padR = 16;
  const padT = 20;
  const padB = 30;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const maxCum = Math.max(50, ...list.map((d) => Number(d.xp_total || 0)));
  const maxDay = Math.max(20, ...list.map((d) => Number(d.xp_day || 0)));
  const xOf = (i) => (list.length === 1 ? padL + innerW / 2 : padL + (i / (list.length - 1)) * innerW);
  const yCum = (v) => padT + (1 - v / maxCum) * innerH;
  const barW = Math.max(4, Math.min(18, (innerW / Math.max(1, list.length)) * 0.55));

  const barsSvg = list
    .map((d, i) => {
      const val = Number(d.xp_day || 0);
      const bh = val > 0 ? Math.max(4, (val / maxDay) * (innerH * 0.42)) : 0;
      const x = xOf(i) - barW / 2;
      const y = padT + innerH - bh;
      const shortDate = String(d.date || '').split('-').slice(1).reverse().join('/');
      return val > 0
        ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="var(--primary)" fill-opacity="0.24"><title>${escapeHtml(`${shortDate}: +${val} XP • Tổng ${d.xp_total} XP`)}</title></rect>`
        : '';
    })
    .join('');

  const pts = list.map((d, i) => ({ x: xOf(i), y: yCum(Number(d.xp_total || 0)), ...d }));
  const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = pts.length > 1
    ? `M ${pts[0].x.toFixed(1)},${padT + innerH} L ${polyline.replace(/ /g, ' L ')} L ${pts[pts.length - 1].x.toFixed(1)},${padT + innerH} Z`
    : '';

  const labelStep = Math.max(1, Math.ceil(list.length / 7));
  const labelsSvg = list
    .map((d, i) => {
      if (i % labelStep !== 0 && i !== list.length - 1) return '';
      const shortDate = String(d.date || '').split('-').slice(1).reverse().join('/');
      return `<text x="${xOf(i).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtml(shortDate)}</text>`;
    })
    .join('');

  const yTicks = [0, 0.5, 1]
    .map((frac) => {
      const val = Math.round(maxCum * frac);
      const y = yCum(val);
      return `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="${frac === 0 ? '' : '3 4'}" stroke-width="1" />
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--text-subtle)">${val}</text>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" style="max-height:245px;" role="img" aria-label="Biểu đồ XP tích lũy cá nhân">
      <defs>
        <linearGradient id="xpAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.30" />
          <stop offset="100%" stop-color="#7C3AED" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      ${yTicks}
      ${barsSvg}
      ${area ? `<path d="${area}" fill="url(#xpAreaGrad)" />` : ''}
      ${pts.length > 1 ? `<polyline points="${polyline}" fill="none" stroke="#7C3AED" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />` : ''}
      <circle cx="${pts[pts.length - 1].x.toFixed(1)}" cy="${pts[pts.length - 1].y.toFixed(1)}" r="4.8" fill="var(--surface)" stroke="#7C3AED" stroke-width="2.5">
        <title>${escapeHtml(`Hiện tại: ${pts[pts.length - 1].xp_total} XP`)}</title>
      </circle>
      ${labelsSvg}
    </svg>
    <div class="text-xs text-muted mt-2">Đường tím: Tổng XP tích lũy • Cột mờ: XP kiếm được từng ngày (trần ${DAILY_XP_CAP.toLocaleString('vi-VN')} XP/ngày).</div>
  `;
}
