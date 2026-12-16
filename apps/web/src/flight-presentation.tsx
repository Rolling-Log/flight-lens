import type { IntentParseResponse, Offer, SearchIntent, SearchResponse } from "@flight-lens/contracts";
import { resolveLocation, searchMarket } from "@flight-lens/contracts";
import { ArrowRight } from "lucide-react";
import { resolveApiBase } from "@/src/api-base";

export type Mode = "agent" | "form";
export type WorkspaceView = "search" | "results" | "detail";
export type SortKey =
  | "recommended"
  | "price"
  | "duration"
  | "stops"
  | "baggage"
  | "flexibility";
export type BusyState = "idle" | "parsing" | "searching";
export type SearchProgressState = { percent: number; label: string };
export type StopsFilter = "all" | "direct" | "one_or_less";
export type ConnectorMeta = { id: string; name: string };
export type SearchProgressSource = ConnectorMeta & { access: "本机 Edge" | "云端 API" };
export type AirportReference = {
  kind?: "airport" | "city";
  code: string;
  name?: string;
};

export const shortlistStorageKey = "flight-lens-shortlist-v1";

export function airportPresentation(airport?: AirportReference | null) {
  if (!airport) return { name: "机场待确认", code: "---" };

  const resolved = airport.kind
    ? resolveLocation(airport.kind, airport.code)
    : resolveLocation("airport", airport.code) ?? resolveLocation("city", airport.code);
  const resolvedName = resolved
    ? resolved.kind === "city"
      ? `${resolved.cityNameZh}（所有机场）`
      : `${resolved.cityNameZh} · ${resolved.airportNameZh}`
    : undefined;
  const suppliedName = airport.name?.trim();
  const name = suppliedName && /[\u3400-\u9fff]/u.test(suppliedName)
    ? suppliedName
    : resolvedName ?? suppliedName ?? "机场待确认";

  return { name, code: airport.code };
}

export function AirportLabel({ airport, className = "" }: { airport?: AirportReference | null; className?: string }) {
  const display = airportPresentation(airport);
  return (
    <span className={`airport-label ${className}`.trim()} title={`${display.name} ${display.code}`}>
      <b>{display.name}</b>
      <small>{display.code}</small>
    </span>
  );
}

export function AirportRoute({ origin, destination, className = "" }: { origin?: AirportReference | null; destination?: AirportReference | null; className?: string }) {
  return (
    <span className={`airport-route ${className}`.trim()}>
      <AirportLabel airport={origin} />
      <ArrowRight aria-hidden="true" />
      <AirportLabel airport={destination} />
    </span>
  );
}

export const edgeCompanionSources: SearchProgressSource[] = [
  { id: "ctrip-edge-companion", name: "携程", access: "本机 Edge" },
  { id: "qunar-edge-companion", name: "去哪儿", access: "本机 Edge" },
  { id: "tongcheng-edge-companion", name: "同程", access: "本机 Edge" },
  { id: "fliggy-edge-companion", name: "飞猪", access: "本机 Edge" },
];

export const cabinLabels: Record<SearchIntent["cabin"], string> = {
  economy: "经济舱",
  premium_economy: "高端经济舱",
  business: "商务舱",
  first: "头等舱",
};

export function apiBase(): string {
  return resolveApiBase(
    process.env.NEXT_PUBLIC_API_BASE_URL,
    typeof window === "undefined" ? "" : window.location.hostname,
  );
}

export function plannedProgressSources(intent: SearchIntent, connectorMeta: ConnectorMeta[]): SearchProgressSource[] {
  const companionSources = searchMarket(intent.origin, intent.destination) === "domestic_cn"
    ? edgeCompanionSources
    : edgeCompanionSources.slice(0, 1);
  return [
    ...companionSources,
    ...connectorMeta.map((connector) => ({ ...connector, access: "云端 API" as const })),
  ];
}

export function dateFromToday(days: number): string {
  return offsetDate(undefined, days);
}

export function offsetDate(from: string | undefined, days: number): string {
  const date = from ? new Date(from + "T12:00:00") : new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function initialIntent(): SearchIntent {
  return {
    schemaVersion: "1",
    tripType: "round_trip",
    origin: { kind: "airport", code: "PVG" },
    destination: { kind: "airport", code: "NRT" },
    departureDate: dateFromToday(30),
    returnDate: dateFromToday(35),
    flexibleDays: 0,
    adults: 1,
    cabin: "economy",
    budget: { amountMinor: 300_000, currency: "CNY" },
    departureTime: { earliest: "06:00", latest: "22:00" },
    directOnly: false,
    maxStops: 1,
    avoidRedEye: true,
    redEyeWindow: { start: "00:00", end: "06:00" },
    minimumCheckedBaggageKg: 0,
    includeNearbyAirports: false,
    explicitFields: [],
    inferredFields: [],
    pendingQuestions: [],
  };
}

export function intentFromDraft(
  draft: IntentParseResponse["draft"],
  current: SearchIntent,
): SearchIntent {
  return {
    schemaVersion: "1",
    tripType: draft.tripType,
    origin: {
      kind: "airport",
      code: draft.originCode ?? "",
      ...(draft.originCode === current.origin.code && current.origin.name
        ? { name: current.origin.name }
        : {}),
    },
    destination: {
      kind: "airport",
      code: draft.destinationCode ?? "",
      ...(draft.destinationCode === current.destination.code && current.destination.name
        ? { name: current.destination.name }
        : {}),
    },
    departureDate: draft.departureDate ?? "",
    ...(draft.tripType === "round_trip"
      ? { returnDate: draft.returnDate ?? "" }
      : {}),
    flexibleDays: draft.flexibleDays,
    adults: draft.adults,
    cabin: draft.cabin,
    ...(draft.budgetAmountCny
      ? {
          budget: {
            amountMinor: draft.budgetAmountCny * 100,
            currency: "CNY" as const,
          },
        }
      : {}),
    ...(draft.departureTimeEarliest || draft.departureTimeLatest
      ? {
          departureTime: {
            ...(draft.departureTimeEarliest
              ? { earliest: draft.departureTimeEarliest }
              : {}),
            ...(draft.departureTimeLatest
              ? { latest: draft.departureTimeLatest }
              : {}),
          },
        }
      : {}),
    directOnly: draft.directOnly,
    maxStops: draft.maxStops,
    avoidRedEye: draft.avoidRedEye,
    ...(draft.redEyeStart && draft.redEyeEnd
      ? { redEyeWindow: { start: draft.redEyeStart, end: draft.redEyeEnd } }
      : {}),
    minimumCheckedBaggageKg: draft.minimumCheckedBaggageKg,
    includeNearbyAirports: draft.includeNearbyAirports,
    explicitFields: [],
    inferredFields: draft.assumptions.map((reason, index) => ({
      path: `assumption.${index}`,
      value: true,
      confidence: 0.7,
      reason,
    })),
    pendingQuestions: draft.pendingQuestions,
  };
}

export async function apiRequest<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${apiBase()}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  const payload = (await response.json()) as T & {
    error?: { code?: string; message?: string };
  };
  if (!response.ok) {
    throw new Error(payload.error?.message ?? `请求失败（${response.status}）`);
  }
  return payload;
}

export function offerJourneyMinutes(offer: Offer): number {
  return offer.legs.reduce((total, leg) => total + leg.durationMinutes, 0);
}

export function offerStops(offer: Offer): number {
  return offer.legs.reduce((total, leg) => total + leg.stopCount, 0);
}

export function offerCheckedBaggageKg(offer: Offer): number {
  return Math.max(
    0,
    ...offer.baggage
      .filter((allowance) => allowance.type === "checked" && allowance.included)
      .map((allowance) => allowance.weightKg ?? 0),
  );
}

export function baggageLabel(offer:Offer):string {
  const kg = offerCheckedBaggageKg(offer);
  if (kg) return `含 ${kg}kg 托运行李`;
  const checked = offer.baggage.find(item => item.type === "checked");
  return checked ? checked.included ? "含托运，额度待核" : "不含免费托运" : "托运行李待核验";
}

export function offerFlexibility(offer: Offer): number {
  return Number(offer.refundable === true) * 2 + Number(offer.changeable === true);
}

export function money(offer: Offer): string {
  const value = offer.totalPriceCny ?? offer.totalPrice;
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: value.currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value.amountMinor / 100);
}

export function offerPriceLabel(offer: Offer): string {
  if (offer.connectorId.startsWith("ordinary-")) return "查舱含税报价";
  if (offer.priceVerificationStatus === "detail_verified") return "二次核验报价";
  if (offer.priceVerificationStatus === "provider_response_verified") return "来源接口核验价";
  if (offer.priceVerificationStatus === "listed_only") return "抓取时来源展示价";
  return "核验状态未确认";
}

export function priceSortValue(offer: Offer): number {
  return (offer.totalPriceCny ?? offer.totalPrice).amountMinor;
}

export function compareEqualDisplayedPrice(left: Offer, right: Offer): number {
  const verificationRank = (offer: Offer) => ({
    detail_verified: 3,
    provider_response_verified: 2,
    listed_only: 1,
    unverified: 0,
  })[offer.priceVerificationStatus ?? "unverified"];
  const handoffRank = (offer: Offer) =>
    Number(offer.seller.handoffPrecision === "exact_offer") * 2 +
    Number(Boolean(offer.seller.deepLink));
  return Number(right.comparable) - Number(left.comparable) ||
    verificationRank(right) - verificationRank(left) ||
    handoffRank(right) - handoffRank(left) ||
    offerJourneyMinutes(left) - offerJourneyMinutes(right) ||
    offerStops(left) - offerStops(right);
}

export function handoffSourceName(offer: Offer): string {
  if (offer.connectorId === "serpapi-google-flights") return "Google Flights";
  if (offer.connectorId === "flightapi-skyscanner") return "Skyscanner";
  return offer.seller.name;
}

export function time(value: string): string {
  return value.slice(11, 16);
}

export function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours}小时${rest ? `${rest}分` : ""}`;
}

export function dayOffset(departureAt: string, arrivalAt: string): string {
  const ordinal = (value: string) => {
    const [year, month, day] = value.slice(0, 10).split("-").map(Number);
    return Date.UTC(year!, month! - 1, day!) / 86_400_000;
  };
  const difference = ordinal(arrivalAt) - ordinal(departureAt);
  return difference === 0 ? "" : difference > 0 ? `+${difference}` : String(difference);
}

export function reportNote(note: string): string {
  if (note.startsWith("BROWSER_COVERAGE:")) {
    const [, direction, status, pages, reason] = note.split(":");
    const scope = status === "partial" ? "未读完结果" : "尚未确认全部产品覆盖";
    const detail = reason?.includes("CITY_SCOPE_POST_FILTER") ? "，按城市查询后匹配指定机场" :
      reason?.includes("SEARCH_BUDGET_REACHED") ? "，已达到本轮采集上限" : "";
    return `${direction === "inbound" ? "返程" : "去程"}已读取 ${pages} 页，${scope}${detail}`;
  }
  if (note === "COMPANION_RETRY_AVAILABLE") return "本次结果未完整返回，可单独重试此来源";
  if (note.startsWith("FLEXIBLE_DATE_THREE_POINT_PROBE:")) {
    return `三点日期探测：${note.split(":").slice(1).join(":")}`;
  }
  if (note.startsWith("FLEXIBLE_DATE_PROBE_UNSUPPORTED:")) {
    return "该来源仅查询基准日，未参与 ±3 天探测";
  }
  if (note.startsWith("PARTIAL_DATE_PROBE_FAILURE:")) {
    return `部分日期探测失败：${note.split(":").at(-1)}`;
  }
  if (note.startsWith("CACHE_HIT:")) {
    return `使用已标记的新鲜缓存：${note.split(":").at(-1)}`;
  }
  if (note.startsWith("CACHE_STALE_FALLBACK:")) {
    return `实时来源失败，降级使用旧缓存：${note.split(":").at(-1)}`;
  }
  if (note.startsWith("RETRY_ATTEMPTS:")) {
    return `瞬时错误重试：${note.split(":").at(-1)} 次`;
  }
  if (note.startsWith("NEARBY_ORIGIN_EXPANDED:")) {
    return `已展开出发机场：${note.split(":").at(-1)}`;
  }
  if (note.startsWith("NEARBY_ORIGIN_PROVIDER_EXPANSION:")) {
    return `已请求来源展开 ${note.split(":").at(-1)} 附近的出发机场`;
  }
  if (note.startsWith("NEARBY_ORIGIN_NO_CONFIGURED_ALTERNATIVES:")) {
    return `该来源没有 ${note.split(":").at(-1)} 的已配置附近出发机场`;
  }
  if (note.startsWith("BROWSER_DIAGNOSTIC:")) {
    return `页面诊断码：${note.slice("BROWSER_DIAGNOSTIC:".length)}`;
  }
  if (note.startsWith("UNSUPPORTED_QUERY:")) {
    const reason = note.split(":").at(-1) ?? "UNKNOWN";
    const labels: Record<string, string> = {
      TRIP_TYPE_UNSUPPORTED: "不支持当前行程类型",
      MARKET_UNSUPPORTED: "不覆盖当前国内/国际市场",
      LOCATION_KIND_UNSUPPORTED: "不支持当前地点类型",
      CABIN_UNSUPPORTED: "不支持当前舱位",
      PASSENGER_COUNT_UNSUPPORTED: "超出支持的乘客人数",
    };
    return labels[reason] ?? `不适用当前条件：${reason}`;
  }
  if (note.startsWith("CITY_AIRPORT_EXPANSION:")) {
    return `已在搜索规划中展开 ${note.split(":").at(-1)} 个机场组合`;
  }
  if (note.endsWith("_ROUND_TRIP_SPLIT_TICKET")) {
    return "去程与返程分别实时检索，按两张单程票组合";
  }
  if (note.endsWith("_EDGE_COMPANION_SESSION")) {
    return "由本机 Edge 会话采集，完整性与费用证据单独披露";
  }
  return note;
}

export function connectorStateLabel(state: SearchResponse["connectorReports"][number]["state"]): string {
  return ({
    pending: "等待中",
    searching: "检索中",
    success: "成功",
    empty: "无结果",
    timeout: "超时",
    rate_limited: "限流",
    auth_error: "凭据异常",
    login_required: "需登录",
    captcha_required: "需验证",
    page_changed: "页面变化",
    provider_error: "来源异常",
    invalid_response: "响应异常",
    unavailable: "不可用",
    unsupported_query: "不适用本次查询",
  } as const)[state];
}

export function offerFingerprint(offer: Offer): string {
  return offer.segments.map((segment) => [
    segment.marketingCarrier,
    segment.flightNumber,
    segment.origin.code,
    segment.destination.code,
    segment.departureAt,
  ].join("|"))
    .join("::");
}
