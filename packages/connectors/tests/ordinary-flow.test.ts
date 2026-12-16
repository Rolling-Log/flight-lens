import assert from "node:assert/strict";
import test from "node:test";
import { readFliggy } from "../scripts/ordinary/fliggy.js";
import { providerFailure } from "../scripts/ordinary/local-mcp.js";
import { QueryCooldown } from "../scripts/ordinary/cooldown.js";
import { empty,followPlan,grouped,recheckLimit,selectWinner,update,withSellers } from "../scripts/ordinary/board.js";
import { probe } from "../scripts/ordinary/probe.js";
import { findTuniu, nextCandidate, parseQuery, search, splitOffers, TuniuTimetable, type SearchEvent } from "../scripts/ordinary/retail.js";
import { route } from "../scripts/ordinary/sources.js";
import { tuniuDetails } from "../scripts/ordinary/tuniu.js";
import { checkedKg } from "../scripts/ordinary/verify.js";

const q = route("XIY","SZX","2026-12-23");
const fixed = Date.parse("2026-12-16T18:00:00+08:00");
const target = { flight:"MU2269",departure:"08:35" };
const tn = { flightNumber:"9C8760",type:"直飞",departureAirport:"咸阳",arrivalAirport:"宝安",
  departureTime:"2026-12-23 23:05",arrivalTime:"2026-12-24 01:55",
  basePrice:"350",totalTax:"200",remainingSeats:9,cabinClass:"经济舱" };
const before = { ...tn, flightNumber:"MU2269",departureTime:"2026-12-23 08:35",arrivalTime:"2026-12-23 11:25" };
const ordinary = { ...tn,cabinPriceId:"private-ref",cabinClassCodes:"Q",buyCondition:"超惠飞" };
const none = async () => ({ received:0, items:[] });

test("unavailable cabin sources cannot displace or repeatedly query the cheapest qualifying seller",async()=>{
  const unavailable = async () => { throw new Error("KEY_UNAVAILABLE"); };
  const reports = [510,610,710,810,910].map((amount,i)=>({
    flight:"MU"+(2269+i),departure:"08:35",arrival:"11:25",arrivalDate:q.date,
    observedAt:fixed,expiresAt:fixed+60000,partial:false,
    fares:[{seller:"ABC",kind:"wego" as const,total:amount*100,
      option:{name:"Eco",kilos:20,refundable:false,exchangeable:false}}]
  }));
  for (const error of ["KEY_UNAVAILABLE","DAILY_LIMIT"]) {
    const events=await run(error==="KEY_UNAVAILABLE" ? {tuniuSession:unavailable,variflightSession:unavailable} : {},20);
    let board=withSellers(events.reduce(update,empty),{reports,partial:false,candidates:5},fixed,undefined,20);
    for (const {flight,departure} of reports.slice(0,4)) {
      const pick={flight,departure};
      board=update(board,{type:"checking",target:pick});
      board=update(board,{type:"detail",detail:{...pick,source:"飞常准",observedAt:fixed,
        offers:[],restricted:[],error:"此来源未连接"}});
    }
    const items=grouped(board,20);
    assert.equal(followPlan(items,[],fixed,true),undefined);
    assert.equal(items[0]?.bestMarket?.total,51000);
    assert.equal(selectWinner(board,20).selected?.flight,"MU2269");
    assert.equal(selectWinner({...board,pinned:{flight:"MU2273",departure:"08:35"}},20).selected?.flight,"MU2273");
    assert.equal(grouped(board,30)[0]?.bestMarket,undefined);
  }
});

test("supplemental checks use only the available supplier",async()=>{
  const report={...target,arrival:"11:25",arrivalDate:q.date,observedAt:fixed,expiresAt:fixed+60000,
    partial:false,fares:[{seller:"ABC",kind:"partner" as const,total:51000}]};
  const board=withSellers(empty,{reports:[report],partial:false,candidates:1},fixed);
  for(const [closed,expected] of [["tuniuClosed","variflight"],["variflightClosed","tuniu"]] as const) {
    const b=update(board,{type:"progress",checked:0,pending:1,[closed]:true});
    const later=update(b,{type:"progress",checked:1,pending:1});
    assert.equal(followPlan(grouped(later),[],fixed,true)?.mode,expected);
  }
});
type Providers = NonNullable<Parameters<typeof search>[5]>;
const offline: Providers = {
  tuniuSession:async () => { throw new Error("DAILY_LIMIT"); },
  variflightSession:async () => { throw new Error("DAILY_LIMIT"); },
  remainingTuniuRequests:()=>5,
  routeAnyDay:async()=>({received:0,rows:[]}),
  tuniuRetryAt:()=>undefined,
  probe:(route,_,options) => probe(route, { 携程:none,同程:none,飞猪:none,"Trip.com":none,Kiwi:none },options),
};
async function run(providers:Partial<Providers>,bags = 0) {
  const events:SearchEvent[]=[];
  await search(q,new AbortController().signal,e=>events.push(e),undefined,bags,{ ...offline,...providers });
  assert.equal(events.at(-1)?.type,"done");
  assert.doesNotMatch(JSON.stringify(events), /private-ref|F_secret|C_secret/);
  return events;
}

test("optional supplier credentials are never required for the public search",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const missing=async()=>{throw new Error("KEY_UNAVAILABLE");};
  const events=await run({
    tuniuSession:missing,variflightSession:missing,
    probe:(route,_,options)=>probe(route,{携程:none,同程:none,Kiwi:none,"Trip.com":none,
      飞猪:async()=>({received:1,items:[{source:"飞猪",...target,from:"XIY",to:"SZX",date:q.date,listedCny:397}]})},options),
  });
  const board=events.reduce(update,empty);
  assert.equal(board.notes.飞常准,"此来源未连接");
  assert.equal(board.notes.途牛,"此来源未连接");
  assert.equal(grouped(board)[0]?.leads[0]?.listed,39700);
  assert.equal(grouped(board)[0]?.prices.length,0);
  assert.equal(board.queue.length,0);
  assert.doesNotMatch(JSON.stringify(events),/KEY_UNAVAILABLE|密钥|授权|登录/);
});

test("a lower lead still triggers a lookup when another seller lists the same flight higher",()=>{
  assert.deepEqual(nextCandidate([{...target,source:"飞常准",subtotal:65000},
    {...target,source:"飞猪",listed:39700}],60000),target);
  assert.equal(nextCandidate([{...target,source:"飞猪",listed:61000}],60000),undefined);
});

test("Spring economy no-bag fares and uncertain or insufficient baggage are separate",()=>{
  const actual=tuniuDetails({successCode:true,flightInfo:[tn],cabinInfo:[
    ordinary,{...ordinary,cabinPriceId:"ref2",basePrice:470,buyCondition:"null",baggageInfo:"免费托运行李额20公斤"},
    {...ordinary,cabinPriceId:"ref3",basePrice:380,buyCondition:"新客专享",baggageInfo:"20kg"},
  ]},q,{flight:"9C8760",departure:"23:05"},fixed);
  assert.equal(splitOffers("途牛",actual.offers).offers[0]?.subtotal,55000);
  const checked=splitOffers("途牛",actual.offers,20);
  assert.equal(checked.restricted[0]?.subtotal,58000);
  assert.equal(checked.offers[0]?.subtotal,67000);
  assert.equal(checked.needsBags[0]?.subtotal,55000);
  assert.equal(splitOffers("途牛",actual.offers,30).offers.length,0);
  for (const unknown of ["手提20公斤", "可付费购买20KG","每件20公斤","20kg起","1件","无资料"]) {
    assert.equal(checkedKg(unknown),undefined);
  }
});

test("Tuniu does not skip a third page after an irrelevant or duplicate second page",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const pages:number[]=[];
  const list=await findTuniu(async (_,args)=>{
    const n=Number((args as {pageNum?:number}).pageNum??1);
    pages.push(n);
    return { successCode:true,totalPageNum:3,
      data:n===3?[{...before,basePrice:"396"}]:n===2?[tn,{...tn,departureAirport:"大兴"}]:[tn] };
  },q,{},undefined,()=>5);
  assert.deepEqual(pages,[1,2,3]);
  assert.equal(list.loaded,3);
  assert.deepEqual(list.rows.map(r=>r.subtotal),[55000,59600]);
});

test("narrow follow-up publishes additional flights and continues to compare the cheaper one",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const other={...before,flightNumber:"ZH9999",basePrice:330};
  const calls:string[]=[];
  const events=await run({
    probe:async(route,_,options)=>probe(route,{携程:none,同程:none,Kiwi:none,"Trip.com":none,
      飞猪:async()=>({received:1,items:[{source:"飞猪",...target,from:"XIY",to:"SZX",date:q.date,listedCny:397}]})},options),
    tuniuSession:async()=>async (name,args)=>{
      const arg=args as {departureTime?:string,flightNo?:string};
      if(name==="searchLowestPriceFlight"){
        calls.push(arg.departureTime??"list");
        return {successCode:true,data:arg.departureTime?[before,other]:[tn]};
      }
      calls.push(arg.flightNo!);
      const item=arg.flightNo==="9C8760"?tn:arg.flightNo===other.flightNumber?other:before;
      return {successCode:true,flightInfo:[item],cabinInfo:[{...item,cabinPriceId:"private-ref"}]};
    },
  });
  assert.deepEqual(calls,["list","9C8760","08:34-08:36","MU2269","ZH9999","ZH9999"]);
  assert.ok(events.some(e=>e.type==="list" && e.extra && e.rows.some(r=>r.flight==="ZH9999")));
  assert.ok(events.some(e=>e.type==="detail" && e.detail.offers[0]?.subtotal===53000));
});

function vfFixture(prices:number[],cards:string[],afterNavigation?:()=>void):Providers["variflightSession"] {
  return async()=>async (name,args)=>{
    const rows=prices.map((p,i)=>{
      const f=i<2?"MU2269":"ZH9210";
      return {option_id:"F_secret"+i,adult_total:p,currency:"CNY",flight_nos:[f],
        legs:[{type:"direct",transfers:0,seats:3,segments:[{flight_no:f,dep_airport:"XIY",arr_airport:"SZX",
          dep_time:before.departureTime,arr_time:before.arrivalTime}]}]};
    });
    if(name==="getFlightTicketPrice")return {rows};
    const id=(args as {option_id:string}).option_id;
    const i=Number(id.at(-1)),f=rows[i]!.flight_nos[0]!,amount=prices[i]!,fare=amount-200;
    if(name==="flight_card_view"){
      cards.push(id);
      return {option_id:id,unavailable:i===0&&!afterNavigation,expires_at:i===0?"2026-12-16 18:00:01":"2026-12-16 18:04:59",
        card:{stop:{count:0,cities:[],type:"direct"},dep:{date:q.date,airport_code:"XIY",time:"08:35"},
          arr:{date:q.date,airport_code:"SZX",time:"11:25"},price:{currency:"CNY",amount:fare},
          flights:[{flight_no:f,dep_time:"08:35",arr_time:"11:25"}]}};
    }
    if(name==="flight_navigation_link"){
      if(!i)afterNavigation?.();
      return {page_name:"cabinDomestic",url:"https://ticket.variflight.com/cabin"};
    }
    const unit_prices={currency:"CNY",adult:{amount,fare,tax:50,fuel:150}};
    return { products:[{option_id:"C_secret"+i,name:"经济舱产品",cabin_class:"Economy",seats:2,unit_prices,
      segment_prices:[{segment_type:"flight",trip_no:f,seats:2,seat_or_cabin:"Z",unit_prices}]}] };
  };
}

test("low seller follow-up uses the remaining calls to check and repeat the true minimum in the same minute",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  let remaining=5;
  const calls:string[]=[];
  const events:SearchEvent[]=[];
  const requested={...before,basePrice:470};
  const nearby={...before,flightNumber:"ZH9999",basePrice:340};
  await search(q,new AbortController().signal,e=>events.push(e),{...target,mode:"compare"},0,{
    ...offline,remainingTuniuRequests:()=>remaining,
    tuniuSession:async()=>async(name,args)=>{
      assert.ok(remaining-->0);
      if (name==="searchLowestPriceFlight") return {successCode:true,data:[requested,nearby]};
      const no=(args as {flightNo:string}).flightNo;
      calls.push(no);
      const item=no===requested.flightNumber?requested:nearby;
      return {successCode:true,flightInfo:[item],cabinInfo:[{...item,cabinPriceId:"private-ref"}]};
    }
  });
  assert.deepEqual(calls,["MU2269","ZH9999","ZH9999"]);
  assert.equal(events.some(e=>e.type==="checking" && e.target.flight==="ZH9999"),false);
  assert.equal(events.some(e=>e.type==="detail" && e.detail.flight==="ZH9999" && e.detail.source==="飞常准"),false);
  assert.ok(events.some(e=>e.type==="detail" && e.detail.recheck?.status==="unchanged" && e.detail.offers[0]?.subtotal===54000));
});

test("a newly discovered low fare also gets queued when only two calls were available",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  let remaining=2;
  const events:SearchEvent[]=[];
  const requested={...before,basePrice:290};
  await search(q,new AbortController().signal,e=>events.push(e),{...target,mode:"compare"},0,{
    ...offline,remainingTuniuRequests:()=>remaining,
    tuniuRetryAt:(_,n)=>remaining<n ? fixed+61000 : undefined,
    tuniuSession:async()=>async name=>{
      assert.ok(remaining-->0);
      return name==="searchLowestPriceFlight" ? {successCode:true,data:[requested]} :
        {successCode:true,flightInfo:[requested],cabinInfo:[{...requested,cabinPriceId:"private-ref"}]};
    }
  });
  assert.deepEqual(events.find(e=>e.type==="deferred"),{type:"deferred",target,retryAt:fixed+61000});
});

test("checking the missing seller on a neighbouring departure keeps the existing Tuniu price",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const events:SearchEvent[]=[];
  let calls=0;
  await search(q,new AbortController().signal,e=>events.push(e),{...target,mode:"variflight"},0,{
    ...offline,variflightSession:vfFixture([490],[],()=>{}),
    tuniuSession:async()=>{calls++; throw new Error("DAILY_LIMIT");}
  });
  assert.equal(calls,0);
  assert.equal(events.some(e=>e.type==="checking" || (e.type==="detail" && e.detail.source==="途牛")),false);
  assert.ok(events.some(e=>e.type==="detail" && e.detail.recheck?.status==="unchanged" && e.detail.offers[0]?.subtotal===49000));
});

test("a stale option cannot hide the next live booking reference of the same flight",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const calls:string[]=[];
  const events=await run({variflightSession:vfFixture([595,596,600],calls)});
  assert.deepEqual(calls,["F_secret0","F_secret1","F_secret1"]);
  assert.ok(events.some(e=>e.type==="detail"&&e.detail.offers[0]?.subtotal===59600));
});

test("a price expiring while resolving its link cannot prune a later usable flight",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const calls:string[]=[];
  const fixture=vfFixture([595,596,600],calls,()=>t.mock.timers.tick(2000));
  const events=await run({variflightSession:async signal=>{
    const read=await fixture(signal);
    return async(name,args)=>{
      const result=await read(name,args);
      if(name==="getFlightTicketPrice")(result as {rows:unknown[]}).rows.splice(1,1);
      return result;
    };
  }});
  assert.deepEqual(calls,["F_secret0","F_secret2","F_secret2"]);
  assert.ok(events.some(e=>e.type==="detail"&&e.detail.offers[0]?.subtotal===60000));
  assert.ok(!events.some(e=>e.type==="detail"&&e.detail.offers[0]?.subtotal===59500));
});

test("FlyAI direct labels do not override technical stops, empty inventory or untrusted links",()=>{
  const f={depStationCode:"XIY",depDateTime:before.departureTime,arrStationCode:"SZX",arrDateTime:before.arrivalTime,
    marketingTransportNo:"MU2269",marketingTransportName:"东航",seatClassName:"经济舱",transportType:"飞机",quantity:1,stopInfos:null};
  const item=(extra:object={},jumpUrl="https://router.feizhu.com/example")=>({ticketPrice:397,jumpUrl,
    journeys:[{journeyType:"直达",segments:[{...f,...extra}]}]});
  const r=readFliggy({status:"0",data:{itemList:[item(),item({stopInfos:[{}]}),item({quantity:0}),
    item({seatClassName:"商务舱"}),item({},"https://router.feizhu.com.invalid/"),item({},"https://user@router.feizhu.com")]}});
  assert.equal(r.received,6);
  assert.equal(r.items.length,1);
  assert.equal(r.items[0]?.listedCny,397);
  assert.equal(providerFailure("daily limit exceeded"),"DAILY_LIMIT");
  assert.equal(providerFailure("请求频率过快"),"HTTP_429");
  assert.equal(providerFailure("报价已失效"),"STALE");
  assert.equal(providerFailure("已达到每分钟调用次数上限"),"HTTP_429");
  assert.equal(providerFailure("今日请求次数已达上限"),"DAILY_LIMIT");
  assert.equal(providerFailure("remaining quota insufficient"),"QUOTA_EXHAUSTED");
});

test("seller quotas are independent and release at the actual retry time or China midnight", t=>{
  const now=Date.parse("2026-12-16T23:58:00+08:00");
  t.mock.timers.enable({apis:["Date"],now});
  const a=new QueryCooldown(),b=new QueryCooldown();
  const unspecified=new QueryCooldown();
  unspecified.failure("QUOTA_EXHAUSTED");
  assert.throws(()=>unspecified.check(),/QUOTA_EXHAUSTED/);
  a.failure("DAILY_LIMIT");
  b.check();
  b.failure("HTTP_429","15");
  t.mock.timers.setTime(now+14999);
  assert.throws(()=>b.check(),/HTTP_429/);
  t.mock.timers.setTime(now+15000);
  b.check();
  b.failure("HTTP_429",new Date(now+180000).toUTCString());
  b.failure("HTTP_429","10");
  t.mock.timers.setTime(now+119999);
  assert.throws(()=>a.check(),/DAILY_LIMIT/);
  t.mock.timers.setTime(now+120000);
  a.check();
  unspecified.check();
  assert.throws(()=>b.check(),/HTTP_429/);
  t.mock.timers.setTime(now+180000);
  b.check();
});

test("recheck uses the leading supplier again, never treats a replacement as stable and revisits the next price",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  for(const mode of ["rise","change","gone","timeout","stop","same","taxes","quota"]){
    let remaining=mode==="quota"?2:5;
    const calls:string[]=[];
    const events=await run({
      remainingTuniuRequests:()=>remaining,
      tuniuSession:async()=>async(name,args)=>{
        assert.ok(remaining-->0);
        t.mock.timers.tick(25);
        if(name==="searchLowestPriceFlight")return {successCode:true,data:[tn,{...before,basePrice:396}]};
        const no=(args as {flightNo:string}).flightNo;
        const again=calls.includes(no);
        calls.push(no);
        if(no==="MU2269")return {successCode:true,flightInfo:[before],
          cabinInfo:[{...before,basePrice:396,cabinPriceId:"private-ref-2"}]};
        if(again&&mode==="timeout")throw new DOMException("timeout","TimeoutError");
        const change=again&&mode==="rise"?{basePrice:420}:again&&mode==="change"?{cabinPriceId:"new"}:
          again&&mode==="taxes"?{basePrice:360,totalTax:190}:{};
        return {successCode:true,flightInfo:[again&&mode==="stop"?{...tn,type:"经停"}:tn],
          cabinInfo:again&&mode==="gone"?[]:[{...ordinary,...change}]};
      }
    });
    const details=events.flatMap(e=>e.type==="detail"&&e.detail.source==="途牛"?[e.detail]:[]);
    const shouldCheckNext=["rise","gone","timeout","stop"].includes(mode);
    if(mode==="quota") {
      assert.deepEqual(calls,["9C8760"]);
      assert.equal(details[0]!.recheck,undefined);
      continue;
    }
    assert.deepEqual(calls,shouldCheckNext?["9C8760","9C8760","MU2269","MU2269"]:["9C8760","9C8760"],mode);
    if(mode==="stop")assert.ok(events.some(e=>e.type==="exclude"&&e.target.flight==="9C8760"));
    else assert.equal(details[1]?.recheck?.status,mode==="rise"?"changed":mode==="change"?"replaced":
      mode==="same"?"unchanged":mode==="taxes"?"components":"withdrawn",mode);
    if (shouldCheckNext) {
      assert.equal(details.at(-1)?.recheck?.status,"unchanged");
      assert.equal(details.at(-1)?.offers[0]?.subtotal,59600);
    }
  }
});

test("when the best reference goes stale or rises, the same flight's runner-up beats another flight",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  for (const issue of ["stale","rise"]) {
    const calls:string[]=[];
    const base=vfFixture([595,596,600],calls,()=>{});
    const events=await run({variflightSession:async signal=>{
      const read=await base(signal);
      return async(name,args)=>{
        const option=(args as {option_id:string}).option_id;
        const data=await read(name,args);
        if(option!=="F_secret0"||calls.filter(x=>x===option).length<2)return data;
        if (name==="flight_card_view") {
          if(issue==="stale")return {...data as object,unavailable:true};
          (data as {card:{price:{amount:number}}}).card.price.amount=420;
        }
        if (name==="flight_product_detail"){
          const prices=(data as {products:{unit_prices:{adult:{amount:number;fare:number}}}[]}).products[0]!.unit_prices.adult;
          prices.amount=620;prices.fare=420;
        }
        return data;
      };
    }});
    assert.deepEqual(calls,["F_secret0","F_secret1","F_secret0","F_secret1"],issue);
    const refreshed=events.flatMap(e=>e.type==="detail"&&e.detail.source==="飞常准"?[e.detail]:[]).at(-1);
    assert.equal(refreshed?.offers[0]?.subtotal,59600);
    assert.equal(refreshed?.recheck?.status,"replaced");
  }
});

test("other sellers cannot spend the last Tuniu request reserved for its best quote",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  for (const both of [true,false]) {
    let budget=3;
    const calls:string[]=[];
    const lead={...before,basePrice:390,flightNumber:"ZH9204"};
    const events=await run({
      remainingTuniuRequests:()=>budget,
      tuniuSession:async()=>async(name,args)=>{
        assert.ok(budget-->0);
        if(name==="searchLowestPriceFlight")return {successCode:true,data:[lead,...(both?[{...before,basePrice:440}]:[])]};
        calls.push((args as {flightNo:string}).flightNo);
        return {successCode:true,flightInfo:[lead],cabinInfo:[{...lead,cabinPriceId:"private-ref"}]};
      },
      probe:async(r,_,o)=>probe(r,{携程:none,同程:none,Kiwi:none,"Trip.com":none,
        飞猪:async()=>({received:1,items:[{source:"飞猪",...target,from:"XIY",to:"SZX",date:q.date,listedCny:397}]})},o),
      variflightSession:vfFixture([640,640],[]),
    });
    assert.deepEqual(calls,["ZH9204","ZH9204"]);
    assert.ok(events.some(e=>e.type==="detail"&&e.detail.flight==="ZH9204"&&e.detail.recheck?.status==="unchanged"));
    assert.ok(events.some(e=>e.type==="progress"&&e.pending===1));
  }
});

test("a late lead-only source does not block repricing of the available lead",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const results:SearchEvent[]=[];
  let checkedBeforeSlow=false;
  await search(q,new AbortController().signal,e=>results.push(e),undefined,0,{
    ...offline,
    probe:async(r,_,o)=>{
      await new Promise(resolve=>setImmediate(resolve));
      checkedBeforeSlow=results.some(e=>e.type==="detail"&&e.detail.recheck?.status==="unchanged");
      t.mock.timers.tick(25100);
      return offline.probe(r,undefined,o);
    },
    tuniuSession:async()=>async name=>name==="searchLowestPriceFlight"?{successCode:true,data:[before]}:
      {successCode:true,flightInfo:[before],cabinInfo:[{...before,cabinPriceId:"private-ref"}]},
  });
  assert.ok(checkedBeforeSlow);
  assert.ok(results.some(e=>e.type==="progress"&&e.pending===0&&!e.reason));
});

test("all potentially cheaper lead-only flights keep their place through separate rate windows",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const late={...before,flightNumber:"ZH9990",departureTime:q.date+" 12:35",arrivalTime:q.date+" 15:05",basePrice:"320"};
  const last={flight:"ZH9990",departure:"12:35"};
  let remaining=3;
  let vfCalls=0;
  const calls:string[]=[];
  const providers:Providers={...offline,
    remainingTuniuRequests:()=>remaining,
    tuniuRetryAt:(now,n)=>remaining<n ? now + 60000 + n * 1000 : undefined,
    variflightSession:async()=>{ vfCalls++; throw new Error("DAILY_LIMIT"); },
    probe:async(r,_,o)=>probe(r,{携程:none,同程:none,Kiwi:none,"Trip.com":none,
      飞猪:async()=>({received:2,items:[{source:"飞猪",...last,from:"XIY",to:"SZX",date:q.date,listedCny:409},
        {source:"飞猪",...target,from:"XIY",to:"SZX",date:q.date,listedCny:397}]})},o),
    tuniuSession:async()=>async(name,args)=>{
      assert.ok(remaining-- > 0);
      if(name==="searchLowestPriceFlight"){
        const window=(args as {departureTime?:string}).departureTime;
        calls.push(window??"list");
        return {successCode:true,data:window?.startsWith("12:")?[late]:window?[before]:[tn]};
      }
      const f=(args as {flightNo:string}).flightNo;
      const row=f==="9C8760"?tn:f===last.flight?late:before;
      calls.push(f);
      return {successCode:true,flightInfo:[row],cabinInfo:[{...row,cabinPriceId:"private-ref"}]};
    }};
  const events=await run(providers);
  const deferred=events.filter(e=>e.type==="deferred");
  assert.deepEqual(deferred,[{type:"deferred",target,retryAt:fixed+63000},{type:"deferred",target:last,retryAt:fixed+63000}]);
  assert.deepEqual(calls,["list","9C8760","9C8760"]);
  t.mock.timers.tick(64000);
  remaining=3;
  const result:SearchEvent[]=[];
  await search(q,new AbortController().signal,e=>result.push(e),{...target,mode:"tuniu"},0,providers);
  assert.deepEqual(calls.slice(3),["08:34-08:36","MU2269","MU2269"]);
  assert.equal(vfCalls,1);
  assert.ok(result.some(e=>e.type==="detail"&&e.detail.recheck?.status==="unchanged"));
  assert.ok(!result.some(e=>e.type==="checking"||e.type==="deferred"||e.type==="detail"&&e.detail.source==="飞常准"));
  let board=[...events,...result].reduce(update,empty);
  const next=followPlan(grouped(board),board.queue,board.progress!.retryAt!,false,Date.now());
  assert.deepEqual(next?.target,last);
  t.mock.timers.tick(64000);
  remaining=3;
  await search(q,new AbortController().signal,e=>{board=update(board,e)},{...next!.target,mode:next!.mode},0,providers);
  assert.deepEqual(calls.slice(6),["12:34-12:36","ZH9990","ZH9990"]);
  assert.equal(grouped(board)[0]?.prices[0]?.subtotal,52000);
  assert.equal(grouped(board)[0]?.details?.途牛?.recheck?.status,"unchanged");
  assert.equal(board.queue.length,0);
});

test("a direct flight lookup repeats its own best fare and never spends calls on a cheaper neighbour",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  for (const budget of [2,3]) {
    const requested={...before,basePrice:430};
    const calls:string[]=[];
    const events:SearchEvent[]=[];
    let remaining=budget;
    await search(q,new AbortController().signal,e=>events.push(e),target,0,{
      ...offline,remainingTuniuRequests:()=>remaining,tuniuRetryAt:()=>remaining<2?fixed+61000:undefined,
      tuniuSession:async()=>async(name,args)=>{
        assert.ok(remaining-->0);
        if (name==="searchLowestPriceFlight") return {successCode:true,data:[requested,{...before,flightNumber:"ZH9999"}]};
        calls.push((args as {flightNo:string}).flightNo);
        return {successCode:true,flightInfo:[requested],cabinInfo:[{...requested,cabinPriceId:"private-ref"}]};
      },
    });
    assert.deepEqual(calls,Array(budget-1).fill("MU2269"));
    assert.equal(events.some(e=>e.type==="detail" && e.detail.recheck?.status==="unchanged"),budget===3);
    assert.equal(events.some(e=>e.type==="deferred" && e.target.flight===target.flight),budget===2);
  }
});

test("a targeted lookup with one call left waits for a complete price check, never schedules on daily exhaustion",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  for(const limited of [true,false]){
    let calls=0;
    const events:SearchEvent[]=[];
    await search(q,new AbortController().signal,e=>events.push(e),target,0,{
      ...offline,tuniuRetryAt:()=>limited?fixed+61000:undefined,
      tuniuSession:async()=>{calls++;throw new Error("DAILY_LIMIT");}
    });
    assert.equal(calls,limited?0:1);
    assert.equal(events.some(e=>e.type==="deferred"),limited);
  }
});

test("market-only totals can trigger real cabin lookup but only with eligible baggage, price and time",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const candidate={ ...target,arrival:"11:25",arrivalDate:q.date,source:"RouteAnyDay" as const,
    market:{total:55000,observedAt:fixed,expiresAt:fixed+50000,includedKg:20} };
  assert.equal(nextCandidate([candidate],63000,30),undefined);
  assert.equal(nextCandidate([candidate],63000,20,fixed+50000),undefined);
  assert.equal(nextCandidate([candidate],54000,20),undefined);
  const events=await run({
    routeAnyDay:async()=>({received:1,rows:[candidate]}),
    tuniuSession:async()=>async(name,args)=>{
      const x=args as {departureTime?:string,flightNo?:string};
      const expensive={...tn,basePrice:430};
      if(name==="searchLowestPriceFlight")return {successCode:true,data:x.departureTime?[before]:[expensive]};
      const f=x.flightNo===before.flightNumber?before:expensive;
      return {successCode:true,flightInfo:[f],cabinInfo:[{...f,baggageInfo:"20kg",cabinPriceId:"private-ref"}]};
    }
  },20);
  assert.ok(events.some(e=>e.type==="detail"&&e.detail.flight===target.flight&&e.detail.offers[0]?.subtotal===55000));
});

test("the schedule can be shared by a time window but prices and eligibility always come from fresh cabins",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const timetable=new TuniuTimetable();
  const calls:string[]=[];
  let amount="530", arrival=before.arrivalTime, available=5;
  const other={...before,flightNumber:"MU2331",basePrice:"700",departureTime:q.date+" 10:35",arrivalTime:q.date+" 13:25"};
  const providers:Providers={...offline,timetable,remainingTuniuRequests:()=>available,
    tuniuRetryAt:(now,n)=>available<n ? now+61000 : undefined,
    tuniuSession:async()=>async(name,args)=>{
      assert.ok(available-->0);
      if (name==="searchLowestPriceFlight") {
        calls.push((args as {departureTime:string}).departureTime);
        return {successCode:true,data:[before,other]};
      }
      const f=(args as {flightNo:string}).flightNo===before.flightNumber ? {...before,arrivalTime:arrival}:other;
      calls.push(f.flightNumber);
      return {successCode:true,flightInfo:[f],cabinInfo:[{...f,cabinPriceId:"private-ref",
        basePrice:f.flightNumber===before.flightNumber?amount:"550",baggageInfo:"20kg"}]};
    }};
  const follow=async(p=target)=>{
    const events:SearchEvent[]=[];
    await search(q,new AbortController().signal,e=>events.push(e),{...p,mode:"tuniu",benchmark:{...target,flight:"MU9999",subtotal:63000}},20,providers);
    return events;
  };
  const expensive=await follow();
  assert.deepEqual(calls.splice(0),["00:00-11:59","MU2269"]);
  assert.ok(expensive.some(e=>e.type==="detail"&&e.detail.offers[0]?.subtotal===73000));
  assert.ok(expensive.some(e=>e.type==="progress"&&!e.reason));
  available=1;
  await follow({flight:"MU2331",departure:"10:35"});
  assert.deepEqual(calls.splice(0),["MU2331"]);
  amount="370"; available=5;
  const cheap=await follow();
  assert.deepEqual(calls.splice(0),["MU2269","MU2269"]);
  assert.ok(cheap.some(e=>e.type==="detail"&&e.detail.recheck?.status==="unchanged"&&e.detail.offers[0]?.subtotal===57000));
  arrival=q.date+" 11:30";
  const changed=await follow();
  assert.ok(changed.some(e=>e.type==="detail"&&e.detail.error==="航班信息不符"&&!e.detail.offers.length));
  assert.equal(timetable.forRoute(q,fixed+300000,false).times.size,0);
});

test("a flight missed by the wide window is looked up precisely and a new itinerary cannot inherit it",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const timetable=new TuniuTimetable();
  const calls:string[]=[];
  const events:SearchEvent[]=[];
  await search(q,new AbortController().signal,e=>events.push(e),{...target,mode:"tuniu",benchmark:{...target,flight:"MU9999",subtotal:53000}},0,{
    ...offline,timetable,tuniuSession:async()=>async(name,args)=>{
      if (name==="searchLowestPriceFlight") {
        const window=(args as {departureTime:string}).departureTime;
        calls.push(window);
        return {successCode:true,data:window==="08:34-08:36"?[before]:[]};
      }
      return {successCode:true,flightInfo:[before],cabinInfo:[{...before,cabinPriceId:"private-ref"}]};
    }});
  assert.deepEqual(calls,["00:00-11:59","08:34-08:36"]);
  assert.ok(events.some(e=>e.type==="detail"&&e.detail.offers.length));
  assert.equal(timetable.forRoute(q,fixed,false).times.size,1);
  assert.equal(timetable.forRoute(route("XIY","SZX","2026-12-24"),fixed,false).times.size,0);
  assert.throws(()=>parseQuery({from:"XIY",to:"SZX",date:q.date,target:{...target,benchmark:{...target,subtotal:1}}}));
});

test("a second listing can reveal a real price drop at an already seen time",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const leading={...before,flightNumber:"MU2201",basePrice:"430"};
  const high={...before,flightNumber:"MU2202",basePrice:"550"};
  const reduced={...high,basePrice:"320"};
  const follow={...before,flightNumber:"MU2203",basePrice:"500"};
  const timetable=new TuniuTimetable();
  let generation=0, capacity=5;
  const calls:string[]=[];
  const providers:Providers={...offline,timetable,
    remainingTuniuRequests:()=>capacity,
    tuniuSession:async()=>async(name,args)=>{
      assert.ok(capacity-->0);
      if (name==="searchLowestPriceFlight") {
        generation++;
        return {successCode:true,data:generation===1?[leading,high]:[follow,reduced]};
      }
      const f=[leading,follow,reduced].find(f=>f.flightNumber===(args as {flightNo:string}).flightNo)!;
      calls.push(f.flightNumber);
      return {successCode:true,flightInfo:[f],cabinInfo:[{...f,cabinPriceId:"private-ref"}]};
    }};
  let board=(await run(providers)).reduce(update,empty);
  assert.deepEqual(calls.splice(0),["MU2201","MU2201"]);
  t.mock.timers.tick(61000);
  capacity=5;
  await search(q,new AbortController().signal,e=>{board=update(board,e)},
    {...target,flight:"MU2203",mode:"tuniu",benchmark:{...target,flight:"MU2201",subtotal:63000}},0,providers);
  assert.deepEqual(calls,["MU2203","MU2202","MU2202"]);
  const best=grouped(board)[0]!;
  assert.equal(best.prices[0]?.subtotal,52000);
  assert.equal(best.prices[0]?.listed,52000);
  assert.equal(best.details?.途牛?.recheck?.status,"unchanged");
});

test("unchanged cabin leaders repeated in a precise time lookup do not consume the next flight's calls",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const old={...before,basePrice:"410"};
  const next={...before,flightNumber:"CZ3280",basePrice:"440"};
  const calls:string[]=[];
  const providers:Providers={...offline,timetable:new TuniuTimetable(),
    tuniuSession:async()=>async(name,args)=>{
      if (name==="searchLowestPriceFlight") {
        const window=(args as {departureTime?:string}).departureTime;
        return {successCode:true,data:window==="08:34-08:36"?[old,next]:[old]};
      }
      const f=(args as {flightNo:string}).flightNo===next.flightNumber ? next : old;
      calls.push(f.flightNumber);
      return {successCode:true,flightInfo:[f],cabinInfo:[{...f,cabinPriceId:"private-ref"}]};
    }};
  let board=(await run(providers)).reduce(update,empty);
  const benchmark=recheckLimit(grouped(board),fixed)!;
  assert.deepEqual(calls.splice(0),["MU2269","MU2269"]);
  t.mock.timers.tick(61000);
  await search(q,new AbortController().signal,e=>{board=update(board,e)},
    {...target,flight:"CZ3280",mode:"tuniu",benchmark},0,{...providers,timetable:new TuniuTimetable()});
  assert.deepEqual(calls,["CZ3280"]);
  assert.equal(recheckLimit(grouped(board),Date.now())?.subtotal,61000);
  assert.equal(grouped(board)[1]?.prices[0]?.subtotal,64000);
});

test("a higher same-source list suspends the old leader before checking the alternative",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const old={...before,flightNumber:"MU2201",basePrice:"430"};
  const alternatives=[{...old,basePrice:"490"},{...old,flightNumber:"MU2202",basePrice:"450"},
    {...old,flightNumber:"MU2203",basePrice:"500"}];
  let capacity=5, later=false;
  const calls:string[]=[];
  const providers:Providers={...offline,timetable:new TuniuTimetable(),
    remainingTuniuRequests:()=>capacity,
    tuniuSession:async()=>async(name,args)=>{
      assert.ok(capacity-->0);
      if (name==="searchLowestPriceFlight") return {successCode:true,data:later?alternatives:[old]};
      const f=later?alternatives.find(r=>r.flightNumber===(args as {flightNo:string}).flightNo)!:old;
      calls.push(f.flightNumber);
      return {successCode:true,flightInfo:[f],cabinInfo:[{...f,cabinPriceId:"private-ref"}]};
    }};
  let board=(await run(providers)).reduce(update,empty);
  const benchmark=recheckLimit(grouped(board),fixed)!;
  assert.equal(benchmark.subtotal,63000);
  assert.equal(benchmark.source,"途牛");
  t.mock.timers.tick(61000);
  later=true;
  calls.length=0;
  capacity=5;
  await search(q,new AbortController().signal,e=>{
    board=update(board,e);
    if (e.type==="list" && e.source==="途牛") assert.equal(recheckLimit(grouped(board),Date.now()),undefined);
  },{...target,flight:"MU2203",mode:"tuniu",benchmark},0,providers);
  assert.deepEqual(calls,["MU2203","MU2202","MU2201","MU2202"]);
  assert.equal(grouped(board)[0]?.prices[0]?.subtotal,65000);
  assert.equal(recheckLimit(grouped(board),Date.now())?.flight,"MU2202");
  assert.equal(grouped(board).find(g=>g.flight.flight===old.flightNumber)?.prices[0]?.subtotal,69000);
});

for (const reason of ["expiry","stopover"]) test("release the benchmark after "+reason+" during a supplemental check",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const alternate={...before,flightNumber:"MU2202",basePrice:"450"};
  const follow={...before,flightNumber:"MU2203",basePrice:"500"};
  const stopped={...before,type:"经停",basePrice:"430"};
  const calls:string[]=[],events:SearchEvent[]=[];
  await search(q,new AbortController().signal,e=>events.push(e),
    {...target,flight:"MU2203",mode:"tuniu",benchmark:{...target,subtotal:63000,expiresAt:fixed+(reason==="expiry"?4000:70000)}},0,{
      ...offline,timetable:new TuniuTimetable(),
      tuniuSession:async()=>async(name,args)=>{
        if (name==="searchLowestPriceFlight") return {successCode:true,data:[follow,alternate,...(reason==="stopover"?[stopped]:[])]};
        const f=(args as {flightNo:string}).flightNo===follow.flightNumber?follow:alternate;
        if (f===follow) t.mock.timers.tick(8000);
        calls.push(f.flightNumber);
        return {successCode:true,flightInfo:[f],cabinInfo:[{...f,cabinPriceId:"private-ref"}]};
      }
    });
  assert.deepEqual(calls,["MU2203","MU2202","MU2202"]);
  const best=grouped(events.reduce(update,empty))[0]!;
  assert.equal(best.prices[0]?.subtotal,65000);
  assert.equal(best.details?.途牛?.recheck?.status,"unchanged");
});

test("deferred lookups also check cheaper neighbours in the narrow window before repeating a higher price",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const calls:string[]=[], events:SearchEvent[]=[];
  const b={...before,basePrice:480},c={...before,flightNumber:"ZH9204",basePrice:310};
  await search(q,new AbortController().signal,e=>events.push(e),{...target,mode:"tuniu"},0,{
    ...offline,remainingTuniuRequests:()=>5-calls.length,
    tuniuSession:async()=>async(name,args)=>{
      if(name==="searchLowestPriceFlight"){calls.push("list");return {successCode:true,data:[b,c]};}
      const f=(args as {flightNo:string}).flightNo===b.flightNumber?b:c;
      calls.push(f.flightNumber);
      return {successCode:true,flightInfo:[f],cabinInfo:[{...f,cabinPriceId:"private-ref"}]};
    }
  });
  assert.deepEqual(calls,["list","MU2269","ZH9204","ZH9204"]);
  assert.ok(events.some(e=>e.type==="list"&&e.extra&&e.rows.some(r=>r.flight===c.flightNumber)));
  assert.ok(events.some(e=>e.type==="detail"&&e.detail.recheck?.status==="unchanged"&&e.detail.offers[0]?.subtotal===51000));
  assert.ok(events.some(e=>e.type==="progress"&&!e.reason));
});

test("the whole domestic shortlist survives a narrow follow-up and the last flight can become the winner",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  const amounts=[700,710,720,730,740,560];
  const flights=amounts.map((_,i)=>({...before,flightNumber:"MU220"+i,
    departureTime:q.date+" "+(10+i)+":35",arrivalTime:q.date+" "+(13+i)+":25",basePrice:String(300+i*10)}));
  let budget=5;
  const providers:Providers={...offline,
    remainingTuniuRequests:()=>budget,
    tuniuRetryAt:(now,n)=>budget<n ? now+61000 : undefined,
    tuniuSession:async()=>async(name,args)=>{
      assert.ok(budget-->0);
      if (name==="searchLowestPriceFlight") {
        const window=(args as {departureTime?:string}).departureTime;
        return {successCode:true,data:window?flights.filter(f=>f.departureTime.slice(11,13)===window.slice(0,2)):flights};
      }
      const i=flights.findIndex(f=>f.flightNumber===(args as {flightNo:string}).flightNo);
      return {successCode:true,flightInfo:[flights[i]],cabinInfo:[{...flights[i],cabinPriceId:"private-ref",
        basePrice:String(amounts[i]!-200),baggageInfo:"20kg"}]};
    }};
  let board=(await run(providers,20)).reduce(update,empty);
  const plan=()=>followPlan(grouped(board,20),board.queue,board.progress?.retryAt??fixed,false,Date.now());
  assert.equal(board.progress?.pending,2);
  assert.deepEqual(board.queue.map(i=>i.target.flight),["MU2204","MU2205","MU2200"]);
  const advance=async()=>{
    const next=plan()!;
    if (next.retryAt>Date.now()) { t.mock.timers.tick(next.retryAt-Date.now()+350); budget=5; }
    await search(q,new AbortController().signal,e=>{board=update(board,e)},{...next.target,mode:next.mode},20,providers);
  };
  await advance();
  assert.equal(board.progress?.pending,1);
  assert.equal(plan()?.target.flight,"MU2205");
  await advance();
  assert.equal(plan()?.target.flight,"MU2205");
  await advance();
  const [winner]=grouped(board,20);
  assert.equal(winner?.flight.flight,"MU2205");
  assert.equal(winner?.prices[0]?.subtotal,56000);
  assert.equal(winner?.details?.途牛?.recheck?.status,"unchanged");
  assert.equal(board.progress?.checked,6);
  assert.equal(board.progress?.pending,0);
  assert.equal(plan(),undefined);
});

test("a leading unrepeated quote still gets a scheduled follow-up after the last quota slot",async t=>{
  t.mock.timers.enable({apis:["Date"],now:fixed});
  let budget=2;
  const events=await run({
    tuniuRetryAt:(_,n)=>budget<n?fixed+61000:undefined,
    remainingTuniuRequests:()=>budget,
    tuniuSession:async()=>async(name)=>{
      budget--;
      return name==="searchLowestPriceFlight"?{successCode:true,data:[before]}:
        {successCode:true,flightInfo:[before],cabinInfo:[{...before,cabinPriceId:"private-ref"}]};
    }
  });
  assert.ok(events.some(e=>e.type==="deferred"&&e.target.flight==="MU2269"));
});
