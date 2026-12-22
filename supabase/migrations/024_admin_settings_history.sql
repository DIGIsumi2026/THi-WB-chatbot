-- Run after 022_admin_bot_diagnostics.sql and 006 human-reply cycles.
-- Replaces the bot dashboard read with human sales conversations and Auth history.
BEGIN;

CREATE OR REPLACE FUNCTION public.thi_admin_bot_dashboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_result jsonb;
DECLARE v_logins jsonb := '[]'::jsonb;
DECLARE v_audit_available boolean := false;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501';
  END IF;

  -- Database copies of Supabase Auth audit logs are optional. Their login and
  -- logout actions contain actor_id. Never infer a logout from session expiry.
  IF to_regclass('auth.audit_log_entries') IS NOT NULL THEN
    v_audit_available := true;
    SELECT coalesce(jsonb_agg(to_jsonb(recent) ORDER BY recent.created_at DESC, recent.id DESC),'[]'::jsonb)
      INTO v_logins FROM (
        SELECT l.id,l.created_at,l.payload->>'action' AS action,
          p.display_name,p.email,p.role
        FROM auth.audit_log_entries l
        JOIN public.thi_staff_profiles p ON p.id::text=l.payload->>'actor_id'
        WHERE l.payload->>'action' IN ('login','logout')
        ORDER BY l.created_at DESC,l.id DESC LIMIT 10
      ) recent;
  END IF;

  SELECT jsonb_build_object(
    'health', (SELECT to_jsonb(h) FROM public.thi_whatsapp_connection_health h
      WHERE h.account_id='primary'),
    'sessions', jsonb_build_object(
      'active', (SELECT count(*) FROM public.thi_bot_sessions s
        WHERE s.mode='bot_active' AND s.expires_at>now()),
      'humanPending', (SELECT count(*) FROM public.thi_bot_sessions s
        WHERE s.mode='human_pending'),
      'lastActivity', (SELECT max(s.updated_at) FROM public.thi_bot_sessions s)),
    'auditAvailable',v_audit_available,
    'loginHistory',v_logins,
    'humanMessages',coalesce((
      WITH candidate AS (
        SELECT m.id,m.customer_id,m.inquiry_id,
          c.display_name,c.phone,
          coalesce(nullif(btrim(m.body),''),
            CASE WHEN m.media_type IS NOT NULL THEN '[Media message]' END) AS body,
          coalesce(m.whatsapp_at,m.observed_at) AS received_at,
          h.replied_at,
          row_number() OVER (PARTITION BY m.customer_id
            ORDER BY coalesce(m.whatsapp_at,m.observed_at) DESC,m.id DESC) AS customer_rank
        FROM public.thi_whatsapp_messages m
        JOIN public.thi_customers c ON c.id=m.customer_id
        JOIN public.thi_human_reply_cycles h ON h.inquiry_id=m.inquiry_id
          AND h.closed_reason IN ('pending','replied')
        JOIN public.thi_inquiries i ON i.id=m.inquiry_id
        WHERE m.direction='inbound' AND m.source='customer'
          AND (nullif(btrim(m.body),'') IS NOT NULL OR m.media_type IS NOT NULL)
          AND lower(btrim(m.body)) NOT IN ('/bot','/stop')
          AND coalesce(m.whatsapp_at,m.observed_at)>=h.requested_at-interval '5 seconds'
          AND ((h.closed_reason='replied' AND
                coalesce(m.whatsapp_at,m.observed_at)<=h.replied_at)
            OR (h.closed_reason='pending' AND i.status IN ('new','pending','assigned')))
      ), latest AS (
        SELECT * FROM candidate WHERE customer_rank=1
        ORDER BY received_at DESC,id DESC LIMIT 10
      )
      SELECT jsonb_agg(jsonb_build_object(
        'id',r.id,'customerId',r.customer_id,'customerName',r.display_name,
        'phone',r.phone,'body',r.body,'receivedAt',r.received_at,
        'replyBody',reply.body,'replyAt',reply.sent_at,'replySource',reply.source
      ) ORDER BY r.received_at DESC,r.id DESC)
      FROM latest r LEFT JOIN LATERAL (
        SELECT coalesce(nullif(btrim(m.body),''),
          CASE WHEN m.media_type IS NOT NULL THEN '[Media message]' END) AS body,
          coalesce(m.whatsapp_at,m.observed_at) AS sent_at,m.source
        FROM public.thi_whatsapp_messages m
        WHERE r.replied_at IS NOT NULL AND m.inquiry_id=r.inquiry_id
          AND m.direction='outbound'
          AND m.source IN ('manual_phone','manual_dashboard')
          AND coalesce(m.whatsapp_at,m.observed_at)>=r.received_at
          AND coalesce(m.whatsapp_at,m.observed_at)
            BETWEEN r.replied_at-interval '2 minutes' AND r.replied_at+interval '2 minutes'
        ORDER BY abs(extract(epoch FROM
          (coalesce(m.whatsapp_at,m.observed_at)-r.replied_at))),m.id LIMIT 1
      ) reply ON true
    ),'[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_bot_dashboard() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_bot_dashboard() TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
