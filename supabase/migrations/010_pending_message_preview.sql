-- THi 010: show the most recent unanswered customer message in the sales queue.
-- Requires 005_sales_dashboard.sql and 006_customer_switch_and_pending.sql.
-- Run 009_stop_is_switch_only.sql first if /stop must not create pending cases.

CREATE OR REPLACE VIEW public.thi_pending_sales_inquiries
WITH (security_invoker = true) AS
SELECT
  i.id, i.customer_id, i.status, i.product_interest,
  i.started_at, i.last_customer_message_at, i.last_human_reply_at,
  h.requested_at,
  c.display_name, c.phone,
  last_customer.body AS pending_message
FROM public.thi_human_reply_cycles h
JOIN public.thi_inquiries i ON i.id = h.inquiry_id
JOIN public.thi_customers c ON c.id = i.customer_id
LEFT JOIN LATERAL (
  SELECT NULLIF(btrim(m.body), '') AS body
  FROM public.thi_whatsapp_messages m
  WHERE m.inquiry_id = i.id
    AND m.direction = 'inbound'
    AND m.source = 'customer'
    AND coalesce(m.whatsapp_at, m.observed_at) >= h.requested_at - interval '1 second'
    AND lower(btrim(m.body)) NOT IN ('/bot', '/stop')
  ORDER BY coalesce(m.whatsapp_at, m.observed_at) DESC,
           m.observed_at DESC, m.id DESC
  LIMIT 1
) last_customer ON true
WHERE h.closed_reason = 'pending'
  AND i.status IN ('new', 'pending', 'assigned');

REVOKE ALL ON public.thi_pending_sales_inquiries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.thi_pending_sales_inquiries TO authenticated;

-- Preview the result in Supabase SQL Editor:
SELECT display_name, phone, pending_message, requested_at, status
FROM public.thi_pending_sales_inquiries
ORDER BY requested_at ASC LIMIT 8;
