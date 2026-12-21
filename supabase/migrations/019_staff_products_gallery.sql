-- Read-only product gallery for active THi staff. Run after the sales dashboard migration.
-- The catalog remains private to anon and direct authenticated table reads.
CREATE OR REPLACE FUNCTION public.thi_staff_products_gallery(
  p_search text DEFAULT '', p_page integer DEFAULT 1, p_page_size integer DEFAULT 12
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
    WHERE btrim(coalesce(p_search, '')) = ''
      OR position(lower(btrim(p_search)) IN lower(p.name)) > 0
      OR position(lower(btrim(p_search)) IN lower(p.brand)) > 0
      OR position(lower(btrim(p_search)) IN lower(p.category)) > 0
      OR position(lower(btrim(p_search)) IN lower(coalesce(p.model, ''))) > 0
      OR position(lower(btrim(p_search)) IN lower(coalesce(p.product_code, ''))) > 0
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

REVOKE ALL ON FUNCTION public.thi_staff_products_gallery(text,integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.thi_staff_products_gallery(text,integer,integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
