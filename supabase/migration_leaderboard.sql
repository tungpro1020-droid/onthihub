-- =====================================================================
-- ÔnThiHub - Migration bổ sung Bảng xếp hạng, XP/Combo, Hạng mùa,
-- Khiên giữ chuỗi, Quyền riêng tư & Phòng thách đấu bạn bè
-- Dành cho project ĐÃ chạy supabase/schema.sql trước đó.
-- =====================================================================

-- 1. Mở rộng bảng profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS nickname TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS use_nickname BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS show_on_leaderboard BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS xp_total INTEGER NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  ADD COLUMN IF NOT EXISTS xp_season INTEGER NOT NULL DEFAULT 0 CHECK (xp_season >= 0),
  ADD COLUMN IF NOT EXISTS season_key TEXT NOT NULL DEFAULT to_char(CURRENT_DATE, 'YYYY-MM'),
  ADD COLUMN IF NOT EXISTS best_combo INTEGER NOT NULL DEFAULT 0 CHECK (best_combo >= 0),
  ADD COLUMN IF NOT EXISTS streak_shields INTEGER NOT NULL DEFAULT 0 CHECK (streak_shields BETWEEN 0 AND 3),
  ADD COLUMN IF NOT EXISTS favorite_subject_id TEXT REFERENCES public.subjects(id) ON DELETE SET NULL;

-- 2. Bảng Phòng thách đấu bạn bè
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

-- 3. Bảng Điểm phòng thách đấu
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

GRANT SELECT, INSERT, UPDATE, DELETE ON public.challenges, public.challenge_entries TO authenticated;

ALTER TABLE public.challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.challenge_entries ENABLE ROW LEVEL SECURITY;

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

-- 4. RPC Bảng xếp hạng an toàn (không bao giờ lộ email hay dữ liệu riêng tư)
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

-- 5. RPC mua Khiên giữ chuỗi an toàn (trừ 150 XP nguyên tử)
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
