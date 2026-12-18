import { setTimeout as delay } from "node:timers/promises";
import { resolveLocation } from "@flight-lens/contracts";
import { z } from "zod";
import { marketSession, matchesHandoff, validTiming, type Route, type Target } from "./sources.js";
import { distinctProducts, productKey } from "./verify.js";

type Read = Awaited<ReturnType<typeof marketSession>>;
const ref = z.string().min(1);
const fen = z.number().positive().transform(n=>Math.round(n*100)).pipe(z.number().int().positive());
const cny = z.literal("CNY");
const cabin=z.string().regex(/^(economy|y|经济舱)$/i).optional();
const standard={cabin,cabinClass:cabin,includesFees:z.literal(true).optional()};
const entire = z.object({ ...standard,total:fen, currency:cny, scope:z.literal("party") });
const airport = z.string().regex(/^[A-Z]{3}$/);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const passenger = z.object({adults:z.literal(1),children:z.literal(0),infants:z.literal(0)});
const leg = z.object({ ...standard,
  departureAirportCode:airport, arrivalAirportCode:airport, departureTime:clock, arrivalTime:clock,
  stopsCount:z.literal(0), airlineCode:z.string(), dayOffset:z.number().int().min(0).max(1).optional(),
  durationMinutes:z.number().int().positive().optional(),
});
const trip = z.object({ ...standard,tripId:ref, legs:z.tuple([leg]) });
const tripIdentity = trip.pick({tripId:true});
const itinerary = z.tuple([z.object({departureAirportCode:airport,arrivalAirportCode:airport,date:z.iso.date(),
  departureCityCode:airport.optional(),arrivalCityCode:airport.optional()})]);
const result = z.object({
  status:z.enum(["created","incomplete","complete"]), pollAgainInSeconds:z.number().int().positive().optional(),
  search:z.object({ ...standard,id:ref,siteCode:z.literal("CN"),passengers:passenger,legs:itinerary.optional() }),
  trips:z.array(z.unknown()),
  metadata:z.object({page:z.int().positive(),pageSize:z.int().positive(),resultCount:z.int().nonnegative(),
    totalCandidates:z.int().nonnegative(),hasMore:z.boolean()}).optional(),
});
const instant = z.iso.datetime({offset:true}).refine(t=>/\+0[68]:00$/.test(t));
const times = z.object({ ...standard,from:airport,to:airport,departsAt:instant,arrivesAt:instant });
const segment = times.extend({
  transportType:z.literal("FLIGHT"),flightNumber:z.string().regex(/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/),
  marketingCarrier:z.object({code:z.string().length(2)}),
});
const outbound = times.extend({stops:z.literal(0),segments:z.tuple([segment]),durationMinutes:z.number().int().positive().optional()});
const metadata = z.object({...standard,currencyCode:cny});
const tripInfo = z.object({ ...standard,tripId:ref, stops:z.literal(0), outbound, inbound:z.nullish(z.never()),
  fares:z.array(z.unknown()), metadata });
const vendor = z.object({...standard,fareId:ref,kind:z.enum(["wego","airline","partner"]),providerCode:ref,providerName:ref,
  price:entire.extend({includesFees:z.literal(true)}),hasFareOptions:z.boolean(),handoffUrl:z.url().nullish()});
const optionPrice=z.object({...standard,scope:z.literal("party").optional(),total:fen,currency:cny,covers:z.literal("trip"),
  totalTaxAmount:z.number().nonnegative().transform(n=>Math.round(n*100)).nullish()})
  .refine(p=>p.totalTaxAmount==null || p.totalTaxAmount<=p.total);
const fareOption = z.object({
  ...standard,fareOptionId:ref, name:z.string().trim(), price:optionPrice,
  baggage:z.object({checked:z.string().nullish(),cabin:z.string().nullish()}).nullish(),
  exchangeable:z.boolean(),refundable:z.boolean(),
  penalties:z.array(z.object({type:ref,policy:ref,currency:z.string().nullish(),amount:z.number().nonnegative().nullish()})).optional(),
});
const options = z.object({...standard,fareId:ref,currencyCode:cny,price:entire,options:z.array(z.unknown()),metadata});
const handoff = z.object({...standard,bookingUrl:z.url(),expires:z.literal(true),currency:cny.optional(),
  fareOptionId:ref.optional(),fareId:ref.optional(),tripId:ref.optional()});
const identity=vendor.pick({providerCode:true,fareId:true});
type Vendor=z.infer<typeof vendor>;
type Trip=z.infer<typeof trip>;
export type Fare = {
  seller:string; kind:Vendor["kind"]; total:number; url?:string; before?:number; withdrawn?:true;
  totalMismatch?:true;
  recheck?:"same"|"price"|"tax";
  tax?:number; productKey?:string; termsKey?:string;
  option?:{ name:string; checked?:string; kilos?:number; refundable:boolean; exchangeable:boolean };
};
export type SellerReport = Target & {
  arrival:string; arrivalDate:string; observedAt:number; expiresAt:number;
  partial:boolean; fares:Fare[]; repeatedSearch?:true;
};
const market = { currencyCode:"CNY",locale:"zh" };
const routeFields = (q:Route)=>({from:q.from.code,to:q.to.code,fromDate:q.date});
type Snapshot = {id:string;expiresAt:number;partial:boolean;trips:Trip[];repeatedSearch?:true};

function matchesSearchAirport(expected:Route["from"], code:string, city?:string) {
  if (expected.code===code) return true;
  // For city/airport homonyms (SHA), the header can name the city's other airport.
  return expected.code===city && expected.cityCode===city && resolveLocation("airport",code)?.cityCode===city;
}

export function readTrips(raw:unknown,q:Route,id:string,expiresAt:number):Snapshot {
  const r=result.parse(raw);
  const s=r.search.legs?.[0];
  if (!s || id!==r.search.id || s.date!==q.date ||
      !matchesSearchAirport(q.from,s.departureAirportCode,s.departureCityCode) ||
      !matchesSearchAirport(q.to,s.arrivalAirportCode,s.arrivalCityCode)) {
    throw new Error("DETAIL_MISMATCH");
  }
  const valid=distinctProducts(r.trips,trip,v=>tripIdentity.safeParse(v).data?.tripId);
  const trips=valid.items.filter(t=>t.legs[0].departureAirportCode===q.from.code && t.legs[0].arrivalAirportCode===q.to.code);
  const missing=r.metadata ? r.metadata.totalCandidates!==trips.length || r.metadata.hasMore : r.trips.length>=50;
  return {id,expiresAt,partial:r.status!=="complete" || missing || r.trips.length!==trips.length,trips};
}

const singleFlightBudget=55000;
let latest: {key:string; snapshot:Snapshot} | undefined;
const searchDeadlines=new Map<string,number>();
export async function findTrips(read:Read,q:Route,signal:AbortSignal,fresh=false,deadline=Infinity) {
  const key=[q.from.code,q.to.code,q.date].join("/");
  const start=Date.now();
  if (latest?.key===key) {
    if (!fresh && latest.snapshot.expiresAt>start+singleFlightBudget) return latest.snapshot;
    latest=undefined;
  }
  const search = { ...market,filters:{stops:[0],originAirports:[q.from.code],destinationAirports:[q.to.code]},
    sorting:"price_asc",pageSize:50 };
  let raw=await read("flights_search",{ ...search,siteCode:"CN",
    newSearch:{...routeFields(q),adultsCount:1,cabinClass:"economy"} });
  let state=result.parse(raw);
  const searchId=state.search.id;
  for (let i=0; i<3 && state.status!=="complete"; i++) {
    if (!state.pollAgainInSeconds) throw new Error("MISSING_POLL");
    const wait=state.pollAgainInSeconds*1000;
    if (Date.now()+wait>=deadline) break;
    await delay(wait,undefined,{signal}).catch(error=>{ throw signal.reason ?? error; });
    raw=await read("flights_search",{...search,searchId});
    state=result.parse(raw);
    if (state.search.id!==searchId) throw new Error("DETAIL_MISMATCH");
  }
  const prior=searchDeadlines.get(searchId);
  if (prior!==undefined && prior<=Date.now()) throw new Error("STALE");
  const expiresAt=prior ?? start+300000;
  const entries=state.trips.slice();
  const first=state.metadata;
  if (state.status==="complete" && first?.page===1 && first.hasMore && first.resultCount===entries.length) {
    for (let page=2;page<=Math.ceil(first.totalCandidates/first.pageSize);page++) {
      const response=await read("flights_search",{...search,searchId,page}).catch(()=>undefined);
      signal.throwIfAborted();
      const next=result.safeParse(response).data;
      if (!next || next.status!=="complete" || next.search.id!==searchId ||
          JSON.stringify(next.search.legs)!==JSON.stringify(state.search.legs) ||
          next.metadata?.page!==page || next.metadata.pageSize!==first.pageSize ||
          next.metadata.totalCandidates!==first.totalCandidates || !next.trips.length ||
          next.metadata.resultCount!==next.trips.length) break;
      entries.push(...next.trips);
      state=next;
      if (!next.metadata.hasMore) break;
    }
  }
  const snapshot=readTrips({...state,trips:entries},q,searchId,expiresAt);
  if (state.status!=="complete" && !snapshot.trips.length) throw new DOMException("No matching trips before the deadline","TimeoutError");
  if (prior!==undefined) snapshot.repeatedSearch=true;
  searchDeadlines.set(searchId,snapshot.expiresAt);
  for (const [id,at] of searchDeadlines) if (at+300000<start) searchDeadlines.delete(id);
  if (state.status==="complete" && !state.metadata?.hasMore && snapshot.trips.length) latest={key,snapshot};
  return snapshot;
}

const xinjiang = (code:string) => code==="URC" || code==="KHG";
const beijing = (iso:string) => new Date(Date.parse(iso)+8*3600000).toISOString();

export function readSellers(raw:unknown,q:Route,t:Trip,target?:Target) {
  const record=tripInfo.parse(raw);
  const o=record.outbound, f=o.segments[0], l=t.legs[0];
  const start=beijing(f.departsAt), end=beijing(f.arrivesAt);
  const departure=start.slice(11,16), arrivalDate=end.slice(0,10), arrival=end.slice(11,16);
  const day=(Date.parse(f.arrivesAt.slice(0,10))-Date.parse(f.departsAt.slice(0,10)))/86400000;
  const duration=(Date.parse(f.arrivesAt)-Date.parse(f.departsAt))/60000;
  const shifted=f.departsAt.endsWith("+06:00") || f.arrivesAt.endsWith("+06:00");
  if (record.tripId!==t.tripId || (target && f.flightNumber!==target.flight) || f.from!==q.from.code || f.to!==q.to.code ||
      f.from!==l.departureAirportCode || f.to!==l.arrivalAirportCode || f.marketingCarrier.code!==l.airlineCode ||
      o.from!==f.from || o.to!==f.to || o.departsAt!==f.departsAt || o.arrivesAt!==f.arrivesAt ||
      f.marketingCarrier.code!==f.flightNumber.slice(0,2) || start.slice(0,10)!==q.date ||
      (f.departsAt.endsWith("+06:00") && !xinjiang(f.from)) || (f.arrivesAt.endsWith("+06:00") && !xinjiang(f.to)) ||
      (shifted && (l.durationMinutes===undefined || o.durationMinutes===undefined)) ||
      [l.durationMinutes,o.durationMinutes].some(minutes=>minutes!==undefined && minutes!==duration) ||
      f.departsAt.slice(11,16)!==l.departureTime || (target && departure!==target.departure) ||
      l.arrivalTime!==f.arrivesAt.slice(11,16) || !validTiming(q.date,departure,arrivalDate,arrival) ||
      (l.dayOffset!==undefined && l.dayOffset!==day)) return;
  const {items:fares,partial}=distinctProducts(record.fares,vendor,raw=>{
    const id=identity.safeParse(raw).data;
    return id && JSON.stringify([id.providerCode,id.fareId]);
  });
  return {flight:f.flightNumber,departure,arrival,arrivalDate,fares,partial};
}

const secure=(u:URL,host:string)=>u.origin==="https://"+host && !u.username && !u.password && !u.hash;
function matches(url:URL,name:string,value:string) {
  return url.searchParams.getAll(name).length===1 && url.searchParams.get(name)===value;
}
type FlightRoute=Route & Target;
function partnerLink(f:Vendor,q:FlightRoute,searchId:string) {
  if (!f.handoffUrl) return;
  const u = new URL(f.handoffUrl);
  const routeId=u.searchParams.get("trip_id");
  if (!secure(u,"handoff.wego.com") || u.pathname!=="/flights/continue" || !matches(u,"currency","CNY") ||
      !matchesHandoff(u,routeFieldsForLink(q)) ||
      !matches(u,"site_code","CN") || !matches(u,"route",q.from.code+"-"+q.to.code) ||
      !matches(u,"fare_id",f.fareId) || !matches(u,"search_id",searchId) || !routeId || !matches(u,"trip_id",routeId) ||
      !new RegExp("^c?"+q.from.code+":c?"+q.to.code+":"+q.date+"$").test(routeId)) return;
  return u.href;
}

export function checkedWeight(text?:string|null) {
  const m=text?.trim().match(/^(?:(\d)\s*[x×]\s*)?(\d{1,2})\s*kg$/i);
  return m ? Number(m[1]??1)*Number(m[2]) : undefined;
}

function readOptions(raw:unknown,fareId:string,bags:number) {
  const data=options.safeParse(raw).data;
  if (!data || data.fareId!==fareId) return;
  const fares=data.options.flatMap(value=>{
    const o=fareOption.safeParse(value).data;
    return o && !/business|first class|premium economy|商务舱|头等舱|超级经济舱/i.test(o.name) ? [o] : [];
  }).sort((a,b)=>a.price.total-b.price.total);
  if (!fares.length || fares.length!==data.options.length || new Set(fares.map(o=>o.fareOptionId)).size!==fares.length) return;
  if (fares[0]!.price.total!==data.price.total) return "mismatch" as const;
  const option=fares.find(o=>(checkedWeight(o.baggage?.checked)??0)>=bags) ?? fares[0]!;
  return {option,total:option.price.total,alternatives:fares.filter(o=>o!==option)};
}

export function selectOption(raw:unknown,fareId:string,bags=0) {
  const result=readOptions(raw,fareId,bags);
  return result==="mismatch" ? undefined : result;
}

const routeFieldsForLink=(q:FlightRoute)=>({from:q.from.code,to:q.to.code,date:q.date,flight:q.flight,departure:q.departure});
function ownPath(u:URL,q:FlightRoute,tripId:string,fareId:string,booking:boolean) {
  const a=u.pathname.split("/");
  if (!secure(u,"www.wego.cn") || a[1]!=="flights" || a[2]!=="searches" ||
      !matchesHandoff(u,routeFieldsForLink(q)) ||
      a[4]!=="economy" || a[5]!=="1a:0c:0i" || a[6]!==tripId || a[7]!==fareId.replaceAll(".","_")) return false;
  if (booking) return a.length===9 && a[8]==="booking" && a[3]!.toUpperCase()===q.from.code+"-"+q.to.code+"-"+q.date;
  return a.length===8 && new RegExp("^c?"+q.from.code+"-c?"+q.to.code+"-"+q.date+"$").test(a[3]!) &&
    (!u.searchParams.has("wego_currency") || matches(u,"wego_currency","CNY"));
}

export function directLink(raw:unknown,q:FlightRoute,tripId:string,f:Vendor,optionId:string) {
  const link=handoff.safeParse(raw).data;
  if (!link || f.kind!=="wego" || !f.hasFareOptions || !f.handoffUrl ||
      (link.tripId && link.tripId!==tripId) || (link.fareId && link.fareId!==f.fareId) ||
      (link.fareOptionId && link.fareOptionId!==optionId)) return;
  const u=new URL(link.bookingUrl);
  if (!ownPath(new URL(f.handoffUrl),q,tripId,f.fareId,false) || !ownPath(u,q,tripId,f.fareId,true) ||
      !matches(u,"wego_currency","CNY") || !matches(u,"branded_fare",optionId)) return;
  return u.href;
}

type FareOption=z.infer<typeof fareOption>;
function terms(o:FareOption) {
  return [o.fareOptionId,o.name,o.baggage?.checked,o.baggage?.cabin,o.exchangeable,o.refundable,o.penalties];
}
function sameTerms(first:FareOption, second:FareOption) {
  return JSON.stringify(terms(first))===JSON.stringify(terms(second));
}

function priceChange(first:FareOption, next:FareOption) {
  if (first.price.total!==next.price.total) return "price";
  if ((first.price.totalTaxAmount??undefined)!==(next.price.totalTaxAmount??undefined)) return "tax";
  return "same";
}

async function bookable(read:Read,q:FlightRoute,searchId:string,tripId:string,f:Vendor,bags:number,flightKey:string):Promise<Fare[]> {
  const fare:Fare={seller:f.providerName,kind:f.kind,total:f.price.total};
  if (f.kind!=="wego") {
    const link=partnerLink(f,q,searchId);
    if (f.handoffUrl && !link) return [];
    if (link && !bags) fare.url=link;
    return [fare];
  }
  if (f.handoffUrl && !ownPath(new URL(f.handoffUrl),q,tripId,f.fareId,false)) return [];
  if (!f.hasFareOptions) return [fare];
  const lookup=async()=>readOptions(await read("flights_get_fare_options",{...market,fareId:f.fareId})
    .catch(()=>undefined),f.fareId,bags);
  const mismatch:Fare={...fare,withdrawn:true,totalMismatch:true};
  const initial=await lookup();
  const first=initial==="mismatch" ? await lookup() : initial;
  if (first==="mismatch") return [mismatch];
  if (!first) return [{...fare,withdrawn:true}];
  const eligible=(checkedWeight(first.option.baggage?.checked)??0)>=bags;
  let price=eligible ? await lookup() : first;
  if (price==="mismatch") return [mismatch];
  if (!price) return [{...fare,withdrawn:true}];
  const unchanged=sameTerms(first.option,price.option);
  const change=priceChange(first.option,price.option);
  if (eligible && unchanged && change!=="same") {
    if (initial==="mismatch") return [{...fare,withdrawn:true}];
    const latest=await lookup();
    if (latest==="mismatch") return [mismatch];
    if (!latest || !sameTerms(price.option,latest.option) || priceChange(price.option,latest.option)!=="same") {
      return [{...fare,withdrawn:true}];
    }
    price=latest;
  }
  const items=[price.option,...price.alternatives].map((o):Fare=>{
    const checked=o.baggage?.checked, kilos=checkedWeight(checked);
    return {...fare,total:o.price.total,...(o.price.totalTaxAmount!=null && {tax:o.price.totalTaxAmount}),
      option:{name:o.name,refundable:o.refundable,exchangeable:o.exchangeable,
        ...(checked && {checked}),...(kilos!==undefined && {kilos})}};
  });
  if (!eligible || !unchanged) return items;
  const best=items[0]!;
  best.recheck=change;
  if (best.recheck==="price") best.before=first.total;
  else if (!first.alternatives.length && !price.alternatives.length) best.before=f.price.total;
  const optionId=price.option.fareOptionId;
  const link=await read("flights_get_booking_link",{...routeFields(q),searchId,tripId,fareId:f.fareId,
    fareOptionId:[optionId],siteCode:"CN",currency:"CNY",locale:"zh",cabin:"economy",adults:1,
    children:0,infants:0}).catch(()=>undefined);
  const url=directLink(link,q,tripId,f,optionId);
  if (link && f.handoffUrl && !url) return [{...fare,withdrawn:true}];
  if (url) {
    best.url=url;
    const [id,...conditions]=terms(price.option);
    best.termsKey=productKey(f.providerCode,flightKey,"wego",[1,"economy","CNY",bags,...conditions]);
    best.productKey=productKey(f.providerCode,flightKey,f.fareId,[tripId,id,best.termsKey]);
  }
  return items;
}

export type SellerBatch = { reports:SellerReport[]; partial:boolean; candidates:number };

async function priceTrips(read:Read,snapshot:Snapshot,q:Route,bags:number,target?:Target) {
  const {id:searchId}=snapshot;
  const candidates=snapshot.trips.filter(t=>!target || ((xinjiang(q.from.code) || t.legs[0].departureTime===target.departure) &&
    t.legs[0].airlineCode===target.flight.slice(0,2)));
  const wide=candidates.length>24;
  const groups=new Map<string,SellerReport>();
  const conflicts=new Set<string>();
  let partial=snapshot.partial;
  let failed:unknown;
  type PricedOffer={ids:string[]; signature:string; items:Fare[]};
  const priced: ({report:SellerReport; offers:PricedOffer[]} | undefined)[]=[];
  const claims=new Map<string,string|null>();
  const brands:{total:number; price:()=>Promise<void>}[]=[];
  let cursor=0;
  let stopped=false;
  const request:Read=async(name,args)=>{
    if (stopped && !(failed instanceof Error && failed.name==="TimeoutError")) throw failed;
    try { return await read(name,args); }
    catch (error) {
      if (error instanceof Error && (error.name==="TimeoutError" || error.message==="HTTP_429" || error.name==="AbortError")) {
        failed=error;
        stopped=partial=true;
      }
      throw error;
    }
  };
  async function worker() {
    while (!stopped && cursor<candidates.length) {
      const index=cursor++;
      const t=candidates[index]!;
      if (snapshot.expiresAt<=Date.now()) throw new Error("STALE");
      let detail;
      try {
        const raw=await request("flights_get_trip",{...market,searchId,tripId:t.tripId});
        detail=readSellers(raw,q,t,target);
      } catch (e) {
        if (e instanceof Error && e.name==="AbortError") throw e;
        partial=true;
        failed=e;
        continue;
      }
      if (!detail) { partial=true; continue; }
      const {flight,departure,arrival,arrivalDate}=detail;
      const expiresAt=Math.min(snapshot.expiresAt,Date.parse(q.date+"T"+departure+":00+08:00"));
      if (expiresAt<=Date.now()) {
        if (target) throw new Error("STALE");
        partial=true;
        continue;
      }
      const flightKey=[q.from.code,q.to.code,q.date,flight,departure,arrivalDate,arrival].join("/");
      const report:SellerReport={flight,departure,arrival,arrivalDate,expiresAt,
        observedAt:Date.now(),fares:[],partial:detail.partial};
      const offers:PricedOffer[]=[];
      for (const f of detail.fares) {
        if (expiresAt<=Date.now()) break;
        const ids=[JSON.stringify([f.providerCode,f.fareId])];
        if (f.handoffUrl) ids.push(f.handoffUrl);
        const offer:PricedOffer={ids,signature:JSON.stringify([flightKey,f.price.total]),items:[]};
        offers.push(offer);
        const price=async()=>{
          const items=await bookable(request,{...q,flight,departure},searchId,t.tripId,f,bags,flightKey);
          if (!items.length || !f.handoffUrl || items.some(item=>item.withdrawn) ||
              (f.kind==="wego" && f.hasFareOptions && !items[0]?.url)) report.partial=true;
          offer.items=items;
          offer.signature+=JSON.stringify(items);
        };
        if (wide && f.kind==="wego" && f.hasFareOptions) {
          brands.push({total:f.price.total,price});
        } else {
          await price();
        }
      }
      priced[index]={report,offers};
    }
  }
  // A branded fare takes multiple requests. Read all sellers before spending the remaining time on these fares.
  const lanes=wide ? 4 : 2;
  await Promise.all(Array.from({length:lanes},worker));
  brands.sort((a,b)=>a.total-b.total);
  let nextBrand=0;
  await Promise.all(Array.from({length:lanes},async()=>{
    while (!stopped && nextBrand<brands.length) await brands[nextBrand++]!.price();
  }));
  for (const entry of priced) {
    if (!entry) continue;
    for (const {ids,signature,items} of entry.offers) {
      if (!items.length) entry.report.partial=true;
      for (const id of ids) {
        const previous=claims.get(id);
        claims.set(id,previous===undefined || previous===signature ? signature : null);
      }
    }
  }
  const included=new Set<string>();
  for (const result of priced) {
    if (!result) continue;
    const {report,offers}=result;
    for (const {ids,signature,items} of offers) {
      if (ids.some(id=>claims.get(id)!==signature)) { report.partial=true; continue; }
      if (ids.some(id=>included.has(id))) continue;
      for (const id of ids) included.add(id);
      report.fares.push(...items);
    }
    const key=report.flight+"/"+report.departure;
    const group=groups.get(key);
    if (!group) groups.set(key,report);
    else if (report.arrival!==group.arrival || report.arrivalDate!==group.arrivalDate) {
      if (target) throw new Error("DETAIL_MISMATCH");
      conflicts.add(key);
      partial=true;
    } else {
      group.partial ||= report.partial;
      group.observedAt=Math.min(group.observedAt,report.observedAt);
      group.fares.push(...report.fares);
    }
  }
  const now=Date.now();
  const reports:SellerReport[]=[];
  for (const [key,group] of groups) {
    if (group.expiresAt<=now) {
      if (target) throw new Error("STALE");
      partial=true;
      continue;
    }
    if (conflicts.has(key) || !group.fares.length) {
      partial=true;
      continue;
    }
    group.fares.sort((a,b)=>Number(!!a.withdrawn)-Number(!!b.withdrawn)||
      Number((a.option?.kilos??0)<bags)-Number((b.option?.kilos??0)<bags)||a.total-b.total);
    if (snapshot.repeatedSearch) group.repeatedSearch=true;
    group.partial ||= partial;
    reports.push(group);
  }
  if (failed && !reports.length) throw failed;
  return {reports,candidates:candidates.length,
    partial:partial || reports.some(r=>r.partial)};
}

export async function priceTrip(read:Read,snapshot:Snapshot,q:Route,target:Target,bags:number) {
  const {reports}=await priceTrips(read,snapshot,q,bags,target);
  if (!reports[0]) throw new Error("NO_SELLER");
  return reports[0];
}

export async function priceShortlist(read:Read,snapshot:Snapshot,q:Route,bags:number):Promise<SellerBatch> {
  return priceTrips(read,snapshot,q,bags);
}

let nextRead=0;
async function session(q:Route,parent:AbortSignal,fresh=false,budget=singleFlightBudget) {
  const deadline=Date.now()+budget;
  const signal=AbortSignal.any([parent,AbortSignal.timeout(budget)]);
  const send=await marketSession("https://mcp.wego.com/public-app/v1/mcp",signal);
  const read:Read=async(name,args)=>{
    signal.throwIfAborted();
    const now=Date.now();
    const wait=Math.max(0,nextRead-now);
    nextRead=now+wait+230;
    if (wait) await delay(wait,undefined,{signal}).catch(e=>{ throw signal.reason ?? e; });
    try { return await send(name,args); }
    catch (error) { throw signal.reason ?? error; }
  };
  const snapshot=await findTrips(read,q,signal,fresh,deadline);
  return {read,snapshot};
}

export async function wego(q:Route, target:Target, bags:number, parent:AbortSignal, fresh=false,budget=singleFlightBudget) {
  const {read,snapshot}=await session(q,parent,fresh,budget);
  const report=await priceTrip(read,snapshot,q,target,bags);
  parent.throwIfAborted();
  return report;
}

export async function wegoShortlist(q:Route,bags:number,parent:AbortSignal,budget=75000) {
  const {read,snapshot}=await session(q,parent,true,budget);
  const batch=await priceShortlist(read,snapshot,q,bags);
  parent.throwIfAborted();
  return batch;
}
