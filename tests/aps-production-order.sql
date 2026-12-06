\set ON_ERROR_STOP on
begin;
do $$
declare
  po production_orders;
  so sales_orders;
  p products;
  event jsonb;
  doc jsonb;
begin
  select * into strict p from products where not validation_required limit 1;
  so := oms_create_order(jsonb_build_object('status','confirmed','total',2,'customer_id',(select id from customers limit 1)),
    jsonb_build_array(jsonb_build_object('product_id',p.id,'qty',2,'unit_price',1)));
  insert into production_orders(product_id,sales_order_id,qty) values(p.id,so.id,2) returning * into po;
  set constraints all immediate;
  select payload into strict doc from integration_messages where entity_id=po.id and message_type='aps.production_order';
  assert doc->>'order_type'='production_order' and doc->>'order_number'=po.number and doc->>'sales_order_id'=so.id::text;
  assert doc->'lines'->0->>'line_id'=po.id::text and doc->'lines'->0->>'sku'=p.sku;
  assert not (oms_aps_order_eligibility(so.id)->>'eligible')::boolean;
  assert not (oms_aps_production_eligibility(po.id)->>'eligible')::boolean;
  update production_orders set status='released' where id=po.id;
  assert (oms_aps_production_eligibility(po.id)->>'eligible')::boolean;
  update production_orders set qty=3 where id=po.id;
  assert not (oms_aps_production_eligibility(po.id)->>'eligible')::boolean;
  update production_orders set qty=2 where id=po.id;
  event := jsonb_build_object('order_type','production_order','order_id',po.id,'revision',1,'status','received','occurred_at',now());
  assert not oms_record_aps_order_status(event - 'order_type');
  assert oms_record_aps_order_status(event) and oms_record_aps_order_status(event);
  assert not oms_record_aps_order_status(event || '{"status":"declined"}');
  assert oms_record_aps_order_status(event || '{"revision":2,"status":"in_production"}');
  assert not (oms_aps_production_eligibility(po.id)->>'eligible')::boolean;
end $$;
rollback;
