import { execFile } from "node:child_process";
import { request } from "node:https";
import { promisify } from "node:util";
import { z } from "zod";
import { QueryCooldown } from "./cooldown.js";

type Seller = "tuniu" | "variflight";
const limits = { tuniu:new QueryCooldown(), variflight:new QueryCooldown() };
const endpoints = {
  tuniu: "https://openapi.tuniu.cn/mcp/flight",
  variflight: "https://c-gw.variflight.com/chat_message/mcp/api",
};

async function localKey(seller: Seller) {
  limits[seller].check();
  const configured = seller === "tuniu" ? process.env.FLIGHTLENS_TUNIU_KEY : process.env.FLIGHTLENS_VARIFLIGHT_KEY;
  if (configured?.trim()) return configured.trim();
  if (process.platform !== "win32") throw new Error("KEY_UNAVAILABLE");
  const script = `$ErrorActionPreference='Stop'
    $key = Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'FlightLens\\${seller}.dpapi') -Raw | ConvertTo-SecureString
    [Console]::Write((New-Object System.Net.NetworkCredential('', $key)).Password)`;
  const { stdout } = await promisify(execFile)("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: 6000, windowsHide: true, env: { ...process.env, PSModulePath: undefined } }).catch(() => { throw new Error("KEY_UNAVAILABLE"); });
  return stdout;
}

const rpc = z.object({ result: z.object({
  isError: z.boolean().optional(), protocolVersion: z.string().optional(),
  structuredContent: z.unknown().optional(), content: z.array(z.object({ text: z.string() })).optional(),
}) });

export function providerFailure(note: string) {
  if (/(?:今日|每日|当天|日调用|日限|日配额|daily|per day).{0,24}(?:用完|已用|上限|超限|耗尽|不足|限制|超出|exceed|limit|reached|exhaust)|(?:达到|超出|超过|exceed\w*).{0,12}(?:日限|每日|当天|日配额|daily|per day)/i.test(note)) return "DAILY_LIMIT";
  if (/限流|频繁|频率|请求过快|每分钟|每秒|rate.limit|too many requests|per (?:minute|second)/i.test(note)) return "HTTP_429";
  if (/(?:额度|次数|quota).{0,20}(?:用完|已用|上限|超限|耗尽|不足|限制|超出|exceed|exhaust|limit|insufficient)|(?:达到|超出|超过|exceeded).{0,16}(?:额度|配额|上限|quota)/i.test(note)) return "QUOTA_EXHAUSTED";
  if (/已过期|已失效|expired/i.test(note)) return "STALE";
  return "PROVIDER_ERROR";
}

function channel(seller: Seller, headers: Record<string, string>, signal: AbortSignal) {
  const limit = limits[seller];
  let counter = 0;
  return async (method: string, params: object) => {
    limit.check();
    const id = method === "notifications/initialized" ? undefined : ++counter;
    const body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const raw = await new Promise<string>((resolve, reject) => {
      const req = request(endpoints[seller], { method: "POST", signal: AbortSignal.any([signal, AbortSignal.timeout(24000)]),
        headers: { ...headers, Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
      }, res => {
        if (res.statusCode !== 200 && res.statusCode !== 202) {
          res.resume();
          reject(limit.failure("HTTP_" + res.statusCode,res.headers["retry-after"]));
          return;
        }
        const session = res.headers["mcp-session-id"];
        if (typeof session === "string") headers["Mcp-Session-Id"] = session;
        let data = "";
        res.setEncoding("utf8");
        res.on("data", chunk => { data += chunk; });
        res.on("error", reject);
        res.on("end", () => resolve(data));
      });
      req.on("error", reject);
      req.end(body);
    });
    if (id === undefined) return {};
    const frames = raw.split(/\r?\n/).filter(s => s.startsWith("data:")).map(s => s.slice(5).trim());
    const frame = frames.length ? frames.map(s => JSON.parse(s)).find(item => item.id === id) : JSON.parse(raw);
    if (frame?.error) throw limit.failure(providerFailure(JSON.stringify(frame.error)));
    if (frame?.id !== id) throw new Error("DETAIL_MISMATCH");
    const { result } = rpc.parse(frame);
    if (result.isError) throw limit.failure(providerFailure(JSON.stringify(result)));
    return result;
  };
}

// Search uses the two sellers' read-only tools. No account or order tools are exposed.
const recent: number[] = [];
export function remainingTuniuRequests(now: number) {
  while (recent.length && recent[0]! <= now - 60000) recent.shift();
  return Math.max(0, 5 - recent.length);
}
export function tuniuRetryAt(now: number, needed: number) {
  const missing = needed - remainingTuniuRequests(now);
  return missing > 0 ? recent[missing - 1]! + 60000 : undefined;
}
export async function tuniuSession(signal: AbortSignal) {
  const send = channel("tuniu", { apiKey: await localKey("tuniu") }, signal);
  return async (name: "searchLowestPriceFlight" | "multiCabinDetails", args: object) => {
    const now = Date.now();
    if (!remainingTuniuRequests(now)) throw new Error("HTTP_429");
    recent.push(now);
    const result = await send("tools/call", { name, arguments: args });
    const text = result.content?.[0]?.text;
    const data = text ? JSON.parse(text) : result.structuredContent;
    if (data?.successCode === false) throw limits.tuniu.failure(providerFailure(JSON.stringify(data)));
    return data as unknown;
  };
}

const entity = z.object({ item: z.object({ status: z.literal("SUCCESS"), data: z.unknown() }) });
export async function variflightSession(signal: AbortSignal) {
  const headers: Record<string, string> = { Authorization: "Bearer " + await localKey("variflight") };
  const send = channel("variflight", headers, signal);
  const init = await send("initialize", { protocolVersion: "2025-03-26", capabilities: {},
    clientInfo: { name: "flightlens-personal", version: "0.1.0" } });
  if (init.protocolVersion) headers["MCP-Protocol-Version"] = init.protocolVersion;
  await send("notifications/initialized", {});
  return async (name: "flight_card_view" | "getFlightTicketPrice" | "flight_product_detail" | "flight_navigation_link", args: object) => {
    const result = await send("tools/call", { name, arguments: args });
    return entity.parse(result.structuredContent).item.data;
  };
}
