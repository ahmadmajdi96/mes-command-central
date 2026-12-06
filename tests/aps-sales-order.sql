-- Exercise the production OMS creation RPC on an isolated migrated database.
\set ON_ERROR_STOP on
begin;
do $$
declare
  o sales_orders; p products; line jsonb; event jsonb;
begin
  select * into strict p from products where not validation_required limit 1;
  o := oms_create_order(jsonb_build_object('status','draft','total',20,'customer_id',(select id from customers limit 1)),
    jsonb_build_array(jsonb_build_object('product_id',p.id,'qty',2,'unit_price',10)));
  set constraints oms_queue_aps_order immediate;
  select payload->'lines'->0 into strict line from integration_messages
    where system='APS' and direction='outbound' and entity_id=o.id;
  assert line->>'sku'=p.sku and (line->>'qty')::numeric=2 and line->>'uom'=p.uom;
  assert not (oms_aps_order_eligibility(o.id)->>'eligible')::boolean;
  update sales_orders set status='confirmed' where id=o.id;
  assert (oms_aps_order_eligibility(o.id)->>'eligible')::boolean;
  update sales_order_lines set qty=3 where order_id=o.id;
  assert not (oms_aps_order_eligibility(o.id)->>'eligible')::boolean;
  update sales_order_lines set qty=2 where order_id=o.id;
  event := jsonb_build_object('order_id',o.id,'revision',1,'status','received','occurred_at',now());
  assert oms_record_aps_order_status(event);
  assert oms_record_aps_order_status(event);
  assert not oms_record_aps_order_status(event || '{"status":"declined"}');
  assert not oms_record_aps_order_status(event || jsonb_build_object('order_id',gen_random_uuid()));
  assert oms_record_aps_order_status(event || '{"revision":2,"status":"declined"}');
  assert not (oms_aps_order_eligibility(o.id)->>'eligible')::boolean;
  assert (select count(*)=2 from integration_messages where system='APS' and direction='inbound' and entity_id=o.id);
end $$;
rollback;
