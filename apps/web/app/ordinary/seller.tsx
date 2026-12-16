import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { ArrowUpRight } from "lucide-react";
import type { SellerBatch, SellerReport } from "../../../../packages/connectors/scripts/ordinary/wego";
import { clock, compareSeller, money, sellerMatches, sellerReceipt, withSellers, type Board, type Group } from "./board";
import s from "./trial.module.css";

export type Fields = { from:string; to:string; date:string; bags:number };
const failure = (status:number) => {
  if (status===404) return "未匹配该航班";
  if (status===410) return "报价已过期";
  if (status===429) return "查询限流";
  if (status===504) return "核对超时";
  return "暂未取得报价";
};

type SetBoard = Dispatch<SetStateAction<Board>>;
const emptyBatch:SellerBatch={reports:[],candidates:0,partial:true};

export function useSellerList(started:number,fields:Fields,setBoard:SetBoard) {
  useEffect(()=>{
    if (!started) return;
    const controller=new AbortController();
    const fail=(status:number)=>{
      if (!controller.signal.aborted) setBoard(b=>({...b,notes:{...b.notes,Wego:failure(status)}}));
    };
    async function check(){
      const response=await fetch("/ordinary/search",{method:"POST",signal:controller.signal,
        headers:{"Content-Type":"application/json"},body:JSON.stringify({...fields,intent:"shortlist"})});
      if (!response.ok) return fail(response.status);
      const result:SellerBatch=await response.json();
      const now=Date.now();
      if (!controller.signal.aborted && now<started+300000) setBoard(b=>withSellers(b,result,now,undefined,fields.bags));
    }
    void check().catch(()=>fail(0));
    return ()=>controller.abort();
  },[started,fields,setBoard]);
}

export type SellerProps={fields:Fields; pending:boolean; setBoard:SetBoard};
export function SellerPanel({group,fields,pending,setBoard}:SellerProps & {group:Group}) {
  const {flight,departure}=group.flight;
  const [error,setError]=useState("");
  const [retry,setRetry]=useState<{previous:ReturnType<typeof sellerReceipt>}>();
  const data=group.report;
  const mismatch=data && !sellerMatches(group,data);
  const change=data && !mismatch && compareSeller(retry?.previous,data);
  const current=data && sellerReceipt(data);

  useEffect(()=>{
    if (pending || data || error) return;
    const controller=new AbortController();
    async function check() {
      const response=await fetch("/ordinary/search", { method:"POST", signal:controller.signal,
        headers:{ "Content-Type":"application/json" },
        body:JSON.stringify({...fields,intent:retry ? "refresh" : "seller",target:{flight,departure}}) });
      const report:SellerReport|undefined=response.ok ? await response.json() : undefined;
      if (controller.signal.aborted) return;
      if (!report) return setError(failure(response.status));
      if (report.flight!==flight || report.departure!==departure) return setError("班次不符");
      const now=Date.now();
      if (report.expiresAt<=now) return setError(failure(410));
      setBoard(b=>withSellers(b,{reports:[report],candidates:1,partial:report.partial},now,{flight,departure},fields.bags));
    }
    const timer=window.setTimeout(()=>void check().catch(()=>{
      if (!controller.signal.aborted) setError(failure(0));
    }),180);
    return ()=>{ window.clearTimeout(timer); controller.abort(); };
  },[fields,flight,departure,pending,data,error,setBoard,retry]);

  function reset(message="") {
    const now=Date.now();
    setRetry({previous:data && !mismatch ? sellerReceipt(data) : retry?.previous});
    setBoard(b=>withSellers(b,emptyBatch,now,{flight,departure}));
    setError(message);
  }

  return <section className={s.leads} aria-label="Wego 卖家报价">
    <div className={s.line}>
      <h3>Wego <span role="status">{mismatch ? "班次时刻不符" : error || (
        data ? (data.partial ? "部分整单报价 · 应付待核" : "整单报价 · 应付待核") : pending ? "正在比对低价航班…" : "正在核对卖家报价…")}</span></h3>
      {(data || error) && <button type="button" onClick={()=>reset()}>重新核对</button>}
    </div>
    {change && !current && <p role="status">{retry!.previous!.seller} · {change}</p>}
    {!mismatch && data?.fares.map(({ seller,option,total,before,url,withdrawn,totalMismatch,recheck,tax,productKey },i)=>{
      if (withdrawn) return <div className={s.line} key={seller+i}>
        <span>{seller}<small> · {totalMismatch ? "整单与票种金额不符" : "票种未确认"}，已撤下旧价</small></span><del>{money(total)}</del>
      </div>;
      const short=(option?.kilos??0)<fields.bags;
      return <div className={s.line} key={seller+i}>
        <span>{seller}<small>{option ? " · "+(option.name || "未标票种名") : " · 卖家标价"}
          {option?.checked ? " · 托运 "+option.checked.replace(/\s*x\s*/i," × ").replace(/kg/i,"公斤") : " · 托运待核"}
          {short && option?.kilos!==undefined && " · 托运不足"}
          {tax!==undefined && " · 其中税费 "+money(tax)}
          {option && (option.refundable ? " · 可退" : " · 不可退")}
          {option && (option.exchangeable ? " · 可改" : " · 不可改")}
          {recheck==="same" && " · 本轮同款复查一致"}
          {change && current && current.productKey===productKey && " · "+change}
          {recheck==="tax" && " · 税费明细有变化"}
          {before!==undefined && before!==total && " · 复价前 "+money(before)}
          {recheck && url && " · "+clock(data.observedAt)+" 采集"}</small>
        </span>
        {url && !short ? <a href={url} target="_blank" rel="noopener noreferrer" onClick={e=>{
          if (Date.now()>=data.expiresAt) { e.preventDefault();reset(failure(410)); }
        }} aria-label={flight+" "+seller+" "+money(total)+(option ? " 核对选中票种" : " 查看卖家报价")}>
          {money(total)} · {option ? "核对票种" : "到卖家查看"} <ArrowUpRight />
        </a> : <b>{money(total)}</b>}
      </div>;
    })}
  </section>;
}
