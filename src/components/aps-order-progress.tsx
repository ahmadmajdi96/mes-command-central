import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Panel } from "./page-shell";
import { StatusPill } from "./status-pill";

interface PlanningEvent {
  revision: number;
  status: string;
  occurred_at: string;
  note?: string;
  scheduled_start?: string;
  scheduled_end?: string;
}

export function ApsOrderProgress({orderId, kind="sales_order"}: {orderId:string; kind?:"sales_order"|"production_order"}) {
  const query = useQuery({
    queryKey:["aps-order-progress",kind,orderId], refetchInterval:15000,
    queryFn: async () => {
      const {data,error} = await supabase.from("integration_messages").select("direction,status,error,payload")
        .eq("entity_table",kind+"s").eq("entity_id",orderId).eq("system","APS")
        .in("message_type",["aps."+kind,"aps.planning_status"]).order("created_at",{ascending:false});
      if (error) throw error;
      const outbound = data.find(r=>r.direction==="outbound");
      const events = data.filter(r=>r.direction==="inbound").map(r=>r.payload as unknown as PlanningEvent)
        .sort((a,b)=>b.revision-a.revision);
      return {outbound,events};
    }
  });
  if (query.isPending || (!query.isError && !query.data?.outbound)) return null;
  const events = query.data?.events ?? [];
  const delivery = query.data?.outbound;
  const status = events[0]?.status ?? (delivery?.status === "sent" ? "received" : delivery?.status ?? "pending");
  return <Panel>
    <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">APS planning</h3>
      {!query.isError && <StatusPill status={status}/>}</div>
    {query.isError ? <p role="alert" className="mt-2 text-sm">Could not load APS planning history.</p> :
      <>{delivery?.error && <p className="mt-2 text-sm text-destructive">{delivery.error}</p>}
      <ol className="divide-y divide-border/60">{events.map(event=><li key={event.revision} className="flex flex-wrap items-baseline gap-x-3 py-2 text-sm">
        <strong className="capitalize">{event.status.replaceAll("_"," ")}</strong>
        <time dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString()}</time>
        {event.scheduled_start && event.scheduled_end && <span>Scheduled {new Date(event.scheduled_start).toLocaleString()} – {new Date(event.scheduled_end).toLocaleString()}</span>}
        {event.note && <span>{event.note}</span>}
      </li>)}</ol></>}
  </Panel>;
}
