import React, { useEffect, useId, useState } from 'react';
import { friendlyStatus } from './deviceDnaUtils';

export function Icon({ name, className = 'h-5 w-5' }) {
  const paths = {
    dna: 'M8.25 3.75c0 6 7.5 10.5 7.5 16.5M15.75 3.75c0 6-7.5 10.5-7.5 16.5M8.8 6h6.4M7.9 10h8.2M7.9 14h8.2M8.8 18h6.4',
    shield: 'M12 3l7 3v5c0 4.6-2.9 8.1-7 10-4.1-1.9-7-5.4-7-10V6l7-3zm-3 9l2 2 4-4',
    spark: 'M12 3l1.35 4.65L18 9l-4.65 1.35L12 15l-1.35-4.65L6 9l4.65-1.35L12 3zm6 12l.65 2.35L21 18l-2.35.65L18 21l-.65-2.35L15 18l2.35-.65L18 15z',
    lock: 'M7 10V8a5 5 0 0110 0v2m-11 0h12v10H6V10zm6 4v2',
    send: 'M3.5 5.5l17-3-3 17-5.2-6.8-8.8-7.2zm8.8 7.2l4.2-4.2',
    reset: 'M4 4v6h6M5.1 15a8 8 0 101.2-8.4L4 10',
    server: 'M4 5h16v5H4V5zm0 9h16v5H4v-5zm3-6h.01M7 17h.01',
    check: 'M5 12l4 4L19 6',
    x: 'M6 6l12 12M18 6L6 18',
    stop: 'M7 7h10v10H7z',
    arrow: 'M5 12h14m-5-5l5 5-5 5',
    radar: 'M12 12l5-5M12 4a8 8 0 108 8M12 8a4 4 0 104 4',
    brain: 'M9 4a3 3 0 00-3 3v1a3 3 0 00-1 5.3V15a3 3 0 003 3h1m6-14a3 3 0 013 3v1a3 3 0 011 5.3V15a3 3 0 01-3 3h-1M9 4v16m6-16v16M9 9H7m8 3h3M9 16H7m8-8h2',
    flask: 'M9 3h6m-5 0v6l-5 9a2 2 0 001.75 3h10.5A2 2 0 0019 18l-5-9V3M8 15h8',
    report: 'M6 3h9l3 3v15H6V3zm8 0v4h4M9 12h6M9 16h6M9 8h2',
    chevron: 'M7 10l5 5 5-5',
    info: 'M12 17v-6m0-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
    device: 'M5 5h14v11H5V5zm4 15h6m-3-4v4',
    warning: 'M12 4l9 16H3l9-16zm0 5v4m0 3h.01',
  };
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] || paths.spark} />
    </svg>
  );
}

export function StatusBadge({ status = 'ready', children }) {
  const key = String(status || 'ready').toLowerCase();
  return (
    <span className={`dna-status-badge is-${key.replace(/[^a-z0-9]+/g, '-')}`}>
      <span className="dna-status-dot" aria-hidden="true" />
      {children || friendlyStatus(status)}
    </span>
  );
}

export function AnimatedDisclosure({
  summary,
  children,
  defaultOpen = false,
  className = '',
  triggerClassName = '',
  panelClassName = '',
  panelInnerClassName = '',
  chevronClassName = 'dna-disclosure-chevron h-5 w-5',
  ariaLabel,
  role,
  id,
  onOpenChange,
}) {
  const generatedId = useId();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [contentMounted, setContentMounted] = useState(defaultOpen);
  const idSuffix = generatedId.replace(/:/g, '');
  const regionId = id || `dna-disclosure-${idSuffix}`;
  const triggerId = `${regionId}-trigger`;

  const toggle = () => {
    const next = !isOpen;
    setIsOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (isOpen) {
      setContentMounted(true);
      return undefined;
    }

    const reduced = typeof document === 'undefined'
      || document.documentElement.dataset.motion === 'reduced'
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const timer = window.setTimeout(() => setContentMounted(false), reduced ? 0 : 340);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  return (
    <div
      className={`dna-motion-disclosure ${className}`.trim()}
      data-open={isOpen ? 'true' : 'false'}
      role={role}
      aria-label={ariaLabel}
    >
      <button
        id={triggerId}
        type="button"
        className={`dna-disclosure-trigger ${triggerClassName}`.trim()}
        aria-expanded={isOpen}
        aria-controls={regionId}
        onClick={toggle}
      >
        {summary}
        <Icon name="chevron" className={chevronClassName} />
      </button>
      <div
        id={regionId}
        aria-hidden={!isOpen}
        aria-labelledby={triggerId}
        inert={!isOpen ? '' : undefined}
        className={`dna-disclosure-region ${panelClassName}`.trim()}
      >
        <div className={`dna-disclosure-region-inner ${panelInnerClassName}`.trim()}>
          {contentMounted ? children : null}
        </div>
      </div>
    </div>
  );
}
