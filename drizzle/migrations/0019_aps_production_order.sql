-- Keep a shop order separate from its originating sales order and its other lines.
create function public.oms_aps_production_document(_order uuid) returns jsonb
language sql stable set search_path=public as $$
  select jsonb_build_object(
    'order_type','production_order','order_id',o.id,'order_number',o.number,
    'sales_order_id',o.sales_order_id,'order_date',(o.created_at at time zone 'UTC')::date,
    'due_date',(o.planned_end at time zone 'UTC')::date,'order_status',o.status,
    'lines',jsonb_build_array(jsonb_build_object('line_id',o.id,'sku',p.sku,'name',p.name,'qty',o.qty,'uom',p.uom)))
  from production_orders o left join products p on p.id=o.product_id where o.id=_order
$$;
revoke all on function public.oms_aps_production_document(uuid) from public,anon,authenticated;

create function public.oms_queue_aps_production_order() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  insert into integration_messages(message_id,system,direction,message_type,entity_table,entity_id,payload)
  select 'po:'||o.id,'APS','outbound','aps.production_order','production_orders',o.id,
    public.oms_aps_production_document(o.id)
  from production_orders o where o.id=new.id;
  return null;
end $$;
create constraint trigger oms_queue_aps_production after insert on public.production_orders
deferrable initially deferred for each row execute function public.oms_queue_aps_production_order();

create function public.oms_aps_production_eligibility(_order uuid) returns jsonb
language sql stable security definer set search_path=public as $$
  select jsonb_build_object('order_id',o.id,'order_type','production_order','order_status',o.status,'lines',doc->'lines',
    'eligible',o.status='released' and o.qty_produced=0 and o.qty_scrap=0 and o.actual_start is null
      and (doc - 'order_status')=(m.payload - 'order_status')
      and not exists(select from integration_messages where entity_id=o.id and entity_table='production_orders'
        and system='APS' and direction='inbound' and payload->>'status' in ('in_production','declined')))
  from production_orders o join integration_messages m on m.entity_id=o.id and m.system='APS'
    and m.direction='outbound' and m.message_type='aps.production_order'
  cross join lateral public.oms_aps_production_document(o.id) doc where o.id=_order
$$;
revoke all on function public.oms_aps_production_eligibility(uuid) from public,anon,authenticated;
grant execute on function public.oms_aps_production_eligibility(uuid) to service_role;

create or replace function public.oms_record_aps_order_status(_event jsonb) returns boolean
language plpgsql set search_path=public as $$
declare
  order_id uuid := (_event->>'order_id')::uuid;
  kind text := coalesce(_event->>'order_type','sales_order');
  origin_table text;
  message_key text;
begin
  if kind not in ('sales_order','production_order') then return false; end if;
  origin_table := kind || 's';
  message_key := (case when kind='production_order' then 'po:' else '' end) || order_id::text || ':' || (_event->>'revision');
  if not exists(select from integration_messages where system='APS' and direction='outbound'
    and message_type='aps.'||kind and entity_table=origin_table and entity_id=order_id) then return false; end if;
  if kind='sales_order' then _event := _event - 'order_type'; end if;
  insert into integration_messages(message_id,system,direction,message_type,status,entity_table,entity_id,payload,signature_valid,processed_at)
  values(message_key,'APS','inbound','aps.planning_status','processed',origin_table,order_id,_event,true,now())
  on conflict(system,direction,message_id) do nothing;
  return exists(select from integration_messages where system='APS' and direction='inbound' and message_id=message_key and payload=_event);
end $$;
