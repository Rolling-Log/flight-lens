import { setTimeout as pause } from "node:timers/promises";
import { empty, expireItems, followPlan, grouped, keyOf, recheckLimit, sellerMatches, update, withSellers } from "./board.js";
import { flightLeads, parseQuery, search, type SearchEvent } from "./retail.js";
import { domesticLeads } from "./quote.js";
import { wego, wegoShortlist } from "./wego.js";

const args = process.argv.slice(2);
const [from, to, date, kg = "0", flight, departure] = args.filter(s => s !== "--follow" && s !== "--seller");
if (!from || !to || !date || Boolean(flight) !== Boolean(departure)) {
  throw new Error("用法：node --conditions=development --import tsx scripts/ordinary/run.ts PEK SHA YYYY-MM-DD [公斤 [航班号 HH:mm]] [--follow] [--seller]");
}
const {query, bags, target} = parseQuery({ from, to, date, bags:Number(kg),
  target:flight && {flight,departure} });
const started = Date.now();
let board = empty;
const emit = (event: SearchEvent) => {
  board = update(board,event);
};
const survey=args.includes("--seller") && !target ?
  wegoShortlist(query,bags,AbortSignal.timeout(80000)).catch(()=>null) : undefined;
const signal=AbortSignal.timeout(60000);
await Promise.all([
  search(query,signal,emit,target,bags),
  target && flightLeads(query,target,[...domesticLeads],signal).then(events=>events.forEach(emit)),
]);
const batch=await survey;
if (batch) board=withSellers(board,batch,Date.now(),undefined,bags);
if (batch===null) board={...board,notes:{...board.notes,Wego:"暂未取得报价"}};
let compared=0;
while (args.includes("--follow")) {
  const now=Date.now();
  const plan=followPlan(grouped(expireItems(board,date,now),bags),board.queue,
    board.progress?.retryAt ?? started,!target && compared<4,now);
  if (!plan || plan.retryAt + 60000 >= started + 300000) break;
  await pause(Math.max(0,plan.retryAt - Date.now() + 350));
  if (plan.mode!=="tuniu" || !board.queue.some(item=>keyOf(item.target)===keyOf(plan.target))) compared++;
  const pick={...plan.target,mode:plan.mode,benchmark:recheckLimit(grouped(expireItems(board,date,Date.now()),bags),Date.now())};
  await search(query,AbortSignal.timeout(60000),emit,pick,bags);
}
const current=expireItems(board,date,Date.now());
const selected=target ?? grouped(current,bags).find(g=>!g.conflict && (g.prices.length || g.bestMarket))?.flight;
const result=args.includes("--seller") && selected && Date.now()+56000<started+300000
  ? current.reports?.[keyOf(selected)] ?? await wego(query,selected,bags,AbortSignal.timeout(56000))
    .catch(e=>({flight:selected.flight,error:e instanceof Error && ["NO_SELLER","STALE"].includes(e.message) ? e.message : "UNAVAILABLE"}))
  : undefined;
const now = Date.now();
board = now < started + 300000 ? expireItems(board,date,now) : empty;
const groups = grouped(board,bags);
const seller=!result || "error" in result ? result
  : result.expiresAt<=now || now>=started+300000 ? {flight:result.flight,error:"STALE"}
  : !groups.some(g=>sellerMatches(g,result)) ? {flight:result.flight,error:"DETAIL_MISMATCH"}
  : {flight:result.flight,departure:result.departure,arrival:result.arrival,arrivalDate:result.arrivalDate,partial:result.partial,
      expiresAt:new Date(result.expiresAt).toISOString(),
      quotes:result.fares.filter(f=>!f.withdrawn).map(f=>({seller:f.seller,listedFen:f.before,quoteFen:f.total,taxFen:f.tax,
        option:f.option,recheck:f.recheck,
        handoff:f.url ? (f.option ? "option" : "partner") : undefined}))};
const cabins = groups.flatMap(g => g.prices.filter(p => p.checked).map(p => {
  const d = g.details![p.source]!, o = d.offers[0]!;
  return { flight:g.key, source:p.source, arrival:d.arrival, cabin:o.cabin, name:o.brand ?? o.label,
    baggage:o.baggage, seats:o.seats, fareFen:o.fare, taxAndFuelFen:o.taxes+(o.fuel ?? 0),
    cabinTotalFen:o.subtotal, observedAt:new Date(d.observedAt).toISOString(), repeat:d.recheck?.status,
    previousFen:d.recheck?.previousSubtotal };
})).sort((a,b) => a.cabinTotalFen - b.cabinTotalFen);
const market = groups.flatMap(g => g.bestMarket ?
  [{flight:g.key, seller:g.bestMarket.seller, quoteFen:g.bestMarket.total, includedKg:g.bestMarket.includedKg}] : [])
  .sort((a,b) => a.quoteFen - b.quoteFen);
console.log(JSON.stringify({from,to,date,bags,startedAt:new Date(started).toISOString(),seconds:Math.ceil((now-started)/1000),
  sources:board.notes, flights:groups.length, excluded:board.excluded, pending:groups.filter(g=>!g.details).length,
  cabins, market:market.slice(0,3), conflicts:groups.filter(g=>g.conflict).map(g=>g.key),
  deferred:followPlan(groups,board.queue,now,false)?.target.flight, seller, checkoutTotalFen:null,
  ...(target && { leads:groups.find(g=>g.key===keyOf(target))?.leads.map(r=>({
    source:r.source, listedFen:r.listed, baggage:r.baggage, hasLink:!!r.url })),
    errors:Object.values(board.details[keyOf(target)] ?? {}).flatMap(d=>d.error?[d.source + " " + d.error]:[]) })
},null,2));
if (!cabins.length) process.exitCode = 1;
