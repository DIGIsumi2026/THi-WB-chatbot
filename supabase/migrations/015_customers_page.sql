-- customers page queries
-- after 005_sales_dashboard.sql and 006_customer_switch_and_pending.sql
-- these functions read existing customer, inquiry and pending cycle data only
BEGIN;

CREATE INDEX IF NOT EXISTS thi_customers_first_seen_idx
  ON public.thi_customers(first_seen_at);
CREATE INDEX IF NOT EXISTS thi_customer_messages_recent_idx
  ON public.thi_whatsapp_messages(customer_id, observed_at DESC, id DESC)
  WHERE direction = 'inbound';

CREATE OR REPLACE FUNCTION public.thi_customer_directory(
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_search text DEFAULT ''
)
RETURNS TABLE (
  customer_id uuid,
  display_name text,
  phone text,
  first_seen_at timestamptz,
  last_seen_at timestamptz,
  inquiry_id uuid,
  last_inquiry text,
  last_inquiry_at timestamptz,
  inquiry_status text,
  pending_requested_at timestamptz,
  total_matching bigint
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH matches AS (
    SELECT c.id, c.display_name, c.phone, c.first_seen_at, c.last_seen_at
    FROM public.thi_customers c
    WHERE public.thi_is_staff() AND (
      btrim(coalesce(p_search, '')) = '' OR
      strpos(lower(coalesce(c.display_name, '')), lower(btrim(p_search))) > 0 OR
      strpos(lower(coalesce(c.phone, '')), lower(btrim(p_search))) > 0
    )
  ), counted AS (
    SELECT m.*, count(*) OVER () AS total_matching
    FROM matches m
    ORDER BY m.last_seen_at DESC, m.id DESC
    LIMIT LEAST(GREATEST(coalesce(p_limit, 20), 1), 50)
    OFFSET LEAST(GREATEST(coalesce(p_offset, 0), 0), 100000)
  )
  SELECT c.id, c.display_name, c.phone, c.first_seen_at, c.last_seen_at,
    i.id AS inquiry_id,
    CASE WHEN i.id IS NULL THEN NULL ELSE
      coalesce(nullif(btrim(msg.body), ''), nullif(btrim(i.product_interest), ''),
        'General inquiry') END AS last_inquiry,
    coalesce(msg.observed_at, i.last_message_at, c.last_seen_at) AS last_inquiry_at,
    i.status AS inquiry_status,
    pending.requested_at AS pending_requested_at,
    c.total_matching
  FROM counted c
  LEFT JOIN LATERAL (
    SELECT id, status, product_interest, last_message_at
    FROM public.thi_inquiries i
    WHERE i.customer_id = c.id
    ORDER BY (i.status <> 'resolved') DESC, i.last_message_at DESC, i.id DESC
    LIMIT 1
  ) i ON true
  LEFT JOIN LATERAL (
    SELECT body, observed_at FROM public.thi_whatsapp_messages m
    WHERE m.inquiry_id = i.id AND m.direction = 'inbound'
    ORDER BY m.observed_at DESC, m.id DESC LIMIT 1
  ) msg ON true
  LEFT JOIN LATERAL (
    SELECT requested_at FROM public.thi_pending_sales_inquiries p
    WHERE p.id = i.id ORDER BY requested_at ASC LIMIT 1
  ) pending ON true
  ORDER BY c.last_seen_at DESC, c.id DESC;
$$;
REVOKE ALL ON FUNCTION public.thi_customer_directory(integer,integer,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_customer_directory(integer,integer,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.thi_customer_first_seen_daily(
  p_start timestamptz, p_end timestamptz
)
RETURNS TABLE (customer_day date, new_customers bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT (c.first_seen_at AT TIME ZONE 'Asia/Colombo')::date AS customer_day,
    count(*) AS new_customers
  FROM public.thi_customers c
  WHERE public.thi_is_staff() AND c.first_seen_at >= p_start
    AND c.first_seen_at < p_end
  GROUP BY 1 ORDER BY 1;
$$;
REVOKE ALL ON FUNCTION public.thi_customer_first_seen_daily(timestamptz,timestamptz)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_customer_first_seen_daily(timestamptz,timestamptz)
  TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
