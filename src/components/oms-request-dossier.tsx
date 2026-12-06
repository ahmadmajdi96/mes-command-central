import { ValidationReviewTrail } from "@/components/validation-review-trail";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, ArrowUpRight } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusPill } from "@/components/status-pill";
import { ProductImage } from "@/components/product-image";
import { signedUrlFor, type ProductAttachment } from "@/lib/product-attachments";
import { useApproveRequest, useRejectRequest, type ProductRequest } from "@/lib/product-requests-db";
import { supabase } from "@/integrations/supabase/client";
import { friendlyError } from "@/components/form-dialog";

type RecordValue = Record<string, unknown>;
function fields(value: unknown): RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
}
const labels: Record<string,string> = { sku:"SKU", uom:"Unit of measure", lead_time:"Lead time (days)", id:"Product ID", sale_price:"Sale price", type:"Product type" };
const label = (s: string) => labels[s] ?? (s[0]?.toUpperCase() + s.slice(1)).replaceAll("_", " ");
function Value({ value }: { value: unknown }) {
  if (Array.isArray(value)) return <ul className="list-inside list-disc space-y-1">{value.map((v,index)=><li key={index}><Value value={v}/></li>)}</ul>;
  if (value && typeof value === "object") return <dl className="space-y-1">{Object.entries(value).map(([k,v])=><div key={k}><dt className="text-xs text-muted-foreground">{label(k)}</dt><dd><Value value={v}/></dd></div>)}</dl>;
  return <>{value === null || value === undefined || value === "" ? "—" : typeof value === "boolean" ? value ? "Yes" : "No" : String(value)}</>;
}
function DocumentLink({ file }: { file: ProductAttachment }) {
  const link=useQuery({queryKey:["product-document",file.path],queryFn:()=>signedUrlFor(file.path,3600,file.name),staleTime:25*60_000,refetchInterval:30*60_000});
  return <li className="flex min-w-0 items-center gap-2 border-b py-2 text-sm last:border-0"><FileText className="size-4 shrink-0 text-muted-foreground" />
    {link.data ? <a href={link.data} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 text-primary underline"><span className="break-all">{file.name}</span><ArrowUpRight className="size-3 shrink-0"/></a> : <span>{file.name} · {link.isError ? "Unavailable" : "Loading…"}</span>}</li>;
}
export type DossierAction = "approved" | "declined" | "view";
export function OmsRequestDossier({request:r,action,close}:{request:ProductRequest;action:DossierAction;close:()=>void}) {
  const [notes,setNotes]=useState("");
  const [error,setError]=useState("");
  const approve=useApproveRequest(), reject=useRejectRequest();
  const working=approve.isPending || reject.isPending;
  const payload=fields(r.payload);
  const original=fields(payload.product);
  const linked=useQuery({queryKey:["review-linked-product",r.product_id],enabled:!!r.product_id && !r.validation_task,
    queryFn:async()=>{const {data,error}=await supabase.from("products").select("*").eq("id",r.product_id!).maybeSingle();if(error)throw error;return data;}});
  const product={...fields(linked.data),...original};
  const fileList=Array.isArray(product.attachments)?product.attachments:[];
  const files=fileList.filter((v):v is ProductAttachment=>typeof v?.name==="string" && typeof v.path==="string" && !!r.product_id && v.path.startsWith(r.product_id+"/"));
  const photo=files.find(v=>v.purpose==="product_image");
  const documents=files.filter(f=>f!==photo);
  const sections=Object.entries({...fields(product.submitted_by_system),...(payload.reviewer_submission?{[r.target_system]:payload.reviewer_submission}:{})});
  const specs=Object.entries(product).filter(([k,v])=>!["attachments","dossier_version","submitted_by_system","name","sku","description"].includes(k) && v!=null && (!Array.isArray(v)||v.length>0));
  async function submit(){
    setError("");
    if(!notes.trim()){setError("Enter the reason for this decision.");return;}
    try {await (action==="approved"?approve:reject).mutateAsync({id:r.id,notes:notes.trim()});close();}
    catch(e){setError(friendlyError(e));}
  }
  return <Dialog open onOpenChange={open=>{if(!open && !working)close();}}>
    <DialogContent className="grid max-h-[92dvh] w-[min(96vw,68rem)] max-w-none grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0">
      <DialogHeader className="border-b px-5 py-4 text-left sm:px-7">
        <DialogDescription className="flex items-center gap-3"><span className="font-mono">{r.number}</span><span>{r.source_system || "OMS"} → {r.target_system}</span></DialogDescription>
        <DialogTitle className="pr-6 text-xl">{String(product.name || r.title)}</DialogTitle>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto">
        <div className="grid md:grid-cols-[minmax(0,1.7fr)_minmax(16rem,1fr)]">
          <section className="min-w-0 space-y-5 px-5 py-5 sm:px-7">
            <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Product record</h3><span className="font-mono text-sm text-muted-foreground">{String(product.sku || "")}</span></div>
            {photo && <ProductImage file={photo} name={String(product.name || r.title)} />}
            {(product.description || r.description) ? <p className="whitespace-pre-wrap text-sm">{String(product.description || r.description)}</p>:null}
            {linked.isError && <p role="alert" className="text-sm text-destructive">The linked product could not be loaded.</p>}
            <dl className="grid gap-x-5 sm:grid-cols-2">{specs.map(([k,v])=><div key={k} className="min-w-0 border-t py-2.5"><dt className="text-xs text-muted-foreground">{label(k)}</dt><dd className="mt-1 break-words text-sm"><Value value={v}/></dd></div>)}</dl>
            {!!documents.length && <div><h3 className="font-semibold">Supporting files</h3><ul>{documents.map(f=><DocumentLink key={f.path} file={f}/>)}</ul></div>}
          </section>
          <aside className="min-w-0 space-y-5 border-t bg-muted/25 px-5 py-5 sm:px-7 md:border-l md:border-t-0">
            <div><h3 className="mb-2 font-semibold">Request status</h3><StatusPill status={r.status}/></div>
            {r.validation_task && r.product_id && <ValidationReviewTrail productId={r.product_id}/>}
            {!r.validation_task && sections.map(([k,v])=><section key={k} className="border-t pt-3"><h3 className="mb-3 text-sm font-semibold">{k} review</h3><div className="text-sm"><Value value={v}/></div></section>)}
            {Object.entries(payload).filter(([k])=>!["product","reviewer_submission"].includes(k)).map(([k,v])=><div key={k} className="text-sm"><h3 className="mb-1 font-semibold">{label(k)}</h3><Value value={v}/></div>)}
            {action!=="view" && <label className="block border-t pt-4"><span className="text-sm font-semibold">Commercial decision notes</span><textarea rows={5} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Record the commercial basis for this decision" className="mt-2 w-full rounded-md border bg-background p-3 text-sm"/></label>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </aside>
        </div>
      </div>
      <DialogFooter className="border-t bg-card px-5 py-3 sm:px-7">
        <button disabled={working} onClick={close} className="rounded-md border px-4 py-2 text-sm">{action==="view"?"Close":"Cancel"}</button>
        {action!=="view" && <button disabled={working || !notes.trim() || linked.isFetching || linked.isError} onClick={submit} className="rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background disabled:opacity-50">{working?"Saving…":action==="approved"?"Confirm approval":"Confirm decline"}</button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
