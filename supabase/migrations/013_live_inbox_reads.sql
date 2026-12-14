-- run this after 0013 no messages are changed 
BEGIN;

CREATE TABLE IF NOT EXISTS public.thi_inbox_reads (
  agent_id uuid NOT NULL REFERENCES public.thi_staff_profiles(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.thi_customers(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL,
  last_read_id uuid NOT NULL,
  PRIMARY KEY (agent_id, customer_id)
);
CREATE INDEX IF NOT EXISTS thi_inbox_messages_customer_time_idx
  ON public.thi_whatsapp_messages(customer_id, observed_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS thi_inbox_inquiries_customer_time_idx
  ON public.thi_inquiries(customer_id, last_message_at DESC);

ALTER TABLE public.thi_inbox_reads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thi_inbox_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.thi_inbox_reads TO authenticated;
GRANT ALL ON public.thi_inbox_reads TO service_role;
DROP POLICY IF EXISTS thi_inbox_staff_read ON public.thi_inbox_reads;
CREATE POLICY thi_inbox_staff_read ON public.thi_inbox_reads
  FOR SELECT TO authenticated USING (agent_id = auth.uid() AND public.thi_is_staff());

-- Exactly one row per customer, with the current open inquiry (or the latest resolved one).
-- Unread counts include only inbound customer messages, never bot or sales replies.
CREATE OR REPLACE FUNCTION public.thi_staff_inbox(p_limit integer DEFAULT 100)
RETURNS TABLE (
  customer_id uuid, inquiry_id uuid, display_name text, phone text,
  status text, product_interest text, last_message text,
  last_message_at timestamptz, unread_count bigint, total_unread bigint
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH conversations AS (
    SELECT c.id AS customer_id, i.id AS inquiry_id, c.display_name, c.phone,
      i.status, i.product_interest,
      coalesce(nullif(m.body, ''), CASE WHEN m.media_type IS NOT NULL THEN '[Media message]' ELSE '' END) AS last_message,
      coalesce(m.observed_at, i.last_message_at) AS last_message_at,
      coalesce(u.unread_count, 0) AS unread_count
    FROM public.thi_customers c
    JOIN LATERAL (
      SELECT id, status, product_interest, last_message_at
      FROM public.thi_inquiries
      WHERE customer_id = c.id
      ORDER BY (status <> 'resolved') DESC, last_message_at DESC, id DESC LIMIT 1
    ) i ON true
    LEFT JOIN LATERAL (
      SELECT body, media_type, observed_at FROM public.thi_whatsapp_messages
      WHERE customer_id = c.id ORDER BY observed_at DESC, id DESC LIMIT 1
    ) m ON true
    LEFT JOIN public.thi_inbox_reads r
      ON r.customer_id = c.id AND r.agent_id = auth.uid()
    LEFT JOIN LATERAL (
      SELECT count(*) AS unread_count FROM public.thi_whatsapp_messages inbound
      WHERE inbound.customer_id = c.id AND inbound.direction = 'inbound'
        AND (r.last_read_at IS NULL OR
             (inbound.observed_at, inbound.id) > (r.last_read_at, r.last_read_id))
    ) u ON true
    WHERE public.thi_is_staff()
  )
  SELECT conversations.customer_id, conversations.inquiry_id, conversations.display_name,
    conversations.phone, conversations.status, conversations.product_interest,
    conversations.last_message, conversations.last_message_at, conversations.unread_count,
    sum(conversations.unread_count) OVER () AS total_unread
  FROM conversations ORDER BY conversations.last_message_at DESC, conversations.customer_id DESC
  LIMIT LEAST(GREATEST(coalesce(p_limit, 100), 1), 200);
$$;
REVOKE ALL ON FUNCTION public.thi_staff_inbox(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_staff_inbox(integer) TO authenticated;

-- The cursor comes from a stored message, not the browser clock: new arrivals
-- between a read and an open remain unread. Two staff members have separate cursors.
CREATE OR REPLACE FUNCTION public.thi_mark_inbox_read(p_customer_id uuid, p_message_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_at timestamptz;
BEGIN
  IF NOT public.thi_is_staff() OR auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT observed_at INTO v_at FROM public.thi_whatsapp_messages
    WHERE id = p_message_id AND customer_id = p_customer_id;
  IF v_at IS NULL THEN RETURN false; END IF;
  INSERT INTO public.thi_inbox_reads(agent_id, customer_id, last_read_at, last_read_id)
    VALUES (auth.uid(), p_customer_id, v_at, p_message_id)
  ON CONFLICT (agent_id, customer_id) DO UPDATE SET
    last_read_at = excluded.last_read_at, last_read_id = excluded.last_read_id
  WHERE (public.thi_inbox_reads.last_read_at, public.thi_inbox_reads.last_read_id)
      < (excluded.last_read_at, excluded.last_read_id);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_mark_inbox_read(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_mark_inbox_read(uuid,uuid) TO authenticated;

COMMIT;
