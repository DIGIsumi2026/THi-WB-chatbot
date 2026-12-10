-- THi dashboard correction 007: day-by-day activity based on inbound
-- customer messages (not only newly created inquiry cases).
-- Requires 005_sales_dashboard.sql; works alongside 006_customer_switch_and_pending.sql.
-- Additive; does not change or delete existing customer, inquiry or message data.

BEGIN;

CREATE OR REPLACE FUNCTION public.thi_inquiry_daily_activity(
  p_start timestamptz,
  p_end timestamptz
)
RETURNS TABLE (
  activity_date date,
  inquiries bigint,
  unique_customers bigint,
  inbound_messages bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    (COALESCE(m.whatsapp_at, m.observed_at) AT TIME ZONE 'Asia/Colombo')::date AS activity_date,
    count(DISTINCT m.inquiry_id) AS inquiries,
    count(DISTINCT m.customer_id) AS unique_customers,
    count(*) AS inbound_messages
  FROM public.thi_whatsapp_messages AS m
  WHERE public.thi_is_staff()
    AND m.direction = 'inbound'
    AND m.source = 'customer'
    AND COALESCE(m.whatsapp_at, m.observed_at) >= p_start
    AND COALESCE(m.whatsapp_at, m.observed_at) < p_end
  GROUP BY 1
  ORDER BY 1;
$$;

REVOKE ALL ON FUNCTION public.thi_inquiry_daily_activity(timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_inquiry_daily_activity(timestamptz, timestamptz)
  TO authenticated;

COMMIT;
