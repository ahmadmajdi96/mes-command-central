-- Run on a disposable OMS+Storage database with an existing product creator.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  actor uuid;
  product_key uuid := gen_random_uuid();
  filename text := product_key::text || '/intake/photo.png';
  doc text := product_key::text || '/intake/drawing.pdf';
  media jsonb;
BEGIN
  SELECT id INTO STRICT actor FROM auth.users LIMIT 1;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  BEGIN
    INSERT INTO public.products(id,sku,name,validation_required)
    VALUES(product_key,product_key::text,'Missing image',true);
    RAISE EXCEPTION 'Blank media incorrectly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Upload a product image before creating the product' THEN RAISE; END IF;
  END;
  media:=jsonb_build_array(
    jsonb_build_object('purpose','product_image','name','photo.png','type','image/png','size',120,'path',filename),
    jsonb_build_object('purpose','document','name','drawing.pdf','type','application/pdf','size',200,'path',doc)
  );
  BEGIN
    INSERT INTO public.products(id,sku,name,validation_required,attachments)
    VALUES(product_key,product_key::text,'Missing asset',true,media);
    RAISE EXCEPTION 'Unverified upload incorrectly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'One or more product files could not be verified' THEN RAISE; END IF;
  END;
  INSERT INTO storage.objects(id,bucket_id,name,owner,metadata)
    VALUES(gen_random_uuid(),'product-attachments',filename,actor,'{"mimetype":"image/png","size":120}'),
          (gen_random_uuid(),'product-attachments',doc,actor,'{"mimetype":"application/pdf","size":200}');
  INSERT INTO public.products(id,sku,name,validation_required,attachments)
    VALUES(product_key,product_key::text,'Tablet fixture',true,media);
  IF (SELECT count(*) FROM public.product_requests WHERE product_id=product_key AND payload->'product'->'attachments'=media)<>3 THEN
    RAISE EXCEPTION 'Product creation did not capture the complete attachment manifest';
  END IF;
  IF NOT public.oms_evidence_is_pinned('product-attachments',doc)
      OR public.oms_evidence_is_pinned('product-attachments',doc||'-unrelated') THEN
    RAISE EXCEPTION 'Incorrect snapshot file retention';
  END IF;
END $$;
ROLLBACK;
