-- THi chatbot /bot activation — run AFTER Phase 5 (003_brand_navigation_website.sql).
-- This table is separate from the product browsing context: router `menu`
-- resets won't clear activation; no product rows or auth credentials change.

CREATE TABLE IF NOT EXISTS public.thi_bot_sessions (
  jid text PRIMARY KEY CHECK (length(jid) BETWEEN 1 AND 160),
  mode text NOT NULL DEFAULT 'idle'
    CHECK (mode IN ('idle', 'bot_active', 'human_pending', 'human_active')),
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_thi_bot_sessions_expires
  ON public.thi_bot_sessions (expires_at);

ALTER TABLE public.thi_bot_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.thi_bot_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.thi_bot_sessions TO service_role;

-- One atomic operation makes /bot idempotent and prevents it from overriding
-- a sales conversation reserved for a human. This function is server-side only.
CREATE OR REPLACE FUNCTION public.thi_start_bot_session(p_jid text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE did_start boolean := false;
BEGIN
  IF p_jid IS NULL OR length(btrim(p_jid)) = 0 OR length(p_jid) > 160 THEN
    RETURN false;
  END IF;

  INSERT INTO public.thi_bot_sessions (jid, mode, expires_at, updated_at)
  VALUES (p_jid, 'bot_active', now() + interval '30 minutes', now())
  ON CONFLICT (jid) DO UPDATE
    SET mode = 'bot_active',
        expires_at = now() + interval '30 minutes',
        updated_at = now()
    WHERE thi_bot_sessions.mode NOT IN ('human_pending', 'human_active')
  RETURNING true INTO did_start;

  RETURN coalesce(did_start, false);
END;
$$;

REVOKE ALL ON FUNCTION public.thi_start_bot_session(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_start_bot_session(text) TO service_role;

-- Optional read-only verification:
-- SELECT jid, mode, expires_at FROM public.thi_bot_sessions ORDER BY updated_at DESC;
-- Future dashboard controls can mark a chat human_active/human_pending;
-- the /bot activation function will respect those modes.
