import type { Detail, FollowMode, Listing, SearchEvent, Source } from "./retail.js";
import type { SellerBatch, SellerReport } from "./wego.js";

import { compareProducts, conflictingArrival, domesticLeads } from "./quote.js";

export type Selection = Pick<Listing, "flight" | "departure">;
export const sellers = ["飞常准", "途牛"] as const;
export const sources: Source[] = [...sellers, "同程", "飞猪", "携程", "Trip.com", "Kiwi", "RouteAnyDay", "Wego"];
export const keyOf = (r: Selection) => r.flight + "/" + r.departure;
export const listingId = (r:Listing) => JSON.stringify([r.source,keyOf(r),r.arrivalDate,r.arrival,r.subtotal,
  r.listed,r.baggage,r.listed ? undefined : r.url,r.market?.total,r.market?.includedKg,r.market?.seller,r.market?.url]);
export const money = (fen: number) => "¥" + (fen / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 });
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("zh-CN", { hour12: false, timeZone: "Asia/Shanghai" });
export type Board = {
  rows: Listing[];
  notes: Partial<Record<Source,string>>;
  lookedUp?: Record<string, Partial<Record<Source,string>>>;
  selected?: Selection | undefined;
  pinned?: Selection | undefined;
  reports?: Record<string,SellerReport>;
  sellerScope?: { bags:number; partial:boolean };
  excluded: Record<string, string>;
  interrupted?: Record<string, Partial<Record<Detail["source"], true>>>;
  details: Record<string, Partial<Record<Detail["source"], Detail>>>;
  prior?: Partial<Record<Detail["source"], Detail>> | undefined;
  progress?: Extract<SearchEvent, { type: "progress" }>;
  asOf?:number;
  queue: Deferred[];
};
export const empty: Board = { rows: [], notes: {}, details: {}, excluded: {}, queue:[] };

const without = (board: Board, target: Selection) => board.queue.filter(item=>keyOf(item.target)!==keyOf(target));

export function sellerReceipt(report:SellerReport,bags=0) {
  const fare=report.fares.find(f=>f.kind==="wego" && !f.withdrawn && f.productKey && f.url && f.recheck &&
    (f.option?.kilos??0)>=bags);
  if (!fare) return;
  const {seller,productKey,termsKey,total,tax}=fare;
  return {seller,productKey,termsKey,total,tax,expiresAt:report.expiresAt,observedAt:report.observedAt};
}

export function compareSeller(prior:ReturnType<typeof sellerReceipt>,report:SellerReport) {
  if (!prior || prior.observedAt>=report.observedAt) return;
  if (prior.expiresAt<=report.observedAt) return "上轮报价已过期";
  if (report.repeatedSearch) return "卖家返回同一轮搜索";
  const next=sellerReceipt(report);
  if (!next) return "上轮预选票种未确认";
  if (prior.termsKey && prior.termsKey===next.termsKey && prior.seller===next.seller && prior.productKey!==next.productKey) {
    return (prior.total===next.total ? "金额相同" : "上轮 "+money(prior.total))+"，报价编号变更，未确认同款";
  }
  if (prior.productKey!==next.productKey || prior.seller!==next.seller) return "票种、条件或报价编号已变化";
  if (prior.total!==next.total) return "同票种由 "+money(prior.total)+" 变为 "+money(next.total);
  if (prior.tax!==next.tax) return "同票种总价相同，税费明细有变化";
  return "同票种与上轮报价一致";
}

function syncSellerStatus(board:Board,emptyNote="未取得匹配报价"):Board {
  if (!board.sellerScope) return board;
  const {bags,partial}=board.sellerScope;
  let returned=0, active=0, checked=0, conflict=false, short=false;
  for (const g of grouped(board,bags)) {
    const r=g.report;
    if (!r || !r.fares.some(f=>!f.withdrawn)) continue;
    returned++;
    if (!sellerMatches(g,r)) { conflict=true; continue; }
    if (!r.fares.some(f=>!f.withdrawn && (f.option?.kilos??0)>=bags)) { short=true; continue; }
    active++;
    if (sellerReceipt(r,bags)) checked++;
  }
  const filtered=short || conflict;
  const count=filtered ? "返回 "+returned+" 班 · " : "";
  const label=short && !conflict ? " 班托运达标" : filtered ? " 班匹配" : " 班报价";
  const note=count+(active ? active+label+" · "+checked+" 班复查"+(partial ? "（部分）" : "") :
    short && conflict ? "时刻或托运未匹配" : short ? "托运不足或待核" : conflict ? "班次时刻不符" : emptyNote);
  return {...board,notes:{...board.notes,Wego:note}};
}

export function withSellers(board:Board, batch:SellerBatch, now:number, replace?:Selection,bags=board.sellerScope?.bags??0):Board {
  const reports={...board.reports};
  if (replace) delete reports[keyOf(replace)];
  for (const report of batch.reports) {
    if (report.expiresAt>now && !board.excluded[keyOf(report)]) reports[keyOf(report)]=report;
  }
  const rows:Listing[]=board.rows.filter(row=>row.source!=="Wego" || (!row.market && !reports[keyOf(row)]));
  const previous=replace && board.reports?.[keyOf(replace)];
  if (previous && previous.expiresAt>now && !reports[keyOf(previous)] && !rows.some(r=>keyOf(r)===keyOf(previous))) {
    const {flight,departure,arrival,arrivalDate}=previous;
    rows.push({source:"Wego",flight,departure,arrival,arrivalDate});
  }
  for (const [key,r] of Object.entries(reports)) {
    if (r.expiresAt<=now || board.excluded[key]) { delete reports[key]; continue; }
    if (!r.fares.some(f=>!f.withdrawn)) rows.push({source:"Wego",flight:r.flight,departure:r.departure,
      arrival:r.arrival,arrivalDate:r.arrivalDate});
    for (const f of r.fares) if (!f.withdrawn) rows.push({source:"Wego",flight:r.flight,departure:r.departure,
      arrival:r.arrival,arrivalDate:r.arrivalDate,market:{total:f.total,seller:f.seller,
        includedKg:f.option?.kilos,observedAt:r.observedAt,expiresAt:r.expiresAt}});
  }
  const sellerScope={bags,partial:batch.partial || !!replace};
  const next = syncSellerStatus({...board,rows,reports,sellerScope,asOf:now},
    batch.candidates || replace ? "未取得匹配报价" : "未返回航班");
  return replace ? next : selectWinner(next,bags);
}

export function interruptReview(board:Board, target:Selection, mode:FollowMode, now:number):Board {
  const key=keyOf(target);
  const failed={...board.interrupted?.[key]};
  const retry=board.queue.some(item=>keyOf(item.target)===key && item.retryAt>now);
  if (mode!=="tuniu") failed.飞常准=true;
  if (mode!=="variflight" && !retry) failed.途牛=true;
  return {...board,interrupted:{...board.interrupted,[key]:failed},
    queue:mode==="variflight" || retry ? board.queue : without(board,target)};
}

export function update(board: Board, event: SearchEvent): Board {
  const next=applyEvent(board,event);
  return board.sellerScope && (next.rows!==board.rows || next.details!==board.details) &&
    Object.keys(board.reports??{}).length ? syncSellerStatus(next) : next;
}

function applyEvent(board: Board, event: SearchEvent): Board {
  switch(event.type) {
    case "list": {
      const { source, rows, note, extra } = event;
      const replacing = new Set(source==="途牛" || event.lookup ? rows.map(keyOf) : []);
      let details=board.details;
      if (source==="途牛") for (const row of rows) {
        const id=keyOf(row);
        const old=details[id]?.途牛?.offers[0];
        if (!old || !row.subtotal || row.subtotal<=old.subtotal) continue;
        const current={...details[id]};
        delete current.途牛;
        details={...details,[id]:current};
      }
      const existing = board.rows.filter(r => r.source === source && !replacing.has(keyOf(r)));
      const unique = new Map<string,Listing>();
      for (const row of [...existing,...rows]) {
        const id=listingId(row);
        if (row.url || !unique.get(id)?.url) unique.set(id,row);
      }
      const count = new Set([...unique.values()].map(keyOf)).size;
      const status = count ? "返回 " + count + " 班" + (extra ? (note ? " · 补查" + note : " · 含补查") : note ? " · " + note : "") : note;
      const key = event.lookup && keyOf(event.lookup);
      const lookedUp = key ? { ...board.lookedUp, [key]:{ ...board.lookedUp?.[key], [source]:note } } : board.lookedUp;
      return { ...board, details, ...(lookedUp && {lookedUp}), notes: { ...board.notes, [source]: status },
        rows: [...board.rows.filter(r => r.source !== source), ...unique.values()] };
    }
    case "exclude": {
      const key = keyOf(event.target);
      const next={ ...board, queue:without(board,event.target), excluded: { ...board.excluded, [key]: event.reason },
        selected: board.selected && keyOf(board.selected) === key ? undefined : board.selected };
      if (!board.reports?.[key]) return next;
      const reports={...board.reports};
      delete reports[key];
      return {...next,reports,
        rows:board.rows.filter(r=>r.source!=="Wego" || keyOf(r)!==key)};
    }
    case "checking": {
      const key = keyOf(event.target);
      const last = board.details[key];
      return { ...board, selected:event.target,
        ...(event.refreshLeads && {lookedUp:{...board.lookedUp,[key]:{}}}),
        prior:last && Object.keys(last).length ? last :
        (board.selected && keyOf(board.selected) === key ? board.prior : undefined),
        details:{ ...board.details, [key]: {} } };
    }
    case "rechecking": {
      const key = keyOf(event.target);
      const fresh = { ...board.details[key] };
      delete fresh[event.source];
      return { ...board,
        selected:event.target, prior:board.selected && keyOf(board.selected)===key ? board.prior : undefined,
        details:{...board.details,[key]:fresh} };
    }
    case "progress": {
      const tuniuClosed=event.tuniuClosed || board.progress?.tuniuClosed;
      const variflightClosed=event.variflightClosed || board.progress?.variflightClosed;
      const queue=tuniuClosed ? [] : board.queue;
      const checked=new Set(Object.keys(board.details).filter(k=>!board.excluded[k]));
      const pending=new Set(board.rows.filter(r=>r.source!=="Wego" && !board.excluded[keyOf(r)] && !checked.has(keyOf(r))).map(keyOf));
      for (const {target} of queue) if (!board.details[keyOf(target)]?.途牛?.offers.length) pending.add(keyOf(target));
      return { ...board, queue, progress:{...event,checked:checked.size,pending:pending.size,
        ...(tuniuClosed && {tuniuClosed}), ...(variflightClosed && {variflightClosed})} };
    }
    case "detail": {
      const key = keyOf(event.detail);
      const fresh = event.detail;
      const prior = board.selected && keyOf(board.selected) === key && board.prior?.[fresh.source];
      const previous = prior && compareProducts(prior, fresh);
      const recheck = previous && previous.status !== "unchanged" && fresh.recheck?.status === "unchanged"
        ? previous : fresh.recheck ?? previous;
      const detail = recheck ? { ...fresh, recheck } : fresh;
      return { ...board, queue:detail.source==="途牛" ? without(board,detail) : board.queue,
        details: { ...board.details, [key]: { ...board.details[key], [detail.source]: detail } } };
    }
    case "deferred": return { ...board, queue:[...without(board,event.target),event] };
    case "done": return board.prior ? { ...board, prior:undefined } : board;
  }
}

export function listedDifference(detail:Detail, rows:Listing[]) {
  const first=detail.offers[0];
  const row=rows.find(r=>r.source===detail.source && keyOf(r)===keyOf(detail) && r.subtotal!==undefined &&
    (!r.arrival || r.arrival===detail.arrival) && (!r.arrivalDate || r.arrivalDate===detail.arrivalDate));
  if (!first || !row?.subtotal || first.subtotal===row.subtotal || detail.startingFare) return;
  const amount=row.subtotal;
  const notes=new Set(detail.restricted.filter(o=>o.subtotal===amount).map(o=>
    o.label && o.label!=="经济舱产品" ? o.label : "有购买条件"));
  if (detail.needsBags?.some(o=>o.subtotal===amount)) notes.add("托运不足或待核");
  const reason=notes.size ? "（同价票种为" + [...notes].join("、") + "）" : "";
  return "列表 " + money(amount) + reason + "，查舱 " + money(first.subtotal);
}

export function compareQuote(detail: Detail) {
  const repeat = detail.recheck;
  if (!repeat) return;
  switch (repeat.status) {
    case "withdrawn": return "旧报价已撤回";
    case "replaced": return "当前票种或报价编号已变化";
    case "changed": return "同票种由 " + money(repeat.previousSubtotal) + " 变为 " + money(detail.offers[0]!.subtotal);
    case "components": return "税费或票价有变化";
    case "unchanged": return "同票种已复查，含税价未变";
  }
}

export function grouped(board: Board, bags = 0, budget = Infinity) {
  const groups = new Map<string, Listing[]>();
  for (const row of board.rows) {
    const key = keyOf(row);
    if (board.excluded[key]) continue;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key,list);
  }
  for (const [key,details] of Object.entries(board.details)) {
    if (board.excluded[key] || groups.has(key)) continue;
    const d = Object.values(details).find(item => !item.error && item.arrival);
    if (d) groups.set(key,[{source:d.source, flight:d.flight, departure:d.departure, arrival:d.arrival, arrivalDate:d.arrivalDate}]);
  }
  return [...groups].map(([key, rows]) => {
    const details = board.details[key];
    const confirmed = Object.values(details ?? {}).filter((d): d is Detail => !!d && !d.error && !!d.arrival && !!d.arrivalDate);
    const conflict = conflictingArrival(confirmed);
    const listedFares = rows.filter(r => r.subtotal!==undefined).sort((a,b)=>a.subtotal!-b.subtotal!);
    const row = listedFares[0] ?? rows.find(r => r.source === "飞常准") ?? rows.find(r => r.arrival) ?? rows[0]!;
    const timetable = confirmed[0] ?? row;
    const flight = { ...row, arrival:conflict ? undefined : timetable.arrival, arrivalDate:conflict ? undefined : timetable.arrivalDate };
    const matchesTime = (r: Listing) => !conflict && (!r.arrival || !flight.arrival || r.arrival===flight.arrival) &&
      (!r.arrivalDate || !flight.arrivalDate || r.arrivalDate===flight.arrivalDate);
    const listed = rows.filter(r => r.listed !== undefined).sort((a,b) => a.listed! - b.listed!);
    const leads = listed.filter(matchesTime);
    const missing = conflict ? [] : domesticLeads.filter(source =>
      !leads.some(r=>r.source===source) && board.lookedUp?.[key]?.[source]===undefined &&
      !/额度已用完/.test(board.notes[source] ?? ""));
    const timeConflicts = listed.filter(r => !matchesTime(r));
    const market = rows.filter(r=>r.market).sort((a,b)=>
      Number(!matchesTime(a)) - Number(!matchesTime(b)) ||
      Number((a.market!.includedKg??0)<bags) - Number((b.market!.includedKg??0)<bags) || a.market!.total-b.market!.total ||
      Number(!!b.market!.url)-Number(!!a.market!.url) || Number(!!b.market!.seller)-Number(!!a.market!.seller));
    const eligibleMarket = market.flatMap(r=>matchesTime(r) && (r.market!.includedKg??0)>=bags ? [r.market!] : []);
    const bestMarket = eligibleMarket.find(m => m.total <= budget);
    const quotes = conflict ? [] : sellers.flatMap(source => {
      const listed = listedFares.find(r => r.source === source && matchesTime(r))?.subtotal;
      const d = details?.[source];
      if (d?.startingFare) return [];
      const subtotal = details ? d?.offers[0]?.subtotal : listed;
      return subtotal ? [{ source, subtotal, listed, checked: !!d }] : [];
    }).sort((a,b) => a.subtotal - b.subtotal);
    const prices = quotes.filter(p => p.subtotal <= budget);
    const known = Math.min(quotes[0]?.subtotal ?? Infinity, eligibleMarket[0]?.total ?? Infinity);
    const withinBudget = (Number.isFinite(known) ? known : leads[0]?.listed ?? 0) <= budget;
    const group = prices[0]?.checked ? 0 : bestMarket ? 1 : !details ? 2 : 3;
    const canVf = !board.progress?.variflightClosed && !details?.飞常准 && !board.interrupted?.[key]?.飞常准;
    const canTn = !board.progress?.tuniuClosed && !details?.途牛 && !board.interrupted?.[key]?.途牛;
    return { key, flight, leads:leads.filter(r=>r.listed!<=budget), missing, timeConflicts,
      market:market.filter(r=>r.source!=="Wego"), bestMarket, withinBudget,
      report:board.reports?.[key], prices, rows, details, group, conflict, eligibleMarket:eligibleMarket.filter(m=>m.total<=budget), canVf, canTn };
  }).filter(g=>g.withinBudget).sort((a,b) => a.group - b.group ||
    (a.group===1 ? a.bestMarket!.total - b.bestMarket!.total : 0) ||
    (a.prices[0]?.subtotal ?? Infinity) - (b.prices[0]?.subtotal ?? Infinity) ||
    (a.bestMarket?.total ?? Infinity) - (b.bestMarket?.total ?? Infinity) ||
    (a.leads[0]?.listed ?? Infinity) - (b.leads[0]?.listed ?? Infinity) ||
    a.flight.departure.localeCompare(b.flight.departure));
}
export type Group = ReturnType<typeof grouped>[number];

export function lowerMarket(groups: Group[], validAfter=0) {
  const checked = Math.min(...groups.flatMap(g => g.prices.filter(p => p.checked).map(p => p.subtotal)));
  return groups.flatMap(group => {
    const quote = group.eligibleMarket.find(m=>m.expiresAt>validAfter);
    return quote && quote.total < checked ? [{ group, quote, checked }] : [];
  }).sort((a,b) => a.quote.total - b.quote.total);
}

type Deferred = Extract<SearchEvent,{type:"deferred"}>;
export function recheckLimit(groups:Group[],now=0) {
  const best=groups.flatMap(g=>g.prices.flatMap(p=>{
    const detail=g.details?.[p.source];
    if (!p.checked || detail?.recheck?.status!=="unchanged" || (detail.expiresAt??Infinity)<=now) return [];
    return [{flight:detail.flight,departure:detail.departure,source:p.source,subtotal:p.subtotal,expiresAt:detail.expiresAt,
      listed:p.listed,arrival:detail.arrival,arrivalDate:detail.arrivalDate}];
  })).sort((a,b)=>a.subtotal-b.subtotal)[0];
  return best;
}
export function followPlan(groups: Group[], queue: Deferred[], retryAt: number, automatic: boolean,now=retryAt) {
  const stable=recheckLimit(groups,now)?.subtotal ?? Infinity;
  const [queued]=queue.flatMap(item=>{
    const group=groups.find(g=>g.key===keyOf(item.target));
    const prior=group?.details?.途牛;
    if (!group || group.conflict || prior?.recheck?.status==="unchanged") return [];
    const listed=Math.min(...group.rows.flatMap(r=>r.subtotal ? [r.subtotal] : []),
      group.eligibleMarket.find(m=>m.expiresAt>Math.max(item.retryAt,retryAt,now)+350)?.total ?? Infinity);
    const priority=prior?.offers[0]?.subtotal ?? (Number.isFinite(listed) ? listed : group.leads[0]?.listed ?? Infinity);
    if (priority>stable && (prior?.offers.length || !group.leads.some(r=>r.listed!<stable))) return [];
    // A listed flight can go straight to a cabin lookup. A bare price from another
    // channel may be a codeshare and needs a separate schedule lookup first.
    const matched=!!prior?.offers.length || group.rows.some(r=>r.source==="途牛" && r.subtotal);
    const corroborated=!!group.report || new Set(group.leads.map(r=>r.source)).size>1;
    const order=matched && priority<=stable ? 0 : matched || corroborated ? 1 : 2;
    return [{ ...item, priority, order }];
  }).sort((a,b)=>a.order-b.order || a.priority-b.priority);
  const at = Math.max(now,queued?.retryAt ?? retryAt,retryAt);
  const instant = automatic && at>now && lowerMarket(groups,now+350).find(({group})=>!group.canTn && group.canVf);
  const lower = instant || (automatic && lowerMarket(groups,at+350).find(({group,quote})=>{
    if (group.canTn && queued?.order===0 && group.key!==keyOf(queued.target) && quote.total>=queued.priority) return false;
    return group.canVf || (group.canTn && (!queued || !group.details?.飞常准));
  }));
  if (lower) {
    const { flight, departure } = lower.group.flight;
    const mode = !lower.group.canTn ? "variflight" as const : !lower.group.canVf ? "tuniu" as const : "compare" as const;
    return { target:{flight, departure}, retryAt:instant ? now : at, mode };
  }
  if (queued) return { target:queued.target, retryAt:at, mode:"tuniu" as const };
  if (automatic) {
    const best=Math.min(...groups.flatMap(g=>g.prices.filter(p=>p.checked).map(p=>p.subtotal)));
    const candidate=groups.flatMap(g=>g.canTn && !g.conflict ? g.rows.filter(r=>r.source==="途牛" && r.subtotal && r.subtotal<=best) : [])
      .sort((a,b)=>a.subtotal!-b.subtotal!)[0];
    if (candidate) return {target:{flight:candidate.flight,departure:candidate.departure},retryAt:at,mode:"tuniu" as const};
  }
}

export function selectWinner(board:Board,bags:number) {
  const groups=grouped(board,bags);
  const keep=board.pinned && groups.find(g=>g.key===keyOf(board.pinned!));
  const pick=keep ?? groups.find(g=>g.prices[0]?.checked) ?? groups[0];
  if (!pick) return {...board,selected:undefined,pinned:undefined};
  const {flight,departure}=pick.flight;
  return {...board,selected:{flight,departure},pinned:keep ? board.pinned : undefined};
}

export function sellerMatches(g:Group,report:SellerReport) {
  const f=g.flight;
  return !g.conflict && keyOf(f)===keyOf(report) && (!f.arrival || f.arrival===report.arrival) &&
    (!f.arrivalDate || f.arrivalDate===report.arrivalDate);
}

export function deadline(board: Board, date: string, started: number) {
  let expiry = started + 300000;
  for (const row of board.rows) {
    if (row.market) expiry = Math.min(expiry,row.market.expiresAt);
    if (!board.excluded[keyOf(row)]) expiry = Math.min(expiry, Date.parse(date + "T" + row.departure + ":00+08:00"));
  }
  for (const report of Object.values(board.reports??{})) expiry=Math.min(expiry,report.expiresAt);
  for (const [key, bySeller] of Object.entries(board.details)) {
    for (const d of Object.values(bySeller)) {
      if (!board.excluded[key]) expiry=Math.min(expiry,Date.parse(date+"T"+d.departure+":00+08:00"));
      if (!board.excluded[key] && d.expiresAt) expiry = Math.min(expiry, d.expiresAt);
    }
  }
  return expiry;
}

export function expireItems(board: Board, date: string, now: number): Board {
  const rows = board.rows.filter(r => Date.parse(date + "T" + r.departure + ":00+08:00") > now &&
    (!r.market || r.market.expiresAt>now));
  const details = { ...board.details };
  for (const [key, bySeller] of Object.entries(details)) {
    for (const d of Object.values(bySeller)) {
      if (Date.parse(date + "T" + d.departure + ":00+08:00") <= now) {
        delete details[key];
        break;
      }
      if (d.expiresAt && d.expiresAt <= now) {
        details[key] = { ...details[key], [d.source]: { source:d.source, flight:d.flight, departure:d.departure,
          observedAt:d.observedAt, error:"报价已过期，请重新查舱", offers:[], restricted:[] } };
      }
    }
  }
  const reports=Object.fromEntries(Object.entries(board.reports??{}).filter(([key,r])=>
    r.expiresAt>now && !board.excluded[key] && Date.parse(date+"T"+r.departure+":00+08:00")>now));
  const expired = Object.keys(reports).length !== Object.keys(board.reports??{}).length;
  const next = { ...board, rows, details, reports, asOf:now };
  return expired || Object.keys(reports).length ? syncSellerStatus(next,"报价已过期") : next;
}
