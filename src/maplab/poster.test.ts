import { describe, expect, it } from 'vitest';
import type { Graph } from '../analysis/graph';
import { loadHighwayMap } from '../data/maps/index';
import { findOverlaps } from '../ui/results/layout';
import { niceKm, planPoster, posterSvg, type PosterData } from './poster';

function demo(region: string, overrides: Partial<PosterData> = {}): PosterData {
  const network: Graph = {
    nodes: [{ x: 0.3, y: 0.3, food: 0 }, { x: 0.7, y: 0.35, food: 1 }, { x: 0.5, y: 0.7, food: 2 }],
    edges: [{ a: 0, b: 1, length: 0.4, thickness: 0.8 }, { a: 1, b: 2, length: 0.4, thickness: 0.3, path: [[0.7, 0.35], [0.62, 0.55], [0.5, 0.7]] }],
  };
  return {
    region,
    subtitle: 'Physarum polycephalum, 26 sim hours, 3 cities',
    network,
    oats: [{ x: 0.3, y: 0.3, r: 0.016, name: 'Columbus' }, { x: 0.7, y: 0.35, r: 0.012, name: 'Cleveland' }, { x: 0.5, y: 0.7, r: 0.01, name: 'Cincinnati' }],
    scores: [{ label: 'Similarity', value: '0.62' }, { label: 'Cost TL', value: '1.71' }, { label: 'Delay MD', value: '0.84' }, { label: 'Fault FT', value: '0.86' }],
    date: '2027-03-14',
    kmPerUnit: 540,
    credits: ['Cities: Natural Earth (public domain). Roads: OpenStreetMap contributors (ODbL 1.0).', 'After Tero et al. 2010, Science 327:439-442.'],
    plate: 12,
    ...overrides,
  };
}

describe('poster', () => {
  it('portrait plan is at least 4K, keeps the map square and has no overlapping text', () => {
    const p = planPoster(demo('Ohio'));
    expect(Math.max(p.width, p.height)).toBeGreaterThanOrEqual(3840);
    expect(p.width / p.height).toBeCloseTo(0.8, 3);
    expect(p.map.x).toBeGreaterThanOrEqual(0);
    expect(p.map.x + p.map.size).toBeLessThanOrEqual(p.width);
    expect(p.map.y + p.map.size).toBeLessThanOrEqual(p.height);
    expect(findOverlaps(p.boxes)).toEqual([]);
    expect(p.texts.some((t) => t.id === 'city0')).toBe(true);
  });

  it('handles long names, many stats and both orientations', () => {
    const long = demo('North China Plain from Beijing to Jinan and Shijiazhuang', {
      scores: Array.from({ length: 6 }, (_, i) => ({ label: `Measure number ${i}`, value: (i * 0.123).toFixed(3) })),
      credits: Array.from({ length: 6 }, () => 'A long credit line naming a data source and its licence, wrapped to the text column so it never runs off the page.'),
    });
    for (const orientation of ['portrait', 'landscape'] as const) {
      const p = planPoster(long, { orientation });
      expect(findOverlaps(p.boxes)).toEqual([]);
      for (const b of p.boxes) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(p.width);
      }
    }
  });

  it('scale bar shows a round distance at the map scale', () => {
    expect(niceKm(108)).toBe(100);
    expect(niceKm(260)).toBe(200);
    expect(niceKm(7.4)).toBe(5);
    const p = planPoster(demo('Ohio'));
    expect(p.scaleBar.km).toBe(100);
    expect(p.scaleBar.w).toBeCloseTo((100 / 540) * p.map.size, 6);
  });

  it('writes a well-formed SVG with escaped text', () => {
    const svg = posterSvg(demo('Rhine & Ruhr <test>'));
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trim().endsWith('</svg>')).toBe(true);
    expect(svg).toContain('Rhine &amp; Ruhr &lt;test&gt;');
    expect(svg).not.toMatch(/NaN|undefined/);
    const open = (svg.match(/<g[ >]/g) ?? []).length;
    const close = (svg.match(/<\/g>/g) ?? []).length;
    expect(open).toBe(close);
  });

  it('draws a real Level 4 map (USA roads as the overlay) without overlap', async () => {
    const m = await loadHighwayMap('usa');
    const data = demo(m.title, {
      network: m.roads.graph,
      real: m.roads.graph,
      water: m.mask.polygons,
      oats: m.nodes.map((n) => ({ x: n.x, y: n.y, r: 0.01, name: n.name })),
      kmPerUnit: m.kmPerUnit,
    });
    const svg = posterSvg(data);
    expect(svg.length).toBeGreaterThan(10_000);
    const p = planPoster(data);
    expect(findOverlaps(p.boxes)).toEqual([]);
  });
});
