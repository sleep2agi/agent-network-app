import { useChatTheme, chatStyles } from './chat-theme';
import { Fragment, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './ui-text';
import { colors as appColors, onThemeChange, spacing, radius } from './theme';
import { onUiScaleChange, uiScale } from './ui-scale';
import { MineBubble, MineBubbleContext, useMineBubble } from './bubble-ink';
import { isSafeMarkdownUrl, parseInline, parseMarkdownBlocks, type InlineNode } from './markdown-model';
import { foldCode, foldLabel } from './markdown-code-fold';
import { foldLongMessage, longMessageFoldLabel } from './markdown-message-fold';
import { useTranslation } from './i18n-react';
import { listIndent, markdownLayout } from './bubble-layout';
import { openExternal } from './open-external';
import { registerEdgeSwipeBlock } from './edge-swipe-back-store';
import { withWebTextCursor } from './web-cursor';
import {
  cellA11yLabel,
  computeScrollHintState,
  createTableEdgeSwipeGuard,
  fallbackTableContentWidth,
  nativeTableGridResponderProps,
  planTableLayout,
  resolveTableScrollConfig,
  type TableEdgeSwipeGuard,
} from './table-layout';

export async function openMarkdownUrl(url: string) {
  if (!isSafeMarkdownUrl(url)) return;
  await openExternal(url);
}

// 行内解析在 markdown-model.ts 的 parseInline(纯函数、有测试):裸链接 / 行内代码 / [文字](链接) 是原子段,
// 里面的 `_`、`*` 一个都不当记号;`_` 遵守 CommonMark 词内规则(snake_case 原样)。
function LinkText({ url, label }: { url: string; label: string }) {
  const styles = useMd();
  const safe = isSafeMarkdownUrl(url);
  return <Text accessibilityRole={safe ? 'link' : undefined} style={safe ? styles.link : undefined} onPress={safe ? (event) => { event.stopPropagation(); void openMarkdownUrl(url).catch(() => {}); } : undefined}>{label}</Text>;
}

function InlineNodes({ nodes }: { nodes: InlineNode[] }) {
  const styles = useMd();
  return <>{nodes.map((node, key) => {
    if (node.kind === 'text') return <Fragment key={key}>{node.text}</Fragment>;
    if (node.kind === 'code') return <Text key={key} style={styles.inlineCode}>{node.text}</Text>;
    if (node.kind === 'link' || node.kind === 'autolink') return <LinkText key={key} url={node.url} label={node.text} />;
    if (node.kind === 'strong') return <Text key={key} style={styles.strong}><InlineNodes nodes={node.children} /></Text>;
    return <Text key={key} style={styles.em}><InlineNodes nodes={node.children} /></Text>;
  })}</>;
}

function Inline({ text }: { text: string }) {
  return <InlineNodes nodes={parseInline(text)} />;
}

// 安卓:inverted FlatList 里无约束横向 ScrollView 会把代码块撑成看不见文字的整屏高气泡(2026-09-12 社区截图),
// 代码块原生端仍不嵌套滚动;宽表格走下方专用 TableBlock(flexGrow:0 + 实测内容定高 + nestedScrollEnabled)。
const NATIVE = Platform.OS !== 'web';

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || '').replace('#', '');
  if (clean.length !== 6) return `rgba(0,0,0,${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return `rgba(0,0,0,${alpha})`;
  return `rgba(${r},${g},${b},${alpha})`;
}

// 源码行号挂到渲染元素上(web:dataSet → data-md-line / data-md-end)。只有规则文件阅读模式传
// sourceLines 才挂;聊天里 on=false,一个属性都不多。
type Src = (start?: number, end?: number) => object;
const NO_SRC: Src = () => ({});
const WITH_SRC: Src = (start, end) => (start == null ? {} : ({ dataSet: { mdLine: String(start), mdEnd: String(end ?? start) } } as object));

function TableEdgeFade({ side }: { side: 'left' | 'right' }) {
  const { colors } = useChatTheme();
  const styles = useStyles(appStyles);
  const baseStyle = side === 'left' ? styles.tableFadeLeft : styles.tableFadeRight;
  if (!NATIVE) {
    const dir = side === 'right' ? 'to right' : 'to left';
    const bgImage = `linear-gradient(${dir}, ${hexToRgba(colors.card, 0)}, ${hexToRgba(colors.card, 0.92)})`;
    return (
      <View
        testID={side === 'left' ? 'markdown-table-fade-left' : 'markdown-table-fade-right'}
        pointerEvents="none"
        style={[baseStyle, { backgroundImage: bgImage } as any]}
      />
    );
  }
  const alphas = side === 'right' ? [0.22, 0.54, 0.88] : [0.88, 0.54, 0.22];
  return (
    <View
      testID={side === 'left' ? 'markdown-table-fade-left' : 'markdown-table-fade-right'}
      pointerEvents="none"
      style={[baseStyle, styles.tableFadeNativeRow]}
    >
      {alphas.map((a, i) => (
        <View key={i} style={{ width: 4, backgroundColor: colors.card, opacity: a }} />
      ))}
    </View>
  );
}

// #6181 专用真表格组件：仅自适应网格 (`grid-flex`) 与可横滚网格 (`grid-scroll`)，彻底取消手机端竖排 KV 拆分。
// rootProps: 挂在表格最外层元素上(规则文件原生阅读区用它报块布局)。
function TableBlock({ rows, rowLines, src = NO_SRC, rootProps, width, mouse }: {
  rows: string[][];
  rowLines?: number[];
  src?: Src;
  rootProps?: { onLayout?: (event: any) => void; [key: string]: any };
  width?: number;
  mouse?: boolean;
}) {
  const { colors, mode: chatMode } = useChatTheme();
  const styles = useStyles(appStyles);
  const { width: winWidth, fontScale: osFontScale } = useWindowDimensions();
  const [uiFontScale, setUiFontScale] = useState(() => uiScale().fontMultiplier);
  useEffect(() => onUiScaleChange(() => setUiFontScale(uiScale().fontMultiplier)), []);

  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const tableRef = useRef<any>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const scrollXRef = useRef(0);
  const scrollViewportRef = useRef<number | null>(null);
  const edgeSwipeGuardRef = useRef<TableEdgeSwipeGuard | null>(null);
  if (!edgeSwipeGuardRef.current) {
    edgeSwipeGuardRef.current = createTableEdgeSwipeGuard(registerEdgeSwipeBlock, false);
  }

  const finePointer = !NATIVE && (mouse ?? (typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(pointer: fine)').matches : true));
  const compact = NATIVE || winWidth < 768 || !finePointer;

  const hasExplicitWidth = typeof width === 'number' && Number.isFinite(width) && width > 0;
  useEffect(() => {
    setMeasuredWidth(null);
    scrollViewportRef.current = null;
  }, [winWidth, hasExplicitWidth ? Math.floor(width) : 0]);
  const effectiveWidth = hasExplicitWidth
    ? (measuredWidth !== null ? Math.min(Math.floor(width), measuredWidth) : Math.floor(width))
    : (measuredWidth ?? fallbackTableContentWidth(winWidth, compact));
  const effectiveFontScale = uiFontScale !== 1 ? uiFontScale : (Number.isFinite(osFontScale) && osFontScale > 0 ? osFontScale : 1);
  const borderWidth = StyleSheet.hairlineWidth;

  const plan = useMemo(
    () => planTableLayout(rows, {
      contentWidth: effectiveWidth,
      compact,
      fontScale: effectiveFontScale,
      borderWidth,
    }),
    [rows, effectiveWidth, compact, effectiveFontScale, borderWidth],
  );

  const scrollable = plan.mode === 'grid-scroll';
  const currentThemeMode = chatMode;
  const scrollConfig = useMemo(
    () => resolveTableScrollConfig({ platform: Platform.OS, scrollable, themeMode: currentThemeMode }),
    [scrollable, currentThemeMode],
  );
  const gridResponderProps = useMemo(
    () => nativeTableGridResponderProps(scrollConfig.isolateNativeTouch),
    [scrollConfig.isolateNativeTouch],
  );
  const viewportW = Math.max(120, (hasExplicitWidth ? effectiveWidth : (measuredWidth ?? plan.viewportWidth)) - Math.ceil(borderWidth * 2));
  const [scrollHints, setScrollHints] = useState(() =>
    computeScrollHintState(0, scrollable ? plan.totalWidth : viewportW, viewportW),
  );

  const heightLayoutKey = `${scrollable ? 1 : 0}:${plan.totalWidth}:${plan.body.length}:${effectiveFontScale}`;
  const prevHeightKeyRef = useRef(heightLayoutKey);
  useEffect(() => {
    if (prevHeightKeyRef.current !== heightLayoutKey) {
      prevHeightKeyRef.current = heightLayoutKey;
      setContentHeight(null);
    }
  }, [heightLayoutKey]);

  useEffect(() => {
    const guard = edgeSwipeGuardRef.current!;
    guard.setEnabled(scrollConfig.guardEdgeSwipe);
    return () => {
      guard.setEnabled(false);
    };
  }, [scrollConfig.guardEdgeSwipe]);

  useEffect(() => {
    if (!scrollConfig.flashIndicatorsOnMount) return;
    const timer = setTimeout(() => {
      scrollRef.current?.flashScrollIndicators?.();
    }, 120);
    return () => clearTimeout(timer);
  }, [scrollConfig.flashIndicatorsOnMount, plan.totalWidth]);

  useEffect(() => {
    const activeViewport = scrollViewportRef.current ?? viewportW;
    const next = computeScrollHintState(scrollXRef.current, scrollable ? plan.totalWidth : activeViewport, activeViewport);
    setScrollHints((prev) => (
      prev.overflow === next.overflow
      && prev.canScrollLeft === next.canScrollLeft
      && prev.canScrollRight === next.canScrollRight
      && prev.maxScrollX === next.maxScrollX
        ? prev
        : next
    ));
  }, [scrollable, plan.totalWidth, viewportW]);

  const handleOuterLayout = useCallback((event: any) => {
    rootProps?.onLayout?.(event);
    const nextW = Math.floor(event?.nativeEvent?.layout?.width ?? 0);
    if (nextW > 0) {
      setMeasuredWidth((prev) => (prev !== null && Math.abs(prev - nextW) < 1 ? prev : nextW));
    }
  }, [rootProps]);

  const handleInnerLayout = useCallback((event: any) => {
    const nextH = Math.ceil(event?.nativeEvent?.layout?.height ?? 0);
    if (nextH > 0) {
      setContentHeight((prev) => (prev !== null && Math.abs(prev - nextH) < 1 ? prev : nextH));
    }
  }, []);

  const handleScrollLayout = useCallback((event: any) => {
    const nextVw = Math.floor(event?.nativeEvent?.layout?.width ?? 0);
    if (nextVw <= 0) return;
    scrollViewportRef.current = nextVw;
    const next = computeScrollHintState(scrollXRef.current, scrollable ? plan.totalWidth : nextVw, nextVw);
    setScrollHints((prev) => (
      prev.overflow === next.overflow
      && prev.canScrollLeft === next.canScrollLeft
      && prev.canScrollRight === next.canScrollRight
      && prev.maxScrollX === next.maxScrollX
        ? prev
        : next
    ));
  }, [scrollable, plan.totalWidth]);

  const handleScroll = useCallback((event: any) => {
    const ne = event?.nativeEvent;
    const x = Number(ne?.contentOffset?.x ?? 0);
    const cw = Number(ne?.contentSize?.width ?? plan.totalWidth);
    const vw = Number(ne?.layoutMeasurement?.width ?? scrollViewportRef.current ?? viewportW);
    scrollXRef.current = x;
    const next = computeScrollHintState(x, cw, vw);
    setScrollHints((prev) => (
      prev.overflow === next.overflow
      && prev.canScrollLeft === next.canScrollLeft
      && prev.canScrollRight === next.canScrollRight
      && prev.maxScrollX === next.maxScrollX
        ? prev
        : next
    ));
  }, [plan.totalWidth, viewportW]);

  const scrollBy = useCallback((deltaOrAbsolute: number, absolute = false) => {
    const maxX = Math.max(0, plan.totalWidth - viewportW);
    const target = Math.max(0, Math.min(maxX, absolute ? deltaOrAbsolute : scrollXRef.current + deltaOrAbsolute));
    scrollXRef.current = target;
    scrollRef.current?.scrollTo({ x: target, animated: false });
    const next = computeScrollHintState(target, plan.totalWidth, viewportW);
    setScrollHints(next);
  }, [plan.totalWidth, viewportW]);

  const handleKeyDown = useCallback((event: any) => {
    if (!scrollable) return;
    const key = event?.key ?? event?.nativeEvent?.key;
    const step = Math.max(48, Math.round(viewportW * 0.35));
    if (key === 'ArrowRight') {
      event.preventDefault?.();
      scrollBy(step);
    } else if (key === 'ArrowLeft') {
      event.preventDefault?.();
      scrollBy(-step);
    } else if (key === 'Home') {
      event.preventDefault?.();
      scrollBy(0, true);
    } else if (key === 'End') {
      event.preventDefault?.();
      scrollBy(plan.totalWidth, true);
    }
  }, [scrollable, viewportW, plan.totalWidth, scrollBy]);

  useEffect(() => {
    if (NATIVE || !scrollable) {
      setFocused(false);
      return;
    }
    const el = tableRef.current as HTMLElement | null;
    if (!el || typeof el.addEventListener !== 'function') return;
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);
    return () => {
      el.removeEventListener('focus', onFocus);
      el.removeEventListener('blur', onBlur);
    };
  }, [scrollable]);

  if (plan.columns === 0) return null;

  const { onLayout: _ignoredRootOnLayout, ...restRootProps } = rootProps ?? {};
  const cellTextMetrics = compact ? styles.tableCellTextPhone : styles.tableCellTextDesktop;
  const webTableRole = !NATIVE ? ({ role: 'table' } as object) : {};
  const webRowRole = !NATIVE ? ({ role: 'row' } as object) : {};
  const webHeaderRole = !NATIVE ? ({ role: 'columnheader' } as object) : {};
  const webCellRole = !NATIVE ? ({ role: 'cell' } as object) : {};

  const colWidthStyle = (colIdx: number) => {
    const col = plan.columnPlans[colIdx];
    if (scrollable) return { width: col.width };
    return { width: `${(col.width / Math.max(1, plan.totalWidth)) * 100}%` as `${number}%` };
  };

  // 表内始终按实际表头/卡片底色(subtleFill / card)配字色与链接色，避免 mine 气泡把浅字画在浅表上。
  const tableGrid = (
    <MineBubble value={false}>
      <View
        {...webTableRole}
        testID="markdown-table-grid"
        onLayout={scrollable ? handleInnerLayout : undefined}
        style={[styles.tableInner, scrollable ? { width: plan.totalWidth } : styles.tableInnerFit]}
        {...gridResponderProps}
      >
        <View
          {...webRowRole}
          {...src(rowLines?.[0])}
          testID="markdown-table-header"
          style={[
            styles.tableRow,
            styles.tableHead,
            plan.body.length > 0 && styles.tableRowDivider,
          ]}
        >
          {plan.header.map((cell, colIdx) => {
            const col = plan.columnPlans[colIdx];
            return (
              <View
                key={colIdx}
                {...webHeaderRole}
                style={[
                  styles.tableCell,
                  colWidthStyle(colIdx),
                  { paddingHorizontal: plan.padX, paddingVertical: plan.padY },
                ]}
              >
                <Text
                  {...withWebTextCursor()}
                  style={[
                    styles.tableCellText,
                    cellTextMetrics,
                    styles.tableHeadText,
                    col.align === 'right' && styles.tableCellRight,
                    col.numeric && styles.tableCellNumeric,
                  ]}
                >
                  <Inline text={cell} />
                </Text>
              </View>
            );
          })}
        </View>
        {plan.body.map((row, bodyIdx) => {
          const isLast = bodyIdx === plan.body.length - 1;
          return (
            <View
              key={bodyIdx}
              {...webRowRole}
              {...src(rowLines?.[bodyIdx + 1])}
              testID={`markdown-table-row-${bodyIdx}`}
              style={[
                styles.tableRow,
                styles.tableBodyRow,
                !isLast && styles.tableRowDivider,
              ]}
            >
              {row.map((cell, colIdx) => {
                const col = plan.columnPlans[colIdx];
                return (
                  <View
                    key={colIdx}
                    {...webCellRole}
                    accessible
                    accessibilityLabel={cellA11yLabel(col.headerText, cell, colIdx)}
                    style={[
                      styles.tableCell,
                      colWidthStyle(colIdx),
                      { paddingHorizontal: plan.padX, paddingVertical: plan.padY },
                    ]}
                  >
                    <Text
                      {...withWebTextCursor()}
                      style={[
                        styles.tableCellText,
                        cellTextMetrics,
                        col.align === 'right' && styles.tableCellRight,
                        col.numeric && styles.tableCellNumeric,
                      ]}
                    >
                      <Inline text={cell} />
                    </Text>
                  </View>
                );
              })}
            </View>
          );
        })}
      </View>
    </MineBubble>
  );

  const webFocusProps = scrollable && !NATIVE
    ? ({
        tabIndex: 0,
        role: 'region',
        'aria-label': '可横向滚动的表格',
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        onKeyDown: handleKeyDown,
      } as any)
    : {};

  return (
    <View
      ref={tableRef}
      testID="markdown-table"
      dataSet={!NATIVE ? { tableMode: plan.mode } : undefined}
      {...restRootProps}
      onLayout={handleOuterLayout}
      style={[
        styles.table,
        hasExplicitWidth ? { width: Math.floor(width) } : { width: effectiveWidth },
        !NATIVE && scrollable && (focused
          ? ({ outlineWidth: 2, outlineStyle: 'solid', outlineColor: colors.accent, outlineOffset: 1 } as any)
          : ({ outlineStyle: 'none' } as any)),
        NATIVE && focused && scrollable ? { borderColor: colors.accent } : null,
      ]}
      {...webFocusProps}
    >
      {scrollable ? (
        <ScrollView
          ref={scrollRef}
          testID="markdown-table-scroll"
          horizontal
          nestedScrollEnabled
          directionalLockEnabled
          canCancelContentTouches={scrollConfig.canCancelContentTouches}
          keyboardShouldPersistTaps={scrollConfig.keyboardShouldPersistTaps}
          bounces={false}
          alwaysBounceHorizontal={false}
          overScrollMode="never"
          showsHorizontalScrollIndicator={scrollConfig.showsHorizontalScrollIndicator}
          persistentScrollbar={scrollConfig.persistentScrollbar}
          indicatorStyle={scrollConfig.indicatorStyle}
          scrollEventThrottle={16}
          onLayout={handleScrollLayout}
          onTouchStart={scrollConfig.guardEdgeSwipe ? () => edgeSwipeGuardRef.current?.onTouchStart() : undefined}
          onTouchEnd={scrollConfig.guardEdgeSwipe ? () => edgeSwipeGuardRef.current?.onTouchEnd() : undefined}
          onTouchCancel={scrollConfig.guardEdgeSwipe ? () => edgeSwipeGuardRef.current?.onTouchCancel() : undefined}
          onScrollBeginDrag={scrollConfig.guardEdgeSwipe ? () => edgeSwipeGuardRef.current?.onScrollBeginDrag() : undefined}
          onScrollEndDrag={scrollConfig.guardEdgeSwipe ? () => edgeSwipeGuardRef.current?.onScrollEndDrag() : undefined}
          onMomentumScrollEnd={scrollConfig.guardEdgeSwipe ? () => edgeSwipeGuardRef.current?.onMomentumScrollEnd() : undefined}
          onScroll={handleScroll}
          onContentSizeChange={(cw, ch) => {
            if (NATIVE && ch > 0) {
              const nextH = Math.ceil(ch);
              setContentHeight((prev) => (prev !== null && Math.abs(prev - nextH) < 1 ? prev : nextH));
            }
            const next = computeScrollHintState(scrollXRef.current, cw, scrollViewportRef.current ?? viewportW);
            setScrollHints(next);
          }}
          style={[
            styles.tableScroll,
            NATIVE && contentHeight !== null ? { height: contentHeight } : null,
          ]}
          contentContainerStyle={{ width: plan.totalWidth, flexGrow: 0, flexShrink: 0 }}
        >
          {tableGrid}
        </ScrollView>
      ) : (
        tableGrid
      )}
      {scrollable && scrollHints.canScrollLeft ? <TableEdgeFade side="left" /> : null}
      {scrollable && scrollHints.canScrollRight ? <TableEdgeFade side="right" /> : null}
    </View>
  );
}

function CodeBlock({ text, srcProps }: { text: string; srcProps?: object }) {
  const styles = useMd();
  const [expanded, setExpanded] = useState(false);
  const fold = foldCode(text, expanded);
  const label = foldLabel(fold, expanded);
  return (
    <View style={styles.code} {...srcProps}>
      {NATIVE
        ? <Text selectable style={styles.codeText}>{fold.shown}</Text>
        : <ScrollView horizontal><Text selectable style={styles.codeText}>{fold.shown}</Text></ScrollView>}
      {label ? (
        <Pressable onPress={() => setExpanded((v) => !v)} hitSlop={8}>
          <Text style={styles.foldToggle}>{label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// onHeadingLayout:第 n 个标题(全文序号,0 起)相对本组件顶部的 y —— 规则文件全屏目录靠它滚到标题。
// sourceLines:每个块(列表逐项、表格逐行)挂上它在原文里的行号,规则文件阅读模式双击跳源码用。
// onBlockLayout:原生端的同一件事(没有 DOM、读不到 data-md-line):顶层块和列表项各报一次 onLayout,
// 带行号;列表项的 y 相对所在列表(parent)。node-rules-view.ts resolveBlockRects / blockAtY 用它按手指位置找块。
// 都不传就和以前一样,聊天里不多挂 onLayout、不多挂属性。
export type MarkdownBlockLayout = { id: string; parent?: string; start: number; end: number; y: number; height: number };
function MarkdownMessage({ children, onHeadingLayout, sourceLines, onBlockLayout, renderImage, tone, contentWidth, mouse, foldLong }: {
  contentWidth?: number; mouse?: boolean;
  children: string;
  /** 'mine' = 画在「我发出的」气泡里(#545):字 / 链接用 onBubbleMine / linkOnBubbleMine。 */
  tone?: 'mine'; onHeadingLayout?: (index: number, y: number) => void; sourceLines?: boolean; onBlockLayout?: (layout: MarkdownBlockLayout) => void;
  /** 任务描述:独占一行的 `![名字](/api/files/<id>)` 交给调用方画(带鉴权下载、点开看大图)。不传 = 和聊天一样当文字。 */
  renderImage?: (image: { alt: string; fileId: string; url: string }, key: number) => ReactNode;
  /** 聊天气泡可选：超过 LONG_MESSAGE_CHARS 时默认折叠，点「展开全文」再解析完整 Markdown，防止单条 98KB 历史消息卡死主线程。 */
  foldLong?: boolean;
}) {
  useTranslation();
  const [longExpanded, setLongExpanded] = useState(false);
  const longFold = useMemo(
    () => (foldLong ? foldLongMessage(children, longExpanded) : null),
    [foldLong, children, longExpanded],
  );
  const shownText = longFold ? longFold.shown : children;
  const longToggleLabel = longFold ? longMessageFoldLabel(longFold, longExpanded) : null;
  const hubImages = !!renderImage;
  const blocks = useMemo(() => parseMarkdownBlocks(shownText, { hubImages }), [shownText, hubImages]);
  let headingIndex = 0;
  const src = sourceLines ? WITH_SRC : NO_SRC;
  // 报块布局的 onLayout;没有 onBlockLayout 或块没有行号时返回空对象(一个属性都不多挂)。
  const lay = (id: string, start?: number, end?: number, parent?: string) => (onBlockLayout && start != null
    ? { onLayout: (event: any) => { const { y, height } = event.nativeEvent.layout; onBlockLayout({ id, parent, start, end: end ?? start, y, height }); } }
    : {});
  const inMineBubble = useMineBubble();
  const mine = tone === 'mine' || inMineBubble;
  const base = useStyles(appStyles);
  const mineSheet = useMineStyles(mineStyles);
  const styles = mine ? mineSheet : base;
  return (
    <MineBubble value={mine}>
    <View style={styles.root}>
      {blocks.map((block, index) => {
        const id = `b${index}`;
        if (block.kind === 'rule') return <View key={index} style={styles.rule} {...src(block.line, block.endLine)} {...lay(id, block.line, block.endLine)} />;
        if (block.kind === 'image') return renderImage ? renderImage(block, index) : null;
        if (block.kind === 'heading') {
          const nth = headingIndex++;
          const report = lay(id, block.line, block.endLine) as { onLayout?: (event: any) => void };
          const onLayout = onHeadingLayout || report.onLayout ? (event: any) => { if (onHeadingLayout) onHeadingLayout(nth, event.nativeEvent.layout.y); report.onLayout?.(event); } : undefined;
          return <Text key={index} {...withWebTextCursor(src(block.line, block.endLine) as { dataSet?: Record<string, string> })} onLayout={onLayout} style={[styles.text, styles.heading, { fontSize: Math.max(15, 20 - block.level) }]}><Inline text={block.text} /></Text>;
        }
        if (block.kind === 'list') {
          const indent = listIndent(block.items.length, block.ordered);
          return <View key={index} style={styles.block} {...lay(id, block.line, block.endLine)}>{block.items.map((item, itemIndex) => <View key={itemIndex} style={[styles.listRow, indent.row]} {...src(block.itemLines?.[itemIndex])} {...lay(`${id}.${itemIndex}`, block.itemLines?.[itemIndex], block.itemLines?.[itemIndex], id)}><Text style={[styles.marker, indent.marker]} numberOfLines={1}>{block.ordered ? `${itemIndex + 1}.` : '•'}</Text><Text {...withWebTextCursor()} style={[styles.text, styles.listText]}><Inline text={item} /></Text></View>)}</View>;
        }
        if (block.kind === 'quote') return <View key={index} style={styles.quote} {...src(block.line, block.endLine)} {...lay(id, block.line, block.endLine)}><Text {...withWebTextCursor()} style={styles.text}><Inline text={block.text} /></Text></View>;
        if (block.kind === 'code') return <CodeBlock key={index} text={block.text} srcProps={{ ...src(block.line, block.endLine), ...lay(id, block.line, block.endLine) }} />;
        if (block.kind === 'table') return <TableBlock key={index} rows={block.rows} rowLines={block.rowLines} width={contentWidth} mouse={mouse} src={src} rootProps={lay(id, block.line, block.endLine)} />;
        return <Text key={index} {...withWebTextCursor(src(block.line, block.endLine) as { dataSet?: Record<string, string> })} {...lay(id, block.line, block.endLine)} style={[styles.text, styles.block]}><Inline text={block.text} /></Text>;
      })}
      {longToggleLabel ? (
        <Pressable
          onPress={(event) => { event.stopPropagation?.(); setLongExpanded((v) => !v); }}
          hitSlop={8}
          accessibilityRole="button"
          testID="markdown-long-fold-toggle"
        >
          <Text style={styles.foldToggle}>{longToggleLabel}</Text>
        </Pressable>
      ) : null}
    </View>
    </MineBubble>
  );
}
export default memo(MarkdownMessage);

// 长串(hash、URL、路径、行内代码)没有可断点时会把整行撑出气泡(2026-09-24 Vincent 截图)。
// web/桌面:允许在任意位置断行;原生端 Text 本来就按字符换行,不需要。
export const WRAP_ANYWHERE = Platform.OS === 'web' ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as any) : {};

// Layout (flex / widths / padding) lives in bubble-layout.ts so bubble-layout.test.ts can run it
// through Yoga; this file adds the paint. 🔴 No `flexBasis: 0` / `flex: n` in here (see there).
const makeStyles = (colors = appColors, L = markdownLayout(), ink?: { text: string; link: string }) => StyleSheet.create({
  root: L.root,
  text: { color: ink?.text ?? colors.text, fontSize: 14, lineHeight: 22, ...WRAP_ANYWHERE },
  block: L.block,
  heading: { fontWeight: '600', ...L.heading },
  strong: { fontWeight: '600' },
  em: { fontStyle: 'italic' },
  // 我发出的实底气泡里:行内代码用气泡字色 + 半透明白底(深浅主题下都是同一块浅一档的蓝),不再是一块输入框底色。
  inlineCode: { color: ink?.text ?? colors.text, backgroundColor: ink ? 'rgba(255,255,255,0.18)' : colors.inputBg, fontFamily: 'monospace', fontSize: 13, ...WRAP_ANYWHERE },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, alignSelf: 'stretch' },
  link: { color: ink?.link ?? colors.accent, textDecorationLine: 'underline', ...(!NATIVE ? ({ cursor: 'pointer' } as any) : {}) },
  listRow: L.listRow,
  marker: { color: ink?.text ?? colors.textSecondary, fontSize: 14, lineHeight: 22, textAlign: 'right', ...L.marker },
  listText: L.listText,
  quote: { borderLeftColor: ink?.text ?? colors.textMuted, opacity: 0.9, ...L.quote },
  code: { backgroundColor: colors.subtleFill, borderRadius: radius.item, ...L.code },
  codeText: { color: colors.text, fontFamily: 'monospace', fontSize: 13, lineHeight: 20 },
  foldToggle: { color: ink?.link ?? colors.accent, fontSize: 12, marginTop: spacing.xs },
  table: {
    ...L.table,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    overflow: 'hidden',
    position: 'relative',
  },
  tableScroll: { width: '100%', maxWidth: '100%', flexGrow: 0, flexShrink: 0 },
  tableInner: { minWidth: 0 },
  tableInnerFit: { width: '100%' },
  tableRow: L.tableRow,
  tableRowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  tableHead: { backgroundColor: colors.subtleFill },
  tableBodyRow: { backgroundColor: colors.card },
  tableCell: { minWidth: 0 },
  tableCellText: { color: colors.text, fontWeight: '400', ...WRAP_ANYWHERE },
  tableCellTextPhone: { fontSize: 14, lineHeight: 20 },
  tableCellTextDesktop: { fontSize: 14, lineHeight: 21 },
  tableHeadText: { fontWeight: '600' },
  tableCellRight: { textAlign: 'right' },
  tableCellNumeric: { fontVariant: ['tabular-nums'] },
  tableFadeLeft: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 12 },
  tableFadeRight: { position: 'absolute', top: 0, bottom: 0, right: 0, width: 12 },
  tableFadeNativeRow: { flexDirection: 'row' },
});

// #545:「我发出的」气泡是实底蓝,里面的字和链接改用 onBubbleMine / linkOnBubbleMine。
const mineInk = (colors = appColors) => ({ text: colors.onBubbleMine, link: colors.linkOnBubbleMine });
const useStyles = chatStyles(({ colors }) => makeStyles(colors));
const useMineStyles = chatStyles(({ colors }) => makeStyles(colors, markdownLayout(), mineInk(colors)));
let appStyles = makeStyles();
let mineStyles = makeStyles(appColors, markdownLayout(), mineInk());
onThemeChange(() => { appStyles = makeStyles(); mineStyles = makeStyles(appColors, markdownLayout(), mineInk()); });

function useMd() {
  const base = useStyles(appStyles);
  const mine = useMineStyles(mineStyles);
  return useContext(MineBubbleContext) ? mine : base;
}
