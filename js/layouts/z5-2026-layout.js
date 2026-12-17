/*
 * Vista "Schema" del Ryzen 9 9950X3D2: il package a sinistra (2 CCD da 8 core con la loro L3 e la
 * cache 3D sotto, il die di I/O con Infinity Fabric, controller DDR5, PCIe e GPU integrata) e, fuori
 * dal package, i 2 canali DDR5, la scheda video, l'SSD NVMe, i dati del chip e la mappa dei 32 thread.
 * I nomi dei segmenti coincidono con quelli dei bus del die (c0_l3, gmi0_rd, df_umc1, ...):
 * lo stesso pacchetto si vede nelle due viste.
 */
window.CPU_LAYOUTS = window.CPU_LAYOUTS || {};
(function () {
  const blocks = [], segs = {}, cards = [];
  const CCD_Y = [36, 376], CX = 30, CW = 670, CHH = 310;
  const tileX = (col) => 115 + col * 130, TW = 124, TH = 108;
  const tileY = (d, top) => CCD_Y[d] + (top ? 28 : 192);
  for (let d = 0; d < 2; d++) {
    const y0 = CCD_Y[d];
    cards.push({ x: CX, y: y0, w: CW, h: CHH, label: `CCD ${d} · 8 core Zen 5 · TSMC N4P` });
    blocks.push({ id: 'VC' + d, x: 40, y: y0 + 28, w: 64, h: 272, label: 'Cache 3D', sub: '64 MB sotto', cat: 'mem', painter: 'z5vc', n: d, info: 'Z5_VC' });
    for (let s = 0; s < 8; s++) {
      blocks.push({ id: `L3_${d}_${s}`, x: 115 + s * 64.25, y: y0 + 142, w: 60, h: 44, label: `L3 ${s}`, sub: '4 MB', cat: 'mem', painter: 'z5l3', d, n: s, info: 'Z5_L3' });
    }
    blocks.push({ id: 'GMI' + d, x: 640, y: y0 + 28, w: 52, h: 272, label: 'GMI', sub: 'PHY', cat: 'io', info: 'Z5_GMI' });
  }
  for (let n = 0; n < 16; n++) {
    const d = n >> 3, i = n & 7, top = i < 4;
    blocks.push({ id: 'CORE' + n, x: tileX(i & 3), y: tileY(d, top), w: TW, h: TH, label: `Core ${n}`, sub: '', cat: 'exec', painter: 'z5core', n, info: 'Z5_CORE' });
  }
  // ---- die di I/O
  const IX = 728, IY = 96, IW = 330, IH = 540;
  cards.push({ x: IX, y: IY, w: IW, h: IH, label: 'Die di I/O · TSMC N6' });
  const io = (id, x, y, w, h, label, sub, cat, painter, extra) => blocks.push(Object.assign({ id, x: IX + x, y: IY + y, w, h, label, sub, cat, painter }, extra || {}));
  io('IGMI0', 10, 28, 44, 150, 'GMI', 'CCD 0', 'io', null, { info: 'Z5_GMI' });
  io('IGMI1', 10, 380, 44, 150, 'GMI', 'CCD 1', 'io', null, { info: 'Z5_GMI' });
  io('GFX', 64, 28, 124, 100, 'GPU RDNA 2', '2 CU · display', 'exec', 'z5gfx');
  io('DF', 64, 140, 124, 230, 'Infinity Fabric', 'data fabric · coerenza', 'xbar', 'z5df');
  io('PCIE', 64, 382, 124, 148, 'PCIe 5.0', 'x16 + x4 + x4 · 28 linee', 'io', 'z5pcie');
  io('UMC0', 198, 28, 122, 118, 'UMC 0', 'DDR5 · canale 0', 'io', 'z5umc', { n: 0, info: 'Z5_UMC' });
  io('SMU', 198, 158, 122, 64, 'SMU', 'energia · interrupt', 'clock', null);
  io('CLKI', 198, 230, 122, 62, 'Clock', 'core · FCLK 2 GHz', 'clock', 'ctu', { info: 'Z5_CLK' });
  io('USB', 198, 300, 122, 70, 'USB · SATA', '', 'io', null);
  io('UMC1', 198, 382, 122, 148, 'UMC 1', 'DDR5 · canale 1', 'io', 'z5umc', { n: 1, info: 'Z5_UMC' });
  // ---- fuori dal package
  blocks.push({ id: 'DIMM0', x: 1100, y: 40, w: 235, h: 95, label: 'DDR5 · canale 0', sub: '2 DIMM · 5600 MT/s', cat: 'mem', painter: 'dimm', n: 0, info: 'Z5_DIMM' });
  blocks.push({ id: 'DIMM1', x: 1345, y: 40, w: 235, h: 95, label: 'DDR5 · canale 1', sub: '2 DIMM · 5600 MT/s', cat: 'mem', painter: 'dimm', n: 1, info: 'Z5_DIMM' });
  blocks.push({ id: 'GPU', x: 1100, y: 148, w: 235, h: 80, label: 'Scheda video', sub: 'PCIe 5.0 x16', cat: 'io', painter: 'z5ext', info: 'Z5_GPU' });
  blocks.push({ id: 'SSD', x: 1345, y: 148, w: 235, h: 80, label: 'SSD NVMe', sub: 'PCIe 5.0 x4', cat: 'io', painter: 'z5ext', info: 'Z5_SSD' });
  blocks.push({ id: 'INFO', x: 1100, y: 240, w: 480, h: 130, label: 'Chip', sub: '', cat: 'info', painter: 'z5info', info: 'INFO_Z5' });
  blocks.push({ id: 'THREADS', x: 1100, y: 382, w: 480, h: 523, label: 'I 32 thread hardware', sub: '16 core × 2 (SMT) · stato in questo ciclo', cat: 'info', painter: 'z5threads', info: 'Z5_THREADS' });

  // ---- fili (stessi nomi dei bus del die)
  const by = {}; for (const b of blocks) by[b.id] = b;
  for (let n = 0; n < 16; n++) {
    const b = by['CORE' + n], d = n >> 3, top = (n & 7) < 4, s = by[`L3_${d}_${n & 7}`];
    const xm = b.x + 18, ym = b.y + 70;
    segs['c' + n + '_fe'] = [[b.x + 90, b.y + 17], [b.x + 90, b.y + 30], [b.x + 22, b.y + 30]];
    segs['c' + n + '_l2'] = [[b.x + 66, ym], [b.x + 100, ym]];
    const yEdge = top ? b.y + b.h : b.y, ySl = top ? s.y : s.y + s.h;
    segs['c' + n + '_l3'] = [[b.x + 112, top ? b.y + 80 : b.y + 28], [b.x + 112, yEdge], [s.x + 30, yEdge + (top ? 3 : -3)], [s.x + 30, ySl]];
    void xm;
  }
  for (let d = 0; d < 2; d++) {
    const y0 = CCD_Y[d], ym = y0 + 164, g = by['GMI' + d], ig = by['IGMI' + d];
    segs['ccd' + d + '_gmi'] = [[630, ym], [636, ym], [636, ym - 30], [640, ym - 30]];
    segs['tsv' + d] = [[104, ym], [115, ym]];
    const gy = d ? y0 + 120 : y0 + 120, iy = ig.y + 60;
    segs['gmi' + d + '_rd'] = [[ig.x, iy - 12], [714, iy - 12], [714, gy - 12], [g.x + g.w, gy - 12]];
    segs['gmi' + d + '_wr'] = [[g.x + g.w, gy + 12], [708, gy + 12], [708, iy + 12], [ig.x, iy + 12]];
    const df = by.DF;
    segs['iod_gmi' + d] = [[ig.x + ig.w, iy], [df.x, d ? df.y + df.h - 30 : df.y + 30]];
  }
  {
    const df = by.DF;
    for (let c = 0; c < 2; c++) {
      const u = by['UMC' + c], dm = by['DIMM' + c], uy = u.y + 50;
      segs['df_umc' + c] = [[df.x + df.w, c ? df.y + df.h - 40 : df.y + 40], [df.x + df.w + 5, c ? df.y + df.h - 40 : df.y + 40], [df.x + df.w + 5, uy], [u.x, uy]];
      segs['umc' + c + '_phy'] = [[u.x + u.w - 20, uy + 20], [u.x + u.w, uy + 20]];
      const xr = 1072 + c * 10;
      segs['ddr' + c] = [[u.x + u.w, uy + 20], [xr, uy + 20], [xr, 24 - c * 0], [dm.x + 60 + c * 0, 24], [dm.x + 60, dm.y]];
    }
    const pc = by.PCIE, gpu = by.GPU, ssd = by.SSD, gfx = by.GFX, usb = by.USB;
    segs.df_pcie = [[df.x + 62, df.y + df.h], [df.x + 62, pc.y]];
    segs.df_gfx = [[df.x + 62, df.y], [df.x + 62, gfx.y + gfx.h]];
    segs.df_usb = [[df.x + df.w, df.y + 180], [usb.x, df.y + 180]];
    segs.pcie_gpu = [[pc.x + 30, pc.y + pc.h], [pc.x + 30, 668], [1088, 668], [1088, 190], [gpu.x, 190]];
    segs.pcie_nvme = [[pc.x + 90, pc.y + pc.h], [pc.x + 90, 676], [1094, 676], [1094, 236], [ssd.x + 117, 236], [ssd.x + 117, ssd.y + ssd.h]];
  }

  window.CPU_LAYOUTS.z5_2026 = {
    width: 1600, height: 920,
    umPerPx: 36,
    offchipRe: /^(gmi\d_|ddr|pcie_|tsv)/,
    clockId: 'CLKI',
    infoPrefix: 'Z5_',
    die: { x: 20, y: 20, w: 1048, h: 680, label: 'PACKAGE AM5 · 2 CCD (4 nm) + 2 cache 3D + die di I/O (6 nm) · 16 core × 2 thread · 192 MB di L3' },
    core: { x: 30, y: 36, w: 1030, h: 650 },
    cards,
    scope: { x: 20, y: 725, w: 1060, h: 180 },
    scopeRows: [
      ['CLK', '#ffbe0b', null],
      ['µop ritirate (su 128)', '#2dc653', (x) => x.ret / 128],
      ['µop inviate (dispatch)', '#fb8500', (x) => x.iss / 128],
      ['operazioni FPU/SIMD', '#f15bb5', (x) => x.fp / 32],
      ['miss L1D', '#ff4d6d', (x) => Math.min(1, x.miss / 8)],
      ['richieste alla DDR5', '#c77dff', (x) => Math.min(1, x.ram / 2)],
      ['thread che inviano µop (su 32)', '#3a86ff', (x) => x.run / 32],
    ],
    blocks, segs,
    labels: [
      { x: 1330, y: 18, text: 'DDR5 · 2 canali × 64 bit · ~90 GB/s', align: 'center' },
      { x: 1088, y: 714, text: 'PCIe 5.0 → scheda video e SSD', align: 'center' },
    ],
  };
})();
