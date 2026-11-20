import { describe, expect, it } from 'vitest';
import { loadHighwayMap } from '../data/maps/index';
import { DAILY_POOL, dailyChallenge, dayIndex, msUntilNextDaily, utcDateKey } from './daily';
import { type City, citiesToOats, haversineKm, laea, regionProjection, terrainLight } from './region';

describe('laea projection', () => {
  it('reproduces the stored Level 4 node positions (same projection as build-highways)', async () => {
    for (const id of ['uk', 'usa', 'germany', 'italy', 'spain'] as const) {
      const m = await loadHighwayMap(id);
      const p = laea(m.projection.lat0, m.projection.lon0, m.projection.radiusKm);
      let checked = 0;
      for (const n of m.nodes) {
        if (n.nudgedKm) continue; // coastal towns moved inland by the builder
        const [x, y] = p.toKm(n.lat, n.lon);
        const dx = 0.5 + (x - m.projection.centerKm[0]) / m.projection.kmPerUnit;
        const dy = 0.5 + (y - m.projection.centerKm[1]) / m.projection.kmPerUnit;
        expect(Math.abs(dx - n.x)).toBeLessThan(2e-4);
        expect(Math.abs(dy - n.y)).toBeLessThan(2e-4);
        checked++;
      }
      expect(checked).toBeGreaterThan(10);
    }
  });

  it('inverts exactly over a wide window', () => {
    const p = laea(45, -100);
    for (let i = 0; i < 200; i++) {
      const lat = 15 + ((i * 37) % 60);
      const lon = -140 + ((i * 53) % 80);
      const [x, y] = p.toKm(lat, lon);
      const g = p.toGeo(x, y);
      expect(g.lat).toBeCloseTo(lat, 8);
      expect(g.lon).toBeCloseTo(lon, 8);
    }
  });

  it('wraps the antimeridian and keeps north up, y down', () => {
    const p = laea(-38, 178);
    const east = p.toKm(-38, -178); // 4 degrees east across 180
    expect(east[0]).toBeGreaterThan(0);
    expect(p.toGeo(east[0], east[1]).lon).toBeCloseTo(-178, 8);
    const north = p.toKm(-30, 178);
    expect(north[1]).toBeLessThan(0);
  });

  it('is equal-area: a 1 degree cell has the same projected area as on the sphere', () => {
    const p = laea(50, 10);
    const cell = (lat: number, lon: number): number => {
      const a = p.toKm(lat, lon); const b = p.toKm(lat, lon + 0.1); const c = p.toKm(lat + 0.1, lon + 0.1); const d = p.toKm(lat + 0.1, lon);
      const ring = [a, b, c, d];
      let s = 0;
      for (let i = 0, j = 3; i < 4; j = i++) s += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
      return Math.abs(s / 2);
    };
    const sphere = (lat: number): number => {
      const R = 6371.0088; const r = Math.PI / 180;
      return R * R * 0.1 * r * (Math.sin((lat + 0.1) * r) - Math.sin(lat * r));
    };
    for (const [lat, lon] of [[50, 10], [60, 25], [40, -5]] as const) expect(cell(lat, lon) / sphere(lat)).toBeCloseTo(1, 3);
  });
});

describe('regionProjection', () => {
  it('maps the window centre to the dish centre and the window rim to fit x 0.47', () => {
    const proj = regionProjection({ lat: 40.3, lon: -82.7, radiusKm: 230 });
    const [cx, cy] = proj.toDish(40.3, -82.7);
    expect(cx).toBeCloseTo(0.5, 12);
    expect(cy).toBeCloseTo(0.5, 12);
    const g = proj.toGeo(0.5 + 0.47 * 0.9, 0.5);
    expect(haversineKm({ lat: 40.3, lon: -82.7 }, g)).toBeCloseTo(230, 0);
    expect(proj.kmPerMm).toBeCloseTo(proj.kmPerUnit / (170 / 0.94), 9);
  });

  it('rejects bad windows', () => {
    expect(() => regionProjection({ lat: 0, lon: 0, radiusKm: 0 })).toThrow();
    expect(() => regionProjection({ lat: 95, lon: 0, radiusKm: 100 })).toThrow();
    expect(() => regionProjection({ lat: 0, lon: 0, radiusKm: 9000 })).toThrow();
  });
});

describe('citiesToOats', () => {
  // A few Ohio cities with approximate metro populations (test fixture, not game data).
  const ohio: City[] = [
    { name: 'Columbus', lat: 39.96, lon: -83.0, pop: 2_100_000 },
    { name: 'Cleveland', lat: 41.5, lon: -81.69, pop: 2_000_000 },
    { name: 'Cincinnati', lat: 39.1, lon: -84.51, pop: 2_200_000 },
    { name: 'Dayton', lat: 39.76, lon: -84.19, pop: 800_000 },
    { name: 'Akron', lat: 41.08, lon: -81.52, pop: 700_000 },
    { name: 'Canton', lat: 40.8, lon: -81.38, pop: 400_000 },
    { name: 'Toledo', lat: 41.66, lon: -83.56, pop: 640_000 },
    { name: 'Youngstown', lat: 41.1, lon: -80.65, pop: 540_000 },
    { name: 'Lakewood', lat: 41.48, lon: -81.8, pop: 50_000 },
    { name: 'Parma', lat: 41.4, lon: -81.72, pop: 120_000 },
    { name: 'Chicago', lat: 41.88, lon: -87.63, pop: 9_000_000 },
  ];
  const proj = regionProjection({ lat: 40.3, lon: -82.7, radiusKm: 230 });

  it('keeps the big cities, merges suburbs, drops small and far places, inoculates the biggest', () => {
    const { oats, dropped } = citiesToOats(ohio, proj);
    const names = oats.map((o) => o.name);
    expect(names).toContain('Columbus');
    expect(names).toContain('Toledo');
    expect(names).not.toContain('Chicago');
    expect(names).not.toContain('Parma');
    expect(oats.find((o) => o.name === 'Cleveland')!.merged).toContain('Parma');
    expect(dropped.find((d) => d.name === 'Lakewood')!.reason).toBe('small');
    expect(dropped.find((d) => d.name === 'Chicago')!.reason).toBe('outside');
    expect(oats[0]!.name).toBe('Cincinnati');
    expect(oats[0]!.inoculate).toBe(true);
    expect(oats.filter((o) => o.inoculate).length).toBe(1);
    for (const o of oats) {
      expect(Math.hypot(o.x - 0.5, o.y - 0.5)).toBeLessThanOrEqual(0.45);
      expect(o.r).toBeGreaterThanOrEqual(0.008);
      expect(o.r).toBeLessThanOrEqual(0.016);
    }
    for (let i = 0; i < oats.length; i++) for (let j = i + 1; j < oats.length; j++) {
      expect(Math.hypot(oats[i]!.x - oats[j]!.x, oats[i]!.y - oats[j]!.y)).toBeGreaterThanOrEqual(0.035);
    }
  });

  it('respects the cap and the spacing rule', () => {
    const { oats, dropped } = citiesToOats(ohio, proj, { maxOats: 3 });
    expect(oats.length).toBe(3);
    expect(dropped.some((d) => d.reason === 'cap')).toBe(true);
    const tight = citiesToOats(ohio, proj, { minSpacing: 0.2 });
    expect(tight.oats.length).toBeLessThan(oats.length + 6);
    expect(tight.dropped.some((d) => d.reason === 'crowded')).toBe(true);
  });

  it('nudges a lit city inland or drops it', () => {
    // Everything north of y = 0.3 is "lake".
    const isLit = (p: [number, number]): boolean => p[1] < 0.3;
    const lake = [{ name: 'Shore', lat: 0, lon: 0, pop: 1e6 }, { name: 'Deep', lat: 0, lon: 0, pop: 2e6 }];
    const p = regionProjection({ lat: 0, lon: 0, radiusKm: 200 });
    const shoreLat = p.toGeo(0.5, 0.29).lat;
    const deepLat = p.toGeo(0.5, 0.06).lat;
    const res = citiesToOats([{ ...lake[0]!, lat: shoreLat }, { ...lake[1]!, lat: deepLat }], p, { isLit, rimMargin: 0 });
    expect(res.oats.map((o) => o.name)).toEqual(['Shore']);
    expect(res.oats[0]!.y).toBeGreaterThanOrEqual(0.3);
    expect(res.dropped.find((d) => d.name === 'Deep')!.reason).toBe('water');
  });

  it('is deterministic regardless of input order', () => {
    const a = citiesToOats(ohio, proj);
    const b = citiesToOats(ohio.slice().reverse(), proj);
    expect(b.oats).toEqual(a.oats);
  });
});

describe('terrainLight', () => {
  it('lights steep and high ground and water, leaves valleys dark', () => {
    const n = 32;
    const elev = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) elev[y * n + x] = x < 16 ? 100 : 100 + (x - 16) * 400; // a plain then a steep ramp
    const water = new Uint8Array(n * n);
    water[0] = 1;
    const L = terrainLight(elev, n, 1, water);
    expect(L[0]).toBe(1);
    expect(L[8 * n + 8]).toBe(0);
    expect(L[8 * n + 24]).toBeGreaterThan(0.9);
    for (const v of L) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  it('rejects a grid of the wrong size', () => {
    expect(() => terrainLight(new Float32Array(10), 4, 1)).toThrow();
  });
});

describe('daily challenge', () => {
  it('is the same all day in UTC and flips at 00:00 UTC', () => {
    const a = dailyChallenge(Date.UTC(2027, 2, 14, 0, 0, 1));
    const b = dailyChallenge(Date.UTC(2027, 2, 14, 23, 59, 59));
    const c = dailyChallenge(Date.UTC(2027, 2, 15, 0, 0, 0));
    expect(b).toEqual(a);
    expect(a.date).toBe('2027-03-14');
    expect(c.date).toBe('2027-03-15');
    expect(c.seed).not.toBe(a.seed);
    expect(dailyChallenge('2027-03-14')).toEqual(a);
  });

  it('uses every pool entry once per cycle (no repeats inside a cycle)', () => {
    const n = DAILY_POOL.length;
    for (const start of [0, n, -n, 5 * n]) {
      const seen = new Set<number>();
      for (let d = start; d < start + n; d++) {
        const t = Date.UTC(2027, 0, 1) + d * 86_400_000;
        seen.add(dailyChallenge(t).poolIndex);
      }
      expect(seen.size).toBe(n);
    }
  });

  it('jitters the window only a little, and keeps it valid for regionProjection', () => {
    for (let d = 0; d < 400; d++) {
      const ch = dailyChallenge(Date.UTC(2026, 10, 1) + d * 86_400_000);
      const base = DAILY_POOL[ch.poolIndex]!;
      expect(haversineKm(base, ch.region)).toBeLessThanOrEqual(base.radiusKm * 0.12 + 1);
      expect(ch.region.radiusKm / base.radiusKm).toBeGreaterThanOrEqual(0.89);
      expect(ch.region.radiusKm / base.radiusKm).toBeLessThanOrEqual(1.11);
      expect(() => regionProjection(ch.region)).not.toThrow();
      expect(Math.abs(ch.region.lon)).toBeLessThanOrEqual(180);
    }
  });

  it('pool entries are well formed and unique', () => {
    const names = new Set(DAILY_POOL.map((r) => r.name));
    expect(names.size).toBe(DAILY_POOL.length);
    for (const r of DAILY_POOL) {
      expect(Math.abs(r.lat)).toBeLessThan(70);
      expect(Math.abs(r.lon)).toBeLessThanOrEqual(180);
      expect(r.radiusKm).toBeGreaterThanOrEqual(100);
      expect(r.radiusKm).toBeLessThanOrEqual(600);
    }
  });

  it('date helpers', () => {
    expect(utcDateKey(Date.UTC(2027, 0, 1))).toBe('2027-01-01');
    expect(dayIndex('2027-01-01')).toBe(0);
    expect(dayIndex('2026-12-31')).toBe(-1);
    expect(() => dayIndex('2027-02-30')).toThrow();
    expect(msUntilNextDaily(Date.UTC(2027, 0, 1, 23, 0, 0))).toBe(3_600_000);
  });
});
