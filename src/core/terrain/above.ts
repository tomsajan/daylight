/**
 * The nearest ground above a height: where to drive to get above a layer of fog or low cloud.
 */

import { destination } from './horizon';
import { tileKey, tilePosition } from './tiles';

export interface Spot {
  lat: number;
  lon: number;
  /** Metres above sea level. */
  height: number;
  /** From the start, metres and degrees east of north. */
  distance: number;
  bearing: number;
}

/** The elevation tiles at `zoom` covering a circle of `radius` metres around a point, as "z/x/y". */
export function tilesAround(lat: number, lon: number, radius: number, zoom: number): string[] {
  const n = destination(lat, lon, 0, radius);
  const s = destination(lat, lon, 180, radius);
  const e = destination(lat, lon, 90, radius);
  const w = destination(lat, lon, 270, radius);
  const a = tilePosition(n.lat, w.lon, zoom);
  const b = tilePosition(s.lat, e.lon, zoom);
  const keys: string[] = [];
  for (let x = Math.floor(a.x); x <= Math.floor(b.x); x++) for (let y = Math.floor(a.y); y <= Math.floor(b.y); y++) keys.push(tileKey(zoom, x, y));
  return keys;
}

/**
 * The nearest point within `radius` metres whose ground is at least `height` metres above sea
 * level, read in rings `step` metres apart; null when there is none.
 */
export function nearestAbove(elevation: (lat: number, lon: number) => number, lat: number, lon: number, height: number, radius: number, step = 400): Spot | null {
  if (elevation(lat, lon) >= height) return { lat, lon, height: elevation(lat, lon), distance: 0, bearing: 0 };
  for (let r = step; r <= radius; r += step) {
    // Points about a step apart round the ring; of those above, the highest.
    const n = Math.max(8, Math.ceil((2 * Math.PI * r) / step));
    let best: Spot | null = null;
    for (let i = 0; i < n; i++) {
      const bearing = (i * 360) / n;
      const p = destination(lat, lon, bearing, r);
      const h = elevation(p.lat, p.lon);
      if (h >= height && (!best || h > best.height)) best = { ...p, height: h, distance: r, bearing };
    }
    if (best) return best;
  }
  return null;
}

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** "NE" for 45°. */
export const compassPoint = (bearing: number) => POINTS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
