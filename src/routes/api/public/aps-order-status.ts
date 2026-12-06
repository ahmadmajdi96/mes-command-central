import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { readSignedApsOrder } from "@/lib/aps-order-auth.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const timestamp = z.string().datetime({offset:true});
const receipt = z.object({
  order_type:z.enum(["sales_order","production_order"]).optional(), order_id: z.string().uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  status: z.enum(["received","accepted","scheduled","declined","in_production"]),
  occurred_at: timestamp,
  note: z.string().max(4000).nullish(),
  scheduled_start: timestamp.nullish(),
  scheduled_end: timestamp.nullish(),
  sent_at: z.number().int(),
});

export const Route = createFileRoute("/api/public/aps-order-status")({
  server: {handlers: {POST: async ({request}) => {
    const input = await readSignedApsOrder(request);
    if (input instanceof Response) return input;
    const parsed = receipt.safeParse(input.body);
    if (!parsed.success) return new Response("Invalid APS status", {status:422});
    const {sent_at, ...event} = parsed.data;
    if (Math.abs(Date.now()-sent_at) > 300000) return new Response("Expired signature", {status:401});
    const {data,error} = await supabaseAdmin.rpc("oms_record_aps_order_status", {_event:event});
    if (error) return new Response("Unable to store APS status", {status:503});
    if (!data) return new Response("Unknown order or conflicting revision", {status:409});
    return Response.json({order_type:event.order_type, order_id:event.order_id, revision:event.revision});
  }}},
});
