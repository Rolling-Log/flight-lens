import { z } from "zod";
import { validTiming, type Route, type Target } from "./sources.js";
import { distinctProducts, productKey } from "./verify.js";

const flight = z.object({
  flightNumber: z.string().regex(/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/),
  departureTime: z.string(), arrivalTime: z.string(), airlineCompany: z.string().nullish(),
  departureAirport: z.string(), arrivalAirport: z.string(), type: z.enum(["直飞","经停"]),
});
const amount = z.coerce.string().regex(/^\d+(?:\.\d{1,2})?$/)
  .transform(v => Math.round(Number(v) * 100)).pipe(z.number().int().nonnegative());
const price = z.object({
  basePrice: amount.pipe(z.number().positive()), totalTax: amount, cabinClass: z.literal("经济舱"),
  remainingSeats: z.coerce.number().int().positive(),
});
const product = price.extend({
  cabinPriceId: z.string().trim().min(1).refine(v => v !== "null"),
  cabinClassCodes: z.string().nullish(), baggageInfo: z.string().nullish(),
  buyCondition: z.string().nullish(), refundChangeRule: z.string().nullish(),
  saleControl: z.array(z.string().nullish()).nullish(),
});
const identity=product.pick({cabinPriceId:true});
const response = z.object({ successCode: z.literal(true) });
const time = /^(\d{4}-\d\d-\d\d)[ T]([01]\d|2[0-3]):([0-5]\d)(?::00)?$/;

function isAirport(airport: Route["from"], raw: string) {
  const short = airport.airportNameZh!.replace(/(国际)?机场$/, "");
  const name = raw.trim().replace(/(国际)?机场$/, "");
  return name === short || name === airport.cityNameZh + short || raw === airport.code;
}

function schedule(q: Route, raw: unknown) {
  const f = flight.safeParse(raw).data;
  if (!f || !isAirport(q.from, f.departureAirport) || !isAirport(q.to, f.arrivalAirport)) return;
  if (!time.test(f.departureTime) || !time.test(f.arrivalTime) || f.departureTime.slice(0,10) !== q.date) return;
  if (!validTiming(q.date,f.departureTime.slice(11,16),f.arrivalTime.slice(0,10),f.arrivalTime.slice(11,16))) return;
  return { stop: f.type === "经停", flight: f.flightNumber, departure: f.departureTime.slice(11,16),
    arrival: f.arrivalTime.slice(11,16), arrivalDate: f.arrivalTime.slice(0,10), airline: f.airlineCompany };
}

export function tuniuList(raw: unknown, q: Route, now: number) {
  const r = response.extend({ data: z.array(z.unknown()), totalPageNum: z.coerce.number().int().optional() }).parse(raw);
  const stops: Target[] = [];
  const rows = r.data.flatMap(row => {
    const s = schedule(q, row);
    if (s?.stop) {
      stops.push({ flight: s.flight, departure: s.departure });
      return [];
    }
    const p = price.safeParse(row).data;
    if (!s || !p || departed(q.date, s.departure, now)) return [];
    return [{ ...s, fare: p.basePrice, taxes: p.totalTax, subtotal: p.basePrice + p.totalTax }];
  }).sort((a, b) => a.subtotal - b.subtotal);
  return { rows, stops, pages: r.totalPageNum, received: r.data.length };
}

function meaningful(s: string | null | undefined) {
  const value = s?.trim();
  return value && value !== "null" ? value : undefined;
}

export function departed(date: string, departure: string, now: number) {
  return Date.parse(`${date}T${departure}:00+08:00`) <= now;
}

export function tuniuDetails(raw: unknown, q: Route, target: Target, now: number) {
  const r = response.extend({ flightInfo: z.tuple([z.unknown()]), cabinInfo: z.array(z.unknown()) }).parse(raw);
  const s = schedule(q, r.flightInfo[0]);
  if (!s || s.flight !== target.flight || s.departure !== target.departure || departed(q.date, s.departure, now)) {
    throw new Error("DETAIL_MISMATCH");
  }
  if (s.stop) throw new Error("STOPOVER");
  const products=distinctProducts(r.cabinInfo,product,raw=>identity.safeParse(raw).data?.cabinPriceId);
  const offers = products.items.flatMap(p => {
    const conditions = (p.saleControl ?? []).map(meaningful).filter((c): c is string => !!c);
    if (conditions.some(c => /限\s*(?:[2-9]|\d{2,})(?:\s*[-~至]\s*\d+)?\s*人可订/.test(c))) return [];
    const label = meaningful(p.buyCondition);
    const standardSpring = target.flight.startsWith("9C") && label === "超惠飞";
    const baggage = meaningful(p.baggageInfo) ?? (standardSpring ? "无免费托运行李" : undefined);
    return [{ productKey: productKey("途牛", [q.from.code, q.to.code, q.date, s.flight, s.departure, s.arrivalDate, s.arrival].join("/"), p.cabinPriceId,
        [p.cabinClassCodes, label, baggage, p.refundChangeRule, conditions]),
      fare: p.basePrice, taxes: p.totalTax, subtotal: p.basePrice + p.totalTax,
      seats: p.remainingSeats, cabin: meaningful(p.cabinClassCodes),
      baggage, refund: meaningful(p.refundChangeRule), brand: standardSpring ? label : undefined,
      label: standardSpring ? undefined : label, conditions }];
  }).sort((a, b) => a.subtotal - b.subtotal);
  return { ...s, observedAt: now, offers, received: r.cabinInfo.length };
}

export type TuniuList = ReturnType<typeof tuniuList>;
export type TuniuDetails = ReturnType<typeof tuniuDetails>;
