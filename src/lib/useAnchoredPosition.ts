import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Keeping a floating panel attached to the thing that opened it.
 *
 * A `position: fixed` panel is positioned against the *viewport*, so its
 * coordinates only mean something at the instant they were measured. The moment the
 * page scrolls, or the window resizes, the trigger moves and the panel does not —
 * which is what a popover detaching itself from its own button looks like. It is
 * the reason a menu in a long list ends up stranded somewhere in the middle of the
 * screen.
 *
 * So the position is re-measured whenever the page can move, and the panel is kept
 * inside the viewport: flipped above the trigger when there is no room below, and
 * nudged sideways rather than hanging off the edge.
 *
 * Rendered through a portal so the panel is never clipped by an ancestor's
 * `overflow`, which is the other half of the same problem.
 */

export interface AnchoredPlacement {
  /** Style to put on a `position: fixed` element. */
  style: { top: number; left: number; visibility: 'visible' | 'hidden' };
  /** Which side it ended up on, so an arrow can point the right way. */
  placement: 'bottom' | 'top' | 'bottom-left' | 'top-left';
}

const GAP = 8;
/** How close to an edge counts as off it, so the panel never half-overflows. */
const MARGIN = 8;

export function useAnchoredPosition(
  open: boolean,
  anchorRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  panelSize: { width: number; height: number }
) {
  const [result, setResult] = useState<AnchoredPlacement>({
    style: { top: 0, left: 0, visibility: 'hidden' },
    placement: 'bottom',
  });
  /** Skips the first measure's visibility flip, so opening never flickers. */
  const measured = useRef(false);

  const measure = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;

    const r = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Prefer below. Flip above when the panel would not fit, or when the trigger is
    // already near the bottom — a menu that opens downward off the bottom of the
    // screen is unreachable.
    const fitsBelow = r.bottom + GAP + panelSize.height + MARGIN <= vh;
    const fitsAbove = r.top - GAP - panelSize.height - MARGIN >= 0;
    const below = fitsBelow || !fitsAbove;

    let top = below ? r.bottom + GAP : r.top - GAP - panelSize.height;

    // Clamp vertically so a tall panel on a short screen still has its top edge
    // visible and its clickable area on screen.
    top = Math.min(Math.max(MARGIN, top), Math.max(MARGIN, vh - panelSize.height - MARGIN));

    let left = r.left;
    // If it would hang off the right, pull it back inside rather than overflowing.
    if (left + panelSize.width + MARGIN > vw) {
      left = vw - panelSize.width - MARGIN;
    }
    left = Math.max(MARGIN, left);

    setResult({
      style: { top, left, visibility: measured.current ? 'visible' : 'hidden' },
      placement: below ? (left < r.left ? 'bottom-left' : 'bottom') : left < r.left ? 'top-left' : 'top',
    });
    measured.current = true;
  }, [anchorRef, panelRef, panelSize.height, panelSize.width]);

  /**
   * Measure on open, and again on anything that can move the anchor.
   *
   * `capture: true` catches scrolls in *any* container, not just the page — so a
   * panel inside a scrollable list stays attached to its row rather than to the
   * viewport. Passive, because a scroll listener that cannot cancel scrolling is
   * cheaper and the scroll is never prevented here anyway.
   */
  useLayoutEffect(() => {
    if (!open) {
      measured.current = false;
      return;
    }
    measure();
    const onChange = () => measure();
    window.addEventListener('scroll', onChange, { passive: true, capture: true });
    window.addEventListener('resize', onChange, { passive: true });
    return () => {
      window.removeEventListener('scroll', onChange, { capture: true } as EventListenerOptions);
      window.removeEventListener('resize', onChange);
    };
  }, [open, measure]);

  /**
   * Close when the anchor itself leaves the viewport.
   *
   * Re-measuring is not enough: once the trigger has scrolled off, any position is
   * wrong, and a panel floating in the middle of the screen with nothing attached to
   * it is worse than one that closes.
   */
  useEffect(() => {
    if (!open) return;
    const check = () => {
      const anchor = anchorRef.current;
      if (!anchor) {
        setResult((p) => ({ ...p, style: { ...p.style, visibility: 'hidden' } }));
        return;
      }
      const r = anchor.getBoundingClientRect();
      const gone = r.bottom < 0 || r.top > window.innerHeight;
      if (gone) measured.current = false;
    };
    const id = window.setInterval(check, 250);
    return () => window.clearInterval(id);
  }, [open, anchorRef]);

  return result;
}
