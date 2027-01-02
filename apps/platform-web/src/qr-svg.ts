/**
 * Deterministic ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction Level M, Versions 1-10).
 * Zero runtime dependencies; supports up to 213 UTF-8 bytes (signed ID payloads & kiosk pairing URLs).
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ rem[0]!;
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1]! ^ gfMul(gen[j + 1]!, factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount]!, factor);
  }
  return rem;
}

interface VersionSpec {
  readonly version: number;
  readonly totalDataCodewords: number;
  readonly ecPerBlock: number;
  readonly blocksGroup1: number;
  readonly dataPerBlock1: number;
  readonly blocksGroup2: number;
  readonly dataPerBlock2: number;
  readonly alignment: readonly number[];
}

// ISO/IEC 18004 Table 9 for Error Correction Level M, Versions 1..10.
const VERSION_SPECS_M: readonly VersionSpec[] = [
  { version: 1, totalDataCodewords: 16, ecPerBlock: 10, blocksGroup1: 1, dataPerBlock1: 16, blocksGroup2: 0, dataPerBlock2: 0, alignment: [] },
  { version: 2, totalDataCodewords: 28, ecPerBlock: 16, blocksGroup1: 1, dataPerBlock1: 28, blocksGroup2: 0, dataPerBlock2: 0, alignment: [6, 18] },
  { version: 3, totalDataCodewords: 44, ecPerBlock: 26, blocksGroup1: 1, dataPerBlock1: 44, blocksGroup2: 0, dataPerBlock2: 0, alignment: [6, 22] },
  { version: 4, totalDataCodewords: 64, ecPerBlock: 18, blocksGroup1: 2, dataPerBlock1: 32, blocksGroup2: 0, dataPerBlock2: 0, alignment: [6, 26] },
  { version: 5, totalDataCodewords: 86, ecPerBlock: 24, blocksGroup1: 2, dataPerBlock1: 43, blocksGroup2: 0, dataPerBlock2: 0, alignment: [6, 30] },
  { version: 6, totalDataCodewords: 108, ecPerBlock: 16, blocksGroup1: 4, dataPerBlock1: 27, blocksGroup2: 0, dataPerBlock2: 0, alignment: [6, 34] },
  { version: 7, totalDataCodewords: 124, ecPerBlock: 18, blocksGroup1: 4, dataPerBlock1: 31, blocksGroup2: 0, dataPerBlock2: 0, alignment: [6, 22, 38] },
  { version: 8, totalDataCodewords: 154, ecPerBlock: 22, blocksGroup1: 2, dataPerBlock1: 38, blocksGroup2: 2, dataPerBlock2: 39, alignment: [6, 24, 42] },
  { version: 9, totalDataCodewords: 182, ecPerBlock: 22, blocksGroup1: 3, dataPerBlock1: 36, blocksGroup2: 2, dataPerBlock2: 37, alignment: [6, 26, 46] },
  { version: 10, totalDataCodewords: 216, ecPerBlock: 26, blocksGroup1: 4, dataPerBlock1: 43, blocksGroup2: 1, dataPerBlock2: 44, alignment: [6, 28, 50] },
];

// Precomputed 15-bit format info for ECC Level M (00) and masks 0..7.
const FORMAT_BITS_M: readonly number[] = [
  0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0,
];

// Precomputed 18-bit version info for versions 7..10.
const VERSION_BITS: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3,
};

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS_M) {
    const countBits = spec.version <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= spec.totalDataCodewords * 8) {
      return spec;
    }
  }
  throw new Error('QR payload exceeds supported length (213 bytes).');
}

function encodeCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.totalDataCodewords * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.totalDataCodewords);
  for (let i = 0; i < bits.length / 8; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | bits[i * 8 + b]!;
    }
    data[i] = byte;
  }

  let padIndex = bits.length / 8;
  const pads = [0xec, 0x11];
  let p = 0;
  while (padIndex < spec.totalDataCodewords) {
    data[padIndex] = pads[p & 1]!;
    padIndex += 1;
    p += 1;
  }

  // Split into RS blocks & interleave
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.blocksGroup1; i += 1) {
    const slice = data.subarray(offset, offset + spec.dataPerBlock1);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    offset += spec.dataPerBlock1;
  }
  for (let i = 0; i < spec.blocksGroup2; i += 1) {
    const slice = data.subarray(offset, offset + spec.dataPerBlock2);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    offset += spec.dataPerBlock2;
  }

  const totalBlocks = dataBlocks.length;
  const totalBytes = spec.totalDataCodewords + totalBlocks * spec.ecPerBlock;
  const out = new Uint8Array(totalBytes);
  let outIdx = 0;
  const maxDataLen = Math.max(spec.dataPerBlock1, spec.dataPerBlock2);
  for (let col = 0; col < maxDataLen; col += 1) {
    for (let b = 0; b < totalBlocks; b += 1) {
      const blk = dataBlocks[b]!;
      if (col < blk.length) {
        out[outIdx] = blk[col]!;
        outIdx += 1;
      }
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col += 1) {
    for (let b = 0; b < totalBlocks; b += 1) {
      out[outIdx] = ecBlocks[b]![col]!;
      outIdx += 1;
    }
  }
  return out;
}

function maskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyFormatAndVersion(
  modules: Uint8Array,
  size: number,
  version: number,
  mask: number,
): void {
  const fmt = FORMAT_BITS_M[mask]!;
  for (let i = 0; i <= 5; i += 1) modules[8 * size + i] = (fmt >>> (14 - i)) & 1;
  modules[8 * size + 7] = (fmt >>> 8) & 1;
  modules[8 * size + 8] = (fmt >>> 7) & 1;
  modules[7 * size + 8] = (fmt >>> 6) & 1;
  for (let i = 9; i < 15; i += 1) modules[(14 - i) * size + 8] = (fmt >>> (14 - i)) & 1;

  for (let i = 0; i < 8; i += 1) modules[8 * size + (size - 1 - i)] = (fmt >>> i) & 1;
  for (let i = 8; i < 15; i += 1) modules[(size - 15 + i) * size + 8] = (fmt >>> i) & 1;
  modules[(size - 8) * size + 8] = 1; // Dark module

  if (version >= 7) {
    const vbits = VERSION_BITS[version]!;
    for (let i = 0; i < 18; i += 1) {
      const bit = (vbits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      modules[a * size + b] = bit;
      modules[b * size + a] = bit;
    }
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: runs of >= 5 same-colored modules in rows & cols
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r * size]!;
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      const val = modules[r * size + c]!;
      if (val === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[c]!;
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      const val = modules[r * size + c]!;
      if (val === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r * size + c]!;
      if (
        v === modules[r * size + c + 1]! &&
        v === modules[(r + 1) * size + c]! &&
        v === modules[(r + 1) * size + c + 1]!
      ) {
        score += 3;
      }
    }
  }
  return score;
}

export interface QrMatrix {
  readonly size: number;
  readonly version: number;
  readonly modules: Uint8Array;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const size = 17 + spec.version * 4;
  const isFunction = new Uint8Array(size * size);
  const base = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    isFunction[r * size + c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (isBorder || isCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Alignment patterns
  for (const ar of spec.alignment) {
    for (const ac of spec.alignment) {
      if (
        (ar <= 8 && ac <= 8) ||
        (ar <= 8 && ac >= size - 9) ||
        (ar >= size - 9 && ac <= 8)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(ar + dr, ac + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i += 1) {
    isFunction[8 * size + i] = 1;
    isFunction[i * size + 8] = 1;
  }
  for (let i = 0; i < 8; i += 1) {
    isFunction[8 * size + (size - 1 - i)] = 1;
    isFunction[(size - 1 - i) * size + 8] = 1;
  }
  setFn(size - 8, 8, true);

  // Reserve version info for version >= 7
  if (spec.version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      isFunction[a * size + b] = 1;
      isFunction[b * size + a] = 1;
    }
  }

  // Place data bits in zig-zag order
  const codewords = encodeCodewords(bytes, spec);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (isFunction[r * size + c] === 1) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        base[r * size + c] = bit;
      }
    }
  }

  // Evaluate 8 masks and pick the lowest penalty
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = base;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = new Uint8Array(base);
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (isFunction[r * size + c] === 0 && maskPredicate(mask, r, c)) {
          candidate[r * size + c] = candidate[r * size + c]! ^ 1;
        }
      }
    }
    applyFormatAndVersion(candidate, size, spec.version, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  void bestMask;
  return { size, version: spec.version, modules: bestModules };
}

/**
 * Generates a compact, high-contrast black-on-white SVG path for a QR code with quietZone >= 4 modules.
 */
export function buildQrSvgData(
  text: string,
  quietZone = 4,
): { readonly viewBox: string; readonly path: string; readonly size: number } {
  const qz = Math.max(4, quietZone);
  const { size, modules } = encodeQrMatrix(text);
  const total = size + qz * 2;
  const parts: string[] = [];
  for (let r = 0; r < size; r += 1) {
    let c = 0;
    while (c < size) {
      if (modules[r * size + c] === 1) {
        const start = c;
        while (c < size && modules[r * size + c] === 1) c += 1;
        const len = c - start;
        parts.push(`M${start + qz},${r + qz}h${len}v1h-${len}z`);
      } else {
        c += 1;
      }
    }
  }
  return {
    viewBox: `0 0 ${total} ${total}`,
    path: parts.join(''),
    size: total,
  };
}
