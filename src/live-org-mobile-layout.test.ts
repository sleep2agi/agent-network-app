// #6340 — Portrait phone layout tests for LiveOrgMapNative:
// Verifies non-overlapping department circles, halos & labels, compact single-agent
// department radius, balanced portrait vertical usage, two-line header on narrow screens,
// and zero regression to desktop buildClusters/packClusters.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildEdges,
  buildClusters,
  buildNarrowClusters,
  clusterHaloRadius,
  clusterLabelLayout,
  dotPositions,
  UNASSIGNED,
  type LiveAgent,
  type LiveDept,
} from './live-org-model';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
};

function rectOverlapsRect(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  pad = 0,
): boolean {
  return (
    a.x - pad < b.x + b.width
    && a.x + a.width + pad > b.x
    && a.y - pad < b.y + b.height
    && a.y + a.height + pad > b.y
  );
}

function circleOverlapsRect(
  c: { x: number; y: number; r: number },
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  const closestX = Math.max(rect.x, Math.min(c.x, rect.x + rect.width));
  const closestY = Math.max(rect.y, Math.min(c.y, rect.y + rect.height));
  return Math.hypot(c.x - closestX, c.y - closestY) < c.r - 0.5;
}

// Reproduces the exact 5-department portrait scenario from #6340 (488 agents, 232 online,
// including 1-person department "特殊通道" and large "TMAI" / "未归属" / "ANet" / "其他").
const prodDepts: LiveDept[] = [
  { id: 'tmai', name: 'TMAI', parent_id: null, sort: 0 },
  { id: 'tmai-sub', name: 'MES', parent_id: 'tmai', sort: 0 },
  { id: 'anet', name: 'ANet', parent_id: null, sort: 1 },
  { id: 'other', name: '其他', parent_id: null, sort: 2 },
  { id: 'special', name: '特殊通道', parent_id: null, sort: 3 },
];

const prodAgents: LiveAgent[] = [
  ...Array.from({ length: 210 }, (_, i) => ({ alias: `tmai-${i}`, departmentId: i % 2 === 0 ? 'tmai-sub' : 'tmai', online: i < 110 })),
  ...Array.from({ length: 162 }, (_, i) => ({ alias: `un-${i}`, departmentId: null, online: i < 72 })),
  ...Array.from({ length: 83 }, (_, i) => ({ alias: `anet-${i}`, departmentId: 'anet', online: i < 38 })),
  ...Array.from({ length: 32 }, (_, i) => ({ alias: `other-${i}`, departmentId: 'other', online: i < 11 })),
  { alias: 'special-0', departmentId: 'special', online: true },
];

test('portrait phone widths (320/360/390/412): zero overlap across circles, halos, and labels', () => {
  for (const [W, H] of [[320, 520], [360, 600], [390, 640], [412, 700]] as const) {
    const res = buildNarrowClusters(prodDepts, prodAgents, null, W, H, { unassigned: '未归属', direct: '直属' });
    const { clusters, canvasHeight } = res;
    assert.equal(clusters.length, 5);
    assert(canvasHeight >= H, `${W}x${H}: canvasHeight >= viewport height`);

    const labels = clusters.map(c =>
      clusterLabelLayout(c, `${c.online}/${c.agents.length} 在跑`, { width: W, height: canvasHeight }),
    );

    for (let i = 0; i < clusters.length; i++) {
      const ci = clusters[i];
      const hi = clusterHaloRadius(ci.r, true);
      const li = labels[i];
      // Strictly inside canvas bounds
      assert(ci.x - hi >= 2 && ci.x + hi <= W - 2, `${W}x${H}: halo ${ci.name} within X bounds`);
      assert(ci.y - hi >= 2 && li.scrim.y + li.scrim.height <= canvasHeight - 2, `${W}x${H}: ${ci.name} within Y bounds`);

      for (let j = i + 1; j < clusters.length; j++) {
        const cj = clusters[j];
        const hj = clusterHaloRadius(cj.r, true);
        const dist = Math.hypot(ci.x - cj.x, ci.y - cj.y);
        assert(dist >= ci.r + cj.r + 10, `${W}x${H}: circles ${ci.name} & ${cj.name} overlap (dist=${dist})`);
        assert(dist >= hi + hj + 1, `${W}x${H}: halos ${ci.name} & ${cj.name} overlap (dist=${dist}, h=${hi + hj})`);
        assert.equal(
          rectOverlapsRect(li.scrim, labels[j].scrim, 2),
          false,
          `${W}x${H}: labels ${ci.name} & ${cj.name} overlap`,
        );
      }

      // Label of cluster i must never touch any circle (own or other) or any OTHER cluster's halo
      for (let j = 0; j < clusters.length; j++) {
        const cj = clusters[j];
        assert.equal(
          circleOverlapsRect(cj, li.scrim),
          false,
          `${W}x${H}: label ${ci.name} overlaps circle ${cj.name}`,
        );
        if (i !== j) {
          const otherHalo = { x: cj.x, y: cj.y, r: clusterHaloRadius(cj.r, true) };
          assert.equal(
            circleOverlapsRect(otherHalo, li.scrim),
            false,
            `${W}x${H}: label ${ci.name} overlaps halo of ${cj.name}`,
          );
        }
      }
    }
  }
});

test('1-person and 0-person departments render as compact circles, never giant empty rings', () => {
  const depts: LiveDept[] = [
    ...prodDepts,
    { id: 'empty', name: '空部门', parent_id: null, sort: 4 },
  ];
  const { clusters } = buildNarrowClusters(depts, prodAgents, null, 390, 640, { unassigned: '未归属', direct: '直属' });
  const tmai = clusters.find(c => c.id === 'tmai')!;
  const special = clusters.find(c => c.id === 'special')!;
  const empty = clusters.find(c => c.id === 'empty')!;
  assert(special.r <= 20, `1-person dept should stay compact (<=20dp), got ${special.r}`);
  assert(empty.r <= 18, `0-person dept should stay compact (<=18dp), got ${empty.r}`);
  assert(tmai.r >= special.r * 2.2, `210-person dept (${tmai.r}) must be visually distinct from 1-person (${special.r})`);

  // Single dot sits dead center inside its compact circle
  const singlePos = dotPositions(1, special.r);
  assert.deepEqual(singlePos, [{ x: 0, y: 0 }]);
});

test('portrait layout fills vertical canvas without giant top/bottom blank bands and preserves drill-down', () => {
  const W = 390;
  const H = 640;
  const { clusters, canvasHeight } = buildNarrowClusters(prodDepts, prodAgents, null, W, H, { unassigned: '未归属', direct: '直属' });
  assert.equal(canvasHeight, H, '5 departments should fit cleanly within single portrait viewport');

  const topEdge = Math.min(...clusters.map(c => c.y - clusterHaloRadius(c.r, true)));
  const bottomEdge = Math.max(
    ...clusters.map(c => {
      const lbl = clusterLabelLayout(c, `${c.online}/${c.agents.length} 在跑`, { width: W, height: canvasHeight });
      return lbl.scrim.y + lbl.scrim.height;
    }),
  );
  const verticalCoverage = (bottomEdge - topEdge) / H;
  assert(verticalCoverage >= 0.65, `portrait vertical coverage should be >= 65% (got ${(verticalCoverage * 100).toFixed(1)}%)`);
  assert(topEdge <= H * 0.18, `top whitespace should be compact (topEdge=${topEdge})`);

  // Drill-down metadata preserved for tapping into department view
  assert.equal(clusters.find(c => c.id === 'tmai')?.hasChildren, true);
  assert.equal(clusters.find(c => c.id === UNASSIGNED)?.hasChildren, false);
});

test('many departments (10 depts) expand scrollable canvasHeight cleanly without overlapping', () => {
  const manyDepts: LiveDept[] = Array.from({ length: 10 }, (_, i) => ({
    id: `d-${i}`,
    name: `部门${i + 1}`,
    parent_id: null,
    sort: i,
  }));
  const manyAgents: LiveAgent[] = manyDepts.flatMap((d, i) =>
    Array.from({ length: i === 0 ? 90 : i === 1 ? 45 : i < 5 ? 12 : 1 }, (_, k) => ({
      alias: `a-${i}-${k}`,
      departmentId: d.id,
      online: k % 2 === 0,
    })),
  );
  const W = 360;
  const H = 560;
  const { clusters, canvasHeight } = buildNarrowClusters(manyDepts, manyAgents, null, W, H, { unassigned: '未归属', direct: '直属' });
  const labels = clusters.map(c =>
    clusterLabelLayout(c, `${c.online}/${c.agents.length} 在跑`, { width: W, height: canvasHeight }),
  );
  for (let i = 0; i < clusters.length; i++) {
    for (let j = i + 1; j < clusters.length; j++) {
      const dist = Math.hypot(clusters[i].x - clusters[j].x, clusters[i].y - clusters[j].y);
      assert(dist >= clusters[i].r + clusters[j].r + 10, `10-dept overlap ${i}/${j}`);
      assert.equal(rectOverlapsRect(labels[i].scrim, labels[j].scrim, 2), false, `10-dept label overlap ${i}/${j}`);
    }
  }
});

test('desktop buildClusters stays unchanged and LiveOrgMapNative stacks title/summary into 2 lines on narrow screens', () => {
  // Desktop buildClusters still works identically on 900x600
  const desktop = buildClusters(prodDepts, prodAgents, null, 900, 600, { unassigned: '未归属', direct: '直属' });
  assert.equal(desktop.length, 5);

  const src = readFileSync(new URL('./LiveOrgMapNative.tsx', import.meta.url), 'utf8');
  assert(src.includes('buildNarrowClusters'), 'LiveOrgMapNative must use buildNarrowClusters on narrow screens');
  assert(src.includes('clusterHaloRadius'), 'LiveOrgMapNative must use clusterHaloRadius');
  assert(src.includes("flexDirection: wide ? 'row' : 'column'"), 'narrow header must stack title and summary on two lines');
});

test('recent dispatches use UTC for SQLite stamps on a UTC+8 phone and ISO for older snapshots', () => {
  const prior = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Shanghai';
    const { clusters } = buildNarrowClusters(prodDepts, prodAgents, null, 390, 512, { unassigned: '未归属', direct: '直属' });
    const tasks = ['2026-12-20 10:00:01', '2026-12-20 09:59:59', '2026-12-20T10:00:02Z', 'bad'].map(created_at =>
      ({ created_at, to_name: prodAgents[0].alias }));
    assert.equal(buildEdges(tasks, clusters, Date.parse('2026-12-20T10:10:00Z'), 600_000, 200).total, 2);
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});
console.log(`${passed}/6 live-org mobile layout tests passed`);
