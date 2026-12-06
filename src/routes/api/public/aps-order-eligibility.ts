import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { readSignedApsOrder } from "@/lib/aps-order-auth.server";

const check = z.object({order_type:z.enum(["sales_order","production_order"]).optional(), order_id:z.string().uuid(), revision:z.number().int().positive(), sent_at:z.number().int()});
export const Route = createFileRoute("/api/public/aps-order-eligibility")({
  server: {handlers: {POST: async ({request}) => {
    const input = await readSignedApsOrder(request);
    if (input instanceof Response) return input;
    const result = check.safeParse(input.body);
    if (!result.success) return new Response(null,{status:422});
    if (Math.abs(Date.now()-result.data.sent_at)>300000) return new Response(null,{status:401});
    const {supabaseAdmin} = await import("@/integrations/supabase/client.server");
    const {data,error} = await supabaseAdmin.rpc(result.data.order_type === "production_order" ? "oms_aps_production_eligibility" : "oms_aps_order_eligibility",{_order:result.data.order_id});
    if (error) return new Response("Eligibility unavailable",{status:503});
    return data ? Response.json(data) : new Response("Unknown order",{status:404});
  }}},
});
