const preview = /^https:\/\/(?:[a-z0-9-]+--)?flight-lens-staging\.netlify\.app$/;

export function allowSearch(origin: string | null, host: string | null) {
  if (!origin || !host || !["https://" + host, "http://" + host].includes(origin)) return false;
  return origin === "https://flightlens.cn" || origin === "https://www.flightlens.cn" ||
    preview.test(origin) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin);
}

const windows = new Map<string, { until: number; count: number }>();

export function limitSearch(client: string, now: number) {
  for (const [key, entry] of windows) if (entry.until <= now) windows.delete(key);
  const window = windows.get(client) ?? { until: now + 60000, count: 0 };
  windows.set(client, window);
  return ++window.count > 30 ? Math.ceil((window.until - now) / 1000) : 0;
}
