create function public.oms_aps_lines(_order uuid) returns jsonb
language sql stable set search_path=public as $$
  select coalesce((
        select jsonb_agg(jsonb_build_object('line_id',l.id,'sku',p.sku,'name',p.name,'qty',l.qty,'uom',p.uom)
          order by l.created_at,l.id)
        from sales_order_lines l left join products p on p.id=l.product_id where l.order_id=_order
      ),'[]'::jsonb)
$$;
revoke all on function public.oms_aps_lines(uuid) from public,anon,authenticated;
grant execute on function public.oms_aps_lines(uuid) to service_role;

-- Capture the order after its lines have been inserted by oms_create_order.
create function public.oms_queue_aps_sales_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into integration_messages(message_id,system,direction,message_type,entity_table,entity_id,payload)
  select o.id::text,'APS','outbound','aps.sales_order','sales_orders',o.id,
    jsonb_build_object('order_id',o.id,'order_number',o.number,'order_date',o.order_date,
      'due_date',o.due_date,'order_status',o.status,'lines',public.oms_aps_lines(o.id))
  from sales_orders o where o.id=new.id;
  return null;
end $$;
create constraint trigger oms_queue_aps_order after insert on public.sales_orders
deferrable initially deferred for each row execute function public.oms_queue_aps_sales_order();
create policy aps_messages_service_insert on public.integration_messages as restrictive
for insert to authenticated with check (system <> 'APS');
create policy aps_messages_service_delete on public.integration_messages as restrictive
for delete to authenticated using (system <> 'APS');
create policy aps_messages_service_update on public.integration_messages as restrictive
for update to authenticated using (system <> 'APS') with check (system <> 'APS');

-- Retain each revision. Sorting by revision keeps delayed callbacks from rewinding the display.
create function public.oms_record_aps_order_status(_event jsonb) returns boolean
language plpgsql set search_path=public as $$
declare
  order_id uuid := (_event->>'order_id')::uuid;
  message_key text := order_id::text || ':' || (_event->>'revision');
begin
  if not exists(select 1 from integration_messages where system='APS' and direction='outbound'
    and message_type='aps.sales_order' and entity_id=order_id) then return false; end if;
  insert into integration_messages(message_id, system, direction, message_type, status, entity_table,
    entity_id, payload, signature_valid, processed_at)
  values (message_key,'APS','inbound','aps.planning_status','processed','sales_orders', order_id,_event,true,now())
  on conflict(system,direction,message_id) do nothing;
  return exists(select 1 from integration_messages where system='APS' and direction='inbound'
    and message_id=message_key and payload=_event);
end $$;
revoke all on function public.oms_record_aps_order_status(jsonb) from public,anon,authenticated;
grant execute on function public.oms_record_aps_order_status(jsonb) to service_role;

create function public.oms_aps_order_eligibility(_order uuid) returns jsonb
language sql stable set search_path=public as $$
  select jsonb_build_object('order_id',o.id,'order_status',o.status,'lines',live.lines,
    'eligible',o.status in ('confirmed','sourced')
      and exists(select from workflow_transitions where entity='sales_order' and enabled and from_status=o.status and to_status='in_production')
      and (o.due_date::text is not distinct from m.payload->>'due_date')
      and jsonb_array_length(live.lines)>0 and live.lines = m.payload->'lines'
      and not exists(select from production_orders where sales_order_id=o.id)
      and not exists(select from integration_messages where entity_id=o.id and system='APS' and direction='inbound' and payload->>'status' in ('in_production','declined')))
  from sales_orders o join integration_messages m on m.entity_id=o.id and m.system='APS'
    and m.direction='outbound' and m.message_type='aps.sales_order'
  cross join lateral (select public.oms_aps_lines(o.id) lines) live
  where o.id=_order;
$$;
revoke all on function public.oms_aps_order_eligibility(uuid) from public,anon,authenticated;
grant execute on function public.oms_aps_order_eligibility(uuid) to service_role;
