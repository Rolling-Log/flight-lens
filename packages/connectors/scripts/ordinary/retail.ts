import { z } from "zod";
import { remainingTuniuRequests, tuniuRetryAt, tuniuSession, variflightSession } from "./local-mcp.js";
import { channelNames, probe, probeFlight, type SourceReport } from "./probe.js";
import { matchesHandoff, route, type Candidate, type Route, type Target } from "./sources.js";
import { departed, tuniuDetails, tuniuList } from "./tuniu.js";
import { flightQuery, vfCard, vfDetails, vfList, vfNavigation, type Option } from "./variflight.js";
import { checkedKg } from "./verify.js";
import { routeAnyDay, type MarketQuote } from "./market.js";
import { compareProducts, conflictingArrival, domesticLeads, type DomesticLead, type Recheck } from "./quote.js";

export type Seller = "途牛" | "飞常准";
export type Source = Seller | Candidate["source"] | "RouteAnyDay" | "Wego";
export type Listing = Target & {
  source: Source; arrival?: string | undefined; arrivalDate?: string | undefined;
  airline?: string | null | undefined; subtotal?: number; listed?: number; url?: string | undefined;
  cacheSeconds?: number | undefined;
  observedAt?: number | undefined;
  baggage?: string | undefined;
  market?: MarketQuote;
};
export type Offer = {
  productKey?: string; brand?: string | undefined;
  fare: number; taxes: number; fuel?: number; subtotal: number; seats: number;
  cabin?: string | undefined; label?: string | undefined; baggage?: string | null | undefined;
  refund?: string | undefined; conditions: (string | undefined)[];
};
export type Detail = Target & {
  arrival?: string | undefined; arrivalDate?: string | undefined;
  needsBags?: Offer[];
  recheck?: Recheck;
  source: Seller; offers: Offer[]; restricted: Offer[]; expiresAt?: number; startingFare?: number; observedAt: number; error?: string; url?: string | undefined;
};
export type SearchEvent =
  | { type: "list"; source: Source; rows: Listing[]; note: string; extra?: boolean; lookup?: Target }
  | { type: "exclude"; target: Target; reason: string }
  | { type: "checking"; target: Target; refreshLeads?: boolean }
  | { type: "rechecking"; target: Target; source: Seller }
  | { type: "detail"; detail: Detail }
  | { type: "deferred"; target: Target; retryAt: number }
  | { type: "progress"; checked: number; pending: number; reason?: string; retryAt?: number | undefined; tuniuClosed?:true; variflightClosed?:true }
  | { type: "done" };

const followMode=z.enum(["compare","tuniu","variflight"]);
export type FollowMode=z.infer<typeof followMode>;
const flightTime = {flight:z.string().regex(/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/),
  departure:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)};
const reference=z.strictObject({...flightTime,source:z.enum(["途牛","飞常准"]).optional(),
  arrival:flightTime.departure.optional(),arrivalDate:z.iso.date().optional(),listed:z.number().int().positive().optional(),
  subtotal:z.number().int().positive(),expiresAt:z.number().int().optional()});
const schema = z.object({
  intent: z.enum(["seller","refresh","shortlist","leads"]).optional(),
  platforms: z.array(z.enum(domesticLeads)).min(1).max(domesticLeads.length).optional(),
  bags: z.number().int().min(0).max(46).default(0),
  from: z.string().regex(/^[A-Z]{3}$/), to: z.string().regex(/^[A-Z]{3}$/), date: z.iso.date(),
  target: z.strictObject({ ...flightTime, mode:followMode.optional(), benchmark:reference.optional() }).optional(),
});
export function parseQuery(data: unknown) {
  const { from, to, date, target, bags, intent, platforms } = schema.parse(data);
  if (target?.benchmark && !target.mode) throw new Error("INVALID_TARGET");
  if (intent && intent !== "shortlist" && (!target || target.mode)) throw new Error("INVALID_TARGET");
  if ((intent === "leads") !== !!platforms) throw new Error("INVALID_PLATFORMS");
  if (intent === "shortlist" && target) throw new Error("INVALID_TARGET");
  if (date < new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10) ||
      (target && departed(date, target.departure, Date.now()))) throw new Error("PAST");
  return { query: route(from, to, date), target, bags, intent, platforms };
}

type Emit = (event: SearchEvent) => void;
const notes = { failed: "查询失败", timeout: "超时", empty_response: "未返回航班", no_exact_match: "未匹配", candidates: "" };
function leadEvent(report: SourceReport, target?: Target): Extract<SearchEvent, {type:"list"}> {
  const rows = report.candidates.map(c => ({ source: c.source, flight: c.flight, departure: c.departure, observedAt:report.observedAt,
    airline: c.airline, arrival: c.arrival, arrivalDate: c.arrivalDate, listed: Math.round(c.listedCny * 100),
    url: c.url && matchesHandoff(new URL(c.url),c) ? c.url : undefined, cacheSeconds: c.cacheSeconds, baggage:c.baggage }));
  const note = report.error === "DAILY_LIMIT" ? "今日额度已用完" :
    report.error === "HTTP_429" ? "查询限流" : report.error === "未识别的返回格式" ? "返回信息不完整" :
    report.error === "FLYAI_UNAVAILABLE" ? "此来源未连接" : report.error === "TRIAL_LIMIT" ? "试用额度已用完" : notes[report.state];
  return { type: "list", source: report.source, rows, note, extra:!!target,
    ...(target && {lookup:{flight:target.flight,departure:target.departure}}) };
}

export async function flightLeads(q:Route, target:Target, platforms:DomesticLead[], signal:AbortSignal) {
  const reports = await probeFlight(q,target,platforms,signal);
  return reports.map(report => leadEvent(report,target));
}

function reason(error: unknown) {
  if (!(error instanceof Error)) return "查询失败";
  if (error.message === "HTTP_429") return "请求过快，稍后重查";
  if (error.message === "DAILY_LIMIT") return "今日额度已用完";
  if (error.message === "QUOTA_EXHAUSTED") return "查询额度已用完";
  if (error.message === "STOPOVER") return "经停";
  if (error.message === "STALE") return "报价失效";
  if (error.message === "KEY_UNAVAILABLE") return "此来源未连接";
  if (/HTTP_40[13]/.test(error.message)) return "此来源授权未通过";
  if (error.message === "DETAIL_MISMATCH") return "航班信息不符";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "查询超时";
  if (error instanceof z.ZodError) return "返回信息不完整";
  return "查询失败";
}

async function collect<T>(task: () => Promise<T>, fail: (note: string) => void) {
  try { return await task(); }
  catch (error) { fail(reason(error)); }
}

export function splitOffers(source: Seller, offers: Offer[], bags = 0) {
  const open: Offer[] = [], restricted: Offer[] = [], needsBags: Offer[] = [];
  for (const offer of offers) {
    const named = source === "飞常准" ? offer.label !== "经济舱产品" : !!offer.label;
    if (named || offer.conditions.length) restricted.push(offer);
    else if ((checkedKg(offer.baggage) ?? 0) < bags) needsBags.push(offer);
    else open.push(offer);
  }
  return { offers: open, restricted, needsBags };
}

export function shouldCompareAgain(best: number, next?: Listing) {
  return !!next?.subtotal && next.subtotal <= best;
}

const key = (r: Target) => r.flight + "/" + r.departure;
const select = (r: Target): Target => ({ flight: r.flight, departure: r.departure });

export function nextCandidate(rows: Listing[], best: number, bags = 0, now = Date.now()) {
  const subtotal = rows.filter(r => shouldCompareAgain(best,r)).sort((a,b) => a.subtotal! - b.subtotal!)[0];
  const market = rows.filter(r => r.market && r.market.expiresAt > now && (r.market.includedKg ?? 0) >= bags &&
    r.market.total <= best).sort((a,b) => a.market!.total - b.market!.total)[0];
  if (market && (!subtotal || market.market!.total < subtotal.subtotal!)) return select(market);
  if (subtotal) return select(subtotal);
  const lead = rows.filter(r => r.listed).sort((a,b) => a.listed! - b.listed!)[0];
  if (lead && lead.listed! < best) return select(lead);
}

function minuteWindow(departure: string) {
  const [h,m] = departure.split(":").map(Number);
  const time = h! * 60 + m!;
  const clock = (min: number) => new Date(Math.min(Math.max(0,min),1439) * 60000).toISOString().slice(11,16);
  return { searchType: "TIME", departureTime: clock(time-1) + "-" + clock(time+1) };
}

type TN = Awaited<ReturnType<typeof tuniuSession>>;
export async function findTuniu(read: TN, q: Route, args: object, target?: Target,
  capacity = remainingTuniuRequests, reserve = 2) {
  const params = target ? { ...args, ...minuteWindow(target.departure) } : args;
  const page = async (n: number) => tuniuList(await read("searchLowestPriceFlight",
    n === 1 ? params : { ...params, pageNum:n }), q, Date.now());
  const result = await page(1);
  const seen = new Set(result.rows.map(key));
  let pages = 1;
  while (pages < (result.pages ?? 1) && capacity(Date.now()) > reserve &&
    (!target || !seen.has(key(target)))) {
    const more = await page(pages + 1).catch(() => undefined);
    if (!more) break;
    result.received += more.received;
    result.stops.push(...more.stops);
    for (const row of more.rows) {
      if (seen.has(key(row))) continue;
      result.rows.push(row);
      seen.add(key(row));
    }
    pages++;
  }
  return { ...result, loaded: pages };
}

type Timing = {arrival:string; arrivalDate:string; subtotal?:number};

// Only the flight number and schedule from a prior list qualify a cabin lookup.
export class TuniuTimetable {
  private route = "";
  private until = 0;
  private times = new Map<string,Timing & {previousList:number; checked:boolean}>();
  private windows = new Set<string>();

  forRoute(q:Route, now:number, reset:boolean) {
    const route = [q.from.code,q.to.code,q.date].join("/");
    if (reset || route!==this.route || now>=this.until) {
      this.route=route;
      this.until=now+300000;
      this.times=new Map();
      this.windows=new Set();
    }
    return { times:this.times, windows:this.windows };
  }
}

const defaults = { probe, routeAnyDay, tuniuSession, variflightSession, remainingTuniuRequests, tuniuRetryAt };
const live = { ...defaults, timetable:new TuniuTimetable() };

export async function search(q: Route, signal: AbortSignal, emit: Emit,
  target?: Target & { mode?:FollowMode|undefined; benchmark?:z.infer<typeof reference>|undefined }, bags = 0,
  providers:typeof defaults & {timetable?:TuniuTimetable} = live) {
  const { probe, tuniuSession, variflightSession, remainingTuniuRequests: capacity, tuniuRetryAt: retry } = providers;
  const followUp = target?.mode==="tuniu";
  const vfOnly = target?.mode==="variflight";
  const rank = !target || !!target.mode;
  const started = Date.now();
  const benchmark=target?.benchmark;
  const timetable = providers.timetable?.forRoute(q,started,!target);
  const known = target?.mode && timetable?.times.get(key(target));
  const remember = (result:ReturnType<typeof tuniuList>) => {
    if (!timetable) return;
    for (const row of result.rows) {
      const old=timetable.times.get(key(row));
      if (old?.arrival===row.arrival && old.arrivalDate===row.arrivalDate && old.previousList===row.subtotal) continue;
      timetable.times.set(key(row),{arrival:row.arrival,arrivalDate:row.arrivalDate,previousList:row.subtotal,checked:false});
    }
    for (const stop of result.stops) timetable.times.delete(key(stop));
  };
  const args = { departureCityName: q.from.cityNameZh, arrivalCityName: q.to.cityNameZh, departureDate: q.date };
  const candidates: Listing[] = [];
  const market = target ? undefined : collect(async () => {
    const {rows,received}=await providers.routeAnyDay(q,bags,signal);
    candidates.push(...rows);
    emit({ type:"list", source:"RouteAnyDay", rows, note:rows.length ? "整单报价" : received ? "未匹配" : "未返回航班" });
  },note=>emit({ type:"list", source:"RouteAnyDay", rows:[], note }));
  const leads = target ? undefined : probe(q, undefined, {
    signal, after: Date.now(), onEvent(event) {
      if (event.phase === "lookup") return;
      const msg=leadEvent(event.report,event.phase==="supplement" ? event.report : undefined);
      candidates.push(...msg.rows);
      emit(msg);
    },
  }).catch(() => { if (!signal.aborted) for (const source of channelNames) {
    if (!candidates.some(r => r.source === source)) emit({ type: "list", source, rows: [], note: "查询中断" });
  } });
  const supplements = target ? undefined : Promise.all([leads,market]);

  const unavailable = new Map<Seller,string>();
  const listFailure = (source: Seller) => (note: string) => {
    unavailable.set(source,note);
    if (!target) emit({ type: "list", source, note, rows: [] });
  };
  const excluded = new Set<string>();
  let displaced: Target | undefined;
  const threshold = () => !benchmark || displaced || excluded.has(key(benchmark)) || key(benchmark)===key(target!) ||
    (benchmark.expiresAt!==undefined && benchmark.expiresAt<=Date.now()) ||
    departed(q.date,benchmark.departure,Date.now()) ? Infinity : benchmark.subtotal;
  const exclude = (r: Target) => {
    if (excluded.has(key(r))) return;
    excluded.add(key(r));
    emit({ type: "exclude", target: select(r), reason: "经停" });
  };
  const vfTask = followUp ? undefined : collect(async () => {
    const read = await variflightSession(signal);
    const raw = await read("getFlightTicketPrice", { sql: flightQuery(q, target) });
    const { rows, received } = vfList(raw, q, Date.now());
    const items = rows.map(r => ({ source: "飞常准" as const, flight: r.flight, departure: r.departure,
      airline: r.airline, arrival: r.arrival, arrivalDate: r.arrivalDate, subtotal: r.subtotal }));
    candidates.push(...items);
    if (!target) emit({ type: "list", source: "飞常准", rows: items,
      note: !items.length ? (received ? "未匹配" : "未返回航班") : received === 60 ? "前 60 条" : "" });
    return { rows, read };
  },listFailure("飞常准"));

  const tnTask = vfOnly ? undefined : collect(async () => {
    if (target && retry(Date.now(), known ? 1 : 2)) throw new Error("HTTP_429");
    const read = await tuniuSession(signal);
    if (known && target) return {read, seen:new Map<string,Timing>([[key(target),known]])};
    let batch:Awaited<ReturnType<typeof findTuniu>>|undefined;
    if (target?.mode && timetable && capacity(Date.now())>=3) {
      const time=target.departure;
      const window=time<"12:00" ? "00:00-11:59" : time<"18:00" ? "12:00-17:59" : "18:00-23:59";
      if (!timetable.windows.has(window)) {
        batch=await findTuniu(read,q,{...args,searchType:"TIME",departureTime:window},undefined,capacity,Infinity);
        timetable.windows.add(window);
      }
    }
    if (batch && target && ![...batch.rows,...batch.stops].some(r=>key(r)===key(target))) {
      const exact=await findTuniu(read,q,args,target,capacity,1);
      const merged=new Map(batch.rows.map(r=>[key(r),r]));
      for (const row of exact.rows) merged.set(key(row),row);
      batch.rows=[...merged.values()];
      batch.stops.push(...exact.stops);
    }
    const result = batch ?? await findTuniu(read, q, args, target, capacity, target ? 1 : 2);
    // Both the broad and precise windows can repeat flights checked in an earlier batch.
    if (target?.mode) result.rows=result.rows.filter(r=>{
      if (key(r)===key(target)) return true;
      if (benchmark?.source==="途牛" && key(benchmark)===key(r)) {
        return benchmark.listed!==r.subtotal || benchmark.arrival!==r.arrival ||
          benchmark.arrivalDate!==r.arrivalDate || !Number.isFinite(threshold()) || r.subtotal>benchmark.subtotal;
      }
      const old=timetable?.times.get(key(r));
      return !old?.checked || old.arrival!==r.arrival || old.arrivalDate!==r.arrivalDate || old.previousList!==r.subtotal;
    });
    remember(result);
    for (const stop of result.stops) exclude(stop);
    const rows = result.rows.map(r => ({ ...r, source: "途牛" as const }));
    if (benchmark?.source==="途牛" && rows.some(r=>key(r)===key(benchmark) && r.subtotal>benchmark.subtotal)) {
      displaced=select(benchmark);
    }
    candidates.push(...rows);
    const pageInfo = (result.pages ?? 1) > 1 ? result.loaded + "/" + result.pages + " 页" : "首批";
    if (!target || rows.length) emit({ type: "list", source: "途牛", rows, extra:!!target,
      note: !rows.length ? (result.received ? "未匹配" : "未返回航班") : target ? "" : pageInfo });
    return { read, seen: new Map<string,Timing>(rows.map(r => [key(r),r])) };
  },listFailure("途牛"));
  const [vf, tn] = await Promise.all([vfTask, tnTask]);
  const checked = new Set<string>();
  const remaining = () => candidates.filter(r => !excluded.has(key(r)) && !checked.has(key(r)) &&
    (!r.market || r.market.expiresAt>Date.now()));
  const quotes = new Map<string,Detail>();
  const references = new WeakMap<Detail,Option>();
  const fallbacks = new WeakMap<Detail,Option[]>();
  const deferred = new Set<string>();
  const usable = (d: Detail) => !excluded.has(key(d)) && !d.startingFare && (!d.expiresAt || d.expiresAt > Date.now()) &&
    !departed(q.date,d.departure,Date.now());
  const winner = () => [...quotes.values()]
    .filter(d => usable(d) && !conflictingArrival([...quotes.values()].filter(r => key(r) === key(d) &&
      (!r.expiresAt || r.expiresAt > Date.now()))))
    .filter(d => d.offers.length).sort((a,b) => a.offers[0]!.subtotal - b.offers[0]!.subtotal)[0];
  let leadsReady = !supplements;
  let halted: string | undefined;
  const check = async (pick: Target, prior?: Detail, reserve = 0) => {
    const tnOnly = followUp || (target?.mode==="compare" && key(pick)!==key(target));
    if (prior || tnOnly || vfOnly) emit({ type: "rechecking", target: pick, source: prior?.source ?? (vfOnly?"飞常准":"途牛") });
    else emit({ type: "checking", target: pick });
    const send = (detail: Detail) => {
      const recheck = compareProducts(prior, detail);
      if (recheck) detail.recheck = recheck;
      emit({ type: "detail", detail });
    };
    const fail = (source: Seller) => (error: string) => {
      quotes.delete(key(pick) + source);
      if (error === "经停") return exclude(pick);
      if (/额度|请求过快|授权|未连接/.test(error)) unavailable.set(source, error);
      send({ ...pick, source, observedAt: Date.now(), offers: [], restricted: [], error });
    };
    const publish = (detail: Detail) => {
      if (excluded.has(key(pick))) return;
      if (!detail.offers.length && !detail.restricted.length && !detail.needsBags?.length) {
        return fail(detail.source)("未取得可比票种");
      }
      if (departed(q.date, pick.departure, Date.now())) return fail(detail.source)("已起飞");
      if (detail.expiresAt && detail.expiresAt <= Date.now()) return fail(detail.source)("报价失效");
      quotes.set(key(pick) + detail.source, detail);
      send(detail);
    };
    await Promise.all([
      collect(async () => {
        if (vfOnly || (prior && prior.source !== "途牛")) return;
        if (!tn || unavailable.has("途牛")) return fail("途牛")(unavailable.get("途牛")!);
        if (!target && capacity(Date.now()) < (tn.seen.has(key(pick)) ? 1 : 2) + reserve) {
          deferred.add(key(pick));
          return fail("途牛")("该班待途牛补查");
        }
        if (!tn.seen.has(key(pick))) {
          if (target) return fail("途牛")("未匹配该航班");
          const nearby = await findTuniu(tn.read,q,args,pick,capacity,1+reserve);
          remember(nearby);
          for (const stop of nearby.stops) exclude(stop);
          const extra = nearby.rows.filter(r => !tn.seen.has(key(r))).map(r => ({ ...r, source:"途牛" as const }));
          for (const row of extra) tn.seen.set(key(row),row);
          if (extra.length) {
            candidates.push(...extra);
            emit({type:"list",source:"途牛",note:"",rows:extra,extra:true});
          }
          if (excluded.has(key(pick))) return;
          if (!tn.seen.has(key(pick))) return fail("途牛")("未匹配该航班");
        }
        const raw = await tn.read("multiCabinDetails", { ...args, flightNo: pick.flight });
        const d = tuniuDetails(raw, q, pick, Date.now());
        const origin = tn.seen.get(key(pick))!;
        if (origin.arrival !== d.arrival || origin.arrivalDate !== d.arrivalDate) throw new Error("DETAIL_MISMATCH");
        const saved=timetable?.times.get(key(pick));
        if (saved && saved.arrival===d.arrival && saved.arrivalDate===d.arrivalDate) saved.checked=true;
        const url = "https://flight.tuniu.com/city_" + q.from.cityCode + "_" + q.to.cityCode + "/?start=" + q.date;
        return publish({ ...pick, arrival:d.arrival, arrivalDate:d.arrivalDate,
          source: "途牛", ...splitOffers("途牛", d.offers, bags), observedAt: d.observedAt, url });
      }, fail("途牛")),
      collect(async () => {
        if (tnOnly || (prior && prior.source !== "飞常准")) return;
        if (!vf || unavailable.has("飞常准")) return fail("飞常准")(unavailable.get("飞常准") ?? "未匹配该航班");
        const original = prior && references.get(prior);
        const matching = prior ? [original!, ...(fallbacks.get(prior) ?? [])] : vf.rows.filter(r => key(r) === key(pick));
        const choices = new Map(matching.map(r => [r.reference, r]));
        const results: Detail[] = [];
        let issue = "未匹配该航班";
        for (const option of choices.values()) {
          if (excluded.has(key(pick)) || signal.aborted) return;
          const ref = { option_id: option.reference };
          const detail = await collect(async (): Promise<Detail> => {
            const card = vfCard(await vf.read("flight_card_view",ref), q, option, Date.now());
            const d = vfDetails(await vf.read("flight_product_detail", ref), option, Date.now(), q);
            const split = splitOffers("飞常准", d.offers, bags);
            const url = prior?.url && option === original ? prior.url : d.offers.length && !signal.aborted
              ? await vf.read("flight_navigation_link", { ...ref, target: "cabin_list" }).then(raw=>vfNavigation(raw,q,pick)).catch(() => undefined)
              : undefined;
            if (card.expiry <= Date.now()) throw new Error("STALE");
            if (!d.offers.length) throw new Error("EMPTY");
            return { ...pick, arrival:option.arrival, arrivalDate:option.arrivalDate, source: "飞常准", ...split, expiresAt:card.expiry, url,
              ...(d.offers[0]!.fare !== card.startingFare && { startingFare:card.startingFare }),
              observedAt:d.observedAt };
          }, message => { issue = message; });
          if (detail) {
            references.set(detail, option);
            results.push(detail);
            if (option === original && compareProducts(prior, detail)?.status === "unchanged") break;
          }
          else if (issue === "经停") return exclude(pick);
          else if (/额度|请求过快|授权|未连接/.test(issue)) {
            unavailable.set("飞常准",issue);
            break;
          }
        }
        const rank = (d: Detail) => d.startingFare ? Infinity : (d.offers[0]?.subtotal ?? Infinity);
        const fresh = results.filter(r => r.expiresAt! > Date.now()).sort((a,b) => rank(a) - rank(b));
        if (fresh[0]) {
          fallbacks.set(fresh[0],fresh.slice(1).map(d => references.get(d)!));
          return publish(fresh[0]);
        }
        fail("飞常准")(results.length ? "报价失效" : issue);
      }, fail("飞常准")),
    ]);
    if (!excluded.has(key(pick))) checked.add(key(pick));
  };

  if (target) {
    if (!excluded.has(key(target)) && !signal.aborted) {
      await check(select(target));
    }
  }
  while (!signal.aborted) {
    const leader = winner();
    const limit=threshold();
    const current = Math.min(limit,leader?.offers[0]?.subtotal ?? Infinity);
    const canRecheck = leader && leader.offers[0]!.subtotal <= limit && !leader.recheck && !unavailable.has(leader.source) &&
      (leader.source === "飞常准" || capacity(Date.now()) > 0);
    const reserve = canRecheck && leader.source === "途牛" ? 1 : 0;
    const eligible = remaining().filter(r => {
      if (!target && vf && !unavailable.has("飞常准") && vf.rows.some(v => key(v) === key(r))) return true;
      const cost = tn?.seen.has(key(r)) ? 1 : 2;
      return tn && !unavailable.has("途牛") && capacity(Date.now()) >= cost +
        (r.subtotal && r.subtotal < current ? 0 : reserve);
    });
    const pick = rank ? nextCandidate(eligible,current,bags) ??
      (displaced && eligible.some(r=>key(r)===key(displaced!)) ? displaced : undefined) : undefined;
    if ((pick || canRecheck) && Date.now() - started > 25000) {
      halted = canRecheck ? "当前低价未复查" : "仍有候选待查舱";
      break;
    }
    if (!pick) {
      if (canRecheck) {
        await check(select(leader), leader);
        continue;
      }
      if (!rank) break;
      if (!leadsReady) { await supplements; leadsReady = true; continue; }
      if (nextCandidate(remaining(),current,bags)) {
        halted = tn && !unavailable.has("途牛") && capacity(Date.now()) < 2
          ? "途牛稍后可继续查舱" : "其余低价缺少可用查舱来源";
      }
      break;
    }
    const lower = tn?.seen.get(key(pick));
    await check(pick,undefined,lower?.subtotal && lower.subtotal < current ? 0 : reserve);
  }
  await supplements;
  if (!signal.aborted) {
    const best = winner();
    const needsCheck=best && best.offers[0]!.subtotal<=threshold() && !best.recheck;
    if (!halted && needsCheck) halted = "当前低价未复查";
    if (!halted && deferred.size) halted = "部分航班待途牛补查";
    const now = Date.now();
    const limited = unavailable.get("途牛")?.includes("请求过快");
    const retryAt = retry(now,timetable && !limited && target?.mode ? 1 : 2) ?? (limited ? now + 61000 : undefined);
    if (retryAt && (limited || (tn && !unavailable.has("途牛")))) {
      const pending = candidates.filter(r => !excluded.has(key(r)) && !departed(q.date, r.departure, now) &&
        (!checked.has(key(r)) || deferred.has(key(r)) || (limited && !quotes.has(key(r) + "途牛"))));
      const when = retry(now,3) ?? retryAt;
      const needsRepeat = best?.source==="途牛" && needsCheck;
      const queue=new Map<string,Target>();
      const add=(r:Target)=>queue.set(key(r),select(r));
      if (target && (limited || (!rank && needsRepeat)) && !excluded.has(key(target))) add(target);
      if (rank) {
        const maximum=Math.min(threshold(),best?.offers[0]?.subtotal ?? Infinity);
        const first=nextCandidate(pending,maximum,bags,when);
        if (first) add(first);
        for (const r of pending) if (nextCandidate([r],maximum,bags,when)) add(r);
        if (needsRepeat) add(best);
      }
      for (const next of queue.values()) if (!departed(q.date,next.departure,when) && when < started + 270000) {
        emit({ type:"deferred", target:next, retryAt:when });
      }
    }
    if (rank) emit({ type:"progress", checked:checked.size,
      pending:new Set([...remaining().map(key), ...[...deferred].filter(k => !excluded.has(k))]).size,
      ...(halted && {reason:halted}), ...(retryAt && {retryAt}),
      ...(unavailable.has("途牛") && !limited && {tuniuClosed:true as const}),
      ...(unavailable.has("飞常准") && {variflightClosed:true as const}) });
    emit({ type: "done" });
  }
}
