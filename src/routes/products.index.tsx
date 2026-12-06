import { useRecordFilters } from "@/components/record-filters";
import { useInventoryLevels } from "@/lib/inventory-db";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Plus, Package } from "lucide-react";
import { PageHeader, DataTable } from "@/components/page-shell";
import { CSVExportButton } from "@/components/csv-export-button";
import { AnalyticsCards } from "@/components/analytics-cards";
import { NewProductDialog } from "@/components/new-product-dialog";
import { toast } from "sonner";
import { useProducts, useCreateProduct, useRealtimeInvalidate, productsKey, type Product } from "@/lib/oms-db";

import { uploadProductFiles } from "@/lib/product-attachments";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/products/")({
  head: () => ({ meta: [
    { title: "Products · MANUQUBE OMS" },
    { name: "description", content: "Manage the OMS product catalog, sale prices, batching limits and reorder points." },
    { property: "og:title", content: "Products · MANUQUBE OMS" },
    { property: "og:description", content: "Manage the OMS product catalog, sale prices, batching limits and reorder points." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: ProductsList,
});

function ProductsList() {
  const [openNew, setOpenNew] = useState(false);
  useRealtimeInvalidate("products", [productsKey]);

  const { data: products = [], isLoading } = useProducts();
  const { data: txns = [] } = useInventoryLevels();
  const createProduct = useCreateProduct();


  const onHandOf = (id: string) => txns.filter((t) => t.product_id === id).reduce((s, t) => s + Number(t.on_hand), 0);

  const register = useRecordFilters(products, { name:"products", facetLabel:"Type", facet:p => p.type });
  const filtered = register.rows;

  const analytics = useMemo(() => {
    const finished = products.filter((p) => p.type === "finished").length;
    const semi = products.filter((p) => p.type === "semi").length;
    const raw = products.filter((p) => p.type === "raw").length;
    const stock = products.reduce((s, p) => s + onHandOf(p.id), 0);
    const invValue = products.reduce((s, p) => s + onHandOf(p.id) * Number(p.standard_cost ?? 0), 0);
    const avgLead = products.length ? Math.round(products.reduce((s, p) => s + Number(p.lead_time ?? 0), 0) / products.length) : 0;
    return [
      { label: "Total products", value: products.length, accent: "primary" as const },
      { label: "Finished", value: finished, accent: "success" as const },
      { label: "Semi", value: semi, accent: "info" as const },
      { label: "Raw", value: raw, accent: "warning" as const },
      { label: "On hand", value: stock.toLocaleString(), accent: "accent" as const },
      { label: "Inventory value", value: `$${(invValue / 1000).toFixed(1)}k`, hint: `Avg lead ${avgLead}d`, accent: "accent" as const },
    ];
  }, [products, txns]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Products"
        subtitle={isLoading ? "Loading…" : `${filtered.length} of ${products.length}`}
        actions={
          <div className="flex items-center gap-2">
            <CSVExportButton
              filename="products" rows={filtered}
              columns={[
                { key: "sku", label: "SKU" },
                { key: "name", label: "Name" },
                { key: "type", label: "Type" },
                { key:"validation", label:"Sales validation", get:p => p.validation_required ? "Three reviews required" : "Exempt" },
          { key: "uom", label: "UOM" },
                { key: "standard_cost", label: "Std Cost" },
                { key: "lead_time", label: "Lead Time" },
              ]}
            />
            <button onClick={() => setOpenNew(true)}
              className="flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20">
              <Plus className="h-3.5 w-3.5" /> New Product
            </button>
          </div>
        }
      />

      <AnalyticsCards cards={analytics} />

      {register.toolbar}

      <DataTable<Product> externalFilters filterKey={register.filterKey}
        rows={filtered}
        defaultSort={{ key: "sku", dir: "asc" }}
        empty={isLoading ? "Loading…" : "No products yet"}
        columns={[
          { key: "sku", label: "SKU", sortAccessor: (p) => p.sku, render: (p) => (
            <Link to="/products/$productId" params={{ productId: p.id }} className="flex items-center gap-2">
              <Package className="h-3.5 w-3.5 text-primary" />
              <span className="font-mono text-xs text-primary hover:underline">{p.sku}</span>
            </Link>
          )},
          { key: "name", label: "Name", sortAccessor: (p) => p.name, render: (p) => <span className="text-sm">{p.name}</span> },
          { key: "type", label: "Type", sortAccessor: (p) => p.type, render: (p) => <span className="rounded-full border border-border/60 bg-card/60 px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{p.type}</span> },
          { key:"validation", label:"Sales validation", render:p => p.validation_required ? "Three reviews required" : "Exempt" },
          { key: "uom", label: "UOM", render: (p) => <span className="font-mono text-xs">{p.uom}</span> },
          { key: "cost", label: "Std Cost", align: "right", sortAccessor: (p) => Number(p.standard_cost), render: (p) => <span className="font-mono text-sm">${Number(p.standard_cost).toLocaleString()}</span> },
        ]}
      />

      <NewProductDialog
        open={openNew}
        onOpenChange={setOpenNew}
        onSubmit={async (v) => {
          if (!v.image) throw new Error("Choose a product image");
          if (!["image/jpeg", "image/png", "image/webp"].includes(v.image.type)) throw new Error("Use a JPG, PNG or WebP image");
          try {
            const bitmap = await createImageBitmap(v.image);
            bitmap.close();
          } catch { throw new Error("This image cannot be displayed. Choose another image."); }
          const id = crypto.randomUUID();
          const staged = await uploadProductFiles(id + "/intake", [v.image, ...v.files]);
          const attachments = staged.map((file, i) => ({ ...file, purpose: i === 0 ? "product_image" : "document" }));
          try {
            await createProduct.mutateAsync({
              id, attachments,
              validation_required: v.validation === "required",
              sku: v.sku, name: v.name, description: v.description || null,
              uom: v.uom || "EA", type: v.type || "finished",
              standard_cost: v.standard_cost || 0, lead_time: v.lead_time || 0,
              batching_limit: v.batching_limit || 0,
              reorder_point: v.reorder_point || 0,
              sale_price: v.sale_price || 0,
              specifications: v.specifications,
              acceptance_criteria: v.acceptance_criteria,
            });
          } catch (error) {
            // A response can be lost after commit. Only discard files when the database
            // returned a definitive SQL failure for this insert.
            if (error && typeof error === "object" && "code" in error && /^[0-9A-Z]{5}$/.test(String(error.code))) {
              await supabase.storage.from("product-attachments").remove(staged.map(file => file.path));
            }
            throw error instanceof Error ? error : new Error(error && typeof error === "object" && "message" in error ? String(error.message) : "Product could not be saved");
          }
          toast.success(v.validation === "required" ? "Product created and submitted for validation." : "Product created and available for orders");
        }}
      />
    </div>
  );
}
