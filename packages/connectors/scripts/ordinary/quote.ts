import type { Detail } from "./retail.js";

export const domesticLeads = ["同程", "携程", "飞猪"] as const;
export type DomesticLead = typeof domesticLeads[number];

export function arrivalKey(r: Pick<Detail, "arrival" | "arrivalDate">) {
  return r.arrival && r.arrivalDate ? r.arrivalDate + "/" + r.arrival : undefined;
}

export function conflictingArrival(details: Detail[]) {
  return new Set(details.filter(d => !d.error).map(arrivalKey).filter(Boolean)).size > 1;
}

export type Recheck = {
  status: "unchanged" | "changed" | "components" | "replaced" | "withdrawn";
  previousSubtotal: number;
  previousAt: number;
};

export function compareProducts(last: Detail | undefined, fresh: Detail): Recheck | undefined {
  const before = last?.offers[0];
  if (!last || !before?.productKey || last.startingFare || last.error ||
      last.source !== fresh.source || last.flight !== fresh.flight || last.departure !== fresh.departure ||
      fresh.observedAt < last.observedAt) return;
  const previous = { previousSubtotal: before.subtotal, previousAt: last.observedAt };
  const current = fresh.offers[0];
  if (fresh.error || fresh.startingFare || !current) return { ...previous, status: "withdrawn" };
  if (current.productKey !== before.productKey || arrivalKey(last) !== arrivalKey(fresh) ||
      (last.expiresAt && last.expiresAt <= fresh.observedAt)) {
    return { ...previous, status: "replaced" };
  }
  if (current.subtotal !== before.subtotal) return { ...previous, status: "changed" };
  if (current.fare !== before.fare || current.taxes !== before.taxes || current.fuel !== before.fuel) {
    return { ...previous, status: "components" };
  }
  return { ...previous, status: "unchanged" };
}

export function checkedKg(description?: string | null) {
  const text = description?.trim();
  if (!text || /(?:付费|购买|额外|手提|随身|每件|每人限|最多|另购|起价)/.test(text)) return;
  if (/^(?:无|不含|不可)(?:免费)?托运(?:行李)?(?:额)?$/.test(text)) return 0;
  const weight = text.match(/^(?:(?:含|免费)?托运(?:行李)?(?:额)?)?\s*[:：]?\s*(\d{1,2})\s*(?:公斤|千克|kg)$/i);
  return weight ? Number(weight[1]) : undefined;
}
