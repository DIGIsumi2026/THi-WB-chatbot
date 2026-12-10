-- THi 009: /stop switches to human chat without opening a sales wait.
-- Requires migrations 005 and 006. Run after backup in Supabase SQL Editor.
-- use this if 008 isn't working 

CREATE OR REPLACE FUNCTION public.thi_stop_bot_session(p_jid text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE v_stopped boolean := false;
BEGIN
  UPDATE public.thi_bot_sessions SET
    mode='human_active',expires_at=NULL,updated_at=now()
  WHERE jid=p_jid AND mode='bot_active'
  RETURNING true INTO v_stopped;

  IF coalesce(v_stopped,false) THEN
    UPDATE public.thi_inquiries i SET
      status=CASE WHEN EXISTS (
        SELECT 1 FROM public.thi_human_reply_cycles h
        WHERE h.inquiry_id=i.id AND h.closed_reason='pending'
      ) THEN 'pending' ELSE 'human_active' END,
      last_message_at=greatest(i.last_message_at,now()),
      updated_at=now()
    FROM public.thi_customers c
    WHERE i.customer_id=c.id AND c.jid=p_jid AND i.status<>'resolved';
  END IF;

  RETURN coalesce(v_stopped,false);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_stop_bot_session(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thi_stop_bot_session(text) TO service_role;

CREATE OR REPLACE FUNCTION public.thi_note_inbound_for_dashboard(
  p_jid text,p_inquiry_id uuid,p_at timestamptz,p_text text
)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE
  v_mode text;
  v_expires timestamptz;
  v_command text := lower(btrim(coalesce(p_text,'')));
BEGIN
  SELECT mode,expires_at INTO v_mode,v_expires
  FROM public.thi_bot_sessions WHERE jid=p_jid;

  UPDATE public.thi_inquiries i SET
    last_message_at=greatest(i.last_message_at,p_at),
    last_customer_message_at=greatest(coalesce(i.last_customer_message_at,p_at),p_at),
    status=CASE
      -- Preserve a newer customer request if this message arrived out of order.
      WHEN i.last_customer_message_at > p_at + interval '1 second' THEN i.status
      -- /stop merely changes the channel; an existing real wait stays pending.
      WHEN v_command='/stop' THEN
        CASE WHEN EXISTS (
          SELECT 1 FROM public.thi_human_reply_cycles h
          WHERE h.inquiry_id=i.id AND h.closed_reason='pending'
        ) THEN i.status ELSE 'human_active' END
      WHEN v_mode='bot_active' AND v_expires>now() THEN 'bot_active'
      WHEN v_command='/bot' THEN i.status
      WHEN i.last_human_reply_at IS NOT NULL AND p_at<=i.last_human_reply_at THEN i.status
      ELSE 'pending'
    END,
    updated_at=now()
  FROM public.thi_customers c
  WHERE i.id=p_inquiry_id AND i.customer_id=c.id
    AND c.jid=p_jid AND i.status<>'resolved';

  -- Only a customer message sent for human assistance creates a pending wait.
  -- Neither /bot nor /stop is a sales inquiry.
  IF v_command NOT IN ('/bot','/stop')
     AND NOT (v_mode='bot_active' AND v_expires>now()) THEN
    INSERT INTO public.thi_human_reply_cycles(inquiry_id,requested_at)
      SELECT i.id,p_at FROM public.thi_inquiries i
      WHERE i.id=p_inquiry_id AND i.status='pending'
        AND (i.last_human_reply_at IS NULL OR p_at>i.last_human_reply_at)
      ON CONFLICT (inquiry_id) WHERE closed_reason='pending' DO NOTHING;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_note_inbound_for_dashboard(text,uuid,timestamptz,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.thi_note_inbound_for_dashboard(text,uuid,timestamptz,text)
  TO service_role;

-- One-off correction of current cases whose only pending interval comes from
-- a /stop. Keep pending intervals started by a later customer question.
DO $cleanup$
DECLARE
  r record;
  v_closed integer := 0;
BEGIN
  FOR r IN
    SELECT i.id AS inquiry_id,c.jid,h.id AS cycle_id
    FROM public.thi_inquiries i
    JOIN public.thi_customers c ON c.id=i.customer_id
    JOIN public.thi_human_reply_cycles h ON h.inquiry_id=i.id
      AND h.closed_reason='pending'
    JOIN LATERAL (
      SELECT lower(btrim(m.body)) AS body,
        coalesce(m.whatsapp_at,m.observed_at) AS message_at
      FROM public.thi_whatsapp_messages m
      WHERE m.inquiry_id=i.id AND m.direction='inbound' AND m.source='customer'
      ORDER BY m.observed_at DESC,m.id DESC LIMIT 1
    ) latest ON latest.body='/stop'
    WHERE i.status='pending'
      AND h.requested_at >= latest.message_at - interval '5 seconds'
  LOOP
    UPDATE public.thi_human_reply_cycles
    SET closed_reason='cancelled',replied_at=NULL,reply_source=NULL
    WHERE id=r.cycle_id AND closed_reason='pending';

    UPDATE public.thi_inquiries i SET
      status=CASE WHEN EXISTS (
        SELECT 1 FROM public.thi_human_reply_cycles h
        WHERE h.inquiry_id=i.id AND h.closed_reason='pending'
      ) THEN 'pending' ELSE 'human_active' END,
      updated_at=now()
    WHERE i.id=r.inquiry_id AND i.status='pending';

    UPDATE public.thi_bot_sessions s
    SET mode='human_active',expires_at=NULL,updated_at=now()
    WHERE s.jid=r.jid AND s.mode='human_pending';

    v_closed := v_closed + 1;
  END LOOP;
  RAISE NOTICE 'Closed % /stop-only pending intervals.',v_closed;
END
$cleanup$;

-- Read-only check: /stop-only cases are no longer in the pending view.
SELECT i.id AS inquiry_id,i.status,s.mode AS bot_session_mode,
  h.closed_reason AS pending_cycle,latest.body AS latest_customer_message
FROM public.thi_inquiries i
JOIN public.thi_customers c ON c.id=i.customer_id
LEFT JOIN public.thi_bot_sessions s ON s.jid=c.jid
LEFT JOIN public.thi_human_reply_cycles h
  ON h.inquiry_id=i.id AND h.closed_reason='pending'
LEFT JOIN LATERAL (
  SELECT m.body FROM public.thi_whatsapp_messages m
  WHERE m.inquiry_id=i.id AND m.direction='inbound' AND m.source='customer'
  ORDER BY m.observed_at DESC,m.id DESC LIMIT 1
) latest ON true
WHERE lower(btrim(coalesce(latest.body,'')))='/stop'
ORDER BY i.updated_at DESC LIMIT 20;
