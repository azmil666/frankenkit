import type { ReactElement } from 'react';

export interface BrandMarkProps {
  readonly size?: number;
}

export function BrandMark({ size = 34 }: BrandMarkProps): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient
          id="fk-bm-shell"
          x1="8"
          y1="4"
          x2="56"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="52%" stopColor="#0284c7" />
          <stop offset="100%" stopColor="#03396c" />
        </linearGradient>
        <linearGradient
          id="fk-bm-sheen"
          x1="32"
          y1="5"
          x2="32"
          y2="33"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.04" />
        </linearGradient>
        <linearGradient
          id="fk-bm-lime"
          x1="32"
          y1="16"
          x2="48"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#bef264" />
          <stop offset="100%" stopColor="#10b981" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#fk-bm-shell)" />
      <rect
        x="5"
        y="5"
        width="54"
        height="54"
        rx="15"
        stroke="#bae6fd"
        strokeOpacity="0.7"
        strokeWidth="1.5"
      />
      <path
        d="M10 18C10 11.373 15.373 6 22 6H42C48.627 6 54 11.373 54 18V23C45 27.5 19 27.5 10 23V18Z"
        fill="url(#fk-bm-sheen)"
      />
      <rect x="16" y="16" width="15" height="15" rx="4.5" fill="#e0f7ff" />
      <rect x="33" y="16" width="15" height="15" rx="4.5" fill="url(#fk-bm-lime)" />
      <rect x="16" y="33" width="32" height="15" rx="4.5" fill="#38bdf8" />
      <path d="M27 23.5H37M32 23.5V40" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="32" cy="31.5" r="3.2" fill="#ffffff" />
    </svg>
  );
}
