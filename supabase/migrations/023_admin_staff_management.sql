-- Run after 005_sales_dashboard.sql. Admin-only staff profile management.
BEGIN;

ALTER TABLE public.thi_staff_profiles
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION public.thi_admin_create_staff_profile(
  p_user_id uuid, p_display_name text, p_role text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_email text;
DECLARE v_profile public.thi_staff_profiles%ROWTYPE;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501';
  END IF;
  IF p_user_id IS NULL OR p_display_name IS NULL OR
    length(btrim(p_display_name)) NOT BETWEEN 1 AND 100 OR
    (p_role IS NULL OR p_role NOT IN ('admin','manager','agent')) THEN
    RAISE EXCEPTION 'Invalid staff details' USING ERRCODE='22023';
  END IF;
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id=p_user_id;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Auth user not found' USING ERRCODE='P0002';
  END IF;
  INSERT INTO public.thi_staff_profiles(id,display_name,email,role,is_active)
    VALUES(p_user_id,btrim(p_display_name),v_email,p_role,true)
    RETURNING * INTO v_profile;
  RETURN jsonb_build_object('id',v_profile.id,'version',v_profile.version);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_create_staff_profile(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_create_staff_profile(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.thi_admin_update_staff_profile(
  p_user_id uuid, p_display_name text, p_role text,
  p_is_active boolean, p_expected_version integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE v_profile public.thi_staff_profiles%ROWTYPE;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE='42501';
  END IF;
  IF p_user_id IS NULL OR p_display_name IS NULL OR
    length(btrim(p_display_name)) NOT BETWEEN 1 AND 100 OR
    (p_role IS NULL OR p_role NOT IN ('admin','manager','agent')) OR
    p_is_active IS NULL OR p_expected_version IS NULL THEN
    RAISE EXCEPTION 'Invalid staff details' USING ERRCODE='22023';
  END IF;

  -- Serialize changes that could remove active administrators.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('thi_staff_active_admin'));
  SELECT * INTO v_profile FROM public.thi_staff_profiles
    WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Staff member not found' USING ERRCODE='P0002'; END IF;
  IF v_profile.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'Staff member changed since it was opened' USING ERRCODE='P0001';
  END IF;
  IF p_user_id=auth.uid() AND (p_role<>'admin' OR NOT p_is_active) THEN
    RAISE EXCEPTION 'You cannot remove your own admin access' USING ERRCODE='22023';
  END IF;
  IF v_profile.role='admin' AND v_profile.is_active AND
    (p_role<>'admin' OR NOT p_is_active) AND
    (SELECT count(*) FROM public.thi_staff_profiles WHERE role='admin' AND is_active) <= 1 THEN
    RAISE EXCEPTION 'At least one active admin is required' USING ERRCODE='22023';
  END IF;
  UPDATE public.thi_staff_profiles SET
    display_name=btrim(p_display_name),role=p_role,is_active=p_is_active,
    version=version+1
  WHERE id=p_user_id RETURNING * INTO v_profile;
  RETURN jsonb_build_object('id',v_profile.id,'version',v_profile.version);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_update_staff_profile(uuid,text,text,boolean,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_update_staff_profile(uuid,text,text,boolean,integer) TO authenticated;

-- Keep the displayed email identical to the Supabase Auth sign-in email.
-- The Auth Admin API performs the actual email change; this trigger mirrors it.
CREATE OR REPLACE FUNCTION public.thi_sync_staff_auth_email()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.thi_staff_profiles SET email=NEW.email,version=version+1
      WHERE id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.thi_sync_staff_auth_email() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS thi_staff_auth_email_changed ON auth.users;
CREATE TRIGGER thi_staff_auth_email_changed
  AFTER UPDATE OF email ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.thi_sync_staff_auth_email();

UPDATE public.thi_staff_profiles p SET email=u.email,version=p.version+1
FROM auth.users u WHERE p.id=u.id AND p.email IS DISTINCT FROM u.email;

COMMIT;
NOTIFY pgrst, 'reload schema';
