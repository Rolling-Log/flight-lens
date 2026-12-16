import { z } from "zod";
import { validTiming, type Route, type Target } from "./sources.js";
import { checkTotal } from "./verify.js";
import { QueryCooldown } from "./cooldown.js";

const id = z.string().trim().min(1);
const instant = z.iso.datetime().transform(d => Date.parse(d));
const local = z.string().regex(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/);
const amount = z.object({ currency:z.literal("CNY"), amount:z.number().positive().multipleOf(0.01) })
  .transform(p => Math.round(p.amount * 100));
const quoted = z.object({ price:amount, price_scope:z.literal("party"), observed_at:instant });
const offer = quoted.extend({
  offer_id:id, origin:id, destination:id, departure_date:z.iso.date(),
  cabin:z.literal("economy"), stops:z.literal(0), outbound_legs:z.literal(1),
  passengers:z.object({ adults:z.literal(1), children:z.literal(0).optional(), infants:z.literal(0).optional() }).strict(),
  legs:z.tuple([z.object({ flight_number:id, from:id, to:id, departure:local, arrival:local, airline:id.optional() })]),
  baggage:z.object({ checked_included:z.boolean().optional(), checked_weight_kg:z.number().int().positive().optional() }).optional(),
});
const identity = z.object({ vertical:z.literal("flight"), offer_id:id, expires_at:instant });
const seller = quoted.extend({ seller:id });
const details = identity.extend({ summary:offer, quotes:z.array(seller) });
const handoff = identity.extend({ status:z.literal("ready"), links:z.array(z.unknown()) });
const exact = seller.extend({ link_scope:z.literal("exact_offer"), status:z.literal("ready"), url:z.url() });
const list = z.object({
  vertical:z.literal("flight"), currency:z.literal("CNY"), results:z.array(z.unknown()),
  freshness:z.object({ ttl_seconds:z.number().int().positive() }),
});

export type MarketQuote = {
  total:number; observedAt:number; expiresAt:number; includedKg?:number | undefined;
  seller?:string; url?:string;
};
type Row = Target & { source:"RouteAnyDay"; arrival:string; arrivalDate:string; airline?:string | undefined; market:MarketQuote };
type Hit = { row:Row; id:string; flightKey:string };

function itinerary(o:z.infer<typeof offer>) {
  const f=o.legs[0], flight=f.flight_number.replace(/\s/g,"").toUpperCase();
  const bags=o.baggage;
  const includedKg=bags?.checked_included===false ? 0 : bags?.checked_included ? bags.checked_weight_kg : undefined;
  return { f, flight, includedKg, key:[f.from,f.to,flight,f.departure,f.arrival,includedKg].join("/") };
}

export function marketList(raw:unknown, q:Route, now:number) {
  const data=list.parse(raw);
  const hits:Hit[]=[];
  for (const value of data.results) {
    const o=offer.safeParse(value).data;
    if (!o) continue;
    const { f, flight, includedKg, key }=itinerary(o);
    const dep=Date.parse(f.departure + ":00+08:00");
    const expiresAt=Math.min(dep,o.observed_at + Math.min(data.freshness.ttl_seconds,900)*1000);
    if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(flight) || f.from!==q.from.code || f.to!==q.to.code ||
       o.origin!==f.from || o.destination!==f.to || o.departure_date!==q.date || f.departure.slice(0,10)!==q.date ||
       !validTiming(q.date,f.departure.slice(11),f.arrival.slice(0,10),f.arrival.slice(11)) ||
       !(dep>now && expiresAt>now && o.observed_at<=now)) continue;
    hits.push({ id:o.offer_id, flightKey:key, row:{ source:"RouteAnyDay", flight, departure:f.departure.slice(11),
      arrival:f.arrival.slice(11), arrivalDate:f.arrival.slice(0,10), airline:f.airline,
      market:{total:o.price,observedAt:o.observed_at,expiresAt,includedKg} } });
  }
  return { received:data.results.length, hits:hits.sort((a,b)=>a.row.market.total-b.row.market.total) };
}

export function bindMarket(hit:Hit, raw:unknown, rawLink:unknown, bags:number, now:number):MarketQuote | undefined {
  const d=details.safeParse(raw).data, h=handoff.safeParse(rawLink).data;
  if (!d || !h || d.offer_id!==hit.id || d.summary.offer_id!==hit.id || d.summary.price!==hit.row.market.total ||
      d.summary.origin!==d.summary.legs[0].from || d.summary.destination!==d.summary.legs[0].to ||
      d.summary.departure_date!==d.summary.legs[0].departure.slice(0,10)) return;
  for (const value of h.links) {
    const l=exact.safeParse(value).data;
    if (!l) continue;
    const u=new URL(l.url);
    if (u.origin!=="https://www.google.com" || u.username || u.password) continue;
    const sellerLink = u.pathname==="/travel/clk/f" && u.searchParams.has("u");
    if (!sellerLink && !(u.pathname==="/travel/flights" && u.searchParams.has("tfs"))) continue;
    const q=d.quotes.find(r=>r.seller===l.seller && r.price===hit.row.market.total);
    if (!q || q.observed_at>now || l.observed_at>now || d.summary.observed_at>now) continue;
    const observedAt=Math.min(hit.row.market.observedAt,q.observed_at,l.observed_at,d.summary.observed_at);
    const expiresAt=Math.min(hit.row.market.expiresAt,d.expires_at,h.expires_at,observedAt+900000);
    const result=checkTotal({ source:q.seller, flightKey:hit.flightKey, productId:hit.id, requestId:hit.id, adults:1, requiredKg:bags },
      { stage:"linked_quote", source:q.seller, productId:d.summary.offer_id, requestId:d.offer_id, adults:d.summary.passengers.adults,
        flightKey:itinerary(d.summary).key, handoffProductId:h.offer_id, handoffSeller:l.seller,
        currency:"CNY", quoted:q.price, handoffPrice:l.price, checkedAt:observedAt, expiresAt, requiredKg:bags,
        includedKg:hit.row.market.includedKg },now);
    if (result.status==="linked") return { ...hit.row.market, seller:q.seller, ...(sellerLink && {url:l.url}), observedAt, expiresAt };
  }
}

const quota = new QueryCooldown();
async function read(path:string, signal:AbortSignal, body?:object) {
  quota.check();
  const r=await fetch("https://routeanyday.com/v1/" + path, {
    method:body ? "POST" : "GET", redirect:"error", signal,
    headers:{"Content-Type":"application/json",Accept:"application/json","Cache-Control":"no-store"},
    ...(body && {body:JSON.stringify(body)}),
  });
  if (r.status===429) throw quota.failure("HTTP_429",r.headers.get("retry-after"));
  if (!r.ok) throw new Error("HTTP_" + r.status);
  return r.json() as Promise<unknown>;
}

export async function routeAnyDay(q:Route,bags:number,parent:AbortSignal) {
  const signal=AbortSignal.any([parent,AbortSignal.timeout(30000)]);
  const response=await read("flights/search",signal,{
    origin:q.from.code,destination:q.to.code,departure_date:q.date,passengers:{adults:1},cabin:"economy",
    max_stops:0,currency:"CNY",market:"CN",locale:"zh",sort:"price",limit:50,deep_search:true,
  });
  const {hits,received}=marketList(response,q,Date.now());
  const first=hits.find(h=>(h.row.market.includedKg??0)>=bags);
  if (first) {
    const [detail,link]=await Promise.all([
      read("offers/" + encodeURIComponent(first.id),signal),
      read("booking-links",signal,{offer_id:first.id,link_mode:"direct"}),
    ]).catch(()=>[]);
    parent.throwIfAborted();
    const bound=bindMarket(first,detail,link,bags,Date.now());
    if (bound) first.row.market=bound;
  }
  return { received, rows:hits.map(h=>h.row).filter(r=>r.market.expiresAt>Date.now()) };
}
