export function resolveApiBase(
  configuredBase: string | undefined,
  hostname: string,
): string {
  if (hostname === "flightlens.cn" || hostname === "www.flightlens.cn" ||
      /^(?:[a-z0-9-]+--)?flight-lens-staging\.netlify\.app$/.test(hostname)) return "/api/backend";
  if (configuredBase) return configuredBase.replace(/\/$/, "");
  if (["127.0.0.1", "localhost"].includes(hostname)) {
    return "http://127.0.0.1:4000";
  }
  throw new Error(
    "当前部署未配置 Render API 地址，请联系维护者。",
  );
}
