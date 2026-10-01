import { useEffect } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';

/**
 * Applies the interface scale to the document.
 *
 * Mounted once in the main window and once in the Quick Capture overlay, because
 * they are separate webviews with separate documents — the overlay would otherwise
 * stay at 100% while the window behind it was at 130%, which looks like two
 * different apps rather than one.
 *
 * Set on `documentElement` rather than a wrapper so it covers everything: portals,
 * fixed-position toasts and the floating panels are all attached to `body`, and a
 * scale applied to an inner element would leave them behind at the old size.
 */
export function UiScale() {
  const scale = useSettingsStore((s) => s.uiScale);

  useEffect(() => {
    const root = document.documentElement;
    // `zoom` rather than a font size: the interface is written in explicit pixels
    // in hundreds of places, so scaling text alone would overflow boxes that did
    // not grow with it. This scales the measurements too, so proportions hold.
    root.style.zoom = String(scale);
    // Read by CSS where a plain number is more useful than a length.
    root.style.setProperty('--ui-scale', String(scale));
  }, [scale]);

  return null;
}
