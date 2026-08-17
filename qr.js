// ════════════════════════════════════════════════════════════════════════
//  SB_QR — a small QR encoder: byte mode, error-correction level M,
//  versions 1–10 (up to 213 bytes, far beyond any session URL).
//
//  Written out rather than pulled from a library or a remote image service:
//  the board has to work from file:// and offline, and a session ID is not
//  something to hand to a third-party QR API. Knows nothing about the app.
//
//  SB_QR.draw(canvas, text, opts) → true if it rendered, false if the text
//  is too long. SB_QR.encode(text) → { size, modules } for other renderers.
// ════════════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  // ── GF(256), primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 ──────────────
  var EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  for (var i = 0, x = 1; i < 255; i++) {
    EXP[i] = x; LOG[x] = i;
    x <<= 1; if (x & 0x100) x ^= 0x11d;
  }
  for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  function mul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

  // Per version at EC level M: [ecPerBlock, group1Blocks, group1Data, group2Blocks, group2Data]
  var EC = {
    1: [10, 1, 16, 0, 0], 2: [16, 1, 28, 0, 0], 3: [26, 1, 44, 0, 0],
    4: [18, 2, 32, 0, 0], 5: [24, 2, 43, 0, 0], 6: [16, 4, 27, 0, 0],
    7: [18, 4, 31, 0, 0], 8: [22, 2, 38, 2, 39], 9: [22, 3, 36, 2, 37],
    10: [26, 4, 43, 1, 44],
  };
  var ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
    7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
  };
  var MAX_VERSION = 10;
  var PAD = [0xec, 0x11];

  function utf8(text) {
    if (typeof TextEncoder === 'function') return Array.from(new TextEncoder().encode(text));
    var s = unescape(encodeURIComponent(text)), out = [];
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
    return out;
  }

  // Generator polynomial for n EC codewords: product of (x - a^i).
  function genPoly(n) {
    var poly = [1];
    for (var i = 0; i < n; i++) {
      var next = new Array(poly.length + 1).fill(0);
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= mul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  // Polynomial long division — the remainder is the EC block.
  function ecBlock(data, n) {
    var gen = genPoly(n);
    var rem = new Uint8Array(data.length + n);
    rem.set(data);
    for (var i = 0; i < data.length; i++) {
      var factor = rem[i];
      if (!factor) continue;
      for (var j = 0; j < gen.length; j++) rem[i + j] ^= mul(gen[j], factor);
    }
    return Array.prototype.slice.call(rem, data.length);
  }

  function pickVersion(byteLen) {
    for (var v = 1; v <= MAX_VERSION; v++) {
      var e = EC[v];
      var dataCodewords = e[1] * e[2] + e[3] * e[4];
      var headerBits = 4 + (v < 10 ? 8 : 16);
      if (dataCodewords * 8 >= headerBits + byteLen * 8) return v;
    }
    return 0;
  }

  // Data codewords → blocks → EC → interleaved codeword stream.
  function codewords(bytes, version) {
    var e = EC[version], ecLen = e[0], g1 = e[1], d1 = e[2], g2 = e[3], d2 = e[4];
    var total = g1 * d1 + g2 * d2;
    var bits = [];
    function push(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); }
    push(0b0100, 4);                                  // byte mode
    push(bytes.length, version < 10 ? 8 : 16);
    bytes.forEach(function (b) { push(b, 8); });
    for (var t = 0; t < 4 && bits.length < total * 8; t++) bits.push(0);   // terminator
    while (bits.length % 8) bits.push(0);
    var cw = [];
    for (var i = 0; i < bits.length; i += 8) {
      var b = 0;
      for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      cw.push(b);
    }
    for (var p = 0; cw.length < total; p++) cw.push(PAD[p % 2]);

    var blocks = [], at = 0, k;
    for (k = 0; k < g1; k++) { blocks.push(cw.slice(at, at + d1)); at += d1; }
    for (k = 0; k < g2; k++) { blocks.push(cw.slice(at, at + d2)); at += d2; }
    var ecs = blocks.map(function (b) { return ecBlock(b, ecLen); });

    var out = [], maxData = Math.max(d1, d2);
    for (i = 0; i < maxData; i++) blocks.forEach(function (b) { if (i < b.length) out.push(b[i]); });
    for (i = 0; i < ecLen; i++) ecs.forEach(function (e2) { out.push(e2[i]); });
    return out;
  }

  function maskAt(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return (r * c) % 2 + (r * c) % 3 === 0;
      case 6: return ((r * c) % 2 + (r * c) % 3) % 2 === 0;
      default: return ((r + c) % 2 + (r * c) % 3) % 2 === 0;
    }
  }

  // BCH(15,5) for format info and Golay(18,6) for version info.
  function formatBits(mask) {
    var data = (0 << 3) | mask;                 // 0b00 = EC level M
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10 | rem) ^ 0x5412) >>> 0;
  }
  function versionBits(v) {
    var rem = v;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return ((v << 12) | rem) >>> 0;
  }

  function build(version, stream, mask) {
    var size = version * 4 + 17;
    var m = [], fn = [], r, c;
    for (r = 0; r < size; r++) { m.push(new Uint8Array(size)); fn.push(new Uint8Array(size)); }
    function set(rr, cc, val) { m[rr][cc] = val; fn[rr][cc] = 1; }

    // Finder patterns (their surrounding light separators fall out of the same loop).
    [[0, 0], [0, size - 7], [size - 7, 0]].forEach(function (p) {
      for (var dr = -1; dr <= 7; dr++) for (var dc = -1; dc <= 7; dc++) {
        var rr = p[0] + dr, cc = p[1] + dc;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        var ring = (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) || (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6));
        var core = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        set(rr, cc, (ring || core) ? 1 : 0);
      }
    });
    // Timing patterns.
    for (var i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0 ? 1 : 0); set(i, 6, i % 2 === 0 ? 1 : 0); }
    // Alignment patterns, minus the three that would sit on a finder.
    var centers = ALIGN[version];
    centers.forEach(function (ar) {
      centers.forEach(function (ac) {
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) return;
        for (var dr = -2; dr <= 2; dr++) for (var dc = -2; dc <= 2; dc++) {
          set(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1 ? 1 : 0);
        }
      });
    });
    set(size - 8, 8, 1);                        // the always-dark module
    // Reserve format areas so data placement steps over them.
    for (i = 0; i <= 8; i++) { if (!fn[8][i]) set(8, i, 0); if (!fn[i][8]) set(i, 8, 0); }
    for (i = 0; i < 8; i++) { if (!fn[8][size - 1 - i]) set(8, size - 1 - i, 0); if (!fn[size - 1 - i][8]) set(size - 1 - i, 8, 0); }
    if (version >= 7) {
      for (i = 0; i < 18; i++) { set(Math.floor(i / 3), size - 11 + i % 3, 0); set(size - 11 + i % 3, Math.floor(i / 3), 0); }
    }

    // Data, snaking up and down column pairs from the right.
    var bit = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;               // step over the vertical timing column
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var cc2 = right - j;
          var upward = ((right + 1) & 2) === 0;
          var rr2 = upward ? size - 1 - vert : vert;
          if (fn[rr2][cc2]) continue;
          if (bit < stream.length * 8) m[rr2][cc2] = (stream[bit >>> 3] >>> (7 - (bit & 7))) & 1;
          bit++;                                // any remainder bits stay light
        }
      }
    }
    // Mask every non-function module.
    for (r = 0; r < size; r++) for (c = 0; c < size; c++) if (!fn[r][c] && maskAt(mask, r, c)) m[r][c] ^= 1;

    // Format info, both copies.
    // Format info, both copies. Copy 1 runs DOWN column 8 then LEFT along row 8;
    // copy 2 runs left from the right edge of row 8, then up column 8. Getting
    // these two axes the wrong way round still looks like a QR code but leaves
    // the mask and EC level unreadable, so nothing scans.
    var fb = formatBits(mask);
    function fbit(n) { return (fb >>> n) & 1; }
    for (i = 0; i <= 5; i++) m[i][8] = fbit(i);
    m[7][8] = fbit(6); m[8][8] = fbit(7); m[8][7] = fbit(8);
    for (i = 9; i < 15; i++) m[8][14 - i] = fbit(i);
    for (i = 0; i < 8; i++) m[8][size - 1 - i] = fbit(i);
    for (i = 8; i < 15; i++) m[size - 15 + i][8] = fbit(i);
    m[size - 8][8] = 1;                         // always dark, overwrites bit 7's slot
    if (version >= 7) {
      var vb = versionBits(version);
      for (i = 0; i < 18; i++) {
        var v = (vb >>> i) & 1;
        m[Math.floor(i / 3)][size - 11 + i % 3] = v;
        m[size - 11 + i % 3][Math.floor(i / 3)] = v;
      }
    }
    return { size: size, m: m };
  }

  // The four penalty rules from the spec — lower is more scannable.
  function penalty(sym) {
    var size = sym.size, m = sym.m, score = 0, r, c, i;
    function runs(get) {
      for (var a = 0; a < size; a++) {
        var run = 1, prev = get(a, 0);
        for (var b = 1; b < size; b++) {
          var v = get(a, b);
          if (v === prev) { run++; continue; }
          if (run >= 5) score += 3 + (run - 5);
          prev = v; run = 1;
        }
        if (run >= 5) score += 3 + (run - 5);
      }
    }
    runs(function (a, b) { return m[a][b]; });
    runs(function (a, b) { return m[b][a]; });
    for (r = 0; r < size - 1; r++) for (c = 0; c < size - 1; c++) {
      var v0 = m[r][c];
      if (v0 === m[r][c + 1] && v0 === m[r + 1][c] && v0 === m[r + 1][c + 1]) score += 3;
    }
    // 1:1:3:1:1 finder-lookalikes with four light modules on one side.
    var A = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0], B = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    function scan(get) {
      for (var a = 0; a < size; a++) for (var b = 0; b + 11 <= size; b++) {
        var okA = true, okB = true;
        for (i = 0; i < 11; i++) {
          var v = get(a, b + i);
          if (v !== A[i]) okA = false;
          if (v !== B[i]) okB = false;
        }
        if (okA) score += 40;
        if (okB) score += 40;
      }
    }
    scan(function (a, b) { return m[a][b]; });
    scan(function (a, b) { return m[b][a]; });
    var dark = 0;
    for (r = 0; r < size; r++) for (c = 0; c < size; c++) dark += m[r][c];
    var pct = dark * 100 / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encode(text) {
    var bytes = utf8(String(text == null ? '' : text));
    var version = pickVersion(bytes.length);
    if (!version) return null;                  // longer than version 10 holds
    var stream = codewords(bytes, version);
    var best = null, bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      var sym = build(version, stream, mask);
      var s = penalty(sym);
      if (s < bestScore) { bestScore = s; best = sym; }
    }
    var modules = new Uint8Array(best.size * best.size);
    for (var r = 0; r < best.size; r++) for (var c = 0; c < best.size; c++) modules[r * best.size + c] = best.m[r][c];
    return { size: best.size, version: version, modules: modules };
  }

  function draw(canvas, text, opts) {
    opts = opts || {};
    if (!canvas) return false;
    var qr = encode(text);
    if (!qr) return false;
    var quiet = opts.quiet == null ? 4 : opts.quiet;        // the spec's 4-module margin
    var span = qr.size + quiet * 2;
    // Integer module size only — a fractional one blurs edges and costs scans.
    var scale = Math.max(2, Math.floor((opts.targetPx || 200) / span));
    var px = span * scale;
    var dpr = Math.min(3, (window.devicePixelRatio || 1));
    canvas.width = px * dpr;
    canvas.height = px * dpr;
    canvas.style.width = px + 'px';
    canvas.style.height = px + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = opts.light || '#ffffff';
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = opts.dark || '#000000';
    for (var r = 0; r < qr.size; r++) for (var c = 0; c < qr.size; c++) {
      if (qr.modules[r * qr.size + c]) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
    }
    return true;
  }

  window.SB_QR = { encode: encode, draw: draw, MAX_VERSION: MAX_VERSION };
})();
