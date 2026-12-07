/** Advance the ideal render clock, independently of simulation time.
 * The half-millisecond tolerance absorbs rAF timestamp jitter. When accepting
 * an early frame, advance at least one full interval instead of leaving the
 * clock unchanged through a near-interval modulo remainder.
 *
 * With a known display refresh interval the cap is paced on whole vsyncs
 * instead: a browser can only present on a vsync, so a cap that does not
 * divide the refresh rate (144 on a 240 Hz display) would otherwise alternate
 * one- and two-vsync frames, which reads as stutter despite a high average.
 */
export function advanceRenderClock(
  previous: number,
  now: number,
  fpsCap: number,
  refreshInterval = 0,
): number | null {
  if (!fpsCap) return now;
  if (refreshInterval > 0) {
    const interval = pacedRenderInterval(fpsCap, refreshInterval);
    // rAF timestamps are vsync aligned; half a vsync absorbs their jitter.
    return now - previous >= interval - refreshInterval / 2 ? now : null;
  }
  const interval = 1000 / fpsCap;
  const elapsed = now - previous;
  if (elapsed < interval - 0.5) return null;
  return previous + Math.max(1, Math.floor((elapsed + 0.5) / interval)) * interval;
}

/** Whole vsyncs per rendered frame for a cap. Allows a cap to be exceeded by
 * up to 20% (144 on 165 Hz renders every vsync) before skipping a vsync. */
export function pacedRenderInterval(fpsCap: number, refreshInterval: number) {
  const refreshRate = 1000 / refreshInterval;
  return Math.max(1, Math.ceil(refreshRate / fpsCap - 0.2)) * refreshInterval;
}

/** Estimates the display refresh interval from rAF timestamps. The shortest
 * recent interval tracks vsync even while slow frames skip some of them. */
export class DisplayRefresh {
  private readonly samples = new Float64Array(64);
  private count = 0;
  private next = 0;
  private last: number | undefined;

  sample(now: number) {
    if (this.last !== undefined) {
      const elapsed = now - this.last;
      // Ignore duplicate timestamps and stalls (tab switches, loading).
      if (elapsed > 2 && elapsed < 50) {
        this.samples[this.next] = elapsed;
        this.next = (this.next + 1) % this.samples.length;
        this.count = Math.min(this.count + 1, this.samples.length);
      }
    }
    this.last = now;
  }

  reset() {
    this.count = this.next = 0;
    this.last = undefined;
  }

  /** Refresh interval in ms, or 0 until enough frames were observed. */
  get interval() {
    if (this.count < 16) return 0;
    let shortest = Infinity;
    for (let i = 0; i < this.count; i++) shortest = Math.min(shortest, this.samples[i]);
    return shortest;
  }
}
