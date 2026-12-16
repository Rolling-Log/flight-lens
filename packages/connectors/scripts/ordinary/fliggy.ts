import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import type { Candidate, Route, Target } from "./sources.js";

const time = z.string().regex(/^\d{4}-\d\d-\d\d[ T]([01]\d|2[0-3]):[0-5]\d(?::00)?$/);
const item = z.object({
  ticketPrice: z.coerce.string().regex(/^\d+(?:\.\d{1,2})?$/),
  jumpUrl: z.string().url(),
  journeys: z.tuple([z.object({
    journeyType: z.literal("直达"), segments: z.tuple([z.object({
      depStationCode: z.string(), depDateTime: time, arrStationCode: z.string(), arrDateTime: time,
      seatClassName: z.literal("经济舱"), transportType: z.literal("飞机"),
      marketingTransportNo: z.string(), marketingTransportName: z.string(),
      stopInfos: z.array(z.unknown()).nullable(), quantity: z.coerce.number().int().positive(),
    })]),
  })]),
});

export function readFliggy(raw: unknown) {
  const { data } = z.object({ status: z.coerce.string().pipe(z.literal("0")),
    data: z.object({ itemList: z.array(z.unknown()) }) }).parse(raw);
  const items: Candidate[] = [];
  for (const row of data.itemList) {
    const r = item.safeParse(row).data;
    if (!r) continue;
    const f = r.journeys[0].segments[0];
    if (f.stopInfos?.length) continue;
    const url = new URL(r.jumpUrl);
    if (url.origin !== "https://router.feizhu.com" || url.username || url.password) continue;
    items.push({ source: "飞猪", flight: f.marketingTransportNo, airline: f.marketingTransportName,
      from: f.depStationCode, to: f.arrStationCode, date: f.depDateTime.slice(0,10),
      departure: f.depDateTime.slice(11,16), arrival: f.arrDateTime.slice(11,16),
      arrivalDate: f.arrDateTime.slice(0,10), listedCny: Number(r.ticketPrice), url: url.href });
  }
  return { received: data.itemList.length, items };
}

export async function fliggy(q: Route, target?: Target, signal?: AbortSignal) {
  const bundle = "node_modules/@fly-ai/flyai-cli/dist/flyai-bundle.cjs";
  const cli = [
    resolve(process.cwd(), "packages/connectors", bundle),
    resolve(process.cwd(), "../../packages/connectors", bundle),
    resolve(dirname(fileURLToPath(import.meta.url)), "../..", bundle),
  ].find(file => existsSync(file));
  if (!cli) throw new Error("FLYAI_UNAVAILABLE");
  const { stdout } = await promisify(execFile)(process.execPath, [cli, "search-flight", "--origin", q.from.code,
    "--destination", q.to.code, "--dep-date", q.date, "--seat-class-name", "economy",
    "--sort-type", "3", "--journey-type", "1", ...(target ? ["--transport-no",target.flight] : [])],
    { windowsHide: true, timeout: 20000, signal, encoding: "utf8",
      env: { NODE_ENV:process.env.NODE_ENV, PATH:process.env.PATH, HOME:process.env.HOME, USERPROFILE:process.env.USERPROFILE,
        TEMP:process.env.TEMP, SystemRoot:process.env.SystemRoot, FLYAI_API_KEY:process.env.FLYAI_API_KEY } })
    .catch((e: { code: number; stdout: string; stderr: string }) => {
      signal?.throwIfAborted();
      if (/trial limit|formal API Key|试用次数已/i.test(e.stderr)) throw new Error("TRIAL_LIMIT");
      // On Windows Node 25 can fail closing libuv after writing a complete response.
      if (process.platform === "win32" && e.code === 3221226505 && e.stderr?.includes("UV_HANDLE_CLOSING")) {
        return { stdout: e.stdout };
      }
      throw new Error("FLYAI_FAILURE");
    });
  return readFliggy(JSON.parse(stdout));
}
