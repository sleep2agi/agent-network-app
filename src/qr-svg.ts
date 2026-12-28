// #6929 (parent #6926 / #6925) — Zero-dependency ISO/IEC 18004 QR Code (Byte mode, EC Level M, V1-V10) + SVG path.
// [dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, alignCenters]
const VER_M: ReadonlyArray<readonly [number, number, number, number, number, number, readonly number[]]> = [
  [16, 10, 1, 16, 0, 0, []], [28, 16, 1, 28, 0, 0, [6, 18]], [44, 26, 1, 44, 0, 0, [6, 22]],
  [64, 18, 2, 32, 0, 0, [6, 26]], [86, 24, 2, 43, 0, 0, [6, 30]], [108, 16, 4, 27, 0, 0, [6, 34]],
  [124, 18, 4, 31, 0, 0, [6, 22, 38]], [154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [182, 22, 3, 36, 2, 37, [6, 26, 46]], [216, 26, 4, 43, 1, 44, [6, 28, 50]],
];
const GF_EXP = new Uint8Array(512), GF_LOG = new Uint8Array(256);
for (let x = 1, i = 0; i < 255; i++) { GF_EXP[i] = GF_EXP[i + 255] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
const gfMul = (a: number, b: number) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(gen.length + 1);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= gfMul(gen[j], GF_EXP[i]); }
    gen = next;
  }
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const f = data[i] ^ rem[0]; rem.copyWithin(0, 1); rem[ecLen - 1] = 0;
    if (f) for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], f);
  }
  return rem;
}

const bchBits = (data: number, dataLen: number, poly: number, deg: number) => {
  let rem = data << deg;
  for (let i = dataLen + deg - 1; i >= deg; i--) if ((rem >> i) & 1) rem ^= poly << (i - deg);
  return (data << deg) | rem;
};

const MASKS: ReadonlyArray<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penaltyScore(grid: boolean[][]): number {
  const n = grid.length; let score = 0, dark = 0;
  for (let r = 0; r < n; r++) {
    let rRun = 1, cRun = 1, rBits = 0, cBits = 0;
    for (let c = 0; c < n; c++) {
      if (grid[r][c]) dark++;
      rBits = ((rBits << 1) | (grid[r][c] ? 1 : 0)) & 0x7ff;
      cBits = ((cBits << 1) | (grid[c][r] ? 1 : 0)) & 0x7ff;
      if (c >= 10) {
        if (rBits === 0x5d0 || rBits === 0x05d) score += 40;
        if (cBits === 0x5d0 || cBits === 0x05d) score += 40;
      }
      if (c > 0) { if (grid[r][c] === grid[r][c - 1]) rRun++; else { if (rRun >= 5) score += rRun - 2; rRun = 1; } }
      if (c > 0) { if (grid[c][r] === grid[c - 1][r]) cRun++; else { if (cRun >= 5) score += cRun - 2; cRun = 1; } }
      if (r + 1 < n && c + 1 < n && grid[r][c] === grid[r][c + 1] && grid[r][c] === grid[r + 1][c] && grid[r][c] === grid[r + 1][c + 1]) score += 3;
    }
    if (rRun >= 5) score += rRun - 2;
    if (cRun >= 5) score += cRun - 2;
  }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

export type QrMatrix = { version: number; size: number; modules: boolean[][] };
export type QrSvgData = { version: number; size: number; quietZone: number; viewBoxSize: number; path: string; svg: string };

export function encodeQrMatrix(text: string): QrMatrix {
  if (!text) throw new Error('qr_empty_text');
  const bytes = new TextEncoder().encode(text);
  const verIdx = VER_M.findIndex(([cap], idx) => bytes.length <= cap - (idx >= 9 ? 3 : 2));
  if (verIdx === -1) throw new Error('qr_payload_too_large');
  const version = verIdx + 1, [dataCap, ecLen, g1B, g1D, g2B, g2D, align] = VER_M[verIdx];

  const bits: number[] = [];
  const push = (val: number, len: number) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(0b0100, 4); push(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, dataCap * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = new Uint8Array(dataCap);
  for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; data[i >> 3] = b; }
  for (let i = bits.length >> 3, p = 0; i < dataCap; i++, p ^= 1) data[i] = p ? 0x11 : 0xec;

  const dBlocks: Uint8Array[] = [], eBlocks: Uint8Array[] = [];
  let pos = 0;
  for (const [cnt, len] of [[g1B, g1D], [g2B, g2D]] as const) {
    for (let i = 0; i < cnt; i++) { const blk = data.subarray(pos, pos + len); pos += len; dBlocks.push(blk); eBlocks.push(rsRemainder(blk, ecLen)); }
  }
  const codewords: number[] = [];
  for (let i = 0; i < Math.max(g1D, g2D); i++) for (const b of dBlocks) if (i < b.length) codewords.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of eBlocks) codewords.push(e[i]);

  const size = 17 + 4 * version;
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const fixed: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const setFixed = (r: number, c: number, v: boolean) => { if (r >= 0 && r < size && c >= 0 && c < size) { grid[r][c] = v; fixed[r][c] = true; } };

  for (const [fr, fc] of [[0, 0], [0, size - 7], [size - 7, 0]] as const) {
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
      const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      setFixed(fr + dr, fc + dc, inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)));
    }
  }
  for (let i = 8; i < size - 8; i++) { setFixed(6, i, i % 2 === 0); setFixed(i, 6, i % 2 === 0); }
  setFixed(4 * version + 9, 8, true);
  for (const r of align) for (const c of align) {
    if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) setFixed(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  const fmtA: Array<[number, number]> = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const fmtB: Array<[number, number]> = [[size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8], [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]];
  for (const [r, c] of [...fmtA, ...fmtB]) setFixed(r, c, false);
  if (version >= 7) {
    const vBits = bchBits(version, 6, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const b = ((vBits >> i) & 1) === 1, a = Math.floor(i / 3), c = size - 11 + (i % 3); setFixed(a, c, b); setFixed(c, a, b); }
  }

  let bitIdx = 0, dir = -1;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = dir === -1 ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (fixed[r][c]) continue;
        grid[r][c] = (((codewords[bitIdx >> 3] ?? 0) >> (7 - (bitIdx & 7))) & 1) === 1;
        bitIdx++;
      }
    }
    dir = -dir;
  }

  let bestPen = Infinity, bestGrid = grid;
  for (let m = 0; m < 8; m++) {
    const fn = MASKS[m];
    const cand = grid.map((row, r) => row.map((v, c) => (fixed[r][c] ? v : v !== fn(r, c))));
    const fmt = bchBits(m, 5, 0x537, 10) ^ 0x5412; // EC Level M = 00
    for (let i = 0; i < 15; i++) { const b = ((fmt >> (14 - i)) & 1) === 1; cand[fmtA[i][0]][fmtA[i][1]] = b; cand[fmtB[i][0]][fmtB[i][1]] = b; }
    const pen = penaltyScore(cand);
    if (pen < bestPen) { bestPen = pen; bestGrid = cand; }
  }
  return { version, size, modules: bestGrid };
}

const escSvgAttr = (v: string): string => v.replace(/[&"'<>]/g, ch => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' }[ch]!));

export function qrToSvgData(text: string, opts: { quietZone?: number; fg?: string; bg?: string } = {}): QrSvgData {
  const { version, size, modules } = encodeQrMatrix(text);
  const quietZone = Math.max(0, Math.floor(opts.quietZone ?? 4));
  const viewBoxSize = size + quietZone * 2;
  const segs: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r][c]) { c++; continue; }
      const start = c; while (c < size && modules[r][c]) c++;
      const run = c - start;
      segs.push(`M${start + quietZone} ${r + quietZone}h${run}v1h-${run}Z`);
    }
  }
  const path = segs.join(''), fg = escSvgAttr(opts.fg ?? '#000'), bg = escSvgAttr(opts.bg ?? '#fff');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
  return { version, size, quietZone, viewBoxSize, path, svg };
}
