import { fareStream } from "@/src/fare-stream";
import { allowSearch, limitSearch } from "@/src/ordinary-access";
import { flightLeads, parseQuery, search } from "../../../../../packages/connectors/scripts/ordinary/retail";
import { wego, wegoShortlist } from "../../../../../packages/connectors/scripts/ordinary/wego";

export const runtime = "nodejs";

// Finish collecting seller quotes before the gateway closes idle responses.
const sellerBudgetMs = 22000;

export async function POST(request: Request) {
  if (!allowSearch(request.headers.get("origin"), request.headers.get("host")) ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response(null, { status: 403 });
  }
  if (Number(request.headers.get("content-length")) > 4096) return new Response(null, { status: 413 });
  const retry = limitSearch(request.headers.get("x-nf-client-connection-ip") ?? "local", Date.now());
  if (retry) return new Response(null, { status: 429, headers: { "Retry-After":String(retry) } });
  const input = await request.json().then(parseQuery).catch(() => null);
  if (!input) return new Response(null, { status: 400 });
  const stop = new AbortController();
  const timeout = 52000;
  const signal = AbortSignal.any([request.signal, stop.signal, AbortSignal.timeout(timeout)]);
  if (input.intent) {
    const headers = { "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff" };
    try {
      if (input.intent==="leads") {
        return Response.json(await flightLeads(input.query,input.target!,input.platforms!,signal),{headers});
      }
      const result=input.target ? await wego(input.query,input.target,input.bags,signal,input.intent==="refresh",sellerBudgetMs)
        : await wegoShortlist(input.query,input.bags,signal,sellerBudgetMs);
      return Response.json(result,{headers});
    } catch (e) {
      const reason = e instanceof Error ? e.message : "";
      const status = reason==="NO_SELLER" ? 404 : reason==="STALE" ? 410 :
        reason==="HTTP_429" ? 429 : e instanceof Error && e.name==="TimeoutError" ? 504 : 502;
      return new Response(null,{status,headers});
    }
  }
  const stream = fareStream(signal, stop, emit => search(input.query, signal, emit, input.target, input.bags));
  return new Response(stream, { headers: {
    "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  } });
}
