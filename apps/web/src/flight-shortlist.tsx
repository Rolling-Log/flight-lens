import { isOfferVisible } from "./offer-visibility";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass";
import { GlassLink, PanelButton } from "./glass-control";
import { Heart, ShoppingBasket, Trash2 } from "lucide-react";
import { WorkspaceDialog, GlassDialogTitle, CloseButton } from "@/src/glass-dialog";
import { AirportRoute, offerJourneyMinutes, offerStops, baggageLabel, money, offerPriceLabel, duration } from "@/src/flight-presentation";
import type { FlightWorkspace } from "./use-flight-workspace";

export function FlightShortlist({
  activeView, result, shortlist, showShortlist, setShowShortlist, shortlistTriggerRef, toggleShortlist,
  openShortlist, openQuoteDetail,
}: FlightWorkspace["basket"]) {
  return (<>
    {result && activeView !== "search" && (
      <div className="relative">
        <GlassButton
          ref={shortlistTriggerRef}
          className="glass-tool" material="clear" icon={<ShoppingBasket />} iconPosition="start"
          onClick={openShortlist}
          aria-label={`打开心选，当前 ${shortlist.length} 个方案`}
        >
          心选
        </GlassButton>
        {shortlist.length > 0 && <GlassBadge className="pointer-events-none absolute -top-2 -right-2 bg-[#0a6cff]">{String(shortlist.length)}</GlassBadge>}
      </div>
    )}

    <WorkspaceDialog open={showShortlist} onClose={() => setShowShortlist(false)} triggerRef={shortlistTriggerRef}
      className="modal shortlist-modal">
          <CloseButton label="关闭心选" className="modal-close" />
          <div className="eyebrow"><ShoppingBasket size={14} /> 决策工作台</div>
          <GlassDialogTitle id="shortlist-title">心选方案</GlassDialogTitle>
          <p>把价格、时间、机场与行李放在一起比较，最后再决定去哪个来源核验。</p>
          {shortlist.length ? (
            <div className="shortlist-table">
              <div className="shortlist-table-heading" aria-hidden="true">
                <span>行程</span><span>时间与规则</span><span>来源</span><span>价格</span><span>操作</span>
              </div>
              {shortlist.map((offer) => {
                const firstLeg = offer.legs[0];
                const lastLeg = offer.legs.at(-1);
                const current = result?.offers.find(candidate => candidate.id === offer.id && isOfferVisible(candidate));
                return (
                  <article className="shortlist-row" key={offer.id}>
                    <div className="shortlist-route">
                      <AirportRoute origin={firstLeg?.origin} destination={firstLeg?.destination} className="shortlist-airport-route" />
                      <span>{offer.segments[0]?.marketingCarrier} {offer.segments[0]?.flightNumber}</span>
                      {offer.legs.length > 1 && <AirportRoute origin={lastLeg?.origin} destination={lastLeg?.destination} className="shortlist-return-route" />}
                    </div>
                    <div className="shortlist-rules">
                      <b>{duration(offerJourneyMinutes(offer))}</b>
                      <span>{offerStops(offer) ? `${offerStops(offer)} 次中转` : "直飞"} · {baggageLabel(offer)}</span>
                    </div>
                    <div className="shortlist-source"><b>{offer.seller.name}</b><span>{current ? offerPriceLabel(current) : "历史报价 · 请重查"}</span></div>
                    <div className="shortlist-price"><strong>{money(offer)}</strong><span>{offer.purchaseMode === "split_ticket" ? "分开购买" : "单票"}</span></div>
                    <div className="shortlist-actions">
                      {current && <PanelButton onClick={() => { setShowShortlist(false); openQuoteDetail(current); }}>详情</PanelButton>}
                      {current?.seller.deepLink && <GlassLink href={current.seller.deepLink} target="_blank" rel="noopener noreferrer">核验</GlassLink>}
                      <PanelButton className="size-10! p-0! text-red-800!" onClick={() => toggleShortlist(offer)} aria-label={`从心选移除 ${offer.segments[0]?.marketingCarrier ?? "航班"} ${offer.segments[0]?.flightNumber ?? "方案"}`}><Trash2 size={15} /></PanelButton>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="shortlist-empty"><Heart size={24} /><b>还没有心选方案</b><span>在结果卡片中点“加入心选”，适合比较的航班会留在这里。</span></div>
          )}
    </WorkspaceDialog>
  </>);
}
