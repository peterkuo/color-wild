/*
 * Original 108-card SVG renderer for Color Wild (zero external images / zero CDN).
 * Strict original minimalist Muji-inspired geometric design — no third-party trademarks or motifs.
 * Colors:
 *   0 = Crimson (Red)   — geometric glyph: Circle (●)
 *   1 = Amber (Yellow)  — geometric glyph: Triangle (▲)
 *   2 = Emerald (Green) — geometric glyph: Square (■)
 *   3 = Cobalt (Blue)   — geometric glyph: Diamond (◆)
 *   4 = Prism (Wild)    — 4-quadrant geometric ring
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const DECK_SIZE = 108;

  // High-contrast accessible palette (white text on fill >= 4.5:1 where used; amber uses deep ink)
  const COLOR_META = [
    { id: 0, key: 'red',    fill: '#b9312a', soft: '#fdf2f1', border: '#8f221d', ink: '#ffffff', cornerInk: '#9c241e', glyph: 'circle' },
    { id: 1, key: 'yellow', fill: '#d69811', soft: '#fdf8e8', border: '#a37108', ink: '#231d10', cornerInk: '#875c00', glyph: 'triangle' },
    { id: 2, key: 'green',  fill: '#1e764a', soft: '#eff8f3', border: '#145534', ink: '#ffffff', cornerInk: '#165f3b', glyph: 'square' },
    { id: 3, key: 'blue',   fill: '#1b5fa1', soft: '#eff5fc', border: '#134576', ink: '#ffffff', cornerInk: '#154b82', glyph: 'diamond' },
    { id: 4, key: 'wild',   fill: '#2b2926', soft: '#f3f1ec', border: '#1c1a18', ink: '#ffffff', cornerInk: '#2b2926', glyph: 'prism' }
  ];

  function buildDeckSpecs() {
    const specs = new Array(DECK_SIZE);
    let uid = 0;
    for (let c = 0; c < 4; c++) {
      specs[uid] = { uid, color: c, kind: '0', points: 0, isWild: false, isAction: false };
      uid++;
      for (let num = 1; num <= 9; num++) {
        for (let copy = 0; copy < 2; copy++) {
          specs[uid] = { uid, color: c, kind: String(num), points: num, isWild: false, isAction: false };
          uid++;
        }
      }
      for (let copy = 0; copy < 2; copy++) {
        specs[uid] = { uid, color: c, kind: 'skip', points: 20, isWild: false, isAction: true };
        uid++;
      }
      for (let copy = 0; copy < 2; copy++) {
        specs[uid] = { uid, color: c, kind: 'reverse', points: 20, isWild: false, isAction: true };
        uid++;
      }
      for (let copy = 0; copy < 2; copy++) {
        specs[uid] = { uid, color: c, kind: 'draw2', points: 20, isWild: false, isAction: true };
        uid++;
      }
    }
    for (let copy = 0; copy < 4; copy++) {
      specs[uid] = { uid, color: 4, kind: 'wild', points: 50, isWild: true, isAction: true };
      uid++;
    }
    for (let copy = 0; copy < 4; copy++) {
      specs[uid] = { uid, color: 4, kind: 'wild4', points: 50, isWild: true, isAction: true };
      uid++;
    }
    return specs;
  }

  const SPECS = buildDeckSpecs();

  function cardInfo(uid) {
    if (!Number.isInteger(uid) || uid < 0 || uid >= DECK_SIZE) return null;
    return SPECS[uid];
  }

  function colorGlyphSvg(colorId, cx, cy, r, fill) {
    if (colorId === 0) {
      return '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.85) + '" fill="' + fill + '"/>';
    }
    if (colorId === 1) {
      const top = cy - r * 0.92;
      const bot = cy + r * 0.78;
      const half = r * 0.96;
      return '<polygon points="' + cx + ',' + top + ' ' + (cx + half) + ',' + bot + ' ' + (cx - half) + ',' + bot + '" fill="' + fill + '"/>';
    }
    if (colorId === 2) {
      const s = r * 1.54;
      return '<rect x="' + (cx - s / 2) + '" y="' + (cy - s / 2) + '" width="' + s + '" height="' + s + '" rx="' + (r * 0.22) + '" fill="' + fill + '"/>';
    }
    if (colorId === 3) {
      const d = r * 1.02;
      return '<polygon points="' + cx + ',' + (cy - d) + ' ' + (cx + d * 0.9) + ',' + cy + ' ' + cx + ',' + (cy + d) + ' ' + (cx - d * 0.9) + ',' + cy + '" fill="' + fill + '"/>';
    }
    // 4-color prism badge for wild cards
    const p = r * 0.44;
    return '<rect x="' + (cx - p * 1.9) + '" y="' + (cy - p * 1.9) + '" width="' + (p * 1.75) + '" height="' + (p * 1.75) + '" rx="1.2" fill="' + COLOR_META[0].fill + '"/>' +
      '<rect x="' + (cx + p * 0.15) + '" y="' + (cy - p * 1.9) + '" width="' + (p * 1.75) + '" height="' + (p * 1.75) + '" rx="1.2" fill="' + COLOR_META[1].fill + '"/>' +
      '<rect x="' + (cx - p * 1.9) + '" y="' + (cy + p * 0.15) + '" width="' + (p * 1.75) + '" height="' + (p * 1.75) + '" rx="1.2" fill="' + COLOR_META[2].fill + '"/>' +
      '<rect x="' + (cx + p * 0.15) + '" y="' + (cy + p * 0.15) + '" width="' + (p * 1.75) + '" height="' + (p * 1.75) + '" rx="1.2" fill="' + COLOR_META[3].fill + '"/>';
  }

  function renderColorIcon(colorId, size) {
    const px = size || 20;
    const meta = COLOR_META[colorId] || COLOR_META[4];
    const fill = colorId === 4 ? '#2b2926' : meta.fill;
    return '<svg viewBox="0 0 24 24" width="' + px + '" height="' + px + '" aria-hidden="true">' +
      colorGlyphSvg(colorId, 12, 12, 9.2, fill) +
      '</svg>';
  }

  function shortLabel(uid) {
    const info = cardInfo(uid);
    if (!info) return '?';
    if (info.kind === 'skip') return '⊘';
    if (info.kind === 'reverse') return '⇄';
    if (info.kind === 'draw2') return '+2';
    if (info.kind === 'wild') return 'W';
    if (info.kind === 'wild4') return '+4';
    return info.kind;
  }

  function cornerLabel(kind) {
    if (kind === 'skip') return '⊘';
    if (kind === 'reverse') return '⇄';
    if (kind === 'draw2') return '+2';
    if (kind === 'wild') return 'W';
    if (kind === 'wild4') return '+4';
    return kind;
  }

  function centerArt(info, meta, colorBlind) {
    const ink = meta.ink;
    const k = info.kind;
    if (k === 'skip') {
      return '<g fill="none" stroke="' + ink + '" stroke-width="5.2" stroke-linecap="round">' +
        '<circle cx="50" cy="70" r="19"/>' +
        '<line x1="36.5" y1="83.5" x2="63.5" y2="56.5"/>' +
        '</g>';
    }
    if (k === 'reverse') {
      return '<g fill="none" stroke="' + ink + '" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M31 61 H66"/>' +
        '<polyline points="57,51 67,61 57,71"/>' +
        '<path d="M69 79 H34"/>' +
        '<polyline points="43,69 33,79 43,89"/>' +
        '</g>';
    }
    if (k === 'draw2') {
      return '<g>' +
        '<rect x="33" y="47" width="22" height="32" rx="4" fill="' + meta.soft + '" stroke="' + meta.border + '" stroke-width="2" transform="rotate(-10 44 63)"/>' +
        '<rect x="44" y="55" width="22" height="32" rx="4" fill="' + meta.soft + '" stroke="' + meta.border + '" stroke-width="2" transform="rotate(8 55 71)"/>' +
        '<text x="55" y="76.5" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="900" font-size="13.5" fill="' + meta.cornerInk + '">+2</text>' +
        '</g>';
    }
    if (k === 'wild') {
      // Original 4-quadrant geometric prism ring
      return '<g>' +
        '<circle cx="50" cy="70" r="23" fill="#1c1a18" stroke="#f7f4ec" stroke-width="1.5"/>' +
        '<path d="M50 49 A21 21 0 0 1 71 70 L50 70 Z" fill="' + COLOR_META[1].fill + '"/>' +
        '<path d="M71 70 A21 21 0 0 1 50 91 L50 70 Z" fill="' + COLOR_META[3].fill + '"/>' +
        '<path d="M50 91 A21 21 0 0 1 29 70 L50 70 Z" fill="' + COLOR_META[2].fill + '"/>' +
        '<path d="M29 70 A21 21 0 0 1 50 49 L50 70 Z" fill="' + COLOR_META[0].fill + '"/>' +
        '<circle cx="50" cy="70" r="8.5" fill="#2b2926" stroke="#fbf9f4" stroke-width="2"/>' +
        '</g>';
    }
    if (k === 'wild4') {
      // 4 staggered original prism tiles + crisp +4 badge
      return '<g>' +
        '<rect x="27" y="55" width="18" height="27" rx="3.2" fill="' + COLOR_META[0].fill + '" stroke="#fbf9f4" stroke-width="1.5" transform="rotate(-14 36 68)"/>' +
        '<rect x="37" y="49" width="18" height="27" rx="3.2" fill="' + COLOR_META[1].fill + '" stroke="#fbf9f4" stroke-width="1.5" transform="rotate(-4 46 62)"/>' +
        '<rect x="48" y="51" width="18" height="27" rx="3.2" fill="' + COLOR_META[2].fill + '" stroke="#fbf9f4" stroke-width="1.5" transform="rotate(6 57 64)"/>' +
        '<rect x="55" y="59" width="18" height="27" rx="3.2" fill="' + COLOR_META[3].fill + '" stroke="#fbf9f4" stroke-width="1.5" transform="rotate(14 64 72)"/>' +
        '<rect x="32" y="79" width="36" height="19" rx="9.5" fill="#181715" stroke="#fbf9f4" stroke-width="1.6"/>' +
        '<text x="50" y="93" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="900" font-size="13.5" fill="#fbf9f4">+4</text>' +
        '</g>';
    }
    // Clean large bold numeral inside minimal geometric frame
    const glyphBg = colorBlind
      ? '<g opacity="0.22">' + colorGlyphSvg(info.color, 50, 70, 29, info.color === 1 ? '#5c4000' : '#ffffff') + '</g>'
      : '';
    return glyphBg +
      '<text x="50" y="84" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="900" font-size="40" letter-spacing="-1" fill="' + ink + '">' + k + '</text>';
  }

  function renderCardBack(opts) {
    const cls = (opts && opts.className) || 'cwild-svg';
    return '<svg class="' + cls + '" viewBox="0 0 100 140" aria-hidden="true">' +
      '<rect x="2" y="2" width="96" height="136" rx="11" fill="#fbf9f4" stroke="#cfc6b5" stroke-width="2"/>' +
      '<rect x="9" y="9" width="82" height="122" rx="7" fill="#2c463c"/>' +
      '<rect x="16" y="16" width="68" height="108" rx="5" fill="none" stroke="rgba(244,241,232,0.34)" stroke-width="1.6"/>' +
      '<g transform="translate(50 70)">' +
        '<rect x="-15" y="-15" width="13" height="13" rx="2.5" fill="' + COLOR_META[0].fill + '"/>' +
        '<rect x="2" y="-15" width="13" height="13" rx="2.5" fill="' + COLOR_META[1].fill + '"/>' +
        '<rect x="-15" y="2" width="13" height="13" rx="2.5" fill="' + COLOR_META[2].fill + '"/>' +
        '<rect x="2" y="2" width="13" height="13" rx="2.5" fill="' + COLOR_META[3].fill + '"/>' +
      '</g>' +
      '</svg>';
  }

  function renderCard(uid, opts) {
    const o = opts || {};
    const cls = o.className || 'cwild-svg';
    if (uid < 0 || uid >= DECK_SIZE) return renderCardBack(o);
    const info = SPECS[uid];
    const meta = COLOR_META[info.color];
    const colorBlind = Boolean(o.colorBlind);
    const compact = Boolean(o.compact);
    const label = cornerLabel(info.kind);
    const topColor = info.isWild ? '#fbf9f4' : meta.ink;
    const cornerSize = label.length > 1 ? (compact ? 17 : 15.5) : (compact ? 22 : 19);

    const frameStroke = o.highlight ? '#e5b855' : '#d2cab9';
    const frameW = o.highlight ? 3.8 : 2;
    const cbTopGlyph = colorBlind
      ? colorGlyphSvg(info.color, 81, 20.5, 6.8, info.isWild ? '#fbf9f4' : meta.ink)
      : '';
    const cbBotGlyph = colorBlind
      ? colorGlyphSvg(info.color, 19, 119.5, 6.8, info.isWild ? '#fbf9f4' : meta.ink)
      : '';

    const accentBands = info.isWild
      ? '<rect x="10" y="10" width="20" height="4.5" rx="2" fill="' + COLOR_META[0].fill + '"/>' +
        '<rect x="30" y="10" width="20" height="4.5" rx="2" fill="' + COLOR_META[1].fill + '"/>' +
        '<rect x="50" y="10" width="20" height="4.5" rx="2" fill="' + COLOR_META[2].fill + '"/>' +
        '<rect x="70" y="10" width="20" height="4.5" rx="2" fill="' + COLOR_META[3].fill + '"/>' +
        '<rect x="10" y="125.5" width="20" height="4.5" rx="2" fill="' + COLOR_META[2].fill + '"/>' +
        '<rect x="30" y="125.5" width="20" height="4.5" rx="2" fill="' + COLOR_META[3].fill + '"/>' +
        '<rect x="50" y="125.5" width="20" height="4.5" rx="2" fill="' + COLOR_META[0].fill + '"/>' +
        '<rect x="70" y="125.5" width="20" height="4.5" rx="2" fill="' + COLOR_META[1].fill + '"/>'
      : '<rect x="13" y="34" width="74" height="72" rx="11" fill="none" stroke="' + (info.color === 1 ? 'rgba(35,29,16,0.16)' : 'rgba(255,255,255,0.22)') + '" stroke-width="1.8"/>';

    return '<svg class="' + cls + '" viewBox="0 0 100 140" aria-hidden="true">' +
      '<rect x="2" y="2" width="96" height="136" rx="11" fill="#fbf9f4" stroke="' + frameStroke + '" stroke-width="' + frameW + '"/>' +
      '<rect x="8.5" y="8.5" width="83" height="123" rx="7.5" fill="' + meta.fill + '"/>' +
      accentBands +
      '<text x="' + (compact ? 18 : 16) + '" y="' + (compact ? 30 : 27) + '" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="900" font-size="' + cornerSize + '" fill="' + topColor + '">' + label + '</text>' +
      cbTopGlyph +
      centerArt(info, meta, colorBlind) +
      '<g transform="rotate(180 50 70)">' +
        '<text x="' + (compact ? 18 : 16) + '" y="' + (compact ? 30 : 27) + '" font-family="ui-sans-serif,system-ui,sans-serif" font-weight="900" font-size="' + cornerSize + '" fill="' + topColor + '">' + label + '</text>' +
      '</g>' +
      cbBotGlyph +
      '</svg>';
  }

  function cardTextCode(uid) {
    const info = cardInfo(uid);
    if (!info) return '??';
    const cCh = ['R', 'Y', 'G', 'B', 'W'][info.color];
    if (info.kind === 'skip') return cCh + 'S';
    if (info.kind === 'reverse') return cCh + 'R';
    if (info.kind === 'draw2') return cCh + '+2';
    if (info.kind === 'wild') return 'WW';
    if (info.kind === 'wild4') return 'W+4';
    return cCh + info.kind;
  }

  const api = {
    DECK_SIZE,
    COLOR_META,
    SPECS,
    cardInfo,
    shortLabel,
    cardTextCode,
    colorGlyphSvg,
    renderColorIcon,
    renderCard,
    renderCardBack
  };

  root.ColorCards = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
