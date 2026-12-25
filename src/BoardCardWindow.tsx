import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Requirement } from './requirements-model';
import { BOARD_GROUP_SIZE, boardCardGroups } from './task-board-layout';

interface Cards {
  items: readonly Requirement[];
  renderCard: (item: Requirement, index: number) => ReactNode;
  pinnedIndex: number;
  gap: number;
}

/** Desktop web only. Keep the full scrollbar and board order, but avoid
 * mounting hundreds of off-screen cards for every change to the board. */
export function BoardCardWindow({ items, renderCard, pinnedIndex, gap }: Cards) {
  const list = useRef<HTMLDivElement>(null);
  const heights = useRef(new Map<number, number>());
  const keepEnd = useRef<Element | null>(null);
  const [near, setNear] = useState(() => new Set<number>());
  const groupCount = Math.ceil(items.length / BOARD_GROUP_SIZE);

  useLayoutEffect(() => {
    const el = list.current;
    const root = el?.closest('[data-task-scroll]');
    if (!el || !root) {
      setNear(new Set(Array.from({ length: groupCount }, (_, i) => i)));
      return;
    }
    // Use the current column's own first eight cards for the initial estimate.
    const first = el.children[0];
    const height = first.getBoundingClientRect().height;
    if (height > 0) el.style.setProperty('--task-stride', (height + gap) / BOARD_GROUP_SIZE + 'px');
    const observer = new IntersectionObserver(entries => {
      const updates: [number, boolean][] = [];
      for (const { target, isIntersecting, boundingClientRect } of entries) {
        const index = Number(target.getAttribute('data-group'));
        if (!isIntersecting && target.contains(document.activeElement)) continue;
        if (!isIntersecting && boundingClientRect.height > 0 && target.childElementCount) {
          heights.current.set(index, (boundingClientRect.height + gap) / target.childElementCount);
        }
        updates.push([index, isIntersecting]);
      }
      // A drag to the very bottom must still reveal the last card when
      // long titles/parent lines make that group taller than the estimate.
      keepEnd.current = root.scrollHeight > root.clientHeight &&
        root.scrollHeight - root.clientHeight - root.scrollTop <= 1 ? root : null;
      setNear(prev => {
        const next = new Set(prev);
        for (const [i, show] of updates) {
          if (show) next.add(i);
          else next.delete(i);
        }
        return next;
      });
    }, { root, rootMargin: '480px 0px' });
    for (const group of Array.from(el.children).slice(1)) observer.observe(group);
    return () => observer.disconnect();
  }, [groupCount, gap]);

  useLayoutEffect(() => {
    const root = keepEnd.current;
    if (root) root.scrollTop = root.scrollHeight;
    keepEnd.current = null;
  }, [near]);

  const style = { display: 'flex', flexDirection: 'column', flexShrink: 0, gap } as const;
  return (
    <div ref={list} style={style}>
      {boardCardGroups(items.length, near, pinnedIndex).map(({ index: i, start, end, visible }) => {
        const count = end - start;
        const measured = heights.current.get(i);
        const height = measured ? count * measured - gap : 'calc(var(--task-stride, 94px) * ' + count + ' - ' + gap + 'px)';
        return (
          <div key={i} data-group={i} style={visible ? style : { height, flexShrink: 0 }}>
            {visible && items.slice(start, end).map((item, j) => renderCard(item, start + j))}
          </div>
        );
      })}
    </div>
  );
}
