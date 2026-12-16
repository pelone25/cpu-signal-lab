/*
 * Vista "Schema" dell'UltraSPARC T1: scheda del server con il chip a sinistra
 * (8 core, crossbar, 4 banchi L2 con i loro controller DRAM, FPU, I/O) e, fuori dal
 * chip, le 4 coppie di DIMM DDR2 e il J-Bus verso le periferiche.
 * I nomi dei segmenti coincidono con quelli dei bus del die (pcx_c0, cpx_b2, ...):
 * lo stesso pacchetto si vede nelle due viste.
 */
window.CPU_LAYOUTS = window.CPU_LAYOUTS || {};
(function () {
  const blocks = [], segs = {};
  // ---- colonne laterali: controller DRAM + banchi L2
  for (const b of [0, 1, 2, 3]) {
    const x = b < 2 ? 35 : 875, north = !(b & 1);
    blocks.push({ id: 'DRAM' + b, x, y: north ? 40 : 590, w: 150, h: 34, label: `Controller DRAM ${b}`, sub: '', cat: 'io', painter: 'dramctl', n: b, info: 'DRAMCTL' });
    blocks.push({ id: 'L2_' + b, x, y: north ? 82 : 342, w: 150, h: 240, label: `L2 · banco ${b}`, sub: '768 KB · 12 vie · linea 64 B', cat: 'mem', painter: 'l2', n: b, info: 'L2BANK' });
  }
  // ---- core
  for (let n = 0; n < 8; n++) {
    const top = n < 4, i = n % 4;
    blocks.push({ id: 'CORE' + n, x: 200 + i * 170, y: top ? 40 : 425, w: 160, h: 195, label: `SPARC core ${n}`, sub: '4 thread · 6 stadi · L1 16+8 KB', cat: 'exec', painter: 'core', n, info: 'CORE' });
  }
  // ---- banda centrale
  blocks.push({ id: 'PCX', x: 200, y: 245, w: 560, h: 52, label: 'Crossbar PCX · core → L2 / FPU / IOB', sub: 'pacchetti da 124 bit · 3 stadi', cat: 'xbar', painter: 'xbar', dir: 'pcx' });
  blocks.push({ id: 'CPX', x: 200, y: 303, w: 560, h: 52, label: 'Crossbar CPX · L2 / FPU / IOB → core', sub: 'pacchetti da 145 bit · 3 stadi', cat: 'xbar', painter: 'xbar', dir: 'cpx' });
  blocks.push({ id: 'FPU', x: 770, y: 245, w: 95, h: 110, label: 'FPU', sub: 'UNA per 32 thread', cat: 'fpu', painter: 'fpu', info: 'FPU_T1' });
  blocks.push({ id: 'IOB', x: 200, y: 361, w: 180, h: 54, label: 'I/O bridge', sub: 'interrupt · PIO', cat: 'io', painter: 'io' });
  blocks.push({ id: 'JBI', x: 390, y: 361, w: 180, h: 54, label: 'J-Bus interface', sub: '128 bit · 200 MHz', cat: 'io', painter: 'io' });
  blocks.push({ id: 'CTU', x: 580, y: 361, w: 180, h: 54, label: 'CTU · PLL · clock', sub: '', cat: 'clock', painter: 'ctu' });
  blocks.push({ id: 'EFC', x: 770, y: 361, w: 95, h: 54, label: 'eFuse', sub: 'core abilitati', cat: 'clock' });
  // ---- fuori dal chip
  blocks.push({ id: 'DIMM0', x: 1090, y: 45, w: 235, h: 100, label: 'DIMM DDR2 · canale 0', sub: '2 moduli · 128 bit + ECC', cat: 'mem', painter: 'dimm', n: 0, info: 'DIMM' });
  blocks.push({ id: 'DIMM2', x: 1345, y: 45, w: 235, h: 100, label: 'DIMM DDR2 · canale 2', sub: '2 moduli · 128 bit + ECC', cat: 'mem', painter: 'dimm', n: 2, info: 'DIMM' });
  blocks.push({ id: 'DIMM1', x: 1090, y: 520, w: 235, h: 100, label: 'DIMM DDR2 · canale 1', sub: '2 moduli · 128 bit + ECC', cat: 'mem', painter: 'dimm', n: 1, info: 'DIMM' });
  blocks.push({ id: 'DIMM3', x: 1345, y: 520, w: 235, h: 100, label: 'DIMM DDR2 · canale 3', sub: '2 moduli · 128 bit + ECC', cat: 'mem', painter: 'dimm', n: 3, info: 'DIMM' });
  blocks.push({ id: 'JBUS', x: 1090, y: 250, w: 235, h: 90, label: 'Bridge J-Bus → PCI-E', sub: 'chip esterno', cat: 'io', painter: 'io' });
  blocks.push({ id: 'IODEV', x: 1345, y: 250, w: 235, h: 90, label: 'Periferiche', sub: 'rete · dischi · scheda video', cat: 'io', painter: 'io' });
  blocks.push({ id: 'INFO', x: 1090, y: 360, w: 490, h: 140, label: 'Chip', sub: '', cat: 'info', painter: 'info', info: 'INFO_T1' });
  blocks.push({ id: 'THREADS', x: 1090, y: 690, w: 490, h: 210, label: 'I 32 thread hardware', sub: 'stato in questo ciclo', cat: 'info', painter: 'threads', info: 'THREADS' });

  // ---- fili (stessi nomi dei bus del die)
  for (let n = 0; n < 8; n++) {
    const top = n < 4, i = n % 4, cx = 200 + i * 170 + 80, ex = 225 + n * 65;
    if (top) {
      segs['pcx_c' + n] = [[cx - 20, 235], [cx - 20, 239], [ex, 239], [ex, 250]];
      segs['cpx_c' + n] = [[ex + 22, 310], [ex + 22, 242], [cx + 20, 242], [cx + 20, 235]];
    } else {
      segs['pcx_c' + n] = [[cx - 20, 425], [cx - 20, 421], [ex, 421], [ex, 292]];
      segs['cpx_c' + n] = [[ex + 22, 350], [ex + 22, 418], [cx + 20, 418], [cx + 20, 425]];
    }
  }
  segs.pcx_b0 = [[200, 255], [192, 255], [192, 200], [185, 200]];
  segs.cpx_b0 = [[185, 215], [195, 215], [195, 320], [200, 320]];
  segs.pcx_b1 = [[200, 265], [189, 265], [189, 460], [185, 460]];
  segs.cpx_b1 = [[185, 475], [196, 475], [196, 335], [200, 335]];
  segs.pcx_b2 = [[700, 245], [700, 240], [870, 240], [870, 200], [875, 200]];
  segs.cpx_b2 = [[875, 215], [867, 215], [867, 357], [745, 357], [745, 355]];
  segs.pcx_b3 = [[760, 280], [766, 280], [766, 420], [872, 420], [872, 460], [875, 460]];
  segs.cpx_b3 = [[875, 475], [870, 475], [870, 359], [752, 359], [752, 355]];
  for (const b of [0, 1, 2, 3]) {
    const x = b < 2 ? 35 : 875, north = !(b & 1);
    const yc = north ? 74 : 590, yl = north ? 82 : 582;
    segs['dram_b' + b] = [[x + 55, yc], [x + 55, yl]];
    segs['wb_b' + b] = [[x + 95, yl], [x + 95, yc]];
    segs['scd_b' + b] = [[x + 140, north ? 150 : 520], [x + 140, north ? 250 : 420]];
  }
  segs.ddr0 = [[110, 40], [110, 26], [1207, 26], [1207, 45]];
  segs.ddr2 = [[950, 40], [950, 31], [1462, 31], [1462, 45]];
  segs.ddr1 = [[110, 624], [110, 634], [1207, 634], [1207, 620]];
  segs.ddr3 = [[950, 624], [950, 629], [1462, 629], [1462, 620]];
  segs.pcx_fpu = [[760, 270], [770, 270]];
  segs.cpx_fpu = [[770, 325], [760, 325]];
  segs.pcx_iob = [[290, 297], [290, 361]];
  segs.cpx_iob = [[330, 361], [330, 355]];
  segs.iob_jbi = [[380, 388], [390, 388]];
  segs.jbus = [[570, 400], [575, 400], [575, 418], [1050, 418], [1050, 295], [1090, 295]];
  segs.jbi_l2 = [[390, 410], [185, 410]];
  segs.io_dev = [[1325, 295], [1345, 295]];

  window.CPU_LAYOUTS.t1_2005 = {
    width: 1600, height: 920,
    umPerPx: 19,
    offchipRe: /^(ddr|jbus|io_)/,
    clockId: 'CTU',
    die: { x: 20, y: 20, w: 1020, h: 620, label: 'DIE · 90 nm · 279 M transistor · 378 mm² · 8 core × 4 thread' },
    core: { x: 200, y: 40, w: 670, h: 580 },
    cards: [],
    scope: { x: 20, y: 690, w: 1040, h: 210 },
    scopeRows: [
      ['CLK', '#ffbe0b', null],
      ['istruzioni emesse (su 8)', '#fb8500', (x) => x.iss / 8],
      ['pacchetti PCX', '#ff70a6', (x) => x.pcx / 4],
      ['miss L1D scoperti', '#ff4d6d', (x) => x.miss],
      ['FPU occupata', '#f15bb5', (x) => x.fpu],
      ['thread pronti (su 32)', '#2dc653', (x) => x.run / 32],
      ['thread in attesa', '#3a86ff', (x) => x.wait / 32],
    ],
    blocks, segs,
    labels: [
      { x: 600, y: 23, text: 'DDR2 · 4 canali · 128 bit + 16 ECC ciascuno', align: 'center' },
      { x: 820, y: 413, text: 'J-Bus', align: 'left' },
    ],
  };
})();
