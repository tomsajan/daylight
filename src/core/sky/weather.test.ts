import { describe, expect, it } from 'vitest';
import { hourIndex, parseForecast, summarize } from './weather';

const T0 = Date.UTC(2026, 11, 13, 18) / 1000;
const hours = (n: number) => Array.from({ length: n }, (_, i) => T0 + i * 3600);

describe('weather', () => {
  it('reads Open-Meteo hours, dropping those past the model’s reach, and spots fog', () => {
    const f = parseForecast({
      elevation: 205,
      hourly: {
        time: hours(4),
        cloud_cover: [100, 20, 0, null],
        cloud_cover_low: [100, 10, 0, null],
        cloud_cover_mid: [50, 5, 0, null],
        cloud_cover_high: [0, 20, 0, null],
        visibility: [24000, 500, null, null],
        weather_code: [45, 3, 0, null],
      },
    })!;
    expect(f.times).toEqual(hours(3).map((t) => t * 1000));
    expect(f.fog).toEqual([true, true, false]);
    expect(f.visibility[2]).toBeNull();
    expect(f.elevation).toBe(205);
    expect(parseForecast({ error: true })).toBeNull();
    expect(parseForecast(null)).toBeNull();
  });

  it('finds the hour covering an instant, and none outside the forecast', () => {
    const f = parseForecast({ hourly: { time: hours(3), cloud_cover_low: [0, 0, 0], cloud_cover_mid: [0, 0, 0], cloud_cover_high: [0, 0, 0] } })!;
    expect(hourIndex(f, T0 * 1000 + 30 * 60_000)).toBe(0);
    expect(hourIndex(f, T0 * 1000 + 61 * 60_000)).toBe(1);
    expect(hourIndex(f, T0 * 1000 + 3 * 3_600_000 - 1)).toBe(2);
    expect(hourIndex(f, T0 * 1000 - 3 * 3_600_000)).toBe(-1);
    expect(hourIndex(f, T0 * 1000 + 10 * 3_600_000)).toBe(-1);
  });

  it('calls low cloud under a clear sky an inversion, and a sky full of cloud not', () => {
    const make = (low: number, mid: number, high: number) =>
      parseForecast({ hourly: { time: hours(6), cloud_cover_low: Array(6).fill(low), cloud_cover_mid: Array(6).fill(mid), cloud_cover_high: Array(6).fill(high) } })!;
    const span = [{ start: T0 * 1000, end: (T0 + 6 * 3600) * 1000 }];
    const inversion = summarize(make(95, 5, 10), span)!;
    expect(inversion.inversion).toBe(true);
    expect(inversion.hours).toBe(6);
    expect(inversion.clearHours).toBe(0);
    expect(summarize(make(95, 80, 90), span)!.inversion).toBe(false);
    const clear = summarize(make(0, 0, 10), span)!;
    expect(clear.clearHours).toBe(6);
    expect(clear.inversion).toBe(false);
    expect(summarize(make(0, 0, 0), [{ start: 0, end: 1000 }])).toBeNull();
  });
});
