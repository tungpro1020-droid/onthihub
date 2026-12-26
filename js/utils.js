/**
 * General utilities, grading helpers, and SM-2 spaced repetition algorithm
 */

export function uid(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

export function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function daysAgoIso(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDateTimeVi(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDateVi(isoDate) {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}`;
}

export function getInitials(name) {
  const clean = String(name || 'H S').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function difficultyLabel(level) {
  const map = {
    easy: { label: 'Dễ', cls: 'badge-success' },
    medium: { label: 'Trung bình', cls: 'badge-warning' },
    hard: { label: 'Khó', cls: 'badge-danger' },
  };
  return map[level] || map.medium;
}

export const EXAM_TERMS = [
  { id: 'GHK1', label: 'GHK I', fullLabel: 'Giữa học kỳ I', cls: 'badge-info' },
  { id: 'CK1', label: 'CKI', fullLabel: 'Cuối học kỳ I', cls: 'badge-primary' },
  { id: 'GHK2', label: 'GHK II', fullLabel: 'Giữa học kỳ II', cls: 'badge-warning' },
  { id: 'CK2', label: 'CKII', fullLabel: 'Cuối học kỳ II', cls: 'badge-danger' },
  { id: 'OTHER', label: 'Khác', fullLabel: 'Đề luyện tập khác', cls: 'badge-neutral' },
];

export function examTermInfo(term) {
  return EXAM_TERMS.find((t) => t.id === term) || EXAM_TERMS[4];
}

export function normalizeSearchText(value) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeKeywordsList(raw) {
  const arr = Array.isArray(raw)
    ? raw
    : String(raw ?? '').split(/[,;\r\n]+/);
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const clean = String(item ?? '').trim().slice(0, 60);
    if (!clean) continue;
    const key = normalizeSearchText(clean) || clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 25) break;
  }
  return out;
}

export function matchesKeywordSearch(rawQuery, fields = []) {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) return true;
  const hay = normalizeSearchText(fields.flat().filter(Boolean).join(' '));
  if (!hay) return false;
  if (hay.includes(normQuery)) return true;
  const tokens = normQuery.split(' ').filter(Boolean);
  return tokens.every((tok) => hay.includes(tok));
}

export function keywordMatchesQuery(keyword, rawQuery) {
  const normQuery = normalizeSearchText(rawQuery);
  const normKw = normalizeSearchText(keyword);
  if (!normQuery || !normKw) return false;
  if (normKw.includes(normQuery)) return true;
  const tokens = normQuery.split(' ').filter(Boolean);
  return tokens.length > 0 && tokens.some((tok) => tok.length >= 2 && normKw.includes(tok));
}

export function questionTypeLabel(type) {
  const map = {
    mcq: 'Trắc nghiệm 4 lựa chọn',
    tf: 'Đúng / Sai',
    tf4: 'Đúng / Sai (4 ý a–d)',
    short: 'Trả lời ngắn',
    writing: 'Writing (Viết lại câu)',
    essay: 'Tự luận (Chấm theo ý)',
  };
  return map[type] || 'Trắc nghiệm';
}

export function stripViAccents(str) {
  return String(str ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

export function countWords(text) {
  const s = String(text ?? '').trim();
  if (!s) return 0;
  return s.split(/\s+/).filter(Boolean).length;
}

export function normalizeRubricList(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label ?? '').trim().slice(0, 180);
    const kwsRaw = Array.isArray(item.keywords)
      ? item.keywords
      : String(item.keywords ?? '').split(/[,;\r\n]+/);
    const keywords = [];
    const seen = new Set();
    for (const kw of kwsRaw) {
      const clean = String(kw ?? '').trim().slice(0, 80);
      if (!clean) continue;
      const key = stripViAccents(clean);
      if (seen.has(key)) continue;
      seen.add(key);
      keywords.push(clean);
      if (keywords.length >= 20) break;
    }
    if (!label && !keywords.length) continue;
    const weight = Math.max(0.1, Math.min(20, Number(item.weight) || 1));
    const minHits = Math.max(1, Math.min(Math.max(1, keywords.length || 1), Math.round(Number(item.min_hits) || 1)));
    out.push({
      id: String(item.id || `c${i + 1}`).trim().slice(0, 40),
      label: label || `Ý ${i + 1}`,
      keywords,
      min_hits: minHits,
      weight,
    });
    if (out.length >= 15) break;
  }
  return out;
}

export function gradeEssayRubricLocal(rubric, answer) {
  const list = Array.isArray(rubric) ? rubric : [];
  if (!list.length) {
    return { isCorrect: false, scoreRatio: 0, matchedCount: 0, totalCriteria: 0, breakdown: [] };
  }
  const cleanPunct = (s) => String(s ?? '')
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}<>/\\|~`@#$%^&*_+=\n\r\t-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const ansLower = cleanPunct(answer);
  const ansPlain = stripViAccents(ansLower);
  let sumWeight = 0;
  let sumEarned = 0;
  let metCount = 0;
  const breakdown = [];

  for (let i = 0; i < list.length; i++) {
    const c = list[i] || {};
    const kws = Array.isArray(c.keywords) ? c.keywords : [];
    const weight = Math.max(0.1, Number(c.weight) || 1);
    const minHits = Math.max(1, Math.min(Math.max(1, kws.length), Number(c.min_hits) || 1));
    const matched = [];
    const missing = [];

    for (const kwRaw of kws) {
      const kwClean = cleanPunct(kwRaw);
      if (!kwClean) continue;
      const kwPlain = stripViAccents(kwClean);
      let hit = false;
      if (ansLower) {
        if (kwPlain.length <= 2) {
          hit = ` ${ansLower} `.includes(` ${kwClean} `) || ` ${ansPlain} `.includes(` ${kwPlain} `);
        } else {
          hit = ansLower.includes(kwClean) || ansPlain.includes(kwPlain);
        }
      }
      if (hit) matched.push(String(kwRaw).trim());
      else missing.push(String(kwRaw).trim());
    }

    const hits = matched.length;
    let status = 'missing';
    let ratio = 0;
    if (kws.length > 0 && hits >= minHits) {
      status = 'met';
      ratio = 1;
      metCount += 1;
    } else if (hits > 0) {
      status = 'partial';
      ratio = Math.min(0.8, Number((hits / minHits).toFixed(4)));
    }
    sumWeight += weight;
    sumEarned += weight * ratio;
    breakdown.push({
      id: c.id || `c${i + 1}`,
      label: c.label || `Ý ${i + 1}`,
      status,
      hits,
      min_hits: minHits,
      weight,
      score_ratio: ratio,
      matched_keywords: matched,
      missing_keywords: missing,
    });
  }

  const scoreRatio = sumWeight > 0 ? Math.min(1, Math.max(0, Number((sumEarned / sumWeight).toFixed(4)))) : 0;
  return {
    isCorrect: scoreRatio >= 0.7,
    scoreRatio,
    matchedCount: metCount,
    totalCriteria: list.length,
    breakdown,
  };
}

export function buildDeepLinkUrl(routePath) {
  const clean = String(routePath || '').replace(/^#?\/?/, '');
  return `${window.location.origin}${window.location.pathname}#/${clean}`;
}

export async function copyTextToClipboard(text) {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export const TF4_POINTS = [0, 0.1, 0.25, 0.5, 1.0];

export function getTf4Parts(raw) {
  if (Array.isArray(raw)) {
    return [0, 1, 2, 3].map((i) => {
      const v = String(raw[i] ?? '').trim().toUpperCase();
      return v === 'T' || v === 'TRUE' ? 'T' : (v === 'F' || v === 'FALSE' ? 'F' : '');
    });
  }
  const str = String(raw ?? '').trim();
  if (!str) return ['', '', '', ''];
  const tokens = str.includes(',') ? str.split(',') : str.split('');
  return [0, 1, 2, 3].map((i) => {
    const v = String(tokens[i] ?? '').trim().toUpperCase();
    return v === 'T' || v === 'TRUE' ? 'T' : (v === 'F' || v === 'FALSE' ? 'F' : '');
  });
}

export function isQuestionAnswered(question, userAnswer) {
  if (userAnswer === undefined || userAnswer === null) return false;
  if (question.type === 'tf4') {
    return getTf4Parts(userAnswer).every((v) => v === 'T' || v === 'F');
  }
  return String(userAnswer).trim() !== '';
}

export function evaluateQuestion(question, userAnswer, useThptWeights = false) {
  const maxPoints = question.type === 'tf4' ? 1.0 : (useThptWeights ? 0.25 : 1.0);
  if (question.type === 'tf4') {
    const expected = getTf4Parts(question.correct_answer);
    const actual = getTf4Parts(userAnswer);
    const answeredCount = actual.filter((v) => v === 'T' || v === 'F').length;
    const matches = [0, 1, 2, 3].map((i) => actual[i] !== '' && actual[i] === expected[i]);
    const correctSubs = matches.filter(Boolean).length;
    const earnedPoints = TF4_POINTS[correctSubs] || 0;
    return {
      answered: answeredCount === 4,
      partialAnswered: answeredCount > 0,
      isCorrect: correctSubs === 4,
      correctSubs,
      tf4Matches: matches,
      earnedPoints,
      maxPoints: 1.0,
    };
  }
  const answered = userAnswer !== undefined && userAnswer !== null && String(userAnswer).trim() !== '';
  if (question.type === 'essay') {
    const rubric = question.essay_rubric || [];
    const graded = answered
      ? gradeEssayRubricLocal(rubric, userAnswer)
      : { isCorrect: false, scoreRatio: 0, matchedCount: 0, breakdown: gradeEssayRubricLocal(rubric, '').breakdown };
    return {
      answered,
      partialAnswered: answered,
      isCorrect: graded.isCorrect,
      correctSubs: graded.matchedCount,
      tf4Matches: null,
      earnedPoints: Number((maxPoints * graded.scoreRatio).toFixed(2)),
      maxPoints,
      scoreRatio: graded.scoreRatio,
      essayBreakdown: graded.breakdown,
    };
  }
  const isCorrect = answered && checkAnswer(question, userAnswer);
  return {
    answered,
    partialAnswered: answered,
    isCorrect,
    correctSubs: isCorrect ? 1 : 0,
    tf4Matches: null,
    earnedPoints: isCorrect ? maxPoints : 0,
    maxPoints,
  };
}

export function calculateExamScore(questions, answers) {
  const hasTf4 = (questions || []).some((q) => q.type === 'tf4');
  let earned = 0;
  let maxTotal = 0;
  for (const q of questions || []) {
    const res = evaluateQuestion(q, answers?.[q.id], hasTf4);
    earned += res.earnedPoints;
    maxTotal += res.maxPoints;
  }
  if (maxTotal <= 0) return { score: 0, earned: 0, maxTotal: 0 };
  const score = Math.min(10, (earned / maxTotal) * 10);
  return { score: Number(score.toFixed(2)), earned: Number(earned.toFixed(2)), maxTotal: Number(maxTotal.toFixed(2)) };
}

export function normalizeShortAnswer(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/,/g, '.');
}

export function normalizeWritingAnswer(val) {
  let v = String(val ?? '').trim().toLowerCase();
  if (!v) return '';
  v = v.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
  v = v.replace(/[\u2013\u2014-]/g, ' ');
  const rules = [
    [/\bcannot\b/g, 'can not'],
    [/\bcan't\b/g, 'can not'],
    [/\bwon't\b/g, 'will not'],
    [/\bshan't\b/g, 'shall not'],
    [/\bhasn't\b/g, 'has not'],
    [/\bhaven't\b/g, 'have not'],
    [/\bhadn't\b/g, 'had not'],
    [/\bisn't\b/g, 'is not'],
    [/\baren't\b/g, 'are not'],
    [/\bwasn't\b/g, 'was not'],
    [/\bweren't\b/g, 'were not'],
    [/\bdon't\b/g, 'do not'],
    [/\bdoesn't\b/g, 'does not'],
    [/\bdidn't\b/g, 'did not'],
    [/\bwouldn't\b/g, 'would not'],
    [/\bshouldn't\b/g, 'should not'],
    [/\bcouldn't\b/g, 'could not'],
    [/\bmustn't\b/g, 'must not'],
    [/\bneedn't\b/g, 'need not'],
    [/\boughtn't\b/g, 'ought not'],
    [/'m\b/g, ' am'],
    [/'re\b/g, ' are'],
    [/'ve\b/g, ' have'],
    [/'ll\b/g, ' will'],
  ];
  for (const [re, rep] of rules) v = v.replace(re, rep);
  return v.replace(/[.,!?;:"()[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function checkAnswer(question, userAnswer) {
  if (userAnswer === undefined || userAnswer === null || String(userAnswer).trim() === '') {
    return false;
  }
  if (question.type === 'tf4') {
    const expected = getTf4Parts(question.correct_answer);
    const actual = getTf4Parts(userAnswer);
    return [0, 1, 2, 3].every((i) => actual[i] !== '' && actual[i] === expected[i]);
  }
  if (question.type === 'mcq') {
    return String(userAnswer).trim() === String(question.correct_answer).trim();
  }
  if (question.type === 'tf') {
    return String(userAnswer).trim().toLowerCase() === String(question.correct_answer).trim().toLowerCase();
  }
  if (question.type === 'writing') {
    const normA = normalizeWritingAnswer(userAnswer);
    const accepted = String(question.correct_answer || '')
      .split('|')
      .map(normalizeWritingAnswer)
      .filter(Boolean);
    return Boolean(normA && accepted.includes(normA));
  }
  // short answer: accept multiple alternatives separated by '|'
  const accepted = String(question.correct_answer || '')
    .split('|')
    .map(normalizeShortAnswer)
    .filter(Boolean);
  return accepted.includes(normalizeShortAnswer(userAnswer));
}

export function formatAnswerText(question, rawAnswer) {
  if (question.type === 'tf4') {
    const parts = getTf4Parts(rawAnswer);
    if (parts.every((p) => !p)) return 'Chưa trả lời';
    return ['a', 'b', 'c', 'd']
      .map((lbl, i) => `${lbl}) ${parts[i] === 'T' ? 'Đúng' : parts[i] === 'F' ? 'Sai' : '—'}`)
      .join(' • ');
  }
  if (rawAnswer === undefined || rawAnswer === null || String(rawAnswer).trim() === '') {
    return 'Chưa trả lời';
  }
  if (question.type === 'mcq') {
    const idx = Number(rawAnswer);
    const letter = ['A', 'B', 'C', 'D'][idx];
    const opt = Array.isArray(question.options) ? question.options[idx] : '';
    return letter ? `${letter}. ${opt ?? ''}` : String(rawAnswer);
  }
  if (question.type === 'tf') {
    return String(rawAnswer).toLowerCase() === 'true' ? 'Đúng' : 'Sai';
  }
  // For displaying correct answer of short type, show primary accepted value
  return String(rawAnswer).split('|')[0];
}

export function downloadFile(filename, content, mimeType = 'application/json;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * SM-2 Spaced Repetition Algorithm
 * quality: 1 = Quên (Again), 2 = Khó (Hard), 3 = Tốt (Good), 4 = Dễ (Easy)
 */
export function computeSM2(prev, quality) {
  let repetitions = Number(prev?.repetitions ?? 0);
  let intervalDays = Number(prev?.interval_days ?? 0);
  let easeFactor = Number(prev?.ease_factor ?? 2.5);
  let lapses = Number(prev?.lapses ?? 0);

  if (quality <= 1) {
    repetitions = 0;
    intervalDays = 0; // review again very soon (10 min in UI)
    lapses += 1;
    easeFactor = Math.max(1.3, +(easeFactor - 0.2).toFixed(2));
  } else if (quality === 2) {
    if (repetitions === 0) {
      intervalDays = 1;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
    }
    repetitions += 1;
    easeFactor = Math.max(1.3, +(easeFactor - 0.14).toFixed(2));
  } else if (quality === 3) {
    if (repetitions === 0) intervalDays = 1;
    else if (repetitions === 1) intervalDays = 4;
    else intervalDays = Math.round(intervalDays * easeFactor);
    repetitions += 1;
  } else {
    if (repetitions === 0) intervalDays = 4;
    else if (repetitions === 1) intervalDays = 7;
    else intervalDays = Math.round(intervalDays * easeFactor * 1.3);
    repetitions += 1;
    easeFactor = Math.min(3.0, +(easeFactor + 0.15).toFixed(2));
  }

  const due = new Date();
  if (intervalDays === 0) {
    due.setMinutes(due.getMinutes() + 10);
  } else {
    due.setDate(due.getDate() + intervalDays);
  }

  return {
    repetitions,
    interval_days: intervalDays,
    ease_factor: easeFactor,
    lapses,
    due_at: due.toISOString(),
    last_reviewed_at: new Date().toISOString(),
  };
}

export function previewSM2Label(prev, quality) {
  const next = computeSM2(prev, quality);
  if (next.interval_days === 0) return '10 phút';
  if (next.interval_days === 1) return '1 ngày';
  if (next.interval_days < 30) return `${next.interval_days} ngày`;
  const months = Math.round(next.interval_days / 30);
  return `${months} tháng`;
}

export function parseAudioScriptTurns(script) {
  const lines = String(script || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const turns = [];
  for (const line of lines) {
    const m = line.match(/^([A-Za-z][A-Za-z\s.]{0,24}):\s*(.+)$/);
    if (m) {
      const speaker = m[1].trim();
      const lower = speaker.toLowerCase();
      const gender = /\b(woman|host|mai|girl|female|ms|mrs|announcer)\b/.test(lower)
        ? 'female'
        : /\b(man|dr|kinsley|kevin|boy|male|mr|reporter|presenter)\b/.test(lower)
          ? 'male'
          : 'neutral';
      turns.push({ speaker, text: m[2].trim(), gender });
    } else {
      turns.push({ speaker: '', text: line, gender: 'neutral' });
    }
  }
  return turns;
}

export function speakText(text, lang = 'en-US') {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(text || '').replace(/\$|\*/g, ''));
    utter.lang = lang;
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

export function computeUpdatedStreak(profile) {
  const today = todayIsoDate();
  const yesterday = daysAgoIso(1);
  if (profile.last_study_date === today) {
    return {
      streak_count: Math.max(1, Number(profile.streak_count || 0)),
      longest_streak: Math.max(Number(profile.longest_streak || 0), Number(profile.streak_count || 1)),
      last_study_date: today,
    };
  }
  const nextStreak = profile.last_study_date === yesterday ? Number(profile.streak_count || 0) + 1 : 1;
  return {
    streak_count: nextStreak,
    longest_streak: Math.max(Number(profile.longest_streak || 0), nextStreak),
    last_study_date: today,
  };
}

export function getEffectiveStreak(profile) {
  if (!profile || !profile.last_study_date) return 0;
  const today = todayIsoDate();
  const yesterday = daysAgoIso(1);
  const twoDaysAgo = daysAgoIso(2);
  if (profile.last_study_date >= yesterday || profile.last_study_date === today) {
    return Math.max(0, Number(profile.streak_count || 0));
  }
  if (profile.last_study_date === twoDaysAgo && Number(profile.streak_shields || 0) > 0) {
    return Math.max(0, Number(profile.streak_count || 0));
  }
  return 0;
}

export function isWrongItemMastered(item) {
  return Boolean(item?.verified_mastered || item?.manual_mastered || item?.mastered);
}

const BAD_NICK_TOKENS = new Set([
  'dm','dmm','dcm','dkm','dkmm','dcmm','vl','vcl','vkl','cl','cc','cmm','cmn','clgt',
  'loz','lz','lon','cac','buoi','dit','djt','du','chich','duma','dume','ditme','ditconme',
  'concac','cailon','occho','chode','matday','khonnan','condi','cave','ngu',
  'fuck','fck','fuk','fucking','fucker','shit','shjt','bitch','dick','pussy','cunt','slut','whore',
  'asshole','motherfucker','nigger','nigga','faggot','porn','sex','hentai','wtf','stfu',
  'rape','hitler','nazi',
]);
const BAD_NICK_COMPACT = [
  'vcl','vkl','dmm','dcm','dkm','dkmm','dcmm','cmm','clgt',
  'ditme','ditconme','duma','dume','dumamay','concac','cailon','occho','thangcho',
  'concho','chode','matday','khonnan','condi','buoito','lonma',
  'motherfucker','asshole','bitchass','nigger','faggot','pornhub','xnxx','xvideos',
  'hentai','fuckyou','fucky0u','cocksucker','blowjob','handjob','fck','fuk',
];
const IMPERSONATE_TOKENS = new Set(['admin','administrator','mod','moderator','staff','system','official','owner','root']);
const IMPERSONATE_COMPACT = ['admin','administrator','quantrivien','banquantri','onthihub','hethong','giaovien','thaytung','dothanhtung'];

export function validateNickname(raw, isAdmin = false) {
  const clean = String(raw ?? '').trim();
  if (!clean) return null;
  if (clean.length < 2) return 'Biệt danh phải có ít nhất 2 ký tự.';
  if (clean.length > 28) return 'Biệt danh tối đa 28 ký tự.';
  if (/[\x00-\x1F\x7F<>&"'`;/\\]/.test(clean)) {
    return 'Biệt danh không được chứa ký tự đặc biệt như < > " \' ; / \\.';
  }

  const noAcc = clean.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  const leet = noAcc.replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't').replace(/@/g, 'a').replace(/\$/g, 's');
  const spaced = noAcc.replace(/[^a-z0-9]+/g, ' ').trim();
  const leetSpaced = leet.replace(/[^a-z]+/g, ' ').trim();
  const compact = noAcc.replace(/[^a-z0-9]+/g, '');
  const leetCompact = leet.replace(/[^a-z]+/g, '').replace(/(.)\1{2,}/g, '$1');

  if (!compact) return 'Biệt danh phải chứa ít nhất chữ cái hoặc chữ số.';

  if (
    ['dm','vl','cl','cc','lz','loz','djt','dit'].includes(compact) ||
    ['dm','vl','cl','cc','loz','dit','fck','fuk'].includes(leetCompact) ||
    /(^| )(d m|v l|c l|c c|v c l|v k l|d m m|d c m|d k m|c m m|l o z|l o n|c a c|d i t|f c k)( |$)/.test(spaced) ||
    /(f[^a-z0-9]+u?[^a-z0-9]*c[^a-z0-9]*k|s[^a-z0-9]*h[^a-z0-9]*i[^a-z0-9]*t|d[^a-z0-9]+i[^a-z0-9]*t|l[^a-z0-9]+o[^a-z0-9]*n|c[^a-z0-9]+a[^a-z0-9]*c)/.test(noAcc)
  ) {
    return 'Biệt danh chứa từ ngữ không phù hợp. Vui lòng chọn tên khác lịch sự hơn.';
  }

  for (const tok of [...spaced.split(' '), ...leetSpaced.split(' ')]) {
    if (!tok) continue;
    if (BAD_NICK_TOKENS.has(tok)) return 'Biệt danh chứa từ ngữ không phù hợp. Vui lòng chọn tên khác lịch sự hơn.';
    if (!isAdmin && IMPERSONATE_TOKENS.has(tok)) return 'Không được đặt biệt danh mạo danh Quản trị viên / hệ thống.';
  }
  for (const bad of BAD_NICK_COMPACT) {
    if (compact.includes(bad) || leetCompact.includes(bad)) {
      return 'Biệt danh chứa từ ngữ tục tĩu hoặc không phù hợp. Vui lòng đổi tên khác.';
    }
  }
  if (!isAdmin) {
    for (const imp of IMPERSONATE_COMPACT) {
      if (compact.includes(imp) || leetCompact.includes(imp)) {
        return 'Không được đặt biệt danh mạo danh Admin, giáo viên hoặc ÔnThiHub.';
      }
    }
  }
  return null;
}

/**
 * Smart Quick-Text parser for Vietnamese teachers entering exams.
 * Supports blocks separated by "Câu:" / "Câu 1:" / "Bài 1:"
 */
export function parseQuickTextQuestions(rawText, defaults = {}) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  // Split whenever a line begins with Câu [số]: or Câu:
  const chunks = text
    .split(/(?=(?:^|\n)\s*(?:Câu|Bài)\s*\d*\s*[:.])/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const parsed = [];
  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;

    let contentLines = [];
    const options = [];
    let answer = '';
    let explanationLines = [];
    let hint = '';
    let section = 'content';

    for (const line of lines) {
      const cleanFirst = contentLines.length === 0 && section === 'content'
        ? line.replace(/^(?:Câu|Bài)\s*\d*\s*[:.]\s*/i, '')
        : line;

      const optMatch = line.match(/^([A-D])\s*[.)]\s*(.+)$/i);
      const ansMatch = line.match(/^(?:Đáp án|ĐA|Answer|Key)\s*[:.]\s*(.+)$/i);
      const expMatch = line.match(/^(?:Lời giải|Giải thích|Giải|Explanation)\s*[:.]\s*(.*)$/i);
      const hintMatch = line.match(/^(?:Gợi ý|Hint)\s*[:.]\s*(.+)$/i);

      if (expMatch) {
        section = 'explanation';
        if (expMatch[1]) explanationLines.push(expMatch[1].trim());
      } else if (ansMatch) {
        answer = ansMatch[1].trim();
        section = 'meta';
      } else if (hintMatch) {
        hint = hintMatch[1].trim();
        section = 'meta';
      } else if (optMatch && section !== 'explanation') {
        const idx = 'ABCD'.indexOf(optMatch[1].toUpperCase());
        options[idx] = optMatch[2].trim();
        section = 'options';
      } else if (section === 'explanation') {
        explanationLines.push(line);
      } else if (section === 'content') {
        contentLines.push(cleanFirst);
      }
    }

    const content = contentLines.join('\n').trim();
    if (!content) continue;

    let type = 'short';
    let finalOptions = [];
    let finalCorrect = answer;

    if (options.filter(Boolean).length >= 2) {
      type = 'mcq';
      finalOptions = [0, 1, 2, 3].map((i) => options[i] || `Lựa chọn ${'ABCD'[i]}`);
      const letterIdx = 'ABCD'.indexOf(answer.toUpperCase().charAt(0));
      finalCorrect = letterIdx >= 0 ? String(letterIdx) : '0';
    } else if (/^(đúng|dung|true|đ)$/i.test(answer)) {
      type = 'tf';
      finalCorrect = 'true';
    } else if (/^(sai|false|s)$/i.test(answer)) {
      type = 'tf';
      finalCorrect = 'false';
    }

    parsed.push({
      id: uid('q'),
      subject_id: defaults.subject_id || 'toan',
      topic_id: defaults.topic_id || '',
      exam_id: defaults.exam_id || null,
      type,
      difficulty: defaults.difficulty || 'medium',
      content,
      options: finalOptions,
      correct_answer: finalCorrect || (type === 'mcq' ? '0' : ''),
      explanation: explanationLines.join('\n').trim(),
      hint,
      is_published: true,
    });
  }

  return parsed;
}
