-- Run with psql -v ON_ERROR_STOP=1 against an isolated, migrated OMS database.
BEGIN;
DO $$
DECLARE
  product uuid; recipient record; draft sales_orders; header jsonb; lines jsonb;
  reviewer uuid := gen_random_uuid(); order_count bigint; customer uuid;
BEGIN
  INSERT INTO customers(name) VALUES('Validation QA') RETURNING id INTO customer;
  header := jsonb_build_object('customer_id',customer,'total',10,'status','confirmed');
  INSERT INTO products(name,sku,validation_required) VALUES('Review QA',gen_random_uuid()::text,true) RETURNING id INTO product;
  lines := jsonb_build_array(jsonb_build_object('product_id',product,'qty',1,'unit_price',10));
  ASSERT (SELECT count(*)=3 AND count(DISTINCT target_system)=3 FROM product_requests WHERE product_id=product AND validation_task='queued');
  ASSERT (SELECT count(*)=1 AND min(system)='PLMS' FROM integration_messages WHERE message_type='product.validation' AND entity_id IN (SELECT id FROM product_requests WHERE product_id=product));
  draft := oms_create_order(header || '{"status":"draft"}',lines);
  SELECT count(*) INTO order_count FROM sales_orders;
  BEGIN
    PERFORM oms_create_order(header,lines);
    RAISE EXCEPTION 'Expected issuance to fail';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Cannot issue order for %' THEN RAISE; END IF;
  END;
  ASSERT (SELECT count(*)=order_count FROM sales_orders);
  FOR recipient IN SELECT id,target_system FROM product_requests WHERE product_id=product ORDER BY array_position(ARRAY['PLMS','RMS','QMS'],target_system) LOOP
    ASSERT EXISTS (SELECT FROM integration_messages WHERE entity_id=recipient.id
      AND payload->>'sku' IS NOT NULL AND payload ? 'attachments'
      AND (recipient.target_system='PLMS' OR payload#>>'{submitted_by_system,PLMS,summary}'='PLMS submission')
      AND (recipient.target_system<>'QMS' OR payload#>>'{submitted_by_system,RMS,summary}'='RMS submission'));
    PERFORM oms_validation_delivery_failed(recipient.id,recipient.target_system,0,'Transient failure');
    ASSERT (SELECT delivery_status='failed' FROM product_requests WHERE id=recipient.id);
    PERFORM oms_record_dossier_receipt(recipient.id,recipient.target_system,NULL,NULL,NULL);
    ASSERT (SELECT delivery_status='delivered' AND delivery_error IS NULL AND validation_task='in_progress' FROM product_requests WHERE id=recipient.id);
    PERFORM oms_record_dossier_receipt(recipient.id,recipient.target_system,'approved',reviewer,jsonb_build_object('summary',recipient.target_system||' submission'));
    PERFORM oms_record_dossier_receipt(recipient.id,recipient.target_system,NULL,NULL,NULL);
    PERFORM oms_validation_delivery_failed(recipient.id,recipient.target_system,0,'Obsolete failure');
    ASSERT (SELECT validation_task='done' AND status='approved' AND delivery_status='delivered' FROM product_requests WHERE id=recipient.id);
    ASSERT (SELECT count(*)=1 FROM notifications WHERE entity_id=recipient.id AND summary LIKE '%done · approved');
  END LOOP;
  UPDATE sales_orders SET status='confirmed' WHERE id=draft.id;
  ASSERT (SELECT status='confirmed' FROM sales_orders WHERE id=draft.id);
  PERFORM oms_create_order(header,lines);
  INSERT INTO products(name,sku,validation_required) VALUES('Decline QA',gen_random_uuid()::text,true) RETURNING id INTO product;
  PERFORM oms_record_dossier_receipt(id,'PLMS','declined',reviewer,'{"decision_notes":"Revision missing"}')
    FROM product_requests WHERE product_id=product AND target_system='PLMS';
  ASSERT NOT EXISTS(SELECT FROM integration_messages WHERE system IN ('QMS','RMS') AND
    entity_id IN (SELECT id FROM product_requests WHERE product_id=product));
END $$;
ROLLBACK;
