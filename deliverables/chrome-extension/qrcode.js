/**
 * HUJI Auto-OTP — Local Inline QR Code Generator (ISO/IEC 18004, Byte Mode, ECC Level L)
 * Zero external dependencies or tracking APIs. Renders crisp inline SVG directly into any element.
 */

(() => {
  const VERSION_SPECS = [
    { version: 1, size: 21, ec: 7, g1: 1, d1: 19, g2: 0, d2: 0, align: [] },
    { version: 2, size: 25, ec: 10, g1: 1, d1: 34, g2: 0, d2: 0, align: [6, 18] },
    { version: 3, size: 29, ec: 15, g1: 1, d1: 55, g2: 0, d2: 0, align: [6, 22] },
    { version: 4, size: 33, ec: 20, g1: 1, d1: 80, g2: 0, d2: 0, align: [6, 26] },
    { version: 5, size: 37, ec: 26, g1: 1, d1: 108, g2: 0, d2: 0, align: [6, 30] },
    { version: 6, size: 41, ec: 18, g1: 2, d1: 68, g2: 0, d2: 0, align: [6, 34] },
    { version: 7, size: 45, ec: 20, g1: 2, d1: 78, g2: 0, d2: 0, align: [6, 22, 38], vBits: 0x07c94 },
    { version: 8, size: 49, ec: 24, g1: 2, d1: 97, g2: 0, d2: 0, align: [6, 24, 42], vBits: 0x085bc },
    { version: 9, size: 53, ec: 30, g1: 2, d1: 116, g2: 0, d2: 0, align: [6, 26, 46], vBits: 0x09a99 },
    { version: 10, size: 57, ec: 18, g1: 2, d1: 68, g2: 2, d2: 69, align: [6, 28, 50], vBits: 0x0a4d3 },
  ];

  const FORMAT_INFO_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);

  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function buildGenerator(deg) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < deg; i += 1) {
      const next = new Uint8Array(poly.length + 1);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j += 1) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function reedSolomon(data, ecCount) {
    const gen = buildGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i += 1) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j += 1) rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function selectSpec(len) {
    for (const s of VERSION_SPECS) {
      const totalData = s.g1 * s.d1 + s.g2 * s.d2;
      const countBits = s.version <= 9 ? 8 : 16;
      const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
      if (len <= maxBytes) return s;
    }
    throw new Error('QR payload too long');
  }

  function encodeBytes(bytes, spec) {
    const totalData = spec.g1 * spec.d1 + spec.g2 * spec.d2;
    const bits = [];
    const push = (val, n) => {
      for (let i = n - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, spec.version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i += 1) push(bytes[i], 8);
    push(0, Math.min(4, totalData * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const out = new Uint8Array(totalData);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let k = 0; k < 8; k += 1) b = (b << 1) | bits[i + k];
      out[idx++] = b;
    }
    const pad = [0xec, 0x11];
    for (let p = 0; idx < totalData; p += 1) out[idx++] = pad[p % 2];
    return out;
  }

  function interleave(data, spec) {
    const dBlocks = [];
    const eBlocks = [];
    let off = 0;
    for (let i = 0; i < spec.g1; i += 1) {
      const b = data.slice(off, off + spec.d1);
      off += spec.d1;
      dBlocks.push(b);
      eBlocks.push(reedSolomon(b, spec.ec));
    }
    for (let i = 0; i < spec.g2; i += 1) {
      const b = data.slice(off, off + spec.d2);
      off += spec.d2;
      dBlocks.push(b);
      eBlocks.push(reedSolomon(b, spec.ec));
    }
    const res = [];
    const maxD = Math.max(spec.d1, spec.d2);
    for (let i = 0; i < maxD; i += 1) {
      for (const b of dBlocks) if (i < b.length) res.push(b[i]);
    }
    for (let i = 0; i < spec.ec; i += 1) {
      for (const e of eBlocks) res.push(e[i]);
    }
    return new Uint8Array(res);
  }

  function maskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function generateMatrix(text) {
    const bytes = new TextEncoder().encode(text);
    const spec = selectSpec(bytes.length);
    const finalWords = interleave(encodeBytes(bytes, spec), spec);
    const size = spec.size;
    const modules = Array.from({ length: size }, () => Array(size).fill(false));
    const isFn = Array.from({ length: size }, () => Array(size).fill(false));

    const setFn = (r, c, dark) => {
      modules[r][c] = dark;
      isFn[r][c] = true;
    };

    const drawFinder = (row, col) => {
      for (let dy = -1; dy <= 7; dy += 1) {
        for (let dx = -1; dx <= 7; dx += 1) {
          const r = row + dy;
          const c = col + dx;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const border = dy === -1 || dy === 7 || dx === -1 || dx === 7;
          const outer = dy === 0 || dy === 6 || dx === 0 || dx === 6;
          const inner = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
          setFn(r, c, !border && (outer || inner));
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 0; i < spec.align.length; i += 1) {
      for (let j = 0; j < spec.align.length; j += 1) {
        const corner =
          (i === 0 && j === 0) ||
          (i === 0 && j === spec.align.length - 1) ||
          (i === spec.align.length - 1 && j === 0);
        if (corner) continue;
        const cr = spec.align[i];
        const cc = spec.align[j];
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            setFn(cr + dy, cc + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
          }
        }
      }
    }

    for (let i = 8; i < size - 8; i += 1) {
      if (!isFn[6][i]) setFn(6, i, i % 2 === 0);
      if (!isFn[i][6]) setFn(i, 6, i % 2 === 0);
    }

    const drawFormat = (grid, mask) => {
      const bits = FORMAT_INFO_L[mask];
      for (let i = 0; i <= 5; i += 1) {
        grid[8][i] = ((bits >>> (14 - i)) & 1) !== 0;
        isFn[8][i] = true;
      }
      grid[8][7] = ((bits >>> 8) & 1) !== 0; isFn[8][7] = true;
      grid[8][8] = ((bits >>> 7) & 1) !== 0; isFn[8][8] = true;
      grid[7][8] = ((bits >>> 6) & 1) !== 0; isFn[7][8] = true;
      for (let i = 9; i < 15; i += 1) {
        grid[14 - i][8] = ((bits >>> (14 - i)) & 1) !== 0;
        isFn[14 - i][8] = true;
      }
      for (let i = 0; i < 8; i += 1) {
        grid[8][size - 1 - i] = ((bits >>> i) & 1) !== 0;
        isFn[8][size - 1 - i] = true;
      }
      for (let i = 8; i < 15; i += 1) {
        grid[size - 15 + i][8] = ((bits >>> i) & 1) !== 0;
        isFn[size - 15 + i][8] = true;
      }
      grid[size - 8][8] = true;
      isFn[size - 8][8] = true;
    };

    drawFormat(modules, 0);
    if (spec.vBits !== undefined) {
      for (let i = 0; i < 18; i += 1) {
        const bit = ((spec.vBits >>> i) & 1) !== 0;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFn(a, b, bit);
        setFn(b, a, bit);
      }
    }

    let bitIdx = 0;
    const totalBits = finalWords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert += 1) {
        const up = ((right + 1) & 2) === 0;
        const r = up ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j += 1) {
          const c = right - j;
          if (!isFn[r][c]) {
            const dark = bitIdx < totalBits
              ? ((finalWords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0
              : false;
            modules[r][c] = dark;
            bitIdx += 1;
          }
        }
      }
    }

    let bestScore = Infinity;
    let bestGrid = modules;
    for (let mask = 0; mask < 8; mask += 1) {
      const cand = modules.map((row, r) =>
        row.map((v, c) => (isFn[r][c] ? v : v !== maskBit(mask, r, c)))
      );
      drawFormat(cand, mask);
      let dark = 0;
      let pen = 0;
      for (let r = 0; r < size; r += 1) {
        let rr = 1;
        let rc = 1;
        for (let c = 0; c < size; c += 1) {
          if (cand[r][c]) dark += 1;
          if (c > 0) {
            if (cand[r][c] === cand[r][c - 1]) {
              rr += 1;
              if (rr === 5) pen += 3;
              else if (rr > 5) pen += 1;
            } else rr = 1;
            if (cand[c][r] === cand[c - 1][r]) {
              rc += 1;
              if (rc === 5) pen += 3;
              else if (rc > 5) pen += 1;
            } else rc = 1;
          }
          if (
            r < size - 1 &&
            c < size - 1 &&
            cand[r][c] === cand[r][c + 1] &&
            cand[r][c] === cand[r + 1][c] &&
            cand[r][c] === cand[r + 1][c + 1]
          ) {
            pen += 3;
          }
        }
      }
      pen += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
      if (pen < bestScore) {
        bestScore = pen;
        bestGrid = cand;
      }
    }

    return { size, modules: bestGrid };
  }

  /**
   * Renders a scannable SVG QR Code directly into a target DOM container.
   */
  window.renderLocalQrCode = function renderLocalQrCode(container, text, pixelSize = 188) {
    while (container.firstChild) container.removeChild(container.firstChild);
    const { size, modules } = generateMatrix(text);
    const quiet = 4;
    const total = size + quiet * 2;
    const ns = 'http://www.w3.org/2000/svg';

    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
    svg.setAttribute('width', String(pixelSize));
    svg.setAttribute('height', String(pixelSize));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR code for iPhone setup');
    svg.style.display = 'block';
    svg.style.shapeRendering = 'crispEdges';

    const bg = document.createElementNS(ns, 'rect');
    bg.setAttribute('width', String(total));
    bg.setAttribute('height', String(total));
    bg.setAttribute('fill', '#FFFFFF');
    svg.appendChild(bg);

    const pathParts = [];
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (modules[r][c]) {
          pathParts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
        }
      }
    }

    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', pathParts.join(''));
    path.setAttribute('fill', '#0F172A');
    svg.appendChild(path);

    container.appendChild(svg);
  };
})();
