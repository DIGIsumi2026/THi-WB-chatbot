-- staff-only category/brand filtering. Run after 021_admin_create_products.sql.
BEGIN;

-- Keep the original 3-argument gallery for any existing callers.
-- A new RPC name avoids PostgREST ambiguity between overloaded functions.
CREATE OR REPLACE FUNCTION public.thi_staff_products_gallery_filtered(
  p_search text, p_page integer, p_page_size integer,
  p_category text, p_brand text
)
RETURNS TABLE (
  id uuid, catalog_item_no integer, name text, brand text, category text,
  model text, product_code text, image_url text, price_lkr numeric,
  price_verified_at timestamptz, availability_status text, is_active boolean,
  total_matching bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.thi_is_staff() THEN
    RAISE EXCEPTION 'Active THi staff account required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH filtered AS (
    SELECT p.id, p.catalog_item_no, p.name, p.brand, p.category,
      p.model, p.product_code, p.image_url, p.price_lkr,
      p.price_verified_at, p.availability_status, p.is_active
    FROM public.products p
    WHERE (
      btrim(coalesce(p_search, '')) = ''
      OR position(lower(btrim(p_search)) IN lower(p.name)) > 0
      OR position(lower(btrim(p_search)) IN lower(p.brand)) > 0
      OR position(lower(btrim(p_search)) IN lower(p.category)) > 0
      OR position(lower(btrim(p_search)) IN lower(coalesce(p.model, ''))) > 0
      OR position(lower(btrim(p_search)) IN lower(coalesce(p.product_code, ''))) > 0
    )
    AND (btrim(coalesce(p_category, '')) = ''
      OR lower(btrim(p.category)) = lower(btrim(p_category)))
    AND (btrim(coalesce(p_brand, '')) = ''
      OR lower(btrim(p.brand)) = lower(btrim(p_brand)))
  )
  SELECT p.id, p.catalog_item_no, p.name, p.brand, p.category,
    p.model, p.product_code, p.image_url, p.price_lkr,
    p.price_verified_at, p.availability_status, p.is_active,
    count(*) OVER () AS total_matching
  FROM filtered p
  ORDER BY p.catalog_item_no, p.id
  LIMIT least(greatest(coalesce(p_page_size, 12), 1), 48)
  OFFSET (least(greatest(coalesce(p_page, 1), 1), 10000) - 1)
    * least(greatest(coalesce(p_page_size, 12), 1), 48);
END;
$$;
REVOKE ALL ON FUNCTION public.thi_staff_products_gallery_filtered(text,integer,integer,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_staff_products_gallery_filtered(text,integer,integer,text,text) TO authenticated;

-- Brand choices cover the full catalog, including products beyond the current page.
-- Selecting a category narrows the brand list to that category.
CREATE OR REPLACE FUNCTION public.thi_staff_product_brands(p_category text)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.thi_is_staff() THEN
    RAISE EXCEPTION 'Active THi staff account required' USING ERRCODE = '42501';
  END IF;
  RETURN ARRAY(
    SELECT DISTINCT btrim(p.brand) AS brand
    FROM public.products p
    WHERE btrim(p.brand) <> ''
      AND (btrim(coalesce(p_category, '')) = ''
        OR lower(btrim(p.category)) = lower(btrim(p_category)))
    ORDER BY brand
  );
END;
$$;
REVOKE ALL ON FUNCTION public.thi_staff_product_brands(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_staff_product_brands(text) TO authenticated;

COMMIT;
NOTIFY pgrst, 'reload schema';
