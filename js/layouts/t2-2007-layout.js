/*
 * Vista "Schema" dell'UltraSPARC T2: il chip a sinistra (8 core da 8 thread, crossbar,
 * 8 banchi L2, 4 controller di memoria, NCU, rete e PCI-Express sul chip) e, fuori dal chip,
 * gli 8 canali FB-DIMM, le due porte Ethernet 10 Gb e i dispositivi PCI-Express.
 * I nomi dei segmenti coincidono con quelli dei bus del die (pcx_c0, mcu_b3, ...):
 * lo stesso pacchetto si vede nelle due viste.
 */
window.CPU_LAYOUTS = window.CPU_LAYOUTS || {};
(function () {
  const blocks = [], segs = {};
  const CW = 240, CH = 170, TOPY = 40, BOTY = 450;
  const coreX = (i) => 30 + i * 250;
  const POS = { 0: [0, true], 1: [1, true], 4: [2, true], 5: [3, true], 2: [0, false], 3: [1, false], 6: [2, false], 7: [3, false] };
  for (let n = 0; n < 8; n++) {
    const [i, top] = POS[n];
    blocks.push({ id: 'CORE' + n, x: coreX(i), y: top ? TOPY : BOTY, w: CW, h: CH, label: `SPARC core ${n}`, sub: '8 thread in 2 gruppi · 2 pipeline intere · FGU', cat: 'exec', painter: 't2core', n, info: 'T2_CORE' });
  }
  // ---- fascia centrale
  const MY = 220, MH = 105;
  const bankXY = (b) => {
    const q = b & 3, left = b < 4;
    return [left ? (q & 1 ? 240 : 105) : (q & 1 ? 815 : 680), q < 2 ? MY : MY + MH + 10];
  };
  for (let b = 0; b < 8; b++) {
    const [x, y] = bankXY(b);
    blocks.push({ id: 'L2_' + b, x, y, w: 130, h: MH, label: `L2 · banco ${b}`, sub: '512 KB · 16 vie', cat: 'mem', painter: 't2l2', n: b, info: 'T2_L2BANK' });
  }
  for (let m = 0; m < 4; m++) {
    blocks.push({ id: 'MCU' + m, x: m < 2 ? 30 : 950, y: MY + (m & 1) * (MH + 10), w: 70, h: MH, label: `MCU ${m}`, sub: `banchi ${2 * m}-${2 * m + 1}`, cat: 'io', painter: 'mcu', n: m, info: 'T2_MCU' });
  }
  blocks.push({ id: 'NCU', x: 380, y: 220, w: 290, h: 30, label: 'NCU · I/O e interrupt', sub: '', cat: 'io', painter: 't2io' });
  blocks.push({ id: 'PCX', x: 380, y: 254, w: 290, h: 74, label: 'Crossbar PCX · core → L2 / NCU', sub: '130 bit · PQ PA PX1 PX2', cat: 'xbar', painter: 't2xbar', dir: 'pcx' });
  blocks.push({ id: 'CPX', x: 380, y: 332, w: 290, h: 72, label: 'Crossbar CPX · L2 / NCU → core', sub: '146 bit · CQ CA CX1 CX2', cat: 'xbar', painter: 't2xbar', dir: 'cpx' });
  blocks.push({ id: 'SII', x: 380, y: 408, w: 142, h: 32, label: 'SII · DMA → L2', sub: '', cat: 'io' });
  blocks.push({ id: 'SIO', x: 528, y: 408, w: 142, h: 32, label: 'SIO · L2 → DMA', sub: '', cat: 'io' });
  // ---- striscia I/O in fondo al chip
  blocks.push({ id: 'NIU', x: 30, y: 630, w: 330, h: 60, label: 'NIU · rete 2 × 10 Gb Ethernet', sub: 'MAC · classificatore · DMA ×16', cat: 'io', painter: 't2io' });
  blocks.push({ id: 'DMU', x: 370, y: 630, w: 150, h: 60, label: 'DMU', sub: 'DMA PCI-Express · IOMMU', cat: 'io', painter: 't2io' });
  blocks.push({ id: 'PEU', x: 530, y: 630, w: 150, h: 60, label: 'PEU · PCIe x8', sub: '2.5 Gb/s × 8 linee', cat: 'io', painter: 't2io' });
  blocks.push({ id: 'CCU', x: 690, y: 630, w: 170, h: 60, label: 'CCU · PLL · clock', sub: '', cat: 'clock', painter: 'ctu' });
  blocks.push({ id: 'TCU', x: 870, y: 630, w: 150, h: 60, label: 'TCU · eFuse · reset', sub: 'test, thread abilitati', cat: 'clock' });
  // ---- fuori dal chip
  for (let m = 0; m < 4; m++) {
    blocks.push({ id: 'DIMM' + m, x: 1090 + (m & 1) * 255, y: 45 + (m >> 1) * 105, w: 235, h: 95, label: `FB-DIMM · MCU ${m}`, sub: '2 canali · fino a 8 DIMM ciascuno', cat: 'mem', painter: 'dimm', n: m, info: 'T2_DIMM' });
  }
  blocks.push({ id: 'ETH', x: 1090, y: 255, w: 235, h: 75, label: 'Rete · 2 porte 10 Gb', sub: 'XAUI · fibra / rame', cat: 'io', painter: 't2io' });
  blocks.push({ id: 'IODEV', x: 1345, y: 255, w: 235, h: 75, label: 'Dispositivi PCI-Express', sub: 'dischi · scheda video · switch', cat: 'io', painter: 't2io' });
  blocks.push({ id: 'INFO', x: 1090, y: 340, w: 490, h: 125, label: 'Chip', sub: '', cat: 'info', painter: 't2info', info: 'INFO_T2' });
  blocks.push({ id: 'THREADS', x: 1090, y: 475, w: 490, h: 430, label: 'I 64 thread hardware', sub: 'stato in questo ciclo · 8 core × 2 gruppi × 4', cat: 'info', painter: 't2threads', info: 'T2_THREADS' });

  // ---- fili (stessi nomi dei bus del die)
  const entry = (n) => 395 + n * 34;
  for (let n = 0; n < 8; n++) {
    const [i, top] = POS[n], cx = coreX(i) + CW / 2, e = entry(n);
    if (top) {
      segs['pcx_c' + n] = [[cx - 25, 210], [cx - 25, 214 + n], [e, 214 + n], [e, 262]];
      segs['cpx_c' + n] = [[e + 14, 340], [e + 14, 216 + n], [cx + 25, 216 + n], [cx + 25, 210]];
    } else {
      segs['pcx_c' + n] = [[cx - 25, 450], [cx - 25, 446 - n], [e, 446 - n], [e, 320]];
      segs['cpx_c' + n] = [[e + 14, 396], [e + 14, 444 - n], [cx + 25, 444 - n], [cx + 25, 450]];
    }
  }
  for (let b = 0; b < 8; b++) {
    const [x, y] = bankXY(b), left = b < 4, q = b & 3;
    const xs = left ? 380 : 670, xb = left ? x + 130 : x, lx = left ? 374 - q * 3 : 676 + q * 3;
    const py = 268 + q * 14, cy = 346 + q * 14;
    segs['pcx_b' + b] = [[xs, py], [lx, py], [lx, y + 30], [xb, y + 30]];
    segs['cpx_b' + b] = [[xb, y + 70], [lx + (left ? -2 : 2), y + 70], [lx + (left ? -2 : 2), cy], [xs, cy]];
    const m = b >> 1, mx = m < 2 ? 100 : 950, bx = left ? x : x + 130;
    segs['mcu_b' + b] = [[mx, y + 40 + (b & 1) * 8], [bx, y + 40 + (b & 1) * 8]];
    segs['wb_b' + b] = [[bx, y + 64 + (b & 1) * 8], [mx, y + 64 + (b & 1) * 8]];
    segs['scd_b' + b] = [[x + 65, y + 88], [x + 65, y + 100]];
    segs['sii_b' + b] = [[450 + (left ? -q * 4 : 140 + q * 4), 408], [450 + (left ? -q * 4 : 140 + q * 4), 404 + q], [xb + (left ? -6 : 6), 404 + q], [xb + (left ? -6 : 6), y + 85]];
  }
  // MCU → DIMM fuori dal chip (lungo il bordo superiore / il lato destro)
  segs.fbd_s0 = [[65, 220], [65, 30], [1150, 30], [1150, 45]];
  segs.fbd_n0 = [[1170, 45], [1170, 34], [75, 34], [75, 220]];
  segs.fbd_s1 = [[40, 440], [40, 444], [24, 444], [24, 26], [1400, 26], [1400, 45]];
  segs.fbd_n1 = [[1420, 45], [1420, 22], [20, 22], [20, 448], [50, 448], [50, 440]];
  segs.fbd_s2 = [[985, 220], [985, 214], [1060, 214], [1060, 170], [1090, 170]];
  segs.fbd_n2 = [[1090, 180], [1066, 180], [1066, 218], [995, 218], [995, 220]];
  segs.fbd_s3 = [[985, 440], [985, 446], [1070, 446], [1070, 140], [1345, 140], [1345, 150]];
  segs.fbd_n3 = [[1365, 150], [1365, 144], [1076, 144], [1076, 450], [995, 450], [995, 440]];
  // NCU / I/O
  segs.pcx_ncu = [[440, 254], [440, 250]];
  segs.cpx_ncu = [[600, 250], [600, 336]];
  segs.ncu_dmu = [[670, 236], [676, 236], [676, 625], [445, 625], [445, 630]];
  segs.dmu_peu = [[520, 660], [530, 660]];
  segs.dmu_sii = [[400, 630], [400, 440]];
  segs.niu_sii = [[300, 630], [300, 620], [372, 620], [372, 424], [380, 424]];
  segs.pcie = [[680, 675], [700, 698], [1060, 698], [1060, 315], [1345, 315]];
  segs.xaui0 = [[1090, 285], [1040, 285], [1040, 702], [200, 702], [200, 690]];
  segs.xaui1 = [[1090, 300], [1050, 300], [1050, 706], [250, 706], [250, 690]];
  segs.io_dev = [[1460, 330], [1460, 336]];

  window.CPU_LAYOUTS.t2_2007 = {
    width: 1600, height: 920,
    umPerPx: 18,
    offchipRe: /^(fbd|pcie|xaui|io_)/,
    clockId: 'CCU',
    infoPrefix: 'T2_',
    die: { x: 20, y: 20, w: 1020, h: 680, label: 'DIE · 65 nm · 503 M transistor · 342 mm² · 8 core × 8 thread' },
    core: { x: 30, y: 40, w: 990, h: 580 },
    cards: [],
    scope: { x: 20, y: 725, w: 1040, h: 180 },
    scopeRows: [
      ['CLK', '#ffbe0b', null],
      ['istruzioni emesse (su 16)', '#fb8500', (x) => x.iss / 16],
      ['operazioni FGU', '#f15bb5', (x) => x.fgu / 8],
      ['pacchetti PCX', '#ff70a6', (x) => x.pcx / 4],
      ['miss L1D scoperti', '#ff4d6d', (x) => x.miss],
      ['thread pronti (su 64)', '#2dc653', (x) => x.run / 64],
      ['thread in attesa', '#3a86ff', (x) => x.wait / 64],
    ],
    blocks, segs,
    labels: [
      { x: 600, y: 18, text: 'FB-DIMM · 8 canali seriali (4 MCU × 2) · 4.0 Gb/s per linea', align: 'center' },
      { x: 860, y: 712, text: 'PCI-Express x8 · Ethernet XAUI ×2', align: 'center' },
    ],
  };
})();
