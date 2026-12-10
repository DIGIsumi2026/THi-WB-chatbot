-- THi 008: repair /stop bot confirmations mistaken for human phone replies
-- no londer need 009 if this works 
DO $repair$
DECLARE
  r record;
  v_corrected integer := 0;
  v_reopened integer := 0;
BEGIN
  -- The outgoing message text identifies the bot confirmation precisely.
  -- Correct old message labels even if they do not qualify for status repair.
  UPDATE public.thi_whatsapp_messages m SET source='bot'
  WHERE m.direction='outbound' AND m.source='manual_phone'
    AND m.body='✅ THi chatbot stopped. Your conversation is now waiting for our sales team. Type */bot* whenever you want to browse products again.';
  GET DIAGNOSTICS v_corrected = ROW_COUNT;

  -- Restore only current unanswered inquiries for which the bot confirmation
  -- is the SOLE recorded human response timestamp. A recorded real phone or
  -- dashboard response disqualifies the inquiry from automatic status repair.
  FOR r IN
    SELECT DISTINCT ON (i.id)
      i.id AS inquiry_id, i.customer_id,
      coalesce(m.whatsapp_at,m.observed_at) AS ack_at,
      stop_event.stop_at
    FROM public.thi_whatsapp_messages m
    JOIN public.thi_inquiries i ON i.id=m.inquiry_id
    JOIN LATERAL (
      SELECT max(coalesce(customer_message.whatsapp_at,customer_message.observed_at)) AS stop_at
      FROM public.thi_whatsapp_messages customer_message
      WHERE customer_message.inquiry_id=i.id
        AND customer_message.direction='inbound'
        AND customer_message.source='customer'
        AND lower(btrim(customer_message.body))='/stop'
        AND coalesce(customer_message.whatsapp_at,customer_message.observed_at)
          <= coalesce(m.whatsapp_at,m.observed_at) + interval '5 seconds'
    ) stop_event ON stop_event.stop_at IS NOT NULL
    WHERE m.direction='outbound' AND m.source='bot'
      AND m.body='✅ THi chatbot stopped. Your conversation is now waiting for our sales team. Type */bot* whenever you want to browse products again.'
      AND i.status IN ('pending','human_active')
      AND i.first_human_reply_at=coalesce(m.whatsapp_at,m.observed_at)
      AND i.last_human_reply_at=coalesce(m.whatsapp_at,m.observed_at)
      AND NOT EXISTS (
        SELECT 1 FROM public.thi_whatsapp_messages genuine
        WHERE genuine.inquiry_id=i.id AND genuine.direction='outbound'
          AND genuine.source IN ('manual_phone','manual_dashboard')
      )
    ORDER BY i.id,coalesce(m.whatsapp_at,m.observed_at) DESC
  LOOP
    -- If a newer pending interval exists, cancel the erroneous completed one;
    -- otherwise reopen that original interval (preserving its requested_at).
    UPDATE public.thi_human_reply_cycles h
    SET closed_reason='pending',replied_at=NULL,reply_source=NULL
    WHERE h.inquiry_id=r.inquiry_id AND h.closed_reason='replied'
      AND h.reply_source='manual_phone' AND h.replied_at=r.ack_at
      AND NOT EXISTS (
        SELECT 1 FROM public.thi_human_reply_cycles pending_cycle
        WHERE pending_cycle.inquiry_id=r.inquiry_id AND pending_cycle.closed_reason='pending'
      );

    UPDATE public.thi_human_reply_cycles h
    SET closed_reason='cancelled',replied_at=NULL,reply_source=NULL
    WHERE h.inquiry_id=r.inquiry_id AND h.closed_reason='replied'
      AND h.reply_source='manual_phone' AND h.replied_at=r.ack_at
      AND EXISTS (
        SELECT 1 FROM public.thi_human_reply_cycles pending_cycle
        WHERE pending_cycle.inquiry_id=r.inquiry_id AND pending_cycle.closed_reason='pending'
      );

    INSERT INTO public.thi_human_reply_cycles(inquiry_id,requested_at)
    SELECT r.inquiry_id,r.stop_at
    WHERE NOT EXISTS (
      SELECT 1 FROM public.thi_human_reply_cycles h
      WHERE h.inquiry_id=r.inquiry_id AND h.closed_reason='pending'
    )
    ON CONFLICT (inquiry_id) WHERE closed_reason='pending' DO NOTHING;

    UPDATE public.thi_inquiries i
    SET status='pending',first_human_reply_at=NULL,last_human_reply_at=NULL,updated_at=now()
    WHERE i.id=r.inquiry_id AND i.status IN ('pending','human_active')
      AND i.first_human_reply_at=r.ack_at AND i.last_human_reply_at=r.ack_at;

    UPDATE public.thi_bot_sessions s
    SET mode='human_pending',expires_at=NULL,updated_at=now()
    FROM public.thi_customers c
    WHERE c.id=r.customer_id AND s.jid=c.jid AND s.mode='human_active'
      AND EXISTS (
        SELECT 1 FROM public.thi_inquiries i
        WHERE i.id=r.inquiry_id AND i.status='pending'
      );

    v_reopened := v_reopened + 1;
  END LOOP;

  RAISE NOTICE 'Corrected % bot confirmation labels; restored % pending inquiries.',
    v_corrected,v_reopened;
END
$repair$;

-- This independent read-only query works even if SQL Editor runs statements
-- in separate sessions. It shows the latest bot confirmations and case state.
SELECT m.observed_at,m.source,i.id AS inquiry_id,i.status,
  i.first_human_reply_at,i.last_human_reply_at,
  h.closed_reason AS pending_cycle,h.requested_at
FROM public.thi_whatsapp_messages m
JOIN public.thi_inquiries i ON i.id=m.inquiry_id
LEFT JOIN public.thi_human_reply_cycles h
  ON h.inquiry_id=i.id AND h.closed_reason='pending'
WHERE m.direction='outbound'
  AND m.body='✅ THi chatbot stopped. Your conversation is now waiting for our sales team. Type */bot* whenever you want to browse products again.'
ORDER BY m.observed_at DESC LIMIT 10;
