ALTER TABLE public.products ADD COLUMN validation_required boolean NOT NULL DEFAULT false;
-- Existing products keep their eligibility. New callers must make the choice explicitly.
ALTER TABLE public.products ALTER COLUMN validation_required DROP DEFAULT;
ALTER TABLE public.product_requests ADD COLUMN validation_task text CHECK (validation_task IN ('queued','in_progress','done'));
CREATE UNIQUE INDEX validation_peer_once ON public.product_requests(product_id,target_system) WHERE validation_task IS NOT NULL;

CREATE FUNCTION public.oms_queue_product_reviews() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE peer text; request_id uuid; snapshot jsonb;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.validation_required IS DISTINCT FROM OLD.validation_required THEN RAISE EXCEPTION 'The validation choice is fixed at product creation'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.validation_required THEN
    snapshot := jsonb_build_object('id',NEW.id,'sku',NEW.sku,'name',NEW.name,'description',NEW.description,'specifications',NEW.specifications,'acceptance_criteria',NEW.acceptance_criteria);
    FOREACH peer IN ARRAY ARRAY['PLMS','RMS','QMS'] LOOP
      INSERT INTO product_requests(kind,direction,target_system,source_system,title,product_id,payload,validation_task,delivery_status,requester_id)
      VALUES('new_product','outbound',peer,'OMS','Validate '||NEW.sku||' · '||NEW.name,NEW.id,jsonb_build_object('product',snapshot),'queued','queued',auth.uid())
      RETURNING id INTO request_id;
      INSERT INTO integration_messages(message_id,system,direction,message_type,entity_table,entity_id,payload,next_retry_at)
      VALUES(request_id::text,peer,'outbound','product.validation','product_requests',request_id,snapshot,now());
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER oms_validation_insert AFTER INSERT ON public.products FOR EACH ROW EXECUTE FUNCTION public.oms_queue_product_reviews();
CREATE TRIGGER oms_validation_mode BEFORE UPDATE OF validation_required ON public.products FOR EACH ROW EXECUTE FUNCTION public.oms_queue_product_reviews();

-- Restrictive policies also apply when a permissive legacy policy grants UPDATE.
CREATE POLICY validation_request_insert ON public.product_requests AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(validation_task IS NULL);
CREATE POLICY validation_request_update ON public.product_requests AS RESTRICTIVE FOR UPDATE TO authenticated USING(validation_task IS NULL) WITH CHECK(validation_task IS NULL);
CREATE POLICY validation_request_delete ON public.product_requests AS RESTRICTIVE FOR DELETE TO authenticated USING(validation_task IS NULL);
CREATE POLICY validation_message_update ON public.integration_messages AS RESTRICTIVE FOR UPDATE TO authenticated USING(message_type <> 'product.validation') WITH CHECK(message_type <> 'product.validation');

CREATE FUNCTION public.oms_record_review(_id uuid, _peer text, _decision text, _reviewer uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r product_requests; next_task text; next_status public.request_status;
BEGIN
  SELECT * INTO STRICT r FROM product_requests WHERE id=_id AND target_system=_peer AND validation_task IS NOT NULL FOR UPDATE;
  IF _decision IS NOT NULL AND (_decision NOT IN ('approved','declined') OR _reviewer IS NULL) THEN RAISE EXCEPTION 'Invalid peer decision'; END IF;
  IF r.validation_task='done' THEN RETURN; END IF;
  next_task := CASE WHEN _decision IS NULL THEN 'in_progress' ELSE 'done' END;
  next_status := CASE _decision WHEN 'approved' THEN 'approved' WHEN 'declined' THEN 'rejected' ELSE 'in_review' END;
  IF r.validation_task<>next_task OR r.delivery_status IS DISTINCT FROM 'delivered' THEN
    UPDATE product_requests SET validation_task=next_task,status=next_status,delivery_status='delivered',delivery_error=NULL WHERE id=_id;
  END IF;
  IF r.validation_task<>next_task THEN
    INSERT INTO request_events(request_id,event_type,from_status,to_status,notes,payload)
    VALUES(_id,'product.validation',r.status::text,next_status::text,_peer||' · '||replace(next_task,'_',' '),jsonb_build_object('reviewer_id',_reviewer,'decision',_decision));
  END IF;
  UPDATE integration_messages SET status=CASE WHEN next_task='done' THEN 'sent' ELSE 'pending' END,
    next_retry_at=CASE WHEN next_task<>'done' THEN now()+interval '5 minutes' END,
    processed_at=now(),attempts=attempts+1,error=NULL,response=jsonb_build_object('task',next_task,'decision',_decision)
    WHERE message_id=_id::text AND system=_peer AND direction='outbound' AND message_type='product.validation';
END $$;
REVOKE ALL ON FUNCTION public.oms_record_review(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.oms_record_review(uuid,text,text,uuid) TO service_role;

-- Enrich the native notification in place so that each transition rings the bell once.
CREATE FUNCTION public.oms_validation_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.entity_table='product_requests' AND NEW.payload->>'validation_task' IS NOT NULL THEN
    NEW.action := 'product validation';
    NEW.summary := concat(NEW.payload->>'target_system',' · ',NEW.payload->>'title',' · ',replace(NEW.payload->>'validation_task','_',' '),
      CASE WHEN NEW.payload->>'delivery_status'='failed' THEN ' · delivery failed, retry scheduled' END,
      CASE NEW.payload->>'status' WHEN 'approved' THEN ' · approved' WHEN 'rejected' THEN ' · declined' END);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER oms_validation_notice BEFORE INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.oms_validation_notice();

CREATE FUNCTION public.oms_check_product(_product uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE product_sku text; outstanding text;
BEGIN
  SELECT sku INTO product_sku FROM products WHERE id=_product AND validation_required;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT string_agg(peer||' ('||coalesce(r.status::text,'missing')||')',', ' ORDER BY peer) INTO outstanding
  FROM unnest(ARRAY['PLMS','RMS','QMS']) peers(peer)
  LEFT JOIN product_requests r ON r.product_id=_product AND r.target_system=peer AND r.validation_task IS NOT NULL
  WHERE (r.validation_task='done' AND r.status='approved') IS NOT TRUE;
  IF outstanding IS NOT NULL THEN RAISE EXCEPTION 'Cannot issue order for %: validation required from %',product_sku,outstanding; END IF;
END $$;
CREATE FUNCTION public.oms_check_order_reviews() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE state text; line record;
BEGIN
  IF TG_TABLE_NAME='sales_order_lines' THEN
    SELECT status INTO state FROM sales_orders WHERE id=NEW.order_id FOR UPDATE;
    IF state NOT IN ('draft','cancelled') THEN PERFORM oms_check_product(NEW.product_id); END IF;
  ELSIF NEW.status NOT IN ('draft','cancelled') THEN
    FOR line IN SELECT DISTINCT product_id FROM sales_order_lines WHERE order_id=NEW.id LOOP PERFORM oms_check_product(line.product_id); END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER oms_line_validation BEFORE INSERT OR UPDATE OF product_id,order_id ON public.sales_order_lines FOR EACH ROW EXECUTE FUNCTION public.oms_check_order_reviews();
CREATE TRIGGER oms_order_validation BEFORE UPDATE OF status ON public.sales_orders FOR EACH ROW EXECUTE FUNCTION public.oms_check_order_reviews();

CREATE FUNCTION public.oms_create_order(_header jsonb,_lines jsonb) RETURNS public.sales_orders LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE o sales_orders; requested text := coalesce(_header->>'status','draft');
BEGIN
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR coalesce(jsonb_array_length(_lines),0)=0 THEN RAISE EXCEPTION 'At least one product line is required'; END IF;
  INSERT INTO sales_orders(customer_id,status,order_date,due_date,total,currency,notes,channel)
  VALUES((_header->>'customer_id')::uuid,requested,coalesce((_header->>'order_date')::date,current_date),(_header->>'due_date')::date,
  (_header->>'total')::numeric,coalesce(_header->>'currency','USD'),_header->>'notes',coalesce(_header->>'channel','direct')) RETURNING * INTO o;
  INSERT INTO sales_order_lines(order_id,product_id,qty,unit_price,due_date)
  SELECT o.id,l.product_id,l.qty,l.unit_price,l.due_date FROM jsonb_to_recordset(_lines) AS l(product_id uuid,qty numeric,unit_price numeric,due_date date);
  RETURN o;
END $$;
REVOKE ALL ON FUNCTION public.oms_create_order(jsonb,jsonb),public.oms_check_product(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.oms_create_order(jsonb,jsonb) TO authenticated,service_role;
GRANT USAGE ON SEQUENCE public.sales_order_number_seq TO authenticated;

CREATE FUNCTION public.oms_validation_delivery_failed(_id uuid,_peer text,_attempts integer,_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r product_requests;
BEGIN
  SELECT * INTO r FROM product_requests WHERE id=_id AND target_system=_peer AND validation_task IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR r.validation_task='done' THEN RETURN; END IF;
  UPDATE integration_messages SET status='failed',attempts=attempts+1,error=left(_reason,250),
    next_retry_at=now()+least(30,power(2,least(5,attempts))::int)*interval '1 minute'
    WHERE message_id=_id::text AND system=_peer AND message_type='product.validation' AND direction='outbound' AND attempts=_attempts AND status<>'sent';
  IF FOUND AND r.delivery_status IS DISTINCT FROM 'failed' THEN
    UPDATE product_requests SET delivery_status='failed',delivery_error=left(_reason,250) WHERE id=_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.oms_validation_delivery_failed(uuid,text,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.oms_validation_delivery_failed(uuid,text,integer,text) TO service_role;

CREATE FUNCTION public.oms_reorder_return(_return_id uuid) RETURNS public.sales_orders
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE ret returns; original sales_orders; replacement sales_orders; lines jsonb;
BEGIN
  SELECT * INTO STRICT ret FROM returns WHERE id=_return_id FOR UPDATE;
  IF ret.reorder_order_id IS NOT NULL THEN
    SELECT * INTO STRICT replacement FROM sales_orders WHERE id=ret.reorder_order_id;
    RETURN replacement;
  END IF;
  SELECT * INTO STRICT original FROM sales_orders WHERE id=ret.order_id;
  SELECT jsonb_agg(jsonb_build_object('product_id',product_id,'qty',qty,'unit_price',unit_price)) INTO lines FROM sales_order_lines WHERE order_id=original.id;
  replacement := oms_create_order(jsonb_build_object('customer_id',original.customer_id,'currency',original.currency,'status','draft','notes','Re-order from return','total',original.total),lines);
  UPDATE returns SET reorder_order_id=replacement.id,status='closed' WHERE id=_return_id;
  RETURN replacement;
END $$;
REVOKE ALL ON FUNCTION public.oms_reorder_return(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.oms_reorder_return(uuid) TO authenticated,service_role;
