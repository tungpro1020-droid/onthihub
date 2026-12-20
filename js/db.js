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
  generateChallengeCode,
  getPublicDisplayName,
  MAX_STREAK_SHIELDS,
  SHIELD_COST_XP,
} from './gamification.js';
import { computeSM2, computeUpdatedStreak, daysAgoIso, normalizeKeywordsList, todayIsoDate, uid } from './utils.js';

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
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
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

export async function signUp({ email, password, fullName, gradeLevel = 'Lớp 12' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(fullName || '').trim();
  if (!cleanName) throw new Error('Vui lòng nhập họ và tên.');
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Email không hợp lệ.');
  if (String(password || '').length < 6) throw new Error('Mật khẩu phải có ít nhất 6 ký tự.');

  if (mode === 'supabase') {
    const { data, error } = await supabaseClient.auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { full_name: cleanName, grade_level: gradeLevel } },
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
  if (patch.daily_goal !== undefined) allowed.daily_goal = Math.min(200, Math.max(5, Number(patch.daily_goal) || 20));
  if (patch.target_exam !== undefined) allowed.target_exam = String(patch.target_exam).trim();
  if (patch.streak_count !== undefined) allowed.streak_count = Number(patch.streak_count) || 0;
  if (patch.longest_streak !== undefined) allowed.longest_streak = Number(patch.longest_streak) || 0;
  if (patch.last_study_date !== undefined) allowed.last_study_date = patch.last_study_date;
  if (patch.nickname !== undefined) allowed.nickname = String(patch.nickname || '').trim().slice(0, 32);
  if (patch.use_nickname !== undefined) allowed.use_nickname = Boolean(patch.use_nickname);
  if (patch.show_on_leaderboard !== undefined) allowed.show_on_leaderboard = Boolean(patch.show_on_leaderboard);
  if (patch.favorite_subject_id !== undefined) allowed.favorite_subject_id = patch.favorite_subject_id || null;
  if (patch.xp_total !== undefined) allowed.xp_total = Math.max(0, Math.round(Number(patch.xp_total) || 0));
  if (patch.xp_season !== undefined) allowed.xp_season = Math.max(0, Math.round(Number(patch.xp_season) || 0));
  if (patch.season_key !== undefined) allowed.season_key = String(patch.season_key);
  if (patch.best_combo !== undefined) allowed.best_combo = Math.max(0, Math.round(Number(patch.best_combo) || 0));
  if (patch.streak_shields !== undefined) allowed.streak_shields = Math.max(0, Math.min(MAX_STREAK_SHIELDS, Math.round(Number(patch.streak_shields) || 0)));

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
    const [subjectsR, topicsR, examsR, questionsR, decksR, cardsR, attemptsR, wrongR, bmR, fcProgR, sessionsR] =
      await Promise.all([
        supabaseClient.from('subjects').select('*').order('sort_order'),
        supabaseClient.from('topics').select('*').order('sort_order'),
        supabaseClient.from('exams').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('questions').select('*').order('question_order'),
        supabaseClient.from('flashcard_decks').select('*').order('created_at', { ascending: false }),
        supabaseClient.from('flashcards').select('*').order('card_order'),
        user ? supabaseClient.from('attempts').select('*').eq('user_id', user.id).order('created_at', { ascending: false }) : { data: [] },
        user ? supabaseClient.from('wrong_answers').select('*').eq('user_id', user.id).order('last_wrong_at', { ascending: false }) : { data: [] },
        user ? supabaseClient.from('bookmarks').select('*').eq('user_id', user.id) : { data: [] },
        user ? supabaseClient.from('flashcard_progress').select('*').eq('user_id', user.id) : { data: [] },
        user ? supabaseClient.from('study_sessions').select('*').eq('user_id', user.id).order('study_date', { ascending: false }) : { data: [] },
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
      userCount,
    };
  }

  const db = await ensureLocalDb();
  const uidVal = user?.id;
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
    userCount: db.users.length,
  };
}

// =====================================================================
// ATTEMPTS, WRONG ANSWERS, BOOKMARKS, SESSIONS
// =====================================================================
export async function recordStudyActivity(user, { kind = 'practice', questions_done = 0, cards_done = 0, minutes_spent = 1 }) {
  if (!user) return null;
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

  // Tính XP tự động cho flashcard & pomodoro (phần bài làm do awardXp riêng xử lý)
  const sKey = currentSeasonKey();
  const autoXp = kind === 'flashcard'
    ? Math.max(0, Number(cards_done) || 0) * 3
    : kind === 'pomodoro'
      ? Math.max(10, Math.round((Number(minutes_spent) || 25) * 1.1))
      : 0;
  const curSeasonXp = user.season_key === sKey ? Number(user.xp_season || 0) : 0;
  const xpPatch = autoXp > 0
    ? { xp_total: Number(user.xp_total || 0) + autoXp, xp_season: curSeasonXp + autoXp, season_key: sKey }
    : {};
  void yesterday;

  if (mode === 'supabase') {
    await supabaseClient.from('study_sessions').insert({
      user_id: user.id,
      study_date: studyDate,
      kind,
      questions_done,
      cards_done,
      minutes_spent: Math.max(1, Math.round(minutes_spent)),
    });
    const updated = await updateProfile(user.id, { ...streakPatch, ...xpPatch });
    if (updated) updated._shieldUsed = shieldUsed;
    return updated;
  }

  const db = await ensureLocalDb();
  db.study_sessions.push({
    id: uid('ss'),
    user_id: user.id,
    study_date: studyDate,
    kind,
    questions_done,
    cards_done,
    minutes_spent: Math.max(1, Math.round(minutes_spent)),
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
  db.users[idx].xp_total = Number(db.users[idx].xp_total || 0) - SHIELD_COST_XP;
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

export async function getChallengesWithEntries() {
  if (mode === 'supabase') {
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

export async function createChallenge(user, { title, exam_id = null, subject_id = null, subject_code = 'THI', question_ids = [], duration_minutes = 15 }) {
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
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86400000 * 14).toISOString(),
  };
  db.challenges.unshift(saved);
  writeLocalDb(db);
  return saved;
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
  if (patch.mastered !== undefined) clean.mastered = Boolean(patch.mastered);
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
  const next = computeSM2(prevProgress, quality);
  const record = { user_id: user.id, card_id: cardId, ...next };

  if (mode === 'supabase') {
    const { error } = await supabaseClient.from('flashcard_progress').upsert(record);
    if (error) throw new Error(error.message);
    return record;
  }

  const db = await ensureLocalDb();
  const idx = db.flashcard_progress.findIndex((p) => p.user_id === user.id && p.card_id === cardId);
  if (idx >= 0) db.flashcard_progress[idx] = record;
  else db.flashcard_progress.push(record);
  writeLocalDb(db);
  return record;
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
    duration_minutes: Math.max(1, Number(exam.duration_minutes) || 30),
    difficulty: exam.difficulty || 'medium',
    grade_level: String(exam.grade_level || 'Lớp 12').trim(),
    exam_term: ['GHK1', 'CK1', 'GHK2', 'CK2', 'OTHER'].includes(exam.exam_term) ? exam.exam_term : null,
    year: exam.year ? Number(exam.year) : new Date().getFullYear(),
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
  const payload = {
    id: question.id || uid('q'),
    subject_id: question.subject_id,
    topic_id: question.topic_id || null,
    exam_id: question.exam_id || null,
    question_order: Number(question.question_order || 0),
    type: question.type || 'mcq',
    difficulty: question.difficulty || 'medium',
    content: String(question.content).trim(),
    options: (question.type === 'mcq' || question.type === 'tf4') ? (question.options || []).map((o) => String(o).trim()) : [],
    correct_answer: String(question.correct_answer ?? '').trim(),
    explanation: String(question.explanation || '').trim(),
    hint: String(question.hint || '').trim(),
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
  const normalized = questionsList.map((q, i) => ({
    id: q.id || uid('q'),
    subject_id: q.subject_id,
    topic_id: q.topic_id || null,
    exam_id: q.exam_id || null,
    question_order: Number(q.question_order || i + 1),
    type: ['mcq', 'tf', 'tf4', 'short'].includes(q.type) ? q.type : 'mcq',
    difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
    content: String(q.content || '').trim(),
    options: (q.type === 'mcq' || q.type === 'tf4') ? (q.options || []).map((o) => String(o).trim()) : [],
    correct_answer: String(q.correct_answer ?? '').trim(),
    explanation: String(q.explanation || '').trim(),
    hint: String(q.hint || '').trim(),
    is_published: q.is_published !== false,
  })).filter((q) => q.content);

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
