import { useId, type ReactElement } from 'react';

export interface BrandMarkProps {
  readonly size?: number;
}

export function BrandMark({ size = 34 }: BrandMarkProps): ReactElement {
  const uid = useId().replace(/:/g, '');
  const bodyId = `fk-orb-body-${uid}`;
  const causticId = `fk-orb-caustic-${uid}`;
  const waveId = `fk-orb-wave-${uid}`;
  const specId = `fk-orb-spec-${uid}`;
  const rimId = `fk-orb-rim-${uid}`;
  const clipId = `fk-orb-clip-${uid}`;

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
        <radialGradient id={bodyId} cx="35%" cy="28%" r="68%">
          <stop offset="0%" stopColor="#8beeff" />
          <stop offset="22%" stopColor="#1ca7e8" />
          <stop offset="54%" stopColor="#087ac1" />
          <stop offset="82%" stopColor="#05396b" />
          <stop offset="100%" stopColor="#031a34" />
        </radialGradient>
        <radialGradient id={causticId} cx="64%" cy="74%" r="52%">
          <stop offset="0%" stopColor="#43d5e9" stopOpacity="0.72" />
          <stop offset="48%" stopColor="#18a879" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#075b9a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={waveId} x1="16" y1="48" x2="50" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#18a879" stopOpacity="0.58" />
          <stop offset="55%" stopColor="#9acd45" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#43d5e9" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={specId} x1="30" y1="7" x2="32" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.88" />
          <stop offset="60%" stopColor="#e0f7ff" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={rimId} x1="10" y1="8" x2="54" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#e0f9ff" stopOpacity="0.92" />
          <stop offset="50%" stopColor="#43d5e9" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#18a879" stopOpacity="0.6" />
        </linearGradient>
        <clipPath id={clipId}>
          <circle cx="32" cy="32" r="26" />
        </clipPath>
      </defs>
      <circle cx="32" cy="32" r="26" fill={`url(#${bodyId})`} />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="32" cy="32" r="26" fill={`url(#${causticId})`} />
        <path d="M7 40C15 32 27 31 37 36C46 40 53 34 58 26V59H7V40Z" fill={`url(#${waveId})`} />
        <path
          d="M11 23C14 12.5 23 7.5 34 8.2C43 8.8 49.5 14 51.5 21C44 26 20 26.5 11 23Z"
          fill={`url(#${specId})`}
        />
        <ellipse
          cx="22.5"
          cy="17.5"
          rx="6.5"
          ry="3.4"
          transform="rotate(-24 22.5 17.5)"
          fill="#ffffff"
          fillOpacity="0.68"
        />
        <circle cx="17.5" cy="22.5" r="1.7" fill="#ffffff" fillOpacity="0.82" />
      </g>
      <circle cx="32" cy="32" r="25.25" stroke={`url(#${rimId})`} strokeWidth="1.5" />
    </svg>
  );
}
