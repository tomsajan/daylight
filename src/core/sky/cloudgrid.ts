/**
 * The cloud forecast over an area, for the map: Open-Meteo at the points of a regular grid of
 * latitude and longitude (all in one request), hour by hour through a night, and coloured as a
 * picture of a few pixels that the map stretches over the area and blends between the points.
 *
 * The grid's points are fixed steps of latitude and longitude, so panning the map reuses the
 * points already fetched; only new ones are asked for.
 */

import { isoHour } from './profile';

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Points at lat0 + i·step, lon0 + j·lonStep, rows from the south. */
export interface Lattice {
  step: number;
  lonStep: number;
  lat0: number;
  lon0: number;
  rows: number;
  cols: number;
}

const STEPS = [0.05, 0.1, 0.2, 0.4, 0.8, 1.6];

/**
 * The finest grid with at most `max` points a side that covers the bounds and a point beyond; null
 * for an area too large to cover that way.
 */
export function latticeFor(b: Bounds, max = 14): Lattice | null {
  const mid = Math.abs((b.south + b.north) / 2);
  // About square on the ground: a degree of longitude is shorter away from the equator.
  const stretch = Math.max(1, Math.round(2 / Math.cos((Math.min(mid, 70) * Math.PI) / 180)) / 2);
  for (const step of STEPS) {
    const lonStep = step * stretch;
    const i0 = Math.floor(b.south / step);
    const i1 = Math.ceil(b.north / step);
    const j0 = Math.floor(b.west / lonStep);
    const j1 = Math.ceil(b.east / lonStep);
    const rows = i1 - i0 + 1;
    const cols = j1 - j0 + 1;
    if (rows <= max && cols <= max) return { step, lonStep, lat0: i0 * step, lon0: j0 * lonStep, rows, cols };
  }
  return null;
}

/** The corners of the picture, west-north first and round clockwise, each pixel centred on its point. */
export function latticeCorners(l: Lattice): [[number, number], [number, number], [number, number], [number, number]] {
  const west = l.lon0 - l.lonStep / 2;
  const east = l.lon0 + (l.cols - 0.5) * l.lonStep;
  const south = l.lat0 - l.step / 2;
  const north = l.lat0 + (l.rows - 0.5) * l.step;
  return [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ];
}

/** A point's forecast through the hours asked for; NaN where there is none. */
export interface Series {
  low: number[];
  mid: number[];
  high: number[];
  /** Metres. */
  visibility: number[];
  code: number[];
  /** Millimetres in the hour before. */
  precipitation: number[];
}

export interface Grid {
  lattice: Lattice;
  /** UTC ms of the first hour; one an hour after it. */
  start: number;
  hours: number;
  /** Row by row from the south; null where the point has no forecast. */
  points: (Series | null)[];
}

const HOUR = 3_600_000;
const URL = 'https://api.open-meteo.com/v1/forecast';
const FIELDS = 'cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,weather_code,precipitation';

/** One location of Open-Meteo's answer into a series of `hours` hours from `start`. */
export function parseSeries(json: unknown, start: number, hours: number): Series | null {
  const h = (json as { hourly?: Record<string, unknown[]> })?.hourly;
  if (!h || !Array.isArray(h.time)) return null;
  const blank = () => new Array<number>(hours).fill(NaN);
  const s: Series = { low: blank(), mid: blank(), high: blank(), visibility: blank(), code: blank(), precipitation: blank() };
  let any = false;
  h.time.forEach((t, k) => {
    if (typeof t !== 'number') return;
    const i = Math.round((t * 1000 - start) / HOUR);
    if (i < 0 || i >= hours) return;
    const keys: [keyof Series, string][] = [
      ['low', 'cloud_cover_low'],
      ['mid', 'cloud_cover_mid'],
      ['high', 'cloud_cover_high'],
      ['visibility', 'visibility'],
      ['code', 'weather_code'],
      ['precipitation', 'precipitation'],
    ];
    for (const [key, field] of keys) {
      const v = h[field]?.[k];
      if (typeof v === 'number' && Number.isFinite(v)) {
        s[key][i] = v;
        if (key === 'low') any = true;
      }
    }
  });
  return any ? s : null;
}

/** Points fetched, by place and hours, for half an hour. */
const cache = new Map<string, { at: number; series: Series | null }>();
const MAX_PER_REQUEST = 200;

/**
 * The forecast at the grid's points over the hours from `start` to `end`; points not fetched yet
 * are asked for together. Null when none could be had (offline, refused, or past the forecast).
 */
export async function fetchGrid(lattice: Lattice, start: number, end: number, signal?: AbortSignal): Promise<Grid | null> {
  const first = Math.floor(start / HOUR) * HOUR;
  const hours = Math.max(1, Math.ceil((end - first) / HOUR));
  const span = `${isoHour(first)}|${hours}`;
  const coords: { lat: number; lon: number; key: string }[] = [];
  for (let i = 0; i < lattice.rows; i++)
    for (let j = 0; j < lattice.cols; j++) {
      const lat = lattice.lat0 + i * lattice.step;
      const lon = lattice.lon0 + j * lattice.lonStep;
      coords.push({ lat, lon, key: `${lat.toFixed(3)},${lon.toFixed(3)}|${span}` });
    }
  const fresh = (key: string) => {
    const hit = cache.get(key);
    return hit && Date.now() - hit.at < HOUR / 2;
  };
  const missing = coords.filter((c) => !fresh(c.key));
  let failed = false;
  for (let k = 0; k < missing.length; k += MAX_PER_REQUEST) {
    const batch = missing.slice(k, k + MAX_PER_REQUEST);
    const url =
      `${URL}?latitude=${batch.map((c) => c.lat.toFixed(3)).join(',')}&longitude=${batch.map((c) => c.lon.toFixed(3)).join(',')}` +
      `&hourly=${FIELDS}&timeformat=unixtime&start_hour=${isoHour(first)}&end_hour=${isoHour(first + (hours - 1) * HOUR)}`;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) {
        failed = true;
        continue;
      }
      const json = await res.json();
      // One location comes back as an object, more as a list.
      const list: unknown[] = Array.isArray(json) ? json : [json];
      batch.forEach((c, i) => cache.set(c.key, { at: Date.now(), series: parseSeries(list[i], first, hours) }));
    } catch (e) {
      if (signal?.aborted) throw e;
      failed = true;
    }
  }
  const points = coords.map((c) => cache.get(c.key)?.series ?? null);
  if (failed && points.every((p) => !p)) return null;
  return points.some((p) => p) ? { lattice, start: first, hours, points } : null;
}

export type GridLayer = 'low' | 'higher' | 'fog' | 'rain';

/** Each layer's colour; its strength goes into the alpha. */
export const LAYER_COLOURS: Record<GridLayer, [number, number, number]> = {
  low: [225, 30, 40],
  higher: [150, 70, 230],
  fog: [235, 40, 200],
  rain: [30, 110, 255],
};

/** How strongly a layer shows at a point and hour, 0-1. */
export function strength(s: Series, i: number, layer: GridLayer): number {
  switch (layer) {
    case 'low':
      return s.low[i] / 100;
    case 'higher':
      return Math.max(s.mid[i], s.high[i] * 0.8) / 100;
    case 'fog': {
      const v = s.visibility[i];
      const code = s.code[i] === 45 || s.code[i] === 48 ? 0.7 : 0;
      // Full under 200 m, none from 5 km, even steps of the logarithm between.
      const byVis = Number.isFinite(v) ? Math.min(1, Math.max(0, Math.log(5000 / Math.max(v, 1)) / Math.log(5000 / 200))) : 0;
      return Math.max(code, byVis);
    }
    case 'rain': {
      const p = s.precipitation[i];
      // A trace shows faintly, 2 mm an hour fully.
      return p >= 0.05 ? Math.min(1, 0.25 + (0.75 * p) / 2) : 0;
    }
  }
}

/** The picture of a layer at an hour of the grid: RGBA, the top row north; null where the hour is outside it. */
export function gridPixels(g: Grid, hour: number, layer: GridLayer, opacity = 0.8): Uint8ClampedArray | null {
  if (hour < 0 || hour >= g.hours) return null;
  const { rows, cols } = g.lattice;
  const out = new Uint8ClampedArray(rows * cols * 4);
  const [r, gr, b] = LAYER_COLOURS[layer];
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const s = g.points[i * cols + j];
      const v = s ? strength(s, hour, layer) : NaN;
      const o = ((rows - 1 - i) * cols + j) * 4;
      out[o] = r;
      out[o + 1] = gr;
      out[o + 2] = b;
      out[o + 3] = Number.isFinite(v) ? Math.round(255 * opacity * v) : 0;
    }
  return out;
}

/** The grid's hour covering an instant, or −1 outside it. */
export const gridHour = (g: Grid, ms: number) => {
  const i = Math.floor((ms - g.start) / HOUR);
  return i >= 0 && i < g.hours ? i : -1;
};
