// #6181 — Real Markdown table layout for both mobile and desktop.
// Replaces the legacy stacked Key-Value fallback with a single consistent table model:
//   - `grid-flex`: fits directly inside the measured message content width W (2–4 short columns on 390px, wider tables on desktop)
//   - `grid-scroll`: horizontal scroll container when the sum of readable minimum column widths exceeds W
//
// Pure on purpose (no react-native import) so bun unit tests and Yoga layout guards run the exact same algorithm.
import { inlinePlainText, parseInline, type InlineNode } from './markdown-model';

export type TableLayout = 'grid-flex' | 'grid-scroll';
export type TableCellAlign = 'left' | 'right';

export interface NormalizedTable {
  columns: number;
  header: string[];
  body: string[][];
}

export interface TableColumnPlan {
  width: number;
  align: TableCellAlign;
  numeric: boolean;
  headerText: string;
}

export interface TableLayoutPlan {
  mode: TableLayout;
  columns: number;
  viewportWidth: number;
  totalWidth: number;
  padX: number;
  padY: number;
  fontSize: number;
  lineHeight: number;
  columnPlans: TableColumnPlan[];
  header: string[];
  body: string[][];
}

export interface TableScrollHintState {
  overflow: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
  maxScrollX: number;
}

export interface PlanTableOptions {
  /** Measured net inner width W of the message content area (px). */
  contentWidth?: number;
  /** True for phone/compact touch viewports (14/20 font, padX 10); false for desktop (14/21 font, padX 12). */
  compact?: boolean;
  /** Effective text scale multiplier (from uiScale().fontMultiplier, default 1). */
  fontScale?: number;
  /** Outer frame horizontal border width consumed on each side (default 1px). */
  borderWidth?: number;
}

/** Normalize raw rows: column count = widest row, missing trailing cells padded with ''. */
export function normalizeTableRows(rows: string[][]): NormalizedTable {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { columns: 0, header: [], body: [] };
  }
  const columns = rows.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0);
  if (columns === 0) return { columns: 0, header: [], body: [] };
  const padRow = (row: string[] | undefined): string[] =>
    Array.from({ length: columns }, (_, i) => (typeof row?.[i] === 'string' ? row[i].trim() : ''));
  return {
    columns,
    header: padRow(rows[0]),
    body: rows.slice(1).map(padRow),
  };
}

const PLACEHOLDER_RE = /^(?:[-–—/·•]+|n\/a|none|null|无)$/i;
const NUMERIC_CELL_RE = /^[+-]?(?:[$¥€£])?\d[\d,]*(?:\.\d+)?(?:\s*(?:%|ms|s|m|h|d|px|dp|B|KB|MB|GB|TB|条|个|项|行|次|页|人|天|小时|分钟))?(?:\s*\/\s*\d[\d,]*(?:\.\d+)?)?$/i;

/** Visible plain text of a Markdown cell (strips link URLs / emphasis delimiters / code ticks). */
export function cellPlainText(raw: string): string {
  return inlinePlainText(parseInline(raw || '')).trim();
}

export function isNumericCellText(plain: string): boolean {
  const s = plain.trim();
  if (!s) return false;
  return NUMERIC_CELL_RE.test(s);
}

/**
 * Detect whether a column holds numeric/metric values (ignoring empty cells and neutral placeholders).
 * Numeric columns right-align both header and body cells with `tabular-nums`.
 */
export function isNumericColumn(bodyCells: string[]): boolean {
  let numericCount = 0;
  for (const raw of bodyCells) {
    const plain = cellPlainText(raw);
    if (!plain || PLACEHOLDER_RE.test(plain)) continue;
    if (!isNumericCellText(plain)) return false;
    numericCount++;
  }
  return numericCount > 0;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

const isCjkOrWide = (code: number): boolean =>
  code >= 0x2e80 || (code >= 0x1100 && code <= 0x11ff);

const NARROW_ASCII = new Set(['i', 'l', 'I', '1', '.', ',', ':', ';', '!', '|', '/', '-', ' ', '\'', '`', '(', ')', '[', ']']);
const WIDE_ASCII = new Set(['m', 'w', 'M', 'W', '@', '%']);

function estimateInlineNodesWidth(nodes: InlineNode[], fontPx: number, codeFontPx: number): number {
  let w = 0;
  for (const node of nodes) {
    if (node.kind === 'strong' || node.kind === 'em') {
      const weightBoost = node.kind === 'strong' ? 1.05 : 1.0;
      w += estimateInlineNodesWidth(node.children, fontPx * weightBoost, codeFontPx);
      continue;
    }
    const text = node.text;
    if (node.kind === 'code') {
      for (let i = 0; i < text.length; i++) {
        w += isCjkOrWide(text.charCodeAt(i)) ? codeFontPx * 1.02 : codeFontPx * 0.66;
      }
      continue;
    }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const code = text.charCodeAt(i);
      if (isCjkOrWide(code)) w += fontPx * 1.02;
      else if (WIDE_ASCII.has(ch)) w += fontPx * 0.86;
      else if (ch >= '0' && ch <= '9') w += fontPx * 0.66;
      else if (NARROW_ASCII.has(ch)) w += fontPx * 0.36;
      else if (ch >= 'A' && ch <= 'Z') w += fontPx * 0.7;
      else w += fontPx * 0.58;
    }
  }
  return w;
}

/** Estimate single-line rendered width (px) of a Markdown cell including horizontal cell padding. */
export function estimateCellTextWidth(
  raw: string,
  fontPx: number,
  padX: number,
  isHeader = false,
): number {
  const trimmed = (raw || '').trim();
  if (!trimmed) return padX * 2 + Math.round(fontPx);
  const nodes = parseInline(trimmed);
  const baseFont = isHeader ? fontPx * 1.05 : fontPx;
  const codeFont = Math.max(11, fontPx * (13 / 14));
  const textW = estimateInlineNodesWidth(nodes, baseFont, codeFont);
  // +6px safety margin prevents awkward 1-char wraps (e.g. `128ms` with tabular-nums) across system fonts
  return Math.ceil(textW + padX * 2 + 6);
}

/**
 * Fallback viewport width estimate when `contentWidth` is omitted and `onLayout` has not fired yet.
 * Keeps frame 0 as a real table (never flashing stacked KV) until the measured width refines it.
 */
export function fallbackTableContentWidth(windowWidth: number, compact: boolean): number {
  const safeWin = Number.isFinite(windowWidth) && windowWidth > 0 ? windowWidth : 390;
  if (compact) {
    return Math.max(180, Math.min(560, Math.floor((safeWin - 32) * 0.85) - 16));
  }
  return Math.max(240, Math.min(608, Math.floor(safeWin * 0.85) - 32));
}

/**
 * Legacy helper retained for API callers — NEVER returns 'stacked'.
 * Always chooses between adaptive grid (`grid-flex`) and horizontal scroll (`grid-scroll`).
 */
export const tableLayoutFor = (columns: number, _native: boolean): TableLayout =>
  columns <= 4 ? 'grid-flex' : 'grid-scroll';

export function reportTableLayout(
  columns: number,
  width: number | undefined,
  _mouse: boolean,
  _native: boolean,
): TableLayout {
  if (columns <= 1) return 'grid-flex';
  if (width === undefined) return tableLayoutFor(columns, false);
  const minBudget = columns <= 3 ? 64 : columns === 4 ? 62 : 76;
  return width >= columns * minBudget ? 'grid-flex' : 'grid-scroll';
}

/**
 * Plan exact column widths, alignment, typography, and fit-vs-scroll mode for a Markdown table.
 */
export function planTableLayout(rows: string[][], opts: PlanTableOptions = {}): TableLayoutPlan {
  const compact = opts.compact ?? true;
  const rawScale = typeof opts.fontScale === 'number' && Number.isFinite(opts.fontScale) && opts.fontScale > 0
    ? opts.fontScale
    : 1;
  const scale = clamp(rawScale, 0.8, 1.6);
  const padX = compact ? 10 : 12;
  const padY = 8;
  const fontSize = 14;
  const lineHeight = compact ? 20 : 21;
  const scaledFontPx = fontSize * scale;
  const borderWidth = typeof opts.borderWidth === 'number' && Number.isFinite(opts.borderWidth) && opts.borderWidth >= 0
    ? opts.borderWidth
    : 1;

  const normalized = normalizeTableRows(rows);
  const rawViewport = typeof opts.contentWidth === 'number' && Number.isFinite(opts.contentWidth) && opts.contentWidth > 0
    ? Math.floor(opts.contentWidth)
    : fallbackTableContentWidth(compact ? 390 : 1280, compact);
  const innerBudget = Math.max(120, rawViewport - Math.ceil(borderWidth * 2));

  if (normalized.columns === 0) {
    return {
      mode: 'grid-flex',
      columns: 0,
      viewportWidth: rawViewport,
      totalWidth: innerBudget,
      padX,
      padY,
      fontSize,
      lineHeight,
      columnPlans: [],
      header: [],
      body: [],
    };
  }

  if (normalized.columns === 1) {
    const colCells = normalized.body.map(r => r[0] ?? '');
    const numeric = isNumericColumn(colCells);
    return {
      mode: 'grid-flex',
      columns: 1,
      viewportWidth: rawViewport,
      totalWidth: innerBudget,
      padX,
      padY,
      fontSize,
      lineHeight,
      columnPlans: [{
        width: innerBudget,
        align: numeric ? 'right' : 'left',
        numeric,
        headerText: cellPlainText(normalized.header[0] ?? ''),
      }],
      header: normalized.header,
      body: normalized.body,
    };
  }

  interface ColMetrics {
    numeric: boolean;
    headerText: string;
    headerW: number;
    maxBodyW: number;
    maxW: number;
    minW: number;
    prefW: number;
    scrollW: number;
    growWeight: number;
    isLongText: boolean;
  }

  const shortTagCap = Math.round(96 * scale);
  const shortTagFloor = Math.round(56 * scale);
  const numericFloor = Math.round(52 * scale);
  const numericMinCap = Math.round(84 * scale);
  const descMinFloor = Math.round(108 * scale);
  const descMinCap = Math.round(132 * scale);
  const scrollDescFloor = Math.round(136 * scale);
  const scrollDescCap = Math.round((compact ? 228 : 260) * scale);

  const metrics: ColMetrics[] = Array.from({ length: normalized.columns }, (_, colIdx) => {
    const rawHeader = normalized.header[colIdx] ?? '';
    const headerText = cellPlainText(rawHeader);
    const bodyCells = normalized.body.map(r => r[colIdx] ?? '');
    const numeric = isNumericColumn(bodyCells);
    const headerW = estimateCellTextWidth(rawHeader, scaledFontPx, padX, true);
    let maxBodyW = padX * 2 + Math.round(scaledFontPx);
    for (const cell of bodyCells) {
      const w = estimateCellTextWidth(cell, scaledFontPx, padX, false);
      if (w > maxBodyW) maxBodyW = w;
    }
    const maxW = Math.max(headerW, maxBodyW);
    const isLongText = !numeric && maxW > Math.round(112 * scale);

    let minW: number;
    let prefW: number;
    let scrollW: number;
    let growWeight: number;

    if (numeric) {
      minW = clamp(maxW, numericFloor, numericMinCap);
      prefW = clamp(maxW, minW, Math.round(104 * scale));
      scrollW = clamp(maxW, minW, Math.round(108 * scale));
      growWeight = 0.25;
    } else if (!isLongText) {
      minW = clamp(maxW, shortTagFloor, shortTagCap);
      prefW = Math.max(minW, Math.min(maxW, Math.round(116 * scale)));
      scrollW = clamp(maxW, Math.max(minW, Math.round(68 * scale)), Math.round(136 * scale));
      growWeight = colIdx === normalized.columns - 1 ? 2.6 : 1.0;
    } else {
      minW = clamp(Math.max(headerW, descMinFloor), Math.round(96 * scale), descMinCap);
      prefW = Math.max(minW, Math.min(maxW, scrollDescCap));
      scrollW = clamp(maxW, scrollDescFloor, scrollDescCap);
      growWeight = 3.2;
    }

    return {
      numeric,
      headerText,
      headerW,
      maxBodyW,
      maxW,
      minW,
      prefW,
      scrollW,
      growWeight,
      isLongText,
    };
  });

  const hasLongText = metrics.some(m => m.isLongText);
  if (!hasLongText) {
    for (let i = metrics.length - 1; i >= 0; i--) {
      if (!metrics[i].numeric) {
        metrics[i].growWeight = 3.0;
        break;
      }
    }
  }

  const sumMin = metrics.reduce((acc, m) => acc + m.minW, 0);

  if (sumMin > innerBudget) {
    const widths = metrics.map(m => Math.round(m.scrollW));
    const totalWidth = widths.reduce((acc, w) => acc + w, 0);
    return {
      mode: 'grid-scroll',
      columns: normalized.columns,
      viewportWidth: rawViewport,
      totalWidth: Math.max(totalWidth, innerBudget + 1),
      padX,
      padY,
      fontSize,
      lineHeight,
      columnPlans: metrics.map((m, idx) => ({
        width: widths[idx],
        align: m.numeric ? 'right' : 'left',
        numeric: m.numeric,
        headerText: m.headerText,
      })),
      header: normalized.header,
      body: normalized.body,
    };
  }

  const widths = metrics.map(m => m.minW);
  let rem = innerBudget - sumMin;

  if (rem > 0) {
    const fillPreferred = (predicate: (m: ColMetrics) => boolean) => {
      const needs = metrics.map((m, i) => (predicate(m) ? Math.max(0, m.prefW - widths[i]) : 0));
      const totalNeed = needs.reduce((a, b) => a + b, 0);
      if (totalNeed <= 0 || rem <= 0) return;
      const grant = Math.min(rem, totalNeed);
      let used = 0;
      for (let i = 0; i < metrics.length; i++) {
        if (needs[i] <= 0) continue;
        const add = Math.min(needs[i], Math.floor((grant * needs[i]) / totalNeed));
        widths[i] += add;
        used += add;
      }
      rem -= used;
      for (let i = metrics.length - 1; i >= 0 && rem > 0; i--) {
        if (predicate(metrics[i]) && widths[i] < metrics[i].prefW) {
          widths[i] += 1;
          rem -= 1;
        }
      }
    };
    fillPreferred(m => !m.numeric);
    fillPreferred(m => m.numeric);
  }

  if (rem > 0) {
    const totalWeight = metrics.reduce((a, m) => a + m.growWeight, 0) || metrics.length;
    let used = 0;
    for (let i = 0; i < metrics.length; i++) {
      const add = Math.floor((rem * metrics[i].growWeight) / totalWeight);
      widths[i] += add;
      used += add;
    }
    rem -= used;
    const order = metrics
      .map((m, i) => ({ i, w: m.growWeight }))
      .sort((a, b) => b.w - a.w || b.i - a.i);
    for (let k = 0; rem > 0; k = (k + 1) % order.length) {
      widths[order[k].i] += 1;
      rem -= 1;
    }
  }

  const totalWidth = widths.reduce((a, b) => a + b, 0);
  return {
    mode: 'grid-flex',
    columns: normalized.columns,
    viewportWidth: rawViewport,
    totalWidth,
    padX,
    padY,
    fontSize,
    lineHeight,
    columnPlans: metrics.map((m, idx) => ({
      width: widths[idx],
      align: m.numeric ? 'right' : 'left',
      numeric: m.numeric,
      headerText: m.headerText,
    })),
    header: normalized.header,
    body: normalized.body,
  };
}

/** Pure scroll-hint state calculator (12px directional edge fade visibility). */
export function computeScrollHintState(
  scrollX: number,
  contentWidth: number,
  viewportWidth: number,
  threshold = 2,
): TableScrollHintState {
  const maxScrollX = Math.max(0, Math.round(contentWidth - viewportWidth));
  if (maxScrollX <= threshold) {
    return { overflow: false, canScrollLeft: false, canScrollRight: false, maxScrollX: 0 };
  }
  const clampedX = clamp(Number.isFinite(scrollX) ? scrollX : 0, 0, maxScrollX);
  return {
    overflow: true,
    canScrollLeft: clampedX > threshold,
    canScrollRight: maxScrollX - clampedX > threshold,
    maxScrollX,
  };
}

/** Screen-reader label associating a body cell's value with its column header. */
export function cellA11yLabel(headerText: string, rawCell: string, colIndex: number): string {
  const col = (headerText || '').trim() || `第 ${colIndex + 1} 列`;
  const val = cellPlainText(rawCell);
  return val ? `${col}: ${val}` : `${col}: 空`;
}
