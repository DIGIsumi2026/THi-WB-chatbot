BEGIN;

-- Reuse the inbox's customer selection and per-staff unread totals.
CREATE OR REPLACE FUNCTION public.thi_staff_inbox_with_pending(p_limit integer DEFAULT 100)
RETURNS TABLE (
  customer_id uuid, inquiry_id uuid, display_name text, phone text,
  status text, product_interest text, last_message text,
  last_message_at timestamptz, unread_count bigint, total_unread bigint,
  pending_requested_at timestamptz
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT inbox.*, cycle.requested_at
  FROM public.thi_staff_inbox(p_limit) inbox
  LEFT JOIN public.thi_human_reply_cycles cycle
    ON cycle.inquiry_id = inbox.inquiry_id
    AND cycle.closed_reason = 'pending'
    AND inbox.status IN ('new', 'pending', 'assigned')
  ORDER BY inbox.last_message_at DESC, inbox.customer_id DESC;
$$;

REVOKE ALL ON FUNCTION public.thi_staff_inbox_with_pending(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_staff_inbox_with_pending(integer) TO authenticated;

COMMIT;
