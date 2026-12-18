/**
 * The major annual meteor showers: where their radiants are, when they peak and how many meteors
 * to expect in an hour from a place, given the radiant's altitude, twilight and the Moon.
 *
 * Peaks, radiants, speeds, ZHRs and population indices from the International Meteor
 * Organization's working list; the activity profiles, ZHR(λ) = ZHR · 10^(−B·|λ − λmax|), with B
 * from Jenniskens (1994), rounded. Solar longitudes are J2000, as the IMO gives them.
 *
 * The hourly rate seen by one observer: HR = ZHR · sin(radiant altitude) · r^(LM − 6.5), where LM
 * is the faintest star the sky shows (the place's best, less twilight and moonlight).
 */
import { Body, GeoVector, RotateVector, Rotation_EQJ_ECL } from 'astronomy-engine';
import { astroTime, bodyLight, sinAltitude, skyFrame, type Frame, type Site, type Vec3 } from './frame';
import { unitVector } from './catalog';
import { moonTrack } from './night';
import { sunAltitude } from '../astro/sun';

const DEG = 180 / Math.PI;
const DAY = 86_400_000;
/** The Sun's mean motion along the ecliptic, degrees per day. */
const SUN_RATE = 360 / 365.2422;

export interface Shower {
  /** IAU code: GEM, PER, … */
  id: string;
  name: string;
  /** Solar longitude (J2000) of the peak, and of the start and end of activity, degrees. */
  peak: number;
  start: number;
  end: number;
  /** Radiant at the peak, J2000, degrees, and its drift per degree of solar longitude. */
  ra: number;
  dec: number;
  dRa: number;
  dDec: number;
  /** Zenithal hourly rate at the peak. */
  zhr: number;
  /** Profile slopes, before and after the peak: the rate falls tenfold over 1/B degrees. */
  rise: number;
  fall: number;
  /** Entry speed, km/s. */
  speed: number;
  /** Population index: how many times more meteors there are one magnitude fainter. */
  r: number;
  parent: string;
  /** What it is known for, one line. */
  note: string;
}

export const SHOWERS: Shower[] = [
  { id: 'QUA', name: 'Quadrantids', peak: 283.15, start: 277.5, end: 291.5, ra: 230, dec: 49, dRa: 0.8, dDec: -0.2, zhr: 80, rise: 1.8, fall: 1.8, speed: 41, r: 2.1, parent: 'asteroid 2003 EH1', note: 'A short, sharp peak of a few hours; blue and yellow meteors, some fireballs.' },
  { id: 'LYR', name: 'Lyrids', peak: 32.32, start: 24.5, end: 40.5, ra: 271, dec: 34, dRa: 1.1, dDec: 0, zhr: 18, rise: 0.35, fall: 0.35, speed: 49, r: 2.1, parent: 'comet C/1861 G1 Thatcher', note: 'Bright, fast meteors; now and then an outburst.' },
  { id: 'ETA', name: 'Eta Aquariids', peak: 45.5, start: 29, end: 68, ra: 338, dec: -1, dRa: 0.9, dDec: 0.4, zhr: 50, rise: 0.08, fall: 0.08, speed: 66, r: 2.4, parent: 'comet 1P/Halley', note: 'Best from the south; from the north only a few, low before dawn.' },
  { id: 'SDA', name: 'Southern Delta Aquariids', peak: 127, start: 110, end: 150, ra: 340, dec: -16, dRa: 0.8, dDec: 0.2, zhr: 25, rise: 0.09, fall: 0.09, speed: 41, r: 2.5, parent: 'comet 96P/Machholz', note: 'Faint, slow-ish meteors over a long, flat peak; low from the north.' },
  { id: 'CAP', name: 'Alpha Capricornids', peak: 127, start: 101, end: 143, ra: 307, dec: -10, dRa: 0.54, dDec: 0.25, zhr: 5, rise: 0.1, fall: 0.1, speed: 23, r: 2.5, parent: 'comet 169P/NEAT', note: 'Few, but slow and often bright fireballs.' },
  { id: 'PER', name: 'Perseids', peak: 140, start: 115, end: 152, ra: 48, dec: 58, dRa: 1.2, dDec: 0.2, zhr: 100, rise: 0.2, fall: 0.35, speed: 59, r: 2.2, parent: 'comet 109P/Swift–Tuttle', note: 'The summer favourite: fast, bright, many with trains.' },
  { id: 'ORI', name: 'Orionids', peak: 208, start: 189, end: 225, ra: 95, dec: 16, dRa: 0.7, dDec: 0.1, zhr: 20, rise: 0.12, fall: 0.12, speed: 66, r: 2.5, parent: 'comet 1P/Halley', note: 'Very fast meteors from the second pass through Halley’s dust; after midnight.' },
  { id: 'STA', name: 'Southern Taurids', peak: 197, start: 167, end: 238, ra: 32, dec: 9, dRa: 0.8, dDec: 0.3, zhr: 5, rise: 0.03, fall: 0.03, speed: 27, r: 2.3, parent: 'comet 2P/Encke', note: 'Slow and few, but a share of fireballs, for weeks.' },
  { id: 'NTA', name: 'Northern Taurids', peak: 230, start: 207, end: 258, ra: 58, dec: 22, dRa: 0.8, dDec: 0.2, zhr: 5, rise: 0.04, fall: 0.04, speed: 29, r: 2.3, parent: 'comet 2P/Encke', note: 'Slow and few, with the odd bright fireball.' },
  { id: 'LEO', name: 'Leonids', peak: 235.27, start: 223.5, end: 248, ra: 152, dec: 22, dRa: 0.7, dDec: -0.4, zhr: 15, rise: 0.4, fall: 0.4, speed: 71, r: 2.5, parent: 'comet 55P/Tempel–Tuttle', note: 'The fastest of all; storms every 33 years or so, quiet in between.' },
  { id: 'GEM', name: 'Geminids', peak: 262.2, start: 252, end: 268.5, ra: 112, dec: 33, dRa: 1.0, dDec: -0.1, zhr: 150, rise: 0.39, fall: 0.81, speed: 35, r: 2.6, parent: 'asteroid 3200 Phaethon', note: 'The richest of the year: bright, medium-speed meteors, from mid-evening on.' },
  { id: 'URS', name: 'Ursids', peak: 270.7, start: 265, end: 274.5, ra: 217, dec: 76, dRa: 0, dDec: 0, zhr: 10, rise: 0.6, fall: 0.6, speed: 33, r: 3, parent: 'comet 8P/Tuttle', note: 'Close to the pole, so up all night from the north; modest rates.' },
];

export const SHOWER_BY_ID = new Map(SHOWERS.map((s) => [s.id, s]));

const EQJ_ECL = Rotation_EQJ_ECL();

/**
 * The Sun's ecliptic longitude, J2000, degrees, at an instant. On the mean ecliptic and equinox of
 * J2000, as the IMO's peaks are: measured from the equinox of date instead, it runs ahead by the
 * precession since 2000 (0.38° in 2027), which would put every peak about 9 hours early.
 */
export function solarLongitude(ms: number): number {
  const v = RotateVector(EQJ_ECL, GeoVector(Body.Sun, astroTime(ms), true));
  return (((Math.atan2(v.y, v.x) * DEG) % 360) + 360) % 360;
}

/** Signed difference a − b, wrapped into −180…180. */
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** The instant the Sun reaches a J2000 longitude, the nearest one to a guess (within half a year). */
export function whenSolarLongitude(lambda: number, near: number): number {
  let t = near;
  for (let i = 0; i < 5; i++) t += (wrap(lambda - solarLongitude(t)) / SUN_RATE) * DAY;
  return t;
}

/** The shower's next peak after an instant, or the one just past if it is still active. */
export function peakNear(s: Shower, ms: number): number {
  const lambda = solarLongitude(ms);
  const since = wrap(lambda - s.peak);
  // Still within its activity after the peak: that peak; otherwise the coming one.
  const back = wrap(s.end - s.peak);
  const daysToPeak = since > 0 && since <= back ? -since / SUN_RATE : (((s.peak - lambda) % 360) + 360) % 360 / SUN_RATE;
  return whenSolarLongitude(s.peak, ms + daysToPeak * DAY);
}

/** Whether the Sun is within the shower's span of activity. */
export function isActive(s: Shower, lambda: number): boolean {
  return wrap(lambda - s.start) >= 0 && wrap(s.end - lambda) >= 0;
}

/** The zenithal hourly rate at a solar longitude: none outside the activity. */
export function zhrAt(s: Shower, lambda: number): number {
  if (!isActive(s, lambda)) return 0;
  const d = wrap(lambda - s.peak);
  return s.zhr * 10 ** (-(d < 0 ? s.rise : s.fall) * Math.abs(d));
}

/** The radiant's J2000 direction at a solar longitude, drifting with it. */
export function radiantAt(s: Shower, lambda: number): Vec3 {
  const d = wrap(lambda - s.peak);
  return unitVector((((s.ra + s.dRa * d) % 360) + 360) % 360, s.dec + s.dDec * d);
}

/**
 * The faintest star the sky shows, magnitude: the place's best on a dark night, brought down by
 * twilight and by the Moon by how much of it is lit and how high it is.
 */
export function limitingMagnitude(sunAlt: number, moonAlt: number, moonFraction: number, best = 6.5): number {
  const twilight = sunAlt >= 0 ? -4 : sunAlt > -6 ? -4 + (-sunAlt / 6) * 5 : sunAlt > -12 ? 1 + ((-sunAlt - 6) / 6) * 3 : sunAlt > -18 ? 4 + ((-sunAlt - 12) / 6) * 2.5 : 6.5;
  const moon = moonAlt > 0 ? moonFraction ** 1.5 * Math.min(1, moonAlt / 10 + 0.3) * 1.6 : 0;
  return Math.min(best, twilight) - moon;
}

/** Meteors an hour for one observer with the whole sky in view. */
export function hourlyRate(zhr: number, radiantAlt: number, r: number, lm: number): number {
  if (radiantAlt <= 0 || zhr <= 0) return 0;
  return zhr * Math.sin(radiantAlt / DEG) * r ** (lm - 6.5);
}

export interface RateInputs {
  times: ArrayLike<number>;
  frames: Frame[];
  sunAlt: ArrayLike<number>;
  moonAlt: ArrayLike<number>;
  moonFraction: number;
  /** The place's limiting magnitude on a dark, moonless night. */
  best: number;
}

/** The expected hourly rate at each of a night's samples, and the radiant's altitude. */
export function showerRates(s: Shower, n: RateInputs): { rate: Float32Array; alt: Float32Array } {
  const k = n.times.length;
  const rate = new Float32Array(k);
  const alt = new Float32Array(k);
  // The radiant and the ZHR change slowly: taken once an hour.
  let lastHour = -Infinity;
  let v: Vec3 = [0, 0, 1];
  let zhr = 0;
  for (let i = 0; i < k; i++) {
    const t = n.times[i];
    if (t - lastHour >= 3_600_000) {
      const lambda = solarLongitude(t);
      v = radiantAt(s, lambda);
      zhr = zhrAt(s, lambda);
      lastHour = t;
    }
    alt[i] = Math.asin(Math.max(-1, Math.min(1, sinAltitude(n.frames[i], v[0], v[1], v[2])))) * DEG;
    rate[i] = hourlyRate(zhr, alt[i], s.r, limitingMagnitude(n.sunAlt[i], n.moonAlt[i], n.moonFraction, n.best));
  }
  return { rate, alt };
}

/** The best hour of a sampled night: its time and rate. */
export function bestRate(times: ArrayLike<number>, rate: Float32Array): { time: number; rate: number } {
  let b = 0;
  for (let i = 1; i < rate.length; i++) if (rate[i] > rate[b]) b = i;
  return { time: times[b], rate: rate[b] };
}

/**
 * A shower over a span of time sampled every 10 minutes, for comparing nights: the best hour and
 * its rate. Lighter than a whole night's sums.
 */
export function bestOfSpan(s: Shower, site: Site, start: number, end: number, best: number): { time: number; rate: number } {
  const step = 10 * 60_000;
  const moonAt = moonTrack(start, end, site, 2);
  const fraction = bodyLight('Moon', (start + end) / 2).fraction;
  const times: number[] = [];
  const frames: Frame[] = [];
  const sunAlt: number[] = [];
  const moonAlt: number[] = [];
  for (let t = start; t <= end; t += step) {
    const sun = sunAltitude(t, site.lat, site.lon);
    // Daylight counts for nothing; no need for the rest.
    if (sun > -6) continue;
    const f = skyFrame(t, site);
    const m = moonAt(t);
    times.push(t);
    frames.push(f);
    sunAlt.push(sun);
    moonAlt.push(Math.asin(sinAltitude(f, m[0], m[1], m[2])) * DEG);
  }
  if (!times.length) return { time: start, rate: 0 };
  return bestRate(times, showerRates(s, { times, frames, sunAlt, moonAlt, moonFraction: fraction, best }).rate);
}

/** How dark a sky is, by the faintest star it shows. */
export const SKY_LIMITS = [
  { lm: 6.5, name: 'Dark site' },
  { lm: 6.0, name: 'Rural' },
  { lm: 5.5, name: 'Village or suburb' },
  { lm: 5.0, name: 'Suburb' },
  { lm: 4.5, name: 'Town' },
];
