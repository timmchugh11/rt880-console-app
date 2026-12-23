// The radio cards' pictures (src/assets/radios/*.svg): Console's own drawings of each radio, with the radio's real
// screen in it (Ferrite's simulator golden of its home screen, embedded). Original artwork: proportions after the
// radios' layouts (sim/src/face.rs; the RM-08's front panel), no maker's artwork, photos, logos or marks.
//   node scripts/radio-pictures.mjs [ferrite checkout]   (default ../ferrite; it needs sim/golden's home screens)
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const ferrite = resolve(root, process.argv[2] ?? "../ferrite");
const out = join(root, "src/assets/radios");
mkdirSync(out, { recursive: true });
const screen = (p) => `data:image/png;base64,${readFileSync(join(ferrite, "sim/golden", p)).toString("base64")}`;

const FONT = `font-family="Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"`;

// Shared look: one light from the top left, a dark body, soft edges and a drop shadow.
const defs = (id) => `
  <defs>
    <linearGradient id="${id}body" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="#3a3f47"/><stop offset="0.45" stop-color="#23272d"/><stop offset="1" stop-color="#16181c"/>
    </linearGradient>
    <linearGradient id="${id}plate" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2c3037"/><stop offset="1" stop-color="#1b1e23"/>
    </linearGradient>
    <linearGradient id="${id}rim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#6b727c"/><stop offset="0.5" stop-color="#2a2e34"/><stop offset="1" stop-color="#0e1012"/>
    </linearGradient>
    <linearGradient id="${id}key" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#454b54"/><stop offset="1" stop-color="#2a2e35"/>
    </linearGradient>
    <linearGradient id="${id}bezel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#050607"/><stop offset="1" stop-color="#111316"/>
    </linearGradient>
    <radialGradient id="${id}cap" cx="0.38" cy="0.32" r="0.75">
      <stop offset="0" stop-color="#5a616b"/><stop offset="0.6" stop-color="#2c3036"/><stop offset="1" stop-color="#181a1e"/>
    </radialGradient>
    <radialGradient id="${id}metal" cx="0.4" cy="0.35" r="0.7">
      <stop offset="0" stop-color="#c9ced4"/><stop offset="0.55" stop-color="#7d848c"/><stop offset="1" stop-color="#3b4046"/>
    </radialGradient>
    <linearGradient id="${id}glass" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="0.10"/><stop offset="0.45" stop-color="#fff" stop-opacity="0.02"/><stop offset="0.46" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <filter id="${id}shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>`;

/** A rounded key with a label (and a small second one under it). */
function key(id, x, y, w, h, label = "", small = "", size = 9) {
  const cx = x + w / 2;
  const ly = small ? y + h / 2 - 1 : y + h / 2 + size * 0.36;
  return `
  <g>
    <rect x="${x}" y="${y + 1.5}" width="${w}" height="${h}" rx="${Math.min(10, h / 3.2)}" fill="#0c0d10"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(10, h / 3.2)}" fill="url(#${id}key)" stroke="#565d67" stroke-width="0.8"/>
    ${label ? `<text x="${cx}" y="${ly}" text-anchor="middle" font-size="${size}" font-weight="600" fill="#e9ecef">${label}</text>` : ""}
    ${small ? `<text x="${cx}" y="${y + h / 2 + size * 0.95}" text-anchor="middle" font-size="${size * 0.68}" fill="#9aa3ae">${small}</text>` : ""}
  </g>`;
}

/** A knurled knob seen from the front. */
function knob(id, cx, cy, r, ridges = 28) {
  const ticks = [];
  for (let i = 0; i < ridges; i++) {
    const a = (i / ridges) * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    ticks.push(`M${(cx + c * r * 0.8).toFixed(1)} ${(cy + s * r * 0.8).toFixed(1)}L${(cx + c * r * 0.97).toFixed(1)} ${(cy + s * r * 0.97).toFixed(1)}`);
  }
  return `
  <g>
    <circle cx="${cx}" cy="${cy + 2}" r="${r}" fill="#08090b"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="#24282e" stroke="#5c636d" stroke-width="1"/>
    <path d="${ticks.join("")}" stroke="#121417" stroke-width="${Math.max(1.4, r / 14)}" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.72}" fill="url(#${id}cap)" stroke="#0e1013" stroke-width="1"/>
    <ellipse cx="${cx - r * 0.2}" cy="${cy - r * 0.3}" rx="${r * 0.32}" ry="${r * 0.16}" fill="#fff" opacity="0.08"/>
  </g>`;
}

// ---- RM-08: a mobile radio's front panel, landscape: keys and the big knob left, the 320 x 240 screen in the
// middle, the volume knob, two band lights and the hand mic's round jack right; a rugged rounded frame.
function rm08() {
  const id = "m";
  const W = 660, H = 320;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" ${FONT}>
  <title>RM-08 with Ferrite</title>${defs(id)}
  <g filter="url(#${id}shadow)">
    <rect x="6" y="122" width="16" height="64" rx="5" fill="#1a1c20"/>
    <rect x="638" y="122" width="16" height="64" rx="5" fill="#1a1c20"/>
    <rect x="14" y="12" width="632" height="286" rx="40" fill="url(#${id}rim)"/>
    <rect x="17" y="15" width="626" height="280" rx="37" fill="url(#${id}body)"/>
  </g>
  <rect x="34" y="32" width="592" height="246" rx="24" fill="url(#${id}plate)" stroke="#0f1114" stroke-width="2"/>
  <rect x="35" y="33" width="590" height="244" rx="23" fill="none" stroke="#fff" stroke-opacity="0.06"/>
  <!-- left: MENU, EXIT, the channel knob, BAND and the scan key -->
  ${key(id, 50, 46, 60, 40, "MENU", "V/M", 10)}
  ${key(id, 118, 46, 60, 40, "EXIT", "A/B", 10)}
  ${knob(id, 114, 156, 50, 32)}
  ${key(id, 50, 226, 60, 40, "BAND", "SET", 10)}
  ${key(id, 118, 226, 60, 40)}
  <rect x="136" y="244" width="24" height="4" rx="2" fill="#e9ecef"/>
  <!-- the screen -->
  <rect x="194" y="40" width="300" height="230" rx="16" fill="#0a0b0d" stroke="#3e444c" stroke-width="1.2"/>
  <rect x="204" y="50" width="280" height="210" rx="6" fill="url(#${id}bezel)"/>
  <image x="208" y="54" width="272" height="204" href="${screen("rm08/000-home.png")}" preserveAspectRatio="none" style="image-rendering:auto"/>
  <rect x="208" y="54" width="272" height="204" fill="url(#${id}glass)"/>
  <!-- right: the volume knob, the band lights, the mic jack -->
  ${knob(id, 560, 86, 38, 26)}
  <rect x="538" y="144" width="44" height="10" rx="5" fill="#0c0d10" stroke="#4a5059" stroke-width="0.8"/>
  <rect x="541" y="146.5" width="38" height="5" rx="2.5" fill="#3ddc84"/>
  <rect x="538" y="164" width="44" height="10" rx="5" fill="#0c0d10" stroke="#4a5059" stroke-width="0.8"/>
  <rect x="541" y="166.5" width="38" height="5" rx="2.5" fill="#3a2e1a"/>
  <g>
    <circle cx="560" cy="228" r="33" fill="#0b0c0e"/>
    <circle cx="560" cy="226" r="32" fill="url(#${id}metal)" stroke="#2a2e33" stroke-width="1.2"/>
    <circle cx="560" cy="226" r="24" fill="#1d2025" stroke="#0b0c0e" stroke-width="1.5"/>
    ${[[0, -12], [11, -4], [7, 10], [-7, 10], [-11, -4], [0, 0]].map(([dx, dy]) => `<circle cx="${560 + dx}" cy="${226 + dy}" r="2.6" fill="#a9b0b8"/>`).join("")}
  </g>
</svg>
`;
}

// ---- RT-950 Pro: a rugged handheld, portrait (the layout of Ferrite's key diagram, docs/img/keys-diagram.png): the
// volume and channel knobs and the antenna on top, the RX/TX light, the 240 x 320 screen, MENU/OK and A/B/C left of
// the four-way pad with BACK and V/M right of it, the 3 x 4 keypad, PTT A, PTT B, SIDE1 and SIDE2 on the left side.
function rt950(golden, title) {
  const id = "h";
  const pad = [
    ["1", "!&lt;"], ["2", "ABC"], ["3", "DEF"],
    ["4", "GHI"], ["5", "JKL"], ["6", "MNO"],
    ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"],
    ["*", "SPACE"], ["0", "+"], ["#", "LOCK"],
  ];
  const keys = pad.map(([l, s], i) => key(id, 330 + (i % 3) * 77, 624 + Math.floor(i / 3) * 55, 70, 45, l, s, 17)).join("");
  const ridges = (x, y, w, h, n) =>
    Array.from({ length: n }, (_, i) => `<rect x="${(x + 4 + (i * (w - 8)) / (n - 1) - 1.5).toFixed(1)}" y="${y + 3}" width="3" height="${h - 6}" rx="1.5" fill="#0f1114"/>`).join("");
  const grip = (x) => Array.from({ length: 14 }, (_, i) => `<rect x="${x}" y="${660 + i * 22}" width="9" height="3" rx="1.5" fill="#0d0f12" opacity="0.8"/>`).join("");
  const side = (y, h) => `<rect x="279" y="${y}" width="24" height="${h}" rx="8" fill="url(#${id}key)" stroke="#565d67" stroke-width="1"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="262 -6 352 1012" width="352" height="1012" ${FONT}>
  <title>${title}</title>${defs(id)}
  <g filter="url(#${id}shadow)">
    <!-- the antenna, the knobs (textured) -->
    <rect x="500" y="2" width="32" height="150" rx="16" fill="url(#${id}body)" stroke="#4a5059" stroke-width="1.2"/>
    <rect x="506" y="8" width="6" height="130" rx="3" fill="#fff" opacity="0.06"/>
    <rect x="344" y="60" width="56" height="80" rx="13" fill="#24282e" stroke="#5c636d" stroke-width="1.2"/>
    ${ridges(344, 60, 56, 80, 9)}
    <rect x="416" y="42" width="56" height="98" rx="13" fill="#24282e" stroke="#5c636d" stroke-width="1.2"/>
    ${ridges(416, 42, 56, 98, 9)}
    <!-- the side keys -->
    ${side(294, 108)}${side(420, 62)}${side(500, 54)}${side(572, 54)}
    <!-- the body: a slightly flared top -->
    <path d="M300 186 Q296 124 352 120 L534 120 Q592 124 588 186 L586 936 Q586 988 534 988 L354 988 Q302 988 302 936 Z" fill="url(#${id}rim)"/>
    <path d="M303 186 Q300 127 352 123 L534 123 Q589 127 585 186 L583 935 Q583 985 534 985 L354 985 Q305 985 305 935 Z" fill="url(#${id}body)"/>
  </g>
  <path d="M310 180 Q308 134 354 131 L532 131 Q578 134 576 180" fill="none" stroke="#fff" stroke-opacity="0.09" stroke-width="2"/>
  ${grip(311)}${grip(568)}
  <!-- the light -->
  <rect x="460" y="124" width="34" height="12" rx="6" fill="#0c0d10"/>
  <rect x="463" y="126.5" width="14" height="7" rx="3.5" fill="#3ddc84"/>
  <rect x="477" y="126.5" width="14" height="7" rx="3.5" fill="#5a2424"/>
  <!-- the screen -->
  <rect x="322" y="176" width="244" height="320" rx="18" fill="#0a0b0d" stroke="#3e444c" stroke-width="1.5"/>
  <rect x="330" y="184" width="228" height="304" rx="6" fill="url(#${id}bezel)"/>
  <image x="336" y="190" width="216" height="288" href="${screen(golden)}" preserveAspectRatio="none" style="image-rendering:auto"/>
  <rect x="336" y="190" width="216" height="288" fill="url(#${id}glass)"/>
  <!-- the function keys and the four-way pad -->
  ${key(id, 330, 508, 60, 42, "MENU", "OK", 15)}
  ${key(id, 330, 558, 60, 42, "A/B/C", "SLOT", 13)}
  ${key(id, 498, 508, 60, 42, "BACK", "", 15)}
  ${key(id, 498, 558, 60, 42, "V/M", "", 15)}
  <rect x="398" y="510" width="92" height="92" rx="18" fill="#0c0d10"/>
  <rect x="398" y="508" width="92" height="92" rx="18" fill="url(#${id}key)" stroke="#565d67" stroke-width="1"/>
  <circle cx="444" cy="554" r="16" fill="#24282e" stroke="#151719" stroke-width="1.2"/>
  <path d="M444 517l9 11h-18zM444 591l9-11h-18zM407 554l11-9v18zM481 554l-11-9v18z" fill="#dfe3e8"/>
  ${keys}
</svg>
`;
}

// ---- RT-880: a handheld, portrait: the antenna, the second antenna's connector and the
// volume knob on top, ALARM and the light on the shoulder, the 240 x 320 screen, one key block with MENU (a green dash),
// the up/down rocker and EXIT (an orange double dash) over the 3 x 4 keypad, PTT, SIDE1 and SIDE2 on the left side.
function rt880(home) {
  const id = "k";
  const legend = "#4fb58c", dash = "#e0893f";
  const pad = [
    ["1", ".!&lt;"], ["2", "ABC"], ["3", "DEF"],
    ["4", "GHI"], ["5", "JKL"], ["6", "MNO"],
    ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"],
    ["*", "V/M"], ["0", "␣"], ["#", "LOCK"],
  ];
  const cap = (x, y, w, h, r = 9) => `<rect x="${x}" y="${y + 2}" width="${w}" height="${h}" rx="${r}" fill="#08090b"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="url(#${id}key)" stroke="#565d67" stroke-width="0.8"/>`;
  const keys = pad
    .map(([l, s], i) => {
      const [x, y] = [50 + (i % 3) * 84, 706 + Math.floor(i / 3) * 60];
      return `${cap(x, y, 72, 46)}<text x="${x + 12}" y="${y + 31}" font-size="23" font-weight="700" fill="#e9ecef">${l}</text><text x="${x + 63}" y="${y + 30}" text-anchor="end" font-size="${s.length > 3 ? 11.5 : 13}" font-weight="600" fill="${legend}">${s}</text>`;
    })
    .join("");
  const ridges = Array.from({ length: 7 }, (_, i) => `<rect x="${229 + i * 9.4}" y="146" width="4" height="50" rx="2" fill="#0f1114"/>`).join("");
  const side = (y, h) => `<rect x="4" y="${y}" width="24" height="${h}" rx="8" fill="url(#${id}key)" stroke="#565d67" stroke-width="1"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 352 1012" width="352" height="1012" ${FONT}>
  <title>RT-880 with rt880-ui</title>${defs(id)}
  <g filter="url(#${id}shadow)">
    <!-- the antenna, the second antenna's connector, the knob -->
    <rect x="42" y="0" width="22" height="120" rx="9" fill="url(#${id}body)" stroke="#4a5059" stroke-width="1"/>
    <path d="M36 210V112q0-14 17-14t17 14v98z" fill="url(#${id}body)" stroke="#4a5059" stroke-width="1.2"/>
    <rect x="132" y="164" width="26" height="40" rx="4" fill="#8a6d2c" stroke="#c7a550" stroke-width="1"/>
    <path d="M132 172h26M132 180h26M132 188h26" stroke="#5e4a1c" stroke-width="2"/>
    <rect x="224" y="138" width="70" height="66" rx="13" fill="#24282e" stroke="#5c636d" stroke-width="1.2"/>
    ${ridges}
    <!-- the side keys: PTT, SIDE1, SIDE2 -->
    ${side(312, 118)}${side(438, 96)}${side(542, 46)}
    <!-- the body -->
    <path d="M20 244Q20 194 58 194H282Q320 194 320 244V946Q320 992 270 992H70Q20 992 20 946Z" fill="url(#${id}rim)"/>
    <path d="M23 244Q23 197 58 197H282Q317 197 317 244V945Q317 989 270 989H70Q23 989 23 945Z" fill="url(#${id}body)"/>
  </g>
  <!-- ALARM and the light -->
  <rect x="84" y="202" width="42" height="13" rx="5" fill="#d9641e" stroke="#7a3510" stroke-width="0.8"/>
  <rect x="240" y="203" width="38" height="11" rx="4" fill="#8fc42f" stroke="#4d6b17" stroke-width="0.8"/>
  <rect x="42" y="226" width="256" height="36" rx="8" fill="#121417" stroke="#3e444c" stroke-width="1"/>
  <text x="170" y="250" text-anchor="middle" font-size="18" font-weight="700" letter-spacing="2.5" fill="#d9dee4">RT-880</text>
  <!-- the screen -->
  <rect x="42" y="272" width="256" height="330" rx="16" fill="#0a0b0d" stroke="#3e444c" stroke-width="1.5"/>
  <image x="52" y="280" width="236" height="314.7" href="${home}" preserveAspectRatio="none" style="image-rendering:auto"/>
  <rect x="52" y="280" width="236" height="314.7" fill="url(#${id}glass)"/>
  <!-- the key block -->
  <rect x="36" y="614" width="268" height="346" rx="20" fill="#121417" stroke="#0a0b0d" stroke-width="1.5"/>
  ${cap(50, 626, 72, 66, 12)}<rect x="68" y="656" width="36" height="7" rx="3" fill="${legend}"/>
  ${cap(134, 626, 72, 66, 14)}<path d="M135 659h70" stroke="#0c0d10" stroke-width="2"/><path d="M170 635l13 8h-26zM170 683l13-8h-26z" fill="#e9ecef"/>
  ${cap(218, 626, 72, 66, 12)}<rect x="233" y="656" width="19" height="7" rx="3" fill="${dash}"/><rect x="256" y="656" width="19" height="7" rx="3" fill="${dash}"/>
  ${keys}
</svg>
`;
}

const files = {
  "rt950.svg": rt950("000-home.png", "RT-950 Pro with Ferrite"),
  "rt950-xl.svg": rt950("rt950xl/000-home.png", "RT-950 Pro with Ferrite XL"),
  "rm08.svg": rm08(),
};
// Its screen from its own simulator (../rt880-ui, `shots`), when that checkout is there
const home880 = join(root, "../rt880-ui/docs/home.png");
if (existsSync(home880)) files["rt880.svg"] = rt880(`data:image/png;base64,${readFileSync(home880).toString("base64")}`);
for (const [f, svg] of Object.entries(files)) {
  writeFileSync(join(out, f), svg);
  console.log(`${join(out, f)} (${svg.length} bytes)`);
}
