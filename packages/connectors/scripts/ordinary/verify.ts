import { createHash } from "node:crypto";
import { z } from "zod";

const fen = z.number().int().nonnegative();
const kg = z.number().int().nonnegative();
const key = z.string().trim().min(1);

// A booking reference must identify just one set of prices and conditions in a response.
export function distinctProducts<T>(rows:unknown[],schema:z.ZodType<T>,identity:(row:unknown)=>string|undefined) {
  const products=new Map<string,T|null>();
  let partial=false;
  for (const raw of rows) {
    const id=identity(raw);
    if (!id) { partial=true; continue; }
    const product=schema.safeParse(raw).data;
    const previous=products.get(id);
    if (product===undefined || (previous!==undefined && JSON.stringify(previous)!==JSON.stringify(product))) {
      products.set(id,null);
      partial=true;
    } else products.set(id,product);
  }
  return {items:[...products.values()].filter((v):v is T=>v!==null),partial};
}

const binding = z.object({
  source: key, flightKey: key, productId: key, requestId: key, adults: z.number().int().positive(), requiredKg: kg,
});
export type Selection = z.infer<typeof binding>;

const timed = binding.extend({
  checkedAt: z.number().int(), expiresAt: z.number().int(),
  currency: z.literal("CNY"),
});
const linked = timed.extend({
  stage: z.literal("linked_quote"), handoffProductId: key, handoffSeller: key,
  quoted: fen.positive(), handoffPrice: fen.positive(), includedKg: kg.optional(),
});
// Amounts cover the entire party. Taxes include airport and fuel charges exactly once.
const settled = timed.extend({
  stage: z.enum(["seller_repriced", "checkout"]),
  eligible: z.boolean(), baggageCovered: z.boolean(), includedKg: kg, addedKg: kg,
  seats: z.number().int().nonnegative(),
  handoffProductId: key, handoffSeller:key, handoffCurrency:z.literal("CNY"), handoffPrice:fen.positive(),
  fare: fen, taxes: fen, mandatoryFees: fen, requiredBags: fen, appliedDiscount: fen,
  sellerTotal: fen.positive(),
});
const priceProof = z.discriminatedUnion("stage", [linked, settled]);

export function checkTotal(selection: Selection, evidence: unknown, now: number) {
  const p = priceProof.safeParse(evidence).data;
  if (!p) return { status: "incomplete" } as const;
  if (p.requestId !== selection.requestId || p.source !== selection.source ||
      p.flightKey !== selection.flightKey || p.productId !== selection.productId ||
      p.handoffProductId !== p.productId || p.source !== p.handoffSeller ||
      p.adults !== selection.adults || p.requiredKg !== selection.requiredKg) {
    return { status: "mismatch" } as const;
  }
  if (p.checkedAt > now || p.expiresAt <= now) return { status: "stale" } as const;
  if (p.stage === "linked_quote") {
    if (p.quoted !== p.handoffPrice) return { status:"price_conflict" } as const;
    if ((p.includedKg ?? 0) < selection.requiredKg) return { status:"not_available" } as const;
    return { status:"linked", quoteFen:p.quoted } as const;
  }
  if (!p.eligible || !p.baggageCovered || p.includedKg + p.addedKg < selection.requiredKg ||
      p.seats < selection.adults) {
    return { status: "not_available" } as const;
  }
  if (p.handoffPrice !== p.sellerTotal ||
      p.fare + p.taxes + p.mandatoryFees + p.requiredBags - p.appliedDiscount !== p.sellerTotal) {
    return { status: "price_conflict" } as const;
  }
  if (p.stage === "seller_repriced") return { status: "repriced", totalFen: p.sellerTotal } as const;
  return { status: "verified", totalFen: p.sellerTotal } as const;
}

// A supplier's booking reference must never reach the trial page.
export function productKey(seller: string, flight: string, reference: string, terms: unknown[]) {
  return createHash("sha256").update(JSON.stringify([seller, flight, reference, terms])).digest("hex");
}

export { checkedKg } from "./quote.js";
