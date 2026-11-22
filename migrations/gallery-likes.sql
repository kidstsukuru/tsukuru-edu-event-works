-- ギャラリー「いいね」：匿名来場者でも押せる（client_key で二重押し防止）

ALTER TABLE public.games
  ADD COLUMN IF NOT EXISTS like_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.games.like_count IS 'いいね数（game_likes と同期。toggle_game_like 経由で更新）';

CREATE TABLE IF NOT EXISTS public.game_likes (
  game_id uuid NOT NULL REFERENCES public.games(id) ON DELETE CASCADE,
  client_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, client_key),
  CONSTRAINT game_likes_client_key_len CHECK (char_length(client_key) BETWEEN 8 AND 80)
);

CREATE INDEX IF NOT EXISTS game_likes_game_id_idx ON public.game_likes (game_id);

ALTER TABLE public.game_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read game_likes" ON public.game_likes;
CREATE POLICY "Public read game_likes" ON public.game_likes
  FOR SELECT TO anon, authenticated
  USING (true);

-- 匿名の直接 INSERT/UPDATE/DELETE は不可。RPC のみ。
CREATE OR REPLACE FUNCTION public.toggle_game_like(p_game_id uuid, p_client_key text)
RETURNS TABLE(like_count integer, liked boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_liked boolean;
  v_count integer;
BEGIN
  IF p_game_id IS NULL OR p_client_key IS NULL OR char_length(p_client_key) < 8 OR char_length(p_client_key) > 80 THEN
    RAISE EXCEPTION 'invalid like request';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.games g
    WHERE g.id = p_game_id
      AND g.is_published = true
      AND (g.expires_at IS NULL OR g.expires_at > now())
  ) THEN
    RAISE EXCEPTION 'game not available';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.game_likes gl
    WHERE gl.game_id = p_game_id AND gl.client_key = p_client_key
  ) THEN
    DELETE FROM public.game_likes
    WHERE game_id = p_game_id AND client_key = p_client_key;
    v_liked := false;
  ELSE
    INSERT INTO public.game_likes (game_id, client_key)
    VALUES (p_game_id, p_client_key);
    v_liked := true;
  END IF;

  SELECT count(*)::integer INTO v_count
  FROM public.game_likes
  WHERE game_id = p_game_id;

  UPDATE public.games
  SET like_count = v_count
  WHERE id = p_game_id;

  like_count := v_count;
  liked := v_liked;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.toggle_game_like(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.toggle_game_like(uuid, text) TO anon, authenticated;

-- 既存行のカウントを揃える
UPDATE public.games g
SET like_count = COALESCE((
  SELECT count(*)::integer FROM public.game_likes gl WHERE gl.game_id = g.id
), 0);
