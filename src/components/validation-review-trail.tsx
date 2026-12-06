import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, Clock, CircleDot } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

const stages = ["PLMS", "RMS", "QMS"] as const;
export function ValidationReviewTrail({ productId }: { productId: string }) {
  const result = useQuery({
    queryKey:["validation-review-trail",productId], refetchInterval:30_000,
    queryFn:async()=>{
      const {data,error}=await supabase.from("product_requests").select("target_system,status,validation_task,payload,delivery_status,delivery_error")
        .eq("product_id",productId).not("validation_task","is",null);
      if(error) throw error;
      return data;
    },
  });
  if(result.isPending)return <p role="status" className="text-sm text-muted-foreground">Loading reviews…</p>;
  if(result.isError)return <p role="alert" className="text-sm text-destructive">Could not load review history.</p>;
  return <ol aria-label="Product validation stages" className="divide-y border-y">
    {stages.map((stage,index)=>{
      const r=result.data.find(entry=>entry.target_system===stage);
      if(!r)return null;
      const payload=r.payload as {product?:{dossier_version?:number};reviewer_submission?:Record<string,string>}|null;
      const sequential=payload?.product?.dossier_version===1;
      const declined=stages.slice(0,index).find(peer=>result.data.some(entry=>entry.target_system===peer && entry.status==="rejected"));
      const waiting=stages.slice(0,index).find(peer=>!result.data.some(entry=>entry.target_system===peer && entry.status==="approved"));
      let state=r.validation_task?.replaceAll("_"," ") || r.status;
      if(r.status==="approved" || r.status==="rejected")state=r.status==="approved"?"Approved":"Declined";
      else if(r.delivery_status==="failed")state="Delivery failed";
      else if(sequential && r.validation_task==="queued" && declined)state="Blocked · "+declined+" declined";
      else if(sequential && r.validation_task==="queued" && waiting)state="Awaiting "+waiting+" approval";
      const Icon=r.status==="approved"?CircleCheck:r.status==="rejected"?CircleX:r.validation_task==="in_progress"?CircleDot:Clock;
      return <li key={stage} className="py-3"><div className="flex flex-wrap items-center gap-x-3 gap-y-1"><Icon aria-hidden className="size-4 text-muted-foreground"/><strong className="text-sm">{stage}</strong><span className="ml-auto text-xs capitalize">{state}</span></div>
        {r.delivery_error && <p className="mt-2 text-xs text-destructive">{r.delivery_error}</p>}
        {payload?.reviewer_submission && <dl className="mt-2 grid gap-2 pl-7">{Object.entries(payload.reviewer_submission).map(([k,v])=><div key={k}><dt className="text-xs capitalize text-muted-foreground">{k.replace(/([a-z])([A-Z])/g,"$1 $2").replaceAll("_"," ")}</dt><dd className="break-words text-sm">{String(v)}</dd></div>)}</dl>}
      </li>;
    })}
  </ol>;
}
