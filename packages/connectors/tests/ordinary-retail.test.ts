import assert from "node:assert/strict";
import test from "node:test";
import { route, readCtrip } from "../scripts/ordinary/sources.js";
import { tuniuList, tuniuDetails } from "../scripts/ordinary/tuniu.js";
import { flightQuery, vfList, vfDetails, vfCard, vfNavigation } from "../scripts/ordinary/variflight.js";
import { parseQuery, nextCandidate, splitOffers, shouldCompareAgain } from "../scripts/ordinary/retail.js";

const now = Date.parse("2026-12-16T18:30:00+08:00");
const q = route("PEK","SHA","2026-12-23");
const target = { flight:"HU7607", departure:"17:30" };

test("lead lookups require a specific target and known domestic channels", () => {
  const req={from:"PEK",to:"SHA",date:"2099-05-17",intent:"leads",target,platforms:["同程","飞猪"]};
  assert.deepEqual(parseQuery(req).platforms,req.platforms);
  for (const patch of [{target:undefined},{target:{...target,mode:"compare"}},{platforms:undefined},
    {platforms:[]},{platforms:["途牛"]},{platforms:["Trip.com"]},{intent:"refresh"}]) {
    assert.throws(()=>parseQuery({...req,...patch}));
  }
});
const tn = { flightNumber:target.flight, type:"直飞", departureAirport:"首都", arrivalAirport:"虹桥",
  departureTime:"2026-12-23 17:30", arrivalTime:"2026-12-23 19:40" };
const product = { basePrice:"450", totalTax:"200", cabinClass:"经济舱", cabinPriceId:"fixture",
  remainingSeats:"9", cabinClassCodes:"Y", buyCondition:"null", saleControl:["null"] };

test("Tuniu filters airport substitutions, identifies stopovers and requires unsold inventory", () => {
  const sample = { ...tn, ...product };
  const r = tuniuList({ successCode:true, data:[sample, { ...sample, departureAirport:"大兴" },
    { ...sample, type:"经停", flightNumber:"CA1000" }, { ...sample, remainingSeats:0 }] }, q, now);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0]?.subtotal, 65000);
  assert.equal(r.stops[0]?.flight,"CA1000");
  assert.equal(tuniuList({ successCode:true, data:[sample] },q, Date.parse("2026-12-24")).rows.length,0);
});

test("one adult cannot receive group fare, conditional offers stay separate from general quotes", () => {
  const r = { successCode:true, flightInfo:[tn], cabinInfo:[
    { ...product, basePrice:"390", saleControl:["限3-9人可订，该产品不适用"] },
    { ...product, basePrice:"420", buyCondition:"首乘专享" }, product,
    { ...product, basePrice:"400", saleControl:["仅限当日注册"] },
    { ...product, basePrice:"300", remainingSeats:0 }, { ...product, totalTax:null },
  ].map((row,i)=>({...row,cabinPriceId:"fixture"+i})) };
  const result = tuniuDetails(r,q,target,now);
  const grouped = splitOffers("途牛", result.offers);
  assert.deepEqual(grouped.offers.map(o => o.subtotal), [65000]);
  assert.deepEqual(grouped.restricted.map(o => o.subtotal), [60000,62000]);
  assert.ok(!JSON.stringify(result).includes("fixture"));
  assert.throws(() => tuniuDetails(r,q,{ ...target, departure:"17:31" },now), /MISMATCH/);
  assert.throws(() => tuniuDetails({ ...r, flightInfo:[{ ...tn, type:"经停" }] },q,target,now), /STOPOVER/);
});

const segment = { flight_no:target.flight, dep_airport:q.from.code, arr_airport:q.to.code,
  dep_time:tn.departureTime, arr_time:tn.arrivalTime };
const leg = { type:"direct", transfers:0, seats:9, segments:[segment] };
const row = { flight_nos:[target.flight], option_id:"F_fixture", currency:"CNY", adult_total:650, legs:[leg] };

test("filter impossible domestic flight schedules without losing a real overnight crossing",()=>{
  for (const arrivalTime of ["2026-12-23 02:35","2027-02-31 19:40","2026-12-24 17:30","2026-12-24 19:40","2026-12-24 01:55"]) {
    const expected=Number(arrivalTime==="2026-12-24 01:55");
    const list=tuniuList({successCode:true,data:[{...tn,...product,arrivalTime}]},q,now);
    assert.equal(list.rows.length,expected);
    const vf=vfList({rows:[{...row,legs:[{...leg,segments:[{...segment,arr_time:arrivalTime}]}]}]},q,now);
    assert.equal(vf.rows.length,expected);
  }
});
const card = {
  option_id:row.option_id, unavailable:false, expires_at:"2026-12-16 18:35:06",
  card: { price:{ amount:450, currency:"CNY" }, dep:{ date:q.date, airport_code:"PEK", time:"17:30" }, arr:{ date:q.date, airport_code:"SHA", time:"19:40" },
    flights:[{ flight_no:target.flight, dep_time:"17:30", arr_time:"19:40" }],
    stop:{ count:0, type:"direct", cities:[] } },
};

test("a single segment marked direct can still have a technical stop or an expired quote", () => {
  const result = vfList({ rows:[row, { ...row, legs:[{ ...leg, transfers:1 }] },
    { ...row, currency:"USD" }, { ...row, legs:[{ ...leg, segments:[{ ...segment, arr_airport:"PVG" }] }] }] },q,now);
  assert.equal(result.rows.length,1);
  const flight = result.rows[0]!;
  assert.equal(vfCard(card,q,flight,now).expiry,now + 306000);
  assert.throws(() => vfCard({ ...card, card:{ ...card.card, stop:{count:1,type:"stop",cities:["JGN"]} } },q,flight,now),/STOPOVER/);
  assert.throws(() => vfCard(card,q,flight,now + 306000), /STALE/);
  assert.throws(() => vfCard({ ...card, option_id:"F_other" },q,flight,now),/MISMATCH/);
});

test("conflicting totals, conditions or sold-out responses cannot identify one Tuniu ticket",()=>{
  for(const other of [{basePrice:290},{totalTax:195,basePrice:455},{remainingSeats:0},{buyCondition:"新客专享"}]) {
    const clear={...product,cabinPriceId:"other",basePrice:470};
    const rows=[product,{...product,...other},clear,clear];
    for (const cabinInfo of [rows,[...rows].reverse()]) {
      const d=tuniuDetails({successCode:true,flightInfo:[tn],cabinInfo},q,target,now);
      assert.deepEqual(d.offers.map(p=>p.subtotal),[67000]);
    }
  }
});

test("VariFlight confirms the same segment and independently balanced amounts", () => {
  const prices = { currency:"CNY", adult:{ fare:450, fuel:150, tax:50, amount:650 } };
  const seg = { segment_type:"flight", trip_no:target.flight, seats:8, seat_or_cabin:"U", unit_prices:prices };
  const entry = { option_id:"C_fixture", name:"经济舱产品", cabin_class:"Economy", seats:9, unit_prices:prices,
    segment_prices:[seg], baggage_allowance:{ checked:"20kg" } };
  const r = vfDetails({ products:[entry, { ...entry, seats:0 }, { ...entry, segment_prices:[{ ...seg, trip_no:"HU7605" }] },
    { ...entry, unit_prices:{ ...prices, adult:{ ...prices.adult, amount:620 } } },
    { ...entry, unit_prices:{ ...prices, adult:{ ...prices.adult, fare:460, amount:660 } } }]
      .map((row,i)=>({...row,option_id:"C_fixture"+i})) }, target, now);
  assert.equal(r.offers.length,1);
  assert.equal(r.offers[0]?.subtotal,65000);
  assert.equal(r.offers[0]?.seats,8);
  assert.equal(r.offers[0]?.fuel,15000);
  const lower={...prices,adult:{...prices.adult,fare:290,amount:490}};
  const cheaper={...entry,unit_prices:lower,segment_prices:[{...seg,unit_prices:lower}]};
  const fallback={...entry,option_id:"C_fallback"};
  for(const products of [[entry,cheaper],[cheaper,entry],[entry,{...entry,seats:0}],[entry,{...entry,notices:["新客"]}]]) {
    const d=vfDetails({products:[...products,fallback,fallback]},target,now);
    assert.deepEqual(d.offers.map(p=>p.subtotal),[65000]);
  }
  assert.ok(!JSON.stringify(r).includes("fixture"));
});

test("no raw queries or untrusted booking redirects and an unverified lead cannot undercut a subtotal", () => {
  assert.throws(() => flightQuery(q,{ ...target, flight:"x' OR 1=1" }));
  assert.throws(() => parseQuery({ from:"PEK",to:"SHA",date:"2020-01-01" }));
  assert.throws(() => readCtrip('{"error":"Per-IP daily limit exceeded (30)."}',q),/DAILY_LIMIT/);
  const nav = { page_name:"cabinDomestic", url:"https://ticket.variflight.com/cabin" };
  assert.equal(vfNavigation(nav,q,target),nav.url);
  const good=nav.url+"#/cabinDomestic?flightNo=HU7607&depAirport=PEK&arrAirport=SHA&date=20261223&currency=CNY";
  assert.equal(vfNavigation({...nav,url:good},q,target),good);
  for (const url of ["https://ticket.variflight.com.invalid", "http://ticket.variflight.com", "https://a@ticket.variflight.com",
    good.replace("HU7607","MU2269"),good.replace("PEK","XIY"),good.replace("SHA","SZX"),
    good.replace("20261223","20261224"),good+"&currency=USD",nav.url+"?flight_no=CA1515",
    nav.url+"?dep_time=17:31",nav.url+"?arrivalAirportCode=PVG"]) {
    assert.equal(vfNavigation({ ...nav,url },q,target), undefined);
  }
  assert.deepEqual(nextCandidate([{ ...target, source:"飞常准",subtotal:65000 },
    { ...target,flight:"CA1000",source:"携程",listed:20000 }],Infinity),target);
});

test("a rise or a failed recheck triggers a second candidate without treating other sources' face values as full prices", () => {
  const next = { ...target, source:"途牛" as const, subtotal:76000 };
  assert.equal(shouldCompareAgain(87000,next),true);
  assert.equal(shouldCompareAgain(Infinity,next),true);
  assert.equal(shouldCompareAgain(65000,next),false);
  assert.equal(shouldCompareAgain(87000,{ ...target, source:"同程",listed:44700 }),false);
});
