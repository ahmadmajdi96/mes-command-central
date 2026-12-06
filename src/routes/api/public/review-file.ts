import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { verifySignature } from "@/lib/integration-hub.server";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { SupabaseClient } from "@supabase/supabase-js";

const fileRequest = z.object({
  request_id: z.string().uuid(),
  peer: z.enum(["PLMS", "RMS", "QMS"]),
  path: z.string().min(1).max(1024),
  sent_at: z.number().int(),
});

export const Route = createFileRoute("/api/public/review-file")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = await request.text();
        if (body.length > 4096) return new Response(null, { status: 413 });
        let input;
        try {
          input = fileRequest.parse(JSON.parse(body));
        } catch {
          return new Response(null, { status: 400 });
        }
        const key = process.env[`OMS_VALIDATION_${input.peer}_SECRET`];
        if (
          !key ||
          key.length < 32 ||
          Math.abs(Date.now() - input.sent_at) > 60000 ||
          !verifySignature(body, request.headers.get("x-signature"), key)
        )
          return new Response(null, { status: 403 });
        const db: SupabaseClient = supabaseAdmin;
        const row = await db
          .from("product_requests")
          .select("product_id,payload")
          .eq("id", input.request_id)
          .eq("target_system", input.peer)
          .eq("direction", "outbound")
          .not("validation_task", "is", null)
          .maybeSingle();
        if (row.error) return new Response(null, { status: 503 });
        const files = row.data?.payload?.product?.attachments;
        if (
          !row.data ||
          !input.path.startsWith(row.data.product_id + "/intake/") ||
          input.path.split("/").some((s) => !s || s === ".." || s === ".") ||
          !Array.isArray(files) ||
          !files.some((f) => f.path === input.path)
        )
          return new Response(null, { status: 404 });
        const file = files.find((f) => f.path === input.path);
        // Documents must download, including HTML or SVG supplied as supporting files.
        const inlineImage =
          file.purpose === "product_image" &&
          ["image/png", "image/jpeg", "image/webp"].includes(file.type);
        const result = await db.storage
          .from("product-attachments")
          .createSignedUrl(input.path, 300, inlineImage ? undefined : { download: file.name });
        if (result.error) return new Response(null, { status: 404 });
        const signed = new URL(result.data.signedUrl);
        const base = new URL(
          process.env.OMS_REVIEW_PUBLIC_STORAGE_URL ||
            "https://oms.manuqube.com/supabase/storage/v1/",
        );
        const marker = "/storage/v1/";
        if (!signed.pathname.includes(marker)) return new Response(null, { status: 503 });
        base.pathname = base.pathname.replace(/\/$/, "") + "/" + signed.pathname.split(marker)[1];
        base.search = signed.search;
        return Response.json({ url: base.href }, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});
