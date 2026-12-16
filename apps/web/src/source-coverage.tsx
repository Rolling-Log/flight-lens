import { PanelButton } from "./glass-control";
import { DialogClose } from "@ui-sdk/react/dialog";
import { GlassButton } from "@/components/liquid-glass";
import type { CompanionPlatform } from "@flight-lens/contracts";
import { Radar } from "lucide-react";
import { sourceServiceNotice } from "@/src/search-results";
import { WorkspaceDialog, GlassDialogTitle, CloseButton, GlassDialogFooter } from "@/src/glass-dialog";
import { AirportRoute, reportNote, connectorStateLabel } from "@/src/flight-presentation";
import type { FlightWorkspace } from "./use-flight-workspace";

export function SourceCoverage({
  result, busy, companionConnection, showCoverage, setShowCoverage, error, coverageTriggerRef,
  retryCompanion,
}: FlightWorkspace["sources"]) {
  return (<>
    <WorkspaceDialog open={showCoverage} onClose={() => setShowCoverage(false)} triggerRef={coverageTriggerRef}
      className="modal coverage-modal" describedBy="coverage-description">
          <CloseButton label="关闭来源" className="modal-close" />
          <div className="eyebrow"><Radar size={14} /> 来源覆盖中心</div>
          <GlassDialogTitle id="coverage-title">来源数量不等于可信度</GlassDialogTitle>
          <p id="coverage-description">分别记录每个查询入口的返回、等待登录和失败状态。返回报价不代表已查全或已核验全价，同平台的接口与浏览器结果会合并比较。</p>
          <p data-testid="companion-connection" role="status">
            {companionConnection.state === "connected" ? `本机扩展已连接 · ${companionConnection.version}`
              : companionConnection.state === "checking" ? "正在连接本机扩展…"
              : companionConnection.state === "unavailable" ? "本机扩展未连接 · 浏览器来源尚未参与本轮查询"
              : result ? "可选用本机扩展补查浏览器来源" : "本机扩展将在搜索时连接"}
            <small> · 网页版本 {process.env.NEXT_PUBLIC_BUILD_REVISION}</small>
          </p>
          {result && (companionConnection.state === "idle" || companionConnection.state === "unavailable") && (
            <PanelButton disabled={busy !== "idle"} onClick={() => void retryCompanion()}>
              {companionConnection.state === "idle" ? "补查浏览器来源" : "重新连接并查询浏览器来源"}
            </PanelButton>
          )}
          {error && <p className="field-error" role="alert">{error}</p>}
          {result && (
            <section className="current-coverage" aria-label="本次搜索覆盖详情">
              <div className="current-coverage-heading">
                <div><span>当前搜索</span><AirportRoute origin={result.intent.origin} destination={result.intent.destination} className="coverage-airport-route" /></div>
                <strong>{result.disclosure.successfulSources}/{result.disclosure.plannedSources}</strong>
              </div>
              <div className="coverage-progress"><i style={{ width: `${result.disclosure.plannedSources ? (result.disclosure.successfulSources / result.disclosure.plannedSources) * 100 : 0}%` }} /></div>
              <p>{result.disclosure.statement}</p>
              <ul className="coverage-modal-list">
                {result.connectorReports.map((report) => (
                  <li key={report.connectorId}>
                    <span><b>{report.connectorName}</b><small>{report.connectorId.startsWith("ordinary-") ? report.offerCount + " 班匹配" : report.durationMs + "ms · " + report.offerCount + " 个报价"}</small>{report.notes.map((note) => <small key={note}>{reportNote(note)}</small>)}{sourceServiceNotice(report) && <small>{sourceServiceNotice(report)}</small>}</span>
                    <strong className={`source-state state-${report.state}`}>{connectorStateLabel(report.state)}</strong>
                    {report.connectorId.endsWith("-edge-companion") && report.errorCode !== "QUNAR_COMPANION_WEB_SERVICE_ENDED" && !["pending", "searching", "unsupported_query"].includes(report.state) && (
                      <PanelButton disabled={busy !== "idle"}
                        onClick={() => void retryCompanion(report.connectorId.replace("-edge-companion", "") as CompanionPlatform)}>
                        {["login_required", "captcha_required"].includes(report.state) ? "已完成登录／验证，继续" : "重新查询此来源"}
                      </PanelButton>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="source-table">
            <div><b>SerpApi</b><span>Google Flights 与实际售卖方报价；跳转精度单独披露</span><em>首个生产查询已验证</em></div>
            <div><b>FlightAPI / Skyscanner</b><span>航司 / OTA 当前价格与跳转；同属一个库存族</span><em>本地实验待复核授权</em></div>
            <div><b>PKFARE / Duffel</b><span>中国航信、GDS、航司直连等发现与交叉核验</span><em>等待生产权限</em></div>
            <div><b>Edge Companion</b><span>在用户自己的浏览器会话中打开携程、去哪儿、同程和飞猪并读取公开结果</span><em>本地运行 · 登录与验证由用户完成</em></div>
            <div><b>航司 / OTA</b><span>按开放平台与商务授权逐步接入</span><em>访问失败会逐项披露</em></div>
            <div><b>Mock 数据</b><span>只用于自动测试</span><em>生产强制禁用</em></div>
          </div>
          <GlassDialogFooter><GlassButton asChild size="lg" material="tinted" className="bg-[#0a6cff] text-white"><DialogClose>我知道了</DialogClose></GlassButton></GlassDialogFooter>
    </WorkspaceDialog>
  </>);
}
