import { useState, useEffect } from "react";
import { Plus, Trash2, Upload, FileText, ImagePlus, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { productTypeOptions } from "@/lib/oms-db";
import type { ProductAttachment } from "@/lib/product-attachments";

export type NewProductValues = {
  validation: string;
  sku: string;
  name: string;
  description: string;
  uom: string;
  type: string;
  standard_cost: number;
  sale_price: number;
  lead_time: number;
  batching_limit: number;
  reorder_point: number;
  specifications: string[];
  acceptance_criteria: string[];
  image: File | null;
  files: File[];
};

export function NewProductDialog({
  open, onOpenChange, onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSubmit: (v: NewProductValues) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState<NewProductValues>(seed());
  const [specDraft, setSpecDraft] = useState("");
  const [critDraft, setCritDraft] = useState("");

  useEffect(() => { if (open) { setV(seed()); setSpecDraft(""); setCritDraft(""); } }, [open]);

  const [imageUrl, setImageUrl] = useState("");
  useEffect(() => {
    if (!v.image) { setImageUrl(""); return; }
    const url = URL.createObjectURL(v.image);
    setImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [v.image]);

  const addSpec = () => {
    const t = specDraft.trim();
    if (!t) return;
    setV((s) => ({ ...s, specifications: [...s.specifications, t] }));
    setSpecDraft("");
  };
  const addCrit = () => {
    const t = critDraft.trim();
    if (!t) return;
    setV((s) => ({ ...s, acceptance_criteria: [...s.acceptance_criteria, t] }));
    setCritDraft("");
  };
  const rmSpec = (i: number) => setV((s) => ({ ...s, specifications: s.specifications.filter((_, idx) => idx !== i) }));
  const rmCrit = (i: number) => setV((s) => ({ ...s, acceptance_criteria: s.acceptance_criteria.filter((_, idx) => idx !== i) }));
  const rmFile = (i: number) => setV((s) => ({ ...s, files: s.files.filter((_, idx) => idx !== i) }));

  const submit = async () => {
    if (!["required","skip"].includes(v.validation)) return toast.error("Choose whether this product requires validation");
    if (!v.image) return toast.error("Choose a product image");
    if (!v.sku.trim()) return toast.error("SKU is required");
    if (!v.name.trim()) return toast.error("Name is required");
    if (!(v.sale_price >= 0) || Number.isNaN(v.sale_price)) return toast.error("Sale price must be non-negative");
    if (!(v.standard_cost >= 0)) return toast.error("Standard cost must be non-negative");
    if (!Number.isInteger(v.batching_limit) || v.batching_limit < 0) return toast.error("Batching limit must be a non-negative whole number");
    try {
      setBusy(true);
      await onSubmit(v);
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="w-[min(96vw,64rem)] sm:max-w-5xl max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-border px-5 py-4 text-left sm:px-6">
          <DialogTitle>New Product</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">
          <label className="flex cursor-pointer items-center gap-4 rounded-lg border border-border bg-muted/25 p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary">
            <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-md border bg-card text-muted-foreground">
              {imageUrl ? <img src={imageUrl} alt="Product preview" className="size-full object-contain" /> : <ImagePlus aria-hidden className="size-6" />}
            </span>
            <span className="min-w-0"><span className="block text-sm font-semibold">Product image *</span>
              <span className="mt-1 block truncate text-sm text-muted-foreground">{v.image?.name || "Choose a JPG, PNG or WebP image"}</span>
            </span>
            <input type="file" aria-label="Product image" required accept="image/jpeg,image/png,image/webp" className="sr-only"
              onChange={e => { const file = e.target.files?.[0]; if (file) setV(s => ({ ...s, image: file })); e.target.value = ""; }} />
          </label>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Product validation <span className="text-muted-foreground">*</span></legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {([
                ["required", "Request validation", "Require PLMS, RMS and QMS approval before sale."],
                ["skip", "Skip validation", "Make this product available for sales orders immediately."],
              ] as const).map(([value, title, detail]) => (
                <label key={value} className={"flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary " +
                  (v.validation === value ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/40")}>
                  <input type="radio" name="product-validation" required value={value} checked={v.validation === value}
                    onChange={() => setV(s => ({ ...s, validation: value }))} className="mt-0.5 size-4 shrink-0 accent-primary" />
                  <span><span className="block text-sm font-semibold">{title}</span><span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{detail}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 md:grid-cols-2">
            <TextField label="SKU *" value={v.sku} onChange={(x) => setV((s) => ({ ...s, sku: x }))} placeholder="VLV-8-CS" />
            <TextField label="Name *" value={v.name} onChange={(x) => setV((s) => ({ ...s, name: x }))} />
            <TextField label="UOM" value={v.uom} onChange={(x) => setV((s) => ({ ...s, uom: x }))} placeholder="EA" />
            <SelectField label="Type" value={v.type} onChange={(x) => setV((s) => ({ ...s, type: x }))}
              options={productTypeOptions.map((t) => ({ value: t, label: t }))} />
            <TextField label="Standard cost" type="number" value={String(v.standard_cost)} onChange={(x) => setV((s) => ({ ...s, standard_cost: Math.max(0, Number(x) || 0) }))} />
            <TextField label="Sale price" type="number" value={String(v.sale_price)} onChange={(x) => setV((s) => ({ ...s, sale_price: Math.max(0, Number(x) || 0) }))} />
            <TextField label="Lead time (days)" type="number" value={String(v.lead_time)} onChange={(x) => setV((s) => ({ ...s, lead_time: Math.max(0, Number(x) || 0) }))} />
            <TextField label="Batching limit" type="number" value={String(v.batching_limit)} onChange={(x) => setV((s) => ({ ...s, batching_limit: Math.max(0, Math.floor(Number(x) || 0)) }))} />
            <TextField label="Reorder point (0 = off)" type="number" value={String(v.reorder_point)} onChange={(x) => setV((s) => ({ ...s, reorder_point: Math.max(0, Number(x) || 0) }))} />
          </div>
          <TextAreaField label="Description" value={v.description} onChange={(x) => setV((s) => ({ ...s, description: x }))} />

          <ListEditor
            label="Specifications"
            items={v.specifications}
            draft={specDraft}
            setDraft={setSpecDraft}
            onAdd={addSpec}
            onRemove={rmSpec}
            placeholder="e.g. Body material: cast steel A216 WCB"
          />

          <ListEditor
            label="Acceptance criteria"
            items={v.acceptance_criteria}
            draft={critDraft}
            setDraft={setCritDraft}
            onAdd={addCrit}
            onRemove={rmCrit}
            placeholder="e.g. Hydrostatic test at 1.5× design pressure"
          />

          <FileUploader files={v.files} onAdd={(fs) => setV((s) => ({ ...s, files: [...s.files, ...fs] }))} onRemove={rmFile} />

        </div>
        <DialogFooter className="flex-row justify-end gap-2 border-t border-border bg-card px-5 py-3 sm:px-6">
          <button disabled={busy} onClick={() => onOpenChange(false)} className="min-h-9 rounded-md border border-border px-3 text-sm hover:bg-muted">Cancel</button>
          <button onClick={submit} disabled={busy}
            className="min-h-9 rounded-md bg-foreground px-4 text-sm font-semibold text-background hover:opacity-85 disabled:opacity-50">
            {busy ? "Saving…" : "Create product"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function seed(): NewProductValues {
  return {
    validation: "", sku: "", name: "", description: "", uom: "EA", type: "finished",
    standard_cost: 0, sale_price: 0, lead_time: 0, batching_limit: 0, reorder_point: 0,
    specifications: [], acceptance_criteria: [], image: null, files: [],
  };
}

export function ListEditor({
  label, items, draft, setDraft, onAdd, onRemove, placeholder,
}: {
  label: string;
  items: string[];
  draft: string;
  setDraft: (v: string) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
  placeholder?: string;
}) {
  return (
    <div className="glass-panel rounded-xl p-3">
      <label className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{label}</label>
      <div className="mt-2 flex gap-2">
        <input value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onAdd(); } }}
          placeholder={placeholder}
          className="h-9 min-w-0 flex-1 rounded-lg border border-border/60 bg-card/60 px-2 text-sm focus:border-primary/50 focus:outline-none" />
        <button type="button" onClick={onAdd}
          className="flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs text-primary">
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </div>
      {items.length > 0 && (
        <ul className="mt-2 space-y-1">
          {items.map((it, i) => (
            <li key={i} className="flex items-start justify-between gap-2 rounded-lg border border-border/40 bg-card/40 px-2 py-1.5 text-sm">
              <span className="flex-1">{it}</span>
              <button type="button" onClick={() => onRemove(i)} className="text-muted-foreground hover:text-destructive">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FileUploader({
  files, onAdd, onRemove, existing, onRemoveExisting,
}: {
  files: File[];
  onAdd: (fs: File[]) => void;
  onRemove: (i: number) => void;
  existing?: ProductAttachment[];
  onRemoveExisting?: (path: string) => void;
}) {
  return (
    <div className="glass-panel rounded-xl p-3">
      <label className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Attachments</label>
      <div className="mt-2">
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border/60 bg-card/40 px-3 py-2 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground">
          <Upload className="h-3.5 w-3.5" />
          <span>Click to upload files (multiple)</span>
          <input type="file" multiple className="hidden"
            onChange={(e) => {
              const list = e.target.files ? Array.from(e.target.files) : [];
              if (list.length) onAdd(list);
              e.currentTarget.value = "";
            }} />
        </label>
      </div>
      {(existing?.length ?? 0) > 0 && (
        <ul className="mt-2 space-y-1">
          {existing!.map((a) => (
            <li key={a.path} className="flex items-center justify-between gap-2 rounded-lg border border-border/40 bg-card/40 px-2 py-1.5 text-xs">
              <span className="flex items-center gap-2"><FileText className="h-3.5 w-3.5 text-primary" />{a.name}<span className="text-muted-foreground">({Math.round(a.size / 1024)} KB)</span></span>
              {onRemoveExisting && (
                <button type="button" onClick={() => onRemoveExisting(a.path)} className="text-muted-foreground hover:text-destructive">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((f, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-lg border border-border/40 bg-card/40 px-2 py-1.5 text-xs">
              <span className="flex items-center gap-2"><FileText className="h-3.5 w-3.5" />{f.name}<span className="text-muted-foreground">({Math.round(f.size / 1024)} KB)</span></span>
              <button type="button" onClick={() => onRemove(i)} className="text-muted-foreground hover:text-destructive">
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TextField({ label, value, onChange, placeholder, type = "text" }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string }) {
  return (
    <label className="block">
      <span className="text-xs font-medium">{label}</span>
      <input aria-label={label} type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="mt-1 h-9 w-full rounded-lg border border-border bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-primary" />
    </label>
  );
}
function TextAreaField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="block">
      <span className="text-xs font-medium">{label}</span>
      <textarea aria-label={label} rows={3} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm focus-visible:outline-2 focus-visible:outline-primary" />
    </label>
  );
}
function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="block">
      <span className="text-xs font-medium">{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
        className="mt-1 h-9 w-full rounded-lg border border-border bg-card px-2 text-sm focus-visible:outline-2 focus-visible:outline-primary">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
