/* Floor map of the dining room, simplified from the deck plan.
 * Aft (entrances) is on the left, forward (curved windows) on the right, port at the top, starboard at the bottom.
 * Coordinates are in a 1000 x 620 box; stations are matched by name. */
(function (root) {
  'use strict';
  var W = 1000, H = 620;

  /* where each station sits: x, y, width, height */
  var ZONES = {
    /* port side: ST 1 aft (entrance end), ST 2 forward. Starboard: ST 7 forward, ST 8 aft (numbers run round the room) */
    st1:          { x: 40,  y: 32,  w: 289, h: 110 },
    st2:          { x: 336, y: 32,  w: 289, h: 110 },
    st8:          { x: 40,  y: 478, w: 289, h: 110 },
    st7:          { x: 336, y: 478, w: 289, h: 110 },
    st12:         { x: 40,  y: 32,  w: 585, h: 110 },   /* still used if a station list keeps the old joined names */
    st78:         { x: 40,  y: 478, w: 585, h: 110 },
    st34:         { x: 744, y: 40,  w: 223, h: 262, box: { x: 752, y: 140, w: 164, h: 156 } },
    st56:         { x: 744, y: 318, w: 223, h: 262, box: { x: 752, y: 324, w: 164, h: 156 } },
    lineport:     { x: 196, y: 182, w: 178, h: 66 },
    omelette:     { x: 378, y: 182, w: 74,  h: 66 },
    danish:       { x: 456, y: 182, w: 73,  h: 66 },
    linestb:      { x: 196, y: 372, w: 333, h: 66 },
    plates:       { x: 205, y: 264, w: 155, h: 90 },
    lineic:       { x: 370, y: 264, w: 155, h: 90 },
    coffeebrew:   { x: 552, y: 180, w: 86,  h: 126 },
    dirtysilver:  { x: 552, y: 310, w: 86,  h: 122 },
    beverage:     { x: 650, y: 200, w: 74,  h: 220 },
    handwashport: { x: 30,  y: 200, w: 140, h: 62 },
    greeter:      { x: 30,  y: 279, w: 140, h: 62 },
    handwashstb:  { x: 30,  y: 358, w: 140, h: 62 }
  };
  /* other ways the same station may be written in the station list */
  var ALIASES = {
    st1: ['st1', 'station1'], st2: ['st2', 'station2'], st7: ['st7', 'station7'], st8: ['st8', 'station8'], st12: ['st12', 'station12'], st34: ['st34', 'station34'], st56: ['st56', 'station56'], st78: ['st78', 'station78'],
    plates: ['plates', 'plate'], lineic: ['lineic', 'ic', 'lineinside'],
    lineport: ['lineport', 'buffetport', 'lineprt'], linestb: ['linestb', 'linestarboard', 'buffetstb', 'buffetstarboard'],
    omelette: ['omelette', 'omelet', 'omelettestation'], danish: ['danish', 'danishstation'],
    coffeebrew: ['coffeebrew', 'coffee', 'coffeebrewer', 'brew', 'brewer'], dirtysilver: ['dirtysilver', 'silver'],
    beverage: ['beveragestation', 'beveragest', 'beverage', 'beverages'],
    greeter: ['greeter', 'host', 'hostess'],
    handwashport: ['handwashport', 'handwashp', 'handwashprt'], handwashstb: ['handwashstb', 'handwashstarboard', 'handwashs', 'handwashstbd']
  };
  var LOOKUP = {};
  Object.keys(ALIASES).forEach(function (k) { ALIASES[k].forEach(function (a) { LOOKUP[a] = k; }); });
  function keyOf(name) { return LOOKUP[String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '')] || null; }

  /* the room drawn behind the stations */
  /* ST 3-4 / 5-6 follow the curve of the forward windows; their names go in the inner box */
  var CURVED = { st34: 'M744 302 V41.6 L744.1 41.6 L762.6 44.8 L780.3 48.8 L797.1 53.7 L813.0 59.5 L828.1 66.1 L842.4 73.4 L855.8 81.5 L868.4 90.3 L880.2 99.8 L891.3 109.9 L901.5 120.6 L910.9 131.9 L919.6 143.7 L927.5 156.0 L934.7 168.8 L941.1 182.0 L946.8 195.6 L951.8 209.5 L956.0 223.8 L959.6 238.4 L962.4 253.2 L964.6 268.3 L966.0 283.5 L966.8 299.0 L966.9 302.1 Z', st56: 'M744 318 V578.4 L744.1 578.4 L762.6 575.2 L780.3 571.2 L797.1 566.3 L813.0 560.5 L828.1 553.9 L842.4 546.6 L855.8 538.5 L868.4 529.7 L880.2 520.2 L891.3 510.1 L901.5 499.4 L910.9 488.1 L919.6 476.3 L927.5 464.0 L934.7 451.2 L941.1 438.0 L946.8 424.4 L951.8 410.5 L956.0 396.2 L959.6 381.6 L962.4 366.8 L964.6 351.7 L966.0 336.5 L966.8 321.0 L966.9 317.9 Z' };
  function svg(states) {
    states = states || {};
    var s = '<svg class="fm-bg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">';
    s += '<path class="room" d="M20 20 H690 C900 20 985 160 985 310 C985 460 900 600 690 600 H20 Z" fill="#fbfcfd" stroke="#33424f" stroke-width="3"/>';
    s += '<rect x="14" y="252" width="12" height="116" fill="#fbfcfd"/>';                                         /* entrances */
    s += '<path class="room" d="M20 252 v-6 M20 368 v6" stroke="#33424f" stroke-width="3"/>';
    s += '<g class="sect" stroke="#9aa6b2" stroke-width="1.5" stroke-dasharray="7 6" fill="none">' +
      '<path d="M20 150 H640 M20 470 H640 M640 20 V150 M640 470 V600 M738 310 H985 M730 150 V470"/></g>';   /* section borders */
    s += '<g class="buf" fill="#e7ecf1" stroke="#8a97a5" stroke-width="1.5"><rect x="190" y="178" width="345" height="74" rx="6"/><rect x="190" y="368" width="345" height="74" rx="6"/></g>'; /* buffets */
    s += '<path d="M560 168 H626 L646 188 V432 L626 452 H560 L545 437 V183 Z" class="gal" fill="#eef1f4" stroke="#8a97a5" stroke-width="1.5"/>';   /* inside / galley */
    s += '<g class="door" fill="#fff" stroke="#8a97a5" stroke-width="1.5"><circle cx="530" cy="168" r="15"/><circle cx="530" cy="452" r="15"/>' +
      '<path d="M530 153 V183 M517 160 L543 176 M517 176 L543 160" fill="none"/><path d="M530 437 V467 M517 444 L543 460 M517 460 L543 444" fill="none"/></g>';   /* revolving doors */
    s += '<g font-family="Segoe UI,Arial,sans-serif" font-size="11" fill="#7a8794" letter-spacing="2">' +
      '<text x="330" y="14" text-anchor="middle">PORT</text><text x="330" y="616" text-anchor="middle">STARBOARD</text>' +
      '<text x="10" y="310" text-anchor="middle" transform="rotate(-90 10 310)">AFT · ENTRANCE</text>' +
      '<text x="993" y="310" text-anchor="middle" transform="rotate(90 993 310)">FORWARD</text>' +
      '<text x="362" y="174" text-anchor="middle" font-size="10" letter-spacing="1">BUFFET</text><text x="362" y="458" text-anchor="middle" font-size="10" letter-spacing="1">BUFFET</text>' +
      '<text x="595" y="445" text-anchor="middle" font-size="10" letter-spacing="1">INSIDE</text></g>';
    Object.keys(CURVED).forEach(function (k) { if (k in states) s += '<path class="cz cz-' + k + ' s-' + (states[k] || 'none') + '" d="' + CURVED[k] + '"/>'; });
    return s + '</svg>';
  }
  /* the inner box as a percentage of its zone */
  function innerPct(z) { var b = z.box; return 'left:' + ((b.x - z.x) / z.w * 100) + '%;top:' + ((b.y - z.y) / z.h * 100) + '%;width:' + (b.w / z.w * 100) + '%;height:' + (b.h / z.h * 100) + '%'; }
  function pct(z) { return 'left:' + (z.x / W * 100) + '%;top:' + (z.y / H * 100) + '%;width:' + (z.w / W * 100) + '%;height:' + (z.h / H * 100) + '%'; }

  root.FloorMap = { W: W, H: H, ZONES: ZONES, keyOf: keyOf, svg: svg, pct: pct, innerPct: innerPct };
})(typeof window !== 'undefined' ? window : this);
