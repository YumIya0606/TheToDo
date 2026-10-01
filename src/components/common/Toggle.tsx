import { cn } from '@/lib/utils';

/**
 * A switch, used everywhere in Settings.
 *
 * Built as a real `role="switch"` button rather than a styled checkbox, because
 * the settings screen is full of them and a screen reader announcing "checkbox"
 * for something that is obviously on or off is a small, repeated lie.
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  size = 'md',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const dims =
    size === 'sm'
      ? { track: 'w-9 h-5', knob: 'h-3.5 w-3.5', shift: 'translate-x-4' }
      : { track: 'w-11 h-6', knob: 'h-4.5 w-4.5', shift: 'translate-x-5' };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40',
        dims.track,
        checked ? 'bg-cyan-500' : 'bg-white/15 hover:bg-white/25'
      )}
    >
      <span
        className={cn(
          'absolute top-1/2 -translate-y-1/2 left-1 rounded-full bg-white shadow transition-transform duration-200',
          dims.knob,
          checked ? dims.shift : 'translate-x-0'
        )}
      />
    </button>
  );
}
