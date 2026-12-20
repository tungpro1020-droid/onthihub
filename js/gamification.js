/**
 * Gamification engine for ÔnThiHub:
 * - Monthly Season Tiers (Đồng -> Cao Thủ)
 * - XP & Combo rewards
 * - Streak Shield economy
 * - Leaderboard categories & Top 3 special titles
 */

import { escapeHtml } from './math.js';

export const DAILY_XP_CAP = 2000;
export const SHIELD_COST_XP = 150;
export const MAX_STREAK_SHIELDS = 3;

export const CF_RANKS = [
  { id: 'newbie', name: 'Newbie', short: 'Newbie', min: 0, max: 1199, color: '#808080', band: '#CCCCCC', auraClass: 'cf-aura-newbie' },
  { id: 'pupil', name: 'Pupil', short: 'Pupil', min: 1200, max: 1399, color: '#008000', band: '#77FF77', auraClass: 'cf-aura-pupil' },
  { id: 'specialist', name: 'Specialist', short: 'Specialist', min: 1400, max: 1599, color: '#03A89E', band: '#77DDBB', auraClass: 'cf-aura-specialist' },
  { id: 'expert', name: 'Expert', short: 'Expert', min: 1600, max: 1899, color: '#0000FF', band: '#AAAAFF', auraClass: 'cf-aura-expert' },
  { id: 'cm', name: 'Candidate Master', short: 'CM', min: 1900, max: 2099, color: '#AA00AA', band: '#FF88FF', auraClass: 'cf-aura-cm' },
  { id: 'master', name: 'Master', short: 'Master', min: 2100, max: 2299, color: '#FF8C00', band: '#FFCC88', auraClass: 'cf-aura-master' },
  { id: 'im', name: 'International Master', short: 'IM', min: 2300, max: 2399, color: '#FF8C00', band: '#FFBB55', auraClass: 'cf-aura-im' },
  { id: 'gm', name: 'Grandmaster', short: 'GM', min: 2400, max: 2599, color: '#FF0000', band: '#FF7777', auraClass: 'cf-aura-gm' },
  { id: 'igm', name: 'International Grandmaster', short: 'IGM', min: 2600, max: 2999, color: '#FF0000', band: '#FF3333', auraClass: 'cf-aura-igm' },
  { id: 'lgm', name: 'Legendary Grandmaster', short: 'LGM', min: 3000, max: 9999, color: '#FF0000', band: '#AA0000', auraClass: 'cf-aura-lgm', isLgm: true },
];

export function getCodeforcesRank(rating = 1200, ratedCount = 1) {
  if (ratedCount === 0) {
    return {
      id: 'unrated',
      name: 'Unrated',
      short: 'Unrated',
      min: 0,
      max: 1199,
      color: '#64748B',
      band: '#CCCCCC',
      auraClass: 'cf-aura-unrated',
      isUnrated: true,
      isLgm: false,
      next: CF_RANKS[1],
    };
  }
  const r = Math.max(0, Math.round(Number(rating) || 1200));
  let idx = 0;
  for (let i = 0; i < CF_RANKS.length; i++) {
    if (r >= CF_RANKS[i].min) idx = i;
  }
  return {
    ...CF_RANKS[idx],
    isUnrated: false,
    isLgm: Boolean(CF_RANKS[idx].isLgm),
    next: CF_RANKS[idx + 1] || null,
  };
}

export function renderCfHandle(name, rating = 1200, ratedCount = 1, extraClass = '') {
  const clean = String(name || 'Học sinh').trim() || 'Học sinh';
  const rank = getCodeforcesRank(rating, ratedCount);
  const titleText = rank.isUnrated
    ? `${clean} • Unrated (Chưa có trận tính Elo)`
    : `${clean} • ${rank.name} (${Math.round(Number(rating) || 1200)})`;
  if (rank.isLgm && clean.length >= 2) {
    return `<span class="cf-handle ${rank.auraClass} ${extraClass}" title="${escapeHtml(titleText)}"><span class="cf-lgm-first">${escapeHtml(clean[0])}</span>${escapeHtml(clean.slice(1))}</span>`;
  }
  return `<span class="cf-handle ${rank.auraClass} ${extraClass}" title="${escapeHtml(titleText)}">${escapeHtml(clean)}</span>`;
}

export const TIERS = [
  { id: 'bronze', name: 'Đồng', minXp: 0, color: '#B45309', bg: '#FEF3C7', emoji: '🥉' },
  { id: 'silver', name: 'Bạc', minXp: 1500, color: '#475569', bg: '#E2E8F0', emoji: '🥈' },
  { id: 'gold', name: 'Vàng', minXp: 4000, color: '#CA8A04', bg: '#FEF9C3', emoji: '🥇' },
  { id: 'platinum', name: 'Bạch Kim', minXp: 8500, color: '#0284C7', bg: '#E0F2FE', emoji: '💠' },
  { id: 'diamond', name: 'Kim Cương', minXp: 15000, color: '#7C3AED', bg: '#EDE9FE', emoji: '💎' },
  { id: 'master', name: 'Cao Thủ', minXp: 25000, color: '#E11D48', bg: '#FFE4E6', emoji: '👑' },
];

export const LEADERBOARD_CATEGORIES = [
  {
    id: 'elo',
    label: 'Elo Rating',
    shortLabel: 'Elo',
    icon: 'target',
    desc: 'Xếp hạng thực lực (tăng/giảm theo độ khó đề, điểm bài thi thật và đối đầu phòng thách đấu).',
    titles: ['Grand Top 1', 'Master Top 2', 'Expert Top 3'],
    sortKey: 'elo_rating',
    metricLabel: 'Elo',
  },
  {
    id: 'overall',
    label: 'Tổng hợp XP',
    shortLabel: 'XP',
    icon: 'award',
    desc: 'Xếp hạng độ chăm chỉ theo XP (chỉ tăng, mùa giải reset mỗi tháng để ai cũng có cơ hội leo top).',
    titles: ['Quán Quân Mùa', 'Á Quân Mùa', 'Hạng Ba Mùa'],
    sortKey: 'xp_value',
    metricLabel: 'XP',
  },
  {
    id: 'time',
    label: 'Giờ học',
    shortLabel: 'Giờ học',
    icon: 'clock',
    desc: 'Tôn vinh những bạn dành thời gian ôn tập & Pomodoro bền bỉ nhất.',
    titles: ['Ong Chăm Chỉ', 'Bền Bỉ Vàng', 'Kiên Trì Bạc'],
    sortKey: 'total_minutes',
    metricLabel: 'phút',
  },
  {
    id: 'volume',
    label: 'Số bài đã làm',
    shortLabel: 'Số bài',
    icon: 'fileText',
    desc: 'Tổng số lượt đề đã hoàn thành và số câu hỏi đã chinh phục.',
    titles: ['Thần Tốc', 'Máy Giải Đề', 'Tiên Phong'],
    sortKey: 'attempts_score',
    metricLabel: 'bài',
  },
  {
    id: 'accuracy',
    label: 'Điểm trung bình',
    shortLabel: 'Điểm TB',
    icon: 'target',
    desc: 'Xếp hạng độ chuẩn xác (ưu tiên bạn hoàn thành từ 2 bài trở lên).',
    titles: ['Bất Bại', 'Chuẩn Xác', 'Sắc Bén'],
    sortKey: 'avg_score',
    metricLabel: '/10',
  },
  {
    id: 'improved',
    label: 'Tiến bộ nhất tuần',
    shortLabel: 'Tiến bộ',
    icon: 'sparkles',
    desc: 'Vinh danh bạn tăng điểm TB mạnh nhất so với giai đoạn trước — không chỉ tôn vinh người giỏi nhất!',
    titles: ['Sao Đang Lên', 'Bứt Phá', 'Nỗ Lực Vàng'],
    sortKey: 'improvement_delta',
    metricLabel: 'điểm',
  },
  {
    id: 'wrong_slayer',
    label: 'Diệt câu sai',
    shortLabel: 'Sửa sai',
    icon: 'refresh',
    desc: 'Chiến thần biến lỗi sai thành kiến thức vững vàng trong Sổ tay câu sai.',
    titles: ['Chiến Thần Sửa Sai', 'Kiên Cường', 'Vững Vàng'],
    sortKey: 'wrong_mastered',
    metricLabel: 'câu',
  },
  {
    id: 'streak',
    label: 'Chuỗi & Combo',
    shortLabel: 'Chuỗi',
    icon: 'flame',
    desc: 'Giữ lửa học tập mỗi ngày và đạt mạch trả lời đúng liên tiếp dài nhất.',
    titles: ['Ngọn Lửa Bất Diệt', 'Giữ Nhịp Đỉnh', 'Chuyên Cần'],
    sortKey: 'streak_power',
    metricLabel: 'ngày',
  },
  {
    id: 'flashcards',
    label: 'Flashcard',
    shortLabel: 'Thẻ nhớ',
    icon: 'cards',
    desc: 'Bậc thầy ghi nhớ công thức & từ vựng bằng thuật toán SM-2.',
    titles: ['Siêu Trí Nhớ', 'Bậc Thầy Thẻ', 'Ghi Nhớ Nhanh'],
    sortKey: 'cards_done',
    metricLabel: 'thẻ',
  },
];

export function currentSeasonKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

const SEASON_EPOCH_YEAR = 2026;
const SEASON_EPOCH_MONTH = 12;

export function getSeasonNumber(key = currentSeasonKey()) {
  const [yStr, mStr] = String(key).split('-');
  const y = Number(yStr) || SEASON_EPOCH_YEAR;
  const m = Number(mStr) || SEASON_EPOCH_MONTH;
  return Math.max(1, (y - SEASON_EPOCH_YEAR) * 12 + (m - SEASON_EPOCH_MONTH) + 1);
}

export function formatSeasonLabel(key = currentSeasonKey()) {
  const [yStr, mStr] = String(key).split('-');
  const y = Number(yStr) || SEASON_EPOCH_YEAR;
  const m = Number(mStr) || SEASON_EPOCH_MONTH;
  const num = getSeasonNumber(key);
  return `Mùa ${num} — ${String(m).padStart(2, '0')}/${y}`;
}

export function daysLeftInSeason() {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 86400000));
}

export function getTierByXp(xp) {
  const val = Math.max(0, Number(xp) || 0);
  let cur = TIERS[0];
  let next = null;
  for (let i = 0; i < TIERS.length; i++) {
    if (val >= TIERS[i].minXp) {
      cur = TIERS[i];
      next = TIERS[i + 1] || null;
    }
  }
  const progressPct = next
    ? Math.min(100, Math.max(0, Math.round(((val - cur.minXp) / (next.minXp - cur.minXp)) * 100)))
    : 100;
  const needed = next ? Math.max(0, next.minXp - val) : 0;
  return { ...cur, next, progressPct, needed };
}

export function getPublicDisplayName(profile) {
  if (!profile) return 'Học sinh';
  if (profile.use_nickname && profile.nickname && profile.nickname.trim()) {
    return profile.nickname.trim();
  }
  return profile.full_name || 'Học sinh';
}

export function formatStudyHours(totalMinutes) {
  const mins = Math.max(0, Math.round(Number(totalMinutes) || 0));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} phút`;
  if (m === 0) return `${h} giờ`;
  return `${h}g ${m}p`;
}

export function calculateQuestionXp(question, isCorrect, currentCombo = 0) {
  if (!isCorrect) return 2;
  const base = question?.difficulty === 'hard' ? 15 : question?.difficulty === 'easy' ? 8 : 10;
  const comboBonus = currentCombo >= 10 ? 15 : currentCombo >= 5 ? 10 : currentCombo >= 3 ? 5 : 0;
  return base + comboBonus;
}

export function calculateAttemptXpBreakdown(questions, answers, mode = 'exam') {
  let baseXp = 0;
  let comboXp = 0;
  let correctCount = 0;
  let curCombo = 0;
  let maxCombo = 0;

  for (const q of questions || []) {
    const a = answers?.[q.id];
    const has = a !== undefined && a !== null && String(a).trim() !== '';
    if (q.type === 'tf4') {
      const parse = (raw) => {
        const str = String(raw ?? '').trim();
        const toks = str.includes(',') ? str.split(',') : str.split('');
        return [0, 1, 2, 3].map((i) => {
          const v = String(toks[i] ?? '').trim().toUpperCase();
          return v === 'T' || v === 'TRUE' ? 'T' : (v === 'F' || v === 'FALSE' ? 'F' : '');
        });
      };
      const exp = parse(q.correct_answer);
      const act = parse(a);
      const matched = [0, 1, 2, 3].filter((i) => act[i] !== '' && act[i] === exp[i]).length;
      if (matched === 4) {
        correctCount += 1;
        curCombo += 1;
        if (curCombo > maxCombo) maxCombo = curCombo;
        baseXp += 20;
        comboXp += curCombo >= 10 ? 15 : curCombo >= 5 ? 10 : curCombo >= 3 ? 5 : 0;
      } else {
        curCombo = 0;
        baseXp += matched * 4 + 2;
      }
      continue;
    }
    let ok = false;
    if (has) {
      if (q.type === 'mcq') ok = String(a).trim() === String(q.correct_answer).trim();
      else if (q.type === 'tf') ok = String(a).trim().toLowerCase() === String(q.correct_answer).trim().toLowerCase();
      else {
        const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(/,/g, '.');
        ok = String(q.correct_answer || '').split('|').map(norm).filter(Boolean).includes(norm(a));
      }
    }
    if (ok) {
      correctCount += 1;
      curCombo += 1;
      if (curCombo > maxCombo) maxCombo = curCombo;
      const b = q.difficulty === 'hard' ? 15 : q.difficulty === 'easy' ? 8 : 10;
      const cb = curCombo >= 10 ? 15 : curCombo >= 5 ? 10 : curCombo >= 3 ? 5 : 0;
      baseXp += b;
      comboXp += cb;
    } else {
      curCombo = 0;
      baseXp += 2;
    }
  }

  const completionBonus = questions?.length ? 25 : 0;
  const perfectBonus = questions?.length >= 3 && correctCount === questions.length ? 40 : 0;
  const reviewBonus = mode === 'wrong_review' ? correctCount * 10 : 0;
  const totalXp = baseXp + comboXp + completionBonus + perfectBonus + reviewBonus;

  return { baseXp, comboXp, completionBonus, perfectBonus, reviewBonus, totalXp, maxCombo };
}

export function generateChallengeCode(subjectCode = 'THI') {
  const prefix = String(subjectCode || 'THI').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 4) || 'THI';
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let rand = '';
  for (let i = 0; i < 4; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}-${rand}`;
}

export function getCategoryMetricDisplay(categoryId, row) {
  switch (categoryId) {
    case 'elo': {
      const rated = Number(row.rated_attempts_count || 0);
      const rk = getCodeforcesRank(row.elo_rating || 1200, rated);
      return {
        main: rated > 0 ? `${Math.round(Number(row.elo_rating || 1200))}` : 'Unrated',
        sub: rated > 0 ? `${rk.name} • Max ${Math.round(Number(row.elo_max || row.elo_rating || 1200))}` : 'Chưa thi tính Elo',
      };
    }
    case 'overall':
      return { main: `${Number(row.xp_value || 0).toLocaleString('vi-VN')} XP`, sub: formatSeasonLabel() };
    case 'time':
      return { main: formatStudyHours(row.total_minutes), sub: `${row.questions_done || 0} câu đã làm` };
    case 'volume':
      return { main: `${row.attempts_count || 0} bài`, sub: `${row.questions_done || 0} câu hỏi` };
    case 'accuracy':
      return {
        main: row.attempts_count > 0 ? `${Number(row.avg_score || 0).toFixed(2)}` : '—',
        sub: row.attempts_count >= 2 ? `${row.attempts_count} bài đã chấm` : `${row.attempts_count} bài (ưu tiên ≥2)`,
      };
    case 'improved': {
      const d = Number(row.improvement_delta || 0);
      return {
        main: `${d >= 0 ? '+' : ''}${d.toFixed(2)} đ`,
        sub: 'So với giai đoạn trước',
      };
    }
    case 'wrong_slayer':
      return { main: `${row.wrong_mastered || 0} câu`, sub: 'Đã khắc phục xong' };
    case 'streak':
      return { main: `${row.streak_count || 0} ngày`, sub: `Combo max: x${row.best_combo || 0}` };
    case 'flashcards':
      return { main: `${row.cards_done || 0} thẻ`, sub: `Lặp lại ngắt quãng` };
    default:
      return { main: `${row.xp_value || 0}`, sub: '' };
  }
}

export function sortRowsByCategory(rows, categoryId, scope = 'season') {
  const enriched = rows.map((r) => ({
    ...r,
    xp_value: scope === 'all' ? Number(r.xp_total || 0) : Number(r.xp_season || 0),
    attempts_score: Number(r.attempts_count || 0) * 1000 + Number(r.questions_done || 0),
    streak_power: Number(r.streak_count || 0) * 100 + Number(r.best_combo || 0),
  }));

  enriched.sort((a, b) => {
    if (categoryId === 'elo') {
      const aRated = Number(a.rated_attempts_count || 0) > 0 ? 1 : 0;
      const bRated = Number(b.rated_attempts_count || 0) > 0 ? 1 : 0;
      if (aRated !== bRated) return bRated - aRated;
      const diff = Number(b.elo_rating || 1200) - Number(a.elo_rating || 1200);
      if (diff !== 0) return diff;
      return Number(b.xp_total || 0) - Number(a.xp_total || 0);
    }
    if (categoryId === 'accuracy') {
      const aQual = (a.attempts_count || 0) >= 2 ? 1 : 0;
      const bQual = (b.attempts_count || 0) >= 2 ? 1 : 0;
      if (aQual !== bQual) return bQual - aQual;
      if (Number(b.avg_score || 0) !== Number(a.avg_score || 0)) {
        return Number(b.avg_score || 0) - Number(a.avg_score || 0);
      }
      return (b.attempts_count || 0) - (a.attempts_count || 0);
    }
    const keyMap = {
      overall: 'xp_value',
      time: 'total_minutes',
      volume: 'attempts_score',
      improved: 'improvement_delta',
      wrong_slayer: 'wrong_mastered',
      streak: 'streak_power',
      flashcards: 'cards_done',
    };
    const key = keyMap[categoryId] || 'xp_value';
    const diff = Number(b[key] || 0) - Number(a[key] || 0);
    if (diff !== 0) return diff;
    return Number(b.xp_total || 0) - Number(a.xp_total || 0);
  });

  return enriched;
}
