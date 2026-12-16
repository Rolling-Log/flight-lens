import { z } from "zod";
import { matchesHandoff, validTiming, type Route, type Target } from "./sources.js";
import { departed } from "./tuniu.js";
import { distinctProducts, productKey } from "./verify.js";

export function flightQuery(q: Route, target?: Target) {
  const flight = target ? "AND o.legs[1].segments[1].flight_no = '" + flightNo.parse(target.flight) + "' " : "";
  return "SELECT o.option_id, o.flight_nos, o.adult_total, o.currency, o.legs " +
    "FROM flights(market := 'domestic', legs := [{'dep_city':'" + q.from.cityCode +
    "','arr_city':'" + q.to.cityCode + "','date':'" + q.date +
    "'}], cabin := 'economy', adults := 1) AS o WHERE o.option_id IS NOT NULL AND o.adult_total IS NOT NULL " +
    "AND o.currency = 'CNY' AND o.legs[1].segments[1].dep_airport = '" + q.from.code +
    "' AND o.legs[1].segments[1].arr_airport = '" + q.to.code +
    "' AND o.legs[1].type = 'direct' " + flight + "ORDER BY o.adult_total, o.legs[1].duration_min, o.option_id LIMIT 60";
}

const moment = z.string().regex(/^\d{4}-\d\d-\d\d[ T]([01]\d|2[0-3]):[0-5]\d(:00)?$/);
const money = z.number().nonnegative().transform(x => Math.round(x * 100)).pipe(z.number().int());
const flightNo = z.string().regex(/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/);
const available = z.number().int().positive();
const row = z.object({
  option_id: z.string().regex(/^F_.+/), currency: z.literal("CNY"),
  adult_total: money.pipe(z.number().positive()), flight_nos: z.tuple([flightNo]),
  legs: z.tuple([z.object({
    type: z.literal("direct"), transfers: z.literal(0), seats: available,
    segments: z.tuple([z.object({
      flight_no: flightNo, dep_airport: z.string(), arr_airport: z.string(),
      dep_time: moment, arr_time: moment, airline_name: z.string().nullish(),
      stop_count: z.literal(0).optional(),
    })]),
  })]),
});

export function vfList(raw: unknown, q: Route, now: number) {
  const response = z.object({ rows: z.array(z.unknown()) }).parse(raw);
  const rows = response.rows.flatMap(value => {
    const r = row.safeParse(value).data;
    if (!r) return [];
    const f = r.legs[0].segments[0];
    const departure = f.dep_time.slice(11,16);
    if (f.dep_airport !== q.from.code || f.arr_airport !== q.to.code || f.flight_no !== r.flight_nos[0] ||
        !f.dep_time.startsWith(q.date) || departed(q.date, departure, now) ||
        !validTiming(q.date,departure,f.arr_time.slice(0,10),f.arr_time.slice(11,16))) return [];
    return [{ flight: f.flight_no, departure, arrival: f.arr_time.slice(11,16), arrivalDate: f.arr_time.slice(0,10),
      airline: f.airline_name, subtotal: r.adult_total, reference: r.option_id }];
  }).sort((a, b) => a.subtotal - b.subtotal);
  return { rows, received: response.rows.length };
}

const adult = z.object({ amount: money.pipe(z.number().positive()), fare: money.pipe(z.number().positive()),
  fuel: money, tax: money }).refine(p => p.amount === p.fare + p.fuel + p.tax);
const prices = z.object({ currency: z.literal("CNY"), adult });
const product = z.object({
  option_id: z.string().regex(/^C_.+/), name: z.string(), cabin_class: z.literal("Economy"), seats: available,
  notices: z.array(z.string()).nullish(), unit_prices: prices,
  baggage_allowance: z.object({ checked: z.string().nullish() }).nullish(),
  segment_prices: z.tuple([z.object({ segment_type: z.literal("flight"), trip_no: flightNo, seats: available,
    seat_or_cabin: z.string(), unit_prices: prices })]),
});

const identity=product.pick({option_id:true});
export function vfDetails(raw: unknown, target: Target & Partial<Pick<Option,"arrivalDate" | "arrival">>, now: number, route?: Route) {
  const { products } = z.object({ products: z.array(z.unknown()) }).parse(raw);
  const distinct=distinctProducts(products,product,raw=>identity.safeParse(raw).data?.option_id);
  const offers = distinct.items.flatMap(p => {
    const s = p.segment_prices[0], a = p.unit_prices.adult, b = s.unit_prices.adult;
    if (s.trip_no !== target.flight || a.amount !== b.amount || a.fare !== b.fare || a.tax !== b.tax || a.fuel !== b.fuel) return [];
    return [{ productKey: productKey("飞常准",
        [route?.from.code,route?.to.code,route?.date,target.flight,target.departure,target.arrivalDate,target.arrival].join("/"), p.option_id,
        [s.seat_or_cabin, p.name, p.baggage_allowance?.checked, p.notices]),
      fare: a.fare, taxes: a.tax, fuel: a.fuel, subtotal: a.amount,
      seats: Math.min(p.seats, s.seats), cabin: s.seat_or_cabin,
      baggage: p.baggage_allowance?.checked, label: p.name, conditions: p.notices ?? [] }];
  }).sort((a, b) => a.subtotal - b.subtotal);
  return { flight: target.flight, departure: target.departure, observedAt: now, offers, received: products.length };
}

export function vfNavigation(raw: unknown,q:Route,target:Target) {
  const result = z.object({ page_name: z.literal("cabinDomestic"), url: z.string().url() }).safeParse(raw).data;
  if (!result) return;
  const u = new URL(result.url);
  if (u.origin === "https://ticket.variflight.com" && !u.username && !u.password &&
      matchesHandoff(u,{...target,from:q.from.code,to:q.to.code,date:q.date})) return u.href;
}

const airport = z.object({ airport_code: z.string(), date: z.iso.date(), time: z.string() });
const card = z.object({
  option_id: z.string(), unavailable: z.boolean(), expires_at: z.string().regex(/^\d{4}-\d\d-\d\d[ T]([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/),
  card: z.object({
    dep: airport, arr: airport,
    price: z.object({ currency: z.literal("CNY"), amount: money.pipe(z.number().positive()) }),
    flights: z.tuple([z.object({ flight_no: flightNo, dep_time: z.string(), arr_time: z.string() })]),
    stop: z.object({ cities: z.array(z.unknown()), count: z.number().int(), type: z.string() }),
  }),
});
export type Option = ReturnType<typeof vfList>["rows"][number];

export function vfCard(raw: unknown, q: Route, target: Option, now: number) {
  const data = card.parse(raw);
  const { dep, arr, flights: [flight], stop } = data.card;
  if (data.option_id !== target.reference || dep.airport_code !== q.from.code || arr.airport_code !== q.to.code ||
      dep.date !== q.date || arr.date !== target.arrivalDate || dep.time !== target.departure || arr.time !== target.arrival ||
      flight.flight_no !== target.flight || flight.dep_time !== target.departure || flight.arr_time !== target.arrival) {
    throw new Error("DETAIL_MISMATCH");
  }
  const expiry = Date.parse(data.expires_at.replace(" ", "T") + "+08:00");
  if (data.unavailable || !Number.isFinite(expiry) || expiry <= now) throw new Error("STALE");
  if (stop.count > 0 || stop.cities.length || stop.type === "stop") throw new Error("STOPOVER");
  if (stop.type !== "direct" || stop.count !== 0) throw new Error("DETAIL_MISMATCH");
  return { expiry, startingFare: data.card.price.amount };
}
