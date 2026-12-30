import type { Card, Color } from "./engine";

const COL: Record<Color, string> = {
  red: "#e90010",
  yellow: "#fbe000",
  green: "#209c32",
  blue: "#0060ad",
};

let uid = 0;

export function cardLabel(card: Card) {
  if (card.rank === "draw2") return "+2";
  if (card.rank === "wild4") return "+4";
  if (card.rank === "wild") return "Wild";
  if (card.rank === "skip") return "Skip";
  if (card.rank === "reverse") return "Reverse";
  return card.rank;
}

export function cardSvg(card: Card) {
  const n = card.rank === "draw2" ? "+2" : card.rank === "wild4" ? "+4" : card.rank;
  if (card.color === "wild") {
    const clip = `w${++uid}`;
    const plus = card.rank === "wild4"
      ? `<text x="50" y="84" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="900" font-style="italic" font-size="28" fill="#fff" stroke="#111" stroke-width="3" paint-order="stroke">+4</text>`
      : "";
    const corner = card.rank === "wild4"
      ? `<text x="18" y="28" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="900" font-style="italic" font-size="18" fill="#fff" stroke="#111" stroke-width="3.5" paint-order="stroke">+4</text>`
      : `<g transform="translate(8 9)"><rect width="11" height="11" rx="2" fill="#e90010" stroke="#fff" stroke-width="1.2"/><rect x="12" width="11" height="11" rx="2" fill="#0060ad" stroke="#fff" stroke-width="1.2"/><rect y="12" width="11" height="11" rx="2" fill="#fbe000" stroke="#fff" stroke-width="1.2"/><rect x="12" y="12" width="11" height="11" rx="2" fill="#209c32" stroke="#fff" stroke-width="1.2"/></g>`;
    const bottom = `<g transform="rotate(180 50 72.5)">${corner}</g>`;
    return `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x=".5" y=".5" width="99" height="144" rx="9" fill="#fffef8"/><rect x="4" y="4" width="92" height="137" rx="7" fill="#151515"/><g transform="rotate(32 50 73)"><clipPath id="${clip}"><ellipse cx="50" cy="73" rx="29" ry="54"/></clipPath><g clip-path="url(#${clip})"><rect x="15" y="10" width="35" height="64" fill="#e90010"/><rect x="50" y="10" width="35" height="64" fill="#0060ad"/><rect x="15" y="73" width="35" height="65" fill="#fbe000"/><rect x="50" y="73" width="35" height="65" fill="#209c32"/></g><ellipse cx="50" cy="73" rx="29" ry="54" fill="none" stroke="white" stroke-width="3"/></g>${plus}${corner}${bottom}</svg>`;
  }
  const color = COL[card.color];
  let main = "";
  let corner = "";
  if (card.rank === "reverse") {
    main = `<g stroke="#111" stroke-width="3" paint-order="stroke" fill="white"><path d="M25 75C20 48 48 37 66 48L70 38L83 59L59 65L62 56C48 47 33 55 34 76Z"/><path d="M75 70C80 97 52 108 34 97L30 107L17 86L41 80L38 89C52 98 67 90 66 69Z"/></g>`;
    corner = `<g transform="translate(18 22)"><circle r="12" fill="#111" opacity=".42"/><path d="M-7 1C-6-8 6-8 7-2M7-7V-1H1M7 1C6 8-6 8-7 2M-7 7V1H-1" fill="none" stroke="#111" stroke-width="5" stroke-linejoin="round"/><path d="M-7 1C-6-8 6-8 7-2M7-7V-1H1M7 1C6 8-6 8-7 2M-7 7V1H-1" fill="none" stroke="white" stroke-width="3.2" stroke-linejoin="round"/></g>`;
  } else if (card.rank === "skip") {
    main = `<circle cx="50" cy="73" r="24" fill="none" stroke="#111" stroke-width="13"/><circle cx="50" cy="73" r="24" fill="none" stroke="#fff" stroke-width="9"/><path d="M34 90L66 56" stroke="#111" stroke-width="13"/><path d="M34 90L66 56" stroke="#fff" stroke-width="9"/>`;
    corner = `<g transform="translate(18 22)"><circle r="12" fill="#111" opacity=".42"/><circle r="8" fill="none" stroke="#111" stroke-width="5"/><path d="M-6 6L6-6" stroke="#111" stroke-width="5"/><circle r="8" fill="none" stroke="white" stroke-width="3.2"/><path d="M-6 6L6-6" stroke="white" stroke-width="3.2"/></g>`;
  } else if (card.rank === "draw2") {
    main = `<g transform="rotate(-18 50 72)"><rect x="25" y="39" width="34" height="49" rx="4" fill="#fff" stroke="#111" stroke-width="2"/><rect x="29" y="43" width="26" height="41" rx="2" fill="${color}"/><rect x="43" y="57" width="34" height="49" rx="4" fill="#fff" stroke="#111" stroke-width="2"/><rect x="47" y="61" width="26" height="41" rx="2" fill="${color}"/></g>`;
    corner = `<text x="20" y="30" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="900" font-style="italic" font-size="20" fill="white" stroke="#111" stroke-width="4" paint-order="stroke">+2</text>`;
  } else {
    const size = n.length === 1 ? 63 : 40;
    main = `<g transform="rotate(-12 50 73)"><text x="51" y="${n.length === 1 ? 95 : 87}" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="900" font-style="italic" font-size="${size}" letter-spacing="-5" fill="#111" stroke="#111" stroke-width="8" stroke-linejoin="round">${n}</text><text x="49" y="${n.length === 1 ? 93 : 85}" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="900" font-style="italic" font-size="${size}" letter-spacing="-5" fill="#fff" stroke="#111" stroke-width="4.5" paint-order="stroke" stroke-linejoin="round">${n}</text>${n === "6" || n === "9" ? `<rect x="30" y="99" width="38" height="7" rx="2" fill="#fff" stroke="#111" stroke-width="1.5" paint-order="stroke"/>` : ""}</g>`;
    const fs = n.length === 1 ? 23 : 16;
    const cx = n.length === 1 ? 16 : 21;
    corner = `<text x="${cx}" y="30" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="900" font-style="italic" font-size="${fs}" fill="white" stroke="#111" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round">${n}</text>`;
    if (n === "6" || n === "9") corner += `<path d="M10 33H22" stroke="#111" stroke-width="4"/><path d="M10 33H22" stroke="white" stroke-width="2"/>`;
  }
  const bottom = `<g transform="rotate(180 50 72.5)">${corner}</g>`;
  return `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x=".5" y=".5" width="99" height="144" rx="9" fill="#fffef8"/><rect x="4" y="4" width="92" height="137" rx="7" fill="${color}"/><ellipse cx="50" cy="73" rx="32" ry="55" transform="rotate(34 50 73)" fill="none" stroke="#fff" stroke-width="3.8"/>${main}<circle cx="16" cy="22" r="12" fill="#fff" opacity=".19"/>${corner}${bottom}</svg>`;
}

export function backSvg() {
  return `<svg viewBox="0 0 100 145" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="98" height="143" rx="8" fill="#fffef8"/><rect x="5" y="5" width="90" height="135" rx="5" fill="#121212"/><ellipse cx="50" cy="72" rx="31" ry="49" transform="rotate(38 50 72)" fill="#ed0010"/><g transform="rotate(-25 50 73)"><text x="50" y="85" text-anchor="middle" font-family="Lilita One, sans-serif" font-size="43" letter-spacing="-2" fill="#111" stroke="#111" stroke-width="8" stroke-linejoin="round" transform="translate(2 3)">UNO</text><text x="50" y="85" text-anchor="middle" font-family="Lilita One, sans-serif" font-size="43" letter-spacing="-2" fill="#ffe000" stroke="#151515" stroke-width="6" paint-order="stroke" stroke-linejoin="round">UNO</text></g></svg>`;
}
