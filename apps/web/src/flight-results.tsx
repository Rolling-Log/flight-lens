import { FareResults } from "@/app/ordinary/trial";
import { GlassLink, PanelButton } from "./glass-control";
import { GlassButton, GlassButtonGroup, GlassButtonGroupItem, GlassTabs } from "@/components/liquid-glass";
import { GlassMenu, GlassMenuContent, GlassMenuTrigger, GlassMenuRadioGroup, GlassMenuRadioItem } from "@/components/liquid-glass/glass-menu";
import { PanelSelect } from "./panel-select";
import Image from "next/image";
import { ArrowRight, ChevronDown, Heart, Radar, Star } from "lucide-react";
import { PriceTools } from "@/src/v2-panel";
import { SortKey, StopsFilter, airportPresentation, AirportLabel, AirportRoute, cabinLabels, apiBase, baggageLabel, money, offerPriceLabel, handoffSourceName, time, duration, dayOffset } from "@/src/flight-presentation";
import type { FlightWorkspace } from "./use-flight-workspace";

export function FlightResults({
  fares, directTab, setDirectTab, activeView, intent, result, setSort, priceDirection, setPriceDirection, airlineFilter, setAirlineFilter, aircraftFilter, setAircraftFilter,
  departureAirportFilter, setDepartureAirportFilter, arrivalAirportFilter, setArrivalAirportFilter,
  stopsFilter, setStopsFilter, busy, searchProgress, shortlist, error,
  openCoverage, toggleShortlist, effectiveSort, orderedOffers, airlines, aircraftTypes,
  departureAirports, arrivalAirports, groupedOffers, saveOffer, lowest, lowestSplit, recommended,
  excludedOfferCount, usesSkyscanner, sourceStatus, emptyMessage, openQuoteDetail,
}: FlightWorkspace["results"]) {
  const direct = fares && directTab === "direct";
  return (<>
    {activeView === "results" && (result || (error && busy === "idle")) && (
      <section className="results-section revealed" id="results" aria-live="polite">
        {!direct && busy === "searching" && <p role="status"><span className="spinner" /> {searchProgress.label}</p>}
        {!direct && result && error && <p className="field-error" role="alert">{error}</p>}
        <div className="section-heading">
          <div>
            <div className="eyebrow"><span /> 航班检索结果</div>
            <h2><AirportRoute origin={result?.intent.origin ?? intent.origin} destination={result?.intent.destination ?? intent.destination} /></h2>
            <p>{result?.intent.departureDate ?? intent.departureDate} · {result?.intent.adults ?? intent.adults} 位成人 · {cabinLabels[result?.intent.cabin ?? intent.cabin]}</p>
          </div>
          {result && (
            <>
              {fares && <GlassTabs<"direct" | "all"> aria-label="结果视图" value={directTab} onValueChange={setDirectTab}
                options={[{value:"direct",label:"直飞比价"},{value:"all",label:lowest ? "航班方案 · " + money(lowest) : "航班方案"}]} />}
              {!direct && <div className={`demo-badge ${sourceStatus?.productionStyle ? "production-badge" : ""}`}>
                {sourceStatus?.label}
              </div>}
              <div className="result-status-stack">
                <div data-liquid-root="result-price-status" className="result-status-root">
                  <PriceTools
                    apiBase={apiBase()}
                    intent={result.intent}
                    marketPriceInsights={result.marketPriceInsights}
                    priceJudgment={result.priceJudgment}
                  />
                </div>
                <div data-liquid-root="result-coverage-status" className="result-status-root">
                  <GlassButton
                    material="tinted" className="bg-[#e3eef6] text-slate-800 result-status-button glass-tool"
                    onClick={(event) => openCoverage(event.currentTarget)}
                    aria-label={`本次搜索覆盖：${result.disclosure.successfulSources}/${result.disclosure.plannedSources}，查看详情`}
                  >
                    <Radar size={17} />
                    <span><small>搜索覆盖</small><strong>{result.disclosure.successfulSources}/{result.disclosure.plannedSources}</strong></span>
                  </GlassButton>
                </div>
              </div>
            </>
          )}
        </div>

        {!result ? (
          <div className="empty-state">
            <b>当前没有可展示的实时结果</b>
            <p>{error}</p>
            <span>系统没有用预设价格填补数据缺口。</span>
          </div>
        ) : fares && direct ? <FareResults fares={fares} embedded /> : (
          <div className="result-layout">
            <div className="result-main">
              <div className="price-insight">
                <div>
                  <span>综合推荐</span>
                  <strong>{recommended ? money(recommended) : "暂无"}</strong>
                  <small>{recommended ? `来自 ${recommended.seller.name}` : "没有满足完整全价口径的推荐"}</small>
                </div>
                <div>
                  <span>最低可核验全价</span>
                  <strong>{lowest ? money(lowest) : "暂无"}</strong>
                  <small>{lowest ? `来自 ${lowest.seller.name}` : "成功来源中没有完整可比价格"}</small>
                </div>
                <div>
                  <span>最低分开购买价</span>
                  <strong>{lowestSplit ? money(lowestSplit) : "暂无"}</strong>
                  <small>{lowestSplit ? "两张单程票，库存与规则分别变化" : "本次没有分开购买方案"}</small>
                </div>
                <div className="summary-result-count">
                  共 {groupedOffers.length} 个航班 · {orderedOffers.length} 个平台报价
                  {excludedOfferCount > 0
                    ? ` · ${excludedOfferCount} 个不符合条件的报价已隐藏`
                    : ""}
                </div>
              </div>

              <div className="sort-tools">
                <GlassTabs<SortKey> size="lg" className="[&_[aria-checked=false]]:text-slate-600" aria-label="排序方式" value={effectiveSort === "price" ? null : effectiveSort}
                  onValueChange={setSort} options={[
                    {value:"recommended", label:"综合推荐"}, {value:"duration", label:"最短耗时"}, {value:"stops", label:"最少中转"},
                    ...(result.bestBaggageOfferId ? [{value:"baggage" as const,label:"最佳行李"}] : []),
                    ...(result.mostFlexibleOfferId ? [{value:"flexibility" as const,label:"最宽松退改"}] : []),
                  ]} />
                <GlassMenu tempo="quick">
                  <GlassMenuTrigger data-glass-fill="" className="glass-tool bg-white!" aria-label="价格排序">{effectiveSort === "price" ? (priceDirection === "asc" ? "价格升序":"价格降序") : "价格"} <ChevronDown /></GlassMenuTrigger>
                  <GlassMenuContent align="end">
                    <GlassMenuRadioGroup value={effectiveSort === "price" ? priceDirection : ""} onValueChange={value => {
                      setPriceDirection(value === "desc" ? "desc" : "asc"); setSort("price");
                    }}>
                      <GlassMenuRadioItem closeOnSelect value="asc">低到高</GlassMenuRadioItem>
                      <GlassMenuRadioItem closeOnSelect value="desc">高到低</GlassMenuRadioItem>
                    </GlassMenuRadioGroup>
                  </GlassMenuContent>
                </GlassMenu>
              </div>

              <aside className="result-filters" aria-label="筛选航班">
                <div><h3>筛选</h3><PanelButton size="sm" onClick={() => {
                  setAirlineFilter("all"); setAircraftFilter("all"); setDepartureAirportFilter("all");
                  setArrivalAirportFilter("all"); setStopsFilter("all");
                }}>重置筛选</PanelButton></div>
                {([
                  ["航司", airlines, airlineFilter, setAirlineFilter],
                  ["机型", aircraftTypes, aircraftFilter, setAircraftFilter],
                  ["起飞机场", departureAirports, departureAirportFilter, setDepartureAirportFilter],
                  ["降落机场", arrivalAirports, arrivalAirportFilter, setArrivalAirportFilter],
                ] as const).map(([label, values, selected, setValue]) =>
                  <PanelSelect key={label} label={label} value={selected} onValueChange={v => setValue(v ?? "all")}
                    options={[{value:"all",label:"全部"}, ...values.map(value => ({
                      value, label:label.endsWith("机场") ? airportPresentation({code:value}).name+" · "+value : value,
                    }))]} />)}
                <PanelSelect label="中转" value={stopsFilter} onValueChange={v => setStopsFilter(v as StopsFilter)}
                  options={[{value:"all", label:"全部"},{value:"direct", label:"仅直飞"},{value:"one_or_less", label:"最多一次"}]} />
              </aside>

              {usesSkyscanner && (
                <a
                  className="powered-by"
                  href="https://www.skyscanner.net"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Powered by Skyscanner"
                >
                  <Image
                    src="/skyscanner-powered-by.png"
                    width={150}
                    height={18}
                    alt="Powered by Skyscanner"
                  />
                </a>
              )}

              {groupedOffers.length === 0 ? (
                <div className="empty-state" data-testid="empty-search-results">
                  <b>{emptyMessage?.title}</b>
                  <p>{emptyMessage?.description}</p>
                </div>
              ) : (
                <div className="flight-list">
                  {groupedOffers.map((group) => {
                    const offer = group.offers[0]!;
                    const isShortlisted = shortlist.some((candidate) => candidate.id === offer.id);
                    const isLowest = offer.id === result.lowestComparableOfferId;
                    const isRecommended = offer.id === result.recommendedOfferId;
                    const distinctions = [
                      ...(isLowest ? ["最低可核验全价"] : []),
                      ...(isRecommended ? ["综合推荐"] : []),
                      ...(offer.id === result.lowestSplitOfferId ? ["最低分开购买价"] : []),
                      ...(offer.id === result.shortestOfferId ? ["最短耗时"] : []),
                      ...(offer.id === result.fewestStopsOfferId ? ["最少中转"] : []),
                      ...(offer.id === result.bestBaggageOfferId ? ["最佳行李"] : []),
                      ...(offer.id === result.mostFlexibleOfferId ? ["最宽松退改"] : []),
                    ];
                    return (
                      <article className="flight-card" key={group.fingerprint}>
                        <div className="flight-tag">
                          {distinctions.length
                            ? distinctions.join(" · ")
                            : offer.comparable
                              ? "可比报价"
                              : offer.purchaseMode === "split_ticket"
                                ? "分开购买方案 · 不参与单票最低价"
                              : offer.connectorId.startsWith("ordinary-") ? "查舱含税 · 应付待核" : "条件不完整"}
                        </div>
                        <div className="flight-primary">
                          <div className="journey-stack">
                            {offer.legs.map((leg, legIndex) => {
                              const legSegments = offer.segments.filter(
                                (segment) => segment.legIndex === legIndex,
                              );
                              const first = legSegments[0]!;
                              return (
                                <div className="leg-row" key={leg.id}>
                                  <span className="leg-label">
                                    {offer.legs.length === 1 ? "单程" : legIndex === 0 ? "去程" : "返程"}
                                  </span>
                                  <div className="airline">
                                    <span className="airline-logo">{first.marketingCarrier}</span>
                                    <div>
                                      <b>{first.marketingCarrier} {first.flightNumber}</b>
                                      <small>{leg.stopCount ? `${leg.stopCount} 次中转` : "直飞"} · {offer.fareBrand ?? cabinLabels[result.intent.cabin]}</small>
                                    </div>
                                  </div>
                                  <div className="time">
                                    <strong>{time(leg.departureAt)}</strong>
                                    <AirportLabel airport={leg.origin} className="compact-airport" />
                                  </div>
                                  <div className="route-line">
                                    <span>{duration(leg.durationMinutes)}</span>
                                    <i />
                                    <small>{leg.stopCount ? `${leg.stopCount} 次中转` : "直飞"}</small>
                                  </div>
                                  <div className="time">
                                    <strong>
                                      {time(leg.arrivalAt)}
                                      {dayOffset(leg.departureAt, leg.arrivalAt) && (
                                        <sup>{dayOffset(leg.departureAt, leg.arrivalAt)}</sup>
                                      )}
                                    </strong>
                                    <AirportLabel airport={leg.destination} className="compact-airport" />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <div className="price"><small>{offer.purchaseMode === "split_ticket" ? "分开购买合计" : offerPriceLabel(offer)}</small><strong>{money(offer)}</strong><span className="plain-price">{offer.purchaseMode === "split_ticket" ? "两张单程票，非平台往返价" : offer.priceVerificationStatus === "listed_only" ? "税费、机建燃油待核验" : offer.seller.handoffPrecision === "search_results" ? "需在来源页重新选择" : "购买前再次核验"}</span></div>
                        </div>
                        <div className="flight-meta">
                          <div className="flight-meta-facts">
                            <div>
                              <span className="bag">▣</span>
                              {baggageLabel(offer)}
                            </div>
                            <div>
                              退改：
                              {offer.refundable === true
                                ? "可退"
                                : offer.refundable === false
                                  ? "不可退"
                                  : "待核验"}
                              {" · "}
                              {offer.changeable === true
                                ? "可改"
                                : offer.changeable === false
                                  ? "不可改"
                                  : "待核验"}
                            </div>
                            <div className="source"><span>{offer.environment}</span><b>{offer.seller.name}</b><small>{new Date(offer.fetchedAt).toLocaleString("zh-CN")}</small></div>
                          </div>
                          <div className="flight-meta-actions">
                            {offer.seller.deepLink && offer.purchaseMode !== "split_ticket" && (
                              <GlassLink href={offer.seller.deepLink}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {offer.seller.handoffPrecision === "search_results"
                                  ? `去 ${handoffSourceName(offer)} 重新选择 ↗`
                                  : `去 ${offer.seller.name} 核验 ↗`}
                              </GlassLink>
                            )}
                            {offer.purchaseMode === "split_ticket" && offer.purchaseParts?.map((part) => (
                              <GlassLink key={part.legIndex} href={part.bookingUrl} target="_blank" rel="noopener noreferrer">
                                {part.label} {new Intl.NumberFormat("zh-CN", { style: "currency", currency: part.price.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(part.price.amountMinor / 100)} ↗
                              </GlassLink>
                            ))}
                            <PanelButton icon={<ArrowRight />} onClick={() => openQuoteDetail(offer)}>查看报价详情</PanelButton>
                            <GlassButtonGroup aria-label="管理报价" size="md" className="bg-neutral-900 text-white">
                              <GlassButtonGroupItem onClick={() => toggleShortlist(offer)} aria-pressed={isShortlisted}
                                reveal={isShortlisted ? "已加入心选":"加入心选"} title={isShortlisted ? "移出心选":"加入心选"}>
                                <Heart fill={isShortlisted ? "currentColor" : "none"} />
                              </GlassButtonGroupItem>
                              <GlassButtonGroupItem onClick={() => saveOffer(offer)} reveal="收藏机票"><Star /></GlassButtonGroupItem>
                            </GlassButtonGroup>
                          </div>
                        </div>
                        {group.offers.length > 1 && (
                          <div className="platform-quotes" aria-label="同航班平台报价">
                            {group.offers
                              .slice()
                              .sort((left, right) =>
                                (left.totalPriceCny ?? left.totalPrice).amountMinor -
                                (right.totalPriceCny ?? right.totalPrice).amountMinor,
                              )
                              .map((quote) => (
                                <div key={quote.id}>
                                  <span>{quote.seller.name}</span>
                                  <b>{money(quote)}</b>
                                  <small>{offerPriceLabel(quote)}</small>
                                  {quote.seller.deepLink && <GlassLink href={quote.seller.deepLink} target="_blank" rel="noopener noreferrer">核验 ↗</GlassLink>}
                                </div>
                              ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

          </div>
        )}
      </section>
    )}
  </>);
}
