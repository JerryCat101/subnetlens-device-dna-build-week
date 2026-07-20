import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';

/**
 * SegmentedControl — shared Round-4 primitive.
 *
 * A pill-track selector with a SLIDING THUMB: instead of restyling the
 * active button, an absolutely-positioned thumb glides (transform +
 * width, 160ms ease-out) underneath the buttons whenever the selection
 * changes. The slide is skipped entirely when the app's Interface
 * animations setting resolves to reduced motion
 * (`document.documentElement.dataset.motion === 'reduced'`).
 *
 * API:
 *   options   — [{ value, label, activeClass?, thumbClass?, title? }]
 *               • value       (string, required) option identity
 *               • label       (node) button content
 *               • activeClass (string) text classes when selected;
 *                             defaults to 'text-primary-200'
 *               • thumbClass  (string) per-option thumb TINT (bg/border
 *                             colors) replacing the default indigo
 *                             'bg-primary-500/[0.22] border-primary-500/35'.
 *                             Shape classes (rounded-md + border width)
 *                             are always applied by the control.
 *               • title       (string) tooltip for the button
 *   value     — currently selected option value. Pass a value matching
 *               NO option (e.g. null) to render with no selection —
 *               the thumb hides and every button shows inactive.
 *   onChange  — (value) => void, fired on every button click (including
 *               a click on the already-active option).
 *   disabled  — disables all buttons (opacity-50 + not-allowed cursor).
 *   size      — 'sm' (default, px-2.5 py-1) | 'xs' (px-2.5 py-0.5).
 *   className — extra classes appended to the track (e.g. 'opacity-50'
 *               for a de-emphasised-but-clickable state).
 *
 * The thumb is placed via refs (offsetLeft/offsetWidth of the active
 * button) and re-measured on value change, window resize, and a
 * ResizeObserver on the track — so collapses, font swaps, and
 * responsive width changes keep it aligned.
 */

const SIZE_CLASSES = {
  xs: 'px-2.5 py-0.5 text-xs',
  sm: 'px-2.5 py-1 text-xs',
  md: 'px-4 py-2 text-sm',
};

export default function SegmentedControl({
  options = [],
  value,
  onChange = () => {},
  disabled = false,
  size = 'sm',
  motionDuration = 160,
  className = '',
}) {
  const trackRef = useRef(null);
  const buttonRefs = useRef({});
  const [thumb, setThumb] = useState(null); // { x, width } | null

  const activeOption = options.find((o) => o.value === value) || null;

  const measure = useCallback(() => {
    const btn = buttonRefs.current[value];
    if (!btn) {
      // No active option (e.g. custom-range mode) → hide the thumb.
      setThumb((prev) => (prev === null ? prev : null));
      return;
    }
    const x = btn.offsetLeft;
    const width = btn.offsetWidth;
    // Functional update with an identity bail-out so re-measuring to the
    // same geometry doesn't loop renders (options is a fresh array on
    // every parent render).
    setThumb((prev) => (prev && prev.x === x && prev.width === width ? prev : { x, width }));
  }, [value]);

  // Measure before paint whenever the selection (or option set) changes,
  // so the slide starts from the previous position without flicker.
  useLayoutEffect(() => { measure(); }, [measure, options]);

  // Re-measure on window resize + when the track itself changes size
  // (parent collapse, sibling growth, responsive breakpoints).
  useEffect(() => {
    window.addEventListener('resize', measure);
    let ro = null;
    if (typeof ResizeObserver !== 'undefined' && trackRef.current) {
      const handleResize = () => measure();
      ro = new ResizeObserver(handleResize);
      ro.observe(trackRef.current);
    }
    return () => {
      window.removeEventListener('resize', measure);
      if (ro) ro.disconnect();
    };
  }, [measure]);

  const reducedMotion = typeof document !== 'undefined'
    && document.documentElement.dataset.motion === 'reduced';

  return (
    <div
      ref={trackRef}
      className={`relative flex items-center rounded-lg bg-surface-800 p-0.5 border border-white/[0.06] ${className}`}
    >
      {/* Sliding thumb — sits under the buttons (they are z-[1]). */}
      {thumb && (
        <span
          aria-hidden="true"
          className={`absolute top-0.5 bottom-0.5 left-0 rounded-md border ${
            activeOption?.thumbClass || 'bg-primary-500/[0.22] border-primary-500/35'
          }`}
          style={{
            transform: `translateX(${thumb.x}px)`,
            width: `${thumb.width}px`,
            transition: reducedMotion ? 'none' : 'transform ' + motionDuration + 'ms cubic-bezier(0.16, 1, 0.3, 1), width ' + motionDuration + 'ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) buttonRefs.current[opt.value] = el;
              else delete buttonRefs.current[opt.value];
            }}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={`relative z-[1] ${SIZE_CLASSES[size] || SIZE_CLASSES.sm} font-medium rounded-md bg-transparent transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
              active
                ? (opt.activeClass || 'text-primary-200')
                : 'text-slate-500 hover:text-slate-300 hover:bg-white/5'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

SegmentedControl.propTypes = {
  /** [{ value, label, activeClass?, thumbClass?, title? }] */
  options: PropTypes.arrayOf(PropTypes.shape({
    value: PropTypes.string.isRequired,
    label: PropTypes.node.isRequired,
    /** Text classes for the active button (default 'text-primary-200') */
    activeClass: PropTypes.string,
    /** Thumb tint classes (bg/border colors) replacing the indigo default */
    thumbClass: PropTypes.string,
    /** Tooltip for the button */
    title: PropTypes.string,
  })).isRequired,
  /** Selected option value; pass null for "no selection" (thumb hides) */
  value: PropTypes.string,
  /** (value) => void */
  onChange: PropTypes.func,
  /** Disable all buttons */
  disabled: PropTypes.bool,
  /** Button padding preset */
  size: PropTypes.oneOf(['xs', 'sm', 'md']),
  /** Sliding thumb duration in milliseconds. */
  motionDuration: PropTypes.number,
  /** Extra classes for the track */
  className: PropTypes.string,
};
