/*
 * QR code 產生器：byte 模式、容錯等級 M、版本 1–10（最多 213 個位元組，放房間連結綽綽有餘）。
 * 依 ISO/IEC 18004 自行撰寫，沒有使用外部程式碼。SPDX-License-Identifier: MIT
 */
(function (root) {
  "use strict";

  // 每個版本（容錯 M）：[每塊的容錯碼數, 第一組塊數, 第一組每塊資料數, 第二組塊數]；第二組每塊多一個資料碼。
  const BLOCKS = [
    null,
    [10, 1, 16, 0], [16, 1, 28, 0], [26, 1, 44, 0], [18, 2, 32, 0], [24, 2, 43, 0],
    [16, 4, 27, 0], [18, 4, 31, 0], [22, 2, 38, 2], [22, 3, 36, 2], [26, 4, 43, 1],
  ];
  const ALIGNMENT = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const LEVEL_M = 0;

  const dataLength = ([, count, size, extra]) => count * size + extra * (size + 1);

  // ---- 里德-所羅門容錯碼（GF(256)，多項式 0x11D）----

  const EXP = [];
  const LOG = [];
  for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = x & 128 ? (x << 1) ^ 0x11d : x << 1;
  }
  const multiply = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

  function errorCodes(data, count) {
    let generator = [1];
    for (let i = 0; i < count; i++) {
      const next = generator.concat(0);
      generator.forEach((value, j) => (next[j + 1] ^= multiply(value, EXP[i])));
      generator = next;
    }
    const rest = data.concat(new Array(count).fill(0));
    for (let i = 0; i < data.length; i++) {
      const factor = rest[i];
      if (factor) generator.forEach((value, j) => (rest[i + j] ^= multiply(value, factor)));
    }
    return rest.slice(data.length);
  }

  // ---- 文字 → 碼字 ----

  function dataCodewords(bytes, version, capacity) {
    const bits = [];
    const push = (value, length) => {
      for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
    };
    push(4, 4); // byte 模式
    push(bytes.length, version < 10 ? 8 : 16);
    bytes.forEach((byte) => push(byte, 8));
    push(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
    for (let i = 0; words.length < capacity; i++) words.push(i % 2 ? 0x11 : 0xec);
    return words;
  }

  function interleave(words, [errorCount, count, size, extra]) {
    const blocks = [];
    for (let i = 0, start = 0; i < count + extra; i++) {
      const length = i < count ? size : size + 1;
      blocks.push(words.slice(start, start + length));
      start += length;
    }
    const errors = blocks.map((block) => errorCodes(block, errorCount));
    const result = [];
    for (let i = 0; i <= size; i++) blocks.forEach((block) => i < block.length && result.push(block[i]));
    for (let i = 0; i < errorCount; i++) errors.forEach((block) => result.push(block[i]));
    return result;
  }

  // ---- 畫格子 ----

  const MASKS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  // BCH 餘數，用於格式與版本資訊。
  function bch(value, polynomial, length) {
    const degree = Math.floor(Math.log2(polynomial));
    let rest = value << degree;
    for (let i = length - 1; i >= 0; i--) if ((rest >> (i + degree)) & 1) rest ^= polynomial << i;
    return (value << degree) | rest;
  }

  function drawFixed(grid, version) {
    const size = grid.length;
    const square = (row, col, radius, isDark) => {
      for (let r = -radius; r <= radius; r++) {
        for (let c = -radius; c <= radius; c++) {
          if (grid[row + r] && grid[row + r][col + c] !== undefined) {
            grid[row + r][col + c] = isDark(Math.max(Math.abs(r), Math.abs(c)));
          }
        }
      }
    };
    for (let i = 0; i < size; i++) grid[6][i] = grid[i][6] = i % 2 === 0;
    for (const [row, col] of [[3, 3], [3, size - 4], [size - 4, 3]]) square(row, col, 4, (d) => d !== 2 && d !== 4);
    const centers = ALIGNMENT[version];
    const last = centers.length - 1;
    centers.forEach((row, i) => centers.forEach((col, j) => {
      const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!onFinder) square(row, col, 2, (d) => d !== 1);
    }));
    if (version >= 7) {
      const info = bch(version, 0x1f25, 6);
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        grid[a][b] = grid[b][a] = Boolean((info >> i) & 1);
      }
    }
  }

  function drawFormat(grid, mask) {
    const size = grid.length;
    const bits = bch((LEVEL_M << 3) | mask, 0x537, 5) ^ 0x5412;
    const bit = (i) => Boolean((bits >> i) & 1);
    for (let i = 0; i < 15; i++) {
      if (i < 6) grid[i][8] = bit(i);
      else if (i < 8) grid[i + 1][8] = bit(i);
      else if (i === 8) grid[8][7] = bit(i);
      else grid[8][14 - i] = bit(i);
      if (i < 8) grid[8][size - 1 - i] = bit(i);
      else grid[size - 15 + i][8] = bit(i);
    }
    grid[size - 8][8] = true;
  }

  function fillData(grid, words, isMasked) {
    const size = grid.length;
    let index = 0;
    for (let right = size - 1; right > 0; right -= 2) {
      if (right === 6) right--; // 跳過直的定位線
      const upward = ((size - 1 - (right > 6 ? right : right + 1)) / 2) % 2 === 0;
      for (let step = 0; step < size; step++) {
        const row = upward ? size - 1 - step : step;
        for (const col of [right, right - 1]) {
          if (grid[row][col] !== null) continue;
          const dark = index < words.length * 8 && (words[index >> 3] >> (7 - (index & 7))) & 1;
          grid[row][col] = Boolean(dark) !== isMasked(row, col);
          index++;
        }
      }
    }
  }

  // 分數越低，越不容易被掃描器誤判。
  function penalty(grid) {
    const size = grid.length;
    let score = 0;
    let dark = 0;
    for (const line of grid.concat(grid.map((_, c) => grid.map((row) => row[c])))) {
      let text = "";
      for (const cell of line) text += cell ? "1" : "0";
      for (const run of text.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
      for (let i = 0; i + 11 <= size; i++) {
        const part = text.slice(i, i + 11);
        if (part === "10111010000" || part === "00001011101") score += 40;
      }
    }
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) dark++;
        if (r && c && grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3;
      }
    }
    return score + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  }

  // 回傳方陣（true 為黑格），不含四周留白。太長時拋出 RangeError。
  function encode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    const version = BLOCKS.findIndex((blocks, v) => blocks && bytes.length + (v < 10 ? 2 : 3) <= dataLength(blocks));
    if (version === -1) throw new RangeError("qr: text too long");
    const blocks = BLOCKS[version];
    const words = interleave(dataCodewords(bytes, version, dataLength(blocks)), blocks);
    const size = version * 4 + 17;

    let best = null;
    MASKS.forEach((isMasked, mask) => {
      const grid = Array.from({ length: size }, () => new Array(size).fill(null));
      drawFixed(grid, version);
      drawFormat(grid, mask);
      fillData(grid, words, isMasked);
      const score = penalty(grid);
      if (!best || score < best.score) best = { grid, score };
    });
    return best.grid;
  }

  // 畫成 SVG。固定白底黑格並留 4 格空白，深色模式也掃得到。
  function toSvg(text) {
    const QUIET = 4;
    const grid = encode(text);
    const NS = "http://www.w3.org/2000/svg";
    const size = grid.length + QUIET * 2;
    const svg = root.document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
    svg.setAttribute("shape-rendering", "crispEdges");
    const add = (d, fill) => {
      const path = root.document.createElementNS(NS, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", fill);
      svg.append(path);
    };
    let dark = "";
    grid.forEach((row, r) => row.forEach((cell, c) => {
      if (cell) dark += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
    }));
    add(`M0 0h${size}v${size}H0z`, "#fff");
    add(dark, "#000");
    return svg;
  }

  const qr = { encode, toSvg };
  root.QQ = root.QQ || {};
  root.QQ.qr = qr;
  if (typeof module !== "undefined" && module.exports) module.exports = qr;
})(typeof window !== "undefined" ? window : globalThis);
