// Comic-book power icons: one flat shape per power in its own colour, heavy
// ink outline, a white glint — all inline SVG so they scale crisply anywhere
// and never depend on the platform's emoji font.
import { POWERS } from './powers.js';

const INK = '#141018';
const hex = (c) => '#' + c.toString(16).padStart(6, '0');

// Each glyph is drawn in a 64x64 box. `c` is the power colour, `l` a lighter tint.
const GLYPHS = {
  // swept wings + a rising body
  flight: (c, l) => `
    <path d="M6 40 C18 22 27 21 32 8 C37 21 46 22 58 40 C47 33 38 34 32 46 C26 34 17 33 6 40 Z" fill="${c}"/>
    <path d="M32 14 C34 22 38 26 44 30 C38 30 34 33 32 40 C30 33 26 30 20 30 C26 26 30 22 32 14 Z" fill="${l}"/>`,
  // lightning bolt with speed lines
  speed: (c, l) => `
    <path d="M6 22 H18 M4 32 H14 M8 42 H16" stroke="${c}" stroke-width="4" stroke-linecap="round" fill="none"/>
    <path d="M38 4 L18 36 H31 L27 60 L50 26 H36 Z" fill="${c}"/>
    <path d="M36 10 L26 30 H33 L31 42 L42 26 H35 Z" fill="${l}"/>`,
  // eye fading out behind a slash
  invisibility: (c, l) => `
    <path d="M6 32 C16 16 48 16 58 32 C48 48 16 48 6 32 Z" fill="${c}"/>
    <circle cx="32" cy="32" r="9" fill="${INK}"/>
    <circle cx="35" cy="29" r="3" fill="#fff" stroke="none"/>
    <path d="M12 54 L52 10" stroke="${l}" stroke-width="7" stroke-linecap="round" fill="none"/>
    <path d="M12 54 L52 10" stroke="${INK}" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  // open hand lifting a block
  telekinesis: (c, l) => `
    <path d="M17 34 V30 M25 30 V22 M33 29 V20 M41 31 V24" stroke="${c}" stroke-width="7" stroke-linecap="round" fill="none"/>
    <path d="M14 34 C14 46 20 56 32 58 C42 58 48 50 48 40 L48 32 C48 28 42 28 42 32 L41 34 L33 30 L25 32 L17 34 Z" fill="${c}"/>
    <path d="M22 10 L32 4 L42 10 L32 16 Z" fill="${l}"/>
    <path d="M22 10 V15 L32 21 L42 15 V10" fill="${c}"/>
    <path d="M32 16 V21" stroke="${INK}" stroke-width="3" fill="none"/>`,
  // flame
  pyro: (c, l) => `
    <path d="M32 4 C24 16 12 24 13 40 C14 52 22 60 32 60 C42 60 51 52 51 40 C51 30 44 26 40 16 C38 24 35 27 33 32 C28 26 30 14 32 4 Z" fill="${c}"/>
    <path d="M32 30 C28 36 22 40 23 47 C24 53 28 56 32 56 C36 56 41 53 41 47 C41 42 37 40 36 34 C34 38 33 36 32 30 Z" fill="${l}"/>`,
  // six-arm snowflake
  cryo: (c, l) => `
    <g stroke="${INK}" stroke-width="10" stroke-linecap="round" fill="none">
      <path d="M32 6 V58 M9.5 19 L54.5 45 M9.5 45 L54.5 19"/>
    </g>
    <g stroke="${c}" stroke-width="5" stroke-linecap="round" fill="none">
      <path d="M32 6 V58 M9.5 19 L54.5 45 M9.5 45 L54.5 19"/>
      <path d="M26 12 L32 18 L38 12 M26 52 L32 46 L38 52 M12 28 L18 26 L16 20 M52 36 L46 38 L48 44 M12 36 L18 38 L16 44 M52 28 L46 26 L48 20"/>
    </g>
    <circle cx="32" cy="32" r="5" fill="${l}"/>`,
  // portal ring with a chevron blinking through it
  teleport: (c, l) => `
    <ellipse cx="32" cy="34" rx="24" ry="10" fill="${c}"/>
    <ellipse cx="32" cy="34" rx="14" ry="5" fill="${INK}" stroke="none"/>
    <path d="M22 26 L32 12 L42 26" fill="${l}"/>
    <path d="M27 36 L32 28 L37 36" fill="${l}"/>`,
  // eye with a radiating iris
  xray: (c, l) => `
    <path d="M8 12 L14 18 M56 12 L50 18 M8 52 L14 46 M56 52 L50 46" stroke="${c}" stroke-width="4" stroke-linecap="round" fill="none"/>
    <path d="M6 32 C16 16 48 16 58 32 C48 48 16 48 6 32 Z" fill="${c}"/>
    <circle cx="32" cy="32" r="11" fill="${INK}"/>
    <circle cx="32" cy="32" r="5" fill="${l}" stroke="none"/>
    <path d="M32 21 V25 M32 39 V43 M21 32 H25 M39 32 H43" stroke="${l}" stroke-width="3" stroke-linecap="round" fill="none"/>`,
  // theatre mask, split light / shadow
  shapeshift: (c, l) => `
    <path d="M12 10 C22 6 42 6 52 10 C54 28 50 50 32 58 C14 50 10 28 12 10 Z" fill="${c}"/>
    <path d="M32 7.5 C42 7 48 8 52 10 C54 28 50 50 32 58 Z" fill="${l}"/>
    <path d="M18 24 C22 20 28 20 30 24 Z M34 24 C36 20 42 20 46 24 Z" fill="${INK}"/>
    <path d="M22 38 C27 46 37 46 42 38 C36 40 28 40 22 38 Z" fill="${INK}"/>`,
  // two heroes, one stepping out of the other
  duplication: (c, l) => `
    <circle cx="40" cy="20" r="9" fill="${l}"/>
    <path d="M24 56 C24 40 32 36 40 36 C48 36 56 40 56 56 Z" fill="${l}"/>
    <circle cx="24" cy="24" r="9" fill="${c}"/>
    <path d="M8 60 C8 44 16 40 24 40 C32 40 40 44 40 60 Z" fill="${c}"/>`,
  // a spiral you shouldn't look at
  hypnosis: (c, l) => `
    <circle cx="32" cy="32" r="26" fill="${c}"/>
    <path d="M32 32 C32 27 39 27 39 33 C39 41 26 41 25 32 C24 21 41 18 45 31 C49 46 27 52 19 38" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round"/>
    <path d="M32 32 C32 27 39 27 39 33 C39 41 26 41 25 32 C24 21 41 18 45 31 C49 46 27 52 19 38" fill="none" stroke="${l}" stroke-width="3.5" stroke-linecap="round"/>`,
  // an open mouth and the rings coming out of it
  sonic: (c, l) => `
    <path d="M6 18 C22 18 26 24 26 32 C26 40 22 46 6 46 Z" fill="${c}"/>
    <path d="M9 26 H20 M9 38 H19" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none"/>
    <path d="M34 22 C39 28 39 36 34 42" fill="none" stroke="${l}" stroke-width="5" stroke-linecap="round"/>
    <path d="M43 15 C51 25 51 39 43 49" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round"/>
    <path d="M52 8 C63 22 63 42 52 56" fill="none" stroke="${l}" stroke-width="5" stroke-linecap="round"/>`,
  // a stopwatch
  chrono: (c, l) => `
    <path d="M26 4 H38 V11 H26 Z" fill="${l}"/>
    <path d="M49 14 L54 19" stroke="${l}" stroke-width="5" stroke-linecap="round" fill="none"/>
    <circle cx="32" cy="36" r="23" fill="${c}"/>
    <circle cx="32" cy="36" r="15" fill="#fff"/>
    <path d="M32 36 V25 M32 36 L40 41" stroke="${INK}" stroke-width="4" stroke-linecap="round" fill="none"/>`,
  // a heavy body, its ring, and arrows that point the wrong way
  gravity: (c, l) => `
    <path d="M12 60 V46 M7 51 L12 45 L17 51 M52 60 V46 M47 51 L52 45 L57 51" stroke="${l}" stroke-width="4" stroke-linecap="round" fill="none"/>
    <ellipse cx="32" cy="27" rx="27" ry="8" fill="${l}" transform="rotate(-18 32 27)"/>
    <circle cx="32" cy="27" r="15" fill="${c}"/>
    <path d="M24 23 C27 18 33 17 37 19" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none" opacity="0.8"/>`,
  // a fire hydrant with eyes, up on its feet
  animation: (c, l) => `
    <path d="M22 50 L16 58 H26 Z M42 50 L48 58 H38 Z" fill="#e8413c"/>
    <path d="M18 30 L6 22 M46 30 L58 22" stroke="${l}" stroke-width="6" stroke-linecap="round" fill="none"/>
    <path d="M20 50 V22 C20 10 44 10 44 22 V50 Z" fill="${c}"/>
    <path d="M16 20 H48 V26 H16 Z" fill="${l}"/>
    <circle cx="27" cy="34" r="4.5" fill="#fff"/><circle cx="38" cy="34" r="4.5" fill="#fff"/>
    <circle cx="28" cy="35" r="1.6" fill="${INK}" stroke="none"/><circle cx="39" cy="35" r="1.6" fill="${INK}" stroke="none"/>
    <path d="M27 43 C30 47 35 47 38 43" stroke="${INK}" stroke-width="2.5" stroke-linecap="round" fill="none"/>`,
};

function lighten(color, k = 0.45) {
  const r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
  const m = (v) => Math.round(v + (255 - v) * k);
  return `rgb(${m(r)},${m(g)},${m(b)})`;
}

const cache = {};

// Inline SVG for a power id. Sized by CSS (defaults to 1em square).
export function powerIcon(id, size = '1em') {
  const p = POWERS.find((x) => x.id === id);
  const draw = GLYPHS[id];
  if (!p || !draw) return '';
  const body = cache[id] || (cache[id] = draw(hex(p.color), lighten(p.color)));
  return `<svg class="picon" viewBox="0 0 64 64" width="${size}" height="${size}" aria-label="${p.name}" role="img">` +
    `<g stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">${body}</g></svg>`;
}

// small ink padlock for locked (rare) powers
export const LOCK_ICON = `<svg class="picon lock" viewBox="0 0 64 64" width="1em" height="1em" role="img" aria-label="locked">` +
  `<path d="M20 30 V22 C20 14 26 9 32 9 C38 9 44 14 44 22 V30" fill="none" stroke="#e9e6ef" stroke-width="7" stroke-linecap="round"/>` +
  `<rect x="13" y="28" width="38" height="30" rx="6" fill="#e9e6ef" stroke="#141018" stroke-width="3.5"/>` +
  `<circle cx="32" cy="42" r="4.5" fill="#141018"/><path d="M32 44 V51" stroke="#141018" stroke-width="4" stroke-linecap="round"/></svg>`;

// ---- buff / pickup icons (replace the emoji the HUD chips used) ----
const BUFFS = {
  // DNA helix: Power Absorption
  absorb: [0x3ddc97, (c, l) => `
    <path d="M20 6 C20 22 44 26 44 42 C44 50 38 56 32 58" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/>
    <path d="M44 6 C44 22 20 26 20 42 C20 50 26 56 32 58" fill="none" stroke="${l}" stroke-width="7" stroke-linecap="round"/>
    <path d="M23 14 H41 M26 22 H38 M26 42 H38 M23 50 H41" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`],
  // two linked orbs: Two Powers
  twopower: [0xc07bff, (c, l) => `
    <circle cx="23" cy="34" r="15" fill="${c}"/>
    <circle cx="41" cy="30" r="15" fill="${l}"/>
    <path d="M30 22 C36 26 36 38 30 44" fill="none" stroke="${INK}" stroke-width="3"/>
    <circle cx="20" cy="30" r="3" fill="#fff" stroke="none"/><circle cx="44" cy="26" r="3" fill="#fff" stroke="none"/>`],
  // circular arrows: Extra Switch
  extraswitch: [0x6ea8ff, (c, l) => `
    <path d="M14 30 C14 18 24 10 34 10 C42 10 48 14 52 20" fill="none" stroke="${c}" stroke-width="8" stroke-linecap="round"/>
    <path d="M44 22 L56 24 L54 10 Z" fill="${c}"/>
    <path d="M50 34 C50 46 40 54 30 54 C22 54 16 50 12 44" fill="none" stroke="${l}" stroke-width="8" stroke-linecap="round"/>
    <path d="M20 42 L8 40 L10 54 Z" fill="${l}"/>`],
  // figure with up arrows: Enlarge
  enlarge: [0xff8c42, (c, l) => `
    <circle cx="32" cy="18" r="8" fill="${l}"/>
    <path d="M20 58 L22 34 C22 28 42 28 42 34 L44 58 Z" fill="${c}"/>
    <path d="M8 26 L14 16 L20 26 M44 26 L50 16 L56 26" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`],
  // comet: Fireball
  fireball: [0xff4040, (c, l) => `
    <path d="M8 56 C14 40 22 30 34 24 C30 32 30 36 32 40 C38 34 44 32 52 30 C46 40 40 50 26 54 Z" fill="${l}"/>
    <circle cx="40" cy="22" r="14" fill="${c}"/>
    <circle cx="36" cy="18" r="4" fill="#fff" stroke="none"/>`],
  // impact burst: Superhero Landing
  landing: [0xffd166, (c, l) => `
    <path d="M32 4 L38 22 L56 16 L44 32 L58 44 L40 44 L36 60 L28 46 L12 54 L18 38 L4 28 L22 24 Z" fill="${c}"/>
    <path d="M32 20 L35 28 L43 27 L37 33 L41 41 L33 37 L27 42 L28 34 L21 30 L29 28 Z" fill="${l}"/>`],
};
export function buffIcon(id, size = '1em') {
  const b = BUFFS[id];
  if (!b) return '';
  const key = 'buff:' + id;
  const body = cache[key] || (cache[key] = b[1](hex(b[0]), lighten(b[0])));
  return `<svg class="picon" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="${id}">` +
    `<g stroke="${INK}" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">${body}</g></svg>`;
}
