import { fareStream } from "../src/fare-stream.js";
import test from "node:test";
import assert from "node:assert/strict";
import { offerSchema, searchIntentSchema } from "@flight-lens/contracts";
import { summarizeSearch } from "@flight-lens/domain";
import { empty, grouped, update } from "../app/ordinary/board.js";
import { allowSearch, limitSearch } from "../src/ordinary-access.js";
import { directFields, directReports, cabinOffers, matchingGroups } from "../src/ordinary-results.js";
import { isOfferVisible } from "../src/offer-visibility.js";

const date="2027-01-22";
const intent=searchIntentSchema.parse({
  schemaVersion:"1", tripType:"one_way", origin:{kind:"airport",code:"XIY"},
  destination:{kind:"airport",code:"SZX"}, departureDate:date, minimumCheckedBaggageKg:0,
});
const target={flight:"MU2269",departure:"08:35",arrival:"11:25",arrivalDate:date};
const time=Date.parse("2026-12-17T08:00:00+08:00");
const list=update(empty,{type:"list",source:"飞常准",note:"返回 1 班",rows:[{...target,source:"飞常准",subtotal:60000}]});
const board=update(list,{type:"detail",detail:{...target,source:"飞常准",observedAt:time,
  expiresAt:time+180000,offers:[{fare:41000,taxes:5000,fuel:15000,subtotal:61000,seats:9,conditions:[]}],restricted:[]}});

test("only a domestic, single-airport adult economy journey opens direct fares by default",()=>{
  assert.deepEqual(directFields(intent),{from:"XIY",to:"SZX",date,bags:0});
  assert.equal(directFields({...intent,adults:2}),undefined);
  assert.equal(directFields({...intent,cabin:"business"}),undefined);
  assert.equal(directFields({...intent,tripType:"round_trip"}),undefined);
  assert.equal(directFields({...intent,destination:{kind:"city",code:"BJS"}}),undefined);
  assert.equal(directFields({...intent,destination:{kind:"airport",code:"NRT"}}),undefined);
});

test("checked fares are displayable and saveable, but never promise a checkout price",()=>{
  const fields=directFields(intent)!;
  assert.equal(cabinOffers(grouped(list),fields,time).length,0);
  const offers=cabinOffers(grouped(board),fields,time);
  assert.equal(offers.length,1);
  const quote=offerSchema.parse(offers[0]);
  assert.equal(quote.totalPrice.amountMinor,61000);
  assert.equal(quote.priceComponents.reduce((sum,p)=>sum+p.amountMinor,0),61000);
  const reports=directReports(board,grouped(board),time,false,time+10000);
  const merged=summarizeSearch(intent,offers,reports,[],"test");
  assert.equal(merged.disclosure.successfulSources,1);
  assert.equal(isOfferVisible(merged.offers[0]),true,JSON.stringify(merged.offers[0]?.incomparabilityReasons));
  assert.equal(merged.lowestComparableOfferId,null);
  assert.equal(isOfferVisible({...quote,incomparabilityReasons:["CHECKOUT_PENDING","OVER_BUDGET"]}),false);
});

test("filters respect time and budget even when a cheaper listed fare exists",()=>{
  const capped={...intent,budget:{amountMinor:60000,currency:"CNY"}};
  assert.equal(matchingGroups(board,0,{...intent,departureTime:{earliest:"09:00"}}).length,0);
  assert.equal(matchingGroups(board,0,capped).length,0);
  assert.equal(matchingGroups(board,0,intent).length,1);
  const market=update(board,{type:"list",source:"RouteAnyDay",note:"",rows:[
    {...target,source:"RouteAnyDay",market:{total:58000,observedAt:time,expiresAt:time+80000}}]});
  const [g]=matchingGroups(market,0,capped);
  assert.equal(g.bestMarket?.total,58000);
  assert.equal(g.prices.length,0);
  assert.equal(g.group,1);
  assert.equal(cabinOffers([g],directFields(intent)!,time).length,0);
});

test("excluded flights do not count as successful direct matches",()=>{
  const excluded=update(board,{type:"exclude",target,reason:"经停"});
  const reports=directReports(excluded,grouped(excluded),time,false,time+2000);
  assert.equal(reports[0].offerCount,0);
  assert.equal(reports[0].state,"empty");
});

test("same-origin search and per-client throttling",()=>{
  assert.equal(allowSearch("https://flightlens.cn","flightlens.cn"),true);
  assert.equal(allowSearch("https://example.com","flightlens.cn"),false);
  assert.equal(allowSearch(null,"flightlens.cn"),false);
  assert.equal(allowSearch("https://flightlens.cn.example.com","flightlens.cn.example.com"),false);
  assert.equal(allowSearch("https://deploy-preview-1--flight-lens-staging.netlify.app","deploy-preview-1--flight-lens-staging.netlify.app"),true);
  for(let i=0;i<30;i++) assert.equal(limitSearch("one",1),0);
  assert.equal(limitSearch("one",2),60);
  assert.equal(limitSearch("two",2),0);
  assert.equal(limitSearch("one",60001),0);
});

test("completion, failure and client disconnect tolerate late aborts",async()=>{
  for(const mode of ["done","failed","cancel","timeout"]) {
    const stop=new AbortController(), request=new AbortController();
    const signal=AbortSignal.any([request.signal,stop.signal]);
    const stream=fareStream(signal,stop,async emit=>{
      if (mode==="failed") throw new Error();
      if (mode==="done") return emit({type:"done"});
      await new Promise<void>(resolve=>signal.addEventListener("abort",()=>resolve(),{once:true}));
    });
    if (mode==="done") assert.deepEqual(JSON.parse(await new Response(stream).text()),{type:"done"});
    if (mode==="failed") await assert.rejects(new Response(stream).text(),/查询中断/);
    if (mode==="cancel") { await stream.cancel(); assert.ok(stop.signal.aborted); }
    request.abort();
    if (mode==="timeout") assert.equal(await new Response(stream).text(),"");
  }
  await new Promise<void>(resolve=>setImmediate(resolve));
});
