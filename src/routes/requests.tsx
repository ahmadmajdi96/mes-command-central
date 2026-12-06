import { OmsRequestDossier, type DossierAction } from "@/components/oms-request-dossier";
import { groupRegistrationRequests } from "@/lib/request-register";
import { useOperationAccess } from "@/lib/permissions";
import { CreatedTime, useRecordFilters } from "@/components/record-filters";
import { createFileRoute, Link, Outlet, useMatch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Send, Inbox, RefreshCw, ArrowUpRight } from "lucide-react";
import { PageHeader, DataTable } from "@/components/page-shell";
import { CSVExportButton } from "@/components/csv-export-button";
import { AnalyticsCards } from "@/components/analytics-cards";
import { StatusPill } from "@/components/status-pill";
import { toast } from "sonner";
import {
  useProductRequests,
  useStartRequestReview,
  deliverRequestToQc,
  type ProductRequest,
  type RequestDirection,
} from "@/lib/product-requests-db";

import { supabase } from "@/integrations/supabase/client";
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

export const Route = createFileRoute("/requests")({
  head: () => ({ meta: [
    { title: "Requests · MANUQUBE OMS" },
    { name: "description", content: "Track registered EMS, RMS and MES requests and their review outcomes." },
    { property: "og:title", content: "Requests · MANUQUBE OMS" },
    { property: "og:description", content: "Track registered EMS, RMS and MES requests and their review outcomes." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: RequestsLayout,
});


function RequestsLayout() {
  const detail = useMatch({ from: "/requests/$id", shouldThrow: false });
  return detail ? <Outlet/> : <RequestsPage/>;
}
function RequestsPage() {
  const [dir, setDir] = useState<RequestDirection | "all">("all");
  const { data, isLoading, refetch } = useProductRequests();
  const rows = useMemo(() => groupRegistrationRequests(data ?? []), [data]);
  const [dossier, setDossier] = useState<{request:ProductRequest;action:DossierAction} | null>(null);

  const start = useStartRequestReview();
  const access = useOperationAccess("requests");
  const saving = start.isPending;

  const qc = useQueryClient();

  useEffect(() => {
    const ch = supabase
      .channel(`rt-product_requests-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "product_requests" }, () => {
        qc.invalidateQueries({ queryKey: ["product_requests"] });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [qc]);

  const register = useRecordFilters(rows.filter(r => dir === "all" || r.direction === dir), { name:"requests",  });
  const filtered = register.rows;

  const counts = useMemo(() => ({
    outbound: rows.filter((r) => r.direction === "outbound").length,
    inbound: rows.filter((r) => r.direction === "inbound").length,
  }), [rows]);

  const analytics = useMemo(() => [
    { label: "In review", value: rows.filter(r => r.status === "in_review").length, accent: "info" as const },
    { label: "Pending", value: rows.filter((r) => r.status === "pending").length, accent: "warning" as const },
    { label: "Delivered", value: rows.filter((r) => r.delivery_status === "delivered").length, accent: "success" as const },
    { label: "Failed", value: rows.filter((r) => r.delivery_status === "failed" || r.status === "failed").length, accent: "destructive" as const },
  ], [rows, counts]);

  const retry = async (r: ProductRequest) => {
    toast.info(`Retrying delivery of ${r.number}…`);
    const res = await deliverRequestToQc(r.id, r.payload);
    if (res.ok) toast.success(`Delivered ${r.number}`);
    else toast.error(`Failed: ${"error" in res ? res.error : "unknown"}`);
    refetch();
  };

  function requestLink(r: ProductRequest, className: string, children: React.ReactNode) {
    if ("stageNumbers" in r) {
      return <button type="button" className={className + " text-left"} onClick={() => setDossier({request:r,action:"view"})}>{children}</button>;
    }
    return <Link to="/requests/$id" params={{id:r.id}} className={className}>{children}</Link>;
  }

  const actions = (r: ProductRequest) => (
            <div className="flex flex-wrap items-center gap-2 lg:justify-end">
            <button onClick={() => setDossier({request:r,action:"view"})} className="min-h-8 rounded-md border border-border bg-card px-2.5 text-xs font-medium hover:bg-muted">View dossier</button>
              {r.product_id && (
                <Link to="/products/$productId" params={{ productId: r.product_id }}
                  className="rounded-md border border-border/60 px-2 py-1.5 text-xs hover:text-primary hover:border-primary/40 inline-flex items-center gap-1">
                  <ArrowUpRight className="h-3 w-3" /> Product
                </Link>
              )}
              {r.direction === "outbound" && !r.validation_task && r.delivery_status !== "delivered" && (
                <button onClick={() => retry(r)}
                  className="rounded-md border border-border/60 px-2 py-1.5 text-xs hover:text-primary hover:border-primary/40 inline-flex items-center gap-1">
                  <RefreshCw className="h-3 w-3" /> Retry
                </button>
              )}
              {access.update && r.direction === "inbound" && !r.validation_task && ["pending","in_review"].includes(r.status) && (
                <>
                  {r.status === "pending" && <button disabled={saving} className="rounded-md border border-border px-2 py-1.5 text-xs" onClick={() => start.mutate(r.id)}>Start review</button>}
                  <button disabled={saving} onClick={() => setDossier({request:r,action:"approved"})}
                    className="rounded-md border border-success/40 bg-success/10 px-2 py-1.5 text-xs text-success">Approve</button>
                  <button disabled={saving} onClick={() => setDossier({request:r,action:"declined"})}
                    className="rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">Decline</button>
                </>
              )}
            </div>
  );

  return (
    <div className="space-y-5">
      {dossier && <OmsRequestDossier request={dossier.request} action={dossier.action} close={()=>setDossier(null)}/>}
      <PageHeader
        title="Requests"
        subtitle={isLoading ? "Loading…" : `${filtered.length} of ${rows.length} · ${counts.outbound} outbound · ${counts.inbound} inbound`}
        actions={
          <CSVExportButton
            filename="product-requests" rows={filtered}
            columns={[
              { key: "number", label: "Number" },
              { key: "direction", label: "Direction" },
              { key: "kind", label: "Kind" },
              { key: "title", label: "Title" },
              { key: "target_system", label: "Target" },
              { key: "source_system", label: "Source" },
              { key: "status", label: "Status" },
              { key: "delivery_status", label: "Delivery" },
              { key: "created_at", label: "Created" },
            ]}
          />
        }
      />

      <AnalyticsCards cards={analytics} />
      <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2" aria-label="Request direction">
        {(["all", "outbound", "inbound"] as const).map((d) => (
          <button key={d} onClick={() => setDir(d)} aria-pressed={dir === d}
            className={`flex min-h-9 items-center gap-2 rounded-md px-3 text-sm font-medium capitalize ${
              dir === d ? "bg-primary/15 text-primary border border-primary/30" : "border border-border/60 text-muted-foreground hover:text-foreground"
            }`}>
            {d === "outbound" ? <Send className="h-3.5 w-3.5" /> : d === "inbound" ? <Inbox className="h-3.5 w-3.5" /> : null}
            {d} <span className="font-mono text-xs tabular-nums">{d === "all" ? rows.length : counts[d]}</span>
          </button>
        ))}
      </div>

      {register.toolbar}

      <DataTable<ProductRequest> externalFilters filterKey={dir + register.filterKey}
        rows={filtered}
        defaultSort={{ key: "created", dir: "desc" }}
        empty={isLoading ? "Loading…" : rows.length ? "No matching requests" : "No requests yet"}
        mobileRow={r => <article className="space-y-2.5 px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            {requestLink(r, "min-w-0 hover:underline", <>
              <span className="block font-mono text-xs text-primary">{r.number}</span>
              <span className="mt-0.5 block break-words text-sm font-semibold">{r.title}</span>
            </>)}
            <StatusPill status={r.status} />
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="capitalize">{r.direction} · {r.source_system ? r.source_system + " → " : ""}{r.target_system}</span>
            {r.validation_task && <span className="capitalize">{r.validation_task.replace("_"," ")}</span>}
            <CreatedTime row={r} />
          </div>
          {actions(r)}
        </article>}
        columns={[
          { key: "number", label: "Request", sortAccessor: (r) => r.number, render: (r) => (
            requestLink(r, "group block min-w-40 max-w-sm", <>
              <span className="block font-mono text-xs text-primary">{r.number}</span>
              <span className="mt-0.5 block text-sm font-medium leading-snug group-hover:underline">{r.title}</span>
              {r.description && <span className="mt-1 block text-xs text-muted-foreground">{r.description}</span>}
            </>)
          )},
          { key: "direction", label: "Direction", sortAccessor: (r) => r.direction, render: (r) => (
            <span className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card/60 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
              {r.direction === "outbound" ? <Send className="h-3 w-3" /> : <Inbox className="h-3 w-3" />}
              {r.direction}
            </span>
          )},
          { key: "target", label: "Target / Source", render: (r) => (
            <div className="flex flex-col text-xs">
              <span className="text-foreground">{r.target_system}</span>
              {r.source_system && <span className="text-muted-foreground">from {r.source_system}</span>}
            </div>
          )},
          { key: "status", label: "Status", sortAccessor: (r) => r.status, render: (r) => <StatusPill status={r.status} /> },
          { key: "task", label: "Validation task", render: r => r.validation_task?.replaceAll("_"," ") ?? "—" },
          { key: "created", label: "Created", align: "right", sortAccessor: (r) => r.created_at, render: (r) => (
            <span className="font-mono text-[11px] text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span>
          )},
          { key: "actions", label: "", align: "right", render: (r) => (
            actions(r)
          )},
        ]}
      />
    </div>
  );
}
