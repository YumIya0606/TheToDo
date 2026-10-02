import { createRoot } from 'react-dom/client';
import { WaterFill } from './components/common/WaterFill';
import './index.css';

/**
 * A side-by-side preview of the focus-mode water at every level.
 *
 * This exists because the app can only show one level at a time, and a session
 * four seconds old fills the circle by a tenth of a percent — so judging the
 * animation from the app means waiting an hour. It imports the component from
 * source, so there is no copy of it to keep in step, and `water-preview.html`
 * loads this through Vite for the same reason: an inline script would not be
 * transformed and would fail on the JSX.
 */

const LEVELS = [0, 18, 42, 55, 78, 100];

function Tile({ level }: { level: number }) {
  return (
    <div className="flex flex-col items-center gap-3">
      {/* The parent is sized; the water fills it. */}
      <div className="relative h-64 w-64">
        <WaterFill progressPct={level} />
      </div>
      <span className="text-[10px] uppercase tracking-widest text-slate-500">{level}%</span>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <div className="min-h-screen bg-[#04070d] flex flex-col gap-8 p-10">
    <h1 className="text-sm uppercase tracking-widest text-slate-400">
      Focus-mode water — every level, side by side
    </h1>
    <div className="flex flex-wrap gap-8">
      {LEVELS.map((l) => (
        <Tile key={l} level={l} />
      ))}
    </div>
  </div>
);