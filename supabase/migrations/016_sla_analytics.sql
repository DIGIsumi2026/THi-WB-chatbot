-- SLA analytics: requires 006_human_reply_cycles and the current dashboard views
-- Report completed human-reply cycles by the Colombo date on which sales was requested
-- Unanswered and cancelled waits do not enter the answered-case denominator
CREATE OR REPLACE FUNCTION public.thi_sla_completed_cycles(
  p_start timestamptz, p_end timestamptz
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH answered AS (
    SELECT (h.requested_at AT TIME ZONE 'Asia/Colombo')::date AS day,
      extract(epoch FROM (h.replied_at - h.requested_at))::double precision AS seconds
    FROM public.thi_human_reply_cycles h
    WHERE public.thi_is_staff()
      AND h.closed_reason='replied'
      AND h.reply_source IN ('manual_phone','manual_dashboard')
      AND h.replied_at IS NOT NULL
      AND h.replied_at>=h.requested_at
      AND h.requested_at>=p_start AND h.requested_at<p_end
  ), totals AS (
    SELECT count(*)::integer AS answered,
      count(*) FILTER (WHERE seconds<=900)::integer AS met,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) AS median_seconds,
      count(*) FILTER (WHERE seconds<300)::integer AS under5,
      count(*) FILTER (WHERE seconds>=300 AND seconds<=900)::integer AS five_to15,
      count(*) FILTER (WHERE seconds>900)::integer AS over15
    FROM answered
  ), daily AS (
    SELECT day, count(*)::integer AS answered,
      count(*) FILTER (WHERE seconds<=900)::integer AS met
    FROM answered GROUP BY day
  )
  SELECT jsonb_build_object(
    'answered',t.answered,'met',t.met,'medianSeconds',t.median_seconds,
    'buckets',jsonb_build_object('under5',t.under5,'fiveTo15',t.five_to15,'over15',t.over15),
    'days',COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'date',d.day,'answered',d.answered,'met',d.met) ORDER BY d.day)
      FROM daily d),'[]'::jsonb)
  ) FROM totals t;
$$;
REVOKE ALL ON FUNCTION public.thi_sla_completed_cycles(timestamptz,timestamptz)
  FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_sla_completed_cycles(timestamptz,timestamptz)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
