import { GlassLink, PanelButton } from "./glass-control";
import { ArrowLeft, ArrowRight, ExternalLink, Info, Luggage, Plane, ShieldCheck, Star } from "lucide-react";
import { AirportLabel, AirportRoute, cabinLabels, baggageLabel, money, offerPriceLabel, handoffSourceName, time, duration, dayOffset } from "@/src/flight-presentation";
import type { FlightWorkspace } from "./use-flight-workspace";

export function QuoteDetails({
  activeView, setActiveView, result, selectedOffer, saveOffer,
}: FlightWorkspace["detail"]) {
  return (<>
    {activeView === "detail" && !selectedOffer && (
      <section className="empty-state">
        <p role="status">该报价已过期或变更，请返回结果重新查看。</p>
        <PanelButton onClick={() => setActiveView("results")}>返回结果</PanelButton>
      </section>
    )}
    {activeView === "detail" && selectedOffer && result && (
      <section className="quote-detail" aria-labelledby="quote-detail-title">
        <div className="quote-detail-header">
          <PanelButton className="back-button" onClick={() => setActiveView("results")}><ArrowLeft size={17} />返回结果</PanelButton>
          <div>
            <div className="eyebrow"><ShieldCheck size={14} /> 报价详情</div>
            <h1 id="quote-detail-title"><AirportRoute origin={selectedOffer.legs[0]?.origin} destination={selectedOffer.legs[0]?.destination} /></h1>
            <p>{selectedOffer.seller.name} · {offerPriceLabel(selectedOffer)} · 核验于 {new Date(selectedOffer.fetchedAt).toLocaleString("zh-CN")}</p>
          </div>
          <div className="quote-total"><span>{offerPriceLabel(selectedOffer)}</span><strong>{money(selectedOffer)}</strong><small>{selectedOffer.purchaseMode === "split_ticket" ? "两张单程票合计" : selectedOffer.priceVerificationStatus === "listed_only" ? "税费、机建燃油待核验" : "购买前再次核验"}</small></div>
        </div>

        <div className="quote-detail-grid">
          <div className="quote-main">
            <section className="detail-band dark-band">
              <div className="detail-band-title"><Plane size={18} /><h2>完整行程</h2></div>
              {selectedOffer.legs.map((leg, legIndex) => (
                <div className="detail-leg" key={leg.id}>
                  <span>{selectedOffer.legs.length === 1 ? "单程" : legIndex === 0 ? "去程" : "返程"}</span>
                  <strong><span>{time(leg.departureAt)}</span><AirportLabel airport={leg.origin} className="detail-airport" /></strong>
                  <i />
                  <em>{duration(leg.durationMinutes)} · {leg.stopCount ? `${leg.stopCount} 次中转` : "直飞"}</em>
                  <strong><span>{time(leg.arrivalAt)}{dayOffset(leg.departureAt, leg.arrivalAt) && <sup>{dayOffset(leg.departureAt, leg.arrivalAt)}</sup>}</span><AirportLabel airport={leg.destination} className="detail-airport" /></strong>
                </div>
              ))}
              <div className="segment-list">
                {selectedOffer.segments.map((segment) => (
                  <div key={segment.id}>
                    <b>{segment.marketingCarrier} {segment.flightNumber}</b>
                    <span className="segment-airports">
                      <AirportLabel airport={segment.origin} className="inline-airport" />
                      <time>{time(segment.departureAt)}</time>
                      <ArrowRight size={13} aria-hidden="true" />
                      <AirportLabel airport={segment.destination} className="inline-airport" />
                      <time>{time(segment.arrivalAt)}</time>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="detail-band">
              <div className="detail-band-title"><Luggage size={18} /><h2>行李与退改</h2></div>
              <div className="rule-grid">
                <div><span>托运行李</span><b>{baggageLabel(selectedOffer)}</b></div>
                <div><span>退票</span><b>{selectedOffer.refundable === true ? "可退" : selectedOffer.refundable === false ? "不可退" : "待核验"}</b></div>
                <div><span>改签</span><b>{selectedOffer.changeable === true ? "可改" : selectedOffer.changeable === false ? "不可改" : "待核验"}</b></div>
                <div><span>票价品牌</span><b>{selectedOffer.fareBrand ?? cabinLabels[result.intent.cabin]}</b></div>
              </div>
              {selectedOffer.baggage.length > 0 && <div className="baggage-list">{selectedOffer.baggage.map((item, index) => <span key={`${item.type}-${index}`}>{item.type === "checked" ? "托运" : "随身"} · {item.included ? "已包含" : "需另购"}{item.weightKg ? ` · ${item.weightKg}kg` : ""}</span>)}</div>}
            </section>

            <section className="detail-band parchment-band">
              <div className="detail-band-title"><Info size={18} /><h2>证据与边界</h2></div>
              {selectedOffer.seller.handoffPrecision === "search_results" && <p className="handoff-warning">此链接返回带本次条件的 {handoffSourceName(selectedOffer)} 结果页，不是该售卖方的精确报价落点；请重新选择相同行程并核验最终价格。</p>}
              {selectedOffer.priceVerificationStatus === "listed_only" && <p className="handoff-warning">当前金额仅是来源展示价，不代表含税最终支付价；税费、机建燃油和附加服务尚未完整核验。</p>}
              {selectedOffer.purchaseMode === "split_ticket" && <p className="handoff-warning">该方案需要分别购买去程和返程。两单库存、行李与退改规则独立变化，任一单失败不会自动保护另一单。</p>}
              <p>请在来源平台再次核验库存和最终支付页。航探不售票、不代收款。</p>
            </section>
          </div>

          <aside className="quote-evidence">
            <span>价格构成</span>
            <h2>{money(selectedOffer)}</h2>
            <div className="component-list">
              {selectedOffer.priceComponents.map((component) => <div key={`${component.kind}-${component.label}`}><span>{component.label}</span><b>{new Intl.NumberFormat("zh-CN", { style: "currency", currency: component.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(component.amountMinor / 100)}</b></div>)}
            </div>
            {selectedOffer.exchangeRate && <p>1 {selectedOffer.exchangeRate.baseCurrency} = {selectedOffer.exchangeRate.rate} {selectedOffer.exchangeRate.quoteCurrency}<small>{selectedOffer.exchangeRate.source} · {new Date(selectedOffer.exchangeRate.quotedAt).toLocaleString("zh-CN")}</small></p>}
            <div className="evidence-source"><ShieldCheck size={16} /><div><b>{selectedOffer.seller.name}</b><small>{offerPriceLabel(selectedOffer)}</small></div></div>
            {selectedOffer.seller.deepLink && selectedOffer.purchaseMode !== "split_ticket" && <GlassLink className="primary-button" href={selectedOffer.seller.deepLink} target="_blank" rel="noopener noreferrer">去 {handoffSourceName(selectedOffer)} 核验 <ExternalLink size={15} /></GlassLink>}
            <PanelButton onClick={() => saveOffer(selectedOffer)}><Star size={15} />收藏机票</PanelButton>
          </aside>
        </div>
      </section>
    )}
  </>);
}
