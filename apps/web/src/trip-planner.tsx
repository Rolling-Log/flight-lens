import { FlightTime, TravelDate } from "./trip-pickers";
import { PanelButton, PanelInput, PassengerCount } from "./glass-control";
import { GlassDropdownMenu, GlassDropdownMenuTrigger, GlassDropdownMenuContent, GlassDropdownMenuItem } from "@/components/liquid-glass/glass-dropdown-menu";
import { GlassActionButton, GlassTabs } from "@/components/liquid-glass";
import { PanelSelect } from "./panel-select";
import type { SearchIntent } from "@flight-lens/contracts";
import { ArrowLeftRight, CalendarDays, ChevronDown, Plane, Sparkles, SlidersHorizontal } from "lucide-react";
import { type CSSProperties } from "react";
import { LocationCombobox } from "@/src/location-combobox";
import { Switch } from "@/components/liquid-glass/controls/Switch";
import { SearchWorkspace } from "@/src/search-workspace";
import { AirportRoute, cabinLabels, dateFromToday, initialIntent, offsetDate } from "@/src/flight-presentation";
import type { FlightWorkspace } from "./use-flight-workspace";

export function TripPlanner({
  activeView, showSearch, setShowSearch, mode, setMode, query, intent, parseResult, busy,
  searchProgress, error, setLocationValidity, updateIntent, updateDepartureTime,
  changeQuery, runSearch, progressSources,
}: FlightWorkspace["planner"]) {
  const today = dateFromToday(0);
  const firstReturn = offsetDate(intent.departureDate || today, 1);
  return (
    <SearchWorkspace open={activeView === "search" && showSearch} onClose={() => setShowSearch(false)}
      footer={
        <div className="search-footer">
          {error && <p className="field-error search-error" id="query-error" role="alert">{error}</p>}
          <GlassActionButton size="lg" material="tinted" className="bg-[#0a6cff] text-white"
            resetAfter={1000} resetKey={mode} disabled={busy !== "idle"} pendingLabel={busy === "parsing" ? "正在解析条件" : "正在核验来源"}
            successLabel="已完成" errorLabel="重新尝试"
            onAction={async () => { if (!await runSearch()) throw new Error("查询未完成"); }}>
            {mode === "agent" && parseResult?.ready ? "确认并检索" : "开始检索"}
          </GlassActionButton>
        </div>
      }
      tabs={<GlassTabs aria-label="搜索方式" value={mode} onValueChange={setMode}
          options={[{value:"agent",label:"对话找票",icon:<Sparkles />},{value:"form",label:"精确筛选",icon:<SlidersHorizontal />}]} />}>
      <div className="search-shell" id="search">
        {mode === "agent" ? (
          <div className="agent-panel" id="search-panel-agent" role="region" aria-label="对话找票">
            <label htmlFor="flight-query">描述你的行程</label>
            <textarea
              id="flight-query"
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
              aria-describedby={error ? "query-error" : undefined}
              disabled={busy !== "idle"}
            />
            <GlassDropdownMenu tempo="quick">
              <GlassDropdownMenuTrigger data-glass-tempo="quick" data-glass-fill="" className="glass-tool bg-white! h-12 px-6 text-[15px]">行程示例 <ChevronDown /></GlassDropdownMenuTrigger>
              <GlassDropdownMenuContent align="start">
              <GlassDropdownMenuItem disabled={busy !== "idle"} onSelect={() => {
                const departureDate = dateFromToday(7);
                changeQuery(`${departureDate} 西安飞深圳，单程，1 位成人，经济舱，直飞。`);
                updateIntent({ ...initialIntent(), origin:{kind:"airport",code:"XIY"}, destination:{kind:"airport",code:"SZX"},
                  tripType:"one_way", departureDate, returnDate:undefined, budget:undefined, departureTime:undefined,
                  directOnly:true, maxStops:0, avoidRedEye:false });
                setLocationValidity({origin:true,destination:true});
                setMode("form");
              }}>国内单程 · 西安到深圳</GlassDropdownMenuItem>
              <GlassDropdownMenuItem onSelect={() => changeQuery(`${dateFromToday(14)} 北京到成都，${dateFromToday(16)} 返回，1 位成人，预算 2500 元。`)}>周末往返</GlassDropdownMenuItem>
              <GlassDropdownMenuItem onSelect={() => changeQuery(`${dateFromToday(30)} 上海飞东京，${dateFromToday(35)} 返回，1 位成人，直飞，不坐红眼航班。`)}>国际直飞</GlassDropdownMenuItem>
              <GlassDropdownMenuItem onSelect={() => changeQuery(`${dateFromToday(21)} 广州飞新加坡，单程，1 位成人，允许中转 1 次。`)}>国际单程</GlassDropdownMenuItem>
              </GlassDropdownMenuContent>
            </GlassDropdownMenu>
            {parseResult?.ready && parseResult.intent && (
              <div className="intent-review agent-review" role="status">
                <b>请确认已解析条件</b>
                <span>
                  <AirportRoute origin={intent.origin} destination={intent.destination} className="intent-airport-route" />
                  {" · "}
                  {intent.departureDate}
                  {intent.returnDate ? ` 至 ${intent.returnDate}` : ""}
                  {" · "}
                  {intent.adults} 位成人 · {cabinLabels[intent.cabin]}
                </span>
                {parseResult.parser.kind !== "local_deterministic_zh" && (
                  <small>AI 结构化解析 · {parseResult.parser.model}</small>
                )}
                <PanelButton type="button" onClick={() => setMode("form")}>打开完整表单修改</PanelButton>
              </div>
            )}
          </div>
        ) : (
          <div className="form-panel" id="search-panel-form" role="region" aria-label="精确筛选">
            <section className="filter-section route-filter-section" aria-labelledby="route-filter-title">
              <div className="filter-section-heading">
                <h2 id="route-filter-title"><Plane size={16} />航线</h2>
                <GlassTabs aria-label="行程类型" value={intent.tripType}
                  options={[{ value: "one_way", label: "单程" }, {value: "round_trip", label: "往返"}]}
                  onValueChange={tripType => updateIntent({ tripType, returnDate: tripType === "round_trip" ? intent.returnDate ?? firstReturn : undefined })} />
              </div>
              <div className="route-grid">
                <LocationCombobox
                  key={`origin-${intent.origin.kind}-${intent.origin.code}`}
                  label="出发地"
                  value={intent.origin}
                  onValidityChange={(valid) => setLocationValidity((current) => ({ ...current, origin: valid }))}
                  onChange={(location) => updateIntent({ origin: { kind: location.kind, code: location.code, name: location.kind === "city" ? location.cityNameZh : location.airportNameZh } })}
                />
                <button type="button" className="field-icon swap-route"
                  aria-label="交换出发地和目的地"
                  onClick={() => updateIntent({ origin: intent.destination, destination: intent.origin })}><ArrowLeftRight /></button>
                <LocationCombobox
                  key={`destination-${intent.destination.kind}-${intent.destination.code}`}
                  label="目的地"
                  value={intent.destination}
                  onValidityChange={(valid) => setLocationValidity((current) => ({ ...current, destination: valid }))}
                  onChange={(location) => updateIntent({ destination: { kind: location.kind, code: location.code, name: location.kind === "city" ? location.cityNameZh : location.airportNameZh } })}
                />
              </div>
            </section>

            <section className="filter-section" aria-labelledby="schedule-filter-title">
              <div className="filter-section-heading"><h2 id="schedule-filter-title"><CalendarDays size={16} />日期与乘客</h2></div>
              <div className="schedule-grid">
                <TravelDate label="出发日期" value={intent.departureDate} min={today}
                  onChange={departureDate => updateIntent({ departureDate,
                    returnDate: intent.returnDate && intent.returnDate > departureDate ? intent.returnDate : undefined,
                  })} />
                <TravelDate label="返程日期" value={intent.returnDate ?? ""} min={firstReturn}
                  disabled={intent.tripType === "one_way"} onChange={returnDate => updateIntent({ returnDate })} />
                <PassengerCount value={intent.adults} onChange={adults => updateIntent({ adults })} />
                <PanelSelect label="舱位" value={intent.cabin} onValueChange={value => updateIntent({ cabin: value as SearchIntent["cabin"] })}
                  options={Object.entries(cabinLabels).map(([value,label]) => ({value,label}))} />
              </div>
            </section>

            <section className="filter-section" aria-labelledby="preference-filter-title">
              <div className="filter-section-heading"><h2 id="preference-filter-title"><SlidersHorizontal size={16} />价格与行程偏好</h2></div>
              <div className="preference-fields">
                <label>总预算（人民币）
                  <PanelInput
                    type="number"
                    min={1}
                    step={100}
                    value={intent.budget ? String(intent.budget.amountMinor / 100) : ""}
                    placeholder="不限"
                    onValueChange={(value) =>
                      updateIntent({
                        budget: value
                          ? {
                              amountMinor: Math.round(Number(value) * 100),
                              currency: "CNY",
                            }
                          : undefined,
                      })
                    }
                  />
                </label>
                <FlightTime label="最早起飞" optional value={intent.departureTime?.earliest ?? ""} onChange={value => updateDepartureTime("earliest", value)} />
                <FlightTime label="最晚起飞" optional initial="23:59" value={intent.departureTime?.latest ?? ""} onChange={value => updateDepartureTime("latest", value)} />
                <PanelSelect label="最多中转" value={String(intent.directOnly ? 0 : intent.maxStops)} disabled={intent.directOnly}
                  onValueChange={value => updateIntent({maxStops:Number(value)})}
                  options={["直飞","最多 1 次","最多 2 次"].map((label,i) => ({value:String(i),label}))} />
              </div>
              <div className="preference-grid">
                <PanelSelect label="最低托运行李额度" value={String(intent.minimumCheckedBaggageKg)}
                  onValueChange={value => updateIntent({minimumCheckedBaggageKg:Number(value)})}
                  options={[0,10,15,20,23,30,46].map(kg => ({ value:String(kg),label:kg ? "至少 "+kg+"kg" : "不限" }))} />
                <div className="preference-toggle"><Switch label="仅直飞" size="sm" labelSide="left" color="#226b97" checked={intent.directOnly} onChange={checked => updateIntent({ directOnly: checked, maxStops: checked ? 0 : 1 })} /></div>
                <div className="preference-toggle"><Switch label="拒绝红眼" size="sm" labelSide="left" color="#226b97" checked={intent.avoidRedEye} onChange={checked => updateIntent({ avoidRedEye: checked, redEyeWindow: intent.redEyeWindow ?? { start: "00:00", end: "06:00" } })} /></div>
                <div className="preference-toggle"><Switch label="出发地附近机场" size="sm" labelSide="left" color="#226b97" checked={intent.includeNearbyAirports} onChange={checked => updateIntent({ includeNearbyAirports: checked })} /></div>
                {intent.avoidRedEye && (
                  <div className="red-eye-window">
                    <span>红眼时段</span>
                    <div className="time-range">
                      <FlightTime compact label="红眼开始时间" value={intent.redEyeWindow?.start ?? "00:00"} onChange={(value) => updateIntent({ redEyeWindow: { start: value, end: intent.redEyeWindow?.end ?? "06:00" } })} />
                      <span>至</span>
                      <FlightTime compact label="红眼结束时间" value={intent.redEyeWindow?.end ?? "06:00"} onChange={(value) => updateIntent({ redEyeWindow: { start: intent.redEyeWindow?.start ?? "00:00", end: value } })} />
                    </div>
                  </div>
                )}
              </div>
            </section>
            {parseResult && (
              <div className="intent-review">
                <b>对话条件已回填</b>
                <span>
                  {parseResult.draft.assumptions.length} 项推断 · {parseResult.draft.pendingQuestions.length} 项待确认
                  {" · "}
                  {parseResult.parser.kind === "local_deterministic_zh" ? "本地解析" : "AI 解析"}
                </span>
              </div>
            )}
          </div>
        )}

        {busy === "searching" && (
          <div className="search-progress" role="status" aria-live="polite">
            <div className="search-progress-heading">
              <span><small>检索进度</small><strong>{searchProgress.label}</strong></span>
              <output aria-label={`检索进度 ${searchProgress.percent}%`}>{searchProgress.percent}%</output>
            </div>
            <div className="search-progress-track" role="progressbar" aria-label="航班来源检索进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={searchProgress.percent}>
              <i style={{ "--search-progress": searchProgress.percent / 100 } as CSSProperties} />
            </div>
            <div className="search-progress-note">本机来源与云端 API 分阶段核验，百分比表示当前工作流进度。</div>
            <div className="searching-sources">
              {progressSources.map((source) => (
                <span key={source.id}>
                  <i aria-hidden="true" />
                  <b>{source.name}</b>
                  <small>{source.access}</small>
                  <em>检索中</em>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </SearchWorkspace>
  );
}
