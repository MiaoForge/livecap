import { memo } from "react";
export const ResearchLandscape = memo(function ResearchLandscape() {
  return (
    <svg
      className="research-art"
      viewBox="0 0 420 150"
      preserveAspectRatio="xMaxYMax slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="research-sky" x2="0" y2="1">
          <stop stopColor="#e1ebdf" />
          <stop offset="1" stopColor="#f9eed4" />
        </linearGradient>
        <linearGradient id="research-hill" x2=".4" y2="1">
          <stop stopColor="#709985" />
          <stop offset="1" stopColor="#cbdac3" />
        </linearGradient>
        <linearGradient id="research-near" x2="0" y2="1">
          <stop stopColor="#476f5d" />
          <stop offset="1" stopColor="#274d42" />
        </linearGradient>
      </defs>
      <path fill="url(#research-sky)" d="M0 0H420V150H0Z" />
      <circle cx="290" cy="56" r="31" fill="#fff6da" />
      <circle
        cx="290"
        cy="56"
        r="40"
        fill="none"
        stroke="#fff9e5"
        opacity=".6"
      />
      <path
        fill="#c5d7c6"
        d="M0 110L119 81 158 86 208 62 218 64 240 52 259 61 266 60 292 75 311 79 360 48 397 44 420 19V150H0Z"
      />
      <path
        fill="#aac5b4"
        d="M60 130L165 91 212 84 248 92 286 82 301 82 345 64 366 66 420 41V150H0Z"
      />
      <path
        fill="url(#research-hill)"
        d="M0 116Q74 120 137 91T262 102Q305 110 420 63V150H0Z"
      />
      <path
        fill="#e5ebd7"
        d="M92 150L137 107 292 109 235 114 300 118 174 129Z"
      />
      <path fill="#729884" d="M0 108Q90 85 162 115T312 146V150H0Z" />
      <path
        fill="url(#research-near)"
        d="M155 150Q278 123 326 101T420 66V150Z"
      />
      <g fill="#476f5d">
        {Array.from({ length: 82 }, (_, n) => {
          const x = 217 + n * 2.6;
          const y = 150 - (x - 217) * 0.39 + Math.sin(n * 0.21) * 3;
          const h =
            (3 + Math.sin(n * 38) * 2 + Math.cos(n * 17) * 2) * (1 + n / 21);
          return (
            <path
              key={n}
              transform={`translate(${x} ${y}) scale(${h / 20})`}
              d="M0 -20L-3 -10H-2L-5 -4H-3L-6 1H6L3 -4H5L2 -10H3Z"
            />
          );
        })}
      </g>
      <path
        className="research-orbit"
        d="M85 116Q201 -27 319 85Q362 27 407 28"
        stroke="#fff"
        opacity=".85"
        strokeWidth="1.4"
        fill="none"
        strokeDasharray="3 6"
      />
      <g fill="#fff" stroke="#ffffff63" strokeWidth="8">
        <circle cx="171" cy="52" r="3" />
        <circle cx="237" cy="42" r="3" />
        <circle cx="319" cy="85" r="3" />
        <circle cx="380" cy="34" r="3" />
      </g>
    </svg>
  );
});
