export function DeckStack() {
  return (
    <svg width="86" height="70" viewBox="0 0 86 70" style={{ overflow: "visible" }} aria-hidden>
      <path d="M2 16L37 0L79 31L79 43L37 65Q34 66 32 63L1 28Z" fill="#e5e5dd" stroke="#aaa" strokeWidth=".7" />
      {Array.from({ length: 10 }, (_, i) => {
        const y = 26.5 - i * 0.95;
        return <path key={i} d={`M2 ${y} L36 ${y + 37} L78 ${y + 17} L78 ${y + 14} L36 ${y + 34} Z`} fill={i % 2 ? "#fafaf3" : "#c9c9c1"} />;
      })}
      <path d="M37 54L79 32L79 43L37 65Z" fill="#d0d0c8" />
      <path d="M2 17L37 54L37 65L2 28Z" fill="#f1f1e9" />
      <g transform="matrix(.38 -.16 .248 .255 2 17)">
        <rect x="1" y="1" width="98" height="143" rx="8" fill="#fffef8" />
        <rect x="5" y="5" width="90" height="135" rx="5" fill="#121212" />
        <ellipse cx="50" cy="72" rx="31" ry="49" transform="rotate(38 50 72)" fill="#ed0010" />
        <g transform="rotate(-25 50 73)">
          <text x="50" y="85" textAnchor="middle" fontFamily="Lilita One" fontSize="43" letterSpacing="-2" fill="#111" stroke="#111" strokeWidth="8" strokeLinejoin="round" transform="translate(2 3)">UNO</text>
          <text x="50" y="85" textAnchor="middle" fontFamily="Lilita One" fontSize="43" letterSpacing="-2" fill="#ffe000" stroke="#151515" strokeWidth="6" paintOrder="stroke" strokeLinejoin="round">UNO</text>
        </g>
      </g>
    </svg>
  );
}

export function DirectionArrows({ direction, aim, width = 844, height = 390, cx = 430, cy = 196 }: { direction: 1 | -1; aim: number; width?: number; height?: number; cx?: number; cy?: number }) {
  return (
    <svg className="arrowsvg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ transform: `rotate(${aim}deg) scaleX(${direction === 1 ? 1 : -1})`, transformOrigin: `${cx}px ${cy}px` }}>
      <defs>
        <linearGradient id="ay" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff8c8" stopOpacity=".18" />
          <stop offset=".5" stopColor="#ffe14a" stopOpacity=".62" />
          <stop offset="1" stopColor="#ffd000" stopOpacity=".88" />
        </linearGradient>
      </defs>
      <g transform={`translate(${cx - 430} ${cy - 196})`}>
        <path d="M358 132C396 116 456 116 494 134C518 146 530 164 532 182L552 170L544 204L512 196L524 188C520 172 508 158 486 148C454 132 404 132 372 146Z" fill="url(#ay)" />
        <path d="M494 248C456 264 396 264 358 246C334 234 322 216 320 198L300 210L308 176L340 184L328 192C332 208 344 222 366 232C398 248 448 248 480 234Z" fill="url(#ay)" />
      </g>
    </svg>
  );
}

export function CallButtonArt() {
  return (
    <svg width="108" height="108" viewBox="0 0 108 108" aria-hidden>
      <defs>
        <radialGradient id="callred" cx="38%" cy="28%" r="72%">
          <stop stopColor="#ff8a78" />
          <stop offset=".42" stopColor="#f0231c" />
          <stop offset="1" stopColor="#9d070c" />
        </radialGradient>
        <linearGradient id="callbase" x2="0" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#c5ced4" />
        </linearGradient>
      </defs>
      <ellipse cx="54" cy="62" rx="48" ry="38" fill="url(#callbase)" stroke="#6d7880" />
      <ellipse cx="54" cy="50" rx="48" ry="38" fill="#f7f7f2" />
      <ellipse cx="54" cy="56" rx="40" ry="32" fill="#8d060b" />
      <ellipse cx="54" cy="46" rx="40" ry="32" fill="url(#callred)" stroke="#ffb0a0" />
      <path d="M28 30Q42 16 64 20" fill="none" stroke="#ffe1d6" opacity=".8" strokeWidth="4" strokeLinecap="round" />
      <g transform="rotate(-16 54 52)">
        <text x="55" y="60" textAnchor="middle" fontFamily="Lilita One" fontSize="34" letterSpacing="-1" fill="#3a2200">UNO</text>
        <text x="53" y="57" textAnchor="middle" fontFamily="Lilita One" fontSize="34" letterSpacing="-1" fill="#ffe14a" stroke="#5a3200" strokeWidth="1.4" paintOrder="stroke">UNO</text>
      </g>
    </svg>
  );
}

export function TimerIcon() {
  return (
    <svg width="23" height="25" viewBox="0 0 30 32" aria-hidden>
      <path d="M11 2h8v4h-8z" fill="#fff5a0" stroke="#a66a00" />
      <circle cx="15" cy="17" r="12" fill="#ffb900" stroke="#9b5900" strokeWidth="1.5" />
      <circle cx="15" cy="17" r="9" fill="#fff9df" />
      <path d="M15 10v8l-4 2" fill="none" stroke="#b66c00" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M25 7l3 3" stroke="#ffdf36" strokeWidth="3" />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg width="25" height="25" viewBox="0 0 24 24" aria-hidden>
      <path fill="currentColor" d="m10 2 4 0 .7 3 2 .9 2.7-1.5 2.8 2.8-1.5 2.7.9 2 3 .7v4l-3 .7-.9 2 1.5 2.7-2.8 2.8-2.7-1.5-2 .9L14 22h-4l-.7-3-2-.9-2.7 1.5-2.8-2.8 1.5-2.7-.9-2-3-.7v-4l3-.7.9-2-1.5-2.7 2.8-2.8 2.7 1.5 2-.9Z" transform="translate(1.5 1) scale(.86)" />
      <circle cx="12" cy="11.3" r="3.2" fill="#8d5100" stroke="#ffe34b" strokeWidth="1.5" />
    </svg>
  );
}

export function ChatIcon() {
  return (
    <svg width="27" height="27" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10" fill="#ffda27" stroke="#a96c00" strokeWidth="1.3" />
      <path d="M5 15c2-1 3-1 4 2-2 0-4 0-5 2Z" fill="#ffda27" />
      <circle cx="8.5" cy="9" r="1.3" fill="#5a3c0b" />
      <circle cx="15.5" cy="9" r="1.3" fill="#5a3c0b" />
      <path d="M7 13q5 7 10 0" fill="none" stroke="#5a3c0b" strokeWidth="1.7" />
    </svg>
  );
}

export function MedalIcon() {
  return (
    <svg width="12" height="15" viewBox="0 0 20 24" aria-hidden>
      <path d="M6 0h8v10H6z" fill="#a1adb2" />
      <path d="M8 0h4v9H8z" fill="#e1e6e5" />
      <circle cx="10" cy="15" r="8" fill="#b7c4c8" stroke="#68736a" strokeWidth="1.5" />
      <path d="m10 10 1.5 3 3.3.4-2.4 2.3.6 3.3-3-1.6-3 1.6.6-3.3-2.4-2.3 3.3-.4z" fill="#eef0df" />
    </svg>
  );
}

export function MenuIcon() {
  return (
    <svg width="23" height="29" viewBox="0 0 24 30" aria-hidden>
      <rect x="3" y="3" width="17" height="24" rx="3" fill="#29251e" transform="rotate(8 12 15)" />
      <path d="M8 11h9m-9 5h9m-9 5h6" stroke="#fff0a0" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
