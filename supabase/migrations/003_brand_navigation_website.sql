-- Web-observed prices are reference-only, not verified showroom prices.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS website_price_lkr numeric(12,2) CHECK (website_price_lkr IS NULL OR website_price_lkr >= 0),
  ADD COLUMN IF NOT EXISTS website_price_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS source_kind text NOT NULL DEFAULT 'catalog_pdf',
  ADD COLUMN IF NOT EXISTS photo_review_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source_notes text;
CREATE INDEX IF NOT EXISTS idx_thi_products_brand_ci ON public.products (lower(brand));
CREATE UNIQUE INDEX IF NOT EXISTS idx_thi_products_website_url_unique
  ON public.products (source_url);

ALTER TABLE public.bot_conversation_context
  ADD COLUMN IF NOT EXISTS pending_brand_term text,
  ADD COLUMN IF NOT EXISTS brand_options text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS selected_brand text;

-- Return brands first, using the SAME category/model search rules as the products RPC.
-- Categories that contain older PDF products also match common customer synonyms.
CREATE OR REPLACE FUNCTION public.thi_matches_product(p public.products, q text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT length(btrim(q)) > 1 AND
    CASE
      -- TV searches MUST NOT include W-KING speakers or remote controllers,
      -- even though all are under "Televisions & Home Entertainment" in the PDF.
      WHEN lower(q) ~ '(^| )(tv|tvs|television|televisions)( |$)' AND lower(q) NOT LIKE '%remote%' THEN
        (lower(p.name) ~ '(tv|television)' AND (
          to_tsvector('simple', coalesce(p.search_text,'')) @@ websearch_to_tsquery('simple',q)
          OR lower(q) IN ('tv','tvs','smart tv','television','televisions')
          OR lower(p.name) LIKE '%' || lower(q) || '%'
        ))
      ELSE
        (to_tsvector('simple',coalesce(p.search_text,'')) @@ websearch_to_tsquery('simple',q)
        OR lower(p.name) LIKE '%' || lower(q) || '%'
        OR lower(coalesce(p.model,'')) = lower(q)
        OR lower(coalesce(p.product_code,'')) = lower(q)
        OR (lower(q) ~ '(^| )(air conditioning|air conditioner|ac)( |$)' AND lower(p.category) = 'air conditioners')
        OR (lower(q) ~ '(^| )(air fryer|airfryer)( |$)' AND lower(p.name) LIKE '%air fryer%')
        OR (lower(q) ~ '(^| )(speaker|speakers)( |$)' AND
            (lower(p.name) LIKE '%speaker%' OR p.tags @> ARRAY['bluetooth speaker']::text[])))
    END;
$$;
REVOKE ALL ON FUNCTION public.thi_matches_product(public.products,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.thi_matches_product(public.products,text) TO service_role;

CREATE OR REPLACE FUNCTION public.search_catalog_brands(query_text text)
RETURNS TABLE(brand text, product_count bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT p.brand, count(*)
  FROM public.products p
  WHERE p.is_active AND public.thi_matches_product(p,btrim(query_text))
  GROUP BY p.brand
  ORDER BY count(*) DESC, lower(p.brand)
  LIMIT 25;
$$;
REVOKE ALL ON FUNCTION public.search_catalog_brands(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_catalog_brands(text) TO service_role;

CREATE OR REPLACE FUNCTION public.search_catalog_by_brand(
  query_text text, brand_name text,
  result_limit integer DEFAULT 5, result_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid, catalog_item_no integer, name text, brand text, category text,
  model text, product_code text, specifications text, image_url text,
  price_lkr numeric, price_verified_at timestamptz,
  availability_status text, source_page integer
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT p.id, p.catalog_item_no, p.name, p.brand, p.category,
    p.model, p.product_code, p.specifications, p.image_url,
    p.price_lkr, p.price_verified_at, p.availability_status, p.source_page
  FROM public.products p
  WHERE p.is_active AND lower(p.brand)=lower(btrim(brand_name))
    AND public.thi_matches_product(p,btrim(query_text))
  ORDER BY
    CASE WHEN lower(coalesce(p.model,''))=lower(btrim(query_text)) THEN 0 ELSE 1 END,
    p.catalog_item_no
  LIMIT LEAST(GREATEST(COALESCE(result_limit,5),1),10)
  OFFSET LEAST(GREATEST(COALESCE(result_offset,0),0),500);
$$;
REVOKE ALL ON FUNCTION public.search_catalog_by_brand(text,text,integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_catalog_by_brand(text,text,integer,integer) TO service_role;

-- Verify after import:
-- SELECT * FROM public.search_catalog_brands('smart tv');
-- SELECT name, brand FROM public.search_catalog_by_brand('smart tv','Samsung',5,0);
-- SELECT catalog_item_no,brand,name,website_price_lkr,price_lkr,source_url
-- FROM public.products WHERE source_kind='thi.lk' ORDER BY catalog_item_no;
