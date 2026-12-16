"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, ArrowRight, ArrowUpRight, Check, ChevronRight, Copy, Plane, Search } from "lucide-react";
import { matchingGroups } from "@/src/ordinary-results";
import { locationOptions, searchMarket, type SearchIntent } from "@flight-lens/contracts";
import { PanelSelect } from "@/src/panel-select";
import { TravelDate } from "@/src/trip-pickers";
import { SellerPanel, useSellerList, type SellerProps } from "./seller";
import { dateFromToday } from "@/src/flight-presentation";
import type { FollowMode, Offer, SearchEvent, Seller } from "../../../../packages/connectors/scripts/ordinary/retail";
import { clock, compareQuote, deadline, empty, expireItems, followPlan, interruptReview, keyOf, listedDifference, listingId, lowerMarket, money, recheckLimit, selectWinner, sellers, sources, update, type Group, type Selection } from "./board";
import s from "./trial.module.css";

const airports = locationOptions.filter(p => p.kind === "airport" && searchMarket(p,p) === "domestic_cn");
const options = airports.map(p => ({
  value: p.code, label: p.cityNameZh + " · " + p.airportNameZh!.replace(/(国际)?机场$/, "") + " " + p.code,
}));
const city = (code: string) => airports.find(a => a.code === code)!.cityNameZh;
const presets = [["XIY","SZX"], ["PEK","SHA"], ["CAN","URC"]];
const bagOptions = [0,10,15,20,30].map(kg => ({ value: String(kg), label: kg ? kg + " 公斤" : "无托运" }));
const initial = { from: "XIY", to: "SZX", bags:0 };
const scheduleAt = (at:number, callback:()=>void) => window.setTimeout(callback,Math.max(0,at-Date.now()));

function Product({ offer }: { offer: Offer }) {
  const { fare, taxes, fuel, subtotal, seats, cabin, label, baggage, conditions, refund } = offer;
  const terms = [label !== "经济舱产品" ? label : "", ...conditions].filter(Boolean);
  return <div className={s.product}>
    <div className={s.priceLine}><strong>{money(subtotal)}</strong>
      <span>票价 {money(fare)} ＋ {fuel === undefined ? "税费 " : "税 "} {money(taxes)}
        {fuel !== undefined && <> ＋ 燃油 {money(fuel)}</>}</span></div>
    <p>{offer.brand && <>{offer.brand} · </>}{cabin && <>{cabin} 舱 · </>}余 {seats} 座 · {baggage ? (fuel === undefined ? baggage : "托运 " + baggage) : "行李待核"}
      {refund && <> · {refund}</>}</p>
    {terms.length > 0 && <p className={s.notice}>{[...new Set(terms)].join(" · ")}</p>}
  </div>;
}

function Fare({ group, source, busy }: { group: Group; source: Seller; busy: boolean }) {
  const d = group.details?.[source];
  const difference = d && listedDifference(d,group.rows);
  const first = d?.offers[0];
  const comparison = d && compareQuote(d);
  return <section className={s.fare}>
    <div className={s.line}>
      <b>{source}{group.conflict && d?.arrival && <> · {d.arrivalDate} {d.arrival} 到达</>}</b>
      {d?.url && <a href={d.url} target="_blank" rel="noopener noreferrer">
        {source === "途牛" ? "到途牛重选航班" : "到飞常准选舱"} <ArrowUpRight /></a>}
    </div>
    {comparison && <p className={s.muted}>{comparison} · {clock(d!.recheck!.previousAt)} → {clock(d!.observedAt)}</p>}
    {!first ? <p className={s.muted}>{d?.error ?? (d?.needsBags?.length ? "尚无符合托运要求的报价" :
      d?.restricted.length ? "仅有条件报价" : busy ? "正在查舱…" : "未取得票种")}</p> :
      <>
        {difference && <p className={s.notice}>{difference}</p>}
        {d.startingFare && <p className={s.notice}>航班页起价 {money(d.startingFare)}，与查舱票面价不一致，暂不参与比较。</p>}
        {!group.conflict && !d.startingFare && !group.prices.some(p=>p.source===source) && <p className={s.notice}>超出预算，不参与排序</p>}
        <Product offer={first} />
        <div className={s.line}>
          {d.offers.length > 1 && <details><summary>另有 {d.offers.length - 1} 种报价</summary>
            {d.offers.slice(1).map((o,i) => <Product offer={o} key={i} />)}</details>}
          <small>{clock(d.observedAt)} 查舱</small>
        </div>
      </>}
    {!!d?.needsBags?.length && <details className={s.special}>
      <summary>托运不足或待核 · {money(d.needsBags[0].subtotal)} 起</summary>
      {d.needsBags.map((o,i) => <Product offer={o} key={i} />)}
    </details>}
    {!!d?.restricted.length && <details className={s.special}>
      <summary>另有 {d.restricted.length} 种条件价，{money(d.restricted[0].subtotal)} 起</summary>
      {d.restricted.map((o,i) => <Product offer={o} key={i} />)}
    </details>}
  </section>;
}

function FlightDetail({ group, busy, retry, fields, pending, setBoard }: SellerProps & { group: Group; busy: boolean; retry: () => void }) {
  const [copy, setCopy] = useState("");
  const { date,from,to,bags:requiredKg } = fields;
  const { flight, leads, market, timeConflicts } = group;
  const request = busy || !group.missing.length ? "" : JSON.stringify({
    from, to, date, intent:"leads", target:{flight:flight.flight,departure:flight.departure}, platforms:group.missing,
  });
  const [interrupted, setInterrupted] = useState("");
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    async function supplement() {
      const res = await fetch("/ordinary/search", { method:"POST", headers:{"Content-Type":"application/json"},
        body:request, signal:controller.signal });
      if (!res.ok) throw new Error();
      const reports: SearchEvent[] = await res.json();
      if (!controller.signal.aborted) setBoard(b => reports.reduce(update,b));
    }
    void supplement().catch(() => { if (!controller.signal.aborted) setInterrupted(request); });
    return () => controller.abort();
  }, [request, setBoard]);
  function copyFlight() {
    const route=date+" "+from+" → "+to;
    const text = route + " " + flight.flight + " " + flight.departure + " 经济舱 1 成人";
    navigator.clipboard.writeText(text).then(() => setCopy("已复制"), () => setCopy(text));
  }
  return <aside className={s.detail} aria-label="同航班报价">
    <div className={s.detailHeader}>
      <div className={s.line}><h2>{flight.flight} <span>{flight.departure} 出发</span></h2>
        <button type="button" onClick={copyFlight}>{copy === "已复制" ? <Check /> : <Copy />}{copy || "复制行程"}</button></div>
      <div className={s.line}><p>{group.conflict ? "到达时间不一致，暂不比价" : "订单应付未确认"}</p>
        <button type="button" disabled={busy} onClick={() => { setInterrupted(""); retry(); }}>重新查舱</button></div>
    </div>
    {sellers.map(source => (group.details?.[source] || (source==="途牛" ? group.canTn : group.canVf)) &&
      <Fare group={group} busy={busy} key={source} source={source} />)}
    {!busy && !group.conflict && <SellerPanel group={group} fields={fields} pending={pending} setBoard={setBoard} />}
    {market.length>0 && <section className={s.leads}>
      <h3>整单报价 <span>RouteAnyDay · 结算待核</span></h3>
      {market.map(r => {
        const m=r.market!;
        const changed = r.arrival!==flight.arrival || r.arrivalDate!==flight.arrivalDate;
        const bags=m.includedKg===undefined ? "托运待核" : m.includedKg ? "托运 "+m.includedKg+" 公斤" : "无免费托运";
        return <div key={listingId(r)} className={s.line}>
          <span>{m.seller==="Spring" || m.seller==="春航" ? "春秋航空" : m.seller || r.airline || "整单"}
            <small> · {bags} · {clock(m.observedAt)} 采集{changed && <> · {r.arrivalDate} {r.arrival} 到达</>}</small>
          </span>
          {m.url && !changed && !group.conflict && (m.includedKg??0)>=requiredKg ?
            <a href={m.url} target="_blank" rel="noopener noreferrer" aria-label={"通过 Google 航班查看 "+r.flight+" "+money(m.total)+" 的报价"}>
              {money(m.total)} · 查看报价 <ArrowUpRight /></a> : <b>{money(m.total)}
              {(m.includedKg??0)<requiredKg && <small> · 托运不足或待核</small>}</b>}
        </div>;
      })}
    </section>}
    {leads.length > 0 && <section className={s.leads}>
      <h3>其他平台标价 <span>税费口径待核</span></h3>
      {leads.map(r => <div key={listingId(r)} className={s.line}>
        <span>{r.source}{r.observedAt!==undefined && <small> · {clock(r.observedAt)} 收到</small>}
          {r.arrival && (r.arrival !== flight.arrival || (r.arrivalDate && r.arrivalDate !== flight.arrivalDate)) &&
          <small> · {r.arrivalDate} {r.arrival} 到达</small>}
          {r.baggage && <small> · {r.baggage}</small>}
          {r.cacheSeconds !== undefined && r.cacheSeconds > 0 && <small> · 缓存 {Math.ceil(r.cacheSeconds / 60)} 分钟</small>}</span>
        {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">{money(r.listed!)} <ArrowUpRight /></a> : <b>{money(r.listed!)}</b>}
      </div>)}
    </section>}
    {request && <p className={s.muted} role="status">
      {interrupted===request ? "同航班补查中断" : "正在补查 " + group.missing.join("、") + "…"}
    </p>}
    {!!timeConflicts.length && <details className={s.special}>
      <summary>到达时刻不一致 · {timeConflicts.length} 条标价</summary>
      {timeConflicts.map(r=><p key={listingId(r)}>{r.source} · {r.arrivalDate} {r.arrival} · {money(r.listed!)}</p>)}
    </details>}
  </aside>;
}

export function useFareBoard() {
  const [constraints, setConstraints] = useState<SearchIntent>();
  const [fields, setFields] = useState(() => ({ ...initial, date: dateFromToday(7) }));
  const [board, setBoard] = useState(empty);
  const [filter, setFilter] = useState("");
  const [started, setStarted] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [comparisons, setComparisons] = useState(0);
  const [reviewing,setReviewing] = useState<Selection>();
  const current = useRef<AbortController | null>(null);
  useSellerList(started, fields, setBoard);
  const pending=!!started && board.notes.Wego===undefined;
  const groups = useMemo(() => matchingGroups(board, fields.bags, constraints), [board,fields.bags,constraints]);
  const benchmark = recheckLimit(groups,board.asOf);
  const visible = filter ? groups.filter(g => g.flight.flight.includes(filter.toUpperCase().trim())) : groups;
  const selected = (board.selected && visible.find(g => g.key === keyOf(board.selected!))) ??
    (!busy ? visible.find(g => g.prices[0]?.checked) ?? visible[0] : undefined);
  const cheaper = lowerMarket(visible)[0];
  const upcoming = !reviewing ? followPlan(groups,board.queue,board.progress?.retryAt ?? started,
    comparisons>0,board.asOf ?? started) : undefined;
  const plan=upcoming && upcoming.retryAt<started+270000 ? upcoming : undefined;
  const retryAt = plan?.retryAt;
  const followFlight = plan?.target.flight;
  const followTime = plan?.target.departure;
  const mode = plan?.mode;
  const next = visible.find(g => !g.details && (g.canTn || g.canVf));
  const invalid = city(fields.from) === city(fields.to);
  const progress = Object.keys(board.notes).length;
  const until = deadline(board, fields.date, started);

  useEffect(() => () => current.current?.abort(), []);
  useEffect(() => {
    if (!started) return;
    const expire = () => {
      const now = Date.now();
      if (now < started + 300000) {
        setBoard(b => selectWinner(expireItems(b, fields.date, now),fields.bags));
        return;
      }
      current.current?.abort();
      setReviewing(undefined);
      setComparisons(0);
      setBusy(false);
      setStarted(0);
      setBoard(empty);
      setError("本次报价已过期，请重新查价。");
    };
    const timer = scheduleAt(until,expire);
    const resume = () => { if (Date.now() >= until) expire(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [started, until, fields.date, fields.bags]);

  function cancelQueued() {
    current.current?.abort();
    setBoard(b=>b.queue.length ? {...b,queue:[]} : b);
    setReviewing(undefined);
    setComparisons(0);
  }

  function change(patch: Partial<typeof fields>) {
    cancelQueued();
    setConstraints(undefined);
    setFields({ ...fields, ...patch });
    setFilter("");
    setBusy(false);
    setStarted(0);
    setBoard(empty);
    setError("");
  }

  const run = useCallback(async (target?: Selection, background?: FollowMode, queued=false, requestFields=fields) => {
    if (background && target) {
      setReviewing(target);
      if (!queued) setComparisons(n=>n-1);
    } else if (target) {
      current.current?.abort();
      setReviewing(undefined);
    } else cancelQueued();
    const controller = new AbortController();
    current.current = controller;
    const origin = target ? started : Date.now();
    if (!target) {
      setStarted(origin);
      setFilter("");
      setBoard(empty);
    } else if (!background) setBoard(b => update({...b,pinned:target}, { type:"checking", target, refreshLeads:true }));
    setError("");
    setBusy(!background);
    let complete = false;
    try {
      const res = await fetch("/ordinary/search", { method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...requestFields, target:background ? { ...target, mode:background, benchmark } : target }) });
      if (res.status === 429) return setError("查询频繁，请稍后重试。");
      if (res.status === 400) return setError("请检查机场、出发日期和起飞时间。");
      if (!res.ok || !res.body) throw new Error();
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (buffer + value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const event: SearchEvent = JSON.parse(line);
          if (controller.signal.aborted) return;
          if (event.type === "done") {
            complete = true;
            if (!target || background) {
              const asOf=Date.now();
              setBoard(b => selectWinner({...update(b,event),asOf}, requestFields.bags));
            } else setBoard(b => update(b,event));
          }
          else setBoard(b => {
            const fresh=update(b,event);
            return background && (event.type==="rechecking" || event.type==="checking") ? {...fresh,selected:b.selected} : fresh;
          });
        }
      }
      if (!complete) throw new Error();
      if (!controller.signal.aborted && !target) setComparisons(4);
    } catch {
      if (!controller.signal.aborted) setError("查询中断，已保留收到的报价。请重试。");
    } finally {
      if (!controller.signal.aborted) {
        setReviewing(undefined);
        setBusy(false);
        if (target && background && !complete) {
          const now=Date.now();
          setBoard(b=>interruptReview(b,target,background,now));
        }
      }
    }
  }, [fields,started,benchmark]);

  const queued=mode==="tuniu" && board.queue.some(({target})=>target.flight===followFlight && target.departure===followTime);
  useEffect(() => {
    if (busy || !started || !retryAt || !followFlight || !followTime || retryAt >= started + 270000) return;
    const controller = current.current;
    const timer = scheduleAt(retryAt + 350, () => {
      if (controller?.signal.aborted || Date.now() >= started + 300000) return;
      void run({flight:followFlight, departure:followTime},mode,queued);
    });
    return () => window.clearTimeout(timer);
  }, [busy, started, retryAt, followFlight, followTime, mode, queued, run]);

  function choose(group: Group) {
    const {flight,departure}=group.flight;
    const pick = {flight,departure};
    if (!group.details && (group.canVf || group.canTn)) void run(pick);
    else setBoard(b => ({ ...b, selected:pick, pinned:pick, prior:undefined }));
  }

  function begin(intent:SearchIntent, nextFields:typeof fields) {
    setConstraints(intent);
    setFields(nextFields);
    void run(undefined, undefined, false, nextFields);
  }

  return { fields, started, busy, error, run, begin, change, invalid,
    board, groups, progress, plan, reviewing, cancelQueued, pending, cheaper, choose, filter, setFilter, next, visible, selected, setBoard };
}

export function Trial() {
  const fares = useFareBoard();
  const { fields, started, busy, error, run, change, invalid } = fares;
  return <main className={s.page}>
    <div className={s.wrap}>
      <div className={s.mast}>
        <div className="brand"><i aria-hidden className={s.logo} /><b>航探</b><span>Flight Lens</span></div>
        <span>普通版 · 本机试用</span>
      </div>
      <div className={s.hero}>
        <h1>{city(fields.from)}<ArrowRight aria-hidden />{city(fields.to)}</h1>
        <p>国内单程　·　1 位成人　·　经济舱　·　直飞</p>
      </div>
      <form className={s.form} onSubmit={e => { e.preventDefault(); if (!busy && !invalid) void run(); }}>
        <PanelSelect label="出发机场" options={options} value={fields.from} onValueChange={from => from && change({from})} />
        <button type="button" className={s.swap} aria-label="交换机场" onClick={() => change({ from: fields.to, to: fields.from })}><ArrowLeftRight /></button>
        <PanelSelect label="到达机场" options={options} value={fields.to} onValueChange={to => to && change({to})} />
        <TravelDate label="出发日期" value={fields.date} min={dateFromToday(0)} onChange={date => change({date})} />
        <PanelSelect label="托运行李" options={bagOptions} value={String(fields.bags)}
          onValueChange={kg => kg && change({bags:Number(kg)})} />
        <button type="submit" className={s.submit} disabled={busy || invalid}>
          {busy ? <><i className="spinner" />查询中</> : <><Search />{started ? "重新比价" : "查机票"}</>}
        </button>
      </form>
      {(invalid || error) && <p role="alert" className={s.error}>{invalid ? "请选不同的出发和到达城市。" : error}</p>}
      {!started ? <section className={s.presets}><h2>常用航线</h2>
        <div>{presets.map(([from,to]) => <button type="button" key={from} onClick={() => change({ from, to })}>
          <span>{city(from)} <ArrowRight /> {city(to)}</span><small>{from} — {to}</small><ChevronRight />
        </button>)}</div>
      </section> : <FareResults fares={fares} />}
    </div>
  </main>;
}

export function FareResults({fares, embedded=false}: {fares:ReturnType<typeof useFareBoard>; embedded?:boolean}) {
  const { fields, started, busy, error, run,
    board, groups, progress, plan, reviewing, cancelQueued, pending, cheaper, choose, filter, setFilter, next, visible, selected, setBoard } = fares;
  return <div className={embedded ? s.integrated : undefined}>
        {embedded && error && <p className={s.error} role="alert">{error}</p>}
        <div className={s.status} role="status">
          <h2>{groups.length} 个候选航班</h2>
          {embedded && !busy && <button type="button" className={s.next} onClick={() => void run()}>重新比价</button>}
          {started > 0 && <span>{busy ? (progress < sources.length ? "已返回 " + progress + " / " + sources.length + " 个来源" : "正在核对票种与补查…") :
            "已查舱 " + groups.filter(g => g.prices.some(p => p.checked)).length + " 班 · " + clock(started + 300000) + " 前重查"}</span>}
          {!busy && !plan && !reviewing && board.progress?.reason && <span>{board.progress.reason}</span>}
          {reviewing && <span>正在补查 {reviewing.flight} <button type="button" onClick={cancelQueued}>取消补查</button></span>}
          {!busy && plan && <span>{clock(plan.retryAt)} {plan.mode==="tuniu" ? "途牛自动补查" : "低价补查"} {plan.target.flight}
            <button type="button" onClick={cancelQueued}>取消补查</button></span>}
        </div>
        {started > 0 && <>
        <div className={s.coverage}>
          {sources.map(source => <div key={source}><b>{source}</b>
            <span>{selected?.details?.[source as Seller]?.offers.length && !board.notes[source]?.includes(" 班") ?
              "查舱有报价" : board.notes[source] ?? (busy || (source==="Wego" && pending) ? "查询中…" : "未返回")}</span></div>)}
        </div>
        {Object.keys(board.excluded).length > 0 && <p className={s.excluded}>已排除经停航班　{Object.keys(board.excluded).map(k => k.split("/")[0]).join("、")}</p>}
        {!busy && cheaper && <button className={s.lower} type="button" onClick={() => choose(cheaper.group)}>
          <span>{Number.isFinite(cheaper.checked) ? "更低整单报价" : "整单报价"}</span>
          <b>{cheaper.group.flight.flight}　{money(cheaper.quote.total)}</b>
          <span>{cheaper.quote.seller && cheaper.quote.seller+" · "}应付待核</span><ChevronRight />
        </button>}
        {!groups.length && !busy && pending && <p role="status">正在核对卖家报价…</p>}
        {!groups.length && !busy && !pending && !error && <p className={s.error}>{board.rows.length ? "没有符合筛选条件的航班，请调整时间或预算。" : Object.values(board.notes).some(note => !/未返回航班|未匹配/.test(note)) ?
          "查询未完成，暂时没有可显示的报价。请重试。" : "未找到匹配的航班，试试其他机场或日期。"}</p>}
        {groups.length > 0 && <div className={s.results}>
          <section className={s.list} aria-label="航班列表">
            <div className={s.line}>
              <label className={s.filter}><Search /><input type="search" aria-label="按航班号筛选" placeholder="查找航班号" maxLength={8}
                value={filter} onChange={e => setFilter(e.target.value)} /></label>
              {next && <button type="button" disabled={busy} className={s.next}
                onClick={() => run({flight:next.flight.flight,departure:next.flight.departure})}>查下一班 {next.flight.flight} <ArrowRight /></button>}
            </div>
            <div className={s.scroll}>
              {!visible.length && <p className={s.group}>未找到该航班号</p>}
              {visible.map((g,index) => {
                const {flight: f, prices, leads} = g;
                return <div key={g.key}>
                  {(index === 0 || g.group !== visible[index - 1].group) && <div className={s.group}>
                    {["查舱含税报价" + (fields.bags ? " · 含至少 " + fields.bags + " 公斤托运" : ""), "卖家整单报价 · 实付待核", "待查舱 · 经停与价格待核", "暂未取得可比票种"][g.group]}</div>}
                  <button type="button" aria-pressed={g === selected} disabled={busy}
                  onClick={() => choose(g)}>
                  <span><b>{f.departure} <ArrowRight /> {g.conflict ? "待核" : f.arrival || "待定"}{f.arrivalDate && f.arrivalDate > fields.date && <sup>+1</sup>}</b>
                    <small>{f.flight}{f.airline && " · " + f.airline}</small></span>
                  <span>{prices[0] ? <><strong>{money(prices[0].subtotal)}</strong>
                    <small>{prices[0].source} · {!prices[0].checked ? "列表" : g.details?.[prices[0].source]?.recheck?.status === "unchanged" ? "复查" : "查舱"}含税</small></> :
                    <small>{g.details ? "查舱待核" : "暂无含税报价"}</small>}
                  </span>
                  <span>
                    {g.bestMarket && <b>{money(g.bestMarket.total)} · 整单待核</b>}
                    {leads.length > 0 && <small>{leads[0].source}标价 {money(leads[0].listed!)}</small>}
                    {!g.bestMarket && !leads.length && <small>—</small>}
                  </span>
                  <ChevronRight />
                </button></div>;
              })}
            </div>
          </section>
          {selected ? <FlightDetail key={selected.key} group={selected} busy={busy || (!!reviewing && keyOf(reviewing)===selected.key)}
            retry={() => run({flight:selected.flight.flight,departure:selected.flight.departure})} fields={fields} pending={pending} setBoard={setBoard} /> :
            <div className={s.waiting}><Plane />{busy ? "正在匹配同一航班…" : !visible.length ? "请检查航班号" : "选择航班查看票种"}</div>}
        </div>}
        <p className={s.foot}>未覆盖去哪儿及航司直销。含税报价不含待核的行李补差、附加费与个人优惠。</p>
      </>}
    </div>;
}
