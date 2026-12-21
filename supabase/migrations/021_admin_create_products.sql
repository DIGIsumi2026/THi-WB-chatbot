-- run after 020_admin_edit_products.sql. Catalog numbers are assigned only in SQL
BEGIN;

CREATE OR REPLACE FUNCTION public.thi_staff_product_categories()
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.thi_is_staff() THEN
    RAISE EXCEPTION 'Active staff account required' USING ERRCODE = '42501';
  END IF;
  RETURN ARRAY(SELECT DISTINCT btrim(category) FROM public.products
    WHERE btrim(category) <> '' ORDER BY 1);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_staff_product_categories() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_staff_product_categories() TO authenticated;

CREATE OR REPLACE FUNCTION public.thi_admin_create_product(p_id uuid, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_product public.products%ROWTYPE;
DECLARE v_number integer;
DECLARE v_count bigint;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR
    NOT p_data ?& ARRAY['brand','category','name','model','product_code',
      'specifications','tags','search_text','image_url','price_lkr',
      'price_verified_at','availability_status','stock_quantity','is_active'] OR
    jsonb_typeof(p_data->'tags') <> 'array' THEN
    RAISE EXCEPTION 'Complete product details required' USING ERRCODE = '22023';
  END IF;
  IF nullif(btrim(p_data->>'name'),'') IS NULL OR
     nullif(btrim(p_data->>'brand'),'') IS NULL OR
     nullif(btrim(p_data->>'category'),'') IS NULL THEN
    RAISE EXCEPTION 'Name, brand and category are required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE btrim(category)=btrim(p_data->>'category')) THEN
    RAISE EXCEPTION 'Select an existing category' USING ERRCODE = '22023';
  END IF;
  IF nullif(btrim(p_data->>'image_url'),'') IS NOT NULL AND
    (length(p_data->>'image_url') > 2048 OR (p_data->>'image_url') !~* '^https://') THEN
    RAISE EXCEPTION 'Image must be an HTTPS URL' USING ERRCODE = '22023';
  END IF;

  -- the lock serializes dashboard inserts. It avoids two admins taking the same
  -- number and does not renumber previously issued catalog identifiers
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('thi_products_catalog_item_no'));
  SELECT coalesce(max(catalog_item_no),0)+1 INTO v_number FROM public.products;
  INSERT INTO public.products (
    id,catalog_item_no,name,brand,category,model,product_code,specifications,tags,
    search_text,image_url,price_lkr,price_verified_at,
    availability_status,stock_quantity,is_active
  ) VALUES (
    p_id,v_number,btrim(p_data->>'name'),btrim(p_data->>'brand'),btrim(p_data->>'category'),
    nullif(btrim(p_data->>'model'),''),nullif(btrim(p_data->>'product_code'),''),
    coalesce(p_data->>'specifications',''),
    ARRAY(SELECT jsonb_array_elements_text(p_data->'tags')),
    coalesce(nullif(btrim(p_data->>'search_text'),''),
      concat_ws(' ',p_data->>'name',p_data->>'brand',p_data->>'category',
        p_data->>'model',p_data->>'product_code',p_data->>'specifications')),
    nullif(btrim(p_data->>'image_url'),''),
    nullif(p_data->>'price_lkr','')::numeric,
    nullif(p_data->>'price_verified_at','')::timestamptz,
    p_data->>'availability_status',nullif(p_data->>'stock_quantity','')::integer,
    (p_data->>'is_active')::boolean
  ) RETURNING * INTO v_product;
  SELECT count(*) INTO v_count FROM public.products;
  RETURN jsonb_build_object('id',v_product.id,'catalog_item_no',v_number,
    'updated_at',v_product.updated_at,'last_page',ceil(v_count / 12.0)::integer);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_create_product(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_create_product(uuid,jsonb) TO authenticated;

-- keep catalog identifiers immutable when editing an existing product
CREATE OR REPLACE FUNCTION public.thi_admin_update_product(
  p_id uuid, p_expected_updated_at timestamptz, p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_product public.products%ROWTYPE;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object' OR
     p_expected_updated_at IS NULL OR NOT p_data ?& ARRAY['brand','category','name',
      'model','product_code','specifications','tags','search_text','source_page',
      'image_url','price_lkr','price_verified_at','availability_status',
      'stock_quantity','is_active'] OR jsonb_typeof(p_data->'tags') <> 'array' THEN
    RAISE EXCEPTION 'Invalid product update' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_product FROM public.products WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE='P0002'; END IF;
  IF v_product.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Product changed since it was opened' USING ERRCODE='P0001';
  END IF;
  UPDATE public.products SET
    brand=btrim(p_data->>'brand'),category=btrim(p_data->>'category'),
    name=btrim(p_data->>'name'),model=nullif(btrim(p_data->>'model'),''),
    product_code=nullif(btrim(p_data->>'product_code'),''),
    specifications=coalesce(p_data->>'specifications',''),
    tags=ARRAY(SELECT jsonb_array_elements_text(p_data->'tags')),
    search_text=coalesce(p_data->>'search_text',''),
    source_page=nullif(p_data->>'source_page','')::integer,
    image_url=nullif(btrim(p_data->>'image_url'),''),
    price_lkr=nullif(p_data->>'price_lkr','')::numeric,
    price_verified_at=nullif(p_data->>'price_verified_at','')::timestamptz,
    availability_status=p_data->>'availability_status',
    stock_quantity=nullif(p_data->>'stock_quantity','')::integer,
    is_active=(p_data->>'is_active')::boolean,updated_at=now()
  WHERE id=p_id RETURNING * INTO v_product;
  IF v_product.brand='' OR v_product.category='' OR v_product.name='' THEN
    RAISE EXCEPTION 'Name, brand and category are required' USING ERRCODE='22023';
  END IF;
  IF v_product.image_url IS NOT NULL AND
    (length(v_product.image_url)>2048 OR v_product.image_url !~* '^https://') THEN
    RAISE EXCEPTION 'Image must be an HTTPS URL' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('id',v_product.id,'catalog_item_no',v_product.catalog_item_no,
    'updated_at',v_product.updated_at,'image_url',v_product.image_url);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_update_product(uuid,timestamptz,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_update_product(uuid,timestamptz,jsonb) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
