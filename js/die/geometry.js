/*
 * Geometria del layout a livello di maschera (coordinate in µm, y verso il basso).
 * Strati, nell'ordine in cui sono fabbricati:
 *   nwell (pozzo N), pdiff / ndiff (diffusioni = sorgente/drain dei transistor),
 *   poly (polisilicio = gate), cont (contatti), m1, via1, m2, m3 (metalli).
 * Un transistor esiste dove il polisilicio attraversa una diffusione:
 *   poly su pdiff → PMOS, poly su ndiff → NMOS.
 * Dimensioni tipiche del nodo 180 nm: gate 0.18 µm, passo dei gate 0.64 µm,
 * altezza standard cell 5 µm, cella SRAM 6T ≈ 2.6 × 2.15 µm (≈ 5.6 µm²).
 */
(function (global) {
  'use strict';

  const LAYERS = ['nwell', 'pdiff', 'ndiff', 'poly', 'cont', 'm1', 'via1', 'm2', 'm3'];
  const STYLE = {
    nwell: 'rgba(210,190,90,0.10)',
    pdiff: '#c9a227',
    ndiff: '#2fb36b',
    poly: '#e0413c',
    cont: '#f2f2f2',
    m1: 'rgba(70,125,255,0.55)',
    via1: '#ffffff',
    m2: 'rgba(205,85,225,0.45)',
    m3: 'rgba(0,200,225,0.35)',
  };
  const LAYER_NAMES = {
    nwell: 'Pozzo N (N-well)', pdiff: 'Diffusione P+ (PMOS)', ndiff: 'Diffusione N+ (NMOS)', poly: 'Polisilicio (gate)',
    cont: 'Contatti', m1: 'Metal 1', via1: 'Via', m2: 'Metal 2', m3: 'Metal 3',
  };

  function hash(a, b = 0, c = 0) {
    let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  // Raccoglie rettangoli per strato e li disegna con un solo fill per strato.
  class Batch {
    constructor() { this.p = {}; for (const l of LAYERS) this.p[l] = new Path2D(); this.n = 0; }
    r(l, x, y, w, h) { this.p[l].rect(x, y, w, h); this.n++; }
    draw(ctx, vis) {
      for (const l of LAYERS) {
        if (vis && vis[l] === false) continue;
        ctx.fillStyle = STYLE[l];
        ctx.fill(this.p[l]);
      }
    }
  }

  // ---------------- standard cell CMOS ----------------
  const ROW_H = 5.0, GP = 0.64; // altezza riga, passo dei gate
  const CELLS = [
    // nome, n. gate, peso, descrizione
    ['INV', 1, 10, 'invertitore: 1 PMOS + 1 NMOS'],
    ['BUF', 2, 5, 'buffer: due invertitori'],
    ['NAND2', 2, 12, 'NAND a 2 ingressi: 2 PMOS in parallelo, 2 NMOS in serie'],
    ['NOR2', 2, 8, 'NOR a 2 ingressi: 2 PMOS in serie, 2 NMOS in parallelo'],
    ['NAND3', 3, 5, 'NAND a 3 ingressi'],
    ['AOI21', 3, 6, 'AND-OR-INVERT'],
    ['OAI22', 4, 4, 'OR-AND-INVERT'],
    ['XOR2', 4, 4, 'XOR: cuore dei sommatori'],
    ['MUX2', 5, 5, 'multiplexer 2:1'],
    ['DFF', 10, 6, 'flip-flop: memorizza 1 bit a ogni fronte di clock'],
    ['FILL', 0, 4, 'cella di riempimento (solo alimentazione)'],
  ].map(([name, g, wgt, desc]) => ({ name, g, wgt, desc, w: g ? GP * (g + 1) : GP }));
  const CELL_W_TOT = CELLS.reduce((a, c) => a + c.wgt, 0);
  const CHUNK = 40; // µm: le celle sono generate a pezzi indipendenti per accesso casuale veloce

  const chunkCache = new Map();
  function chunkCells(seed, chunkIdx) {
    const key = seed + ':' + chunkIdx;
    let c = chunkCache.get(key);
    if (c) return c;
    c = [];
    let x = 0, k = 0;
    while (x < CHUNK - 0.01) {
      let r = hash(seed, chunkIdx, k++) * CELL_W_TOT, t = CELLS[0];
      for (const cc of CELLS) { if (r < cc.wgt) { t = cc; break; } r -= cc.wgt; }
      if (x + t.w > CHUNK) t = CELLS[CELLS.length - 1];
      if (x + t.w > CHUNK + 0.01) break;
      c.push({ t, x });
      x += t.w;
    }
    if (chunkCache.size > 60000) chunkCache.clear();
    chunkCache.set(key, c);
    return c;
  }

  // Binari di alimentazione e pozzo N di una riga (in comune tra le celle).
  function rowBase(B, x0, x1, yr, flip, full) {
    const Y = (v, h) => (flip ? yr + ROW_H - v - h : yr + v);
    B.r('nwell', x0, Y(-0.2, 2.7), x1 - x0, 2.7);
    B.r('m1', x0, Y(0, 0.5), x1 - x0, 0.5);         // VDD
    B.r('m1', x0, Y(4.5, 0.5), x1 - x0, 0.5);       // GND
  }

  // Disegna una cella; restituisce i gate (per l'animazione di commutazione).
  function stdCell(B, t, cx, yr, flip, full, gates) {
    const g = t.g;
    if (!g) return;
    const Y = (v, h) => (flip ? yr + ROW_H - v - h : yr + v);
    const w = t.w;
    B.r('pdiff', cx + 0.15, Y(0.9, 1.1), w - 0.3, 1.1);
    B.r('ndiff', cx + 0.15, Y(3.0, 0.9), w - 0.3, 0.9);
    for (let i = 0; i < g; i++) {
      const gx = cx + 0.55 + GP * i;
      B.r('poly', gx, Y(0.7, 3.6), 0.18, 3.6);
      if (gates) gates.push(gx, Y(0.7, 3.6));
      if (full) {
        B.r('poly', gx - 0.11, Y(2.3, 0.4), 0.4, 0.4);
        B.r('cont', gx - 0.02, Y(2.39, 0.22), 0.22, 0.22);
        B.r('m1', gx - 0.1, Y(2.27, 0.46), 0.38, 0.46);
      }
    }
    if (!full) return;
    for (let k = 0; k <= g; k++) {
      const x = cx + GP * k + 0.21;
      B.r('cont', x, Y(1.34, 0.22), 0.22, 0.22);
      B.r('cont', x, Y(3.34, 0.22), 0.22, 0.22);
      if (k % 2 === 0) {                     // sorgenti: verso le alimentazioni
        B.r('m1', x - 0.03, Y(0.3, 1.32), 0.28, 1.32);
        B.r('m1', x - 0.03, Y(3.3, 1.4), 0.28, 1.4);
      } else {                               // drain: uscita, collega PMOS e NMOS
        B.r('m1', x - 0.03, Y(1.3, 0.3), 0.28, 0.3);
        B.r('m1', x - 0.03, Y(3.3, 0.3), 0.28, 0.3);
        B.r('m1', x + 0.25, Y(1.3, 2.3), 0.12, 2.3);
      }
    }
  }

  // ---------------- celle di memoria ----------------
  // SRAM 6T: 2 invertitori incrociati (4 transistor) + 2 transistor di accesso sulla wordline.
  const SRAM = { w: 2.6, h: 2.15, name: 'cella SRAM 6T', desc: '6 transistor: 2 invertitori incrociati tengono 1 bit; 2 transistor di accesso lo collegano alle bitline quando la wordline (poly orizzontale in basso) si accende.' };
  function sramCell(B, x, y, mx, my, full) {
    const W = SRAM.w, H = SRAM.h;
    const R = (l, u, v, w, h) => B.r(l, mx ? x + W - u - w : x + u, my ? y + H - v - h : y + v, w, h);
    R('nwell', 0.85, 0, 0.9, H);
    R('ndiff', 0.2, 0, 0.45, H);
    R('ndiff', 1.95, 0, 0.45, H);
    R('pdiff', 1.0, 0.25, 0.25, 1.0);
    R('pdiff', 1.35, 0.9, 0.25, 1.0);
    R('poly', 0, 1.85, W, 0.18);       // wordline → transistor di accesso
    R('poly', 0.1, 0.55, 1.25, 0.18);  // gate invertitore A
    R('poly', 1.25, 1.3, 1.25, 0.18);  // gate invertitore B
    if (!full) return;
    R('cont', 0.31, 0.12, 0.22, 0.22); R('cont', 0.31, 1.05, 0.22, 0.22);
    R('cont', 2.06, 0.85, 0.22, 0.22); R('cont', 2.06, 1.98, 0.22, 0.17);
    R('cont', 1.01, 0.32, 0.22, 0.22); R('cont', 1.37, 1.6, 0.22, 0.22);
    R('m1', 0.3, 1.02, 1.05, 0.28); R('m1', 1.3, 0.83, 1.0, 0.28);
    R('m2', 0.28, 0, 0.3, H); R('m2', 2.02, 0, 0.3, H); // bitline BL e /BL
    R('via1', 0.32, 2.0, 0.2, 0.15); R('via1', 2.06, 2.0, 0.2, 0.15);
  }
  // Cella multiporta (register file / CAM): più wordline e più bitline per leggere/scrivere/confrontare in parallelo.
  const CAM = { w: 3.6, h: 3.2, name: 'cella multiporta', desc: 'Cella di memoria con più porte: diverse wordline e bitline permettono più letture/scritture (o confronti, nella CAM) nello stesso ciclo. È grande il doppio di una SRAM 6T.' };
  function camCell(B, x, y, mx, my, full) {
    const W = CAM.w, H = CAM.h;
    const R = (l, u, v, w, h) => B.r(l, mx ? x + W - u - w : x + u, my ? y + H - v - h : y + v, w, h);
    R('nwell', 1.2, 0, 1.2, 2.2);
    R('ndiff', 0.2, 0, 0.5, H); R('ndiff', 2.9, 0, 0.5, H);
    R('pdiff', 1.35, 0.25, 0.3, 1.5); R('pdiff', 1.95, 0.5, 0.3, 1.5);
    R('ndiff', 1.2, 2.45, 1.2, 0.4);
    R('poly', 0, 2.3, W, 0.18); R('poly', 0, 2.95, W, 0.18);
    R('poly', 0.1, 0.6, 1.7, 0.18); R('poly', 1.8, 1.5, 1.7, 0.18);
    R('poly', 1.6, 2.3, 0.18, 0.85);
    if (!full) return;
    for (const [u, v] of [[0.34, 0.15], [0.34, 1.2], [3.04, 0.9], [3.04, 2.6], [1.39, 0.4], [1.99, 1.8], [1.4, 2.55], [2.1, 2.55]]) R('cont', u, v, 0.22, 0.22);
    R('m1', 0.3, 1.2, 1.5, 0.28); R('m1', 1.9, 0.9, 1.4, 0.28);
    for (const u of [0.3, 0.9, 2.5, 3.1]) R('m2', u, 0, 0.28, H);
  }
  // ROM NOR: c'è un transistor solo dove il bit vale 1 (scritto con la maschera).
  const ROM = { w: 1.6, h: 1.6, name: 'cella ROM', desc: 'ROM a NOR: il bit è "scritto" in fabbrica dalla presenza o assenza del transistor sotto la wordline.' };
  function romCell(B, x, y, bit, full) {
    B.r('poly', x, y + 0.7, ROM.w, 0.2);
    B.r('m1', x + 0.6, y, 0.4, ROM.h);
    if (bit) {
      B.r('ndiff', x + 0.45, y + 0.35, 0.7, 0.9);
      if (full) B.r('cont', x + 0.69, y + 0.42, 0.22, 0.22);
    }
  }

  global.DieGeo = {
    LAYERS, STYLE, LAYER_NAMES, hash, Batch,
    ROW_H, GP, CELLS, CHUNK, chunkCells, rowBase, stdCell,
    SRAM, sramCell, CAM, camCell, ROM, romCell,
  };
})(window);
