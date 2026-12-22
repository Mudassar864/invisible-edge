import React from 'react';

/** Small outline icons used by the drawing UI (TradingView style, 18px) */
const Svg = ({ children, size = 18 }: { children: React.ReactNode; size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 18 18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

export const IconGrip = () => (
  <svg width="8" height="18" viewBox="0 0 8 18" fill="currentColor">
    {[3, 7, 11, 15].map(y => (
      <React.Fragment key={y}>
        <circle cx="2" cy={y} r="1" />
        <circle cx="6" cy={y} r="1" />
      </React.Fragment>
    ))}
  </svg>
);

/** Three text lines pushed to one side */
export const IconAlign = ({ h = 'center' }: { h?: 'left' | 'center' | 'right' }) => {
  const x = (w: number) => (h === 'left' ? 3 : h === 'right' ? 15 - w : 9 - w / 2);
  return (
    <Svg>
      {[12, 7, 10].map((w, i) => (
        <path key={i} d={`M${x(w)} ${5 + i * 4}h${w}`} />
      ))}
    </Svg>
  );
};

export const IconPencil = () => (
  <Svg>
    <path d="M11.5 3.5l3 3L6 15H3v-3z" />
    <path d="M10 5l3 3" />
  </Svg>
);

export const IconBucket = () => (
  <Svg>
    <path d="M3.5 8.5L9 3l5.5 5.5L9 14z" />
    <path d="M3.5 8.5h11" />
    <path d="M15.5 11.5s1 1.3 1 2a1 1 0 0 1-2 0c0-.7 1-2 1-2z" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconText = () => (
  <Svg>
    <path d="M4 4h10M9 4v10M7 14h4" />
  </Svg>
);

export const IconGear = () => (
  <Svg>
    <circle cx="9" cy="9" r="2.3" />
    <path d="M9 2.5v1.8M9 13.7v1.8M2.5 9h1.8M13.7 9h1.8M4.4 4.4l1.3 1.3M12.3 12.3l1.3 1.3M4.4 13.6l1.3-1.3M12.3 5.7l1.3-1.3" />
  </Svg>
);

export const IconClone = () => (
  <Svg>
    <rect x="6" y="6" width="9" height="9" rx="1.5" />
    <path d="M12 6V4.5A1.5 1.5 0 0 0 10.5 3h-6A1.5 1.5 0 0 0 3 4.5v6A1.5 1.5 0 0 0 4.5 12H6" />
  </Svg>
);

export const IconLock = ({ open = false }: { open?: boolean }) => (
  <Svg>
    <rect x="4" y="8" width="10" height="7" rx="1.5" />
    <path d={open ? 'M6.5 8V5.5a2.5 2.5 0 0 1 4.8-1' : 'M6.5 8V5.5a2.5 2.5 0 0 1 5 0V8'} />
  </Svg>
);

export const IconEye = ({ off = false }: { off?: boolean }) => (
  <Svg>
    <path d="M1.8 9S4.5 4.2 9 4.2 16.2 9 16.2 9 13.5 13.8 9 13.8 1.8 9 1.8 9z" />
    <circle cx="9" cy="9" r="2" />
    {off && <path d="M3 15L15 3" />}
  </Svg>
);

export const IconTrash = () => (
  <Svg>
    <path d="M3 5h12M7 5V3.5h4V5M5 5l.7 9.5h6.6L13 5M7.5 8v4M10.5 8v4" />
  </Svg>
);

export const IconMore = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
    <circle cx="4" cy="9" r="1.3" />
    <circle cx="9" cy="9" r="1.3" />
    <circle cx="14" cy="9" r="1.3" />
  </svg>
);

export const IconStar = ({ filled = false }: { filled?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 18 18" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round">
    <path d="M9 2.2l2 4.2 4.6.6-3.4 3.2.9 4.6L9 12.6l-4.1 2.2.9-4.6-3.4-3.2 4.6-.6z" />
  </svg>
);

export const IconFront = () => (
  <Svg>
    <rect x="6" y="6" width="9" height="9" rx="1" fill="currentColor" fillOpacity="0.35" />
    <path d="M3 12V3h9" />
  </Svg>
);

export const IconBack = () => (
  <Svg>
    <rect x="3" y="3" width="9" height="9" rx="1" fill="currentColor" fillOpacity="0.35" />
    <path d="M15 6v9H6" />
  </Svg>
);

/** A line sample for the width / style pickers */
export const LineSample = ({ width = 1, dash = 'solid' }: { width?: number; dash?: 'solid' | 'dashed' | 'dotted' }) => (
  <svg width="34" height="14" viewBox="0 0 34 14">
    <line
      x1="2"
      y1="7"
      x2="32"
      y2="7"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeDasharray={dash === 'dashed' ? '6 4' : dash === 'dotted' ? '1 3.5' : undefined}
    />
  </svg>
);
