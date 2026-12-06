CREATE OR REPLACE FUNCTION public.oms_queue_product_reviews() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE peer text; request_id uuid; snapshot jsonb;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.validation_required IS DISTINCT FROM OLD.validation_required THEN RAISE EXCEPTION 'The validation choice is fixed at product creation'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.validation_required THEN
    snapshot := jsonb_build_object('dossier_version', 1, 'id',NEW.id,'sku',NEW.sku,'name',NEW.name,
      'description',NEW.description,'uom',NEW.uom,'type',NEW.type,'standard_cost',NEW.standard_cost,
      'sale_price',NEW.sale_price,'lead_time',NEW.lead_time,'batching_limit',NEW.batching_limit,
      'reorder_point',NEW.reorder_point,'created_at',NEW.created_at,'specifications',NEW.specifications,
      'acceptance_criteria',NEW.acceptance_criteria,'attachments',coalesce(NEW.attachments,'[]'::jsonb),
      'submitted_by_system','{}'::jsonb);
    FOREACH peer IN ARRAY ARRAY['PLMS','RMS','QMS'] LOOP
      INSERT INTO product_requests(kind,direction,target_system,source_system,title,product_id,payload,validation_task,delivery_status,requester_id)
      VALUES('new_product','outbound',peer,'OMS','Validate '||NEW.sku||' · '||NEW.name,NEW.id,jsonb_build_object('product',snapshot),'queued','queued',auth.uid())
      RETURNING id INTO request_id;
      IF peer = 'PLMS' THEN
        INSERT INTO integration_messages(message_id,system,direction,message_type,entity_table,entity_id,payload,next_retry_at)
      VALUES(request_id::text,peer,'outbound','product.validation','product_requests',request_id,snapshot,now());
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END $$;

-- Review receipts and the handoff they unlock commit together. Only new
-- dossiers are sequenced; requests already delivered in parallel stay valid.
CREATE FUNCTION public.oms_record_dossier_receipt(_id uuid,_peer text,_decision text,_reviewer uuid,_submission jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.product_requests; next_task text; next_status public.request_status; successor public.product_requests; dossier jsonb; next_peer text;
BEGIN
  SELECT * INTO STRICT r FROM public.product_requests
    WHERE id=_id AND target_system=_peer AND validation_task IS NOT NULL FOR UPDATE;
  IF r.validation_task='done' THEN RETURN; END IF;
  dossier := r.payload->'product';
  IF dossier->>'dossier_version'='1' AND _decision IS NOT NULL AND
      (jsonb_typeof(_submission) IS DISTINCT FROM 'object' OR _submission='{}'::jsonb) THEN
    RAISE EXCEPTION 'Missing completed review form';
  END IF;
  IF _decision IS NOT NULL AND (_decision NOT IN ('approved','declined') OR _reviewer IS NULL) THEN
    RAISE EXCEPTION 'Invalid peer decision';
  END IF;
  IF NOT EXISTS (SELECT FROM public.integration_messages WHERE entity_id=_id AND system=_peer AND message_type='product.validation') THEN
    RAISE EXCEPTION 'The preceding review is incomplete';
  END IF;
  next_task := CASE WHEN _decision IS NULL THEN 'in_progress' ELSE 'done' END;
  next_status := CASE _decision WHEN 'approved' THEN 'approved' WHEN 'declined' THEN 'rejected' ELSE 'in_review' END;
  IF r.validation_task<>next_task OR r.delivery_status IS DISTINCT FROM 'delivered' THEN
    UPDATE public.product_requests SET validation_task=next_task,status=next_status,delivery_status='delivered',delivery_error=NULL,
      payload=CASE WHEN _submission IS NOT NULL AND _decision IS NOT NULL THEN r.payload||jsonb_build_object('reviewer_submission',_submission) ELSE r.payload END WHERE id=_id;
  END IF;
  IF r.validation_task<>next_task THEN
    INSERT INTO public.request_events(request_id,event_type,from_status,to_status,notes,payload)
    VALUES(_id,'product.validation',r.status::text,next_status::text,_peer||' · '||replace(next_task,'_',' '),jsonb_build_object('reviewer_id',_reviewer,'decision',_decision));
  END IF;
  UPDATE public.integration_messages SET status=CASE WHEN next_task='done' THEN 'sent' ELSE 'pending' END,
    next_retry_at=CASE WHEN next_task<>'done' THEN now()+interval '5 minutes' END,
    processed_at=now(),attempts=attempts+1,error=NULL,response=jsonb_build_object('task',next_task,'decision',_decision)
    WHERE message_id=_id::text AND system=_peer AND direction='outbound' AND message_type='product.validation';
  IF _decision IS NULL THEN RETURN; END IF;
  IF _decision<>'approved' OR dossier->>'dossier_version' IS DISTINCT FROM '1' OR _peer='QMS' THEN RETURN; END IF;
  next_peer := CASE _peer WHEN 'PLMS' THEN 'RMS' WHEN 'RMS' THEN 'QMS' END;
  SELECT * INTO STRICT successor FROM public.product_requests
    WHERE product_id=r.product_id AND target_system=next_peer AND validation_task='queued' FOR UPDATE;
  dossier := jsonb_set(dossier,ARRAY['submitted_by_system',_peer],_submission);
  UPDATE public.product_requests SET payload=jsonb_set(payload,'{product}',dossier) WHERE id=successor.id;
  INSERT INTO public.integration_messages(message_id,system,direction,message_type,entity_table,entity_id,payload,next_retry_at)
    VALUES(successor.id::text,next_peer,'outbound','product.validation','product_requests',successor.id,dossier,now());
END $$;
REVOKE ALL ON FUNCTION public.oms_record_dossier_receipt(uuid,text,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.oms_record_dossier_receipt(uuid,text,text,uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.oms_record_review(_id uuid,_peer text,_decision text,_reviewer uuid) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT public.oms_record_dossier_receipt(_id,_peer,_decision,_reviewer,NULL);
$$;
