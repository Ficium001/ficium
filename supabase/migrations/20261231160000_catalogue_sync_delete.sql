-- Products saved in the admin site reach the app again.
--
-- Supabase refuses a DELETE without a WHERE from anything that comes in through its API, functions included
-- ("DELETE requires a WHERE clause", 21000). Rebuilding the product limits had one, so the first catalogue the admin
-- site published (27 Dec 2026) was answered with a 500. It worked when the migration ran it, outside the API.
--
-- compat: same function, same result.
BEGIN;

CREATE OR REPLACE FUNCTION admin._catalog_limits_rebuild() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  DELETE FROM admin.product_limits WHERE true;   -- the WHERE is needed, see above
  INSERT INTO admin.product_limits (code, product_type, active, min_amount, max_amount, min_term, max_term)
  SELECT p->>'code', (p->>'productType')::public.product_type, (p->>'active')::boolean,
         (p->>'minAmount')::numeric, (p->>'maxAmount')::numeric, (p->>'minTerm')::integer, (p->>'maxTerm')::integer
    FROM admin.product_catalog c, jsonb_array_elements(c.doc->'products') p
   WHERE c.id = 'global';
END $$;

SELECT admin.migration_applied('20261231160000_catalogue_sync_delete');

COMMIT;
