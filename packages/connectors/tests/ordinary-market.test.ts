import assert from "node:assert/strict";
import test from "node:test";
import { marketList, bindMarket } from "../scripts/ordinary/market.js";
import { route } from "../scripts/ordinary/sources.js";

const q=route("XIY","SZX","2026-12-23");
const observed_at="2026-12-16T12:01:43.286606887Z";
const now=Date.parse(observed_at)+60000;
const price={currency:"CNY",amount:550};
const quote={price,price_scope:"party",observed_at,seller:"Spring"};
const leg={airline:"春航",from:"XIY",to:"SZX",departure:"2026-12-23T23:05",arrival:"2026-12-24T01:55",flight_number:"9C 8760"};
const ref={vertical:"flight",offer_id:"private-offer",expires_at:"2026-12-16T13:01:43Z"};
const hit={...quote,offer_id:ref.offer_id,departure_date:q.date,origin:"XIY",destination:"SZX",
  passengers:{adults:1},outbound_legs:1,stops:0,cabin:"economy",legs:[leg],baggage:{checked_included:false}};
const data={currency:"CNY",vertical:"flight",freshness:{ttl_seconds:900},results:[hit]};
const scope={...ref,summary:hit,quotes:[quote]};
const link={...quote,url:"https://www.google.com/travel/clk/f?u=sample",status:"ready",link_scope:"exact_offer"};
const handoff={...ref,status:"ready",links:[link]};
const first=marketList(data,q,now).hits[0]!;

test("a consistent party quote with a seller redirect is not a checkout or a second price observation",()=>{
  const result=bindMarket(first,{...scope,summary:{...hit,observed_at:new Date(now).toISOString()}},handoff,0,now);
  assert.equal(first.row.flight,"9C8760");
  assert.equal(first.row.arrivalDate,"2026-12-24");
  assert.equal(result?.observedAt,Date.parse(observed_at));
  assert.equal(result?.expiresAt,Date.parse(observed_at)+900000);
  assert.equal(result?.total,55000);
  assert.equal(result?.seller,"Spring");
  assert.equal(result?.url,link.url);
  assert.doesNotMatch(JSON.stringify([result,first.row]),/private-offer|verified|seller_repriced/);
  const generic=bindMarket(first,scope,{...handoff,links:[{...link,url:"https://www.google.com/travel/flights?tfs=sample"}]},0,now);
  assert.equal(generic?.seller,"Spring");
  assert.equal(generic?.url,undefined);
});

test("foreign currencies, stale itineraries, stops and misleading baggage must not become qualifying offers",()=>{
  for(const invalid of [{price:{amount:99,currency:"USD"}},{price_scope:"person"},{cabin:"premium_economy"},
    {passengers:{adults:1,children:1}},{legs:[leg,leg]},{legs:[{...leg,from:"PKX"}]},{destination:"CAN"},
    {departure_date:"2026-12-24"},{stops:1},{legs:[{...leg,arrival:"2026-12-23T16:00"}]}]){
    assert.equal(marketList({...data,results:[{...hit,...invalid}]},q,now).hits.length,0);
  }
  assert.equal(marketList(data,q,now+900000).hits.length,0);
  const misleading={...hit,baggage:{checked_included:false,checked_weight_kg:20}};
  const second=marketList({...data,results:[misleading]},q,now).hits[0]!;
  assert.equal(second.row.market.includedKg,0);
  assert.equal(bindMarket(second,{...scope,summary:misleading},handoff,20,now),undefined);
});

test("mismatched seller, link, price or flight and expired details cannot supply a handoff",()=>{
  for(const change of [{seller:"Other"},{price:{amount:549,currency:"CNY"}},{link_scope:"route"},{status:"pending"},
    {url:"https://www.google.com.invalid/travel/clk/f?u=a"},{url:"https://a@www.google.com/travel/clk/f?u=a"},
    {url:"http://www.google.com/travel/clk/f?u=1"},{url:"https://www.google.com/url?u=1"}]){
    assert.equal(bindMarket(first,scope,{...handoff,links:[{...link,...change}]},0,now),undefined);
  }
  for(const change of [{offer_id:"other"},{summary:{...hit,legs:[{...leg,flight_number:"9C 8754"}]}},
    {summary:{...hit,legs:[{...leg,arrival:"2026-12-24T02:40"}]}},{summary:{...hit,baggage:{checked_included:true,checked_weight_kg:20}}},
    {quotes:[{...quote,price:{amount:999,currency:"CNY"}}]},{expires_at:observed_at}]){
    assert.equal(bindMarket(first,{...scope,...change},handoff,0,now),undefined);
  }
  assert.equal(bindMarket(first,scope,{...handoff,offer_id:"wrong"},0,now),undefined);
  assert.equal(bindMarket(first,scope,handoff,0,now+900000),undefined);
});
