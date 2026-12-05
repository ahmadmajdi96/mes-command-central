import { useRecordFilters } from "@/components/record-filters";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PageHeader, DataTable } from "@/components/page-shell";
import { CSVExportButton } from "@/components/csv-export-button";
import { AnalyticsCards } from "@/components/analytics-cards";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/audit")({
  head: () => ({ meta: [
    { title: "Audit Log · MANUQUBE OMS" },
    { name: "description", content: "Review OMS activity and change history across operational records." },
    { property: "og:title", content: "Audit Log · MANUQUBE OMS" },
    { property: "og:description", content: "Review OMS activity and change history across operational records." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: AuditPage,
});

type AuditRow = { id: string; at: string; user_id: string | null; action: string; entity: string; detail: string | null };

const entityType = (action: string) => {
  const kind = action.split(".")[0] ?? "other";
  return kind.replace("_", " ");
};

function AuditPage() {
  const qc = useQueryClient();
  const { data: audit = [], isLoading } = useQuery({
    queryKey: ["audit_log"],
    queryFn: async (): Promise<AuditRow[]> => {
      const { data, error } = await supabase.from("audit_log").select("*").order("at", { ascending: false }).limit(2000);
      if (error) throw error;
      return (data ?? []) as AuditRow[];
    },
  });

  useEffect(() => {
    const ch = supabase.channel(`rt-audit_log-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "audit_log" }, () => {
        qc.invalidateQueries({ queryKey: ["audit_log"] });
      }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [qc]);

  const [ent, setEnt] = useState("all");
  const entities = useMemo(() => ["all", ...Array.from(new Set(audit.map((a) => entityType(a.action)))).sort()], [audit]);
  const register = useRecordFilters(audit.filter(r => ent === "all" || entityType(r.action) === ent), { name:"events",facetLabel:"Action",facet:r=>r.action });
  const filtered = register.rows;

  const analytics = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const todayCount = audit.filter((a) => a.at.slice(0, 10) === today).length;
    return [
      { label: "Total events", value: audit.length, accent: "primary" as const },
      { label: "Today", value: todayCount, accent: "info" as const },
      { label: "Distinct actions", value: new Set(audit.map((a) => a.action)).size, accent: "accent" as const },
      { label: "Distinct users", value: new Set(audit.map((a) => a.user_id).filter(Boolean)).size, accent: "success" as const },
    ];
  }, [audit]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Log"
        subtitle={isLoading ? "Loading…" : `${filtered.length} of ${audit.length} events · immutable`}
        actions={
          <CSVExportButton
            filename="audit-log"
            rows={filtered}
            columns={[
              { key: "id", label: "ID" },
              { key: "at", label: "Timestamp" },
              { key: "user_id", label: "User" },
              { key: "action", label: "Action" },
              { key: "entity", label: "Entity" },
              { key: "detail", label: "Detail" },
            ]}
          />
        }
      />

      <AnalyticsCards cards={analytics} />

      <label className="block text-xs font-medium">Entity type
        <select value={ent} onChange={e => setEnt(e.target.value)} className="ml-2 rounded-lg border bg-card px-2 py-1.5">
          {entities.map(x => <option key={x}>{x}</option>)}</select>
      </label>
      {register.toolbar}
      <DataTable<AuditRow> externalFilters filterKey={register.filterKey}
        rows={filtered}
        defaultSort={{ key: "at", dir: "desc" }}
        columns={[
          { key: "at", label: "When", sortAccessor: (a) => a.at, render: (a) => <span className="font-mono text-[11px] text-muted-foreground">{new Date(a.at).toLocaleString()}</span> },
          { key: "user", label: "User", sortAccessor: (a) => a.user_id ?? "", render: (a) => <span className="font-mono text-xs">{a.user_id ? a.user_id.slice(0, 8) : "—"}</span> },
          { key: "action", label: "Action", sortAccessor: (a) => a.action, render: (a) => <span className="text-xs font-medium">{a.action}</span> },
          { key: "entityType", label: "Type", sortAccessor: (a) => entityType(a.action), render: (a) => <span className="rounded-full border border-border/60 bg-card/60 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{entityType(a.action)}</span> },
          { key: "entity", label: "Entity", sortAccessor: (a) => a.entity, render: (a) => <span className="font-mono text-[11px] text-muted-foreground">{a.entity.slice(0, 12)}</span> },
          { key: "detail", label: "Detail", render: (a) => <span className="text-xs text-muted-foreground">{a.detail}</span> },
        ]}
        empty={isLoading ? "Loading…" : "No audit events match your filters"}
      />
    </div>
  );
}
