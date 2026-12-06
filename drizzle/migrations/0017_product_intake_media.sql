-- Intake files live under the new product UUID before its insert starts the review.
CREATE FUNCTION public.oms_staged_product_path(_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT _name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/intake/[^/]+$'
     AND public.app_can_any(ARRAY['products'], 'create')
     AND NOT EXISTS (SELECT FROM public.products WHERE id::text = split_part(_name, '/', 1));
$$;
REVOKE ALL ON FUNCTION public.oms_staged_product_path(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.oms_staged_product_path(text) TO authenticated;
CREATE POLICY intake_upload ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='product-attachments' AND owner=auth.uid() AND public.oms_staged_product_path(name));
CREATE POLICY intake_cleanup ON storage.objects FOR DELETE TO authenticated
USING (bucket_id='product-attachments' AND owner=auth.uid() AND public.oms_staged_product_path(name));
CREATE POLICY intake_read ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='product-attachments' AND owner=auth.uid() AND public.oms_staged_product_path(name));

CREATE FUNCTION public.oms_check_product_intake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE media jsonb; asset storage.objects%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.attachments) IS DISTINCT FROM 'array'
      OR NEW.attachments->0->>'purpose' IS DISTINCT FROM 'product_image' THEN
    RAISE EXCEPTION 'Upload a product image before creating the product';
  END IF;
  FOR media IN SELECT value FROM jsonb_array_elements(NEW.attachments) LOOP
    SELECT * INTO asset FROM storage.objects WHERE bucket_id='product-attachments'
      AND owner=auth.uid() AND name=media->>'path' AND name LIKE NEW.id::text || '/intake/%';
    IF NOT FOUND OR media->>'type' IS DISTINCT FROM asset.metadata->>'mimetype'
        OR nullif(media->>'name','') IS NULL OR (media->>'size')::bigint IS DISTINCT FROM (asset.metadata->>'size')::bigint THEN
      RAISE EXCEPTION 'One or more product files could not be verified';
    END IF;
  END LOOP;
  IF coalesce(NEW.attachments->0->>'type','') NOT IN ('image/png','image/jpeg','image/webp') THEN
    RAISE EXCEPTION 'Choose a JPG, PNG or WebP product image';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.oms_check_product_intake() FROM PUBLIC;
CREATE TRIGGER oms_check_product_intake BEFORE INSERT ON public.products
FOR EACH ROW EXECUTE FUNCTION public.oms_check_product_intake();

-- Snapshot evidence remains readable through the originating request after a
-- user revises the live product's file list.
CREATE FUNCTION public.oms_evidence_is_pinned(_bucket text,_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT _bucket='product-attachments' AND EXISTS (
    SELECT 1 FROM public.product_requests r
    WHERE r.product_id::text=split_part(_path,'/',1)
      AND r.validation_task IS NOT NULL
      AND r.payload->'product'->'attachments' @> jsonb_build_array(jsonb_build_object('path',_path))
  );
$$;
REVOKE ALL ON FUNCTION public.oms_evidence_is_pinned(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.oms_evidence_is_pinned(text,text) TO authenticated;
CREATE POLICY retain_submitted_file ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING (NOT public.oms_evidence_is_pinned(bucket_id,name));
CREATE POLICY preserve_submitted_file ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
USING (NOT public.oms_evidence_is_pinned(bucket_id,name))
WITH CHECK (NOT public.oms_evidence_is_pinned(bucket_id,name));
