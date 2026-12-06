import { verifySignature } from "./integration-hub.server";

export async function readSignedApsOrder(request: Request): Promise<{body:unknown} | Response> {
  const key = process.env.OMS_APS_ORDER_SECRET;
  if (!key || key.length < 32) return new Response("APS signing unavailable", {status:503});
  const raw = await request.text();
  if (raw.length > 32000) return new Response(null, {status:413});
  if (!verifySignature(raw, request.headers.get("x-signature"), key)) return new Response(null, {status:401});
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return new Response(null, {status:400}); }
  return {body};
}
