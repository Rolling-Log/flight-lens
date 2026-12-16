const minute = 60_000;
const chinaOffset = 8 * 60 * minute;
const day = 24 * 60 * minute;

// Keep a blocked seller out of subsequent searches without stalling other sellers.
export class QueryCooldown {
  private until = 0;
  private reason = "";

  check() {
    if (Date.now() < this.until) throw new Error(this.reason);
  }

  failure(reason: string, retryAfter?: string | null) {
    const now = Date.now();
    let until = 0;
    if (reason === "DAILY_LIMIT" || reason === "QUOTA_EXHAUSTED") {
      const midnight = (Math.floor((now + chinaOffset) / day) + 1) * day - chinaOffset;
      until = reason === "DAILY_LIMIT" ? midnight : Math.min(midnight,now+60*minute);
    } else if (reason === "HTTP_429") {
      const retry = !retryAfter ? NaN : /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter);
      until = Number.isFinite(retry) && retry > now ? retry : now + minute;
    }
    if (until > this.until) {
      this.until = until;
      this.reason = reason;
    }
    return new Error(reason);
  }
}
