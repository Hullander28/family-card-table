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

export function DirectionArrows({ direction }: { direction: 1 | -1 }) {
  return (
    <svg width="844" height="390" viewBox="0 0 844 390" aria-hidden style={{ transform: direction === 1 ? undefined : "scaleX(-1)", transformOrigin: "422px 195px" }}>
      <defs>
        <linearGradient id="ay" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#f5c900" stopOpacity=".65" />
          <stop offset=".5" stopColor="#ffe600" stopOpacity=".9" />
          <stop offset="1" stopColor="#e5f51b" />
        </linearGradient>
      </defs>
      <path d="M351 253C327 235 321 207 330 184C340 161 356 151 373 147L371 139L398 140L394 162L387 156C365 160 348 174 340 193C330 215 336 236 351 253Z" fill="url(#ay)" stroke="#ffe91d" strokeWidth="2" strokeLinejoin="round" />
      <path d="M484 148C508 163 522 183 520 207C518 231 499 244 480 249L480 257L454 257L460 235L468 241C490 235 507 223 512 204C517 184 503 164 484 148Z" fill="url(#ay)" stroke="#ffe91d" strokeWidth="2" strokeLinejoin="round" opacity=".88" />
      <g fill="#fffbd0">
        <path d="M351 139l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z" />
        <path d="M501 229l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" />
        <circle cx="466" cy="140" r="1.5" />
      </g>
    </svg>
  );
}

export function CallButtonArt() {
  return (
    <svg width="85" height="86" viewBox="0 0 85 86" aria-hidden>
      <defs>
        <radialGradient id="callred" cx="40%" cy="25%" r="75%">
          <stop stopColor="#ff6960" />
          <stop offset=".45" stopColor="#f22d29" />
          <stop offset="1" stopColor="#b9080e" />
        </radialGradient>
        <linearGradient id="callbase" x2="0" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#aebfc9" />
        </linearGradient>
      </defs>
      <ellipse cx="42.5" cy="49" rx="40" ry="32" fill="url(#callbase)" stroke="#65717a" />
      <ellipse cx="42.5" cy="40" rx="40" ry="32" fill="#f5f5ef" />
      <ellipse cx="42.5" cy="44" rx="34" ry="28" fill="#99060c" />
      <ellipse cx="42.5" cy="37" rx="34" ry="28" fill="url(#callred)" stroke="#ff8a70" />
      <path d="M20 22Q32 10 48 13" fill="none" stroke="#ffd0bd" opacity=".65" strokeWidth="3" strokeLinecap="round" />
      <text x="42" y="28" textAnchor="middle" transform="rotate(-12 42 28)" fontFamily="Nunito" fontWeight="1000" fontSize="13" fill="#fff" stroke="#8e0808" strokeWidth="1.5" paintOrder="stroke">CALL</text>
      <g transform="rotate(-18 42 45)">
        <text x="42" y="54" textAnchor="middle" fontFamily="Lilita One" fontSize="29" letterSpacing="-1" fill="#ffe600" stroke="#111" strokeWidth="4.5" paintOrder="stroke" strokeLinejoin="round">UNO</text>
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
