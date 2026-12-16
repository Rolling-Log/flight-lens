import assert from "node:assert/strict";
import { test } from "node:test";
import { probe, probeFlight, flightKey } from "../scripts/ordinary/probe.js";
import {
  ctripQuery, matches, readCtrip, readKiwi, readTongcheng, readTrip, route, type Candidate,
} from "../scripts/ordinary/sources.js";
import { checkTotal } from "../scripts/ordinary/verify.js";

const request = route("PEK", "SHA", "2026-12-23");
const lead: Candidate = { source: "Trip.com", flight: "HU7607", from: "PEK", to: "SHA",
  date: request.date, departure: "17:30", listedCny: 492 };

test("targeted domestic searches skip covered sources, deduplicate and reject adjacent flights", async () => {
  const date="2099-05-17";
  const q=route("PEK","SHA",date);
  const flight={ flight:lead.flight, departure:lead.departure };
  const row = {...lead, date, source:"飞猪" as const};
  const calls:string[]=[];
  const reports=await probeFlight(q,flight,["飞猪","飞猪","携程"],new AbortController().signal,{
    飞猪:async(request,target)=>{
      calls.push("飞猪");
      assert.equal(request.from.code,"PEK");
      assert.deepEqual(target,flight);
      return {received:5,items:[row,{...row,from:"PKX"},{...row,flight:"CA1200"},
        {...row,departure:"17:31"},{...row,date:"2099-05-18"}]};
    },
    携程:async()=>{calls.push("携程");throw new Error("DAILY_LIMIT");},
    同程:async()=>{calls.push("同程");return {received:0,items:[]};},
  });
  assert.deepEqual(calls,["飞猪","携程"]);
  assert.deepEqual(reports[0]!.candidates,[row]);
  assert.equal(reports[1]!.error,"DAILY_LIMIT");
});

test("airport, date and time take precedence over city labels and low fares", () => {
  assert.throws(() => route("PEK", "NRT", request.date));
  assert.throws(() => route("PEK", "SHA", "2026-02-29"));
  assert.equal(matches(request, lead), true);
  for (const change of [{ from: "PKX" }, { to: "PVG" }, { date: "2026-12-24" },
    { flight: "" }, { departure: "24:00" }, { listedCny: 0 }]) {
    assert.equal(matches(request, { ...lead, ...change }), false);
  }
});

test("the Tongcheng reader requires an actual airport pair and ignores unsafe redirects", () => {
  const f = { flightNo: "HU7607", depAirportCode: "PEK", arrAirportCode: "SHA", depDate: request.date,
    depTime: "17:30", directFlag: "DIRECT", stopCount: null, price: "450", airportTax: null,
    adultSurcharge: null, redirectUrl: "https://s.ly.com.invalid/demo" };
  const flightList = [f, { ...f, stopCount: 1 }, { ...f, directFlag: "TRANSFER" },
    { ...f, depAirportCode: "PKX" }];
  const found = readTongcheng({ code: 0, data: { code: "0", data: { flightDataList: [{ flightList }] } } });
  assert.equal(found.received, 4);
  assert.deepEqual(found.items.filter(c => matches(request, c)), [
    { ...lead, source: "同程", listedCny: 450, url: undefined },
  ]);
  const row={...f,arrTime:"19:48"};
  const partial=readTongcheng({code:0,data:{code:0,data:{flightDataList:[{flightList:[row]}]}}});
  assert.equal(partial.items[0]?.arrival,"19:48");
  assert.equal(partial.items[0]?.arrivalDate,undefined);
});

test("Ctrip city codes alone cannot establish the airport, and time windows stay on the day", () => {
  const text = "##### [海航](<https://m.ctrip.com/html5/flight/pages/middle?triptype=1&dcode=BJS&acode=SHA" +
    "&ddate=2026-12-23&dfltno=HU7607&cabin=ECONOMY&price=450>)\n- 起飞：北京 首都T2 17:30\n- 到达：上海 虹桥T2 19:40";
  const accepted = (s: string) => readCtrip(s, request).items.filter(c => matches(request, c));
  assert.equal(accepted(text)[0]?.listedCny, 450);
  assert.equal(accepted(text.replace("虹桥", "浦东")).length, 0);
  assert.equal(accepted(text.replace("首都", "大兴")).length, 0);
  assert.equal(accepted(text + "\n经停").length, 0);
  assert.equal(accepted(text.replace("19:40","12 月 24 日 19:40")).length,0);
  assert.equal(accepted(text.replace("17:30","12月24日 17:30")).length,0);
  assert.equal(accepted(text.replace("19:40","12月24日 01:15"))[0]?.arrivalDate,"2026-12-24");
  assert.equal(accepted(text.replace("19:40","01:15 +1天"))[0]?.arrivalDate,"2026-12-24");
  assert.equal(accepted(text.replace("19:40","2026-12-23 19:40"))[0]?.arrivalDate,request.date);
  const lastDay=text.replace(request.date,"2026-12-31").replace("19:40","01月01日 03:20");
  assert.equal(readCtrip(lastDay,route("PEK","SHA","2026-12-31")).items[0]?.arrivalDate,"2027-01-01");
  assert.match(ctripQuery(request, lead), /17:20到17:45.*HU7607/);
  assert.match(ctripQuery(request, { ...lead, departure: "00:05" }), /00:00到00:20/);
  assert.match(ctripQuery(request, { ...lead, departure: "23:54" }), /23:44到23:59/);
});

test("a Kiwi service error is different from an empty list, and wrong-airport options are excluded", () => {
  const response = { currency: "CNY", passengers: { adults: 1, infants: 0, children: 0 }, itineraries: [] };
  assert.equal(readKiwi(response).received, 0);
  assert.throws(() => readKiwi({ ...response, error: "retry later" }));
  assert.throws(() => readKiwi({ ...response, currency: "USD" }));
  const items = readKiwi({ ...response, itineraries: ["SHA", "PVG"].map(to => ({
    tripType: "oneway", price: 599, baggage:{ checkedBag:to==="SHA"?0:1 }, outbound: { stops: 0, cabinClass: "Economy",
      segments: [{ from: "PEK", to, departureTime: "2026-12-23T17:30:00",
        flightNumber: "HU7607", cabinClass: "Economy" }] },
  })) });
  assert.equal(items.received, 2);
  assert.deepEqual(items.items.map(c=>c.baggage),["不含托运","托运 1 件，限重待核"]);
  assert.equal(items.items.filter(c => matches(request, c)).length, 1);
});

test("Trip.com cached unit prices remain leads, with cache age preserved", () => {
  const deal = { productType: "flight", tripType: "OW", currency: "CNY", cabinLabel: "经济舱",
    currentPrice: 492, priceBasis: "ADULT_UNIT_PRICE", cacheAgeSeconds: 394, journeys: [{
      departure: { airportCode: "PEK" }, arrival: { airportCode: "SHA" },
      departureTime: "2026-12-23T17:30:00", connectionCount: 0,
      segments: [{ flightNumber: "HU7607", stopCount: 0 }],
    }] };
  const r = readTrip({ code: "SUCCESS", data: { deals: [deal, { ...deal, currency: "USD" }] } });
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0]?.cacheSeconds, 394);
  assert.equal(flightKey(r.items[0]!), flightKey(lead));
});

test("a missed flight triggers an exact follow-up even when another provider fails", async () => {
  const rows = (...items: Candidate[]) => ({ received: items.length, items });
  const found = await probe(request, {
    "Trip.com": async () => rows(lead, lead),
    "飞猪": async (_,target) => target ? rows({ ...lead,source:"飞猪",listedCny:448 },
      {...lead,source:"飞猪",departure:"12:15",listedCny:320}) : rows(),
    "同程": async (_, target) => target
      ? rows({ ...lead, source: "同程", listedCny: 450 }, { ...lead, source: "同程", departure: "17:40" })
      : rows({ ...lead, source: "同程", flight: "SC5402", departure: "11:00", listedCny: 823 }),
    "携程": async () => rows({ ...lead, source: "携程", flight: "HU7601", departure: "07:25", listedCny: 570 }),
    Kiwi: async () => { throw new Error("HTTP 429"); },
  });
  assert.equal(found.firstPass.find(r => r.source === "Kiwi")?.state, "failed");
  assert.equal(found.firstPass.find(r => r.source === "Trip.com")?.candidates.length, 1);
  assert.equal(found.distinctFlightNumbersAndTimes, 3);
  const result = found.followUps.find(r => r.source === "同程")!;
  assert.equal(result.excluded, 1);
  assert.equal(result.candidates[0]?.listedCny, 450);
  const fliggy=found.followUps.find(r=>r.source==="飞猪")!;
  assert.equal(fliggy.flight,lead.flight);
  assert.equal(fliggy.excluded,1);
  assert.deepEqual(fliggy.candidates.map(c=>c.listedCny),[448]);
  assert.equal(found.followUps.find(r => r.source === "携程")?.state, "no_exact_match");
  assert.equal(found.priceEvidence, "listed_only");
});

const selection = { source: "同程", flightKey: "2026-11-06/PEK/SHA/MU5102/08:00",
  productId: "V-test", requestId: "test-1", adults: 1, requiredKg: 20 };
const example = { ...selection, stage: "seller_repriced", currency: "CNY", checkedAt: 10, expiresAt: 20,
  handoffSeller:selection.source,handoffCurrency:"CNY",handoffPrice:80300,
  eligible: true, baggageCovered: true, includedKg: 20, addedKg: 0, seats: 1, handoffProductId: selection.productId,
  fare: 66300, taxes: 14000, mandatoryFees: 0, requiredBags: 0, appliedDiscount: 0, sellerTotal: 80300 };

test("MU5102 historical display totals and an inferred subtotal never certify a purchase", () => {
  for (const row of [
    { source: "携程", fare: 70000, taxes: 5000 + 9000, sellerTotal: 84000 },
    { source: "同程", fare: 66300, taxes: 5000 + 9000, sellerTotal: 80300 },
    { source: "飞猪", fare: 66000, taxes: 14000, sellerTotal: null },
  ]) {
    const form = { ...example, ...row, stage: "passenger_form", eligible: undefined };
    assert.equal(checkTotal({ ...selection, source: row.source }, form, 12).status, "incomplete");
  }
  assert.equal(checkTotal(selection, lead, 12).status, "incomplete");
  assert.equal(checkTotal(selection, { ...example, sellerTotal: null }, 12).status, "incomplete");
});

test("synthetic repricing proof must bind the same product, request, eligibility and amount", () => {
  const check = (changes: object) => checkTotal(selection, { ...example, ...changes }, 12);
  assert.deepEqual(check({}), { status: "repriced", totalFen: 80300 });
  assert.deepEqual(check({ stage: "checkout" }), { status: "verified", totalFen: 80300 });
  assert.deepEqual(check({ includedKg: 0, addedKg: 20, requiredBags: 8000, appliedDiscount: 2000, mandatoryFees: 1000, sellerTotal: 87300, handoffPrice:87300 }),
    { status: "repriced", totalFen: 87300 });
  for (const change of [{ source: "携程" }, { requestId: "other" }, { adults: 2 }, { flightKey: "HU7607" },
    { productId: "elder-fare" }, { handoffProductId: "other" }]) assert.equal(check(change).status, "mismatch");
  for (const change of [{ seats: 0 }, { eligible: false }, { baggageCovered: false }]) {
    assert.equal(check(change).status, "not_available");
  }
  assert.equal(check({ fare: 66000 }).status, "price_conflict");
  assert.equal(check({ stage: "checkout", includedKg: 0 }).status, "not_available");
  assert.equal(check({ stage: "checkout", requiredKg: 0 }).status, "mismatch");
  assert.equal(check({ stage: "checkout", includedKg: 0, addedKg: 19 }).status, "not_available");
  assert.equal(check({ stage: "checkout", includedKg: undefined }).status, "incomplete");
  assert.equal(check({ stage: "checkout", handoffSeller:"另一商家" }).status, "mismatch");
  assert.equal(check({ stage: "checkout", handoffPrice:80400 }).status, "price_conflict");
  assert.equal(check({ stage: "checkout", handoffCurrency:"GBP" }).status, "incomplete");
  assert.equal(check({ stage: "checkout", handoffPrice:undefined }).status, "incomplete");
  assert.equal(check({ expiresAt: 12 }).status, "stale");
  assert.equal(check({ checkedAt: 15 }).status, "stale");
  assert.equal(check({ taxes: null }).status, "incomplete");
  assert.equal(check({ stage: "listed" }).status, "incomplete");
});
