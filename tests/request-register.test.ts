import { describe, expect, test } from "bun:test";
import { groupRegistrationRequests } from "../src/lib/request-register";
import type { ProductRequest } from "../src/lib/product-requests-db";

const stages = ["QMS", "PLMS", "RMS"].map((peer, index) => ({
  id: peer, number: String(index), kind: "new_product", direction: "outbound", product_id: "tablet",
  target_system: peer, status: "pending", validation_task: "queued", delivery_status: "queued",
} as ProductRequest));

describe("OMS request register", () => {
  test("groups only the peer reviews for the same registration and retains their searchable numbers", () => {
    const inbound = { ...stages[0], direction: "inbound" as const };
    const unrelated = { ...stages[0], validation_task: null, id: "other" };
    const second = { ...stages[0], product_id: "laptop", id: "next" };
    const rows = groupRegistrationRequests([...stages, inbound, unrelated, second]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ id: "PLMS", target_system: "PLMS · RMS · QMS", stageNumbers: ["1","2","0"] });
    expect(rows.slice(1,3)).toEqual([inbound, unrelated]);
  });

  test("tracks the complete review and preserves the original deliveries", () => {
    const approved = stages.map(r => ({...r, status:"approved" as const, delivery_status:"delivered", validation_task:"done"}));
    expect(groupRegistrationRequests(approved)[0]).toMatchObject({status:"approved", validation_task:"done", delivery_status:"delivered"});
    expect(groupRegistrationRequests(approved.slice(1))[0].status).toBe("in_review");
    expect(groupRegistrationRequests([stages[0], ...approved.slice(1)])[0].status).toBe("in_review");
    expect(groupRegistrationRequests([{...stages[0],status:"rejected"}, ...stages.slice(1)])[0].status).toBe("rejected");
    expect(groupRegistrationRequests([{...stages[0],delivery_status:"failed"}, ...stages.slice(1)])[0].status).toBe("failed");
    expect(stages.map(r => r.target_system)).toEqual(["QMS","PLMS","RMS"]);
  });
});
