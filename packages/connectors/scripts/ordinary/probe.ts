import { ZodError } from "zod";
import { fliggy } from "./fliggy.js";
import type { DomesticLead } from "./quote.js";
import { ctrip, kiwi, matches, tongcheng, trip, type Candidate, type Route, type Target } from "./sources.js";

type Source = Candidate["source"];
type Reader = (q: Route, target?: Target, signal?: AbortSignal) => ReturnType<typeof tongcheng>;
const sources: Record<Source, Reader> = { "携程": ctrip, "同程": tongcheng, "飞猪": fliggy, "Trip.com": trip, Kiwi: kiwi };
export const channelNames = Object.keys(sources) as Source[];

export type SourceReport = {
  source: Source;
  state: "candidates" | "failed" | "timeout" | "empty_response" | "no_exact_match";
  durationMs: number;
  observedAt?: number;
  received?: number;
  excluded?: number;
  error?: string;
  candidates: Candidate[];
};
export type FollowUp = SourceReport & Target & { triggeredBy: Source };
export type ProbeEvent =
  | { phase: "list"; report: SourceReport }
  | { phase: "lookup"; source: Source; flight: string }
  | { phase: "supplement"; report: FollowUp };

type Options = { signal?: AbortSignal; onEvent?(event: ProbeEvent): void; after?: number };

export function flightKey(c: Candidate) {
  return [c.date, c.from, c.to, c.flight, c.departure].join("/");
}

async function collect(q: Route, source: Source, read: Reader, options: Options, target?: Target): Promise<SourceReport> {
  const start = Date.now();
  try {
    const { received, items } = await read(q, target, options.signal);
    const valid = items.filter(c => c.source === source && matches(q, c) &&
      (options.after === undefined || Date.parse(`${c.date}T${c.departure}:00+08:00`) > options.after) &&
      (!target || (c.flight === target.flight && c.departure === target.departure)));
    const distinct = new Map(valid.map(c => [
      JSON.stringify([flightKey(c), c.arrivalDate, c.arrival, c.listedCny, c.baggage, c.url]), c,
    ]));
    const observedAt=Date.now();
    return { source, observedAt, durationMs: observedAt - start, received, excluded: received - valid.length,
      state: !received ? "empty_response" : !valid.length ? "no_exact_match" : "candidates",
      candidates: [...distinct.values()].sort((a, b) => a.listedCny - b.listedCny) };
  } catch (e) {
    options.signal?.throwIfAborted();
    const timeout = e instanceof Error && e.name === "TimeoutError";
    const error = e instanceof ZodError ? "未识别的返回格式" : (e as Error).message;
    return { source, durationMs: Date.now() - start, state: timeout ? "timeout" : "failed", error, candidates: [] };
  }
}

export async function probeFlight(q: Route, target: Target, requested: DomesticLead[], signal: AbortSignal,
  providers: Record<DomesticLead, Reader> = sources) {
  signal.throwIfAborted();
  const options = { after: Date.now(), signal };
  return Promise.all([...new Set(requested)].map(source =>
    collect(q, source, providers[source], options, target)));
}

// A list price prioritizes lookups only. It cannot establish a payable total.
export function chooseMissing(all: Candidate[], source: Source) {
  const known = new Set(all.filter(c => c.source === source).map(flightKey));
  return all.filter(c => !known.has(flightKey(c))).sort((a, b) => a.listedCny - b.listedCny)[0];
}

export async function probe(q: Route, providers = sources, options: Options = {}) {
  const startedAt = new Date().toISOString();
  options.signal?.throwIfAborted();
  const firstPass = await Promise.all(channelNames.map(async source => {
    const report = await collect(q, source, providers[source], options);
    options.onEvent?.({ phase: "list", report });
    return report;
  }));
  options.signal?.throwIfAborted();
  const first = firstPass.flatMap(r => r.candidates);
  const tasks = firstPass.flatMap(({ source, state }) => {
    if ((source !== "同程" && source !== "携程" && source !== "飞猪") || state === "failed" || state === "timeout") return [];
    const target = chooseMissing(first, source);
    return target ? [{ source, target }] : [];
  });
  const followUps = await Promise.all(tasks.map(async ({ source, target }) => {
    options.onEvent?.({ phase: "lookup", source, flight: target.flight });
    const report = { triggeredBy: target.source, flight: target.flight, departure: target.departure,
      ...await collect(q, source, providers[source], options, target) };
    options.onEvent?.({ phase: "supplement", report });
    return report;
  }));
  return { startedAt, finishedAt: new Date().toISOString(), from: q.from.code, to: q.to.code,
    date: q.date, adults: 1, requestedCabin: "economy", priceEvidence: "listed_only",
    firstPass, distinctFlightNumbersAndTimes: new Set(first.map(flightKey)).size, followUps };
}
