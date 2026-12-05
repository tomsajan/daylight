import { describe, expect, it } from 'vitest';
import { LEVELS, iceHumidity, layering, lineOver, parseProfile, profileHour, type Level, type ProfileHour } from './profile';
import { fetchGrid, gridHour, gridPixels, latticeCorners, latticeFor, parseSeries, strength, type Grid } from './cloudgrid';
import { compassPoint, nearestAbove, tilesAround } from '../terrain/above';
import { destination } from '../terrain/horizon';

const T0 = Date.UTC(2026, 11, 13, 18);
const HOUR = 3_600_000;

const level = (z: number, t: number, rh: number, cc = 0): Level => ({ z, t, rh, cc });
const hour = (levels: Level[], o: Partial<ProfileHour> = {}): ProfileHour => ({ time: T0, t2: 0, rh2: 80, low: 0, mid: 0, high: 0, fog: false, levels, ...o });

/** Stratus from 500 to about 950 m under an inversion, dry and warm above. */
const stratus = [level(300, 1, 100, 100), level(510, 0, 99, 100), level(720, -1, 98, 90), level(935, 0, 80, 10), level(1150, 3, 40), level(1600, 1, 35), level(2100, -2, 30)];

describe('the air above a place', () => {
  it('reads Open-Meteo’s levels, leaving out those under the model’s ground', () => {
    const hourly: Record<string, unknown[]> = { time: [T0 / 1000, T0 / 1000 + 3600], cloud_cover_low: [90, null], visibility: [800, null], weather_code: [3, null], temperature_2m: [1, null] };
    LEVELS.forEach((l, i) => {
      hourly[`geopotential_height_${l}hPa`] = [100 + i * 250, null];
      hourly[`temperature_${l}hPa`] = [5 - i, null];
      hourly[`relative_humidity_${l}hPa`] = [90, null];
      hourly[`cloud_cover_${l}hPa`] = [null, null];
    });
    const p = parseProfile({ elevation: 400, hourly })!;
    expect(p.ground).toBe(400);
    expect(p.hours).toHaveLength(1);
    const h = p.hours[0];
    expect(h.fog).toBe(true);
    expect(h.levels[0].z).toBe(600);
    expect(h.levels.every((l) => l.cc === 0)).toBe(true);
    expect(profileHour(p, T0 + 59 * 60_000)).toBe(h);
    expect(profileHour(p, T0 + HOUR)).toBeNull();
    expect(parseProfile({ error: true })).toBeNull();
  });

  it('finds the top of stratus under an inversion, and the inversion over it', () => {
    const l = layering(hour(stratus, { low: 100, t2: 1, rh2: 100 }), 250);
    expect(l.verdict).toBe('above');
    expect(l.cloud!.base).toBe(300);
    expect(l.cloud!.top).toBeGreaterThan(720);
    expect(l.cloud!.top).toBeLessThan(935);
    expect(l.inversion).toEqual({ base: 720, top: 1150, strength: 4 });
    expect(l.line).toBe(l.cloud!.top);
    expect(l.cloudAbove).toBe(false);
    expect(layering(hour(stratus, { low: 100, mid: 80 }), 250).cloudAbove).toBe(true);
  });

  it('puts shallow fog’s top under the first dry level, and low cloud the levels miss at the inversion', () => {
    const dry = [level(500, 4, 60), level(720, 6, 40), level(935, 5, 35), level(1150, 3, 30)];
    const fog = layering(hour(dry, { fog: true, t2: -1, rh2: 100 }), 280);
    expect(fog.inversion).toEqual({ base: 280, top: 720, strength: 7 });
    expect(fog.cloud!.top).toBeGreaterThan(280);
    expect(fog.cloud!.top).toBeLessThan(500);
    expect(fog.verdict).toBe('above');
    const thin = layering(hour(dry, { low: 80, t2: -1, rh2: 90 }), 280);
    expect(thin.cloud).toEqual({ base: 280, top: 720, open: false, guessed: true });
  });

  it('fills fog under an inversion up to its base, though a level in between is drier', () => {
    // Turnov, 6 Dec 2026 01:00: fog at the ground, drier at 316 m, near saturation over ice at 514 m, warm above.
    const levels = [level(316, -4.8, 80), level(514, -6.3, 88, 4), level(718, -1.1, 57), level(935, -0.6, 51), level(1157, -0.2, 51), level(1381, 1.3, 49)];
    const l = layering(hour(levels, { fog: true, low: 100, t2: -4.4, rh2: 100 }), 282);
    expect(l.inversion!.base).toBe(514);
    expect(l.line).toBeGreaterThan(514);
    expect(l.line).toBeLessThan(600);
    // A hilltop cell above the levels' damp air gets about the same height, not its own ground.
    const hill = layering(hour(levels.slice(2), { fog: true, low: 100, t2: -6.2, rh2: 100 }), 579);
    expect(hill.line).toBeGreaterThan(579);
    expect(hill.line).toBeLessThan(718);
    // Fog flagged in dry air is not fog.
    expect(layering(hour(levels.slice(4), { fog: true, low: 0, t2: -1.7, rh2: 54 }), 885).verdict).toBe('clear');
  });

  it('reads humidity over ice below freezing', () => {
    expect(iceHumidity(88, -6.3)).toBeCloseTo(93.7, 0);
    expect(iceHumidity(80, 5)).toBe(80);
  });

  it('calls cloud going on past 3 km too deep to get above', () => {
    const wet = [500, 1000, 1500, 2000, 2500, 3100].map((z) => level(z, -z / 200, 98, 100));
    const l = layering(hour(wet, { low: 100, mid: 100 }), 300);
    expect(l.verdict).toBe('deep');
    expect(l.line).toBeNull();
  });

  it('warns of valley fog under an inversion with damp air, and sees nothing to escape on a dry night', () => {
    const lid = [level(500, 3, 70), level(720, 4, 50), level(935, 2, 40)];
    const valley = layering(hour(lid, { t2: -2, rh2: 95 }), 300);
    expect(valley.verdict).toBe('valley');
    expect(valley.line).toBe(720);
    expect(layering(hour(lid, { t2: -2, rh2: 60 }), 300).verdict).toBe('clear');
    expect(layering(hour([level(500, 3, 50), level(900, 0, 40)], { t2: 5 }), 300).inversion).toBeNull();
  });

  it('takes the middle height over the night', () => {
    const p = { ground: 250, hours: [0, 1, 2].map((k) => hour(stratus.map((l, i) => (i === 3 ? { ...l, z: l.z + k * 100 } : l)), { time: T0 + k * HOUR, low: 100 })) };
    const all = p.hours.map((h) => layering(h, 250).line!);
    expect(lineOver(p, [{ start: T0, end: T0 + 3 * HOUR }])).toBe(all[1]);
    expect(lineOver(p, [{ start: 0, end: 1 }])).toBeNull();
  });
});

describe('the cloud map', () => {
  it('lays a grid over the view with points beyond its edges, coarser for a larger view', () => {
    const l = latticeFor({ south: 50.52, west: 15.0, north: 50.9, east: 15.6 })!;
    expect(l.step).toBe(0.05);
    expect(l.lonStep).toBeCloseTo(0.075);
    expect(l.lat0).toBeLessThanOrEqual(50.52);
    expect(l.lat0 + (l.rows - 1) * l.step).toBeGreaterThanOrEqual(50.9);
    expect(l.lon0 + (l.cols - 1) * l.lonStep).toBeGreaterThanOrEqual(15.6);
    expect(latticeFor({ south: 48, west: 12, north: 51.5, east: 19 })!.step).toBe(0.4);
    expect(latticeFor({ south: 48, west: 12, north: 51.5, east: 19 }, 10)!.step).toBe(0.8);
    expect(latticeFor({ south: -60, west: -180, north: 70, east: 180 })).toBeNull();
    const [nw, , se] = latticeCorners(l);
    expect(nw[0]).toBeCloseTo(l.lon0 - l.lonStep / 2);
    expect(se[1]).toBeCloseTo(l.lat0 - l.step / 2);
  });

  it('reads a point’s hours into place, and colours a layer by its strength', () => {
    const s = parseSeries(
      { hourly: { time: [T0 / 1000 + 3600, T0 / 1000 + 7200], cloud_cover_low: [80, 0], cloud_cover_mid: [0, 0], cloud_cover_high: [0, 100], visibility: [150, 30000], weather_code: [45, 0], precipitation: [0, 3] } },
      T0,
      3,
    )!;
    expect(s.low).toEqual([NaN, 80, 0]);
    expect(strength(s, 1, 'low')).toBe(0.8);
    expect(strength(s, 1, 'fog')).toBe(1);
    expect(strength(s, 2, 'fog')).toBe(0);
    expect(strength(s, 2, 'rain')).toBe(1);
    expect(strength(s, 1, 'rain')).toBe(0);
    expect(strength(s, 2, 'higher')).toBeCloseTo(0.8);
    expect(parseSeries({ hourly: { time: [] } }, T0, 3)).toBeNull();

    const lattice = { step: 0.1, lonStep: 0.15, lat0: 50, lon0: 15, rows: 2, cols: 1 };
    const g: Grid = { lattice, start: T0, hours: 3, points: [s, null] };
    const px = gridPixels(g, 1, 'low', 1)!;
    // The top row is the northern point, which has no forecast.
    expect(px[3]).toBe(0);
    expect(px[7]).toBe(204);
    expect(gridPixels(g, 3, 'low')).toBeNull();
    expect(gridHour(g, T0 + 2.5 * HOUR)).toBe(2);
    expect(gridHour(g, T0 - 1)).toBe(-1);
  });

  it('asks only for the points it does not have yet', async () => {
    const calls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      calls.push(url);
      const lats = new URL(url).searchParams.get('latitude')!.split(',');
      const one = { hourly: { time: [T0 / 1000], cloud_cover_low: [50] } };
      return { ok: true, json: async () => (lats.length === 1 ? one : lats.map(() => one)) } as Response;
    }) as typeof fetch;
    try {
      const a = { step: 0.1, lonStep: 0.15, lat0: 40, lon0: 10, rows: 2, cols: 2 };
      const g = (await fetchGrid(a, T0, T0 + HOUR))!;
      expect(g.points.every((p) => p?.low[0] === 50)).toBe(true);
      await fetchGrid({ ...a, cols: 3 }, T0, T0 + HOUR);
      expect(calls).toHaveLength(2);
      expect(new URL(calls[1]).searchParams.get('latitude')!.split(',')).toHaveLength(2);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe('the nearest ground above', () => {
  // A plain at 300 m with a hill 1000 m high 10 km to the north-east.
  const hill = destination(50, 15, 45, 10_000);
  const elevation = (lat: number, lon: number) => {
    const dy = (lat - hill.lat) * 111_000;
    const dx = (lon - hill.lon) * 111_000 * Math.cos((50 * Math.PI) / 180);
    return 300 + 700 * Math.exp(-(dx * dx + dy * dy) / (2 * 2000 ** 2));
  };

  it('walks out until the ground is high enough', () => {
    const s = nearestAbove(elevation, 50, 15, 800, 30_000)!;
    expect(s.distance).toBeGreaterThan(7000);
    expect(s.distance).toBeLessThan(10_000);
    expect(compassPoint(s.bearing)).toBe('NE');
    expect(s.height).toBeGreaterThanOrEqual(800);
    expect(nearestAbove(elevation, 50, 15, 1200, 30_000)).toBeNull();
    expect(nearestAbove(elevation, 50, 15, 200, 30_000)!.distance).toBe(0);
  });

  it('names the tiles around a point', () => {
    const keys = tilesAround(50, 15, 30_000, 9);
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(keys.every((k) => k.startsWith('9/'))).toBe(true);
    expect(compassPoint(350)).toBe('N');
  });
});
