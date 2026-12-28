// #6929 (parent #6926 / #6925) — Zero-dependency ISO/IEC 18004 QR matrix & SVG renderer tests.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { encodeQrMatrix, qrToSvgData } from './qr-svg';

let passed = 0, total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// Verify finder pattern (7x7) at (r0, c0) matches ISO 18004 standard.
function assertFinder(modules: readonly (readonly boolean[])[], r0: number, c0: number) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      assert.equal(modules[r0 + dr][c0 + dc], border || center, `finder mismatch at (${r0 + dr},${c0 + dc})`);
    }
  }
}

// Decode format info (15-bit BCH(15,5) XOR 0x5412) and check syndrome === 0 + EC level M (00).
function decodeFormatBits(bits: number): { ecLevel: number; mask: number } {
  const unmasked = bits ^ 0x5412;
  let rem = unmasked;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  assert.equal(rem, 0, `format info BCH syndrome non-zero: ${rem}`);
  const data = unmasked >> 10;
  return { ecLevel: (data >> 3) & 3, mask: data & 7 };
}

check('encodes canonical pairing qr_uri with valid ISO 18004 finders, timing, dark module & BCH format info', () => {
  const uri = 'https://anet.sh/h/k9x2m7pq#pair=AbCdEf1234567890XyZ&v=1';
  const qr = encodeQrMatrix(uri);
  assert.ok(qr.version >= 1 && qr.version <= 10, `version=${qr.version}`);
  assert.equal(qr.size, 17 + 4 * qr.version);
  assert.equal(qr.modules.length, qr.size);
  assertFinder(qr.modules, 0, 0);
  assertFinder(qr.modules, 0, qr.size - 7);
  assertFinder(qr.modules, qr.size - 7, 0);
  // Dark module at (4*version + 9, 8)
  assert.equal(qr.modules[4 * qr.version + 9][8], true);
  // Timing patterns between separators
  for (let i = 8; i < qr.size - 8; i++) {
    assert.equal(qr.modules[6][i], i % 2 === 0, `row timing at ${i}`);
    assert.equal(qr.modules[i][6], i % 2 === 0, `col timing at ${i}`);
  }
  // Extract primary format info bits (top-left)
  const coords: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let fmt = 0;
  for (let i = 0; i < 15; i++) {
    const [r, c] = coords[i];
    if (qr.modules[r][c]) fmt |= 1 << (14 - i);
  }
  const decoded = decodeFormatBits(fmt);
  assert.equal(decoded.ecLevel, 0, 'EC level M (00)');
  assert.ok(decoded.mask >= 0 && decoded.mask <= 7);
});

check('supports short URLs (V1-V2) up to long direct URLs (V7+ with 18-bit version info BCH)', () => {
  const shortQr = encodeQrMatrix('https://anet.sh/h/abc');
  assert.ok(shortQr.version <= 3);
  const longUri = 'https://my-long-workspace-slug-01.h.anet.sh#pair=' + 'A'.repeat(96) + '&v=1';
  const longQr = encodeQrMatrix(longUri);
  assert.ok(longQr.version >= 7 && longQr.version <= 10, `expected V7..V10, got V${longQr.version}`);
  // Verify 18-bit version BCH syndrome === 0 from top-right 6x3 block
  let vbits = 0;
  for (let i = 0; i < 18; i++) {
    const r = Math.floor(i / 3);
    const c = longQr.size - 11 + (i % 3);
    if (longQr.modules[r][c]) vbits |= 1 << i;
  }
  let rem = vbits;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  assert.equal(rem, 0, `version info BCH syndrome non-zero: ${rem}`);
  assert.equal(vbits >> 12, longQr.version);
});

check('qrToSvgData produces deterministic, valid SVG path with quiet zone and rejects empty/oversized payload', () => {
  const uri = 'https://anet.sh/h/k9x2m7pq#pair=PairCode_2026_OK&v=1';
  const a = qrToSvgData(uri, { quietZone: 4 });
  const b = qrToSvgData(uri, { quietZone: 4 });
  assert.equal(a.path, b.path, 'deterministic SVG path');
  assert.equal(a.viewBoxSize, a.size + 8);
  assert.ok(a.path.startsWith('M4 4h7v1h-7Z'), 'top-left finder starts cleanly after quietZone=4');
  assert.ok(a.svg.includes(`viewBox="0 0 ${a.viewBoxSize} ${a.viewBoxSize}"`));
  assert.throws(() => encodeQrMatrix(''));
  assert.throws(() => encodeQrMatrix('x'.repeat(250)));
});

// Generic ISO/IEC 18004 Byte-mode EC-M decoder for V1..V10: verifies all alignment patterns,
// unmasks data modules, de-interleaves blocks, checks GF(256) RS syndrome === 0, and returns exact UTF-8 payload.
const VER_M_SPEC: ReadonlyArray<readonly [number, number, number, number, number, readonly number[]]> = [
  [10, 1, 16, 0, 0, []], [16, 1, 28, 0, 0, [6, 18]], [26, 1, 44, 0, 0, [6, 22]],
  [18, 2, 32, 0, 0, [6, 26]], [24, 2, 43, 0, 0, [6, 30]], [16, 4, 27, 0, 0, [6, 34]],
  [18, 4, 31, 0, 0, [6, 22, 38]], [22, 2, 38, 2, 39, [6, 24, 42]],
  [22, 3, 36, 2, 37, [6, 26, 46]], [26, 4, 43, 1, 44, [6, 28, 50]],
];

function assertAlignmentCenters(modules: readonly (readonly boolean[])[], size: number, align: readonly number[]): Array<[number, number]> {
  const centers: Array<[number, number]> = [];
  for (const ar of align) {
    for (const ac of align) {
      const overlapsFinder = (ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8);
      if (overlapsFinder) continue;
      centers.push([ar, ac]);
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const expected = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          assert.equal(modules[ar + dr][ac + dc], expected, `alignment mismatch at center (${ar},${ac}) offset (${dr},${dc})`);
        }
      }
    }
  }
  const expectedCount = align.length ? align.length * align.length - 3 : 0;
  assert.equal(centers.length, expectedCount, `expected ${expectedCount} alignment patterns`);
  return centers;
}

function roundTripDecodeQr(uri: string) {
  const { version, size, modules } = encodeQrMatrix(uri);
  const [ecLen, g1B, g1D, g2B, g2D, align] = VER_M_SPEC[version - 1];
  assertAlignmentCenters(modules, size, align);

  const fmtA: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let fmt = 0;
  for (let i = 0; i < 15; i++) if (modules[fmtA[i][0]][fmtA[i][1]]) fmt |= 1 << (14 - i);
  const { ecLevel, mask } = decodeFormatBits(fmt);
  assert.equal(ecLevel, 0, 'EC level M');

  const maskFns: Array<(r: number, c: number) => boolean> = [
    (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const isFunc = (r: number, c: number) => {
    if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8)) return true;
    if (r === 6 || c === 6) return true;
    if (version >= 7 && ((r < 6 && c >= size - 11 && c < size - 8) || (c < 6 && r >= size - 11 && r < size - 8))) return true;
    for (const ar of align) for (const ac of align) {
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8)) continue;
      if (Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2) return true;
    }
    return false;
  };
  const bits: number[] = [];
  let dir = -1;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = dir === -1 ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (isFunc(r, c)) continue;
        bits.push(modules[r][c] !== maskFns[mask](r, c) ? 1 : 0);
      }
    }
    dir = -dir;
  }
  const cws: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; cws.push(b);
  }
  const totalData = g1B * g1D + g2B * g2D;
  const totalBlocks = g1B + g2B;
  assert.equal(cws.length, totalData + totalBlocks * ecLen, `V${version} total codeword count`);

  const dBlocks: number[][] = [
    ...Array.from({ length: g1B }, () => [] as number[]),
    ...Array.from({ length: g2B }, () => [] as number[]),
  ];
  const eBlocks: number[][] = Array.from({ length: totalBlocks }, () => [] as number[]);
  let idx = 0;
  for (let i = 0; i < Math.max(g1D, g2D); i++) {
    for (let b = 0; b < totalBlocks; b++) {
      const cap = b < g1B ? g1D : g2D;
      if (i < cap) dBlocks[b].push(cws[idx++]);
    }
  }
  for (let i = 0; i < ecLen; i++) for (let b = 0; b < totalBlocks; b++) eBlocks[b].push(cws[idx++]);

  const exp = new Uint8Array(512), log = new Uint8Array(256);
  for (let x = 1, i = 0; i < 255; i++) { exp[i] = exp[i + 255] = x; log[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let b = 0; b < totalBlocks; b++) {
    const full = [...dBlocks[b], ...eBlocks[b]];
    for (let s = 0; s < ecLen; s++) {
      let val = 0;
      for (const cw of full) val = (val ? exp[log[val] + s] : 0) ^ cw;
      assert.equal(val, 0, `V${version} block ${b} RS syndrome[${s}] non-zero`);
    }
  }
  const dataBytes = dBlocks.flat();
  const streamBits = dataBytes.flatMap(b => Array.from({ length: 8 }, (_, k) => (b >> (7 - k)) & 1));
  const mode = (streamBits[0] << 3) | (streamBits[1] << 2) | (streamBits[2] << 1) | streamBits[3];
  assert.equal(mode, 4, 'Byte mode 0100');
  const lenBits = version >= 10 ? 16 : 8;
  let len = 0; for (let i = 0; i < lenBits; i++) len = (len << 1) | streamBits[4 + i];
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | streamBits[4 + lenBits + i * 8 + k]; out[i] = b;
  }
  assert.equal(new TextDecoder().decode(out), uri, `V${version} decoded payload matches original byte-for-byte`);
  return version;
}

check('round-trip decodes V1..V10 (including 148 B V8 & V10 16-bit length) with all alignment centers & RS syndrome === 0', () => {
  const cases: Array<[number, string]> = [
    [1, 'https://a.sh/1'], // 14 B (V1-M max)
    [2, 'https://anet.sh/h/abc#v=1'],
    [3, 'https://anet.sh/h/k9x2m7#pair=AbCdEf&v=1'],
    [4, 'https://anet.sh/h/k9x2m7pq#pair=AbCdEf1234567890XyZ&v=1'],
    [5, 'https://anet.sh/h/k9x2m7pq#pair=' + 'E'.repeat(40) + '&v=1'],
    [6, 'https://anet.sh/h/k9x2m7pq#pair=' + 'F'.repeat(60) + '&v=1'],
    [7, 'https://anet.sh/h/my-studio-mac-07#pair=' + 'A'.repeat(72) + '&v=1'],
    [8, 'https://my-long-workspace-slug-01.h.anet.sh#pair=' + 'B'.repeat(95) + '&v=1'], // exact 148 B
    [9, 'https://my-long-workspace-slug-01.h.anet.sh#pair=' + 'D'.repeat(120) + '&v=1'],
    [10, 'https://my-long-workspace-slug-01.h.anet.sh#pair=' + 'C'.repeat(145) + '&v=1'],
  ];
  assert.equal(cases[7][1].length, 148);
  for (const [expectedVer, uri] of cases) {
    assert.equal(roundTripDecodeQr(uri), expectedVer, `expected V${expectedVer} for len=${uri.length}`);
  }
  // Explicitly verify timing-line alignment centers for V7, V8, V10 are intact
  const v7 = encodeQrMatrix(cases[6][1]);
  assert.deepEqual(assertAlignmentCenters(v7.modules, v7.size, [6, 22, 38]), [[6, 22], [22, 6], [22, 22], [22, 38], [38, 22], [38, 38]]);
  const v8 = encodeQrMatrix(cases[7][1]);
  assert.deepEqual(assertAlignmentCenters(v8.modules, v8.size, [6, 24, 42]), [[6, 24], [24, 6], [24, 24], [24, 42], [42, 24], [42, 42]]);
  const v10 = encodeQrMatrix(cases[9][1]);
  assert.deepEqual(assertAlignmentCenters(v10.modules, v10.size, [6, 28, 50]), [[6, 28], [28, 6], [28, 28], [28, 50], [50, 28], [50, 50]]);
});

check('qr-svg.ts escapes fg/bg SVG attributes and has zero external imports or console.*', () => {
  const escaped = qrToSvgData('https://anet.sh/h/k9x2m7pq#pair=AbCdEf123456&v=1', { fg: '#111" onclick="alert(1)', bg: '<script>&' });
  assert.ok(escaped.svg.includes('fill="#111&quot; onclick=&quot;alert(1)"'));
  assert.ok(escaped.svg.includes('fill="&lt;script&gt;&amp;"'));
  const src = readFileSync(new URL('./qr-svg.ts', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\s+/m.test(src), 'zero external imports');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(src), 'no console.*');
});

console.log(`qr-svg: ${passed}/${total} passed`);
