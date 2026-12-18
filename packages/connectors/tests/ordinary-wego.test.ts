import assert from "node:assert/strict";
import test from "node:test";
import { parseQuery } from "../scripts/ordinary/retail.js";
import { route, tripBaggage } from "../scripts/ordinary/sources.js";
import { checkedWeight, findTrips, priceShortlist, priceTrip, readSellers, readTrips, selectOption } from "../scripts/ordinary/wego.js";

const q=route("XIY","SZX","2099-12-23");
const target={flight:"MU2269",departure:"08:35"};
const leg={departureAirportCode:"XIY",arrivalAirportCode:"SZX",departureTime:"08:35",arrivalTime:"11:25",
  stopsCount:0 as const,airlineCode:"MU",dayOffset:0};
const t={tripId:"trip",legs:[leg] as [typeof leg]};
const search={id:"search",siteCode:"CN",passengers:{adults:1,children:0,infants:0},legs:[{...leg,date:q.date}]};
const catalog={search,status:"complete",trips:[t]};
const timing={from:"XIY",to:"SZX",departsAt:q.date+"T08:35:00+08:00",arrivesAt:q.date+"T11:25:00+08:00"};
const seg={...timing,transportType:"FLIGHT",flightNumber:"MU2269",marketingCarrier:{code:"MU"}};
const outbound={...timing,stops:0,segments:[seg]};
const metadata={currencyCode:"CNY"};
const price={currency:"CNY",total:2063,scope:"party",includesFees:true};
const base="https://www.wego.cn/flights/searches/XIY-cSZX-"+q.date+"/economy/1a:0c:0i/trip/fare_x";
const bookingUrl=base.replace("XIY-cSZX","xiy-szx")+"/booking?wego_currency=CNY&branded_fare=opt";
const own={kind:"wego",providerCode:"wg",providerName:"Wego",hasFareOptions:true,price,fareId:"fare.x",handoffUrl:base};
const other={kind:"partner",providerCode:"kw",providerName:"Kiwi",hasFareOptions:false,
  price:{...price,total:568},fareId:"fare.y",
  handoffUrl:"https://handoff.wego.com/flights/continue?currency=CNY&site_code=CN&route=XIY-SZX&search_id=search&fare_id=fare.y&trip_id=XIY:cSZX:"+q.date};
const partnerFor=(id:string)=>({...other,fareId:"fare."+id,handoffUrl:other.handoffUrl.replace("fare.y","fare."+id)});
const response={tripId:"trip",stops:0,outbound,fares:[own,other],metadata};
const offer={fareOptionId:"opt",price:{total:2053.0002,currency:"CNY",covers:"trip"},name:"Saver",
  baggage:{checked:"1 x 20 kg"},refundable:true,exchangeable:true};
const options={price:{...price,total:2052.9998},fareId:"fare.x",options:[offer],currencyCode:"CNY",metadata};
const link={bookingUrl,expires:true};
function mock(fares:unknown[],result=link,expiresAt=Date.now()+200000,bags=0) {
  const calls:string[]=[];
  const query=priceTrip(async(name,args)=>{
    calls.push(name);
    if (name==="flights_get_trip") return {...response,fares};
    if (name==="flights_get_fare_options") return options;
    if (name==="flights_get_booking_link") {
      assert.deepEqual(args,{from:"XIY",to:"SZX",fromDate:q.date,searchId:"search",tripId:"trip",fareId:"fare.x",
        fareOptionId:["opt"],siteCode:"CN",currency:"CNY",locale:"zh",cabin:"economy",adults:1,children:0,infants:0});
      return result;
    }
    throw new Error(name);
  },readTrips(catalog,q,search.id,expiresAt),q,target,bags);
  return {calls,query};
}

test("卖家复核只接受明确的国内航班，筛掉异地、经停和错误行程",()=>{
  const form={intent:"seller",from:"XIY",to:"SZX",date:q.date};
  assert.throws(()=>parseQuery(form));
  assert.throws(()=>parseQuery({...form,target:{...target,mode:"tuniu"}}));
  assert.equal(parseQuery({...form,target}).intent,"seller");
  assert.equal(parseQuery({...form,intent:"refresh",target}).intent,"refresh");
  assert.throws(()=>parseQuery({...form,intent:"refresh"}));
  assert.throws(()=>parseQuery({...form,intent:"refresh",target:{...target,mode:"variflight"}}));
  assert.equal(parseQuery({...form,intent:"shortlist"}).intent,"shortlist");
  assert.throws(()=>parseQuery({...form,intent:"shortlist",target}));
  const read=(obj:unknown)=>readTrips(obj,q,search.id,Date.now()+60000);
  for (const patch of [{legs:undefined},{id:"else"},{siteCode:"US"},{passengers:{...search.passengers,adults:2}},
    {legs:[{...leg,date:"2099-12-24"}]}]) assert.throws(()=>read({...catalog,search:{...search,...patch}}));
  const bad=[{stopsCount:1},{arrivalAirportCode:"CAN"},{departureTime:"28:35"}].map(l=>({...t,legs:[{...leg,...l}]}));
  assert.deepEqual(read({...catalog,trips:bad}).trips,[]);
  assert.ok(read({...catalog,status:"incomplete"}).partial);
});

test("重新核对发起全新搜索，失败后不复用旧搜索",async()=>{
  const signal=new AbortController().signal;
  let calls=0;
  const read=async()=>({...catalog,search:{...search,id:String(++calls)}});
  assert.equal((await findTrips(read,q,signal,true)).id,"1");
  assert.equal((await findTrips(read,q,signal)).id,"1");
  const second=await findTrips(read,q,signal,true);
  assert.equal(second.id,"2");
  const again=await findTrips(async()=>({...catalog,search:{...search,id:"2"}}),q,signal,true);
  assert.equal(again.repeatedSearch,true);
  assert.equal(again.expiresAt,second.expiresAt);
  await assert.rejects(findTrips(async()=>{throw Error("Offline")},q,signal,true));
  assert.equal((await findTrips(read,q,signal)).id,"3");
});

test("轮询晚于响应期限时保留已返回的航班并逐班核价，不缓存为完整搜索",async()=>{
  const signal=new AbortController().signal;
  const pending={...catalog,status:"incomplete",pollAgainInSeconds:25};
  let calls=0;
  const snapshot=await findTrips(async()=>{ calls++; return pending; },q,signal,true,Date.now()+22000);
  assert.equal(calls,1);
  assert.equal(snapshot.partial,true);
  const batch=await priceShortlist(async(name)=>{
    assert.equal(name,"flights_get_trip");
    return {...response,fares:[other]};
  },snapshot,q,0);
  assert.equal(batch.partial,true);
  assert.equal(batch.reports[0]?.flight,"MU2269");
  assert.equal(batch.reports[0]?.fares[0]?.total,56800);
  const next=await findTrips(async()=>({...catalog,search:{...search,id:"completed"}}),q,signal);
  assert.equal(next.id,"completed");
  for (const trips of [[],[{...t,legs:[{...leg,departureAirportCode:"PEK"}]}]]) {
    await assert.rejects(findTrips(async()=>({...pending,trips}),q,signal,true,Date.now()+22000),{name:"TimeoutError"});
  }
});

test("仅在有效期能覆盖整次单班核对时复用搜索",async context=>{
  const now=Date.now();
  context.mock.timers.enable({apis:["Date"],now});
  const signal=new AbortController().signal;
  let count=0;
  const read=async()=>({...catalog,search:{...search,id:"timed-"+(++count)}});
  assert.equal((await findTrips(read,q,signal,true)).id,"timed-1");
  context.mock.timers.tick(230000);
  assert.equal((await findTrips(read,q,signal)).id,"timed-1");
  context.mock.timers.tick(30000);
  assert.equal((await findTrips(read,q,signal)).id,"timed-2");
});

test("按同一查询读取后续页，丢弃跨查询的翻页和冲突的行程编号",async()=>{
  const signal=new AbortController().signal;
  const first={...catalog,metadata:{page:1,pageSize:1,totalCandidates:2,resultCount:1,hasMore:true}};
  const second={...first,trips:[{...t,tripId:"page2"}],metadata:{...first.metadata,page:2,hasMore:false}};
  const run=(next:unknown)=>findTrips(async (name,body)=>{
    assert.equal(name,"flights_search");
    if ("newSearch" in body) return first;
    assert.deepEqual(body,{currencyCode:"CNY",locale:"zh",filters:{stops:[0],originAirports:["XIY"],
      destinationAirports:["SZX"]},sorting:"price_asc",pageSize:50,searchId:search.id,page:2});
    return next;
  },q,signal,true);
  const all=await run(second);
  assert.equal(all.partial,false);
  assert.deepEqual(all.trips.map(t=>t.tripId),["trip","page2"]);
  for (const next of [first,{...second,search:{...search,id:"alien"}},
    {...second,search:{...search,legs:[{...leg,date:"2099-12-24"}]}},null]) {
    const result=await run(next);
    assert.equal(result.partial,true);
    assert.deepEqual(result.trips.map(t=>t.tripId),["trip"]);
  }
  const mixed=await run({...second,trips:[{...t,legs:[{...leg,arrivalTime:"11:50"}]}]});
  assert.equal(mixed.partial,true);
  assert.deepEqual(mixed.trips,[]);
});

test("自动核对按价格排序的首批行程，只以详情里正确的航班号合并",async()=>{
  const trips=Array.from({length:6},(_,i)=>({...t,tripId:"id"+i,legs:[{...leg,
    departureTime:i===5 ? "08:35" : "08:3"+(i+5)}]}));
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+200000);
  const calls:string[]=[];
  const batch=await priceShortlist(async(name,args)=>{
    assert.equal(name,"flights_get_trip");
    const tripId=(args as {tripId:string}).tripId;
    calls.push(tripId);
    const i=Number(tripId.slice(-1));
    if (i===1) throw new Error("timeout");
    const departsAt=q.date+"T"+trips[i]!.legs[0]!.departureTime+":00+08:00";
    const flightNumber=i===2?"CA0010":i===3?"MU2270":i===4?"MU2276":"MU2269";
    return {...response,tripId,outbound:{...outbound,departsAt,segments:[{...seg,departsAt,flightNumber}]},
      fares:[{...partnerFor(tripId),price:{...other.price,total:i===5?500:568}}]};
  },snapshot,q,0);
  assert.equal(batch.partial,true);
  assert.equal(batch.candidates,6);
  assert.deepEqual(calls,["id0","id1","id2","id3","id4","id5"]);
  assert.deepEqual(batch.reports.map(r=>[r.flight,r.fares.map(f=>f.total)]),[["MU2269",[50000,56800]],["MU2270",[56800]],["MU2276",[56800]]]);
});

test("短列表最多并发两班，乱序返回不串价，限流后不再分派新行程",async()=>{
  const trips=Array.from({length:5},(_,i)=>({...t,tripId:String(i)}));
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+60000);
  let active=0,peak=0;
  const calls:string[]=[];
  let done!:()=>void;
  const first=new Promise<void>(resolve=>{done=resolve;});
  const batch=await priceShortlist(async(_name,args)=>{
    const {tripId} = args as {tripId:string};
    calls.push(tripId);
    peak=Math.max(peak,++active);
    if (tripId==="0") await first;
    active--;
    if (tripId==="2") {done();throw new Error("HTTP_429");}
    return {...response,tripId,fares:[partnerFor(tripId)],outbound:{...outbound,segments:[{...seg,flightNumber:"MU226"+tripId}]}};
  },snapshot,q,0);
  assert.equal(peak,2);
  assert.deepEqual(calls,["0","1","2"]);
  assert.deepEqual(batch.reports.map(r=>r.flight),["MU2260","MU2261"]);
  assert.ok(batch.partial);
});

test("长列表查完各班卖家再核较低票种，遇到限流保留已取得的独立报价",async()=>{
  const trips=Array.from({length:30},(_,i)=>({...t,tripId:String(i)}));
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+60000);
  const firstPrices:string[]=[];
  let count=0;
  const batch=await priceShortlist(async(name,args)=>{
    const {tripId,fareId}=args as {tripId:string;fareId:string};
    if (name==="flights_get_trip") {
      count++;
      const code="own."+tripId;
      return {...response,tripId,outbound:{...outbound,segments:[{...seg,flightNumber:"MU"+(2200+Number(tripId))}]},
        fares:[partnerFor(tripId),{...own,fareId:code,price:{...price,total:999-Number(tripId)},
          handoffUrl:base.replace("/trip/","/"+tripId+"/").replace("fare_x",code.replace(".","_"))}]};
    }
    assert.equal(count,30);
    firstPrices.push(fareId);
    throw new Error("HTTP_429");
  },snapshot,q,0);
  assert.equal(count,30);
  assert.equal(batch.reports.length,30);
  assert.deepEqual(firstPrices,["own.29","own.28","own.27","own.26"]);
  assert.ok(batch.partial && batch.reports.every(r=>r.fares[0]?.seller==="Kiwi" && r.partial));
});

test("上海城市摘要允许写浦东，虹桥查询只收虹桥航班",()=>{
  const request=route("PEK","SHA",q.date);
  const summary={date:q.date,departureAirportCode:"PEK",departureCityCode:"BJS",arrivalAirportCode:"PVG",arrivalCityCode:"SHA"};
  const trips=["PVG","SHA"].map(code=>({tripId:code,legs:[{...leg,departureAirportCode:"PEK",arrivalAirportCode:code}]}));
  const read=(s:typeof summary)=>readTrips({...catalog,trips,search:{...search,legs:[s]}},request,search.id,Date.now()+60000);
  assert.deepEqual(read(summary).trips.map(t=>t.tripId),["SHA"]);
  assert.throws(()=>read({...summary,arrivalAirportCode:"SZX"}));
  assert.throws(()=>read({...summary,arrivalCityCode:"XXX"}));
  assert.throws(()=>read({...summary,departureAirportCode:"PKX"}));
});

test("乌鲁木齐的时区偏移以两处航程时长校验，按北京时间跨日比对",()=>{
  const request=route("CAN","URC",q.date);
  const flight={flight:"CZ6884",departure:"19:15"};
  const segment={...seg,from:"CAN",to:"URC",departsAt:q.date+"T19:15:00+08:00",arrivesAt:q.date+"T22:50:00+06:00",
    flightNumber:flight.flight,marketingCarrier:{code:"CZ"}};
  const r={...response,outbound:{...segment,stops:0,durationMinutes:335,segments:[segment]}};
  const lookup=(durationMinutes:number)=>readSellers(r,request,{...t,legs:[{...leg,departureAirportCode:"CAN",
    arrivalAirportCode:"URC",airlineCode:"CZ",departureTime:flight.departure,arrivalTime:"22:50",durationMinutes}]},flight);
  assert.equal(lookup(335)?.arrival,"00:50");
  assert.equal(lookup(335)?.arrivalDate,"2099-12-24");
  assert.equal(lookup(215),undefined);
  const wrong={...segment,arrivesAt:segment.arrivesAt.replace("+06:00","+08:00")};
  assert.equal(readSellers({...response,outbound:{...wrong,stops:0,durationMinutes:335,segments:[wrong]}},request,
    {...t,legs:[{...leg,departureAirportCode:"CAN",arrivalAirportCode:"URC",airlineCode:"CZ",departureTime:flight.departure,
      arrivalTime:"22:50",durationMinutes:335}]},flight),undefined);
  for(const minutes of [169,171]) {
    assert.equal(readSellers({...response,outbound:{...outbound,durationMinutes:minutes}},q,t,target),undefined);
    assert.equal(readSellers(response,q,{...t,legs:[{...leg,durationMinutes:minutes}]},target),undefined);
  }
  const mismatch={...seg,arrivesAt:seg.arrivesAt.replace("+08:00","+06:00")};
  assert.equal(readSellers({...response,outbound:{...mismatch,stops:0,durationMinutes:290,segments:[mismatch]}},q,
    {...t,legs:[{...leg,durationMinutes:290}]},target),undefined);
});

test("相同起飞时刻不得串航班、航段、日期、税费或币种",()=>{
  const get=(raw:unknown)=>readSellers(raw,q,t,target);
  assert.equal(get(response)?.arrival,"11:25");
  assert.equal(get({...response,tripId:"other"}),undefined);
  assert.equal(get({...response,outbound:{...outbound,segments:[{...seg,flightNumber:"MU2270"}]}}),undefined);
  assert.equal(get({...response,outbound:{...outbound,from:"CAN"}}),undefined);
  const late={...seg,arrivesAt:"2099-12-24T11:25:00+08:00"};
  assert.equal(get({...response,outbound:{...outbound,...late,segments:[late]}}),undefined);
  assert.throws(()=>get({...response,outbound:{...outbound,segments:[seg,seg]}}));
  const fares=[{currency:"USD"},{scope:"adult"},{includesFees:false},{total:0}].map(v=>({...own,price:{...price,...v}}));
  assert.deepEqual(get({...response,fares})?.fares,[]);
});

test("只核整单票种，按分比较，拒绝错误票号和单程中的局部分段",()=>{
  assert.equal(selectOption(options,"fare.x")?.total,205300);
  assert.equal(selectOption(options,"fare.y"),undefined);
  assert.equal(selectOption({...options,options:[{...offer,name:""}]},"fare.x",20)?.option.fareOptionId,"opt");
  assert.equal(selectOption({...options,options:[{...offer,fareOptionId:"",name:""}]},"fare.x",20),undefined);
  for (const patch of [{total:2053.01},{currency:"USD"},{covers:"leg"}]) {
    assert.equal(selectOption({...options,options:[{...offer,price:{...offer.price,...patch}}]},"fare.x"),undefined);
  }
  assert.equal(checkedWeight("1 × 20 KG"),20);
  assert.equal(checkedWeight("20kg"),20);
  assert.equal(checkedWeight("仅随身行李 7kg"),undefined);
  assert.equal(checkedWeight("20 kg per bag + 10 kg"),undefined);
});

test("只取人民币整单经济舱，托运同价优先且不混入手提额度",()=>{
  const first={...offer,fareOptionId:"zero",baggage:{checked:"0 kg",cabin:"1 x 7 kg"}};
  assert.equal(selectOption({...options,options:[first,offer]},"fare.x",20)?.option.baggage?.checked,"1 x 20 kg");
  assert.equal(selectOption({...options,price:{...price,includesFees:false}},"fare.x"),undefined);
  for (const patch of [{cabin:"business"},{name:"Premium Economy"},{includesFees:false},
    {price:{...offer.price,scope:"passenger"}}]) {
    assert.equal(selectOption({...options,options:[{...offer,...patch}]},"fare.x"),undefined);
  }
  assert.deepEqual(readSellers({...response,fares:[{...own,cabinClass:"first"},other]},q,t,target)?.fares.map(f=>f.providerName),["Kiwi"]);
  const description="Source baggage information. Journey 1 / segment 1: Carry-on baggage: included=true, pieces=1, weight per piece=7.0 KG, size (cm)=20×30×40; Checked baggage: included=true, weight per piece=20.0 KG";
  assert.equal(tripBaggage(description),"手提 7 公斤 · 托运每件 20 公斤");
  assert.equal(tripBaggage(description.replace("included=true, weight","included=false, weight")),"手提 7 公斤 · 不含托运");
});

test("同航班匹配多个行程记录时合并卖家，保留价低的普通票和其余可用记录",async()=>{
  const trips=[t,{...t,tripId:"second"},{...t,tripId:"third"}];
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+200000);
  const report=await priceTrip(async (name,args)=>{
    const tripId=(args as {tripId:string}).tripId;
    if (name==="flights_get_fare_options") return options;
    if (name==="flights_get_booking_link") return link;
    if (tripId==="third") throw new Error("unavailable");
    return {...response,tripId,fares:tripId==="trip" ? [own] : [other,other,{...own,fareId:"standard",
      handoffUrl:base.replace("/trip/fare_x","/second/standard"),price:{...price,total:550},hasFareOptions:false}]};
  },snapshot,q,target,0);
  assert.equal(report.partial,true);
  assert.deepEqual(report.fares.map(f=>f.total),[55000,56800,205300]);
  const mixed=readTrips({...catalog,trips:[t,{...t,tripId:"later",legs:[{...leg,arrivalTime:"11:45"}]}]},q,search.id,Date.now()+200000);
  const later={...timing,arrivesAt:q.date+"T11:45:00+08:00"};
  await assert.rejects(priceTrip(async (_,args)=>(args as {tripId:string}).tripId==="later"
    ? {...response,fares:[other],tripId:"later",outbound:{...outbound,...later,segments:[{...seg,...later}]}}
    : {...response,fares:[other]},mixed,q,target,0),/DETAIL_MISMATCH/);
});

test("自营票价重新查询，第三方只保留匹配的渠道报价，禁止下单和虚构实付",async()=>{
  const {query,calls}=mock([own,other]);
  const r=await query;
  assert.deepEqual(calls,["flights_get_trip","flights_get_fare_options","flights_get_fare_options","flights_get_booking_link"]);
  assert.equal(r.fares[1]?.recheck,"same");
  assert.equal(r.fares[0]?.recheck,undefined);
  assert.equal(r.fares[0]?.total,56800);
  assert.equal(r.fares[0]?.url,other.handoffUrl);
  assert.equal(r.fares[0]?.option,undefined);
  assert.equal(r.fares[1]?.before,206300);
  assert.equal(r.fares[1]?.total,205300);
  assert.equal(r.fares[1]?.option?.kilos,20);
  assert.equal(r.fares[1]?.url,bookingUrl);
  assert.match(r.fares[1]!.productKey!,/^[a-f0-9]{64}$/);
  assert.equal(r.fares[0]?.productKey,undefined);
  const previous=(await mock([own]).query).fares[0]!;
  assert.equal(r.fares[1]?.productKey,previous.productKey);
  assert.notEqual((await mock([own],link,Date.now()+200000,20).query).fares[0]?.productKey,previous.productKey);
  assert.equal("checkoutTotalFen" in r,false);
  assert.ok(!JSON.stringify(r).includes('"fareId"'));
  await assert.rejects(mock([own],link,Date.now()-1).query,/STALE/);
  await assert.rejects(mock([]).query,/NO_SELLER/);
});

test("自营同票种复价按第二次结果更新，改行李、改编号或改签费时不用旧的预选链接",async()=>{
  const snapshot=readTrips(catalog,q,search.id,Date.now()+60000);
  const check=async (patch:object)=>{
    let count=0;
    const r=await priceTrip(async(name)=>{
      if(name==="flights_get_trip")return {...response,fares:[own]};
      if(name==="flights_get_booking_link")return link;
      if(++count===1)return options;
      const current={...offer,price:{...offer.price,totalTaxAmount:200.80043},...patch};
      return {...options,price:{...options.price,total:current.price.total},options:[current]};
    },snapshot,q,target,20);
    return r.fares[0]!;
  };
  const tax=await check({});
  assert.equal(tax.recheck,"tax");
  assert.equal(tax.productKey,(await mock([own],link,Date.now()+200000,20).query).fares[0]?.productKey);
  assert.equal(tax.tax,20080);
  const repriced=await check({price:{...offer.price,total:2100}});
  assert.equal(repriced.productKey,tax.productKey);
  assert.deepEqual([repriced.before,repriced.total,repriced.recheck,repriced.url],[205300,210000,"price",bookingUrl]);
  for (const patch of [{fareOptionId:"other"},{baggage:{checked:"10 kg"}},{name:"Flex"},
    {penalties:[{type:"change",policy:"fee",amount:100,currency:"CNY"}]}]) {
    const fresh=await check(patch);
    assert.equal(fresh.url,undefined);
    assert.equal(fresh.recheck,undefined);
  }
  assert.equal((await check({price:{...offer.price,totalTaxAmount:2100}})).withdrawn,true);
});

test("同一卖家同一票号的矛盾价格与顺序无关，不影响其余卖家，同价只收一次",async()=>{
  const cheaper={...other,price:{...other.price,total:490}};
  for (const fares of [[other,cheaper,other],[cheaper,other]]) {
    const r=await mock([...fares,own]).query;
    assert.ok(r.partial);
    assert.deepEqual(r.fares.map(f=>f.seller),["Wego"]);
    await assert.rejects(mock(fares).query,/NO_SELLER/);
  }
  const r=await mock([other,other]).query;
  assert.equal(r.partial,false);
  assert.equal(r.fares.length,1);
});

test("同一票号跨行程记录的矛盾报价一并撤回，独立卖家保留",async()=>{
  const trips=[t,{...t,tripId:"second"}];
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+60000);
  const load=async(total:number)=>priceTrip(async(name,args)=>{
    assert.equal(name,"flights_get_trip");
    const {tripId}=args as {tripId:string};
    const independent={...partnerFor("independent"),providerName:"seller2",providerCode:"s2"};
    return {...response,tripId,fares:tripId===t.tripId ? [other,independent] : [{...other,price:{...other.price,total}}]};
  },snapshot,q,target,0);
  const conflict=await load(740);
  assert.ok(conflict.partial);
  assert.deepEqual(conflict.fares.map(f=>f.seller),["seller2"]);
  const same=await load(568);
  assert.equal(same.fares.length,2);
  assert.equal(same.partial,false);
});

test("变价或税费变化后只在最新票价再次稳定时才请求跳转，变更票种留待查证",async()=>{
  const snapshot=readTrips(catalog,q,search.id,Date.now()+60000);
  const check=async (sequence:[number,number,string?][])=>{
    const steps:string[]=[];
    const result=await priceTrip(async name=>{
      if (name==="flights_get_trip") return {...response,fares:[own]};
      if (name==="flights_get_booking_link") { steps.push("link"); return link; }
      const [total,totalTaxAmount,fareOptionId="opt"]=sequence.shift()!;
      const item={...offer,fareOptionId,price:{...offer.price,total,totalTaxAmount}};
      steps.push(total+"/"+totalTaxAmount);
      return {...options,options:[item],price:{...options.price,total}};
    },snapshot,q,target,20);
    return {result,steps};
  };
  for (const [after,tax] of [[480,200],[560,190]] as const) {
    const {result,steps}=await check([[560,200],[after,tax],[after,tax]]);
    assert.deepEqual(steps,["560/200",after+"/"+tax,after+"/"+tax,"link"]);
    assert.equal(result.fares[0]?.url,bookingUrl);
    assert.equal(result.fares[0]?.total,after*100);
  }
  const unstable=await check([[560,200],[480,200],[490,200]]);
  assert.ok(unstable.result.partial && unstable.result.fares[0]?.withdrawn && !unstable.steps.includes("link"));
  const replaced=await check([[560,200],[480,200,"new"]]);
  assert.ok(replaced.result.partial && !replaced.steps.includes("link") && !replaced.result.fares[0]?.recheck);
});

test("整单与票种相差几角也撤价，首次冲突后仅接受连续两次同款同价",async()=>{
  const snapshot=readTrips(catalog,q,search.id,Date.now()+60000);
  const run=async (sequence:number[])=>{
    let calls=0;
    const report=await priceTrip(async name=>{
      if (name==="flights_get_trip") return {...response,fares:[own]};
      if (name==="flights_get_booking_link") return link;
      const total=sequence[calls++];
      return {...options,price:{...price,total:2044.3043},
        options:[{...offer,price:{...offer.price,total}}]};
    },snapshot,q,target,20);
    return {fare:report.fares[0]!,calls};
  };
  const conflict=2043.8414, same=2044.3043;
  for (const sequence of [[conflict,conflict],[same,conflict],[conflict,same,conflict]]) {
    const {fare,calls}=await run(sequence);
    assert.equal(calls,sequence.length);
    assert.ok(fare.withdrawn && fare.totalMismatch && !fare.url);
  }
  const {fare,calls}=await run([conflict,same,same]);
  assert.equal(calls,3);
  assert.equal(fare.url,bookingUrl);
  assert.equal(fare.total,204430);
  assert.equal(fare.recheck,"same");
});

test("无足额行李不跳转，余量未说明时不默认为符合",async()=>{
  const r=await mock([other,own],link,undefined,20).query;
  assert.equal(r.fares[0]?.url,bookingUrl);
  assert.equal(r.fares[1]?.url,undefined);
  const {query,calls}=mock([own],link,undefined,30);
  assert.equal((await query).fares[0]?.url,undefined);
  assert.equal(calls.includes("flights_get_booking_link"),false);
});

test("复查失败撤回旧价，不足行李的默认票种不能挡住价格更高的含托运票",async()=>{
  const noBag={...offer,baggage:{checked:"0 kg"},fareOptionId:"zero",price:{...offer.price,total:550}};
  const withBag={...offer,price:{...offer.price,total:620}};
  const snapshot=readTrips(catalog,q,search.id,Date.now()+60000);
  const check=async (raw:unknown)=>priceTrip(async(name,args)=>{
    if (name==="flights_get_trip") return {...response,fares:[{...own,price:{...price,total:480}}]};
    if (name==="flights_get_fare_options") return raw;
    assert.deepEqual((args as {fareOptionId:string[]}).fareOptionId,["opt"]);
    return link;
  },snapshot,q,target,20);
  for (const raw of [{...options,price:{...price,total:640},options:[]},
    {...options,price:{...price,total:640},options:[{...offer,price:{...offer.price,total:650}}]},
    {...options,includesFees:false}]) {
    const group=await check(raw);
    assert.ok(group.partial && group.fares[0]?.withdrawn && !group.fares[0].url);
  }
  const group=await check({...options,price:{...price,total:550},options:[noBag,withBag]});
  assert.deepEqual(group.fares.map(f=>[f.total,f.option?.kilos,!!f.url]),[[62000,20,true],[55000,0,false]]);
});

for (const kg of [0,20]) test(kg+" 公斤托运，核价后更低的第五班仍应查到并生成同款入口",async()=>{
  const trips=Array.from({length:5},(_,i)=>({...t,tripId:"id"+i,legs:[{...leg,departureTime:"08:3"+i}]}));
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+60000);
  const batch=await priceShortlist(async(name,args)=>{
    const tripId=(args as {tripId?:string}).tripId;
    const i=Number(tripId?.slice(-1)??(args as {fareId:string}).fareId.slice(-1));
    const fareId="fare."+i;
    const listed=i===4 ? 499 : 450+10*i;
    const url=(u:string)=>u.replace("/trip/","/id"+i+"/").replace("fare_x","fare_"+i);
    if (name==="flights_get_booking_link") return {bookingUrl:url(bookingUrl),expires:true};
    if (name==="flights_get_fare_options") {
      const included={...offer,price:{...offer.price,total:i===4 ? listed : listed+300}};
      const basic={...offer,fareOptionId:"zero",baggage:{checked:"0 kg"},price:{...offer.price,total:listed}};
      const single=kg===0 || i===4;
      return {...options,fareId,price:{...price,total:single ? included.price.total : listed},options:single ? [included] : [basic,included]};
    }
    const departsAt=q.date+"T08:3"+i+":00+08:00";
    return {...response,tripId,outbound:{...outbound,departsAt,segments:[{...seg,departsAt,flightNumber:"MU226"+i}]},
      fares:[{...own,fareId,price:{...price,total:listed},handoffUrl:url(base)}]};
  },snapshot,q,kg);
  const winner=batch.reports.flatMap(r=>r.fares.filter(f=>f.productKey && f.url)).sort((a,b)=>a.total-b.total)[0]!;
  assert.equal(batch.reports.length,5);
  assert.equal(winner.total,49900);
  assert.equal(winner.option?.kilos,20);
  assert.equal(winner.recheck,"same");
});

test("按满足行李需求的航班补位，超时保留已经取得的同条件报价",async()=>{
  const trips=Array.from({length:7},(_,i)=>({...t,tripId:"id"+i,
    legs:[{...leg,departureTime:"08:3"+i}]}));
  const snapshot=readTrips({...catalog,trips},q,search.id,Date.now()+60000);
  const batch=await priceShortlist(async(name,args)=>{
    if (name==="flights_get_fare_options") return options;
    if (name==="flights_get_booking_link") return {...link,bookingUrl:bookingUrl.replace("/trip/","/id4/")};
    const tripId=(args as {tripId:string}).tripId;
    const i=Number(tripId.slice(-1));
    if (i===5) throw new DOMException("timeout","TimeoutError");
    const departsAt=q.date+"T08:3"+i+":00+08:00";
    return {...response,tripId,outbound:{...outbound,departsAt,segments:[{...seg,departsAt,flightNumber:"MU226"+i}]},
      fares:[i===4 ? {...own,handoffUrl:base.replace("/trip/","/id4/")} : partnerFor(tripId)]};
  },snapshot,q,20);
  assert.equal(batch.reports.length,5);
  assert.ok(batch.partial);
  assert.equal(batch.reports[4]?.fares[0]?.option?.kilos,20);
});

test("自营原始链接与航程不符时，无论有无二级票种都不可用于比价",async()=>{
  for (const hasFareOptions of [true,false]) for (const handoffUrl of [
    base.replace("XIY-cSZX","PEK-cSHA"),base.replace("2099","2026"),base.replace("1a:","2a:"),
    base.replace("fare_x","other"),base.replace("/trip/","/different/"),base+"?wego_currency=USD",
    base+"?flightNo=CA1515",base+"?departureTime=11:15"]) {
    const {query,calls}=mock([{...own,hasFareOptions,handoffUrl},other]);
    const r=await query;
    assert.ok(r.partial);
    assert.deepEqual(r.fares.map(f=>f.seller),["Kiwi"]);
    assert.deepEqual(calls,["flights_get_trip"]);
  }
});

test("拒绝替换目的地、卖家票号、航程、币种、附加同名参数等跳转",async()=>{
  for (const url of [bookingUrl+"&branded_fare=x",bookingUrl+"&currency=USD",bookingUrl.replace("CNY","USD"),bookingUrl.replace("trip/","x/"),
    bookingUrl+"&flightNo=CA1515",bookingUrl+"&departureTime=11:15",
    bookingUrl.replace("xiy","pek"),bookingUrl.replace("www.wego.cn","www.wego.cn.test"),
    bookingUrl.replace("/fare_x","/fare_y"),bookingUrl.replace("1a:","2a:"),bookingUrl.replace("=opt","=x")]) {
    const rejected=await mock([own],{...link,bookingUrl:url}).query;
    assert.equal(rejected.fares[0]?.url,undefined);
    assert.equal(rejected.fares[0]?.withdrawn,true);
  }
  for (const url of [other.handoffUrl+"&currency=USD",other.handoffUrl+"&wego_currency=USD",other.handoffUrl.replace("search_id=search","search_id=other"),
    other.handoffUrl+"&flightNo=CA1515",other.handoffUrl+"&departureTime=11:15",
    other.handoffUrl.replace("fare.y","fare.z"),other.handoffUrl.replace("2099","1999"),
    other.handoffUrl.replace("cSZX","cCAN"),other.handoffUrl.replace(".com/",".com.test/")]) {
    await assert.rejects(mock([{...other,handoffUrl:url}]).query,/NO_SELLER/);
  }
  const missing=await mock([{...other,handoffUrl:null}]).query;
  assert.equal(missing.fares[0]?.url,undefined);
  assert.ok(missing.partial);
  assert.equal(missing.fares[0]?.total,56800);
});
