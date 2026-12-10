-- THi 008: correct the /stop bot confirmation if it was inferred as a phone reply.
-- Requires 005 and 006. Run after deploying the matching backend update.
-- Scoped to the exact bot message. Never changes real manual messages.
BEGIN;

-- Only repair a current unresolved inquiry when its *only* recorded human
-- response timestamp is the bot confirmation, the customer sent /stop, and
CREATE TEMP TABLE thi_stop_ack_repair ON COMMIT DROP AS
SELECT DISTINCT ON (i.id)
  i.id AS inquiry_id, i.customer_id,
  coalesce(m.whatsapp_at,m.observed_at) AS ack_at,
  (
    SELECT max(coalesce(customer_message.whatsapp_at,customer_message.observed_at))
    FROM public.thi_whatsapp_messages customer_message
    WHERE customer_message.inquiry_id=i.id
      AND customer_message.direction='inbound'
      AND customer_message.source='customer'
      AND lower(btrim(customer_message.body))='/stop'
      AND coalesce(customer_message.whatsapp_at,customer_message.observed_at)
        <= coalesce(m.whatsapp_at,m.observed_at) + interval '5 seconds'
  ) AS stop_at
FROM public.thi_whatsapp_messages m
JOIN public.thi_inquiries i ON i.id=m.inquiry_id
WHERE m.direction='outbound'
  AND m.body='✅ THi chatbot stopped. Your conversation is now waiting for our sales team. Type */bot* whenever you want to browse products again.'
  AND m.source IN ('bot','manual_phone')
  AND i.status IN ('pending','human_active')
  AND i.first_human_reply_at=coalesce(m.whatsapp_at,m.observed_at)
  AND i.last_human_reply_at=coalesce(m.whatsapp_at,m.observed_at)
  AND NOT EXISTS (
    SELECT 1 FROM public.thi_whatsapp_messages genuine
    WHERE genuine.inquiry_id=i.id AND genuine.direction='outbound'
      AND genuine.source IN ('manual_phone','manual_dashboard')
      AND genuine.id<>m.id
  )
ORDER BY i.id,coalesce(m.whatsapp_at,m.observed_at) DESC;

DELETE FROM thi_stop_ack_repair WHERE stop_at IS NULL;

-- Fix source on ALL exact bot confirmations previously logged as manual.
-- Existing reply metrics require the extra guarded repair below.
UPDATE public.thi_whatsapp_messages m SET source='bot'
WHERE m.direction='outbound' AND m.source='manual_phone'
  AND m.body='✅ THi chatbot stopped. Your conversation is now waiting for our sales team. Type */bot* whenever you want to browse products again.';

-- Restore a human waiting interval closed by this bot message.
UPDATE public.thi_human_reply_cycles h
SET closed_reason='pending',replied_at=NULL,reply_source=NULL
FROM thi_stop_ack_repair r
WHERE h.inquiry_id=r.inquiry_id AND h.closed_reason='replied'
  AND h.reply_source='manual_phone' AND h.replied_at=r.ack_at
  AND NOT EXISTS (
    SELECT 1 FROM public.thi_human_reply_cycles open_cycle
    WHERE open_cycle.inquiry_id=h.inquiry_id AND open_cycle.closed_reason='pending'
  );

-- If another pending cycle already exists, remove the bogus completed wait
-- from human-response averages without creating a duplicate open cycle.
UPDATE public.thi_human_reply_cycles h
SET closed_reason='cancelled',replied_at=NULL,reply_source=NULL
FROM thi_stop_ack_repair r
WHERE h.inquiry_id=r.inquiry_id AND h.closed_reason='replied'
  AND h.reply_source='manual_phone' AND h.replied_at=r.ack_at
  AND EXISTS (
    SELECT 1 FROM public.thi_human_reply_cycles open_cycle
    WHERE open_cycle.inquiry_id=h.inquiry_id AND open_cycle.closed_reason='pending'
  );

INSERT INTO public.thi_human_reply_cycles(inquiry_id,requested_at)
SELECT r.inquiry_id,r.stop_at FROM thi_stop_ack_repair r
WHERE NOT EXISTS (
  SELECT 1 FROM public.thi_human_reply_cycles h
  WHERE h.inquiry_id=r.inquiry_id AND h.closed_reason='pending'
)
ON CONFLICT (inquiry_id) WHERE closed_reason='pending' DO NOTHING;

UPDATE public.thi_inquiries i
SET status='pending',first_human_reply_at=NULL,last_human_reply_at=NULL,updated_at=now()
FROM thi_stop_ack_repair r
WHERE i.id=r.inquiry_id AND i.status IN ('pending','human_active')
  AND i.first_human_reply_at=r.ack_at AND i.last_human_reply_at=r.ack_at;

UPDATE public.thi_bot_sessions s
SET mode='human_pending',expires_at=NULL,updated_at=now()
FROM public.thi_customers c JOIN thi_stop_ack_repair r ON r.customer_id=c.id
WHERE s.jid=c.jid AND s.mode='human_active'
  AND EXISTS (SELECT 1 FROM public.thi_inquiries i WHERE i.id=r.inquiry_id AND i.status='pending');

COMMIT;
