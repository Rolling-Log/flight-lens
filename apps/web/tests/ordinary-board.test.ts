import test from "node:test";
import assert from "node:assert/strict";
import { compareQuote, compareSeller, deadline, empty, expireItems, followPlan, grouped, interruptReview, listedDifference, lowerMarket, selectWinner, sellerMatches, sellerReceipt, update, withSellers } from "../app/ordinary/board.js";

const target = { flight:"HU7607", departure:"17:30" };
const list = update(empty, { type:"list", source:"飞常准", note:"", rows:[
  { ...target, source:"飞常准", subtotal:65000 },
  { flight:"CA1234", departure:"08:01", source:"飞常准", subtotal:70000 },
] });
const checking = update(list, { type:"checking", target });

test("a replacement list overwrites the old Tuniu fare for each refreshed flight only",()=>{
  const neighbour={flight:"CA1200",departure:target.departure};
  const old=update(empty,{type:"list",source:"途牛",note:"",rows:[
    {...neighbour,source:"途牛",subtotal:85000},{...target,source:"途牛",subtotal:78000},
  ]});
  const change=(b:typeof old,subtotal:number)=>update(b,{type:"list",source:"途牛",extra:true,note:"",
    rows:[{...neighbour,source:"途牛",subtotal}]});
  const lower=change(old,55000);
  assert.equal(grouped(lower)[0].prices[0].subtotal,55000);
  const higher=change(lower,92000);
  assert.deepEqual(grouped(higher).map(g=>g.prices[0].subtotal),[78000,92000]);
});

test("a targeted refresh removes stale leads from the same supplier only",()=>{
  const row={...target,source:"飞猪" as const,listed:39700};
  const old=update(list,{type:"list",source:"飞猪",note:"",rows:[row]});
  const fresh=update(old,{type:"list",source:"飞猪",note:"",lookup:target,
    rows:[{...row,listed:43000,observedAt:time},{...row,listed:48000,observedAt:time}]});
  assert.deepEqual(grouped(fresh)[0].leads.map(r=>r.listed),[43000,48000]);
  assert.equal(grouped(fresh)[0].prices[0].subtotal,65000);
  assert.equal(grouped(fresh)[0].leads[0].observedAt,time);
});

test("tracking links are not extra offers and a manual retry reopens missing channels",()=>{
  const row={...target,source:"飞猪" as const,listed:45000};
  const priced=update(list,{type:"list",source:"飞猪",note:"",rows:[
    {...row,url:"https://router.feizhu.com/?session=a"},{...row,url:"https://router.feizhu.com/?session=b"},row,
  ]});
  const failed=update(priced,{type:"list",source:"携程",note:"超时",rows:[],extra:true,lookup:target});
  const g=grouped(failed)[0];
  assert.equal(g.leads.length,1);
  assert.ok(g.leads[0].url);
  assert.deepEqual(g.missing,["同程"]);
  const manual=update(failed,{type:"checking",target,refreshLeads:true});
  assert.deepEqual(grouped(manual).find(g=>g.flight.flight===target.flight)?.missing,["同程","携程"]);
});

test("only uncovered domestic sellers are looked up for the selected flight",()=>{
  const partial=update(list,{type:"list",source:"同程",note:"",rows:[{...target,source:"同程",listed:49200}]});
  const limited=update(partial,{type:"list",source:"携程",note:"今日额度已用完",rows:[]});
  assert.deepEqual(grouped(limited)[0].missing,["飞猪"]);
  const done=update(limited,{type:"list",source:"飞猪",note:"未匹配",rows:[],extra:true,lookup:target});
  const [selected,other]=grouped(done);
  assert.deepEqual(selected.missing,[]);
  assert.deepEqual(other.missing,["同程","飞猪"]);
  assert.equal(selected.prices[0].subtotal,65000);
  assert.equal(selected.leads[0].listed,49200);
  assert.deepEqual(grouped(list)[0].missing,["同程","携程","飞猪"]);
});
const time = Date.parse("2026-12-16T18:30:00+08:00");
const detail = { ...target, source:"飞常准" as const, observedAt:time, expiresAt:time + 64000,
  offers:[{ fare:67000, taxes:5000, fuel:15000, subtotal:87000, seats:1, conditions:[] }], restricted:[] };

test("the listed domestic price and its arrival time stay on the same itinerary",()=>{
  const arrivalDate="2026-12-23";
  const vf=update(empty,{type:"list",source:"飞常准",note:"",rows:[
    {...target,source:"飞常准",arrivalDate,arrival:"21:10",subtotal:64000}]});
  const board=update(vf,{type:"list",source:"途牛",note:"",rows:[
    {...target,source:"途牛",arrivalDate,arrival:"21:50",subtotal:49000}]});
  const [g]=grouped(board);
  assert.equal(g.flight.arrival,"21:50");
  assert.deepEqual(g.prices.map(p=>p.subtotal),[49000]);
  const [rechecked]=grouped(update(board,{type:"detail",detail:{...detail,source:"途牛",arrival:"21:10",arrivalDate}}));
  assert.equal(rechecked.flight.arrival,"21:10");
  assert.equal(rechecked.prices[0].listed,undefined);
});

test("seller coverage reflects checked bags and subsequent arrival corrections",()=>{
  const arrivalDate="2026-12-23";
  const option={name:"Eco",kilos:10,refundable:false,exchangeable:false};
  const fare={seller:"ABC",kind:"wego" as const,total:50000,productKey:"one",termsKey:"terms",recheck:"same" as const,url:"https://www.wego.cn/",option};
  const report={...target,arrival:"21:10",arrivalDate,observedAt:time,expiresAt:time+60000,partial:false,fares:[fare]};
  const batch={reports:[report],partial:false,candidates:1};
  assert.equal(withSellers(empty,batch,time,undefined,20).notes.Wego,"返回 1 班 · 托运不足或待核");
  const covered={...report,flight:"MU1234",expiresAt:time+30000,fares:[{...fare,option:{...option,kilos:20}}]};
  const selected=withSellers(empty,{reports:[report,covered],partial:false,candidates:2},time,undefined,20);
  assert.equal(selected.notes.Wego,"返回 2 班 · 1 班托运达标 · 1 班复查");
  assert.equal(expireItems(selected,arrivalDate,time+30000).notes.Wego,"返回 1 班 · 托运不足或待核");
  const mixed={...report,fares:[fare,{...fare,kind:"partner" as const,option:{...option,kilos:20}}]};
  assert.equal(withSellers(empty,{...batch,reports:[mixed]},time,undefined,20).notes.Wego,"1 班报价 · 0 班复查");
  const board=withSellers(empty,batch,time,undefined,10);
  assert.equal(board.notes.Wego,"1 班报价 · 1 班复查");
  const mismatch=update(board,{type:"detail",detail:{...detail,arrivalDate,arrival:"21:11"}});
  assert.equal(mismatch.notes.Wego,"返回 1 班 · 班次时刻不符");
  assert.equal(grouped(mismatch,10)[0].bestMarket,undefined);
  const corrected=update(mismatch,{type:"detail",detail:{...detail,arrivalDate,arrival:"21:10"}});
  assert.equal(corrected.notes.Wego,"1 班报价 · 1 班复查");
});

test("checked prices replace initial subtotals and are separated from unchecked flights", () => {
  const checked = update(checking,{ type:"detail", detail });
  const extra = update(checked,{ type:"list",source:"同程",rows:[{ ...target, source:"同程", listed:44700 }],note:"" });
  const [first, second] = grouped(extra);
  assert.equal(first.prices[0].subtotal,87000);
  const conflict = update(checking,{ type:"detail", detail:{ ...detail, startingFare:72000 } });
  assert.equal(grouped(conflict).find(g => g.flight.flight === target.flight)?.prices.length,0);
  assert.equal(first.leads[0].listed,44700);
  assert.equal(second.prices[0].subtotal,70000);
  assert.equal(second.details,undefined);
  const recheck = update(checked,{type:"checking",target});
  const failed = update(recheck,{type:"detail",detail:{ ...detail, offers:[], error:"报价失效" }});
  assert.equal(grouped(failed).at(-1)?.prices.length,0);
});

test("an excluded flight cannot come back via late supplements", () => {
  const excluded = update(checking,{ type:"exclude",target,reason:"经停" });
  const late = update(excluded,{ type:"list",source:"同程",extra:true,rows:[{ ...target, source:"同程",listed:45000 }],note:"" });
  assert.equal(late.selected,undefined);
  assert.deepEqual(grouped(late).map(g => g.flight.flight),["CA1234"]);
});

test("expiry respects seller, scheduled departure and the local trial cap", () => {
  const board = update(checking,{ type:"detail",detail });
  assert.equal(deadline(board,"2026-12-23",time),time+64000);
  assert.equal(deadline(list,"2026-12-23",time),time+300000);
  const near = Date.parse("2026-12-23T08:00:20+08:00");
  assert.equal(deadline(list,"2026-12-23",near),near+40000);
  assert.equal(grouped(expireItems(list,"2026-12-23",near+40000)).length,1);
  const two = update(board,{ type:"detail", detail:{ ...detail,source:"途牛",expiresAt:undefined } });
  const after = expireItems(two,"2026-12-23",time+64000);
  assert.deepEqual(grouped(after)[0].prices.map(p => p.source),["途牛"]);
  assert.equal(deadline(after,"2026-12-23",time), time+300000);
});

test("an automatic recheck withdraws the selected supplier only, keeps the comparison across navigation and expires it",()=>{
  const ready=update(update(checking,{type:"detail",detail}),{type:"detail",detail:{...detail,source:"途牛",expiresAt:undefined}});
  const waiting=update(ready,{type:"rechecking",source:"飞常准",target});
  assert.deepEqual(grouped(waiting)[0].prices.map(p=>p.source),["途牛"]);
  const again=update(waiting,{type:"detail",detail:{...detail,observedAt:time+1500,
    recheck:{status:"unchanged",previousAt:time,previousSubtotal:87000}}});
  assert.match(compareQuote(grouped(again)[0].details!.飞常准!)!,/复查/);
  const expired=expireItems(again,"2026-12-23",time+64000);
  assert.equal(compareQuote(grouped(expired)[0].details!.飞常准!),undefined);
  assert.deepEqual(grouped(expired)[0].prices.map(p=>p.source),["途牛"]);
});

test("only a matching same-seller fare explains a lower list price without inventing a discount",()=>{
  const ticket={...detail.offers[0],subtotal:61000,label:"航司新会员价"};
  const d={...detail,source:"途牛" as const,arrival:"19:40",restricted:[ticket,{...ticket,subtotal:62000,label:"首乘专享"}],
    offers:[{...ticket,subtotal:63000,label:undefined}]};
  const row={...target,source:"途牛" as const,subtotal:61000};
  assert.match(listedDifference(d,[row])!,/610.*航司新会员价.*630/);
  assert.doesNotMatch(listedDifference(d,[row])!,/首乘|涨价/);
  assert.equal(listedDifference(d,[{...row,source:"飞常准"}]),undefined);
  assert.equal(listedDifference(d,[{...row,arrival:"20:15"}]),undefined);
  assert.match(listedDifference({...d,restricted:[],needsBags:[ticket]},[row])!,/托运/);
  assert.equal(listedDifference(d,[{...row,subtotal:60000}]),"列表 ¥600，查舱 ¥630");
});

test("a retry cannot carry over a stale or lower price, even with two checking events",()=>{
  const first={...detail,offers:[{...detail.offers[0],productKey:"one"}]};
  const staged=update(update(update(list,{type:"detail",detail:first}),{type:"checking",target}),{type:"checking",target});
  const change=update(staged,{type:"detail",detail:{...first,observedAt:time+5000,offers:[{...first.offers[0],fare:68000,subtotal:88000}]}});
  const offer=grouped(change)[0];
  assert.equal(offer.prices[0].subtotal,88000);
  assert.match(compareQuote(offer.details!.飞常准!)!,/870.*880/);
  const repeat=update(change,{type:"rechecking",source:"飞常准",target});
  const stable=update(repeat,{type:"detail",detail:{...offer.details!.飞常准!,observedAt:time+6000,
    recheck:{status:"unchanged",previousAt:time+5000,previousSubtotal:88000}}});
  const done=update(stable,{type:"done"});
  assert.match(compareQuote(grouped(done)[0].details!.飞常准!)!,/870.*880/);
  assert.equal(done.prior,undefined);
  const withdrawn=update(staged,{type:"detail",detail:{...first,offers:[],observedAt:time+3000,error:"查舱失败"}});
  assert.equal(grouped(withdrawn).at(-1)!.prices.length,0);
  assert.match(compareQuote(grouped(withdrawn).at(-1)!.details!.飞常准!)!,/撤回/);
});

test("disagreeing schedules cannot borrow a different seller's time or silently repeat after rescheduling",()=>{
  const one={...detail,arrivalDate:"2026-12-23",arrival:"19:40",offers:[{...detail.offers[0],productKey:"a"}]};
  const two={...one,source:"途牛" as const,arrival:"20:05",offers:[{...one.offers[0],subtotal:59000}]};
  const board=update(checking,{type:"detail",detail:one});
  const mismatch=grouped(update(board,{type:"detail",detail:two})).find(g=>g.flight.flight===target.flight)!;
  assert.equal(mismatch.flight.arrival,undefined);
  assert.equal(mismatch.prices.length,0);
  assert.ok(mismatch.conflict);
  const again=update(board,{type:"checking",target});
  const changed=grouped(update(again,{type:"detail",detail:{...one,observedAt:time+9000,arrival:"20:30"}}))[0];
  assert.equal(changed.flight.arrival,"20:30");
  assert.equal(changed.details?.飞常准?.recheck?.status,"replaced");
});

test("an expiring market hint never takes a newer cabin quote with it",()=>{
  const market=update(empty,{type:"list",source:"RouteAnyDay",note:"",rows:[
    {...target,source:"RouteAnyDay",market:{total:55000,observedAt:time,expiresAt:time+8000}}
  ]});
  const active=update(market,{type:"detail",detail:{...detail,arrival:"19:20",arrivalDate:"2026-12-23"}});
  const after=expireItems(active,"2026-12-23",time+9000);
  assert.equal(grouped(after)[0].prices[0].subtotal,87000);
  assert.equal(grouped(after)[0].market.length,0);
  assert.equal(grouped(expireItems(after,"2026-12-23",time+70000)).length,0);
});

test("do not pair mismatched times or lead with a lower price that lacks requested baggage",()=>{
  const market=update(empty,{type:"list",source:"RouteAnyDay",note:"",rows:[0,20].map(kg=>({
    ...target,arrival:"11:25",arrivalDate:"2026-12-23",source:"RouteAnyDay",
    market:{total:kg?56000:50000,observedAt:time,expiresAt:time+60000,includedKg:kg}
  }))});
  const lead=update(market,{type:"list",source:"同程",note:"",rows:[
    {...target,source:"同程",listed:39700,arrival:"12:50",arrivalDate:"2026-12-23"}]});
  const active=update(lead,{type:"detail",detail:{...detail,arrival:"11:25",arrivalDate:"2026-12-23"}});
  assert.equal(grouped(active,20)[0].market[0].market?.total,56000);
  assert.equal(grouped(active,20)[0].bestMarket?.total,56000);
  assert.equal(grouped(active,30)[0].bestMarket,undefined);
  assert.equal(grouped(active)[0].bestMarket?.total,50000);
  assert.equal(grouped(active)[0].leads.length,0);
  assert.equal(grouped(active)[0].timeConflicts[0].listed,39700);
});

test("equal prices retain distinct sellers, arrival times and baggage limits",()=>{
  const base={...target,source:"RouteAnyDay" as const,arrival:"21:10",arrivalDate:"2026-12-23"};
  const market={total:60000,observedAt:time,expiresAt:time+60000,seller:"A",includedKg:0};
  const rows=[{...base,market},{...base,market:{...market,includedKg:20}},
    {...base,market:{...market,seller:"B"}},{...base,arrival:"21:11",market},{...base,market}];
  const board=update(empty,{type:"list",source:"RouteAnyDay",note:"",rows});
  const group=grouped(board,20)[0];
  assert.equal(group.rows.length,4);
  assert.equal(group.bestMarket?.includedKg,20);
  const report={...base,observedAt:time,expiresAt:time+60000,partial:false,fares:[]};
  assert.equal(sellerMatches(group,report),true);
  assert.equal(sellerMatches(group,{...report,arrival:"21:11"}),false);
  assert.equal(sellerMatches(group,{...report,flight:"MU2269"}),false);
  assert.equal(sellerMatches({...group,conflict:true},report),false);
});

test("automatic comparison follows a new lowest, while keeping an explicit flight selection",()=>{
  const lower={...detail,flight:"CA1234",departure:"08:01",offers:[{...detail.offers[0],subtotal:70000}]};
  const first=update(checking,{type:"detail",detail});
  const fresh=update(first,{type:"detail",detail:lower});
  assert.equal(selectWinner(fresh,0).selected?.flight,"CA1234");
  assert.equal(selectWinner({...fresh,pinned:target},0).selected?.flight,target.flight);
});

test("seller quotes show in a separate column and expired or replaced reports cannot leak through",()=>{
  const report={...target,arrival:"21:10",arrivalDate:"2026-12-23",observedAt:time,expiresAt:time+1000,partial:false,
    fares:[{seller:"ABC",kind:"partner" as const,total:50000}]};
  const board=withSellers(list,{reports:[report],partial:true,candidates:4},time);
  assert.match(board.notes.Wego!,/1 班报价 · 0 班复查/);
  const g=grouped(board,0)[0];
  assert.equal(g.bestMarket?.total,50000);
  assert.equal(g.market.length,0);
  assert.equal(g.prices[0].subtotal,65000);
  assert.equal(grouped(board,20)[0].bestMarket,undefined);
  assert.equal(grouped(expireItems(board,"2026-12-23",time+1000))[0].report,undefined);
  const cleared=withSellers(board,{reports:[],partial:false,candidates:0},time,target);
  assert.equal(grouped(cleared)[0].bestMarket,undefined);
  assert.equal(grouped(cleared)[0].report,undefined);
  const withdrawn={...report,fares:[{...report.fares[0],withdrawn:true as const}]};
  const active=withSellers(board,{reports:[withdrawn],partial:true,candidates:1},time,target);
  assert.equal(grouped(active)[0].bestMarket,undefined);
});

test("refresh removes the old purchase target while keeping a seller-only flight selectable",()=>{
  const fare={seller:"ABC",kind:"wego" as const,total:50000,productKey:"one",termsKey:"terms",recheck:"same" as const,url:"https://www.wego.cn/"};
  const report={...target,arrival:"21:10",arrivalDate:"2026-12-23",observedAt:time,expiresAt:time+1000,partial:false,fares:[fare]};
  const first=withSellers(empty,{reports:[report],partial:false,candidates:1},time);
  assert.equal(first.notes.Wego,"1 班报价 · 1 班复查");
  const excluded=update(first,{type:"exclude",target,reason:"经停"});
  assert.equal(excluded.notes.Wego,"未取得匹配报价");
  assert.ok(!JSON.stringify(excluded).includes(fare.url));
  const waiting=withSellers(first,{reports:[],partial:true,candidates:0},time+1,target);
  assert.equal(grouped(waiting)[0].bestMarket,undefined);
  assert.equal(grouped(waiting)[0].report,undefined);
  assert.ok(!JSON.stringify(waiting).includes(fare.url));
  const previous=sellerReceipt(report);
  assert.ok(previous && !JSON.stringify(previous).includes(fare.url));
  const fresh={...report,observedAt:time+100};
  assert.match(compareSeller(previous,fresh)!,/一致/);
  assert.match(compareSeller(previous,{...fresh,fares:[{...fare,total:49600}]})!,/500.*496/);
  assert.match(compareSeller(previous,{...fresh,fares:[{...fare,tax:10000}]})!,/税费/);
  assert.match(compareSeller(previous,{...fresh,repeatedSearch:true})!,/同一轮/);
  assert.match(compareSeller(previous,{...fresh,fares:[{...fare,productKey:"two"}]})!,/报价编号变更/);
  assert.match(compareSeller(previous,{...fresh,fares:[{...fare,productKey:"two",termsKey:"second"}]})!,/变化/);
  assert.match(compareSeller(previous,{...fresh,fares:[{...fare,withdrawn:true}]})!,/未确认/);
  assert.match(compareSeller(previous,{...fresh,observedAt:time+1000})!,/过期/);
  assert.equal(compareSeller(previous,report),undefined);
  const replaced=withSellers(waiting,{reports:[fresh],partial:false,candidates:1},time+100,target);
  assert.equal(grouped(replaced)[0].rows.length,1);
});

test("a late shortlist selects its cheapest qualifying offer without overriding a pinned flight",()=>{
  const reports=[510,610,710,810,910].map((total,i)=>({
    flight:"MU"+(2201+i),departure:"08:35",arrival:"11:25",arrivalDate:"2026-12-23",observedAt:time,
    expiresAt:time+60000,partial:false,fares:[{seller:"ABC",kind:"partner" as const,total:total*100}]
  }));
  const batch={reports,partial:false,candidates:5};
  const last={flight:"MU2205",departure:"08:35"};
  const board=selectWinner(update(empty,{type:"list",source:"飞猪",rows:[{...last,source:"飞猪",listed:42100}],note:""}),0);
  assert.equal(board.selected?.flight,last.flight);
  assert.equal(withSellers(board,batch,time).selected?.flight,"MU2201");
  assert.equal(withSellers(empty,batch,time).selected?.flight,"MU2201");
  assert.equal(withSellers({...board,pinned:last},batch,time).selected?.flight,last.flight);
});

test("a failed background request moves on by flight and source, without discarding a scheduled retry",()=>{
  const reports=[510,530].map((total,i)=>({
    flight:"ZH"+(9990+i),departure:"08:35",arrival:"11:25",arrivalDate:"2026-12-23",observedAt:time,
    expiresAt:time+60000,partial:false,fares:[{seller:"ABC",kind:"partner" as const,total:total*100}]
  }));
  const seller=withSellers(empty,{reports,partial:false,candidates:2},time);
  const board=update(seller,{type:"progress",checked:0,pending:2,variflightClosed:true});
  const plan=(b:typeof board)=>followPlan(grouped(b),b.queue,time,true);
  const first=plan(board)!;
  assert.equal(first.target.flight,"ZH9990");
  assert.equal(first.mode,"tuniu");
  const failed=interruptReview(board,first.target,first.mode,time);
  const second=plan(failed)!;
  assert.equal(second.target.flight,"ZH9991");
  assert.equal(plan(interruptReview(failed,second.target,second.mode,time)),undefined);
  assert.equal(plan(interruptReview(seller,first.target,first.mode,time))?.mode,"variflight");
  const waiting=update(board,{type:"deferred",target:first.target,retryAt:time+4000});
  assert.equal(plan(interruptReview(waiting,first.target,first.mode,time))?.retryAt,time+4000);
});

test("a cheaper seller quote triggers one unpriced flight review without replacing the verified ranking",()=>{
  const second={flight:"CA1234",departure:"08:01"};
  const report={...second,arrival:"11:25",arrivalDate:"2026-12-23",observedAt:time,expiresAt:time+60000,partial:false,
    fares:[{seller:"ABC",kind:"partner" as const,total:50000}]};
  const first=update(checking,{type:"detail",detail});
  const board=withSellers(first,{reports:[report],partial:false,candidates:1},time);
  const queue={type:"deferred" as const,target,retryAt:time+5000};
  const groups=grouped(board);
  assert.equal(lowerMarket(groups)[0].group.flight.flight,second.flight);
  assert.equal(selectWinner(board,0).selected?.flight,target.flight);
  assert.deepEqual(followPlan(groups,[queue],time,true),{target:second,retryAt:queue.retryAt,mode:"compare"});
  assert.equal(followPlan(groups,[queue],time,false)?.target,target);
  assert.equal(followPlan(groups,[],report.expiresAt,true),undefined);
  assert.equal(followPlan(grouped(board,20),[],time,true),undefined);
  assert.equal(expireItems(board,"2026-12-23",report.expiresAt).notes.Wego,"报价已过期");
  const nowChecked=update(board,{type:"detail",detail:{...detail,...second,offers:[{...detail.offers[0],subtotal:49000}]}});
  assert.equal(lowerMarket(grouped(nowChecked)).length,0);
  assert.equal(followPlan(grouped(nowChecked),[],time,true),undefined);
});

test("only a strictly lower eligible market total can take the matched cabin's quota slot",()=>{
  const known=update(empty,{type:"list",source:"途牛",note:"",rows:[{...target,source:"途牛",subtotal:54000}]});
  const next={flight:"KY2232",departure:"08:15"};
  const queue={type:"deferred" as const,target,retryAt:time+5000};
  for(const total of [49000,54000,61000]) {
    const report={...next,arrival:"11:25",arrivalDate:"2026-12-23",observedAt:time,expiresAt:time+60000,partial:false,
      fares:[{seller:"ABC",kind:"wego" as const,total,option:{name:"Eco",kilos:20,refundable:false,exchangeable:false}}]};
    const board=withSellers(known,{reports:[report],partial:false,candidates:1},time,undefined,20);
    for(const variflightClosed of [true,undefined] as const) {
      const state=update(board,{type:"progress",checked:0,pending:2,...(variflightClosed && {variflightClosed})});
      assert.deepEqual(followPlan(grouped(state,20),[queue],time,true)?.target,total<54000 ? next : target);
    }
  }
});

test("a soon-expiring deal cannot mask the next flight or discard the existing repeat",()=>{
  const queue={type:"deferred" as const,target,retryAt:time+5000};
  const first=update(checking,{type:"detail",detail:{...detail,source:"途牛",offers:[{...detail.offers[0],subtotal:63000}]}});
  const report={flight:"CA1234",departure:"08:01",arrival:"11:25",arrivalDate:"2026-12-23",observedAt:time,
    expiresAt:time+5100,partial:false,fares:[{seller:"ABC",kind:"partner" as const,total:55000}]};
  const valid={flight:"MU2269",departure:"08:35"};
  const board=withSellers(first,{reports:[report,{...report,...valid,expiresAt:time+60000,
    fares:[{...report.fares[0],total:56100}]}],partial:false,candidates:2},time);
  assert.deepEqual(followPlan(grouped(board),[queue],time,true)?.target,valid);
  const higher=update(board,{type:"detail",detail:{...detail,...valid}});
  assert.deepEqual(followPlan(grouped(higher),[queue],time+8000,true),{target,retryAt:time+8000,mode:"tuniu"});
  const lower=update(board,{type:"detail",detail:{...detail,...valid,offers:[{...detail.offers[0],subtotal:54000}],
    recheck:{status:"unchanged",previousSubtotal:54000,previousAt:time-500}}});
  assert.equal(followPlan(grouped(lower),[queue],time+8000,true),undefined);
});

test("a price change from an earlier search cannot cancel the new search's outstanding recheck",()=>{
  const first={...detail,source:"途牛" as const,offers:[{...detail.offers[0],productKey:"abc",subtotal:55000}]};
  const manual=update(update(checking,{type:"detail",detail:first}),{type:"checking",target});
  let board=update(manual,{type:"detail",detail:{...first,observedAt:time+4000,
    offers:[{...first.offers[0],subtotal:63000}]}});
  board=update(board,{type:"deferred",target,retryAt:time+61000});
  assert.equal(grouped(board)[0].details?.途牛?.recheck?.status,"changed");
  assert.deepEqual(followPlan(grouped(board),board.queue,time,false),{target,retryAt:time+61000,mode:"tuniu"});
  const started=update(board,{type:"rechecking",target,source:"途牛"});
  assert.deepEqual(started.queue,board.queue);
  assert.deepEqual(update(started,{type:"detail",detail:first}).queue,[]);
});

test("extra price-only flight numbers cannot crowd out the confirmed schedules or a pending leader",()=>{
  const low={flight:"MU2269",departure:"08:35"};
  const next={flight:"ZH9210",departure:"08:45"};
  const sparse={flight:"3U1092",departure:"08:45"};
  const corroborated={flight:"HU7873",departure:"13:55"};
  let board=update(empty,{type:"list",source:"同程",note:"",rows:[
    {...sparse,source:"同程",listed:35000},{...corroborated,source:"同程",listed:40500}]});
  board=update(board,{type:"list",source:"飞猪",note:"",rows:[{...corroborated,source:"飞猪",listed:41000}]});
  board=update(board,{type:"list",source:"途牛",note:"",rows:[{...next,source:"途牛",subtotal:63000}]});
  board=update(board,{type:"detail",detail:{...detail,...low,arrival:"11:25",arrivalDate:"2026-12-23",
    source:"途牛",offers:[{...detail.offers[0],subtotal:61000}]}});
  const groups=grouped(board);
  const queue=[sparse,corroborated,next,low].map(target=>({type:"deferred" as const,target,retryAt:time+1000}));
  for (const expected of [low,next,corroborated,sparse]) {
    assert.deepEqual(followPlan(groups,queue,time,true)?.target,expected);
    queue.pop();
  }
});

test("a second deferred flight retains the earlier one and a cheaper unconfirmed product goes first",()=>{
  const other={flight:"ZH9204",departure:target.departure};
  let board=checking;
  for (const [flight,subtotal] of [[target,63000],[other,49000]] as const) {
    board=update(board,{type:"detail",detail:{...detail,...flight,source:"途牛",offers:[{...detail.offers[0],subtotal}],
      arrival:"20:10",arrivalDate:"2026-12-23"}});
    board=update(board,{type:"deferred",target:flight,retryAt:time+1000});
  }
  board=update(board,{type:"deferred",target:other,retryAt:time+2000});
  assert.equal(board.queue.length,2);
  assert.deepEqual(followPlan(grouped(board),board.queue,time,true),{target:other,mode:"tuniu",retryAt:time+2000});
  board=update(board,{type:"rechecking",target:other,source:"途牛"});
  assert.equal(board.queue.length,2);
  board=update(board,{type:"detail",detail:{...detail,...other,source:"途牛"}});
  assert.equal(board.queue.length,1);
  assert.deepEqual(followPlan(grouped(board),board.queue,time,true)?.target,target);
});

test("viewing another flight cannot abandon a pending lower fare or unpin the user's choice",()=>{
  const pick={flight:"CA1234",departure:"08:01"};
  const queue={type:"deferred" as const,target,retryAt:time+5000};
  const waiting=update(update(checking,queue),{type:"rechecking",source:"途牛",target});
  const manual=update({...waiting,pinned:pick},{type:"checking",target:pick,refreshLeads:true});
  const other=update(manual,{type:"detail",detail:{...detail,...pick,source:"途牛"}});
  assert.deepEqual(followPlan(grouped(other),other.queue,time,true)?.target,target);
  const fresh=update(other,{type:"detail",detail:{...detail,source:"途牛",offers:[{...detail.offers[0],subtotal:41000}]}});
  assert.equal(fresh.queue.length,0);
  assert.equal(grouped(fresh)[0].prices[0].subtotal,41000);
  assert.equal(selectWinner(fresh,0).selected?.flight,pick.flight);
});

test("a Tuniu-only neighbour gets a VariFlight comparison even if its first market offer will expire",()=>{
  const other={flight:"ZH9204",departure:target.departure,arrival:"19:45",arrivalDate:"2026-12-23"};
  const board=update(update(checking,{type:"detail",detail}),{type:"detail",
    detail:{...detail,...other,source:"途牛",offers:[{...detail.offers[0],subtotal:68000}]}});
  const markets=update(board,{type:"list",source:"RouteAnyDay",note:"",rows:[47000,49000].map((total,i)=>({
    ...other,source:"RouteAnyDay",market:{total,observedAt:time,expiresAt:time+(i?60000:1100)}
  }))});
  assert.equal(lowerMarket(grouped(markets),time+1500)[0]?.quote.total,49000);
  const plan=followPlan(grouped(markets),[],time+1500,true);
  assert.equal(plan?.mode,"variflight");
  assert.equal(plan?.target.flight,other.flight);
  const soon=followPlan(grouped(markets),[],time+61000,true,time);
  assert.equal(soon?.mode,"variflight");
  assert.equal(soon?.retryAt,time);
  assert.equal(followPlan(grouped(markets),[],time+61000,true,time+60000),undefined);
  const done=update(markets,{type:"detail",detail:{...detail,...other,offers:[],error:"未匹配该航班"}});
  assert.equal(followPlan(grouped(done),[],time+1500,true),undefined);
});
