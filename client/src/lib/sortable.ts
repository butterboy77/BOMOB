/**
 * Touch-friendly drag-to-reorder for a vertical list.
 *
 * Usage: <div use:sortable={{ handle: '.grip', onReorder }}> with direct children marked
 * `data-sort-item`. Dragging starts only from the handle, so normal scrolling/tapping is unaffected.
 */
export interface SortableOptions {
  handle: string;
  onReorder: (from: number, to: number) => void;
  enabled?: boolean;
}

function scrollParent(el: HTMLElement): HTMLElement {
  let p: HTMLElement | null = el.parentElement;
  while (p) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === 'auto' || oy === 'scroll') return p;
    p = p.parentElement;
  }
  return document.scrollingElement as HTMLElement;
}

export function sortable(node: HTMLElement, initial: SortableOptions) {
  let options = initial;

  function onPointerDown(e: PointerEvent) {
    if (options.enabled === false || e.button > 0) return;
    const handle = (e.target as Element).closest(options.handle) as HTMLElement | null;
    if (!handle || !node.contains(handle)) return;
    const items = Array.from(node.children).filter((c) => (c as HTMLElement).dataset.sortItem !== undefined) as HTMLElement[];
    const item = items.find((el) => el.contains(handle));
    if (!item) return;

    e.preventDefault();
    e.stopPropagation();
    const from = items.indexOf(item);
    const rects = items.map((el) => el.getBoundingClientRect());
    const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 0;
    const step = rects[from].height + gap;
    const scroller = scrollParent(node);
    const startScroll = scroller.scrollTop;
    const startY = e.clientY;
    let lastY = e.clientY;
    let to = from;
    let raf = 0;

    handle.setPointerCapture(e.pointerId);
    item.classList.add('sort-dragging');
    item.style.transition = 'none';
    item.style.zIndex = '20';
    item.style.position = 'relative';
    for (const el of items) if (el !== item) el.style.transition = 'transform 0.18s ease';
    navigator.vibrate?.(8);

    const layout = () => {
      const dy = lastY - startY + (scroller.scrollTop - startScroll);
      item.style.transform = `translateY(${dy}px) scale(1.02)`;
      const center = rects[from].top + rects[from].height / 2 + dy;
      let t = from;
      for (let i = 0; i < from; i++) {
        if (center < rects[i].top + rects[i].height / 2) {
          t = i;
          break;
        }
      }
      if (t === from) {
        for (let i = rects.length - 1; i > from; i--) {
          if (center > rects[i].top + rects[i].height / 2) {
            t = i;
            break;
          }
        }
      }
      to = t;
      items.forEach((el, i) => {
        if (el === item) return;
        let shift = 0;
        if (from < to && i > from && i <= to) shift = -step;
        else if (from > to && i >= to && i < from) shift = step;
        el.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };

    // Auto-scroll when dragging near the top/bottom edge of the scroll area.
    const tick = () => {
      const box = scroller.getBoundingClientRect();
      const edge = 70;
      let speed = 0;
      if (lastY < box.top + edge) speed = -Math.ceil((box.top + edge - lastY) / 6);
      else if (lastY > box.bottom - edge) speed = Math.ceil((lastY - (box.bottom - edge)) / 6);
      if (speed) {
        scroller.scrollTop += speed;
        layout();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const onMove = (ev: PointerEvent) => {
      lastY = ev.clientY;
      layout();
    };
    const onUp = () => {
      cancelAnimationFrame(raf);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      item.classList.remove('sort-dragging');
      for (const el of items) {
        el.style.transition = 'none';
        el.style.transform = '';
        el.style.zIndex = '';
        el.style.position = '';
      }
      requestAnimationFrame(() => items.forEach((el) => (el.style.transition = '')));
      if (to !== from) options.onReorder(from, to);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }

  node.addEventListener('pointerdown', onPointerDown);
  return {
    update(next: SortableOptions) {
      options = next;
    },
    destroy() {
      node.removeEventListener('pointerdown', onPointerDown);
    },
  };
}
