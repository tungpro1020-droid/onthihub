/**
 * Unified Data Layer for ÔnThiHub
 * Automatically uses Supabase when configured in js/config.js,
 * otherwise runs seamlessly in LocalStorage Demo Mode so every feature works offline/out-of-the-box.
 */
import { APP_CONFIG, isSupabaseConfigured } from './config.js';
import {
  buildDemoChallengeEntries,
  buildDemoChallenges,
  buildDemoPeerAttempts,
  buildDemoPeerSessions,
  buildDemoPeerUsers,
  buildDemoPeerWrong,
  buildDemoSeedState,
  SEED_SUBJECTS,
  SEED_TOPICS,
} from './seed-data.js';
import {
  currentSeasonKey,
  DAILY_XP_CAP,
  generateChallengeCode,
  getPublicDisplayName,
  MAX_STREAK_SHIELDS,
  SHIELD_COST_XP,
} from './gamification.js';
import {
  checkAnswer,
  computeSM2,
  computeUpdatedStreak,
  daysAgoIso,
  evaluateQuestion,
  normalizeKeywordsList,
  normalizeRubricList,
  todayIsoDate,
  uid,
} from './utils.js';

const STORAGE_KEY = 'onthihub_local_db_v1';

let supabaseClient = null;
let mode = 'demo'; // 'demo' | 'supabase'

async function sha256Hex(str) {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Minimal fallback hash for non-HTTPS local contexts
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fb-${(h >>> 0).toString(16)}`;
}

function readLocalDb() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.subjects) && Array.isArray(parsed.users)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

function writeLocalDb(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

async function ensureLocalDb() {
  let db = readLocalDb();
  if (!db) {
    db = buildDemoSeedState();
    db.users[0].password_hash = await sha256Hex('123456::onthihub');
    db.users[1].password_hash = await sha256Hex('admin123::onthihub');
    writeLocalDb(db);
    return db;
  }

  let dirty = false;
  const sKey = currentSeasonKey();
  if (db.users?.[0] && !db.users[0].password_hash) {
    db.users[0].password_hash = await sha256Hex('123456::onthihub');
    if (db.users[1]) db.users[1].password_hash = await sha256Hex('admin123::onthihub');
    dirty = true;
  }

  // Migrate existing demo user records with gamification fields
  for (const u of db.users || []) {
    if (u.xp_total === undefined) {
      u.xp_total = u.id === 'demo-student' ? 1180 : u.id === 'demo-admin' ? 2650 : 0;
      u.xp_season = u.id === 'demo-student' ? 940 : u.id === 'demo-admin' ? 1400 : 0;
      u.season_key = sKey;
      u.best_combo = u.id === 'demo-student' ? 7 : u.id === 'demo-admin' ? 12 : 0;
      u.streak_shields = u.id === 'demo-student' ? 1 : u.id === 'demo-admin' ? 2 : 0;
      u.nickname = u.nickname || (u.id === 'demo-student' ? 'MinhAnh2k9' : '');
      u.use_nickname = Boolean(u.use_nickname);
      u.show_on_leaderboard = u.role !== 'admin';
      u.favorite_subject_id = u.favorite_subject_id || 'toan';
      dirty = true;
    }
  }

  // Add rich sample peers for existing local sessions if not yet added
  if (!db.users.some((u) => u.id === 'demo-peer-1')) {
    db.users.push(...buildDemoPeerUsers());
    db.attempts.push(...buildDemoPeerAttempts());
    db.study_sessions.push(...buildDemoPeerSessions());
    db.wrong_answers.push(...buildDemoPeerWrong());
    dirty = true;
  }
  if (!Array.isArray(db.challenges)) {
    db.challenges = buildDemoChallenges();
    dirty = true;
  }
  if (!Array.isArray(db.challenge_entries)) {
    db.challenge_entries = buildDemoChallengeEntries();
    dirty = true;
  }

  // Sync any newly added default subjects/topics without overwriting user edits
  for (const s of SEED_SUBJECTS) {
    if (!db.subjects.some((x) => x.id === s.id)) {
      db.subjects.push({ ...s });
      dirty = true;
    }
  }
  for (const t of SEED_TOPICS) {
    if (!db.topics.some((x) => x.id === t.id)) {
      db.topics.push({ ...t });
      dirty = true;
    }
  }

  if (dirty) writeLocalDb(db);
  return db;
}

function sanitizeUser(u) {
  if (!u) return null;
  const { password_hash, ...safe } = u;
  void password_hash;
  return safe;
}

export async function initDatabase() {
  if (isSupabaseConfigured()) {
    try {
      const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.102.0/+esm');
      supabaseClient = mod.createClient(APP_CONFIG.SUPABASE_URL.trim(), APP_CONFIG.SUPABASE_ANON_KEY.trim(), {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: 'pkce',
        },
      });
      mode = 'supabase';
      return { mode, client: supabaseClient };
    } catch (err) {
      console.error('Không thể tải Supabase SDK, chuyển về Local Demo:', err);
    }
  }
  await ensureLocalDb();
  mode = 'demo';
  return { mode, client: null };
}

export function getMode() {
  return mode;
}

// =====================================================================
// AUTH
// =====================================================================
export async function getCurrentUser() {
  if (mode === 'supabase') {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.user) return null;
    const { data: profile, error } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .single();
    if (error || !profile) {
      return {
        id: session.user.id,
        email: session.user.email,
        full_name: session.user.user_metadata?.full_name || session.user.email.split('@')[0],
        role: 'student',
        grade_level: 'Lớp 12',
        daily_goal: 20,
        streak_count: 0,
        longest_streak: 0,
        avatar_color: '#4F46E5',
      };
    }
    return profile;
  }

  const db = await ensureLocalDb();
  if (!db.session_user_id) return null;
  return sanitizeUser(db.users.find((u) => u.id === db.session_user_id) || null);
}

export async function signIn({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) throw new Error('Vui lòng nhập đầy đủ email và mật khẩu.');

  if (mode === 'supabase') {
    const { error } = await supabaseClient.auth.signInWithPassword({ email: cleanEmail, password });
    if (error) throw new Error(error.message === 'Invalid login credentials' ? 'Email hoặc mật khẩu chưa chính xác.' : error.message);
    return await getCurrentUser();
  }

  const db = await ensureLocalDb();
  const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (!user) throw new Error('Không tìm thấy tài khoản với email này.');
  const hash = await sha256Hex(`${password}::onthihub`);
  if (user.password_hash !== hash) throw new Error('Mật khẩu chưa chính xác.');
  db.session_user_id = user.id;
  writeLocalDb(db);
  return sanitizeUser(user);
}

export async function signUp({ email, password, fullName, gradeLevel = 'Lớp 12', school = '' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(fullName || '').trim();
  const cleanSchool = String(school || '').trim().slice(0, 120);
  if (!cleanName) throw new Error('Vui lòng nhập họ và tên.');
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Email không hợp lệ.');
  if (String(password || '').length < 6) throw new Error('Mật khẩu phải có ít nhất 6 ký tự.');

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { full_name: cleanName, grade_level: gradeLevel, school: cleanSchool } },
    });
    if (error) throw new Error(error.message);
    if (data?.user && !data.session) {
      return { needsEmailConfirm: true, user: null };
    }
    return { needsEmailConfirm: false, user: await getCurrentUser() };
  }

  const db = await ensureLocalDb();
  if (db.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
    throw new Error('Email này đã được đăng ký trước đó.');
  }
  const palette = ['#4F46E5', '#0284C7', '#0D9488', '#7C3AED', '#E11D48', '#D97706', '#059669'];
  const newUser = {
    id: uid('usr'),
    email: cleanEmail,
    password_hash: await sha256Hex(`${password}::onthihub`),
    full_name: cleanName,
    role: 'student',
    grade_level: gradeLevel,
    school: cleanSchool,
    target_exam: 'Ôn thi hiệu quả',
    daily_goal: 20,
    streak_count: 0,
    longest_streak: 0,
    last_study_date: null,
    nickname: '',
    use_nickname: false,
    show_on_leaderboard: true,
    xp_total: 0,
    xp_season: 0,
    season_key: currentSeasonKey(),
    best_combo: 0,
    streak_shields: 1, // Quà chào mừng học sinh mới!
    favorite_subject_id: null,
    avatar_color: palette[Math.floor(Math.random() * palette.length)],
    created_at: new Date().toISOString(),
  };
  db.users.push(newUser);
  db.session_user_id = newUser.id;
  writeLocalDb(db);
  return { needsEmailConfirm: false, user: sanitizeUser(newUser) };
}

export async function signInWithGoogle() {
  if (mode !== 'supabase') {
    throw new Error('Đăng nhập bằng Google hoạt động khi đã kết nối Supabase.');
  }
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { data, error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) {
    const msg = String(error.message || '');
    if (/provider is not enabled|unsupported provider/i.test(msg)) {
      throw new Error('Đăng nhập Google chưa được bật trên Supabase. Vui lòng xem hướng dẫn trong AUTH_SETUP_NOTE.md.');
    }
    throw new Error(msg || 'Không thể khởi tạo đăng nhập Google.');
  }
  return data;
}

export async function signOut() {
  if (mode === 'supabase') {
    await supabaseClient.auth.signOut();
    return;
  }
  const db = await ensureLocalDb();
  db.session_user_id = null;
  writeLocalDb(db);
}

export async function resetPassword(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('Vui lòng nhập email.');
  if (mode === 'supabase') {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${window.location.origin}${window.location.pathname}#/auth`,
    });
    if (error) throw new Error(error.message);
    return true;
  }
  throw new Error('Tính năng gửi email đặt lại mật khẩu hoạt động khi đã kết nối Supabase.');
}

export async function updateProfile(userId, patch) {
  const allowed = {};
  if (patch.full_name !== undefined) allowed.full_name = String(patch.full_name).trim();
  if (patch.grade_level !== undefined) allowed.grade_level = String(patch.grade_level).trim();
  if (patch.school !== undefined) allowed.school = String(patch.school || '').trim().slice(0, 120);
  if (patch.daily_goal !== undefined) allowed.daily_goal = Math.min(200, Math.max(5, Number(patch.daily_goal) || 20));
  if (patch.target_exam !== undefined) allowed.target_exam = String(patch.target_exam).trim();
  if (patch.nickname !== undefined) allowed.nickname = String(patch.nickname || '').trim().slice(0, 32);
  if (patch.use_nickname !== undefined) allowed.use_nickname = Boolean(patch.use_nickname);
  if (patch.show_on_leaderboard !== undefined) allowed.show_on_leaderboard = Boolean(patch.show_on_leaderboard);
  if (patch.favorite_subject_id !== undefined) allowed.favorite_subject_id = patch.favorite_subject_id || null;

  // Protected economy/streak columns are strictly server-controlled in Supabase mode
  if (mode !== 'supabase') {
    if (patch.streak_count !== undefined) allowed.streak_count = Number(patch.streak_count) || 0;
    if (patch.longest_streak !== undefined) allowed.longest_streak = Number(patch.longest_streak) || 0;
    if (patch.last_study_date !== undefined) allowed.last_study_date = patch.last_study_date;
    if (patch.xp_total !== undefined) allowed.xp_total = Math.max(0, Math.round(Number(patch.xp_total) || 0));
    if (patch.xp_season !== undefined) allowed.xp_season = Math.max(0, Math.round(Number(patch.xp_season) || 0));
    if (patch.season_key !== undefined) allowed.season_key = String(patch.season_key);
    if (patch.best_combo !== undefined) allowed.best_combo = Math.max(0, Math.round(Number(patch.best_combo) || 0));
    if (patch.streak_shields !== undefined) allowed.streak_shields = Math.max(0, Math.min(MAX_STREAK_SHIELDS, Math.round(Number(patch.streak_shields) || 0)));
    if (patch.elo_rating !== undefined) allowed.elo_rating = Math.max(0, Math.round(Number(patch.elo_rating) || 1200));
    if (patch.elo_max !== undefined) allowed.elo_max = Math.max(0, Math.round(Number(patch.elo_max) || 1200));
    if (patch.rated_attempts_count !== undefined) allowed.rated_attempts_count = Math.max(0, Math.round(Number(patch.rated_attempts_count) || 0));
  }

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient
      .from('profiles')
      .update(allowed)
      .eq('id', userId)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const idx = db.users.findIndex((u) => u.id === userId);
  if (idx === -1) throw new Error('Không tìm thấy tài khoản.');
  db.users[idx] = { ...db.users[idx], ...allowed };
  writeLocalDb(db);
  return sanitizeUser(db.users[idx]);
}

// =====================================================================
// CATALOG & USER WORKSPACE LOADER
// =====================================================================
export async function loadAllData(user) {
  if (mode === 'supabase') {
    const isAdmin = user?.role === 'admin';
    const [subjectsR, topicsR, examsR, questionsR, decksR, cardsR, attemptsR, wrongR, bmR, fcProgR, sessionsR, pinsR, examProgR] =
      await Promise.all([
        supabaseClient.from('subjects').select('*').order('sort_order'),
        supabaseClient.from('topics').select('*').order('sort_order'),
        supabaseClient.from('exams').select('*').order('created_at', { ascending: false }),
        isAdmin
          ? supabaseClient.from('questions').select('*').order('question_order')
          : (user ? supabaseClient.rpc('get_catalog_questions') : { data: [] }),
        supabaseClient.from('flashcard_decks').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('flashcards').select('*').order('card_order'),
        user ? supabaseClient.from('attempts').select('*').eq('user_id', user.id).order('created_at', { ascending: false }) : { data: [] },
        user ? supabaseClient.rpc('get_my_wrong_answers_detail') : { data: [] },
        user ? supabaseClient.from('bookmarks').select('*').eq('user_id', user.id) : { data: [] },
        user ? supabaseClient.from('flashcard_progress').select('*').eq('user_id', user.id) : { data: [] },
        user ? supabaseClient.from('study_sessions').select('*').eq('user_id', user.id).order('study_date', { ascending: false }) : { data: [] },
        user ? supabaseClient.from('exam_pins').select('exam_id,created_at').eq('user_id', user.id).order('created_at', { ascending: false }) : { data: [] },
        user ? supabaseClient.rpc('get_my_exam_progress') : { data: [] },
      ]);

    const firstErr = [subjectsR, topicsR, examsR, questionsR, decksR, cardsR].find((r) => r.error)?.error;
    if (firstErr) throw new Error(`Lỗi tải dữ liệu Supabase: ${firstErr.message}`);

    let userCount = 0;
    if (user?.role === 'admin') {
      const { count } = await supabaseClient.from('profiles').select('id', { count: 'exact', head: true });
      userCount = count || 0;
    }

    return {
      subjects: subjectsR.data || [],
      topics: topicsR.data || [],
      exams: examsR.data || [],
      questions: questionsR.data || [],
      decks: decksR.data || [],
      flashcards: cardsR.data || [],
      attempts: attemptsR.data || [],
      wrongAnswers: wrongR.data || [],
      bookmarks: bmR.data || [],
      flashcardProgress: fcProgR.data || [],
      studySessions: sessionsR.data || [],
      examPins: (pinsR?.data || []).map((r) => r.exam_id),
      examProgress: Array.isArray(examProgR?.data) ? examProgR.data : [],
      userCount,
    };
  }

  const db = await ensureLocalDb();
  const uidVal = user?.id;
  const demoPins = readDemoExamPins(uidVal);
  const demoProgress = computeDemoExamProgress(db, uidVal);
  return {
    subjects: [...db.subjects].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
    topics: [...db.topics].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
    exams: [...db.exams],
    questions: [...db.questions].sort((a, b) => (a.question_order || 0) - (b.question_order || 0)),
    decks: db.decks.filter((d) => d.is_public || d.owner_id === uidVal || user?.role === 'admin'),
    flashcards: [...db.flashcards].sort((a, b) => (a.card_order || 0) - (b.card_order || 0)),
    attempts: uidVal ? db.attempts.filter((a) => a.user_id === uidVal).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [],
    wrongAnswers: uidVal ? db.wrong_answers.filter((w) => w.user_id === uidVal).sort((a, b) => b.last_wrong_at.localeCompare(a.last_wrong_at)) : [],
    bookmarks: uidVal ? db.bookmarks.filter((b) => b.user_id === uidVal) : [],
    flashcardProgress: uidVal ? db.flashcard_progress.filter((p) => p.user_id === uidVal) : [],
    studySessions: uidVal ? db.study_sessions.filter((s) => s.user_id === uidVal) : [],
    examPins: demoPins,
    examProgress: demoProgress,
    userCount: db.users.length,
  };
}

// ---- EXAM PINS & PROGRESS HELPERS ----
const DEMO_PINS_KEY = 'onthihub_demo_exam_pins_v1';

function readDemoExamPins(userId) {
  if (!userId) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_PINS_KEY) || '{}');
    return Array.isArray(raw[userId]) ? raw[userId] : [];
  } catch {
    return [];
  }
}

function writeDemoExamPins(userId, list) {
  if (!userId) return;
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_PINS_KEY) || '{}');
    raw[userId] = list;
    localStorage.setItem(DEMO_PINS_KEY, JSON.stringify(raw));
  } catch {
    // ignore
  }
}

function computeDemoExamProgress(db, userId) {
  if (!userId) return [];
  const attemptedSet = new Set();
  for (const att of (db.attempts || [])) {
    if (att.user_id !== userId) continue;
    for (const [qid, val] of Object.entries(att.answers || {})) {
      if (val !== undefined && val !== null && String(val).trim() !== '') attemptedSet.add(qid);
    }
  }
  const unmasteredSet = new Set();
  for (const w of (db.wrong_answers || [])) {
    if (w.user_id !== userId) continue;
    attemptedSet.add(w.question_id);
    if (!w.mastered) unmasteredSet.add(w.question_id);
  }
  const byExam = new Map();
  for (const q of (db.questions || [])) {
    if (!q.exam_id || q.is_published === false) continue;
    const entry = byExam.get(q.exam_id) || { exam_id: q.exam_id, total_questions: 0, attempted_count: 0, mastered_count: 0 };
    entry.total_questions += 1;
    if (attemptedSet.has(q.id)) {
      entry.attempted_count += 1;
      if (!unmasteredSet.has(q.id)) entry.mastered_count += 1;
    }
    byExam.set(q.exam_id, entry);
  }
  return Array.from(byExam.values());
}

export async function toggleExamPin(user, examId, isCurrentlyPinned) {
  if (!user || !examId) return Boolean(isCurrentlyPinned);
  if (mode === 'supabase') {
    if (isCurrentlyPinned) {
      const { error } = await supabaseClient.from('exam_pins').delete().eq('user_id', user.id).eq('exam_id', examId);
      if (error) throw new Error(error.message);
      return false;
    }
    const { error } = await supabaseClient.from('exam_pins').upsert({ user_id: user.id, exam_id: examId });
    if (error) throw new Error(error.message);
    return true;
  }
  const cur = readDemoExamPins(user.id);
  const next = isCurrentlyPinned
    ? cur.filter((id) => id !== examId)
    : [examId, ...cur.filter((id) => id !== examId)];
  writeDemoExamPins(user.id, next);
  return !isCurrentlyPinned;
}

// =====================================================================
// ATTEMPTS, WRONG ANSWERS, BOOKMARKS, SESSIONS
// =====================================================================
export async function recordStudyActivity(user, { kind = 'practice', questions_done = 0, cards_done = 0, minutes_spent = 0, subject_id = null, activity_type = 'study' }) {
  if (!user) return null;
  // In Supabase mode, study sessions & XP are recorded strictly inside server RPCs
  if (mode === 'supabase') {
    return await getCurrentUser();
  }
  const studyDate = todayIsoDate();
  const yesterday = daysAgoIso(1);
  const twoDaysAgo = daysAgoIso(2);
  let shieldUsed = false;
  let streakPatch = computeUpdatedStreak(user);

  // Tự động dùng Khiên giữ chuỗi nếu hôm qua lỡ bỏ học 1 ngày và còn khiên
  if (
    user.last_study_date === twoDaysAgo &&
    Number(user.streak_count || 0) > 0 &&
    Number(user.streak_shields || 0) > 0
  ) {
    const kept = Number(user.streak_count || 0) + 1;
    streakPatch = {
      streak_count: kept,
      longest_streak: Math.max(Number(user.longest_streak || 0), kept),
      last_study_date: studyDate,
      streak_shields: Number(user.streak_shields) - 1,
    };
    shieldUsed = true;
  }

  const sKey = currentSeasonKey();
  const isCopyNotes = activity_type === 'copy_notes';
  const autoXp = kind === 'flashcard'
    ? Math.max(0, Number(cards_done) || 0) * 3
    : kind === 'pomodoro'
      ? Math.max(isCopyNotes ? 5 : 10, Math.round((Number(minutes_spent) || 25) * (isCopyNotes ? 0.55 : 1.1)))
      : 0;
  const curSeasonXp = user.season_key === sKey ? Number(user.xp_season || 0) : 0;
  const xpPatch = autoXp > 0
    ? { xp_total: Number(user.xp_total || 0) + autoXp, xp_season: curSeasonXp + autoXp, season_key: sKey }
    : {};
  void yesterday;

  const db = await ensureLocalDb();
  db.study_sessions.push({
    id: uid('ss'),
    user_id: user.id,
    study_date: studyDate,
    kind,
    questions_done,
    cards_done,
    minutes_spent: Math.max(0, Math.round(minutes_spent)),
    subject_id: isCopyNotes ? null : (subject_id || null),
    activity_type: isCopyNotes ? 'copy_notes' : 'study',
    created_at: new Date().toISOString(),
  });
  const uIdx = db.users.findIndex((u) => u.id === user.id);
  if (uIdx !== -1) {
    db.users[uIdx] = { ...db.users[uIdx], ...streakPatch, ...xpPatch };
  }
  writeLocalDb(db);
  const out = uIdx !== -1 ? sanitizeUser(db.users[uIdx]) : user;
  if (out) out._shieldUsed = shieldUsed;
  return out;
}

export async function awardXp(user, xpGain = 0, comboMax = 0) {
  if (!user) return null;
  if (mode === 'supabase') return await getCurrentUser();
  const sKey = currentSeasonKey();
  const baseSeason = user.season_key === sKey ? Number(user.xp_season || 0) : 0;
  const gain = Math.max(0, Math.round(Number(xpGain) || 0));
  const patch = {
    xp_total: Number(user.xp_total || 0) + gain,
    xp_season: baseSeason + gain,
    season_key: sKey,
    best_combo: Math.max(Number(user.best_combo || 0), Number(comboMax) || 0),
  };
  return await updateProfile(user.id, patch);
}

// =====================================================================
// SERVER-AUTHORITATIVE EXAM, PRACTICE, FLASHCARD & POMODORO RPCS
// =====================================================================
export async function startExamSessionServer({
  mode: examMode = 'exam',
  exam_id = null,
  subject_id = null,
  challenge_id = null,
  title = 'Bài luyện tập',
  question_ids = [],
  durationSeconds = 0,
  instantFeedback = false,
}) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('start_exam_session', {
      p_mode: examMode,
      p_exam_id: exam_id || null,
      p_subject_id: subject_id || null,
      p_challenge_id: challenge_id || null,
      p_title: title || 'Bài luyện tập',
      p_question_ids: question_ids || [],
      p_duration_seconds: Math.max(0, Math.round(durationSeconds || 0)),
      p_is_instant: Boolean(instantFeedback),
    });
    if (error) throw new Error(error.message);
    return data;
  }

  return {
    session_id: uid('sess'),
    started_at: new Date().toISOString(),
    duration_seconds: challenge_id ? Math.max(60, durationSeconds || 900) : (instantFeedback ? 0 : Math.max(0, durationSeconds || 0)),
    is_instant: challenge_id ? false : Boolean(instantFeedback),
    question_ids,
  };
}

export async function checkPracticeAnswer(questionId, answer) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('check_practice_answer', {
      p_question_id: questionId,
      p_answer: String(answer ?? ''),
    });
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const q = db.questions.find((x) => x.id === questionId);
  if (!q) throw new Error('Không tìm thấy câu hỏi.');
  const ev = evaluateQuestion(q, answer, true);
  db._practiceReveals = db._practiceReveals || {};
  db._practiceReveals[questionId] = Date.now();
  writeLocalDb(db);
  return {
    question_id: q.id,
    answered: ev.answered,
    partial_answered: ev.partialAnswered,
    is_correct: ev.isCorrect,
    correct_subs: ev.correctSubs,
    earned_points: ev.earnedPoints,
    max_points: ev.maxPoints,
    score_ratio: ev.scoreRatio ?? (ev.isCorrect ? 1 : 0),
    essay_breakdown: ev.essayBreakdown || [],
    correct_answer: q.correct_answer,
    explanation: q.explanation,
    audio_script: q.audio_script || '',
    grade_method: q.type === 'essay'
      ? ((q.essay_rubric || []).length ? 'rubric' : 'pending_ai')
      : q.type === 'writing'
        ? (ev.isCorrect ? 'exact' : 'pending_ai')
        : 'rule',
  };
}

export async function getExamOutline(examId, includeAnswers = false) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_exam_outline', {
      p_exam_id: examId,
      p_include_answers: Boolean(includeAnswers),
    });
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const exam = db.exams.find((e) => e.id === examId);
  if (!exam) throw new Error('Không tìm thấy đề thi.');
  const noteRow = db._examNotes?.[`${db.session_user_id}|${examId}`];
  const qs = db.questions
    .filter((q) => q.exam_id === examId)
    .sort((a, b) => (a.question_order || 0) - (b.question_order || 0))
    .map((q) => ({
      ...q,
      essay_rubric: includeAnswers
        ? (q.essay_rubric || [])
        : (q.essay_rubric || []).map(({ id, label, min_hits, weight }) => ({ id, label, min_hits, weight })),
      audio_script: includeAnswers ? (q.audio_script || '') : '',
      correct_answer: includeAnswers ? q.correct_answer : null,
      explanation: includeAnswers ? (q.explanation || '') : '',
    }));
  if (includeAnswers) {
    db._practiceReveals = db._practiceReveals || {};
    for (const q of qs) db._practiceReveals[q.id] = Date.now();
    writeLocalDb(db);
  }
  return {
    exam,
    note: noteRow?.note || '',
    answers_included: Boolean(includeAnswers),
    questions: qs,
  };
}

export async function saveExamNote(user, examId, note) {
  if (!user || !examId) throw new Error('Thiếu thông tin đề thi.');
  const cleanNote = String(note ?? '').slice(0, 10000);
  if (mode === 'supabase') {
    const { error } = await supabaseClient
      .from('exam_notes')
      .upsert({
        user_id: user.id,
        exam_id: examId,
        note: cleanNote,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,exam_id' });
    if (error) throw new Error(error.message);
    return cleanNote;
  }

  const db = await ensureLocalDb();
  db._examNotes = db._examNotes || {};
  db._examNotes[`${user.id}|${examId}`] = { note: cleanNote, updated_at: new Date().toISOString() };
  writeLocalDb(db);
  return cleanNote;
}

export async function gradeWritingWithAi(payload = {}) {
  if (mode !== 'supabase' || !supabaseClient) {
    return { ai_configured: false, grades: {} };
  }
  try {
    const { data, error } = await supabaseClient.functions.invoke('grade-writing', {
      body: payload,
    });
    if (error) return { ai_configured: false, error: error.message };
    return data || { ai_configured: false };
  } catch (err) {
    return { ai_configured: false, error: err?.message || 'ai_unavailable' };
  }
}

export async function getAttemptReview(attemptId) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_attempt_review', {
      p_attempt_id: attemptId,
    });
    if (error) throw new Error(error.message);
    return data || {};
  }

  const db = await ensureLocalDb();
  const att = db.attempts.find((a) => a.id === attemptId);
  if (!att) return {};
  const qs = (att.question_ids || []).map((id) => db.questions.find((x) => x.id === id)).filter(Boolean);
  const hasTf4 = qs.some((q) => q.type === 'tf4');
  const reviews = {};
  for (const q of qs) {
    const ev = evaluateQuestion(q, att.answers?.[q.id], hasTf4);
    reviews[q.id] = {
      is_correct: ev.isCorrect,
      correct_subs: ev.correctSubs,
      earned_points: ev.earnedPoints,
      max_points: ev.maxPoints,
      score_ratio: ev.scoreRatio ?? (ev.isCorrect ? 1 : 0),
      essay_breakdown: ev.essayBreakdown || [],
      correct_answer: q.correct_answer,
      explanation: q.explanation,
      audio_script: q.audio_script || '',
    };
  }
  return reviews;
}

export async function submitExamAttemptServer(user, sessionState, answers = {}) {
  if (mode === 'supabase') {
    if (!sessionState.session_id) throw new Error('Thiếu mã phiên làm bài.');
    const activeSec = Number.isFinite(Number(sessionState.activeSeconds))
      ? Math.max(0, Math.round(Number(sessionState.activeSeconds)))
      : null;
    const { data, error } = await supabaseClient.rpc('submit_exam_attempt', {
      p_session_id: sessionState.session_id,
      p_answers: answers || {},
      p_active_seconds: activeSec,
    });
    if (error) throw new Error(error.message);
    return data;
  }

  // Demo mode anti-spam parity
  const db = await ensureLocalDb();
  const today = todayIsoDate();
  const elapsedSec = Math.max(1, Math.floor((Date.now() - (sessionState.startedAt || Date.now())) / 1000));
  const qs = sessionState.questions || [];
  const hasTf4 = qs.some((q) => q.type === 'tf4');
  const isInstant = Boolean(sessionState.instantFeedback && !sessionState.challenge_id);
  const minElapsed = Math.max(20, qs.length * 5);
  const isFirstExam = Boolean(
    sessionState.exam_id && !isInstant && !db.attempts.some((a) => a.user_id === user.id && a.exam_id === sessionState.exam_id && !a.is_instant)
  );
  const reveals = db._practiceReveals || {};
  const anyReveal = !isInstant && qs.some((q) => reveals[q.id] && Date.now() - reveals[q.id] < 86400000);

  db._qXpLog = db._qXpLog || {};
  db._dailyXp = db._dailyXp || {};
  const dayKey = `${user.id}|${today}`;
  db._dailyXp[dayKey] = db._dailyXp[dayKey] || { xp_earned: 0, flashcard_xp: 0, pomodoro_count: 0 };

  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;
  let answeredCount = 0;
  let earned = 0;
  let maxTotal = 0;
  let baseXp = 0;
  let comboXp = 0;
  let curCombo = 0;
  let maxCombo = 0;
  let reviewBonus = 0;
  const reviews = {};
  const wrongResults = [];
  const correctIds = [];

  for (const q of qs) {
    const ans = answers[q.id];
    const ev = evaluateQuestion(q, ans, hasTf4);
    earned += ev.earnedPoints;
    maxTotal += ev.maxPoints;
    if (ev.partialAnswered) answeredCount += 1;
    else skippedCount += 1;
    if (ev.isCorrect) {
      correctCount += 1;
      curCombo += 1;
      if (curCombo > maxCombo) maxCombo = curCombo;
      correctIds.push(q.id);
    } else {
      curCombo = 0;
      if (ev.partialAnswered) wrongCount += 1;
      wrongResults.push({ question_id: q.id, user_answer: String(ans ?? '') });
    }

    if (ev.partialAnswered) {
      const logKey = `${user.id}|${q.id}`;
      const log = db._qXpLog[logKey];
      let mult = 0;
      if (!log) {
        mult = isInstant ? 0.5 : 1.0;
        db._qXpLog[logKey] = { last: today };
      } else if (log.last < today) {
        mult = isInstant ? 0.15 : 0.3;
        log.last = today;
      }
      if (!isInstant && reveals[q.id] && Date.now() - reveals[q.id] < 86400000) mult = 0;
      if (mult > 0) {
        const qb = q.type === 'tf4'
          ? (ev.isCorrect ? 20 : ev.correctSubs * 4 + 1)
          : (ev.isCorrect ? (q.difficulty === 'hard' ? 15 : q.difficulty === 'easy' ? 8 : 10) : 1);
        const cb = ev.isCorrect && !isInstant
          ? (curCombo >= 10 ? 15 : curCombo >= 5 ? 10 : curCombo >= 3 ? 5 : 0)
          : 0;
        baseXp += qb * mult;
        comboXp += cb * mult;
      }
    }

    reviews[q.id] = {
      is_correct: ev.isCorrect,
      correct_subs: ev.correctSubs,
      earned_points: ev.earnedPoints,
      max_points: ev.maxPoints,
      score_ratio: ev.scoreRatio ?? (ev.isCorrect ? 1 : 0),
      essay_breakdown: ev.essayBreakdown || [],
      correct_answer: q.correct_answer,
      explanation: q.explanation,
      audio_script: q.audio_script || '',
      grade_method: q.type === 'essay' ? ((q.essay_rubric || []).length ? 'rubric' : 'pending_ai') : (q.type === 'writing' ? 'exact' : 'rule'),
    };
  }

  const score = maxTotal > 0 ? Math.min(10, Number(((earned / maxTotal) * 10).toFixed(2))) : 0;
  let completionBonus = 0;
  let perfectBonus = 0;
  if (!isInstant && qs.length > 0 && answeredCount * 2 >= qs.length && elapsedSec >= minElapsed && !anyReveal) {
    if (isFirstExam || (!sessionState.exam_id && baseXp >= 15)) {
      completionBonus = 25;
      if (qs.length >= 3 && correctCount === qs.length) perfectBonus = 40;
    }
  }

  const nowIso = new Date().toISOString();
  for (const item of wrongResults) {
    const existing = db.wrong_answers.find((w) => w.user_id === user.id && w.question_id === item.question_id);
    if (existing) {
      existing.wrong_count += 1;
      existing.correct_streak = 0;
      existing.last_user_answer = item.user_answer;
      existing.mastered = false;
      existing.manual_mastered = false;
      existing.verified_mastered = false;
      existing.last_wrong_at = nowIso;
      existing.updated_at = nowIso;
    } else {
      db.wrong_answers.unshift({
        id: uid('wa'),
        user_id: user.id,
        question_id: item.question_id,
        wrong_count: 1,
        correct_streak: 0,
        last_user_answer: item.user_answer,
        personal_note: '',
        mastered: false,
        manual_mastered: false,
        verified_mastered: false,
        rewarded_at: null,
        last_wrong_at: nowIso,
        updated_at: nowIso,
      });
    }
  }
  for (const qid of correctIds) {
    const existing = db.wrong_answers.find((w) => w.user_id === user.id && w.question_id === qid);
    if (existing && !isInstant && !(reveals[qid] && Date.now() - reveals[qid] < 86400000)) {
      existing.correct_streak = (existing.correct_streak || 0) + 1;
      const oldEnough = Date.now() - new Date(existing.last_wrong_at).getTime() >= 6 * 3600000;
      if (oldEnough && (sessionState.mode === 'wrong_review' || existing.correct_streak >= 2)) {
        if (!existing.verified_mastered && !existing.rewarded_at) {
          reviewBonus += 10;
          existing.rewarded_at = nowIso;
        }
        existing.verified_mastered = true;
        existing.mastered = true;
      }
      existing.updated_at = nowIso;
    }
  }

  const rawXp = Math.round(baseXp + comboXp) + completionBonus + perfectBonus + reviewBonus;
  const rem = Math.max(0, DAILY_XP_CAP - db._dailyXp[dayKey].xp_earned);
  const awardedXp = Math.min(rawXp, rem);
  db._dailyXp[dayKey].xp_earned += awardedXp;

  const isRanked = sessionState.mode === 'exam' && Boolean(sessionState.exam_id)
    ? (!isInstant && isFirstExam && answeredCount * 2 >= qs.length && !anyReveal && elapsedSec >= minElapsed)
    : (sessionState.mode === 'topic' && !isInstant && qs.length >= 5 && answeredCount * 2 >= qs.length && !anyReveal && elapsedSec >= minElapsed);

  const isCompleted = qs.length > 0 && qs.every((q) => evaluateQuestion(q, answers[q.id], hasTf4).answered);
  const activeSec = Number.isFinite(Number(sessionState.activeSeconds))
    ? Math.min(elapsedSec, Math.max(0, Math.round(Number(sessionState.activeSeconds))))
    : elapsedSec;
  const minutesCap = sessionState.durationSeconds > 0 ? Math.max(1, Math.ceil(sessionState.durationSeconds / 60)) : Math.max(1, qs.length * 3);
  const minutes = activeSec < 60 ? 0 : Math.min(minutesCap, Math.max(1, Math.round(activeSec / 60)));

  const saved = {
    id: uid('att'),
    user_id: user.id,
    mode: sessionState.mode,
    exam_id: sessionState.exam_id || null,
    subject_id: sessionState.subject_id || null,
    title: sessionState.title,
    total_questions: qs.length,
    correct_count: correctCount,
    wrong_count: wrongCount,
    skipped_count: skippedCount,
    score,
    duration_seconds: elapsedSec,
    active_seconds: activeSec,
    question_ids: qs.map((q) => q.id),
    answers,
    is_ranked: isRanked,
    is_instant: isInstant,
    is_completed: isCompleted,
    xp_awarded: awardedXp,
    created_at: nowIso,
  };
  db.attempts.unshift(saved);

  let challengeRecorded = false;
  let challengeAlreadyScored = false;
  if (sessionState.challenge_id && user.role !== 'admin' && !isInstant) {
    const existsCh = (db.challenge_entries || []).some((e) => e.challenge_id === sessionState.challenge_id && e.user_id === user.id);
    if (existsCh) {
      challengeAlreadyScored = true;
    } else {
      db.challenge_entries.push({
        id: uid('ce'),
        challenge_id: sessionState.challenge_id,
        user_id: user.id,
        display_name: getPublicDisplayName(user),
        avatar_color: user.avatar_color || '#4F46E5',
        score,
        correct_count: correctCount,
        total_questions: qs.length,
        duration_seconds: elapsedSec,
        created_at: nowIso,
      });
      challengeRecorded = true;
    }
  }

  const uIdx = db.users.findIndex((u) => u.id === user.id);
  const sKey = currentSeasonKey();
  if (uIdx !== -1) {
    const u = db.users[uIdx];
    const baseSeason = u.season_key === sKey ? Number(u.xp_season || 0) : 0;
    u.xp_total = Number(u.xp_total || 0) + awardedXp;
    u.xp_season = baseSeason + awardedXp;
    u.season_key = sKey;
    if (!isInstant) u.best_combo = Math.max(Number(u.best_combo || 0), maxCombo);
  }
  if (answeredCount > 0) {
    db.study_sessions.push({
      id: uid('ss'),
      user_id: user.id,
      study_date: today,
      kind: 'practice',
      questions_done: answeredCount,
      cards_done: 0,
      minutes_spent: minutes,
      created_at: nowIso,
    });
  }
  writeLocalDb(db);

  return {
    attempt_id: saved.id,
    total: qs.length,
    correct_count: correctCount,
    wrong_count: wrongCount,
    skipped_count: skippedCount,
    answered_count: answeredCount,
    score,
    duration_seconds: elapsedSec,
    active_seconds: activeSec,
    is_completed: isCompleted,
    minutes_spent: minutes,
    is_ranked: isRanked,
    is_instant: isInstant,
    shield_used: false,
    challenge_recorded: challengeRecorded,
    challenge_already_scored: challengeAlreadyScored,
    any_recent_reveal: anyReveal,
    xp_info: {
      baseXp: Math.round(baseXp),
      comboXp: Math.round(comboXp),
      completionBonus,
      perfectBonus,
      reviewBonus,
      rawTotalXp: rawXp,
      totalXp: awardedXp,
      capped: awardedXp < rawXp,
      maxCombo,
    },
    reviews,
  };
}

export async function startPomodoroSession(minutes, opts = {}) {
  const m = Math.min(90, Math.max(10, Math.round(Number(minutes) || 25)));
  const activityType = opts.activity_type === 'copy_notes' ? 'copy_notes' : 'study';
  const subjectId = activityType === 'copy_notes' ? null : (opts.subject_id || null);
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('start_pomodoro_session', {
      p_minutes: m,
      p_subject_id: subjectId,
      p_activity_type: activityType,
    });
    if (error) throw new Error(error.message);
    return data;
  }
  return {
    session_id: uid('pomo'),
    minutes: m,
    subject_id: subjectId,
    activity_type: activityType,
    started_at: new Date().toISOString(),
  };
}

export async function completePomodoroSession(sessionId, minutes, opts = {}) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('complete_pomodoro_session', { p_session_id: sessionId });
    if (error) throw new Error(error.message);
    return data;
  }
  const m = Math.min(90, Math.max(10, Math.round(Number(minutes) || 25)));
  const activityType = opts.activity_type === 'copy_notes' ? 'copy_notes' : 'study';
  const subjectId = activityType === 'copy_notes' ? null : (opts.subject_id || null);
  const xpRaw = activityType === 'copy_notes'
    ? Math.max(5, Math.round(m * 0.55))
    : Math.max(10, Math.round(m * 1.1));
  await recordStudyActivity(await getCurrentUser(), {
    kind: 'pomodoro',
    minutes_spent: m,
    subject_id: subjectId,
    activity_type: activityType,
  });
  return {
    xp_awarded: xpRaw,
    daily_limit_reached: false,
    capped: false,
    shield_used: false,
    minutes_spent: m,
    subject_id: subjectId,
    activity_type: activityType,
  };
}

// ---- STUDY ROOMS (COMMUNITY + PRIVATE + SINGLE-ROOM LOCK) ----
const DEMO_ROOMS_KEY = 'onthihub_demo_study_rooms_v1';

function readDemoRooms() {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_ROOMS_KEY) || 'null');
    if (raw && Array.isArray(raw.rooms) && raw.members) return raw;
  } catch {
    // ignore
  }
  return {
    rooms: [{
      id: 'community',
      code: 'PUBLIC',
      title: 'Phòng học cộng đồng',
      subject_id: null,
      owner_id: null,
      is_public: true,
      max_members: 500,
      is_active: true,
      created_at: new Date().toISOString(),
    }],
    members: {},
  };
}

function writeDemoRooms(store) {
  try {
    localStorage.setItem(DEMO_ROOMS_KEY, JSON.stringify(store));
  } catch {
    // ignore
  }
}

function makeDemoCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function formatDemoRoom(store, room, uidStr) {
  const count = Object.values(store.members).filter((m) => m.room_id === room.id).length;
  return {
    ...room,
    is_owner: Boolean(room.owner_id && room.owner_id === uidStr),
    member_count: count,
  };
}

export async function getCommunityStudyRoomInfo() {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_community_study_room_info');
    if (error) throw new Error(error.message);
    return data;
  }
  const store = readDemoRooms();
  const comm = store.rooms.find((r) => r.id === 'community') || store.rooms[0];
  return formatDemoRoom(store, comm, 'demo');
}

export async function getMyStudyRoom() {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_my_study_room');
    if (error) throw new Error(error.message);
    return data || null;
  }
  const user = await getCurrentUser();
  if (!user) return null;
  const store = readDemoRooms();
  const mem = store.members[user.id];
  if (!mem) return null;
  const room = store.rooms.find((r) => r.id === mem.room_id && r.is_active);
  if (!room) return null;
  return { room: formatDemoRoom(store, room, user.id), joined_at: mem.joined_at };
}

export async function createPrivateStudyRoom({ title, subjectId = null, maxMembers = 8, forceSwitch = false }) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('create_private_study_room', {
      p_title: String(title || '').trim(),
      p_subject_id: subjectId || null,
      p_max_members: Number(maxMembers) || 8,
      p_force_switch: Boolean(forceSwitch),
    });
    if (error) throw new Error(error.message);
    return data;
  }
  const user = await getCurrentUser();
  const cleanTitle = String(title || '').trim();
  if (cleanTitle.length < 2 || cleanTitle.length > 80) {
    return { ok: false, error: 'Tên phòng cần từ 2 đến 80 ký tự.' };
  }
  const store = readDemoRooms();
  const currMem = store.members[user.id];
  const currRoom = currMem ? store.rooms.find((r) => r.id === currMem.room_id && r.is_active) : null;
  if (currRoom && !forceSwitch) {
    return {
      ok: false,
      needs_switch: true,
      current_room_code: currRoom.code,
      current_room_title: currRoom.title,
      target_room_title: cleanTitle,
    };
  }
  store.rooms = store.rooms.filter((r) => r.is_public || r.owner_id !== user.id);
  const code = makeDemoCode();
  const newRoom = {
    id: `sr-${uid('rm')}`,
    code,
    title: cleanTitle,
    subject_id: subjectId || null,
    owner_id: user.id,
    is_public: false,
    max_members: Math.min(12, Math.max(2, Number(maxMembers) || 8)),
    is_active: true,
    created_at: new Date().toISOString(),
  };
  store.rooms.push(newRoom);
  store.members[user.id] = { room_id: newRoom.id, joined_at: new Date().toISOString() };
  writeDemoRooms(store);
  return { ok: true, room: formatDemoRoom(store, newRoom, user.id) };
}

export async function joinStudyRoomByCode(code, forceSwitch = false) {
  const cleanCode = String(code || '').trim().replace(/^SR-/i, '').toUpperCase();
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('join_study_room_by_code', {
      p_code: cleanCode,
      p_force_switch: Boolean(forceSwitch),
    });
    if (error) throw new Error(error.message);
    return data;
  }
  const user = await getCurrentUser();
  const store = readDemoRooms();
  const target = store.rooms.find((r) => r.code === cleanCode && r.is_active);
  if (!target) {
    return { ok: false, error: `Không tìm thấy phòng học với mã "${cleanCode}" hoặc phòng đã đóng.` };
  }
  const currMem = store.members[user.id];
  const currRoom = currMem ? store.rooms.find((r) => r.id === currMem.room_id && r.is_active) : null;
  if (currRoom && currRoom.id !== target.id && !forceSwitch) {
    return {
      ok: false,
      needs_switch: true,
      current_room_code: currRoom.code,
      current_room_title: currRoom.title,
      target_room_code: target.code,
      target_room_title: target.title,
    };
  }
  store.members[user.id] = { room_id: target.id, joined_at: new Date().toISOString() };
  writeDemoRooms(store);
  return { ok: true, room: formatDemoRoom(store, target, user.id) };
}

export async function leaveStudyRoom() {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('leave_study_room');
    if (error) throw new Error(error.message);
    return data;
  }
  const user = await getCurrentUser();
  const store = readDemoRooms();
  if (user) delete store.members[user.id];
  writeDemoRooms(store);
  return { ok: true };
}

export async function closePrivateStudyRoom(roomId) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('close_private_study_room', { p_room_id: roomId });
    if (error) throw new Error(error.message);
    return data;
  }
  const user = await getCurrentUser();
  const store = readDemoRooms();
  const before = store.rooms.length;
  store.rooms = store.rooms.filter((r) => !(r.id === roomId && r.owner_id === user.id && !r.is_public));
  if (store.rooms.length === before) {
    return { ok: false, error: 'Bạn không phải chủ phòng hoặc phòng đã đóng.' };
  }
  for (const uidKey of Object.keys(store.members)) {
    if (store.members[uidKey].room_id === roomId) delete store.members[uidKey];
  }
  writeDemoRooms(store);
  return { ok: true, closed: true };
}

export function joinStudyRoomPresence(roomIdOrPayload, payloadOrCb, maybeCb) {
  // Supports both joinStudyRoomPresence(roomId, payload, onSync) and legacy 2-arg call
  const hasRoomArg = typeof roomIdOrPayload === 'string';
  const roomId = hasRoomArg ? (roomIdOrPayload || 'community') : 'community';
  const initialPayload = hasRoomArg ? payloadOrCb : roomIdOrPayload;
  const onSync = hasRoomArg ? maybeCb : payloadOrCb;

  if (mode !== 'supabase' || !supabaseClient || !initialPayload?.user_id) {
    if (typeof onSync === 'function') onSync([]);
    return {
      update: () => {},
      broadcastClosed: () => {},
      leave: () => {},
    };
  }

  let current = { ...initialPayload };
  const channel = supabaseClient.channel(`study-room:${roomId}`, {
    config: {
      broadcast: { self: false },
      presence: { key: String(initialPayload.user_id) },
    },
  });

  const emitList = () => {
    if (typeof onSync !== 'function') return;
    const raw = channel.presenceState() || {};
    const list = [];
    for (const key of Object.keys(raw)) {
      const entries = raw[key];
      if (Array.isArray(entries) && entries[0]) list.push(entries[0]);
    }
    list.sort((a, b) => String(a.joined_at || '').localeCompare(String(b.joined_at || '')));
    onSync(list);
  };

  channel
    .on('presence', { event: 'sync' }, emitList)
    .on('broadcast', { event: 'room_closed' }, (msg) => {
      if (typeof initialPayload.onRoomClosed === 'function') {
        initialPayload.onRoomClosed(msg?.payload || {});
      }
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        try {
          const { onRoomClosed, ...cleanPayload } = current;
          await channel.track(cleanPayload);
        } catch {
          // ignore transient realtime failure
        }
      }
    });

  return {
    update: async (patch) => {
      current = { ...current, ...patch };
      try {
        const { onRoomClosed, ...cleanPayload } = current;
        await channel.track(cleanPayload);
      } catch {
        // ignore
      }
    },
    broadcastClosed: async (byName = '') => {
      try {
        await channel.send({
          type: 'broadcast',
          event: 'room_closed',
          payload: { by: byName },
        });
      } catch {
        // ignore
      }
    },
    leave: () => {
      try {
        channel.untrack();
        supabaseClient.removeChannel(channel);
      } catch {
        // ignore
      }
    },
  };
}

export function createVoiceSignalChannel(roomId, userId, { onSignal, onPresenceSync, onSubscribed } = {}) {
  if (mode !== 'supabase' || !supabaseClient || !roomId || !userId) {
    return null;
  }

  const channel = supabaseClient.channel(`study-voice:${roomId}`, {
    config: {
      broadcast: { self: false },
      presence: { key: String(userId) },
    },
  });

  channel
    .on('broadcast', { event: 'signal' }, ({ payload }) => {
      if (typeof onSignal === 'function' && payload) onSignal(payload);
    })
    .on('presence', { event: 'sync' }, () => {
      if (typeof onPresenceSync !== 'function') return;
      const raw = channel.presenceState() || {};
      const peers = [];
      for (const key of Object.keys(raw)) {
        const entries = raw[key];
        if (Array.isArray(entries) && entries[0]) peers.push(entries[0]);
      }
      onPresenceSync(peers);
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED' && typeof onSubscribed === 'function') {
        onSubscribed();
      }
    });

  return {
    trackState: async (payload) => {
      try {
        await channel.track(payload);
      } catch {
        // ignore
      }
    },
    sendSignal: async (payload) => {
      try {
        await channel.send({
          type: 'broadcast',
          event: 'signal',
          payload,
        });
      } catch {
        // ignore
      }
    },
    close: () => {
      try {
        channel.untrack();
        supabaseClient.removeChannel(channel);
      } catch {
        // ignore
      }
    },
  };
}

export async function getVoiceIceServers(room = 'study-room') {
  if (mode !== 'supabase' || !supabaseClient) {
    return null;
  }
  const { data, error } = await supabaseClient.functions.invoke('get-turn-credentials', {
    body: { room: String(room || 'study-room').slice(0, 64) },
  });
  if (error) {
    console.warn('[VoiceChat] get-turn-credentials failed:', error.message || error);
    return null;
  }
  return data || null;
}

export async function buyStreakShield(user) {
  if (!user) throw new Error('Bạn chưa đăng nhập.');
  if (Number(user.streak_shields || 0) >= MAX_STREAK_SHIELDS) {
    throw new Error(`Bạn đã có tối đa ${MAX_STREAK_SHIELDS} Khiên giữ chuỗi.`);
  }
  if (Number(user.xp_total || 0) < SHIELD_COST_XP) {
    throw new Error(`Bạn cần tối thiểu ${SHIELD_COST_XP} XP để đổi 1 Khiên giữ chuỗi.`);
  }

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('buy_streak_shield');
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const idx = db.users.findIndex((u) => u.id === user.id);
  if (idx === -1) throw new Error('Không tìm thấy tài khoản.');
  db.users[idx].xp_total = Math.max(0, Number(db.users[idx].xp_total || 0) - SHIELD_COST_XP);
  db.users[idx].xp_season = Math.max(0, Number(db.users[idx].xp_season || 0) - SHIELD_COST_XP);
  db.users[idx].streak_shields = Number(db.users[idx].streak_shields || 0) + 1;
  writeLocalDb(db);
  return sanitizeUser(db.users[idx]);
}

// =====================================================================
// LEADERBOARD & CHALLENGE ROOMS
// =====================================================================
export async function getLeaderboard({ scope = 'season', subjectId = 'all', gradeLevel = 'all' } = {}, currentUser = null) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_leaderboard', {
      p_scope: scope,
      p_subject_id: subjectId && subjectId !== 'all' ? subjectId : null,
      p_grade_level: gradeLevel && gradeLevel !== 'all' ? gradeLevel : null,
    });
    if (error) throw new Error(error.message);
    return data || [];
  }

  const db = await ensureLocalDb();
  const sKey = currentSeasonKey();
  const monthStartIso = `${sKey}-01`;
  const monthStartMs = new Date(`${monthStartIso}T00:00:00`).getTime();
  const weekAgoMs = Date.now() - 86400000 * 7;

  const visibleUsers = db.users.filter((u) => {
    if (u.role === 'admin') return false;
    if (u.show_on_leaderboard === false && u.id !== currentUser?.id) return false;
    if (gradeLevel && gradeLevel !== 'all' && u.grade_level !== gradeLevel) return false;
    if (subjectId && subjectId !== 'all') {
      const hasAttempt = db.attempts.some((a) => a.user_id === u.id && a.subject_id === subjectId);
      if (u.favorite_subject_id !== subjectId && !hasAttempt) return false;
    }
    return true;
  });

  return visibleUsers.map((u) => {
    const userAttempts = db.attempts.filter((a) => {
      if (a.user_id !== u.id) return false;
      if (scope === 'season' && new Date(a.created_at).getTime() < monthStartMs) return false;
      if (subjectId && subjectId !== 'all' && a.subject_id !== subjectId) return false;
      return true;
    });
    const recentAtt = userAttempts.filter((a) => new Date(a.created_at).getTime() >= weekAgoMs);
    const prevAtt = userAttempts.filter((a) => new Date(a.created_at).getTime() < weekAgoMs);
    const avg = (list) => list.length ? list.reduce((s, x) => s + Number(x.score || 0), 0) / list.length : null;
    const avgScore = avg(userAttempts) ?? 0;
    const recentAvg = avg(recentAtt);
    const prevAvg = avg(prevAtt);
    const delta = recentAvg !== null && prevAvg !== null
      ? Number((recentAvg - prevAvg).toFixed(2))
      : (recentAvg !== null && recentAvg > 0 ? Number((recentAvg * 0.1).toFixed(2)) : 0);

    const userSessions = db.study_sessions.filter((s) => {
      if (s.user_id !== u.id) return false;
      if (scope === 'season' && s.study_date < monthStartIso) return false;
      return true;
    });
    const totalMinutes = userSessions.reduce((acc, s) => acc + (Number(s.minutes_spent) || 0), 0);
    const cardsDone = userSessions.reduce((acc, s) => acc + (Number(s.cards_done) || 0), 0);
    const wrongMastered = db.wrong_answers.filter((w) => {
      if (w.user_id !== u.id || !w.mastered) return false;
      if (scope === 'season' && new Date(w.updated_at || w.last_wrong_at).getTime() < monthStartMs) return false;
      return true;
    }).length;

    return {
      user_id: u.id,
      display_name: getPublicDisplayName(u),
      avatar_color: u.avatar_color || '#4F46E5',
      grade_level: u.grade_level || 'Lớp 12',
      favorite_subject_id: u.favorite_subject_id || null,
      xp_total: Number(u.xp_total || 0),
      xp_season: u.season_key === sKey ? Number(u.xp_season || 0) : 0,
      elo_rating: Number(u.elo_rating || 1200),
      elo_max: Number(u.elo_max || u.elo_rating || 1200),
      rated_attempts_count: Number(u.rated_attempts_count || 0),
      streak_count: Number(u.streak_count || 0),
      longest_streak: Number(u.longest_streak || 0),
      best_combo: Number(u.best_combo || 0),
      total_minutes: totalMinutes,
      attempts_count: userAttempts.length,
      questions_done: userAttempts.reduce((acc, a) => acc + (Number(a.total_questions) || 0), 0),
      avg_score: Number(avgScore.toFixed(2)),
      improvement_delta: delta,
      wrong_mastered: wrongMastered,
      cards_done: cardsDone,
      is_me: u.id === currentUser?.id,
      hidden_self: u.show_on_leaderboard === false,
    };
  });
}

export async function getUserRatingHistory(userId = null) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_user_rating_history', {
      p_user_id: userId || null,
    });
    if (error) throw new Error(error.message);
    return data || { profile: null, history: [] };
  }

  const db = await ensureLocalDb();
  const targetId = userId || db.session_user_id;
  const u = db.users.find((x) => x.id === targetId);
  if (!u) return { profile: null, history: [] };
  const hist = (db.rating_history || []).filter((r) => r.user_id === targetId);
  return {
    profile: {
      user_id: u.id,
      display_name: getPublicDisplayName(u),
      avatar_color: u.avatar_color || '#4F46E5',
      grade_level: u.grade_level || '',
      elo_rating: Number(u.elo_rating || 1200),
      elo_max: Number(u.elo_max || u.elo_rating || 1200),
      rated_attempts_count: Number(u.rated_attempts_count || 0),
      xp_total: Number(u.xp_total || 0),
      xp_season: Number(u.xp_season || 0),
    },
    history: hist,
  };
}

export async function getMyXpHistory(days = 30) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_my_xp_history', {
      p_days: Math.min(90, Math.max(7, Number(days) || 30)),
    });
    if (error) throw new Error(error.message);
    return Array.isArray(data) ? data : [];
  }

  const db = await ensureLocalDb();
  const uidVal = db.session_user_id;
  const out = [];
  let running = 0;
  for (let i = days - 1; i >= 0; i--) {
    const d = daysAgoIso(i);
    const val = Number(db._dailyXp?.[`${uidVal}|${d}`]?.xp_earned || 0);
    running += val;
    out.push({ date: d, xp_day: val, xp_total: running });
  }
  return out;
}

export async function getChallengesWithEntries() {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('get_challenges_with_ratings');
    if (!error && Array.isArray(data)) return data;
    const [chR, enR] = await Promise.all([
      supabaseClient.from('challenges').select('*').eq('is_active', true).order('created_at', { ascending: false }),
      supabaseClient.from('challenge_entries').select('*').order('score', { ascending: false }).order('duration_seconds', { ascending: true }),
    ]);
    if (chR.error) throw new Error(chR.error.message);
    const entries = enR.data || [];
    return (chR.data || []).map((c) => ({
      ...c,
      entries: entries
        .filter((e) => e.challenge_id === c.id)
        .sort((a, b) => Number(b.score) - Number(a.score) || Number(a.duration_seconds) - Number(b.duration_seconds)),
    }));
  }

  const db = await ensureLocalDb();
  return (db.challenges || [])
    .filter((c) => c.is_active !== false)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((c) => ({
      ...c,
      entries: (db.challenge_entries || [])
        .filter((e) => e.challenge_id === c.id)
        .sort((a, b) => Number(b.score) - Number(a.score) || Number(a.duration_seconds) - Number(b.duration_seconds)),
    }));
}

export async function createChallenge(user, { title, exam_id = null, subject_id = null, subject_code = 'THI', question_ids = [], duration_minutes = 15, expires_at = null }) {
  const nowMs = Date.now();
  const minMs = nowMs + 15 * 60 * 1000;
  const maxMs = nowMs + 7 * 86400 * 1000;
  let expMs = expires_at ? new Date(expires_at).getTime() : (nowMs + 2 * 3600 * 1000);
  if (!Number.isFinite(expMs)) expMs = nowMs + 2 * 3600 * 1000;
  const clampedExpires = new Date(Math.min(maxMs, Math.max(minMs, expMs))).toISOString();

  const payload = {
    code: generateChallengeCode(subject_code),
    title: String(title).trim(),
    exam_id,
    subject_id,
    question_ids,
    duration_minutes: Math.max(1, Number(duration_minutes) || 15),
    creator_id: user.id,
    creator_label: getPublicDisplayName(user),
    is_active: true,
    expires_at: clampedExpires,
  };

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('challenges').insert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const saved = {
    id: uid('ch'),
    ...payload,
    status: 'open',
    settled_at: null,
    ended_early: false,
    created_at: new Date().toISOString(),
  };
  db.challenges.unshift(saved);
  writeLocalDb(db);
  return saved;
}

export async function closeChallengeRoom(challengeId) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('close_challenge_room', { p_challenge_id: challengeId });
    if (error) throw new Error(error.message);
    return data;
  }
  const db = await ensureLocalDb();
  const ch = (db.challenges || []).find((c) => c.id === challengeId);
  if (!ch) return { ok: false, error: 'Không tìm thấy phòng thách đấu.' };
  ch.status = 'settled';
  ch.ended_early = true;
  ch.settled_at = new Date().toISOString();
  writeLocalDb(db);
  return { ok: true, settled: true };
}

export async function submitChallengeEntry(user, challengeId, { score, correct_count, total_questions, duration_seconds }) {
  const record = {
    challenge_id: challengeId,
    user_id: user.id,
    display_name: getPublicDisplayName(user),
    avatar_color: user.avatar_color || '#4F46E5',
    score: Number(Number(score || 0).toFixed(2)),
    correct_count: Number(correct_count || 0),
    total_questions: Number(total_questions || 0),
    duration_seconds: Math.round(duration_seconds || 0),
  };

  if (mode === 'supabase') {
    const { data: existing } = await supabaseClient
      .from('challenge_entries')
      .select('*')
      .eq('challenge_id', challengeId)
      .eq('user_id', user.id)
      .maybeSingle();
    if (existing) {
      const better = record.score > Number(existing.score) ||
        (record.score === Number(existing.score) && record.duration_seconds < Number(existing.duration_seconds));
      if (!better) return existing;
      const { data } = await supabaseClient.from('challenge_entries').update(record).eq('id', existing.id).select('*').single();
      return data;
    }
    const { data, error } = await supabaseClient.from('challenge_entries').insert(record).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const existing = db.challenge_entries.find((e) => e.challenge_id === challengeId && e.user_id === user.id);
  if (existing) {
    const better = record.score > Number(existing.score) ||
      (record.score === Number(existing.score) && record.duration_seconds < Number(existing.duration_seconds));
    if (better) Object.assign(existing, record, { created_at: new Date().toISOString() });
  } else {
    db.challenge_entries.push({ id: uid('ce'), ...record, created_at: new Date().toISOString() });
  }
  writeLocalDb(db);
  return record;
}

export async function deleteChallenge(challengeId) {
  if (mode === 'supabase') {
    await supabaseClient.from('challenges').delete().eq('id', challengeId);
    return;
  }
  const db = await ensureLocalDb();
  db.challenges = db.challenges.filter((c) => c.id !== challengeId);
  db.challenge_entries = db.challenge_entries.filter((e) => e.challenge_id !== challengeId);
  writeLocalDb(db);
}

export async function saveAttempt(user, attemptPayload, wrongQuestionResults = [], correctQuestionIds = []) {
  const record = {
    user_id: user.id,
    mode: attemptPayload.mode,
    exam_id: attemptPayload.exam_id || null,
    subject_id: attemptPayload.subject_id || null,
    title: attemptPayload.title,
    total_questions: attemptPayload.total_questions,
    correct_count: attemptPayload.correct_count,
    wrong_count: attemptPayload.wrong_count,
    skipped_count: attemptPayload.skipped_count,
    score: Number(attemptPayload.score.toFixed(2)),
    duration_seconds: Math.round(attemptPayload.duration_seconds || 0),
    question_ids: attemptPayload.question_ids || [],
    answers: attemptPayload.answers || {},
  };

  if (mode === 'supabase') {
    const { data: savedAttempt, error } = await supabaseClient.from('attempts').insert(record).select('*').single();
    if (error) throw new Error(error.message);

    // Upsert wrong answers
    for (const item of wrongQuestionResults) {
      const { data: existing } = await supabaseClient
        .from('wrong_answers')
        .select('*')
        .eq('user_id', user.id)
        .eq('question_id', item.question_id)
        .maybeSingle();

      if (existing) {
        await supabaseClient
          .from('wrong_answers')
          .update({
            wrong_count: existing.wrong_count + 1,
            correct_streak: 0,
            last_user_answer: String(item.user_answer ?? ''),
            mastered: false,
            last_wrong_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
      } else {
        await supabaseClient.from('wrong_answers').insert({
          user_id: user.id,
          question_id: item.question_id,
          wrong_count: 1,
          correct_streak: 0,
          last_user_answer: String(item.user_answer ?? ''),
          mastered: false,
          last_wrong_at: new Date().toISOString(),
        });
      }
    }

    // Update streak for correct answers if already in wrong bank
    for (const qid of correctQuestionIds) {
      const { data: existing } = await supabaseClient
        .from('wrong_answers')
        .select('*')
        .eq('user_id', user.id)
        .eq('question_id', qid)
        .maybeSingle();
      if (existing) {
        const nextStreak = (existing.correct_streak || 0) + 1;
        await supabaseClient
          .from('wrong_answers')
          .update({
            correct_streak: nextStreak,
            mastered: attemptPayload.mode === 'wrong_review' || nextStreak >= 2,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
      }
    }

    await recordStudyActivity(user, {
      kind: 'practice',
      questions_done: attemptPayload.total_questions,
      minutes_spent: Math.max(1, Math.round((attemptPayload.duration_seconds || 60) / 60)),
    });
    return savedAttempt;
  }

  const db = await ensureLocalDb();
  const saved = { id: uid('att'), ...record, created_at: new Date().toISOString() };
  db.attempts.unshift(saved);

  const nowIso = new Date().toISOString();
  for (const item of wrongQuestionResults) {
    const existing = db.wrong_answers.find((w) => w.user_id === user.id && w.question_id === item.question_id);
    if (existing) {
      existing.wrong_count += 1;
      existing.correct_streak = 0;
      existing.last_user_answer = String(item.user_answer ?? '');
      existing.mastered = false;
      existing.last_wrong_at = nowIso;
      existing.updated_at = nowIso;
    } else {
      db.wrong_answers.unshift({
        id: uid('wa'),
        user_id: user.id,
        question_id: item.question_id,
        wrong_count: 1,
        correct_streak: 0,
        last_user_answer: String(item.user_answer ?? ''),
        personal_note: '',
        mastered: false,
        last_wrong_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  for (const qid of correctQuestionIds) {
    const existing = db.wrong_answers.find((w) => w.user_id === user.id && w.question_id === qid);
    if (existing) {
      existing.correct_streak = (existing.correct_streak || 0) + 1;
      if (attemptPayload.mode === 'wrong_review' || existing.correct_streak >= 2) {
        existing.mastered = true;
      }
      existing.updated_at = nowIso;
    }
  }

  writeLocalDb(db);
  await recordStudyActivity(user, {
    kind: 'practice',
    questions_done: attemptPayload.total_questions,
    minutes_spent: Math.max(1, Math.round((attemptPayload.duration_seconds || 60) / 60)),
  });
  return saved;
}

export async function updateWrongAnswer(user, questionId, patch) {
  const clean = {};
  if (patch.manual_mastered !== undefined) clean.manual_mastered = Boolean(patch.manual_mastered);
  if (patch.personal_note !== undefined) clean.personal_note = String(patch.personal_note);
  clean.updated_at = new Date().toISOString();

  if (mode === 'supabase') {
    const { error } = await supabaseClient
      .from('wrong_answers')
      .update(clean)
      .eq('user_id', user.id)
      .eq('question_id', questionId);
    if (error) throw new Error(error.message);
    return;
  }

  const db = await ensureLocalDb();
  const row = db.wrong_answers.find((w) => w.user_id === user.id && w.question_id === questionId);
  if (row) {
    Object.assign(row, clean);
    row.mastered = Boolean(row.verified_mastered || row.manual_mastered);
    writeLocalDb(db);
  }
}

export async function removeWrongAnswer(user, questionId) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient
      .from('wrong_answers')
      .delete()
      .eq('user_id', user.id)
      .eq('question_id', questionId);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.wrong_answers = db.wrong_answers.filter((w) => !(w.user_id === user.id && w.question_id === questionId));
  writeLocalDb(db);
}

export async function toggleBookmark(user, questionId, isCurrentlyBookmarked) {
  if (mode === 'supabase') {
    if (isCurrentlyBookmarked) {
      await supabaseClient.from('bookmarks').delete().eq('user_id', user.id).eq('question_id', questionId);
    } else {
      await supabaseClient.from('bookmarks').upsert({ user_id: user.id, question_id: questionId });
    }
    return !isCurrentlyBookmarked;
  }
  const db = await ensureLocalDb();
  const idx = db.bookmarks.findIndex((b) => b.user_id === user.id && b.question_id === questionId);
  if (idx >= 0) {
    db.bookmarks.splice(idx, 1);
    writeLocalDb(db);
    return false;
  }
  db.bookmarks.push({ user_id: user.id, question_id: questionId, created_at: new Date().toISOString() });
  writeLocalDb(db);
  return true;
}

// =====================================================================
// FLASHCARDS & SM-2 PROGRESS
// =====================================================================
export async function saveDeck(user, deck) {
  const payload = {
    id: deck.id || uid('deck'),
    subject_id: deck.subject_id || null,
    owner_id: deck.is_public && user.role === 'admin' ? null : (deck.owner_id ?? user.id),
    title: String(deck.title).trim(),
    description: String(deck.description || '').trim(),
    color: deck.color || '#4F46E5',
    is_public: user.role === 'admin' ? Boolean(deck.is_public) : false,
    enable_tts: Boolean(deck.enable_tts),
    tts_lang: deck.tts_lang || 'en-US',
  };

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('flashcard_decks').upsert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const idx = db.decks.findIndex((d) => d.id === payload.id);
  if (idx >= 0) db.decks[idx] = { ...db.decks[idx], ...payload };
  else db.decks.unshift(payload);
  writeLocalDb(db);
  return payload;
}

export async function deleteDeck(deckId) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('flashcard_decks').delete().eq('id', deckId);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.decks = db.decks.filter((d) => d.id !== deckId);
  db.flashcards = db.flashcards.filter((c) => c.deck_id !== deckId);
  writeLocalDb(db);
}

export async function saveFlashcard(card) {
  const payload = {
    id: card.id || uid('fc'),
    deck_id: card.deck_id,
    front: String(card.front).trim(),
    back: String(card.back).trim(),
    example: String(card.example || '').trim(),
    phonetic: String(card.phonetic || '').trim(),
    card_order: Number(card.card_order || 0),
  };

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('flashcards').upsert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const idx = db.flashcards.findIndex((c) => c.id === payload.id);
  if (idx >= 0) db.flashcards[idx] = { ...db.flashcards[idx], ...payload };
  else db.flashcards.push(payload);
  writeLocalDb(db);
  return payload;
}

export async function deleteFlashcard(cardId) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('flashcards').delete().eq('id', cardId);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.flashcards = db.flashcards.filter((c) => c.id !== cardId);
  db.flashcard_progress = db.flashcard_progress.filter((p) => p.card_id !== cardId);
  writeLocalDb(db);
}

export async function reviewFlashcard(user, cardId, prevProgress, quality) {
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.rpc('submit_flashcard_review', {
      p_card_id: cardId,
      p_quality: Number(quality) || 3,
    });
    if (error) throw new Error(error.message);
    return data;
  }

  const db = await ensureLocalDb();
  const deckCards = db.flashcards.filter((c) => c.deck_id === db.flashcards.find((x) => x.id === cardId)?.deck_id).length;
  const isDue = !prevProgress || new Date(prevProgress.due_at).getTime() <= Date.now();
  const next = computeSM2(prevProgress, quality);
  const record = { user_id: user.id, card_id: cardId, ...next };
  if (isDue || quality === 1 || !prevProgress) {
    const idx = db.flashcard_progress.findIndex((p) => p.user_id === user.id && p.card_id === cardId);
    if (idx >= 0) db.flashcard_progress[idx] = record;
    else db.flashcard_progress.push(record);
  }
  const counted = Boolean(isDue && quality >= 2 && deckCards >= 3);
  if (counted) {
    db.study_sessions.push({
      id: uid('ss'),
      user_id: user.id,
      study_date: todayIsoDate(),
      kind: 'flashcard',
      questions_done: 0,
      cards_done: 1,
      minutes_spent: 0,
      created_at: new Date().toISOString(),
    });
  }
  writeLocalDb(db);
  return {
    is_due: isDue,
    counted,
    deck_too_small: deckCards < 3,
    xp_awarded: counted ? 3 : 0,
    shield_used: false,
    progress: record,
  };
}

// =====================================================================
// ADMIN CRUD (SUBJECTS, TOPICS, EXAMS, QUESTIONS)
// =====================================================================
export async function saveSubject(subject) {
  const payload = {
    id: subject.id || uid('sub'),
    name: String(subject.name).trim(),
    code: String(subject.code || 'SUB').trim().toUpperCase(),
    description: String(subject.description || '').trim(),
    color: subject.color || '#4F46E5',
    icon: subject.icon || 'book',
    sort_order: Number(subject.sort_order || 99),
  };
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('subjects').upsert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }
  const db = await ensureLocalDb();
  const idx = db.subjects.findIndex((s) => s.id === payload.id);
  if (idx >= 0) db.subjects[idx] = payload;
  else db.subjects.push(payload);
  writeLocalDb(db);
  return payload;
}

export async function deleteSubject(id) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('subjects').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.subjects = db.subjects.filter((s) => s.id !== id);
  db.topics = db.topics.filter((t) => t.subject_id !== id);
  db.exams = db.exams.filter((e) => e.subject_id !== id);
  db.questions = db.questions.filter((q) => q.subject_id !== id);
  writeLocalDb(db);
}

export async function saveTopic(topic) {
  const payload = {
    id: topic.id || uid('top'),
    subject_id: topic.subject_id,
    name: String(topic.name).trim(),
    description: String(topic.description || '').trim(),
    keywords: normalizeKeywordsList(topic.keywords),
    sort_order: Number(topic.sort_order || 99),
  };
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('topics').upsert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }
  const db = await ensureLocalDb();
  const idx = db.topics.findIndex((t) => t.id === payload.id);
  if (idx >= 0) db.topics[idx] = payload;
  else db.topics.push(payload);
  writeLocalDb(db);
  return payload;
}

export async function deleteTopic(id) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('topics').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.topics = db.topics.filter((t) => t.id !== id);
  db.questions.forEach((q) => { if (q.topic_id === id) q.topic_id = null; });
  writeLocalDb(db);
}

export async function saveExam(exam) {
  const payload = {
    id: exam.id || uid('exam'),
    subject_id: exam.subject_id,
    title: String(exam.title).trim(),
    description: String(exam.description || '').trim(),
    summary_md: String(exam.summary_md || '').trim(),
    duration_minutes: Math.max(1, Number(exam.duration_minutes) || 30),
    difficulty: exam.difficulty || 'medium',
    grade_level: String(exam.grade_level || 'Lớp 12').trim(),
    exam_term: ['GHK1', 'CK1', 'GHK2', 'CK2', 'OTHER'].includes(exam.exam_term) ? exam.exam_term : null,
    year: exam.year ? Number(exam.year) : new Date().getFullYear(),
    province: String(exam.province || '').trim().slice(0, 80),
    school: String(exam.school || '').trim().slice(0, 120),
    school_short: String(exam.school_short || '').trim().slice(0, 32),
    keywords: normalizeKeywordsList(exam.keywords),
    is_published: exam.is_published !== false,
  };
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('exams').upsert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }
  const db = await ensureLocalDb();
  const idx = db.exams.findIndex((e) => e.id === payload.id);
  if (idx >= 0) db.exams[idx] = { ...db.exams[idx], ...payload };
  else db.exams.unshift(payload);
  writeLocalDb(db);
  return payload;
}

export async function deleteExam(id) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('exams').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.exams = db.exams.filter((e) => e.id !== id);
  db.questions.forEach((q) => { if (q.exam_id === id) q.exam_id = null; });
  writeLocalDb(db);
}

export async function saveQuestion(question) {
  const qType = ['mcq', 'tf', 'tf4', 'short', 'writing', 'essay'].includes(question.type) ? question.type : 'mcq';
  if (qType === 'writing' && question.subject_id !== 'anh') {
    throw new Error('Dạng câu hỏi Writing (viết lại câu) chỉ hỗ trợ cho môn Tiếng Anh.');
  }
  const payload = {
    id: question.id || uid('q'),
    subject_id: question.subject_id,
    topic_id: question.topic_id || null,
    exam_id: question.exam_id || null,
    question_order: Number(question.question_order || 0),
    type: qType,
    difficulty: question.difficulty || 'medium',
    content: String(question.content).trim(),
    options: (qType === 'mcq' || qType === 'tf4') ? (question.options || []).map((o) => String(o).trim()) : [],
    correct_answer: String(question.correct_answer ?? '').trim(),
    explanation: String(question.explanation || '').trim(),
    hint: String(question.hint || '').trim(),
    audio_url: String(question.audio_url || '').trim(),
    audio_script: String(question.audio_script || '').trim(),
    audio_group: String(question.audio_group || '').trim(),
    audio_max_plays: Math.min(10, Math.max(0, Number(question.audio_max_plays ?? 2))),
    writing_prompt: String(question.writing_prompt || '').trim(),
    essay_rubric: qType === 'essay' ? normalizeRubricList(question.essay_rubric) : [],
    is_published: question.is_published !== false,
  };
  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('questions').upsert(payload).select('*').single();
    if (error) throw new Error(error.message);
    return data;
  }
  const db = await ensureLocalDb();
  const idx = db.questions.findIndex((q) => q.id === payload.id);
  if (idx >= 0) db.questions[idx] = { ...db.questions[idx], ...payload };
  else db.questions.push(payload);
  writeLocalDb(db);
  return payload;
}

export async function bulkSaveQuestions(questionsList) {
  if (!Array.isArray(questionsList) || !questionsList.length) return [];
  const normalized = questionsList.map((q, i) => {
    const t = ['mcq', 'tf', 'tf4', 'short', 'writing', 'essay'].includes(q.type) ? q.type : 'mcq';
    const safeType = (t === 'writing' && q.subject_id !== 'anh') ? 'short' : t;
    return {
      id: q.id || uid('q'),
      subject_id: q.subject_id,
      topic_id: q.topic_id || null,
      exam_id: q.exam_id || null,
      question_order: Number(q.question_order || i + 1),
      type: safeType,
      difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
      content: String(q.content || '').trim(),
      options: (safeType === 'mcq' || safeType === 'tf4') ? (q.options || []).map((o) => String(o).trim()) : [],
      correct_answer: String(q.correct_answer ?? '').trim(),
      explanation: String(q.explanation || '').trim(),
      hint: String(q.hint || '').trim(),
      audio_url: String(q.audio_url || '').trim(),
      audio_script: String(q.audio_script || '').trim(),
      audio_group: String(q.audio_group || '').trim(),
      audio_max_plays: Math.min(10, Math.max(0, Number(q.audio_max_plays ?? 2))),
      writing_prompt: String(q.writing_prompt || '').trim(),
      essay_rubric: safeType === 'essay' ? normalizeRubricList(q.essay_rubric) : [],
      is_published: q.is_published !== false,
    };
  }).filter((q) => q.content);

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.from('questions').upsert(normalized).select('*');
    if (error) throw new Error(error.message);
    return data || normalized;
  }

  const db = await ensureLocalDb();
  for (const item of normalized) {
    const idx = db.questions.findIndex((x) => x.id === item.id);
    if (idx >= 0) db.questions[idx] = item;
    else db.questions.push(item);
  }
  writeLocalDb(db);
  return normalized;
}

export async function deleteQuestion(id) {
  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('questions').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return;
  }
  const db = await ensureLocalDb();
  db.questions = db.questions.filter((q) => q.id !== id);
  db.wrong_answers = db.wrong_answers.filter((w) => w.question_id !== id);
  db.bookmarks = db.bookmarks.filter((b) => b.question_id !== id);
  writeLocalDb(db);
}

export async function resetLocalDemoData() {
  if (mode !== 'demo') return;
  localStorage.removeItem(STORAGE_KEY);
  await ensureLocalDb();
}
