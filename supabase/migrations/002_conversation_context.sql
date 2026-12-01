CREATE TABLE IF NOT EXISTS public.bot_conversation_context (
    jid text PRIMARY KEY CHECK (char_length(jid) BETWEEN 1 AND 160),
    search_term text CHECK (search_term IS NULL OR char_length(search_term) <= 400),
    next_offset integer CHECK (next_offset IS NULL OR next_offset BETWEEN 0 AND 500),
    last_page_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]
      CHECK (cardinality(last_page_ids) <= 5),
    selected_product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_thi_bot_context_expires
    ON public.bot_conversation_context (expires_at);

ALTER TABLE public.bot_conversation_context ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bot_conversation_context FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bot_conversation_context TO service_role;