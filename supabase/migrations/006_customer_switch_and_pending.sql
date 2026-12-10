-- THi 006: Customer-directed /bot <-> /stop and accurate pending human replies.
-- Requires: 004_bot_command_activation.sql and 005_sales_dashboard.sql.

BEGIN;

-- One pending-human-response interval per unresolved inquiry at a time.
-- Multiple messages during a wait do not restart the SLA clock. Each later
-- customer-to-sales exchange can create another response interval.
CREATE TABLE IF NOT EXISTS public.thi_human_reply_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id uuid NOT NULL REFERENCES public.thi_inquiries(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL,
  replied_at timestamptz,
  closed_reason text NOT NULL DEFAULT 'pending'
    CHECK (closed_reason IN ('pending','replied','cancelled')),
  reply_source text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS thi_one_open_human_wait_per_inquiry
  ON public.thi_human_reply_cycles(inquiry_id)
  WHERE closed_reason='pending';
CREATE INDEX IF NOT EXISTS thi_human_reply_cycles_requested_idx
  ON public.thi_human_reply_cycles(requested_at DESC);
ALTER TABLE public.thi_human_reply_cycles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.thi_human_reply_cycles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.thi_human_reply_cycles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.thi_human_reply_cycles TO service_role;
DROP POLICY IF EXISTS thi_staff_read ON public.thi_human_reply_cycles;
CREATE POLICY thi_staff_read ON public.thi_human_reply_cycles
  FOR SELECT TO authenticated USING (public.thi_is_staff());

-- A customer may intentionally switch from an ongoing sales conversation to the bot.
-- The old implementation refused to override human_active; replace that restriction.
CREATE OR REPLACE FUNCTION public.thi_start_bot_session(p_jid text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF p_jid IS NULL OR length(btrim(p_jid)) = 0 OR length(p_jid) > 160 THEN
    RETURN false;
  END IF;

  INSERT INTO public.thi_bot_sessions (jid, mode, expires_at, updated_at)
  VALUES (p_jid, 'bot_active', now() + interval '30 minutes', now())
  ON CONFLICT (jid) DO UPDATE SET
    mode = 'bot_active',
    expires_at = now() + interval '30 minutes',
    updated_at = now();

  UPDATE public.thi_inquiries i SET status = 'bot_active', updated_at = now()
  FROM public.thi_customers c
  WHERE i.customer_id = c.id AND c.jid = p_jid AND i.status <> 'resolved';

  -- A fresh /bot explicitly cancels an outstanding request for human service.
  UPDATE public.thi_human_reply_cycles h SET closed_reason='cancelled'
  FROM public.thi_inquiries i JOIN public.thi_customers c ON c.id=i.customer_id
  WHERE h.inquiry_id=i.id AND c.jid=p_jid AND h.closed_reason='pending';

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_start_bot_session(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_start_bot_session(text) TO service_role;

-- Explicit customer opt-out: do not silence the human channel or leave the chat idle.
-- The customer's /stop is a request for human attention, not a case resolution.
CREATE OR REPLACE FUNCTION public.thi_stop_bot_session(p_jid text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE v_stopped boolean := false;
BEGIN
  UPDATE public.thi_bot_sessions SET
    mode = 'human_pending', expires_at = NULL, updated_at = now()
  WHERE jid = p_jid AND mode = 'bot_active'
  RETURNING true INTO v_stopped;

  IF coalesce(v_stopped, false) THEN
    UPDATE public.thi_inquiries i SET
      status = 'pending',
      last_customer_message_at = greatest(coalesce(i.last_customer_message_at, date_trunc('second',now())), date_trunc('second',now())),
      last_message_at = greatest(i.last_message_at, now()),
      updated_at = now()
    FROM public.thi_customers c
    WHERE i.customer_id = c.id AND c.jid = p_jid AND i.status <> 'resolved';

    INSERT INTO public.thi_human_reply_cycles(inquiry_id,requested_at)
      SELECT i.id,date_trunc('second',now())
      FROM public.thi_inquiries i JOIN public.thi_customers c ON c.id=i.customer_id
      WHERE c.jid=p_jid AND i.status='pending'
      ON CONFLICT (inquiry_id) WHERE closed_reason='pending' DO NOTHING;
  END IF;

  RETURN coalesce(v_stopped, false);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_stop_bot_session(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_stop_bot_session(text) TO service_role;

-- Called after a fresh customer message has been deduplicated and stored.
-- No new case per message; updates only the inquiry identified by the logger.
CREATE OR REPLACE FUNCTION public.thi_note_inbound_for_dashboard(
  p_jid text, p_inquiry_id uuid, p_at timestamptz, p_text text
)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_mode text;
  v_expires timestamptz;
  v_command text := lower(btrim(coalesce(p_text,'')));
BEGIN
  SELECT mode, expires_at INTO v_mode, v_expires
  FROM public.thi_bot_sessions WHERE jid = p_jid;

  UPDATE public.thi_inquiries i SET
    last_message_at = greatest(i.last_message_at, p_at),
    last_customer_message_at = greatest(coalesce(i.last_customer_message_at,p_at),p_at),
    status = CASE
      WHEN v_command = '/stop' THEN 'pending'
      WHEN v_mode = 'bot_active' AND v_expires > now() THEN 'bot_active'
      -- A /bot command will be handled by thi_start_bot_session. Don't interpret
      -- the command itself as a new request needing human attention.
      WHEN v_command = '/bot' THEN i.status
      -- Stale / out-of-order inbound events must not reopen a replied-to case.
      WHEN i.last_human_reply_at IS NOT NULL AND p_at <= i.last_human_reply_at THEN i.status
      ELSE 'pending'
    END,
    updated_at = now()
  FROM public.thi_customers c
  WHERE i.id = p_inquiry_id AND i.customer_id = c.id
    AND c.jid = p_jid AND i.status <> 'resolved';

  -- Create a human waiting interval only for a genuine unanswered customer
  -- message (or /stop). Never create one for active bot browsing or /bot.
  IF v_command <> '/bot' AND
    (v_command='/stop' OR NOT (v_mode='bot_active' AND v_expires>now())) THEN
    INSERT INTO public.thi_human_reply_cycles(inquiry_id,requested_at)
      SELECT i.id,p_at FROM public.thi_inquiries i
      WHERE i.id=p_inquiry_id AND i.status='pending'
        AND (i.last_human_reply_at IS NULL OR p_at>i.last_human_reply_at)
      ON CONFLICT (inquiry_id) WHERE closed_reason='pending' DO NOTHING;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_note_inbound_for_dashboard(text,uuid,timestamptz,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_note_inbound_for_dashboard(text,uuid,timestamptz,text) TO service_role;

-- Called only for a fresh outgoing message classified manual_phone by the
-- existing outbound observer (not for chatbot, poll, or unknown-origin messages).
-- Critically: a phone reply must NEVER override a customer's active /bot choice.
CREATE OR REPLACE FUNCTION public.thi_note_manual_phone_reply(
  p_jid text, p_inquiry_id uuid, p_at timestamptz
)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_session public.thi_bot_sessions%ROWTYPE;
  v_inquiry public.thi_inquiries%ROWTYPE;
  v_bot_active boolean;
  v_latest_reply boolean;
BEGIN
  IF p_at IS NULL THEN RETURN false; END IF;

  -- Consistent lock order with thi_start_bot_session and thi_stop_bot_session:
  -- session first, then inquiry. This reduces takeover/activation races.
  INSERT INTO public.thi_bot_sessions(jid,mode,expires_at,updated_at)
  VALUES(p_jid,'idle',NULL,now()) ON CONFLICT(jid) DO NOTHING;

  SELECT * INTO v_session FROM public.thi_bot_sessions
  WHERE jid = p_jid FOR UPDATE;

  SELECT i.* INTO v_inquiry
  FROM public.thi_inquiries i JOIN public.thi_customers c ON c.id=i.customer_id
  WHERE i.id=p_inquiry_id AND c.jid=p_jid AND i.status <> 'resolved'
  FOR UPDATE OF i;
  IF NOT FOUND OR p_at < v_inquiry.started_at - interval '5 seconds' THEN
    RETURN false;
  END IF;

  v_bot_active := v_session.mode = 'bot_active'
    AND v_session.expires_at IS NOT NULL AND v_session.expires_at > now();
  v_latest_reply := v_inquiry.last_customer_message_at IS NULL
    OR p_at >= v_inquiry.last_customer_message_at;

  UPDATE public.thi_inquiries SET
    first_human_reply_at = CASE
      WHEN v_inquiry.first_human_reply_at IS NULL THEN p_at
      ELSE least(v_inquiry.first_human_reply_at,p_at)
    END,
    last_human_reply_at = greatest(coalesce(v_inquiry.last_human_reply_at,p_at),p_at),
    last_message_at = greatest(v_inquiry.last_message_at,p_at),
    status = CASE
      WHEN v_bot_active THEN 'bot_active'
      WHEN v_latest_reply THEN 'human_active'
      ELSE v_inquiry.status
    END,
    updated_at = now()
  WHERE id = p_inquiry_id;

  IF NOT v_bot_active AND v_latest_reply THEN
    UPDATE public.thi_bot_sessions SET
      mode='human_active',expires_at=NULL,updated_at=now()
    WHERE jid=p_jid;

    -- Resolve only the pending human-response interval, not the whole case.
    UPDATE public.thi_human_reply_cycles SET
      replied_at=p_at, closed_reason='replied', reply_source='manual_phone'
    WHERE inquiry_id=p_inquiry_id AND closed_reason='pending'
      AND requested_at<=p_at;
  END IF;

  IF v_inquiry.first_human_reply_at IS NULL THEN
    INSERT INTO public.thi_inquiry_events(inquiry_id,event_type,details)
    VALUES(p_inquiry_id,'first_manual_phone_reply',jsonb_build_object(
      'whatsapp_at',p_at,'source','linked_device'));
  END IF;
  RETURN NOT v_bot_active AND v_latest_reply;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_note_manual_phone_reply(text,uuid,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_note_manual_phone_reply(text,uuid,timestamptz) TO service_role;

-- The pending dashboard uses a SINGLE definition, with staff RLS inherited
-- from thi_inquiries and thi_customers. No service-role key in Next.js.
CREATE OR REPLACE VIEW public.thi_pending_sales_inquiries
WITH (security_invoker = true) AS
SELECT
  i.id, i.customer_id, i.status, i.product_interest,
  i.started_at, i.last_customer_message_at, i.last_human_reply_at,
  h.requested_at,
  c.display_name, c.phone
FROM public.thi_human_reply_cycles h
JOIN public.thi_inquiries i ON i.id=h.inquiry_id
JOIN public.thi_customers c ON c.id=i.customer_id
WHERE h.closed_reason='pending' AND i.status IN ('new','pending','assigned');
REVOKE ALL ON public.thi_pending_sales_inquiries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.thi_pending_sales_inquiries TO authenticated;

CREATE OR REPLACE FUNCTION public.thi_dashboard_summary(
  p_day_start timestamptz,p_day_end timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb;
BEGIN
  IF NOT public.thi_is_staff() THEN RAISE EXCEPTION 'Not authorized'; END IF;
  SELECT jsonb_build_object(
    'today', (SELECT count(*) FROM public.thi_inquiries WHERE started_at>=p_day_start AND started_at<p_day_end),
    'total', (SELECT count(*) FROM public.thi_inquiries),
    'unique_customers', (SELECT count(distinct customer_id) FROM public.thi_inquiries WHERE started_at>=p_day_start AND started_at<p_day_end),
    'pending', (SELECT count(*) FROM public.thi_pending_sales_inquiries),
    'human_replied', (SELECT count(*) FROM public.thi_human_reply_cycles WHERE closed_reason='replied'),
    'sla_percent', (SELECT round(100.0 * count(*) FILTER (WHERE replied_at - requested_at <= interval '15 minutes') / nullif(count(*),0)) FROM public.thi_human_reply_cycles WHERE closed_reason='replied'),
    'avg_human_seconds', (SELECT round(avg(extract(epoch FROM (replied_at-requested_at)))) FROM public.thi_human_reply_cycles WHERE closed_reason='replied')
  ) INTO result;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_dashboard_summary(timestamptz,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_dashboard_summary(timestamptz,timestamptz) TO authenticated;

-- Reconcile older rows from before pending-status tracking (never touch resolved).
UPDATE public.thi_inquiries i SET status='bot_active',updated_at=now()
FROM public.thi_customers c JOIN public.thi_bot_sessions s ON s.jid=c.jid
WHERE i.customer_id=c.id AND i.status <> 'resolved'
  AND s.mode='bot_active' AND s.expires_at>now();

UPDATE public.thi_inquiries i SET
  status = CASE
    WHEN i.last_human_reply_at IS NULL OR i.last_customer_message_at > i.last_human_reply_at
      THEN 'pending'
    ELSE 'human_active'
  END,
  updated_at=now()
WHERE i.status IN ('new','pending','assigned','human_active')
  AND i.last_customer_message_at IS NOT NULL
  AND NOT EXISTS(
    SELECT 1 FROM public.thi_customers c JOIN public.thi_bot_sessions s ON s.jid=c.jid
    WHERE c.id=i.customer_id AND s.mode='bot_active' AND s.expires_at>now()
  );

-- Backfill one currently unanswered sales interval from older messages. Older
-- completed exchanges cannot be reconstructed perfectly without event history.
INSERT INTO public.thi_human_reply_cycles(inquiry_id,requested_at)
SELECT i.id,i.last_customer_message_at FROM public.thi_inquiries i
WHERE i.status IN ('new','pending','assigned')
  AND i.last_customer_message_at IS NOT NULL
  AND (i.last_human_reply_at IS NULL OR i.last_customer_message_at>i.last_human_reply_at)
ON CONFLICT (inquiry_id) WHERE closed_reason='pending' DO NOTHING;

COMMIT;
