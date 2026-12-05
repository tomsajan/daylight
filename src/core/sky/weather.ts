/**
 * The cloud forecast for a place, hour by hour, from Open-Meteo (free, no key): low, mid and
 * high cloud, visibility and fog, for up to 16 days ahead and the day before.
 *
 * Low cloud is the layer below about 2 km (often fog or an inversion's stratus), mid 2-6 km, high
 * above 6 km. Thin high cloud dims the stars without hiding them; low cloud and fog hide them.
 */

export interface Forecast {
  /** Hours, UTC ms. */
  times: number[];
  /** Cloud cover, percent, by layer and in all. */
  low: number[];
  mid: number[];
  high: number[];
  total: number[];
  /** Visibility, metres; null where the model gives none. */
  visibility: (number | null)[];
  /** Fog at the hour (WMO weather codes 45 and 48, or visibility under 1 km). */
  fog: boolean[];
  /** The model's ground height at the point, metres. */
  elevation: number | null;
}

const HOUR = 3_600_000;
const URL = 'https://api.open-meteo.com/v1/forecast';
const FIELDS = 'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,weather_code';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Open-Meteo's answer, with unix-time hours, into a forecast; null when it is not one. */
export function parseForecast(json: unknown): Forecast | null {
  const h = (json as { hourly?: Record<string, unknown[]> })?.hourly;
  if (!h || !Array.isArray(h.time)) return null;
  const out: Forecast = { times: [], low: [], mid: [], high: [], total: [], visibility: [], fog: [], elevation: num((json as { elevation?: unknown }).elevation) };
  h.time.forEach((t, i) => {
    const time = num(t);
    const low = num(h.cloud_cover_low?.[i]);
    const mid = num(h.cloud_cover_mid?.[i]);
    const high = num(h.cloud_cover_high?.[i]);
    // Hours past the model's reach come back empty.
    if (time === null || low === null || mid === null || high === null) return;
    const vis = num(h.visibility?.[i]);
    const code = num(h.weather_code?.[i]);
    out.times.push(time * 1000);
    out.low.push(low);
    out.mid.push(mid);
    out.high.push(high);
    out.total.push(num(h.cloud_cover?.[i]) ?? Math.max(low, mid, high));
    out.visibility.push(vis);
    out.fog.push(code === 45 || code === 48 || (vis !== null && vis < 1000));
  });
  return out.times.length ? out : null;
}

const cache = new Map<string, { at: number; data: Promise<Forecast | null> }>();

/** The forecast at a place, rounded to about a kilometre, kept for half an hour. Null when offline or refused. */
export function fetchForecast(lat: number, lon: number): Promise<Forecast | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < HOUR / 2) return hit.data;
  const url = `${URL}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=${FIELDS}&timeformat=unixtime&past_days=1&forecast_days=16`;
  const data = fetch(url)
    .then((r) => (r.ok ? r.json() : null))
    .then(parseForecast)
    .catch(() => null);
  cache.set(key, { at: Date.now(), data });
  // A failure is not kept: try again next time.
  data.then((d) => d || cache.delete(key));
  return data;
}

/** The forecast's hour covering an instant (the hour starting at or just before it), or −1 outside it. */
export function hourIndex(f: Forecast, ms: number): number {
  if (!f.times.length || ms < f.times[0] - HOUR / 2 || ms > f.times[f.times.length - 1] + HOUR) return -1;
  let lo = 0;
  let hi = f.times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (f.times[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface CloudSummary {
  /** Average cover over the span's hours, percent. */
  low: number;
  mid: number;
  high: number;
  /** Hours with little cloud in all (total under 30%), and hours forecast. */
  clearHours: number;
  hours: number;
  fog: boolean;
  /** Low cloud or fog with clear sky above it: an inversion, which higher ground may be above. */
  inversion: boolean;
}

/** The forecast over spans of time (the night's dark hours, say); null when none of it is forecast. */
export function summarize(f: Forecast, spans: { start: number; end: number }[]): CloudSummary | null {
  const idx: number[] = [];
  f.times.forEach((t, i) => {
    if (spans.some((s) => t + HOUR / 2 >= s.start && t + HOUR / 2 <= s.end)) idx.push(i);
  });
  if (!idx.length) return null;
  const avg = (a: number[]) => idx.reduce((s, i) => s + a[i], 0) / idx.length;
  const low = avg(f.low);
  const mid = avg(f.mid);
  const high = avg(f.high);
  const fog = idx.some((i) => f.fog[i]);
  return {
    low,
    mid,
    high,
    clearHours: idx.filter((i) => f.total[i] < 30).length,
    hours: idx.length,
    fog,
    inversion: (low >= 60 || fog) && mid < 30 && high < 50,
  };
}

export const WEATHER_CREDIT = 'Weather: Open-Meteo.com (CC BY 4.0).';
