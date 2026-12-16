import { resolveLocation, searchMarket } from "@flight-lens/contracts";
import { z } from "zod";
import { QueryCooldown } from "./cooldown.js";

export function route(from: string, to: string, date: string) {
  const a = resolveLocation("airport", from), b = resolveLocation("airport", to);
  if (!a || !b || a.cityCode === b.cityCode || searchMarket(a, b) !== "domestic_cn") {
    throw new Error("请输入两个不同城市的中国内地机场代码");
  }
  return { from: a, to: b, date: z.iso.date().parse(date) };
}
export type Route = ReturnType<typeof route>;

export type Candidate = {
  source: "同程" | "携程" | "飞猪" | "Trip.com" | "Kiwi";
  flight: string;
  from: string;
  to: string;
  date: string;
  departure: string;
  listedCny: number;
  arrival?: string | undefined;
  arrivalDate?: string | undefined;
  airline?: string | undefined;
  operatorFlight?: string | undefined;
  url?: string | undefined;
  cacheSeconds?: number | undefined;
  baggage?: string | undefined;
};

export type Target = Pick<Candidate, "flight" | "departure">;

type Handoff = Pick<Candidate,"from"|"to"|"date"> & Partial<Target>;
export function matchesHandoff(url:URL, expected:Handoff) {
  const fragment=url.hash.includes("?") ? url.hash.slice(url.hash.indexOf("?")+1) : url.hash.slice(1);
  for (const params of [url.searchParams,new URLSearchParams(fragment)]) {
    for (const [name,raw] of params) {
      const field=name.toLowerCase().replace(/[-_]/g,"");
      const value=raw.trim().toUpperCase();
      if (/^(?:wegocurrency|currency|currencycode)$/.test(field) && value!=="CNY") return false;
      if (/^(?:flightno|flightnumber|flight)$/.test(field) && expected.flight &&
          /^[A-Z0-9]{2}\s*\d{1,4}[A-Z]?$/.test(value) && value.replace(/\s/g,"")!==expected.flight) return false;
      if (/^(?:depdate|departuredate|flightdate|date)$/.test(field) && /^\d{4}-?\d\d-?\d\d$/.test(value) &&
          value.replaceAll("-","")!==expected.date.replaceAll("-","")) return false;
      if (/^(?:departuretime|deptime)$/.test(field) && expected.departure &&
          /^\d\d:\d\d(:00)?$/.test(value) && value.slice(0,5)!==expected.departure) return false;
      if (!/^[A-Z]{3}$/.test(value)) continue;
      if (/^(?:from|origin|depairport|departureairport)(?:code)?$/.test(field) && value!==expected.from) return false;
      if (/^(?:to|destination|arrairport|arrivalairport)(?:code)?$/.test(field) && value!==expected.to) return false;
    }
  }
  return true;
}

const calendarDate=z.iso.date();
const clockTime=/^([01]\d|2[0-3]):[0-5]\d$/;
export function validTiming(date:string,departure:string,arrivalDate:string,arrival:string) {
  if (!calendarDate.safeParse(date).success || !calendarDate.safeParse(arrivalDate).success ||
      !clockTime.test(departure) || !clockTime.test(arrival)) return false;
  const duration=Date.parse(arrivalDate+"T"+arrival+":00+08:00")-Date.parse(date+"T"+departure+":00+08:00");
  return duration>0 && duration<86400000;
}

export function matches(q: Route, c: Candidate) {
  return c.from === q.from.code && c.to === q.to.code && c.date === q.date &&
    /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(c.flight) && clockTime.test(c.departure) &&
    (c.arrivalDate===undefined ? c.arrival===undefined || clockTime.test(c.arrival) :
      !!c.arrival && validTiming(c.date,c.departure,c.arrivalDate,c.arrival)) &&
    Number.isFinite(c.listedCny) && c.listedCny > 0;
}

function withDeadline(signal: AbortSignal | undefined, ms: number) {
  const deadline = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

function link(raw: unknown, domain: string) {
  if (typeof raw !== "string" || !URL.canParse(raw)) return;
  const u = new URL(raw);
  if (u.protocol === "https:" && !u.username && !u.password && !u.port &&
    (u.hostname === domain || u.hostname.endsWith("." + domain))) return u.href;
}

const tcEndpoint="https://wx.17u.cn/skills/gateway/api/v1/gateway/flightResource";
const ctripEndpoint="https://wendao-skill-prod.ctrip.com/skill/query";
const limits = new Map<string,QueryCooldown>();
async function post(url: string, body: unknown, signal: AbortSignal, headers: Record<string, string> = {}) {
  const limit = limits.get(url) ?? new QueryCooldown();
  limits.set(url,limit);
  limit.check();
  const res = await fetch(url, {
    method: "POST", signal, redirect: "error",
    headers: { "content-type": "application/json", "cache-control":"no-store", ...headers },
    body: JSON.stringify(body),
  });
  if (url===tcEndpoint && res.status===401 && /匿名访问次数已达当日上限/.test(await res.text())) {
    throw limit.failure("DAILY_LIMIT");
  }
  if (res.status===429) throw limit.failure("HTTP_429",res.headers.get("retry-after"));
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res;
}

const tcFlight = z.object({
  flightNo: z.string(), depAirportCode: z.string(), arrAirportCode: z.string(),
  depDate: z.string(), depTime: z.string(), price: z.union([z.number(), z.string()]),
  arrDate: z.string().nullish(), arrTime: z.string().nullish(), airlineName: z.string().nullish(),
  directFlag: z.string().nullish(), stopCount: z.coerce.number().nullish(), redirectUrl: z.string().nullish(),
});
const tcPayload = z.object({
  code: z.coerce.string(), data: z.object({
    code: z.coerce.string(),
    data: z.object({ flightDataList: z.array(z.object({ flightList: z.array(z.unknown()).nullish() })).nullish() }).nullish(),
  }).nullish(),
});

export function readTongcheng(raw: unknown) {
  const reply = tcPayload.parse(raw);
  if (reply.code !== "0" || reply.data?.code !== "0" || !reply.data.data?.flightDataList) {
    throw new Error("程心未返回航班数据，状态 " + (reply.data?.code ?? reply.code));
  }
  const rows = reply.data.data.flightDataList.flatMap(group => group.flightList ?? []);
  const items: Candidate[] = [];
  for (const row of rows) {
    const f = tcFlight.safeParse(row).data;
    if (!f || f.directFlag !== "DIRECT" || (f.stopCount ?? 0) !== 0) continue;
    items.push({ source: "同程", flight: f.flightNo, from: f.depAirportCode, to: f.arrAirportCode,
      ...(f.arrTime && { arrival: f.arrTime }), ...(f.arrDate && { arrivalDate: f.arrDate }),
      ...(f.airlineName && { airline: f.airlineName }),
      date: f.depDate, departure: f.depTime, listedCny: Number(f.price), url: link(f.redirectUrl, "ly.com") });
  }
  return { received: rows.length, items };
}

export async function tongcheng({ from, to, date }: Route, target?: Target, signal?: AbortSignal) {
  const res = await post(tcEndpoint, {
    departure: from.cityNameZh, destination: to.cityNameZh, flightNumber: target?.flight,
    extra: `${date}，${from.airportNameZh}${from.code}到${to.airportNameZh}${to.code}，1成人，单程直飞，经济舱，按含税总价从低到高`,
    lowPrice: false, version: "0.9.0",
  }, withDeadline(signal, 20000));
  return readTongcheng(await res.json());
}

function flightDay(line: string, date: string) {
  const day = line.match(/(?:(\d{4})\s*[年/-]\s*)?(\d{1,2})\s*[月/-]\s*(\d{1,2})\s*日?/);
  const overnight = /次日|翌日|\+\s*1\b/.test(line);
  if (!day && !overnight) return;
  const tomorrow = new Date(Date.parse(date) + 86400000).toISOString().slice(0,10);
  if (!day) return tomorrow;
  const value = day[2]!.padStart(2,"0")+"-"+day[3]!.padStart(2,"0");
  const result = value===date.slice(5) ? date : tomorrow;
  return result.slice(5)===value && (!day[1] || day[1]===result.slice(0,4)) && (!overnight || result===tomorrow)
    ? result : null;
}

// Ctrip's middle links use city codes. Require the actual terminal labels as well.
export function readCtrip(text: string, q: Route) {
  if (/Per-IP daily limit exceeded/i.test(text)) throw new Error("DAILY_LIMIT");
  const airport = (place: Route["from"], label: string) =>
    label.includes(place.airportNameZh!.replace(/(国际)?机场$/, "")) ? place.code : "";
  const links = text.split(/(?=https:\/\/m\.ctrip\.com\/html5\/flight\/pages\/middle\?)/).slice(1);
  if (!links.length) throw new Error("问道未返回航班链接");
  const items: Candidate[] = [];
  for (const part of links) {
    const url = link(part.match(/^[^\s>)]+/)?.[0], "m.ctrip.com");
    if (!url) continue;
    const p = new URL(url).searchParams;
    const dep = part.match(/起飞[：:]\s*([^\r\n]*?)\s*(\d{2}:\d{2})[^\r\n]*/);
    const arr = part.match(/到达[：:]\s*([^\r\n]*?)\s*(\d{2}:\d{2})[^\r\n]*/);
    if (!dep || !arr || p.get("triptype") !== "1" || p.get("cabin") !== "ECONOMY" ||
        ![q.from.code,q.from.cityCode].includes(p.get("dcode") ?? "") ||
        ![q.to.code,q.to.cityCode].includes(p.get("acode") ?? "") || /经停|中转/.test(part.split("#####")[0]!.replace(/无经停|不经停|无需中转/g, ""))) continue;
    const departDate=flightDay(dep[0],q.date), arrivalDate=flightDay(arr[0],q.date);
    if ((departDate!==undefined && departDate!==q.date) || arrivalDate===null) continue;
    items.push({ source: "携程", flight: p.get("dfltno") ?? "", from: airport(q.from, dep[1]!),
      to: airport(q.to, arr[1]!), date: p.get("ddate") ?? "", departure: dep[2]!,
      arrival: arr[2], arrivalDate, listedCny: Number(p.get("price")), url });
  }
  return { received: links.length, items };
}

export function ctripQuery({ from, to, date }: Route, target?: Target) {
  const journey = date.replace("-", "年").replace("-", "月") + "日" +
    from.cityNameZh + from.airportNameZh + from.code + "到" + to.cityNameZh + to.airportNameZh + to.code;
  if (!target) return `${journey}的直飞单程经济舱，1位成人。列出可预订的最低价航班和预订链接，仅查询，不下单。`;
  const [hours, minutes] = target.departure.split(":");
  const time = Number(hours) * 60 + Number(minutes);
  const clock = (value: number) => new Date(Math.max(0, Math.min(1439, value)) * 60000).toISOString().slice(11, 16);
  return `${journey}，${clock(time - 10)}到${clock(time + 15)}起飞的直飞航班，${target.flight}，经济舱。一人。请给我具体报价及预订链接。`;
}

export async function ctrip(q: Route, target?: Target, signal?: AbortSignal) {
  const res = await post(ctripEndpoint, {
    token: "", query: ctripQuery(q, target),
  }, withDeadline(signal, 25000));
  const text = await res.text();
  if (/Per-IP daily limit exceeded/i.test(text)) throw limits.get(ctripEndpoint)!.failure("DAILY_LIMIT");
  return readCtrip(text, q);
}

const rpcResult = z.object({
  result: z.object({ protocolVersion: z.string().optional(), isError: z.boolean().optional(),
    content:z.array(z.unknown()).optional(), structuredContent: z.unknown().optional() }).optional(),
  error: z.object({ code: z.number() }).optional(),
});

type PublicServer = "https://ext-agent-api.trip.com/mcp" | "https://mcp.kiwi.com" | "https://mcp.wego.com/public-app/v1/mcp";
export async function marketSession(url: PublicServer, signal: AbortSignal) {
  const headers: Record<string, string> = { accept: "application/json, text/event-stream" };
  const rpc = async (id: number, method: string, params: object) => {
    const res = await post(url, { jsonrpc: "2.0", id, method, params }, signal, headers);
    const session = res.headers.get("mcp-session-id");
    if (session) headers["mcp-session-id"] = session;
    const body = await res.text();
    const frames = res.headers.get("content-type")?.includes("text/event-stream")
      ? body.split(/\r?\n\r?\n/).flatMap(block => {
          const data = block.split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5)).join("\n");
          return data ? [JSON.parse(data)] : [];
        })
      : [JSON.parse(body)];
    const { result, error } = rpcResult.parse(frames.find(frame => frame.id === id));
    if (error || !result || result.isError) throw new Error("MCP 查询失败 " + (error?.code ?? method));
    return result;
  };
  const init = await rpc(1, "initialize", {
    protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "flight-lens-research", version: "0.1" },
  });
  if (init.protocolVersion) headers["mcp-protocol-version"] = init.protocolVersion;
  await post(url, { jsonrpc: "2.0", method: "notifications/initialized", params: {} }, signal, headers);
  let sequence = 1;
  return async (name:string,args:object) => {
    const result = await rpc(++sequence, "tools/call", { name, arguments: args });
    if (result.structuredContent !== undefined) return result.structuredContent;
    const text = z.object({type:z.literal("text"), text:z.string()}).parse(result.content?.[0]);
    return JSON.parse(text.text) as unknown;
  };
}

async function searchMcp(url: PublicServer, name: string, args: object, parent?: AbortSignal) {
  const call = await marketSession(url, withDeadline(parent, 25000));
  return call(name, args);
}

const kiwiRow = z.object({
  tripType: z.literal("oneway"), price: z.number(), bookingUrl: z.string().nullish(),
  baggage: z.object({ checkedBag:z.int().nonnegative() }).nullish().catch(undefined),
  outbound: z.object({ stops: z.literal(0), cabinClass: z.literal("Economy"),
    segments: z.tuple([z.object({ from: z.string(), to: z.string(), departureTime: z.string(), arrivalTime: z.string().nullish(),
      flightNumber: z.string(), cabinClass: z.literal("Economy") })]) }),
});

export function readKiwi(raw: unknown) {
  const response = z.object({ error: z.unknown().optional(), itineraries: z.array(z.unknown()) }).parse(raw);
  if (response.error) throw new Error("Kiwi 未成功查询");
  z.object({ currency: z.literal("CNY"), passengers: z.object({ adults: z.literal(1),
    children: z.literal(0), infants: z.literal(0) }) }).parse(raw);
  const items: Candidate[] = [];
  for (const row of response.itineraries) {
    const item = kiwiRow.safeParse(row).data;
    if (!item) continue;
    const f = item.outbound.segments[0];
    const bags = item.baggage?.checkedBag;
    items.push({ source: "Kiwi", flight: f.flightNumber, from: f.from, to: f.to,
      date: f.departureTime.slice(0,10), departure: f.departureTime.slice(11,16),
      arrival: f.arrivalTime?.slice(11,16), arrivalDate: f.arrivalTime?.slice(0,10),
      listedCny: item.price, url: link(item.bookingUrl, "kiwi.com"),
      baggage: bags === undefined ? undefined : bags === 0 ? "不含托运" : "托运 " + bags + " 件，限重待核" });
  }
  return { received: response.itineraries.length, items };
}

export async function kiwi({ from, to, date }: Route, _target?: Target, signal?: AbortSignal) {
  return readKiwi(await searchMcp("https://mcp.kiwi.com", "search-flight", {
    flyFrom: from.code, flyTo: to.code, departureDate: date.split("-").reverse().join("/"),
    adults: 1, cabinClass: "M", max_sector_stopovers: 0, currency: "CNY",
  }, signal));
}

const tripDeal = z.object({
  productType: z.literal("flight"), tripType: z.literal("OW"), currentPrice: z.number(),
  currency: z.literal("CNY"), priceBasis: z.literal("ADULT_UNIT_PRICE"), cabinLabel: z.literal("经济舱"),
  baggageDescription: z.string().nullish(), cacheAgeSeconds: z.number().nullish(),
  bookingLinks: z.object({ online: z.string().nullish(), h5: z.string().nullish() }).nullish(),
  journeys: z.tuple([z.object({
    departure: z.object({ airportCode: z.string() }), arrival: z.object({ airportCode: z.string() }),
    departureTime: z.string(), arrivalTime: z.string().nullish(), connectionCount: z.literal(0),
    segments: z.tuple([z.object({ flightNumber: z.string(), stopCount: z.literal(0),
      airline: z.string().nullish(), operatingFlightNumber: z.string().nullish() })]),
  })]),
});

export function tripBaggage(value?:string|null) {
  if (!value?.startsWith("Source baggage information.")) return value ?? undefined;
  const items = [...value.matchAll(/(Carry-on|Checked) baggage: ([^;]+)/gi)].flatMap(([,kind,terms])=>{
    const checked=kind?.toLowerCase()==="checked";
    const name=checked?"托运":"手提";
    if (/included=false/i.test(terms!)) return ["不含"+name];
    if (!/included=true/i.test(terms!)) return [];
    const kg=terms!.match(/weight per piece=(\d+(?:\.\d+)?) KG/i)?.[1];
    const pieces=terms!.match(/pieces=(\d+)/i)?.[1];
    if (!kg) return [name+(pieces ? " "+pieces+" 件" : "")];
    const unit=pieces==="1" ? " " : (pieces ? " "+pieces+" 件，" : "")+"每件 ";
    return [name+unit+Number(kg)+" 公斤"];
  });
  return items.join(" · ") || undefined;
}

export function readTrip(raw: unknown) {
  const { data } = z.object({ code: z.literal("SUCCESS"), data: z.object({ deals: z.array(z.unknown()) }) }).parse(raw);
  const items: Candidate[] = [];
  for (const row of data.deals) {
    const d = tripDeal.safeParse(row).data;
    if (!d) continue;
    const j = d.journeys[0];
    items.push({ source: "Trip.com", flight: j.segments[0].flightNumber, from: j.departure.airportCode,
      to: j.arrival.airportCode, date: j.departureTime.slice(0,10), departure: j.departureTime.slice(11,16),
      arrival: j.arrivalTime?.slice(11,16), arrivalDate: j.arrivalTime?.slice(0,10),
      airline: j.segments[0].airline ?? undefined, operatorFlight: j.segments[0].operatingFlightNumber ?? undefined,
      listedCny: d.currentPrice, url: link(d.bookingLinks?.online ?? d.bookingLinks?.h5, "trip.com"),
      cacheSeconds: d.cacheAgeSeconds ?? undefined, baggage:tripBaggage(d.baggageDescription) });
  }
  return { received: data.deals.length, items };
}

export async function trip({ from, to, date }: Route, _target?: Target, signal?: AbortSignal) {
  return readTrip(await searchMcp("https://ext-agent-api.trip.com/mcp", "search_flights", {
    head: { locale: "zh-CN", language: "zh-CN", currency: "CNY" },
    route: { departureCity: from.code, arrivalCity: to.code, departureType: "AIRPORT", arrivalType: "AIRPORT" },
    dates: { departureStart: date, departureEnd: date }, tripType: "OW", cabin: "Y",
    passengers: { adults: 1, children: 0, infants: 0 }, limit: 20, filters: { nonstopOnly: true },
  }, signal));
}
