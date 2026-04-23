-- ══════════════════════════════════════════════════════════════
--  근무표 앱 v5 — Supabase SQL 전체 설정
--  Supabase SQL Editor → 전체 복사 → Run
-- ══════════════════════════════════════════════════════════════

-- ── 0. 기존 초기화 (재설치 시 주석 해제)
/*
DROP TABLE IF EXISTS public.comment_likes    CASCADE;
DROP TABLE IF EXISTS public.shift_comments   CASCADE;
DROP TABLE IF EXISTS public.feed_posts       CASCADE;
DROP TABLE IF EXISTS public.notice_reads     CASCADE;
DROP TABLE IF EXISTS public.notices          CASCADE;
DROP TABLE IF EXISTS public.schedules        CASCADE;
DROP TABLE IF EXISTS public.app_users        CASCADE;
*/

-- ── 1. 회원 테이블 (관리자만 기본 삽입, 나머지는 가입 신청만)
CREATE TABLE IF NOT EXISTS public.app_users (
  id         BIGSERIAL    PRIMARY KEY,
  name       TEXT         NOT NULL,
  phone      TEXT         NOT NULL,
  birth      TEXT         NOT NULL,
  role       TEXT         NOT NULL DEFAULT 'employee'
             CHECK (role IN ('employee', 'admin', 'superadmin')),
  status     TEXT         NOT NULL DEFAULT 'pending'
             CHECK (status IN ('pending', 'approved', 'rejected')),
  memo       TEXT         DEFAULT '',
  created_at TIMESTAMPTZ  DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS app_users_name_phone_uidx ON public.app_users (name, phone);

-- ── 2. 근무표 테이블
--   형식: { "이름": { "날짜": "근무유형", ... }, ... }
--   예:   { "김동권": { "6": "[오전]자막", "17": "[새벽]설교" } }
CREATE TABLE IF NOT EXISTS public.schedules (
  id         BIGSERIAL    PRIMARY KEY,
  year       INT          NOT NULL,
  month      INT          NOT NULL,
  -- 전체 월 근무표를 하나의 JSONB로 저장
  data       JSONB        NOT NULL DEFAULT '{}',
  updated_at TIMESTAMPTZ  DEFAULT now(),
  updated_by BIGINT       REFERENCES public.app_users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS schedules_ym_uidx ON public.schedules (year, month);

-- ── 3. 공지 테이블
CREATE TABLE IF NOT EXISTS public.notices (
  id         BIGSERIAL    PRIMARY KEY,
  title      TEXT         NOT NULL,
  body       TEXT         NOT NULL,
  created_by BIGINT       REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ  DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.notice_reads (
  notice_id  BIGINT NOT NULL REFERENCES public.notices(id)   ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  read_at    TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (notice_id, user_id)
);

-- ── 4. 피드(소통) 테이블
CREATE TABLE IF NOT EXISTS public.feed_posts (
  id          BIGSERIAL   PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  content     TEXT        NOT NULL,
  is_private  BOOLEAN     NOT NULL DEFAULT true,
  admin_reply TEXT,
  replied_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT now()
);

-- ── 5. 날짜별 댓글 테이블
CREATE TABLE IF NOT EXISTS public.shift_comments (
  id         BIGSERIAL   PRIMARY KEY,
  year       INT         NOT NULL,
  month      INT         NOT NULL,
  day        INT         NOT NULL,
  user_id    BIGINT      NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  content    TEXT        NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ── 6. 댓글 좋아요 테이블
CREATE TABLE IF NOT EXISTS public.comment_likes (
  comment_id BIGINT NOT NULL REFERENCES public.shift_comments(id) ON DELETE CASCADE,
  user_id    BIGINT NOT NULL REFERENCES public.app_users(id)      ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (comment_id, user_id)
);

-- ── RLS 설정
ALTER TABLE public.app_users      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedules      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notices        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notice_reads   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feed_posts     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment_likes  ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  DROP POLICY IF EXISTS "anon_all" ON public.app_users;
  DROP POLICY IF EXISTS "anon_all" ON public.schedules;
  DROP POLICY IF EXISTS "anon_all" ON public.notices;
  DROP POLICY IF EXISTS "anon_all" ON public.notice_reads;
  DROP POLICY IF EXISTS "anon_all" ON public.feed_posts;
  DROP POLICY IF EXISTS "anon_all" ON public.shift_comments;
  DROP POLICY IF EXISTS "anon_all" ON public.comment_likes;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE POLICY "anon_all" ON public.app_users      FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "anon_all" ON public.schedules      FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "anon_all" ON public.notices        FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "anon_all" ON public.notice_reads   FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "anon_all" ON public.feed_posts     FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "anon_all" ON public.shift_comments FOR ALL TO anon USING (true) WITH CHECK (true);
CREATE POLICY "anon_all" ON public.comment_likes  FOR ALL TO anon USING (true) WITH CHECK (true);

-- ── 관리자 계정만 기본 삽입 (다른 직원 계정은 넣지 않음)
INSERT INTO public.app_users (name, phone, birth, role, status)
VALUES ('김동권', '0932', '890726', 'admin', 'approved')
ON CONFLICT (name, phone) DO UPDATE SET role = 'admin', status = 'approved';

-- 확인: SELECT id, name, role, status FROM public.app_users;
-- 근무표 확인: SELECT year, month, data FROM public.schedules;
