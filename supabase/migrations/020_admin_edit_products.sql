-- Run after 019_staff_products_gallery.sql and the sales dashboard migrations.
-- Catalog writes stay limited to the explicitly assigned active admin role.
BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('thi-product-images', 'thi-product-images', true, 5242880,
  ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS thi_admin_product_image_insert ON storage.objects;
CREATE POLICY thi_admin_product_image_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'thi-product-images' AND public.thi_my_staff_role() = 'admin');
DROP POLICY IF EXISTS thi_admin_product_image_delete ON storage.objects;
CREATE POLICY thi_admin_product_image_delete ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'thi-product-images' AND public.thi_my_staff_role() = 'admin');
DROP POLICY IF EXISTS thi_admin_product_image_select ON storage.objects;
CREATE POLICY thi_admin_product_image_select ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'thi-product-images' AND public.thi_my_staff_role() = 'admin');

CREATE OR REPLACE FUNCTION public.thi_admin_product_details(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN public.thi_my_staff_role() = 'admin' THEN (
    SELECT jsonb_build_object(
      'id',p.id,'catalog_item_no',p.catalog_item_no,'brand',p.brand,
      'category',p.category,'name',p.name,'model',p.model,
      'product_code',p.product_code,'specifications',p.specifications,
      'tags',p.tags,'search_text',p.search_text,'source_page',p.source_page,
      'image_url',p.image_url,'price_lkr',p.price_lkr,
      'price_verified_at',p.price_verified_at,
      'availability_status',p.availability_status,'stock_quantity',p.stock_quantity,
      'is_active',p.is_active,'updated_at',p.updated_at
    ) FROM public.products p WHERE p.id = p_id
  ) ELSE NULL END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_product_details(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_product_details(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.thi_admin_update_product(
  p_id uuid, p_expected_updated_at timestamptz, p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_product public.products%ROWTYPE;
BEGIN
  IF public.thi_my_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Admin access required' USING ERRCODE = '42501';
  END IF;
  IF p_data IS NULL OR jsonb_typeof(p_data) <> 'object'
     OR p_expected_updated_at IS NULL THEN
    RAISE EXCEPTION 'Invalid product update' USING ERRCODE = '22023';
  END IF;
  IF NOT p_data ?& ARRAY['catalog_item_no','brand','category','name','model',
      'product_code','specifications','tags','search_text','source_page',
      'image_url','price_lkr','price_verified_at','availability_status',
      'stock_quantity','is_active'] OR jsonb_typeof(p_data->'tags') <> 'array' THEN
    RAISE EXCEPTION 'Complete product details required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Product not found' USING ERRCODE = 'P0002'; END IF;
  IF v_product.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Product changed since it was opened' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.products SET
    catalog_item_no = (p_data->>'catalog_item_no')::integer,
    brand = btrim(p_data->>'brand'),
    category = btrim(p_data->>'category'),
    name = btrim(p_data->>'name'),
    model = nullif(btrim(p_data->>'model'),''),
    product_code = nullif(btrim(p_data->>'product_code'),''),
    specifications = coalesce(p_data->>'specifications',''),
    tags = ARRAY(SELECT jsonb_array_elements_text(p_data->'tags')),
    search_text = coalesce(p_data->>'search_text',''),
    source_page = nullif(p_data->>'source_page','')::integer,
    image_url = nullif(btrim(p_data->>'image_url'),''),
    price_lkr = nullif(p_data->>'price_lkr','')::numeric,
    price_verified_at = nullif(p_data->>'price_verified_at','')::timestamptz,
    availability_status = p_data->>'availability_status',
    stock_quantity = nullif(p_data->>'stock_quantity','')::integer,
    is_active = (p_data->>'is_active')::boolean,
    updated_at = now()
  WHERE id = p_id RETURNING * INTO v_product;

  IF v_product.brand = '' OR v_product.category = '' OR v_product.name = '' THEN
    RAISE EXCEPTION 'Name, brand and category are required' USING ERRCODE = '22023';
  END IF;
  IF v_product.image_url IS NOT NULL AND
    (length(v_product.image_url) > 2048 OR v_product.image_url !~* '^https://') THEN
    RAISE EXCEPTION 'Image must be an HTTPS URL' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('id',v_product.id,'updated_at',v_product.updated_at,
    'image_url',v_product.image_url);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_admin_update_product(uuid,timestamptz,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_admin_update_product(uuid,timestamptz,jsonb) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
