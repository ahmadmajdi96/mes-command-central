import type { ProductRequest } from "./product-requests-db";

const validationSystems = ["PLMS", "RMS", "QMS"];

export function isRegistrationStage(request: ProductRequest) {
  return request.kind === "new_product" && request.direction === "outbound" &&
    !!request.validation_task && !!request.product_id && validationSystems.includes(request.target_system);
}

export function groupRegistrationRequests(requests: ProductRequest[]) {
  const groups = new Map<string, ProductRequest[]>();
  for (const request of requests) {
    const key = isRegistrationStage(request) ? "registration:" + request.product_id : request.id;
    const group = groups.get(key);
    if (group) group.push(request);
    else groups.set(key, [request]);
  }
  return Array.from(groups.values(), stages => {
    if (!isRegistrationStage(stages[0])) return stages[0];
    stages.sort((a, b) => validationSystems.indexOf(a.target_system) - validationSystems.indexOf(b.target_system));
    const first = stages[0];
    const declined = stages.some(r => r.status === "rejected");
    const failed = stages.some(r => r.delivery_status === "failed" || r.status === "failed");
    const approved = stages.length === validationSystems.length && stages.every(r => r.status === "approved");
    const started = stages.some(r => r.status === "in_review" || r.status === "approved");
    const status: ProductRequest["status"] = declined ? "rejected" : failed ? "failed" :
      approved ? "approved" : started ? "in_review" : "pending";
    return {
      ...first,
      stageNumbers: stages.map(r => r.number),
      target_system: stages.map(r => r.target_system).join(" · "),
      status,
      validation_task: declined || approved ? "done" : started ? "in_progress" : "queued",
      delivery_status: failed ? "failed" : stages.length === validationSystems.length &&
        stages.every(r => r.delivery_status === "delivered") ? "delivered" : "queued",
    };
  });
}
