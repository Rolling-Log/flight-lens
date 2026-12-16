"use client";

import type { IntentParseResponse, Offer, SearchIntent, SearchResponse, CompanionPlatform, ConnectorReport } from "@flight-lens/contracts";
import { useFareBoard } from "@/app/ordinary/trial";
import { directFields, cabinOffers, directReports } from "./ordinary-results";
import { summarizeSearch } from "@flight-lens/domain";
import { searchIntentSchema, searchMarket } from "@flight-lens/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchWithEdgeCompanion, type CompanionConnection } from "@/src/edge-companion";
import { emptySearchMessage, finishUnfinishedSources, mergeSearchResults, replaceSourceReports } from "@/src/search-results";
import { resultSourceStatus } from "@/src/result-source-status";
import { isOfferVisible } from "@/src/offer-visibility";
import { toast } from "@/components/liquid-glass/glass-toast";
import { accountFetch } from "@/src/account-api";
import { Mode, WorkspaceView, SortKey, BusyState, SearchProgressState, StopsFilter, ConnectorMeta, shortlistStorageKey, edgeCompanionSources, apiBase, plannedProgressSources, dateFromToday, initialIntent, intentFromDraft, apiRequest, offerJourneyMinutes, offerStops, offerCheckedBaggageKg, offerFlexibility, priceSortValue, compareEqualDisplayedPrice, offerFingerprint } from "@/src/flight-presentation";

export function useFlightWorkspace() {
  const [activeView, setActiveView] = useState<WorkspaceView>("search");
  const [showSearch, setShowSearch] = useState(false);
  const [mode, setMode] = useState<Mode>("agent");
  const [query, setQuery] = useState(
    () => `${dateFromToday(30)} 上海去东京，${dateFromToday(35)} 返回，1 位成人，经济舱，预算 3000 元，不坐红眼航班。`,
  );
  const [intent, setIntent] = useState<SearchIntent>(() => initialIntent());
  const [parseResult, setParseResult] = useState<IntentParseResponse | null>(null);
  const [baseResult, setResult] = useState<SearchResponse | null>(null);
  const fares = useFareBoard();
  const [directTab, setDirectTab] = useState<"direct" | "all">("direct");
  const { board, groups, fields, started, busy: pricing } = fares;
  const result = useMemo(() => {
    if (!baseResult || !started || !directFields(baseResult.intent)) return baseResult;
    const quotes = cabinOffers(groups, fields, started);
    const sources = directReports(board, groups, started, pricing, board.asOf ?? started);
    return {
      ...summarizeSearch(baseResult.intent, [...baseResult.offers, ...quotes],
        [...baseResult.connectorReports, ...sources], baseResult.marketPriceInsights, baseResult.requestId),
      audit: baseResult.audit,
    };
  }, [baseResult, groups, fields, started, board, pricing]);
  const [sort, setSort] = useState<SortKey>("recommended");
  const [priceDirection, setPriceDirection] = useState<"asc" | "desc">("asc");
  const [airlineFilter, setAirlineFilter] = useState("all");
  const [aircraftFilter, setAircraftFilter] = useState("all");
  const [departureAirportFilter, setDepartureAirportFilter] = useState("all");
  const [arrivalAirportFilter, setArrivalAirportFilter] = useState("all");
  const [stopsFilter, setStopsFilter] = useState<StopsFilter>("all");
  const [connectorMeta, setConnectorMeta] = useState<ConnectorMeta[]>([]);
  const [busy, setBusy] = useState<BusyState>("idle");
  const [searchProgress, setSearchProgress] = useState<SearchProgressState>({ percent: 0, label: "准备检索" });
  const searchGeneration = useRef(0);
  const [companionConnection, setCompanionConnection] = useState<CompanionConnection>({ state: "idle" });
  useEffect(() => () => { searchGeneration.current += 1; }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedOffer = result?.offers.find(offer => offer.id === selectedId && isOfferVisible(offer)) ?? null;
  const [showCoverage, setShowCoverage] = useState(false);
  const [shortlist, setShortlist] = useState<Offer[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const stored = JSON.parse(localStorage.getItem(shortlistStorageKey) ?? "[]") as unknown;
      return Array.isArray(stored) ? stored as Offer[] : [];
    } catch {
      localStorage.removeItem(shortlistStorageKey);
      return [];
    }
  });
  const [showShortlist, setShowShortlist] = useState(false);
  const [error, setError] = useState("");
  const [locationValidity, setLocationValidity] = useState({ origin: true, destination: true });
  const coverageTriggerRef = useRef<HTMLElement | null>(null);
  const shortlistTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${apiBase()}/v1/meta/connectors`, { signal: controller.signal })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("metadata unavailable")))
      .then((payload: { connectors?: ConnectorMeta[] }) => setConnectorMeta(payload.connectors ?? []))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  function openCoverage(trigger: HTMLElement) {
    coverageTriggerRef.current = trigger;
    setShowShortlist(false);
    setShowCoverage(true);
  }

  function updateShortlist(next: Offer[]) {
    setShortlist(next);
    localStorage.setItem(shortlistStorageKey, JSON.stringify(next));
  }

  function toggleShortlist(offer: Offer) {
    const exists = shortlist.some((candidate) => candidate.id === offer.id);
    toast(exists ? "已移出心选" : "已加入心选");
    updateShortlist(exists
      ? shortlist.filter((candidate) => candidate.id !== offer.id)
      : [...shortlist, offer]);
  }

  function openShortlist() {
    setShowCoverage(false);
    setShowShortlist(true);
  }


  const effectiveSort: SortKey =
    (sort === "baggage" && !result?.bestBaggageOfferId) ||
    (sort === "flexibility" && !result?.mostFlexibleOfferId)
      ? "recommended"
      : sort;

  const orderedOffers = useMemo(() => {
    if (!result) return [];
    const offers = result.offers.filter((offer) =>
      isOfferVisible(offer) &&
      (airlineFilter === "all" || offer.segments.some((segment) => segment.marketingCarrier === airlineFilter)) &&
      (aircraftFilter === "all" || offer.segments.some((segment) => segment.aircraftCode === aircraftFilter)) &&
      (departureAirportFilter === "all" || offer.legs[0]?.origin.code === departureAirportFilter) &&
      (arrivalAirportFilter === "all" || offer.legs[0]?.destination.code === arrivalAirportFilter) &&
      (stopsFilter === "all" ||
        (stopsFilter === "direct" ? offerStops(offer) === 0 : offerStops(offer) <= offer.legs.length)),
    );
    if (effectiveSort === "price") {
      return offers.sort((left, right) => {
        const direction = priceDirection === "asc" ? 1 : -1;
        return direction * (priceSortValue(left) - priceSortValue(right)) ||
          compareEqualDisplayedPrice(left, right);
      });
    }
    if (effectiveSort === "duration") {
      return offers.sort(
        (left, right) =>
          offerJourneyMinutes(left) - offerJourneyMinutes(right) ||
          priceSortValue(left) - priceSortValue(right),
      );
    }
    if (effectiveSort === "stops") {
      return offers.sort(
        (left, right) =>
          offerStops(left) - offerStops(right) ||
          offerJourneyMinutes(left) - offerJourneyMinutes(right) ||
          priceSortValue(left) - priceSortValue(right),
      );
    }
    if (effectiveSort === "baggage") {
      return offers.sort(
        (left, right) =>
          offerCheckedBaggageKg(right) - offerCheckedBaggageKg(left) ||
          priceSortValue(left) - priceSortValue(right),
      );
    }
    if (effectiveSort === "flexibility") {
      return offers.sort(
        (left, right) =>
          offerFlexibility(right) - offerFlexibility(left) ||
          priceSortValue(left) - priceSortValue(right),
      );
    }
    return offers.sort((left, right) => {
      if (left.id === result.recommendedOfferId) return -1;
      if (right.id === result.recommendedOfferId) return 1;
      return priceSortValue(left) - priceSortValue(right);
    });
  }, [aircraftFilter, airlineFilter, arrivalAirportFilter, departureAirportFilter, effectiveSort, priceDirection, result, stopsFilter]);

  const airlines = useMemo(() => {
    if (!result) return [];
    return [...new Set(result.offers.flatMap((offer) =>
      offer.segments.map((segment) => segment.marketingCarrier),
    ))].sort();
  }, [result]);

  const aircraftTypes = useMemo(() => {
    if (!result) return [];
    return [...new Set(result.offers.flatMap((offer) => offer.segments.map((segment) => segment.aircraftCode).filter(Boolean) as string[]))].sort();
  }, [result]);

  const departureAirports = useMemo(() => {
    if (!result) return [];
    return [...new Set(result.offers.map((offer) => offer.legs[0]?.origin.code).filter(Boolean) as string[])].sort();
  }, [result]);

  const arrivalAirports = useMemo(() => {
    if (!result) return [];
    return [...new Set(result.offers.map((offer) => offer.legs[0]?.destination.code).filter(Boolean) as string[])].sort();
  }, [result]);

  const groupedOffers = useMemo(() => {
    const groups = new Map<string, Offer[]>();
    for (const offer of orderedOffers) {
      const fingerprint = offerFingerprint(offer);
      const group = groups.get(fingerprint) ?? [];
      group.push(offer);
      groups.set(fingerprint, group);
    }
    return [...groups.entries()].map(([fingerprint, offers]) => ({ fingerprint, offers }));
  }, [orderedOffers]);

  function updateIntent(patch: Partial<SearchIntent>) {
    setError("");
    setIntent((current) => ({ ...current, ...patch }));
  }

  function updateDepartureTime(
    field: "earliest" | "latest",
    value: string,
  ) {
    const next = { ...intent.departureTime };
    if (value) next[field] = value;
    else delete next[field];
    updateIntent({
      departureTime: Object.keys(next).length ? next : undefined,
    });
  }

  function changeQuery(value: string) {
    searchGeneration.current += 1;
    setBusy("idle");
    fares.change({});
    setQuery(value);
    setParseResult(null);
    setResult(null);
    setAirlineFilter("all");
    setAircraftFilter("all");
    setDepartureAirportFilter("all");
    setArrivalAirportFilter("all");
    setStopsFilter("all");
    setError("");
    setActiveView("search");
  }

  async function parseQuery(): Promise<SearchIntent | null> {
    if (query.trim().length < 3) {
      setError("先告诉我你想去哪里，以及大概什么时候出发。");
      return null;
    }
    setBusy("parsing");
    setError("");
    try {
      const parsed = await apiRequest<IntentParseResponse>("/v1/intents/parse", {
        text: query.trim(),
      });
      setParseResult(parsed);
      setIntent((current) => parsed.intent ?? intentFromDraft(parsed.draft, current));
      if (!parsed.ready || !parsed.intent) {
        setMode("form");
        setError(
          parsed.draft.pendingQuestions[0] ??
            "我已经提取了可确认的条件，请在精确筛选中补齐后再搜索。",
        );
        return null;
      }
      return parsed.intent;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "暂时无法解析需求。");
      return null;
    } finally {
      setBusy("idle");
    }
  }

  async function runSearch() {
    if (!locationValidity.origin || !locationValidity.destination) {
      setError("请从候选列表中选择有效的出发地和目的地。");
      return;
    }
    let searchIntent: SearchIntent | null;
    if (mode === "agent") {
      if (parseResult?.ready && parseResult.intent) {
        // Once parsing has populated the shared form, `intent` is the
        // authoritative SearchIntent. The user may have edited it before
        // switching back to the agent tab, so reusing parseResult.intent
        // would silently discard those edits.
        searchIntent = intent;
      } else {
        return Boolean(await parseQuery());
      }
    } else {
      searchIntent = intent;
    }
    const checked = searchIntentSchema.safeParse(searchIntent);
    if (!checked.success) {
      const messages: Record<string, string> = {
        departureDate: "请选择出发日期。",
        returnDate: "请选择晚于出发日期的返程日期。",
        departureTime: "最早起飞时间不能晚于最晚起飞时间。",
        redEyeWindow: "红眼时段的开始和结束时间不能相同。",
        destination: "出发地和目的地不能相同。",
        budget: "预算必须大于零。",
      };
      setError(messages[String(checked.error.issues[0].path[0])] ?? "请检查行程条件。");
      return false;
    }
    const generation = ++searchGeneration.current;
    setBusy("searching");
    setSearchProgress({ percent: 8, label: "正在规划适用来源" });
    setError("");
    setResult(null);
    const queryIntent = checked.data;
    setAirlineFilter("all");
    setAircraftFilter("all");
    setDepartureAirportFilter("all");
    setArrivalAirportFilter("all");
    setStopsFilter("all");
    let accumulated: SearchResponse | null = null;
    let presented = false;
    setSelectedId(null);
    const mappings: Promise<void>[] = [];
    const errors: string[] = [];
    const accept = (response: SearchResponse) => {
      if (generation !== searchGeneration.current) return;
      accumulated = mergeSearchResults(accumulated, response);
      setResult(accumulated);
      if (!presented) {
        setShowSearch(false);
        setActiveView("results");
        window.scrollTo({ top: 0 });
        presented = true;
      }
      setSearchProgress({ percent: 50, label: "结果陆续返回，正在补查其他来源" });
    };
    const statusResponse = (reports: ConnectorReport[]): SearchResponse => ({
      ...summarizeSearch(queryIntent, [], reports, [], crypto.randomUUID()),
      audit: { configured: false, persisted: false },
    });
    const failure = (cause: unknown) => { errors.push(cause instanceof Error ? cause.message : "部分来源请求失败。"); };
    const direct = directFields(queryIntent);
    setDirectTab(direct ? "direct" : "all");
    if (direct) {
      fares.begin(queryIntent, direct);
      setCompanionConnection({ state: "idle" });
      accept(statusResponse([]));
    } else {
      fares.change({});
      setSearchProgress({ percent: 15, label: "接口与浏览器正在并行搜索" });
    }
    // Start the cloud request before extension discovery or any page navigation.
    const cloud = apiRequest<SearchResponse>("/v1/searches", queryIntent).then(accept).catch((cause) => {
      if (!direct) failure(cause);
      const now = new Date().toISOString();
      accept(statusResponse([{ connectorId: "cloud-search", connectorName: "云端搜索服务", state: "unavailable",
        startedAt: now, finishedAt: now, durationMs: 0, offerCount: 0, retryable: true,
        errorCode: "CLOUD_SEARCH_REQUEST_FAILED", notes: ["云端请求未完成，其他来源仍可返回"],
      }]));
    });
    const browser = direct ? Promise.resolve() : searchWithEdgeCompanion(queryIntent, {
      onConnection: (connection) => { if (generation === searchGeneration.current) setCompanionConnection(connection); },
      onAvailable: () => {
        const now = new Date().toISOString();
        const platforms = searchMarket(queryIntent.origin, queryIntent.destination) === "domestic_cn"
          ? edgeCompanionSources : edgeCompanionSources.slice(0, 1);
        accept(statusResponse(platforms.map((source) => ({
          connectorId: source.id, connectorName: source.name, state: "searching", startedAt: now,
          finishedAt: now, durationMs: 0, offerCount: 0, retryable: false, notes: [],
        }))));
      },
      onResult: (companion) => {
        if (generation !== searchGeneration.current) return;
        mappings.push(apiRequest<SearchResponse>("/v1/searches/companion", { intent: queryIntent, companion }).then(accept).catch(failure));
      },
    }).catch(failure);
    await Promise.all([cloud, browser]);
    await Promise.all(mappings);
    if (generation !== searchGeneration.current) return;
    // An interrupted bridge or mapping request must not leave sources spinning forever.
    const latest = accumulated as SearchResponse | null;
    if (latest) setResult(finishUnfinishedSources(latest));
    if (errors.length) setError([...new Set(errors)].join("；"));
    setSearchProgress({ percent: 100, label: "本轮检索结束，未完成来源可单独重试" });
    setBusy("idle");
    return Boolean(latest);
  }

  async function retryCompanion(platform?: CompanionPlatform) {
    if (!baseResult || busy !== "idle") return;
    const generation = searchGeneration.current;
    const queryIntent = baseResult.intent;
    const sources = platform
      ? edgeCompanionSources.filter((source) => source.id === `${platform}-edge-companion`)
      : searchMarket(queryIntent.origin, queryIntent.destination) === "domestic_cn"
        ? edgeCompanionSources : edgeCompanionSources.slice(0, 1);
    const now = new Date().toISOString();
    const reports: ConnectorReport[] = sources.map((source) => ({
      connectorId: source.id, connectorName: source.name, state: "pending", startedAt: now,
      finishedAt: now, durationMs: 0, offerCount: 0, retryable: false, notes: [],
    }));
    let accumulated = replaceSourceReports(baseResult, reports);
    setResult(accumulated);
    setBusy("searching");
    setError("");
    setSearchProgress({ percent: 25, label: "正在继续该来源，其他报价已保留" });
    const mappings: Promise<void>[] = [];
    const errors: string[] = [];
    const failure = (cause: unknown) => { errors.push(cause instanceof Error ? cause.message : "补查失败，其他来源结果已保留。"); };
    await searchWithEdgeCompanion(queryIntent, {
      platform,
      onConnection: (connection) => { if (generation === searchGeneration.current) setCompanionConnection(connection); },
      onAvailable: () => {
        if (generation !== searchGeneration.current) return;
        accumulated = replaceSourceReports(accumulated, reports.map((report) => ({ ...report, state: "searching" })));
        setResult(accumulated);
      },
      onResult: (companion) => {
        if (generation !== searchGeneration.current) return;
        mappings.push(apiRequest<SearchResponse>("/v1/searches/companion", { intent: queryIntent, companion }).then((response) => {
          if (generation !== searchGeneration.current) return;
          accumulated = mergeSearchResults(accumulated, response);
          setResult(accumulated);
        }).catch(failure));
      },
    }).catch(failure);
    await Promise.all(mappings);
    if (generation !== searchGeneration.current) return;
    setResult(finishUnfinishedSources(accumulated));
    if (errors.length) setError([...new Set(errors)].join("；"));
    setSearchProgress({ percent: 100, label: "本轮补查结束，其他来源结果已保留" });
    setBusy("idle");
  }

  async function saveOffer(offer: Offer) {
    const response = await accountFetch("/v3/me/itineraries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `${offer.segments[0]?.marketingCarrier ?? "航班"} ${offer.segments[0]?.flightNumber ?? "方案"} · ${offer.seller.name}`,
        offer,
      }),
    });
    if (!response.ok) {
      setError(response.status === 401 ? "登录后可跨设备收藏方案。" : "收藏失败，请稍后重试。");
      return;
    }
    window.dispatchEvent(new Event("flight-lens-personal-data"));
    toast.success("已保存到账号");
  }

  const lowest = result?.offers.find((offer) => offer.id === result.lowestComparableOfferId) ?? null;
  const lowestSplit = result?.offers.find((offer) => offer.id === result.lowestSplitOfferId) ?? null;
  const recommended = result?.offers.find((offer) => offer.id === result.recommendedOfferId) ?? null;
  const excludedOfferCount =
    result?.offers.filter((offer) => !isOfferVisible(offer)).length ?? 0;
  const usesSkyscanner = result?.offers.some(
    (offer) => ["skyscanner-live-prices", "flightapi-skyscanner"].includes(offer.connectorId),
  ) ?? false;
  const sourceStatus = result
    ? resultSourceStatus(result.offers, result.connectorReports)
    : null;
  const emptyMessage = result ? emptySearchMessage(result, busy === "searching") : null;
  const progressSources = plannedProgressSources(intent, connectorMeta);
  const activeNavigation: "search" | "results" = activeView === "search" ? "search" : "results";



  function openQuoteDetail(offer: Offer) {
    setSelectedId(offer.id);
    setActiveView("detail");
    window.scrollTo({ top: 0 });
  }

  function openSearch() {
    setActiveView("search");
    setShowSearch(true);
  }
  return {
    planner: {
      activeView, showSearch, setShowSearch, mode, setMode, query, intent, parseResult, busy,
      searchProgress, error, setLocationValidity, updateIntent, updateDepartureTime,
      changeQuery, runSearch, progressSources,
    },
    results: {
      fares: baseResult && directFields(baseResult.intent) ? fares : undefined, directTab, setDirectTab,
      activeView, intent, result, setSort, priceDirection, setPriceDirection, airlineFilter, setAirlineFilter, aircraftFilter, setAircraftFilter,
      departureAirportFilter, setDepartureAirportFilter, arrivalAirportFilter, setArrivalAirportFilter,
      stopsFilter, setStopsFilter, busy, searchProgress, shortlist, error,
      openCoverage, toggleShortlist, effectiveSort, orderedOffers, airlines, aircraftTypes,
      departureAirports, arrivalAirports, groupedOffers, saveOffer, lowest, lowestSplit,
      recommended, excludedOfferCount, usesSkyscanner, sourceStatus, emptyMessage, openQuoteDetail,
    },
    detail: {
      activeView, setActiveView, result, selectedOffer, saveOffer,
    },
    basket: {
      activeView, result, shortlist, showShortlist, setShowShortlist, shortlistTriggerRef, toggleShortlist,
      openShortlist, openQuoteDetail,
    },
    sources: {
      result, busy, companionConnection, showCoverage, setShowCoverage, error, coverageTriggerRef,
      retryCompanion,
    },
    shell: {
      activeView, setActiveView, setShowSearch, result, openCoverage, activeNavigation,
      openSearch,
    },
  };
}

export type FlightWorkspace = ReturnType<typeof useFlightWorkspace>;
