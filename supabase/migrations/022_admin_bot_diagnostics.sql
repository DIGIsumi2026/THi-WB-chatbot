-- Admin-only, read-only bot diagnostics. Run after 005_sales_dashboard.sql.
-- The bot service remains the authority for BOT_ENABLED, allowlisting and messages.
BEGIN;

CREATE OR REPLACE FUNCTION public.thi_admin_bot_dashboard()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_result jsonb;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'health', (SELECT to_jsonb(h) FROM public.thi_whatsapp_connection_health h
      WHERE h.account_id = 'primary'),
    'sessions', jsonb_build_object(
      'active', (SELECT count(*) FROM public.thi_bot_sessions s
        WHERE s.mode = 'bot_active' AND s.expires_at > now()),
      'humanPending', (SELECT count(*) FROM public.thi_bot_sessions s
        WHERE s.mode = 'human_pending'),
      'lastActivity', (SELECT max(s.updated_at) FROM public.thi_bot_sessions s)
    ),
    'messages', coalesce((SELECT jsonb_agg(to_jsonb(recent) ORDER BY recent.observed_at DESC)
      FROM (SELECT m.id, m.body, m.observed_at, c.display_name, c.phone
        FROM public.thi_whatsapp_messages m
        LEFT JOIN public.thi_customers c ON c.id=m.customer_id
        WHERE m.direction='outbound' AND m.source='bot'
        ORDER BY m.observed_at DESC, m.id DESC LIMIT 12) recent), '[]'::jsonb),
    'activity', coalesce((SELECT jsonb_agg(to_jsonb(recent) ORDER BY recent.observed_at DESC)
      FROM (SELECT m.id, m.observed_at, m.body, m.source, m.direction,
          c.display_name, c.phone
        FROM public.thi_whatsapp_messages m
        LEFT JOIN public.thi_customers c ON c.id=m.customer_id
        WHERE (m.direction='outbound' AND m.source='bot')
          OR (m.direction='inbound' AND lower(btrim(m.body)) IN ('/bot','/stop'))
        ORDER BY m.observed_at DESC, m.id DESC LIMIT 30) recent), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_bot_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_bot_dashboard() TO authenticated;

CREATE OR REPLACE FUNCTION public.thi_admin_bot_diagnostic(p_phone text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_digits text;
DECLARE v_customer public.thi_customers%ROWTYPE;
DECLARE v_session public.thi_bot_sessions%ROWTYPE;
DECLARE v_last_bot timestamptz;
DECLARE v_last_customer timestamptz;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_phone IS NULL OR length(p_phone) > 32 OR
    p_phone !~ '^[0-9+() .-]+$' THEN
    RAISE EXCEPTION 'Enter a valid phone number' USING ERRCODE = '22023';
  END IF;
  v_digits := regexp_replace(p_phone, '[^0-9]', '', 'g');
  IF length(v_digits)=10 AND left(v_digits,1)='0' THEN
    v_digits := '94' || substr(v_digits,2);
  END IF;
  IF length(v_digits) < 8 OR length(v_digits) > 15 THEN
    RAISE EXCEPTION 'Enter a valid phone number' USING ERRCODE = '22023';
  END IF;

  SELECT c.* INTO v_customer FROM public.thi_customers c
  WHERE regexp_replace(split_part(c.jid,'@',1), '[^0-9]', '', 'g')=v_digits
     OR regexp_replace(coalesce(c.phone,''), '[^0-9]', '', 'g')=v_digits
  ORDER BY c.last_seen_at DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('found',false,'phone',v_digits);
  END IF;
  SELECT s.* INTO v_session FROM public.thi_bot_sessions s WHERE s.jid=v_customer.jid;
  SELECT max(m.observed_at) FILTER (WHERE m.direction='outbound' AND m.source='bot'),
         max(m.observed_at) FILTER (WHERE m.direction='inbound')
    INTO v_last_bot,v_last_customer
    FROM public.thi_whatsapp_messages m WHERE m.customer_id=v_customer.id;
  RETURN jsonb_build_object('found',true,'phone',v_digits,
    'name',v_customer.display_name,'mode',coalesce(v_session.mode,'idle'),
    'expiresAt',v_session.expires_at,
    'activeNow',coalesce(v_session.mode='bot_active' AND v_session.expires_at>now(),false),
    'lastBotMessageAt',v_last_bot,'lastCustomerMessageAt',v_last_customer);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_bot_diagnostic(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_bot_diagnostic(text) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
