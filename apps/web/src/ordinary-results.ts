import { airportCodesForLocation, resolveLocation, searchMarket, type ConnectorReport, type Offer, type SearchIntent } from "@flight-lens/contracts";
import { grouped, sources, type Board, type Group } from "../app/ordinary/board";
import { checkedKg } from "../../../packages/connectors/scripts/ordinary/quote";

export function directFields(intent: SearchIntent) {
  if (intent.tripType !== "one_way" || intent.adults !== 1 || intent.cabin !== "economy" ||
      searchMarket(intent.origin, intent.destination) !== "domestic_cn") return;
  const origins = airportCodesForLocation(intent.origin);
  const destinations = airportCodesForLocation(intent.destination);
  if (origins.length !== 1 || destinations.length !== 1) return;
  const from = origins[0]!, to = destinations[0]!;
  const a = resolveLocation("airport", from), b = resolveLocation("airport", to);
  if (!a || !b || a.cityCode === b.cityCode) return;
  return { from, to, date:intent.departureDate, bags:intent.minimumCheckedBaggageKg };
}

export function matchingGroups(board:Board, bags:number, intent?:SearchIntent) {
  const budget = intent?.budget?.currency === "CNY" ? intent.budget.amountMinor : Infinity;
  const groups = grouped(board, bags, budget);
  if (!intent) return groups;
  return groups.filter(g => {
    const t = g.flight.departure;
    const { earliest, latest } = intent.departureTime ?? {};
    if ((earliest && t < earliest) || (latest && t > latest)) return false;
    const { start, end } = intent.redEyeWindow ?? { start:"00:00", end:"06:00" };
    if (intent.avoidRedEye && (start < end ? t >= start && t < end : t >= start || t < end)) return false;
    return true;
  });
}

const identifier = (name:string) => "ordinary-" + name;
export function directReports(board:Board, groups:Group[], started:number, busy:boolean, now:number): ConnectorReport[] {
  if (!started) return [];
  return sources.map(name => {
    const note = board.notes[name];
    const matches = groups.filter(g => g.prices.some(p=>p.source===name) || g.leads.some(r=>r.source===name) ||
      g.rows.some(r=>r.source===name && r.market && g.eligibleMarket.includes(r.market)));
    const state = matches.length ? "success" :
      !note && (busy || name === "Wego") ? "searching" :
      /限流|额度|请求过快/.test(note ?? "") ? "rate_limited" :
      /超时/.test(note ?? "") ? "timeout" :
      /授权|未连接/.test(note ?? "") ? "unavailable" :
      board.rows.some(r=>r.source===name) || /返回 \d+ 班|未匹配|未返回航班|无报价|未取得符合|过期/.test(note ?? "") ? "empty" : "provider_error";
    return { connectorId:identifier(name), connectorName:name+" · 直飞比价", state,
      startedAt:new Date(started).toISOString(), finishedAt:new Date(now).toISOString(),
      durationMs:Math.max(0,now-started), offerCount:matches.length, retryable:false, notes:note ? [note] : [] };
  });
}

export function cabinOffers(groups: Group[], fields: NonNullable<ReturnType<typeof directFields>>, started: number): Offer[] {
  const origin = { kind:"airport" as const, code:fields.from };
  const destination = { kind:"airport" as const, code:fields.to };
  const cny = (amountMinor:number) => ({amountMinor, currency:"CNY" as const});
  return groups.flatMap(g => g.prices.flatMap(({source,checked}):Offer[] => {
    const d = g.details?.[source], o = d?.offers[0];
    if (!checked || !d || !o || !d.arrival || !d.arrivalDate || d.error || d.startingFare || g.conflict) return [];
    const departureAt = fields.date + "T" + d.departure + ":00+08:00";
    const arrivalAt = d.arrivalDate + "T" + d.arrival + ":00+08:00";
    const durationMinutes = (Date.parse(arrivalAt) - Date.parse(departureAt)) / 60000;
    if (!(durationMinutes > 0)) return [];
    const trip = {origin,destination,departureAt,arrivalAt,durationMinutes};
    const weightKg = checkedKg(o.baggage);
    const fetchedAt = new Date(d.observedAt).toISOString();
    const id = [identifier(source),fields.from,fields.to,fields.date,d.flight,d.departure,o.subtotal,o.productKey ?? o.cabin].join("-");
    return [{schemaVersion:"1",id,sourceOfferId:id,connectorId:identifier(source),environment:"production",
      seller:{id:identifier(source), name:source, kind:source==="途牛"?"ota":"metasearch",
        ...(d.url && {deepLink:d.url,handoffPrecision:"search_results" as const})},
      legs:[{...trip,id:"outbound",segmentIds:["direct"],stopCount:0}],
      segments:[{...trip,id:"direct",legIndex:0,marketingCarrier:d.flight.slice(0,2),flightNumber:d.flight.slice(2)}],
      priceComponents:[{...cny(o.fare),kind:"base",label:"票面价",required:true},
        {...cny(o.taxes),kind:"tax",label:o.fuel===undefined?"合计税费":"税费",required:true},
        ...(o.fuel===undefined?[]:[{...cny(o.fuel),kind:"fuel" as const,label:"燃油费",required:true}])],
      totalPrice:cny(o.subtotal), baggage:weightKg===undefined?[]:[{type:"checked",weightKg,included:weightKg>0}],
      fareBrand:o.cabin ? "经济舱 · "+o.cabin+" 舱" : "经济舱",refundable:null,changeable:null,eligibility:[],
      fetchedAt,expiresAt:new Date(Math.min(started+300000,d.expiresAt ?? Infinity)).toISOString(),
      priceVerificationStatus:"provider_response_verified",priceVerifiedAt:fetchedAt,comparable:false,
      incomparabilityReasons:["CHECKOUT_PENDING"],qualityScore:0}];
  }));
}
