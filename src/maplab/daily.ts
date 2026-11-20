// Map Lab daily challenge (M6 task 4): one region per UTC day, the same for every player.
// DESIGN: "The daily challenge uses a seeded random region each day."
//
// The seed is a hash of the UTC date key (YYYY-MM-DD), so the challenge flips at 00:00 UTC for
// everyone and needs no server. The region is drawn from a curated pool of populated windows
// (DAILY_POOL: places where a mold network over real cities is worth looking at), then jittered
// a little in centre and radius so a pool entry does not look identical when it comes round again.
// A shuffle-bag keeps repeats apart: the pool is shuffled per 'cycle' of POOL length days from a
// fixed epoch, so every entry appears once per cycle and no entry repeats within a cycle.
//
// The pool coordinates are window centres picked by hand (approximate, to about 0.1 degree). On the
// laptop, `npm run test` checks them for shape only; the M6 data pipeline should confirm each window
// holds at least a handful of cities over the population floor once the global dataset is built
// (see docs/maplab/MAPLAB_GROUNDWORK.md).

import type { RegionWindow } from './region';

export interface DailyRegion extends RegionWindow {
  name: string;
  /** Short tag for the challenge card ("Rhine-Ruhr", "Nile Delta"). */
  tag: string;
}

/** Curated pool. Radii are ground km shown inside 0.9 of the dish radius. */
export const DAILY_POOL: readonly DailyRegion[] = [
  { name: 'Ohio', tag: 'Ohio', lat: 40.3, lon: -82.7, radiusKm: 230 },
  { name: 'Pennsylvania', tag: 'Pennsylvania', lat: 40.9, lon: -77.7, radiusKm: 260 },
  { name: 'Northeast corridor', tag: 'Boston to Washington', lat: 40.7, lon: -74.3, radiusKm: 380 },
  { name: 'Great Lakes', tag: 'Chicago to Detroit', lat: 42.2, lon: -85.5, radiusKm: 330 },
  { name: 'Texas Triangle', tag: 'Dallas, Houston, San Antonio', lat: 30.9, lon: -96.8, radiusKm: 330 },
  { name: 'California', tag: 'California', lat: 36.4, lon: -119.6, radiusKm: 520 },
  { name: 'Florida', tag: 'Florida', lat: 28.0, lon: -82.0, radiusKm: 380 },
  { name: 'Pacific Northwest', tag: 'Vancouver to Portland', lat: 47.0, lon: -122.6, radiusKm: 260 },
  { name: 'Colorado Front Range', tag: 'Front Range', lat: 39.7, lon: -104.9, radiusKm: 200 },
  { name: 'Southeast USA', tag: 'Atlanta and the Piedmont', lat: 34.6, lon: -82.6, radiusKm: 380 },
  { name: 'Ontario and Quebec', tag: 'Windsor to Quebec City', lat: 44.8, lon: -76.0, radiusKm: 520 },
  { name: 'Mexico Central', tag: 'Valley of Mexico', lat: 19.9, lon: -99.6, radiusKm: 280 },
  { name: 'Sao Paulo and Rio', tag: 'Sao Paulo to Rio', lat: -22.8, lon: -45.4, radiusKm: 320 },
  { name: 'Buenos Aires', tag: 'Rio de la Plata', lat: -34.0, lon: -59.5, radiusKm: 300 },
  { name: 'Chile Central', tag: 'Central Valley', lat: -34.5, lon: -71.2, radiusKm: 260 },
  { name: 'England', tag: 'England', lat: 52.6, lon: -1.6, radiusKm: 320 },
  { name: 'Ireland', tag: 'Ireland', lat: 53.4, lon: -7.9, radiusKm: 260 },
  { name: 'Benelux', tag: 'Low Countries', lat: 51.4, lon: 4.6, radiusKm: 210 },
  { name: 'Rhine-Ruhr', tag: 'Rhine-Ruhr', lat: 51.2, lon: 7.0, radiusKm: 140 },
  { name: 'Paris Basin', tag: 'Paris Basin', lat: 48.8, lon: 2.3, radiusKm: 260 },
  { name: 'Iberia', tag: 'Iberia', lat: 40.0, lon: -4.0, radiusKm: 560 },
  { name: 'Po Valley', tag: 'Po Valley', lat: 45.2, lon: 9.9, radiusKm: 230 },
  { name: 'Switzerland and the Alps', tag: 'Alps', lat: 46.8, lon: 8.3, radiusKm: 200 },
  { name: 'Poland', tag: 'Poland', lat: 52.0, lon: 19.3, radiusKm: 360 },
  { name: 'Scandinavia South', tag: 'Oslo, Gothenburg, Copenhagen', lat: 57.6, lon: 11.5, radiusKm: 340 },
  { name: 'Danube', tag: 'Vienna, Bratislava, Budapest', lat: 47.9, lon: 17.7, radiusKm: 230 },
  { name: 'Balkans', tag: 'Balkans', lat: 43.6, lon: 20.4, radiusKm: 360 },
  { name: 'Greece', tag: 'Greece', lat: 39.0, lon: 22.6, radiusKm: 330 },
  { name: 'Anatolia West', tag: 'Istanbul to Izmir', lat: 39.6, lon: 28.6, radiusKm: 340 },
  { name: 'Nile Delta', tag: 'Nile Delta', lat: 30.6, lon: 31.2, radiusKm: 180 },
  { name: 'Levant', tag: 'Levant', lat: 32.8, lon: 35.6, radiusKm: 260 },
  { name: 'Moscow region', tag: 'Moscow', lat: 55.8, lon: 37.6, radiusKm: 300 },
  { name: 'Lagos and the Gulf of Guinea', tag: 'Lagos to Accra', lat: 6.5, lon: 2.6, radiusKm: 320 },
  { name: 'Gauteng', tag: 'Johannesburg and Pretoria', lat: -26.0, lon: 28.0, radiusKm: 200 },
  { name: 'East Africa Rift', tag: 'Nairobi to Kampala', lat: -0.6, lon: 34.9, radiusKm: 380 },
  { name: 'Punjab', tag: 'Punjab', lat: 31.0, lon: 74.6, radiusKm: 300 },
  { name: 'Ganges Plain', tag: 'Delhi to Lucknow', lat: 27.6, lon: 79.0, radiusKm: 380 },
  { name: 'Mumbai and Pune', tag: 'Mumbai to Pune', lat: 18.9, lon: 73.6, radiusKm: 220 },
  { name: 'South India', tag: 'Bengaluru, Chennai, Coimbatore', lat: 12.4, lon: 78.4, radiusKm: 340 },
  { name: 'Bengal Delta', tag: 'Dhaka and Kolkata', lat: 23.3, lon: 89.4, radiusKm: 260 },
  { name: 'Pearl River Delta', tag: 'Pearl River Delta', lat: 22.7, lon: 113.5, radiusKm: 150 },
  { name: 'Yangtze Delta', tag: 'Shanghai, Nanjing, Hangzhou', lat: 31.2, lon: 120.2, radiusKm: 220 },
  { name: 'North China Plain', tag: 'Beijing to Jinan', lat: 38.4, lon: 116.6, radiusKm: 360 },
  { name: 'Sichuan Basin', tag: 'Chengdu and Chongqing', lat: 30.2, lon: 105.0, radiusKm: 260 },
  { name: 'Korea', tag: 'Korean peninsula', lat: 36.4, lon: 127.8, radiusKm: 300 },
  { name: 'Kanto', tag: 'Kanto', lat: 35.9, lon: 139.7, radiusKm: 150 },
  { name: 'Kansai and Chubu', tag: 'Osaka to Nagoya', lat: 35.0, lon: 136.3, radiusKm: 180 },
  { name: 'Taiwan', tag: 'Taiwan', lat: 23.7, lon: 120.9, radiusKm: 210 },
  { name: 'Java', tag: 'Java', lat: -7.1, lon: 109.6, radiusKm: 520 },
  { name: 'Luzon', tag: 'Luzon', lat: 15.3, lon: 120.9, radiusKm: 280 },
  { name: 'Vietnam Red River', tag: 'Hanoi and the Red River', lat: 21.0, lon: 106.0, radiusKm: 180 },
  { name: 'Southeast Australia', tag: 'Sydney to Melbourne', lat: -35.6, lon: 147.6, radiusKm: 520 },
  { name: 'New Zealand North Island', tag: 'North Island', lat: -38.6, lon: 175.6, radiusKm: 330 },
];

/** Epoch for the shuffle-bag cycles (2027-01-01, around launch). Days before it still work. */
export const DAILY_EPOCH_UTC = Date.UTC(2027, 0, 1);
const DAY_MS = 86_400_000;

/** UTC date key for a moment, YYYY-MM-DD. */
export function utcDateKey(t: Date | number): string {
  const d = new Date(typeof t === 'number' ? t : t.getTime());
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Day index since DAILY_EPOCH_UTC (negative before it) for a YYYY-MM-DD key. */
export function dayIndex(key: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) throw new Error(`dayIndex: bad date key ${key}`);
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (utcDateKey(t) !== key) throw new Error(`dayIndex: not a real date ${key}`);
  return Math.round((t - DAILY_EPOCH_UTC) / DAY_MS);
}

/** 32-bit FNV-1a of a string. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: the same small PRNG the solver uses (src/analysis/solver/rng.ts), kept local so this module stays standalone. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Permutation of 0..n-1 for a cycle, Fisher-Yates from the cycle's seed. */
function cycleOrder(cycle: number, n: number): number[] {
  const rand = mulberry32(fnv1a(`brainless-daily-cycle-${cycle}`));
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

export interface DailyChallenge {
  /** UTC date key, YYYY-MM-DD. */
  date: string;
  /** Sim seed for the day (feeds the scenario seed, so every player grows from the same start). */
  seed: number;
  /** Index into DAILY_POOL. */
  poolIndex: number;
  /** The jittered window for the day. */
  region: DailyRegion;
}

export interface DailyOptions {
  pool: readonly DailyRegion[];
  /** Centre jitter as a fraction of the radius (default 0.12). */
  jitterCentre: number;
  /** Radius jitter, plus or minus this fraction (default 0.1). */
  jitterRadius: number;
}

/** The challenge for a UTC date (a Date, a timestamp, or a YYYY-MM-DD key). */
export function dailyChallenge(when: Date | number | string, options: Partial<DailyOptions> = {}): DailyChallenge {
  const pool = options.pool ?? DAILY_POOL;
  if (pool.length === 0) throw new Error('dailyChallenge: empty pool');
  const jc = options.jitterCentre ?? 0.12;
  const jr = options.jitterRadius ?? 0.1;
  const date = typeof when === 'string' ? when : utcDateKey(when);
  const idx = dayIndex(date);
  const n = pool.length;
  const cycle = Math.floor(idx / n);
  const slot = idx - cycle * n;
  const poolIndex = cycleOrder(cycle, n)[slot]!;
  const base = pool[poolIndex]!;
  const seed = fnv1a(`brainless-daily-${date}`);
  const rand = mulberry32(seed);
  // Jitter: a random offset inside a disc of jc * radius, converted to degrees.
  const a = rand() * 2 * Math.PI;
  const d = Math.sqrt(rand()) * jc * base.radiusKm;
  const dLat = (d * Math.sin(a)) / 111.2;
  const cosLat = Math.max(0.2, Math.cos((base.lat * Math.PI) / 180));
  const dLon = (d * Math.cos(a)) / (111.2 * cosLat);
  const radiusKm = Math.round(base.radiusKm * (1 + (rand() * 2 - 1) * jr));
  const region: DailyRegion = {
    ...base,
    lat: Math.round((base.lat + dLat) * 1000) / 1000,
    lon: Math.round((((base.lon + dLon + 540) % 360) - 180) * 1000) / 1000,
    radiusKm,
  };
  return { date, seed, poolIndex, region };
}

/** Milliseconds until the next challenge (next 00:00 UTC), for the "next challenge in" label. */
export function msUntilNextDaily(now: Date | number): number {
  const t = typeof now === 'number' ? now : now.getTime();
  const next = Math.floor(t / DAY_MS) * DAY_MS + DAY_MS;
  return next - t;
}
