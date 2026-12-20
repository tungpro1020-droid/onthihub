-- =====================================================================
-- ÔnThiHub - Supabase PostgreSQL Schema & Row Level Security (RLS)
-- Đã tối ưu theo Supabase Security & Postgres Best Practices
-- Hướng dẫn: Chạy toàn bộ file này trong Supabase Dashboard -> SQL Editor
-- =====================================================================

-- 1. Extensions & Private Schema (không lộ hàm privileged ra Data API)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

-- 2. Profiles table (linked to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL DEFAULT 'Học sinh',
  role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'admin')),
  grade_level TEXT DEFAULT 'Lớp 12',
  target_exam TEXT DEFAULT 'THPT Quốc gia',
  daily_goal INTEGER NOT NULL DEFAULT 20 CHECK (daily_goal BETWEEN 5 AND 200),
  streak_count INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_study_date DATE,
  avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
  nickname TEXT NOT NULL DEFAULT '',
  use_nickname BOOLEAN NOT NULL DEFAULT FALSE,
  show_on_leaderboard BOOLEAN NOT NULL DEFAULT TRUE,
  xp_total INTEGER NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  xp_season INTEGER NOT NULL DEFAULT 0 CHECK (xp_season >= 0),
  season_key TEXT NOT NULL DEFAULT to_char(CURRENT_DATE, 'YYYY-MM'),
  best_combo INTEGER NOT NULL DEFAULT 0 CHECK (best_combo >= 0),
  streak_shields INTEGER NOT NULL DEFAULT 0 CHECK (streak_shields BETWEEN 0 AND 3),
  favorite_subject_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Helper functions trong schema private (tránh đệ quy RLS & không lộ RPC công khai)
CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL THEN FALSE
    ELSE EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'admin'
    )
  END;
$$;

REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name TEXT;
  v_colors TEXT[] := ARRAY['#4F46E5','#0284C7','#0D9488','#7C3AED','#E11D48','#D97706','#059669'];
BEGIN
  v_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''), split_part(NEW.email, '@', 1));
  INSERT INTO public.profiles (id, email, full_name, role, grade_level, avatar_color)
  VALUES (
    NEW.id,
    NEW.email,
    v_name,
    'student', -- Luôn mặc định là student; chỉ nâng quyền admin bằng SQL Editor
    COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data ->> 'grade_level'), ''), 'Lớp 12'),
    v_colors[1 + floor(random() * array_length(v_colors, 1))::int]
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_user();

-- Khóa không cho client tự đổi role của chính mình trên profiles
CREATE OR REPLACE FUNCTION private.protect_profile_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF current_setting('role', true) IN ('anon', 'authenticated') AND NOT private.is_admin() THEN
      RAISE EXCEPTION 'Không được phép tự thay đổi quyền tài khoản (role).';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.protect_profile_role() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_profile_role ON public.profiles;
CREATE TRIGGER trg_protect_profile_role
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.protect_profile_role();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 4. Subjects (Môn học)
CREATE TABLE IF NOT EXISTS public.subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  description TEXT DEFAULT '',
  color TEXT NOT NULL DEFAULT '#4F46E5',
  icon TEXT NOT NULL DEFAULT 'book',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Topics / Question Types (Chuyên đề / Dạng bài)
CREATE TABLE IF NOT EXISTS public.topics (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_topics_subject ON public.topics(subject_id);

-- 6. Exams (Đề thi)
CREATE TABLE IF NOT EXISTS public.exams (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 45 CHECK (duration_minutes BETWEEN 1 AND 300),
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  grade_level TEXT DEFAULT 'Lớp 12',
  exam_term TEXT CHECK (exam_term IS NULL OR exam_term IN ('GHK1', 'CK1', 'GHK2', 'CK2', 'OTHER')),
  year INTEGER,
  keywords TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exams_subject ON public.exams(subject_id);
CREATE INDEX IF NOT EXISTS idx_exams_grade_term ON public.exams(grade_level, exam_term);
CREATE INDEX IF NOT EXISTS idx_exams_created_by ON public.exams(created_by);

DROP TRIGGER IF EXISTS trg_exams_updated_at ON public.exams;
CREATE TRIGGER trg_exams_updated_at
  BEFORE UPDATE ON public.exams
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 7. Questions (Ngân hàng câu hỏi)
CREATE TABLE IF NOT EXISTS public.questions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  topic_id TEXT REFERENCES public.topics(id) ON DELETE SET NULL,
  exam_id TEXT REFERENCES public.exams(id) ON DELETE SET NULL,
  question_order INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'mcq' CHECK (type IN ('mcq', 'tf', 'tf4', 'short')),
  difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
  content TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_answer TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  hint TEXT DEFAULT '',
  tags TEXT[] DEFAULT ARRAY[]::TEXT[],
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_questions_subject ON public.questions(subject_id);
CREATE INDEX IF NOT EXISTS idx_questions_topic ON public.questions(topic_id);
CREATE INDEX IF NOT EXISTS idx_questions_exam ON public.questions(exam_id, question_order);
CREATE INDEX IF NOT EXISTS idx_questions_created_by ON public.questions(created_by);

DROP TRIGGER IF EXISTS trg_questions_updated_at ON public.questions;
CREATE TRIGGER trg_questions_updated_at
  BEFORE UPDATE ON public.questions
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 8. Attempts (Lịch sử làm bài)
CREATE TABLE IF NOT EXISTS public.attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('exam', 'topic', 'wrong_review', 'bookmarks')),
  exam_id TEXT REFERENCES public.exams(id) ON DELETE SET NULL,
  subject_id TEXT REFERENCES public.subjects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  total_questions INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  score NUMERIC(5,2) NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  question_ids TEXT[] DEFAULT ARRAY[]::TEXT[],
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_attempts_user_created ON public.attempts(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attempts_exam ON public.attempts(exam_id);
CREATE INDEX IF NOT EXISTS idx_attempts_subject ON public.attempts(subject_id);

-- 9. Wrong Answers Notebook (Sổ tay câu sai)
CREATE TABLE IF NOT EXISTS public.wrong_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  wrong_count INTEGER NOT NULL DEFAULT 1,
  correct_streak INTEGER NOT NULL DEFAULT 0,
  last_user_answer TEXT DEFAULT '',
  personal_note TEXT DEFAULT '',
  mastered BOOLEAN NOT NULL DEFAULT FALSE,
  last_wrong_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_wrong_user_mastered ON public.wrong_answers(user_id, mastered, last_wrong_at DESC);
CREATE INDEX IF NOT EXISTS idx_wrong_question ON public.wrong_answers(question_id);

-- 10. Bookmarks (Câu hỏi đánh dấu)
CREATE TABLE IF NOT EXISTS public.bookmarks (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_question ON public.bookmarks(question_id);

-- 11. Flashcard Decks (Bộ thẻ Flashcard)
CREATE TABLE IF NOT EXISTS public.flashcard_decks (
  id TEXT PRIMARY KEY,
  subject_id TEXT REFERENCES public.subjects(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  color TEXT NOT NULL DEFAULT '#4F46E5',
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  enable_tts BOOLEAN NOT NULL DEFAULT FALSE,
  tts_lang TEXT NOT NULL DEFAULT 'en-US',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_decks_owner ON public.flashcard_decks(owner_id);
CREATE INDEX IF NOT EXISTS idx_decks_subject ON public.flashcard_decks(subject_id);

DROP TRIGGER IF EXISTS trg_decks_updated_at ON public.flashcard_decks;
CREATE TRIGGER trg_decks_updated_at
  BEFORE UPDATE ON public.flashcard_decks
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- 12. Flashcards
CREATE TABLE IF NOT EXISTS public.flashcards (
  id TEXT PRIMARY KEY,
  deck_id TEXT NOT NULL REFERENCES public.flashcard_decks(id) ON DELETE CASCADE,
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  example TEXT DEFAULT '',
  phonetic TEXT DEFAULT '',
  card_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_flashcards_deck ON public.flashcards(deck_id, card_order);

-- 13. Flashcard Spaced Repetition Progress (SM-2)
CREATE TABLE IF NOT EXISTS public.flashcard_progress (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES public.flashcards(id) ON DELETE CASCADE,
  repetitions INTEGER NOT NULL DEFAULT 0,
  interval_days INTEGER NOT NULL DEFAULT 0,
  ease_factor NUMERIC(4,2) NOT NULL DEFAULT 2.50,
  lapses INTEGER NOT NULL DEFAULT 0,
  due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_reviewed_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, card_id)
);
CREATE INDEX IF NOT EXISTS idx_fc_progress_card ON public.flashcard_progress(card_id);

-- 14. Study Sessions (Nhật ký học tập & Pomodoro)
CREATE TABLE IF NOT EXISTS public.study_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  study_date DATE NOT NULL DEFAULT CURRENT_DATE,
  kind TEXT NOT NULL DEFAULT 'practice' CHECK (kind IN ('practice', 'flashcard', 'pomodoro')),
  questions_done INTEGER NOT NULL DEFAULT 0,
  cards_done INTEGER NOT NULL DEFAULT 0,
  minutes_spent INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_study_sessions_user_date ON public.study_sessions(user_id, study_date DESC);

-- 15. Challenges (Phòng thách đấu bạn bè)
CREATE TABLE IF NOT EXISTS public.challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  exam_id TEXT REFERENCES public.exams(id) ON DELETE SET NULL,
  subject_id TEXT REFERENCES public.subjects(id) ON DELETE SET NULL,
  question_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  duration_minutes INTEGER NOT NULL DEFAULT 15 CHECK (duration_minutes BETWEEN 1 AND 180),
  creator_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  creator_label TEXT NOT NULL DEFAULT 'Học sinh',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);
CREATE INDEX IF NOT EXISTS idx_challenges_code ON public.challenges(code);
CREATE INDEX IF NOT EXISTS idx_challenges_exam ON public.challenges(exam_id);
CREATE INDEX IF NOT EXISTS idx_challenges_creator ON public.challenges(creator_id);
CREATE INDEX IF NOT EXISTS idx_challenges_subject ON public.challenges(subject_id);

-- 16. Challenge Entries (Bảng điểm phòng thách đấu)
CREATE TABLE IF NOT EXISTS public.challenge_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge_id UUID NOT NULL REFERENCES public.challenges(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#4F46E5',
  score NUMERIC(5,2) NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (challenge_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_challenge_entries_ch ON public.challenge_entries(challenge_id, score DESC, duration_seconds ASC);
CREATE INDEX IF NOT EXISTS idx_challenge_entries_user ON public.challenge_entries(user_id);

-- =====================================================================
-- DATA API GRANTS (Phòng trường hợp project tắt auto-expose)
-- =====================================================================
GRANT SELECT ON public.subjects, public.topics, public.exams, public.questions, public.flashcard_decks, public.flashcards TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.profiles,
  public.subjects,
  public.topics,
  public.exams,
  public.questions,
  public.attempts,
  public.wrong_answers,
  public.bookmarks,
  public.flashcard_decks,
  public.flashcards,
  public.flashcard_progress,
  public.study_sessions,
  public.challenges,
  public.challenge_entries
TO authenticated;

-- =====================================================================
-- ROW LEVEL SECURITY (RLS)
-- =====================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.topics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wrong_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_decks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.flashcard_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.challenge_entries ENABLE ROW LEVEL SECURITY;

-- Profiles
DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (select auth.uid()) OR (select private.is_admin()));

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- Subjects
DROP POLICY IF EXISTS "subjects_read_all" ON public.subjects;
CREATE POLICY "subjects_read_all" ON public.subjects
  FOR SELECT TO anon, authenticated USING (TRUE);

DROP POLICY IF EXISTS "subjects_admin_insert" ON public.subjects;
CREATE POLICY "subjects_admin_insert" ON public.subjects
  FOR INSERT TO authenticated WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "subjects_admin_update" ON public.subjects;
CREATE POLICY "subjects_admin_update" ON public.subjects
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "subjects_admin_delete" ON public.subjects;
CREATE POLICY "subjects_admin_delete" ON public.subjects
  FOR DELETE TO authenticated USING ((select private.is_admin()));

-- Topics
DROP POLICY IF EXISTS "topics_read_all" ON public.topics;
CREATE POLICY "topics_read_all" ON public.topics
  FOR SELECT TO anon, authenticated USING (TRUE);

DROP POLICY IF EXISTS "topics_admin_insert" ON public.topics;
CREATE POLICY "topics_admin_insert" ON public.topics
  FOR INSERT TO authenticated WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "topics_admin_update" ON public.topics;
CREATE POLICY "topics_admin_update" ON public.topics
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "topics_admin_delete" ON public.topics;
CREATE POLICY "topics_admin_delete" ON public.topics
  FOR DELETE TO authenticated USING ((select private.is_admin()));

-- Exams (Tách anon & authenticated để anon không bao giờ gọi private.is_admin())
DROP POLICY IF EXISTS "exams_read_anon" ON public.exams;
CREATE POLICY "exams_read_anon" ON public.exams
  FOR SELECT TO anon USING (is_published = TRUE);

DROP POLICY IF EXISTS "exams_read_auth" ON public.exams;
CREATE POLICY "exams_read_auth" ON public.exams
  FOR SELECT TO authenticated
  USING (is_published = TRUE OR (select private.is_admin()));

DROP POLICY IF EXISTS "exams_admin_insert" ON public.exams;
CREATE POLICY "exams_admin_insert" ON public.exams
  FOR INSERT TO authenticated WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "exams_admin_update" ON public.exams;
CREATE POLICY "exams_admin_update" ON public.exams
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "exams_admin_delete" ON public.exams;
CREATE POLICY "exams_admin_delete" ON public.exams
  FOR DELETE TO authenticated USING ((select private.is_admin()));

-- Questions
DROP POLICY IF EXISTS "questions_read_anon" ON public.questions;
CREATE POLICY "questions_read_anon" ON public.questions
  FOR SELECT TO anon USING (is_published = TRUE);

DROP POLICY IF EXISTS "questions_read_auth" ON public.questions;
CREATE POLICY "questions_read_auth" ON public.questions
  FOR SELECT TO authenticated
  USING (is_published = TRUE OR (select private.is_admin()));

DROP POLICY IF EXISTS "questions_admin_insert" ON public.questions;
CREATE POLICY "questions_admin_insert" ON public.questions
  FOR INSERT TO authenticated WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "questions_admin_update" ON public.questions;
CREATE POLICY "questions_admin_update" ON public.questions
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

DROP POLICY IF EXISTS "questions_admin_delete" ON public.questions;
CREATE POLICY "questions_admin_delete" ON public.questions
  FOR DELETE TO authenticated USING ((select private.is_admin()));

-- Attempts (Học sinh chỉ xem/ghi bài của mình; Admin xem được để thống kê)
DROP POLICY IF EXISTS "attempts_select" ON public.attempts;
CREATE POLICY "attempts_select" ON public.attempts
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) OR (select private.is_admin()));

DROP POLICY IF EXISTS "attempts_insert_own" ON public.attempts;
CREATE POLICY "attempts_insert_own" ON public.attempts
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "attempts_update_own" ON public.attempts;
CREATE POLICY "attempts_update_own" ON public.attempts
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "attempts_delete_own" ON public.attempts;
CREATE POLICY "attempts_delete_own" ON public.attempts
  FOR DELETE TO authenticated
  USING (user_id = (select auth.uid()));

-- Wrong answers (Riêng tư tuyệt đối)
DROP POLICY IF EXISTS "wrong_own_all" ON public.wrong_answers;
CREATE POLICY "wrong_own_all" ON public.wrong_answers
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- Bookmarks (Riêng tư tuyệt đối)
DROP POLICY IF EXISTS "bookmarks_own_all" ON public.bookmarks;
CREATE POLICY "bookmarks_own_all" ON public.bookmarks
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- Flashcard decks
DROP POLICY IF EXISTS "decks_read_anon" ON public.flashcard_decks;
CREATE POLICY "decks_read_anon" ON public.flashcard_decks
  FOR SELECT TO anon USING (is_public = TRUE);

DROP POLICY IF EXISTS "decks_read_auth" ON public.flashcard_decks;
CREATE POLICY "decks_read_auth" ON public.flashcard_decks
  FOR SELECT TO authenticated
  USING (is_public = TRUE OR owner_id = (select auth.uid()) OR (select private.is_admin()));

DROP POLICY IF EXISTS "decks_insert_own_or_admin" ON public.flashcard_decks;
CREATE POLICY "decks_insert_own_or_admin" ON public.flashcard_decks
  FOR INSERT TO authenticated
  WITH CHECK ((owner_id = (select auth.uid()) AND is_public = FALSE) OR (select private.is_admin()));

DROP POLICY IF EXISTS "decks_update_own_or_admin" ON public.flashcard_decks;
CREATE POLICY "decks_update_own_or_admin" ON public.flashcard_decks
  FOR UPDATE TO authenticated
  USING (owner_id = (select auth.uid()) OR (select private.is_admin()))
  WITH CHECK ((owner_id = (select auth.uid()) AND is_public = FALSE) OR (select private.is_admin()));

DROP POLICY IF EXISTS "decks_delete_own_or_admin" ON public.flashcard_decks;
CREATE POLICY "decks_delete_own_or_admin" ON public.flashcard_decks
  FOR DELETE TO authenticated
  USING (owner_id = (select auth.uid()) OR (select private.is_admin()));

-- Flashcards
DROP POLICY IF EXISTS "cards_read_anon" ON public.flashcards;
CREATE POLICY "cards_read_anon" ON public.flashcards
  FOR SELECT TO anon
  USING (EXISTS (SELECT 1 FROM public.flashcard_decks d WHERE d.id = deck_id AND d.is_public = TRUE));

DROP POLICY IF EXISTS "cards_read_auth" ON public.flashcards;
CREATE POLICY "cards_read_auth" ON public.flashcards
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.flashcard_decks d
      WHERE d.id = deck_id
        AND (d.is_public = TRUE OR d.owner_id = (select auth.uid()) OR (select private.is_admin()))
    )
  );

DROP POLICY IF EXISTS "cards_insert_own_or_admin" ON public.flashcards;
CREATE POLICY "cards_insert_own_or_admin" ON public.flashcards
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.flashcard_decks d
      WHERE d.id = deck_id AND (d.owner_id = (select auth.uid()) OR (select private.is_admin()))
    )
  );

DROP POLICY IF EXISTS "cards_update_own_or_admin" ON public.flashcards;
CREATE POLICY "cards_update_own_or_admin" ON public.flashcards
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.flashcard_decks d
      WHERE d.id = deck_id AND (d.owner_id = (select auth.uid()) OR (select private.is_admin()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.flashcard_decks d
      WHERE d.id = deck_id AND (d.owner_id = (select auth.uid()) OR (select private.is_admin()))
    )
  );

DROP POLICY IF EXISTS "cards_delete_own_or_admin" ON public.flashcards;
CREATE POLICY "cards_delete_own_or_admin" ON public.flashcards
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.flashcard_decks d
      WHERE d.id = deck_id AND (d.owner_id = (select auth.uid()) OR (select private.is_admin()))
    )
  );

-- Flashcard progress (Riêng tư tuyệt đối)
DROP POLICY IF EXISTS "fc_progress_own_all" ON public.flashcard_progress;
CREATE POLICY "fc_progress_own_all" ON public.flashcard_progress
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- Study sessions (Riêng tư tuyệt đối)
DROP POLICY IF EXISTS "study_sessions_own_all" ON public.study_sessions;
CREATE POLICY "study_sessions_own_all" ON public.study_sessions
  FOR ALL TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- Challenges & Challenge entries
DROP POLICY IF EXISTS "challenges_read_auth" ON public.challenges;
CREATE POLICY "challenges_read_auth" ON public.challenges
  FOR SELECT TO authenticated USING (is_active = TRUE);

DROP POLICY IF EXISTS "challenges_insert_own" ON public.challenges;
CREATE POLICY "challenges_insert_own" ON public.challenges
  FOR INSERT TO authenticated WITH CHECK (creator_id = (select auth.uid()));

DROP POLICY IF EXISTS "challenges_delete_own_or_admin" ON public.challenges;
CREATE POLICY "challenges_delete_own_or_admin" ON public.challenges
  FOR DELETE TO authenticated
  USING (creator_id = (select auth.uid()) OR (select private.is_admin()));

DROP POLICY IF EXISTS "challenge_entries_read_auth" ON public.challenge_entries;
CREATE POLICY "challenge_entries_read_auth" ON public.challenge_entries
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "challenge_entries_insert_own" ON public.challenge_entries;
CREATE POLICY "challenge_entries_insert_own" ON public.challenge_entries
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "challenge_entries_update_own" ON public.challenge_entries;
CREATE POLICY "challenge_entries_update_own" ON public.challenge_entries
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

-- RPC Bảng xếp hạng an toàn (không bao giờ lộ email hay dữ liệu riêng tư)
CREATE OR REPLACE FUNCTION public.get_leaderboard(
  p_scope TEXT DEFAULT 'season',
  p_subject_id TEXT DEFAULT NULL,
  p_grade_level TEXT DEFAULT NULL
)
RETURNS TABLE (
  user_id UUID,
  display_name TEXT,
  avatar_color TEXT,
  grade_level TEXT,
  favorite_subject_id TEXT,
  xp_total INTEGER,
  xp_season INTEGER,
  streak_count INTEGER,
  longest_streak INTEGER,
  best_combo INTEGER,
  total_minutes INTEGER,
  attempts_count INTEGER,
  questions_done INTEGER,
  avg_score NUMERIC,
  improvement_delta NUMERIC,
  wrong_mastered INTEGER,
  cards_done INTEGER,
  is_me BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_season_start DATE := date_trunc('month', CURRENT_DATE)::date;
  v_season_key TEXT := to_char(CURRENT_DATE, 'YYYY-MM');
  v_week_ago TIMESTAMPTZ := NOW() - INTERVAL '7 days';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để xem bảng xếp hạng.';
  END IF;

  RETURN QUERY
  WITH base_profiles AS (
    SELECT
      p.id,
      CASE
        WHEN p.use_nickname AND NULLIF(TRIM(p.nickname), '') IS NOT NULL THEN TRIM(p.nickname)
        ELSE p.full_name
      END AS d_name,
      p.avatar_color,
      COALESCE(p.grade_level, 'Lớp 12') AS g_level,
      p.favorite_subject_id,
      p.xp_total,
      CASE WHEN p.season_key = v_season_key THEN p.xp_season ELSE 0 END AS season_xp,
      p.streak_count,
      p.longest_streak,
      p.best_combo,
      (p.id = v_uid) AS me_flag
    FROM public.profiles p
    WHERE p.role <> 'admin'
      AND p.show_on_leaderboard = TRUE
      AND (p_grade_level IS NULL OR p_grade_level = '' OR p_grade_level = 'all' OR p.grade_level = p_grade_level)
      AND (p_subject_id IS NULL OR p_subject_id = '' OR p_subject_id = 'all' OR p.favorite_subject_id = p_subject_id OR EXISTS (
        SELECT 1 FROM public.attempts ax WHERE ax.user_id = p.id AND ax.subject_id = p_subject_id
      ))
  ),
  att_agg AS (
    SELECT
      a.user_id,
      COUNT(*)::int AS att_cnt,
      COALESCE(SUM(a.total_questions), 0)::int AS q_sum,
      COALESCE(ROUND(AVG(a.score)::numeric, 2), 0) AS avg_s,
      COALESCE(ROUND(AVG(a.score) FILTER (WHERE a.created_at >= v_week_ago)::numeric, 2), NULL) AS recent_avg,
      COALESCE(ROUND(AVG(a.score) FILTER (WHERE a.created_at < v_week_ago)::numeric, 2), NULL) AS prev_avg
    FROM public.attempts a
    WHERE (p_scope = 'all' OR a.created_at >= v_season_start::timestamptz)
      AND (p_subject_id IS NULL OR p_subject_id = '' OR p_subject_id = 'all' OR a.subject_id = p_subject_id)
    GROUP BY a.user_id
  ),
  sess_agg AS (
    SELECT
      s.user_id,
      COALESCE(SUM(s.minutes_spent), 0)::int AS mins_sum,
      COALESCE(SUM(s.cards_done), 0)::int AS cards_sum
    FROM public.study_sessions s
    WHERE (p_scope = 'all' OR s.study_date >= v_season_start)
    GROUP BY s.user_id
  ),
  wrong_agg AS (
    SELECT
      w.user_id,
      COUNT(*) FILTER (WHERE w.mastered = TRUE)::int AS mastered_cnt
    FROM public.wrong_answers w
    WHERE (p_scope = 'all' OR w.updated_at >= v_season_start::timestamptz)
    GROUP BY w.user_id
  )
  SELECT
    bp.id,
    bp.d_name,
    bp.avatar_color,
    bp.g_level,
    bp.favorite_subject_id,
    bp.xp_total,
    bp.season_xp,
    bp.streak_count,
    bp.longest_streak,
    bp.best_combo,
    COALESCE(sa.mins_sum, 0),
    COALESCE(aa.att_cnt, 0),
    COALESCE(aa.q_sum, 0),
    COALESCE(aa.avg_s, 0),
    COALESCE(
      CASE
        WHEN aa.recent_avg IS NOT NULL AND aa.prev_avg IS NOT NULL THEN ROUND(aa.recent_avg - aa.prev_avg, 2)
        WHEN aa.recent_avg IS NOT NULL AND aa.recent_avg > 0 THEN ROUND(aa.recent_avg * 0.1, 2)
        ELSE 0
      END, 0
    ),
    COALESCE(wa.mastered_cnt, 0),
    COALESCE(sa.cards_sum, 0),
    bp.me_flag
  FROM base_profiles bp
  LEFT JOIN att_agg aa ON aa.user_id = bp.id
  LEFT JOIN sess_agg sa ON sa.user_id = bp.id
  LEFT JOIN wrong_agg wa ON wa.user_id = bp.id
  ORDER BY (CASE WHEN p_scope = 'all' THEN bp.xp_total ELSE bp.season_xp END) DESC, COALESCE(sa.mins_sum, 0) DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_leaderboard(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_leaderboard(TEXT, TEXT, TEXT) TO authenticated;

-- RPC mua Khiên giữ chuỗi an toàn (trừ 150 XP nguyên tử)
CREATE OR REPLACE FUNCTION public.buy_streak_shield()
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_row public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Bạn cần đăng nhập để mua Khiên giữ chuỗi.';
  END IF;

  SELECT * INTO v_row FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy hồ sơ người dùng.';
  END IF;
  IF v_row.streak_shields >= 3 THEN
    RAISE EXCEPTION 'Bạn đã có tối đa 3 Khiên giữ chuỗi.';
  END IF;
  IF v_row.xp_total < 150 THEN
    RAISE EXCEPTION 'Bạn cần ít nhất 150 XP để đổi 1 Khiên giữ chuỗi.';
  END IF;

  UPDATE public.profiles
  SET xp_total = xp_total - 150,
      streak_shields = streak_shields + 1,
      updated_at = NOW()
  WHERE id = v_uid
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.buy_streak_shield() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buy_streak_shield() TO authenticated;

-- =====================================================================
-- CÁCH CẤP QUYỀN ADMIN CHO TÀI KHOẢN ĐẦU TIÊN:
-- 1. Đăng ký tài khoản trên web bằng email của bạn.
-- 2. Vào Supabase Dashboard -> SQL Editor và chạy lệnh dưới đây:
--
--    UPDATE public.profiles
--    SET role = 'admin'
--    WHERE email = 'email_cua_ban@gmail.com';
-- =====================================================================
