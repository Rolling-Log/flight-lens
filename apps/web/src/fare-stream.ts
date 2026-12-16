import type { SearchEvent } from "../../../packages/connectors/scripts/ordinary/retail";
export function fareStream(signal:AbortSignal, stop:AbortController, run:(emit:(event:SearchEvent)=>void)=>Promise<void>) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      const emit = (event: SearchEvent) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      const onAbort = () => {
        if (!stop.signal.aborted) controller.close();
      };
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, {once:true});
      run(emit).then(() => {
        signal.removeEventListener("abort", onAbort);
        if (!signal.aborted) controller.close();
      }, () => {
        signal.removeEventListener("abort", onAbort);
        if (!signal.aborted) controller.error(new Error("查询中断"));
      });
    },
    cancel() { stop.abort(); },
  });
}
