/**
 * The air above a place, hour by hour, from Open-Meteo's pressure levels (free, no key): the
 * temperature, humidity and cloud at heights from the ground up to about 3 km. From it, where a
 * layer of low cloud or fog ends, and whether there is an inversion, the warm lid over cold air
 * in the valleys that holds fog and stratus down. Ground higher than the cloud's top is under a
 * clear sky (if nothing higher up covers it).
 *
 * The levels are about 200-250 m apart near the ground, so the heights found are good to a
 * hundred metres or two; the model's own ground is smoothed over a few kilometres.
 */

export const LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 700] as const;

/** One pressure level: its height, metres above sea level; temperature, °C; humidity and cloud, percent. */
export interface Level {
  z: number;
  t: number;
  rh: number;
  cc: number;
}

export interface ProfileHour {
  /** The hour, UTC ms. */
  time: number;
  /** 2 m temperature and humidity; null where the model gives none. */
  t2: number | null;
  rh2: number | null;
  /** Cloud cover at the place, percent. */
  low: number;
  mid: number;
  high: number;
  fog: boolean;
  /** The levels above the model's ground, lowest first. */
  levels: Level[];
}

export interface Profile {
  /** The model's ground height at the point, metres. */
  ground: number;
  hours: ProfileHour[];
}

const HOUR = 3_600_000;
const URL = 'https://api.open-meteo.com/v1/forecast';
const SURFACE = 'temperature_2m,relative_humidity_2m,cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,weather_code';
const LEVEL_FIELDS = ['temperature', 'relative_humidity', 'cloud_cover', 'geopotential_height'] as const;
const FIELDS = [SURFACE, ...LEVEL_FIELDS.flatMap((f) => LEVELS.map((l) => `${f}_${l}hPa`))].join(',');

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Open-Meteo's answer, with unix-time hours, into a profile; null when it is not one. */
export function parseProfile(json: unknown): Profile | null {
  const h = (json as { hourly?: Record<string, unknown[]> })?.hourly;
  if (!h || !Array.isArray(h.time)) return null;
  const ground = num((json as { elevation?: unknown }).elevation) ?? 0;
  const hours: ProfileHour[] = [];
  h.time.forEach((t, i) => {
    const time = num(t);
    const low = num(h.cloud_cover_low?.[i]);
    if (time === null || low === null) return;
    const levels: Level[] = [];
    for (const l of LEVELS) {
      const z = num(h[`geopotential_height_${l}hPa`]?.[i]);
      const tl = num(h[`temperature_${l}hPa`]?.[i]);
      const rh = num(h[`relative_humidity_${l}hPa`]?.[i]);
      // Levels under the ground are extrapolated by the model: of no use here.
      if (z === null || tl === null || rh === null || z <= ground + 20) continue;
      levels.push({ z, t: tl, rh, cc: num(h[`cloud_cover_${l}hPa`]?.[i]) ?? 0 });
    }
    levels.sort((a, b) => a.z - b.z);
    const vis = num(h.visibility?.[i]);
    const code = num(h.weather_code?.[i]);
    hours.push({
      time: time * 1000,
      t2: num(h.temperature_2m?.[i]),
      rh2: num(h.relative_humidity_2m?.[i]),
      low,
      mid: num(h.cloud_cover_mid?.[i]) ?? 0,
      high: num(h.cloud_cover_high?.[i]) ?? 0,
      fog: code === 45 || code === 48 || (vis !== null && vis < 1000),
      levels,
    });
  });
  return hours.length ? { ground, hours } : null;
}

/** Open-Meteo's hour parameter: "2026-12-13T18:00", UTC. */
export const isoHour = (ms: number) => new Date(Math.floor(ms / HOUR) * HOUR).toISOString().slice(0, 16);

const cache = new Map<string, { at: number; data: Promise<Profile | null> }>();

/** The profile at a place over a span of time (a night), kept for half an hour. Null when offline or refused. */
export function fetchProfile(lat: number, lon: number, start: number, end: number): Promise<Profile | null> {
  const from = isoHour(start);
  const to = isoHour(end + HOUR - 1);
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}|${from}|${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < HOUR / 2) return hit.data;
  const url = `${URL}?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&hourly=${FIELDS}&timeformat=unixtime&start_hour=${from}&end_hour=${to}`;
  const data = fetch(url)
    .then((r) => (r.ok ? r.json() : null))
    .then(parseProfile)
    .catch(() => null);
  cache.set(key, { at: Date.now(), data });
  data.then((d) => d || cache.delete(key));
  return data;
}

/** The profile's hour covering an instant, or null outside it. */
export function profileHour(p: Profile, ms: number): ProfileHour | null {
  let best: ProfileHour | null = null;
  for (const h of p.hours) if (h.time <= ms && ms < h.time + HOUR) best = h;
  return best;
}

export interface Layering {
  /**
   * The low cloud or fog: its base and top, metres above sea level. `open` when no top was found
   * below 3 km; `guessed` when the levels show no cloud and the top is taken from the inversion.
   */
  cloud: { base: number; top: number; open: boolean; guessed: boolean } | null;
  /** The lowest inversion: where the air starts to warm going up, where it stops, and by how much, °C. */
  inversion: { base: number; top: number; strength: number } | null;
  /**
   * - `clear`: no low cloud or fog to get above;
   * - `above`: low cloud or fog with a top that higher ground can be above (`line`);
   * - `deep`: low cloud too deep to get above;
   * - `valley`: no cloud yet, but damp air under an inversion: fog may form in the valleys below `line`.
   */
  verdict: 'clear' | 'above' | 'deep' | 'valley';
  /** The height to be above, metres; null for `clear` and `deep`. */
  line: number | null;
  /** Mid or high cloud over the top of it all: higher ground would still be under cloud. */
  cloudAbove: boolean;
}

/** Highest that low cloud's top is looked for, and a cloud still going on there is too deep to escape. */
const CEILING = 3000;
/**
 * Humidity over ice where it is below freezing, percent: the models give it over water, and
 * below freezing air saturated over ice reads only 90-95% over water, yet clouds and fog form.
 */
export function iceHumidity(rh: number, t: number): number {
  if (t >= 0) return rh;
  // The ratio of the saturation pressures over water and over ice (Magnus formulas).
  return rh * Math.exp((17.62 * t) / (243.12 + t) - (22.46 * t) / (272.62 + t));
}
/** Damp enough to be in the cloud. */
const moist = (l: Level) => l.cc >= 30 || iceHumidity(l.rh, l.t) >= 92;
/** The height where the humidity falls through 90% between a damp level and the dry one above it. */
function dryAt(a: Level, b: Level): number {
  const ra = iceHumidity(a.rh, a.t);
  const rb = iceHumidity(b.rh, b.t);
  const f = ra > 90 && rb < 90 ? (ra - 90) / (ra - rb) : 0.5;
  return a.z + f * (b.z - a.z);
}

/** Where the low cloud and the inversion are in an hour's profile above ground at `ground` metres. */
export function layering(h: ProfileHour, ground: number): Layering {
  // The models flag fog by low visibility even in dry air on hilltops: fog needs damp air as well.
  const fog = h.fog && (h.rh2 === null || h.rh2 >= 90);
  const surface: Level = { z: ground, t: h.t2 ?? h.levels[0]?.t ?? 0, rh: h.rh2 ?? 0, cc: fog ? 100 : 0 };
  const pts = [surface, ...h.levels.filter((l) => l.z > ground + 30 && l.z < CEILING + 1000)];

  // The lowest inversion under the ceiling, at least a degree strong.
  let inversion: Layering['inversion'] = null;
  let baseAt = -1;
  for (let k = 0; k + 1 < pts.length && pts[k].z < CEILING && !inversion; k++) {
    if (pts[k + 1].t - pts[k].t <= 0.2) continue;
    let j = k + 1;
    while (j + 1 < pts.length && pts[j + 1].t > pts[j].t) j++;
    const strength = pts[j].t - pts[k].t;
    if (strength >= 1) {
      inversion = { base: pts[k].z, top: pts[j].z, strength };
      baseAt = k;
    }
    k = j - 1;
  }

  /** The top of the damp layer reaching up from point i. */
  const topFrom = (i: number) => {
    let j = i;
    while (j + 1 < pts.length && moist(pts[j + 1])) j++;
    const b = pts[j + 1];
    return !b || pts[j].z >= CEILING ? { top: pts[j].z, open: true } : { top: dryAt(pts[j], b), open: false };
  };

  const cloudAbove = h.mid >= 50 || h.high >= 70;
  const lowCloud = h.low >= 30 || fog;
  let cloud: Layering['cloud'] = null;
  if (lowCloud) {
    const i0 = pts.findIndex((p, i) => p.z < CEILING && (i === 0 ? fog : moist(p)));
    if (i0 >= 0) {
      let { top, open } = topFrom(i0);
      // Under an inversion the cold air is stirred up to its base, and fog or stratus in it fills it to there,
      // though the levels may show a drier patch in between: the top is then at the base, or above it when the
      // base is damp. The base is the same height across a region; the top of the damp air at the ground is not.
      if (!open && inversion && baseAt > i0 && inversion.strength >= 2 && inversion.base > top) {
        ({ top, open } = moist(pts[baseAt]) ? topFrom(baseAt) : { top: inversion.base, open: false });
      }
      cloud = { base: pts[i0].z, top, open, guessed: false };
    } else if (inversion) {
      // Too thin for the levels to show: stratus and fog sit under the inversion, their top near its base.
      const top = inversion.base > ground + 50 ? inversion.base : inversion.top;
      cloud = { base: ground, top, open: false, guessed: true };
    }
  }

  if (cloud) {
    const deep = cloud.open || cloud.top >= CEILING - 500;
    return { cloud, inversion, verdict: deep ? 'deep' : 'above', line: deep ? null : cloud.top, cloudAbove };
  }
  if (!lowCloud && inversion && inversion.base < ground + 300 && (h.rh2 ?? 0) >= 90)
    return { cloud, inversion, verdict: 'valley', line: inversion.top, cloudAbove };
  return { cloud, inversion, verdict: 'clear', line: null, cloudAbove };
}

/** The usual height to be above over spans of time (the dark hours): the median of the hours that have one. */
export function lineOver(p: Profile, spans: { start: number; end: number }[]): number | null {
  const lines = p.hours
    .filter((h) => spans.some((s) => h.time + HOUR / 2 >= s.start && h.time + HOUR / 2 <= s.end))
    .map((h) => layering(h, p.ground).line)
    .filter((l): l is number => l !== null)
    .sort((a, b) => a - b);
  return lines.length ? lines[Math.floor(lines.length / 2)] : null;
}
