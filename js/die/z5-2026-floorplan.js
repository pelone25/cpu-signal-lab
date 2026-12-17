/*
 * Planimetria FISICA del package AMD Ryzen 9 9950X3D2 (Zen 5, 2026). Coordinate in MICROMETRI.
 *
 * Non è più un solo die: il processore è un package con 5 pezzi di silicio.
 *  - 2 CCD (Core Complex Die, TSMC N4P, ~70.6 mm² ≈ 10.6 × 6.7 mm, 8.3 G transistor): 8 core Zen 5
 *    in due file da quattro, al centro la L3 da 32 MB in 8 slice da 4 MB, sul bordo il PHY del link GMI
 *  - 2 die di cache 3D V-Cache (64 MB ciascuno): nei modelli Zen 5 X3D stanno SOTTO il CCD, collegati
 *    con hybrid bonding e TSV. Qui sono disegnati spostati di lato (vista "esplosa") per poterli vedere
 *  - 1 die di I/O (TSMC N6, ~122 mm², 3.4 G transistor): Infinity Fabric, 2 controller DDR5, PCIe 5.0
 *    (28 linee), USB, GPU RDNA 2 da 2 CU, motore video, SMU (gestione energia e clock)
 * Cosa viene da fonti pubbliche: numero, dimensione e posizione relativa dei die (foto AMD del package
 * e dei die), le aree delle unità del core Zen 5 (analisi delle foto del die), le larghezze dei link
 * (GMI: 32 B/ciclo di fabric in lettura, 16 B in scrittura; DDR5 64 bit per canale; PCIe x16 + x4 + x4).
 * Cosa è ricostruito: le coordinate esatte (il layout delle maschere non è pubblico) e il contenuto
 * delle celle, generato con le dimensioni del nodo 4 nm (passo dei gate ~51 nm; geoScale 0.08).
 * I fili dentro un die più lunghi di ~1.8 mm non stanno in un ciclo da ~175 ps: il progetto li divide
 * in più stadi (campo `stages`, calcolato dalla lunghezza).
 */
window.DIE_FLOORPLANS = window.DIE_FLOORPLANS || {};
(function () {
  const W = 37600, H = 17000;
  const blocks = [], buses = {}, groups = [], dies = [], clocks = [];
  const B = (o) => { blocks.push(o); return o; };
  const CCD = [[12500, 600], [12500, 9700]], VC = [[600, 600], [600, 9700]], DW = 10700, DH = 6700;
  const IOD = [25400, 3200], IW = 11400, IH = 10700;

  // ---------------- 2 CCD ----------------
  const CW = 2300, CSTEP = 2375, CH = 2250;
  // righe del core dall'esterno verso la L3: front-end, interi, virgola mobile, load/store, L2
  const ROWS = [
    [450, [['BP', 'Predittore di salti · 2 salti per ciclo', 'logic', 'front', 0.3, { subs: ['TAGE', 'BTB L1/L2', 'stack di ritorno'] }],
      ['L1I', 'L1 istruzioni 32 KB · 8 vie', 'sram', 'front', 0.24, { banks: [4, 2], tag: true }],
      ['OPC', 'Op cache 6K µop', 'sram', 'front', 0.26, { banks: [4, 2] }],
      ['DEC', 'Decoder x86 · 2 × 4 istruzioni', 'logic', 'front', 0.2, { subs: ['decoder A', 'decoder B'] }]]],
    [450, [['REN', 'Rename + dispatch · 8 µop', 'logic', 'ooo', 0.22, { subs: ['rename', 'dispatch'] }],
      ['ROB', 'ROB 448 voci', 'cam', 'ooo', 0.2, { banks: [4, 2] }],
      ['SCH', 'Scheduler interi 88 voci', 'cam', 'ooo', 0.18, { banks: [3, 2] }],
      ['PRF', 'Registri interi 240', 'regfile', 'exec', 0.16, { banks: [2, 2] }],
      ['ALU', '6 ALU · 3 MUL · 3 salti', 'dp', 'exec', 0.24, { subs: ['ALU 0-1', 'ALU 2-3', 'ALU 4-5'] }]]],
    [450, [['FPU', 'FPU 512 bit · 2 FADD + 2 FMA', 'dp', 'fpu', 0.68, { subs: ['FADD 0', 'FADD 1', 'FMA 0', 'FMA 1', 'scheduler FP 96'] }],
      ['FPRF', 'Registri vettoriali 384 × 512 bit', 'regfile', 'fpu', 0.32, { banks: [4, 2] }]]],
    [400, [['LSU', 'Load/store · 4 AGU · 24 miss', 'logic', 'mem', 0.3, { subs: ['load queue', 'store queue', 'miss buffer'] }],
      ['L1D', 'L1 dati 48 KB · 12 vie', 'sram', 'mem', 0.45, { banks: [6, 2], tag: true }],
      ['TLB', 'DTLB 96 + L2 TLB 4K voci', 'cam', 'mem', 0.25, { banks: [2, 2] }]]],
    [500, [['L2', 'L2 privata 1 MB · 16 vie', 'sram', 'mem', 1, { banks: [8, 2], ways: 16 }]]],
  ];
  const coreRect = (n) => {
    const d = n >> 3, i = n & 7, top = i < 4, [ox, oy] = CCD[d];
    return { d, i, top, x: ox + 250 + (i & 3) * CSTEP, y: top ? oy + 250 : oy + 4200 };
  };
  const unitC = {};
  for (let n = 0; n < 16; n++) {
    const c = coreRect(n), rows = c.top ? ROWS : ROWS.slice().reverse();
    let y = c.y;
    for (const [rh, units] of rows) {
      let x = c.x;
      for (const [uid, label, kind, cat, fw, extra] of units) {
        const w = Math.round(CW * fw);
        B(Object.assign({ id: `C${n}_${uid}`, label, kind, cat, rects: [[x, y, w - 20, rh - 20]], group: 'CORE' + n, unit: uid, core: n }, extra));
        unitC[`${n}_${uid}`] = [x + w / 2, y + rh / 2];
        x += w;
      }
      y += rh;
    }
    groups.push({ id: 'CORE' + n, label: `Core ${n} · Zen 5 · 2 thread`, rect: [c.x, c.y, CW, CH], cat: 'exec' });
  }
  for (let d = 0; d < 2; d++) {
    const [ox, oy] = CCD[d];
    dies.push({ x: ox, y: oy, w: DW, h: DH, label: `CCD ${d} · 8 core Zen 5 · TSMC N4P · 71 mm²` });
    // L3: 8 slice da 4 MB, una accanto a ogni core
    for (let s = 0; s < 8; s++) {
      const x = ox + 250 + (s & 3) * CSTEP, y = s < 4 ? oy + 2530 : oy + 3370;
      B({ id: `L3_${d}_${s}`, label: `L3 · slice ${s} · 4 MB`, kind: 'sram', cat: 'mem', rects: [[x, y, CW, 800]], banks: [8, 2], ways: 16, group: 'L3' + d, info: 'Z5_L3' });
    }
    groups.push({ id: 'L3' + d, label: `L3 · 32 MB (+ 64 MB nella cache 3D sotto)`, rect: [ox + 250, oy + 2530, 4 * CSTEP - 75, 1640], cat: 'mem' });
    B({ id: 'GMI' + d, label: `PHY GMI3 · link verso il die di I/O`, kind: 'strip', cat: 'io', rects: [[ox + 9800, oy + 500, 650, 3600]], info: 'Z5_GMI' });
    B({ id: 'CLK' + d, label: 'PLL del CCD · clock dei core', kind: 'pll', cat: 'clock', rects: [[ox + 9800, oy + 4250, 650, 900]], info: 'Z5_CLK' });
    B({ id: 'SMUC' + d, label: 'SMU locale · sensori e tensioni', kind: 'logic', cat: 'clock', rects: [[ox + 9800, oy + 5250, 650, 1200]], subs: ['sensori termici', 'regolatori'], info: 'Z5_SMU' });
    clocks.push({ root: [ox + 4950, oy + 3350], trunk: [[ox + 10125, oy + 4700], [ox + 9600, oy + 4700], [ox + 9600, oy + 3350], [ox + 4950, oy + 3350]], levels: [2400, 2800, 1200, 1400, 600, 700] });
    // ---- cache 3D V-Cache (vista esplosa)
    const [vx, vy] = VC[d];
    dies.push({ x: vx, y: vy, w: DW, h: DH, label: `Cache 3D ${d} · 64 MB · si trova SOTTO il CCD ${d}` });
    B({ id: 'VC' + d, label: `3D V-Cache · 64 MB SRAM`, kind: 'sram', cat: 'mem', rects: [[vx + 300, vy + 300, 4900, DH - 600], [vx + 5500, vy + 300, 4900, DH - 600]], banks: [4, 4], info: 'Z5_VC' });
    B({ id: 'VCTSV' + d, label: 'TSV e hybrid bonding verso il CCD', kind: 'strip', cat: 'io', rects: [[vx + 5220, vy + 300, 260, DH - 600]], info: 'Z5_TSV' });
    groups.push({ id: 'VCG' + d, label: 'Cache 3D V-Cache · 64 MB', rect: [vx + 300, vy + 300, DW - 600, DH - 600], cat: 'mem' });
  }

  // ---------------- die di I/O ----------------
  {
    const [ox, oy] = IOD;
    dies.push({ x: ox, y: oy, w: IW, h: IH, label: 'Die di I/O · TSMC N6 · 122 mm²' });
    B({ id: 'IGMI0', label: 'PHY GMI ← CCD 0', kind: 'strip', cat: 'io', rects: [[ox + 250, oy + 300, 950, 2600]], info: 'Z5_GMI' });
    B({ id: 'IGMI1', label: 'PHY GMI ← CCD 1', kind: 'strip', cat: 'io', rects: [[ox + 250, oy + 7800, 950, 2600]], info: 'Z5_GMI' });
    B({ id: 'DF', label: 'Infinity Fabric (data fabric)', kind: 'logic', cat: 'xbar', rects: [[ox + 1400, oy + 1400, 2400, 5600]], subs: ['CAKE GMI', 'coerenza (CS)', 'switch', 'IOMS'], info: 'Z5_DF' });
    B({ id: 'SMU', label: 'SMU · gestione energia, clock, interrupt', kind: 'logic', cat: 'clock', rects: [[ox + 1400, oy + 7100, 2400, 1100]], subs: ['firmware SMU', 'APIC', 'sicurezza (PSP)'], info: 'Z5_SMU' });
    B({ id: 'USB', label: 'USB 3.2 / 2.0 · SATA', kind: 'logic', cat: 'io', rects: [[ox + 1400, oy + 8300, 2400, 1000]], subs: ['USB 3.2 ×4', 'USB 2.0'] });
    B({ id: 'GFX', label: 'GPU integrata RDNA 2 · 2 CU', kind: 'dp', cat: 'exec', rects: [[ox + 3900, oy + 1400, 3500, 3800]], subs: ['WGP: 2 CU · 128 shader', 'rasterizzatore', 'L2 GPU', 'render back-end'], info: 'Z5_GFX' });
    B({ id: 'MEDIA', label: 'Motore video e display', kind: 'logic', cat: 'io', rects: [[ox + 3900, oy + 5300, 3500, 1600]], subs: ['VCN codifica/decodifica', 'DCN display ×4'] });
    B({ id: 'PCIE', label: 'Root complex PCIe 5.0 · 28 linee', kind: 'logic', cat: 'io', rects: [[ox + 3900, oy + 7000, 3500, 2300]], subs: ['x16 scheda video', 'x4 SSD NVMe', 'x4 chipset', 'IOMMU'], info: 'Z5_PCIE' });
    for (let c = 0; c < 2; c++) {
      B({ id: 'UMC' + c, label: `UMC ${c} · controller DDR5 (canale ${c})`, kind: 'logic', cat: 'io', rects: [[ox + 7500, oy + (c ? 5300 : 1400), 2550, 3800]], subs: ['coda comandi', 'scheduler DRAM', 'ECC on-die', 'refresh'], info: 'Z5_UMC' });
    }
    B({ id: 'DDRPHY', label: 'PHY DDR5 · 2 × 64 bit', kind: 'strip', cat: 'io', rects: [[ox + 10150, oy + 1000, 1000, 4100], [ox + 10150, oy + 5600, 1000, 4100]], info: 'Z5_DDRPHY' });
    B({ id: 'PCIEPHY', label: 'PHY PCIe 5.0 x16 (scheda video)', kind: 'strip', cat: 'io', rects: [[ox + 1400, oy + 250, 8700, 1000]], info: 'Z5_PCIEPHY' });
    B({ id: 'PCIEPHY2', label: 'PHY PCIe 5.0 x4 + x4 · USB', kind: 'strip', cat: 'io', rects: [[ox + 1400, oy + 9450, 6000, 1000]], info: 'Z5_PCIEPHY' });
    B({ id: 'CLKI', label: 'PLL del die di I/O · FCLK / UCLK', kind: 'pll', cat: 'clock', rects: [[ox + 7500, oy + 9450, 1300, 1000]], info: 'Z5_CLK' });
    groups.push({ id: 'IODG', label: 'Die di I/O · RAM, PCIe, GPU', rect: [ox + 250, oy + 250, IW - 500, IH - 500], cat: 'io' });
    clocks.push({ root: [ox + 5700, oy + 5350], trunk: [[ox + 8150, oy + 9950], [ox + 8150, oy + 9350], [ox + 5700, oy + 9350], [ox + 5700, oy + 5350]], levels: [2600, 4200, 1300, 2100, 650] });
  }

  // ---------------- fili ----------------
  for (let n = 0; n < 16; n++) {
    const c = coreRect(n), d = c.d, [ox, oy] = CCD[d], u = (k) => unitC[`${n}_${k}`];
    const opc = u('OPC'), ren = u('REN'), l1d = u('L1D'), l2 = u('L2');
    buses['c' + n + '_fe'] = { pts: [opc, [opc[0], (opc[1] + ren[1]) / 2], [ren[0], (opc[1] + ren[1]) / 2], ren], bits: 8 * 56, name: `core ${n} · op cache → rename/dispatch (8 µop)` };
    buses['c' + n + '_l2'] = { pts: [l1d, [l1d[0], (l1d[1] + l2[1]) / 2], [l2[0] + 300, (l1d[1] + l2[1]) / 2], [l2[0] + 300, l2[1]]], bits: 512, name: `core ${n} · L1D ↔ L2 (64 B per ciclo)` };
    const sx = ox + 250 + (c.i & 3) * CSTEP + CW / 2, sy = c.top ? oy + 2930 : oy + 3770;
    buses['c' + n + '_l3'] = { pts: [[l2[0] - 400, l2[1]], [l2[0] - 400, sy], [sx - 400, sy]], bits: 256, name: `core ${n} · L2 ↔ L3 (32 B per ciclo)` };
  }
  for (let d = 0; d < 2; d++) {
    const [ox, oy] = CCD[d], [vx, vy] = VC[d];
    buses['ccd' + d + '_gmi'] = { pts: [[ox + 4950, oy + 3350], [ox + 9500, oy + 3350], [ox + 9500, oy + 2300], [ox + 9800, oy + 2300]], bits: 256, name: `CCD ${d} · L3 → PHY GMI` };
    buses['tsv' + d] = { pts: [[ox + 300, oy + 3350], [vx + DW - 300, vy + 3350]], bits: 512, name: `TSV CCD ${d} ↔ cache 3D (verticali: qui disegnati di lato)`, offchip: true };
    const gy = d ? 11900 : 2800, iy = d ? 12300 : 4800;
    buses['gmi' + d + '_rd'] = { pts: [[IOD[0] + 250, iy - 100], [24300, iy - 100], [24300, gy], [ox + DW - 250, gy]], bits: 256, name: `link GMI CCD ${d} · lettura 32 B per ciclo di fabric (package)`, offchip: true };
    buses['gmi' + d + '_wr'] = { pts: [[ox + DW - 250, gy + 400], [24000, gy + 400], [24000, iy + 100], [IOD[0] + 250, iy + 100]], bits: 128, name: `link GMI CCD ${d} · scrittura 16 B per ciclo di fabric (package)`, offchip: true };
    const ly = IOD[1] + (d ? 9100 : 1600);
    buses['iod_gmi' + d] = { pts: [[IOD[0] + 1200, ly], [IOD[0] + 2600, ly], [IOD[0] + 2600, IOD[1] + 4200]], bits: 256, name: `PHY GMI ${d} → Infinity Fabric` };
  }
  {
    const [ox, oy] = IOD, df = [ox + 2600, oy + 4200];
    for (let c = 0; c < 2; c++) {
      const uy = oy + (c ? 7200 : 3300);
      buses['df_umc' + c] = { pts: [df, [ox + 3850, df[1]], [ox + 3850, oy + (c ? 7050 : 1350)], [ox + 8775, oy + (c ? 7050 : 1350)], [ox + 8775, uy]], bits: 512, name: `Infinity Fabric → UMC ${c}` };
      buses['umc' + c + '_phy'] = { pts: [[ox + 8775, uy], [ox + 10150, uy]], bits: 80, name: `UMC ${c} → PHY DDR5` };
      buses['ddr' + c] = { pts: [[ox + 11150, uy], [W - 150, uy]], bits: 64, name: `DDR5 canale ${c} · 64 bit · 5600 MT/s (verso i DIMM)`, offchip: true };
    }
    buses.df_pcie = { pts: [df, [ox + 3850, df[1] + 500], [ox + 3850, oy + 8150], [ox + 5650, oy + 8150]], bits: 256, name: 'Infinity Fabric → PCIe' };
    buses.df_gfx = { pts: [df, [ox + 5650, df[1] - 1000]], bits: 512, name: 'Infinity Fabric → GPU integrata' };
    buses.df_usb = { pts: [[df[0], df[1] + 500], [df[0], oy + 8800]], bits: 64, name: 'Infinity Fabric → USB' };
    buses.pcie_gpu = { pts: [[ox + 5650, oy + 7000], [ox + 5650, oy + 750], [ox + 5650, 150]], bits: 16, name: 'PCIe 5.0 x16 → scheda video (32 GT/s per linea)', offchip: true };
    buses.pcie_nvme = { pts: [[ox + 5000, oy + 9300], [ox + 5000, oy + 9950], [ox + 5000, H - 150]], bits: 4, name: 'PCIe 5.0 x4 → SSD NVMe', offchip: true };
  }
  // fili lunghi: stadi di pipeline in più (budget di un ciclo ~170 ps)
  const T = window.CPU_MODELS && window.CPU_MODELS.z5_2026 && window.CPU_MODELS.z5_2026.timing;
  if (T) {
    const fixed = (T.busLogicFO4 + T.latchFO4) * T.fo4Ns, budget = 0.170 - fixed;
    for (const k in buses) {
      const b = buses[k];
      if (b.offchip) continue;
      let L = 0; for (let i = 1; i < b.pts.length; i++) L += Math.hypot(b.pts[i][0] - b.pts[i - 1][0], b.pts[i][1] - b.pts[i - 1][1]);
      const s = Math.ceil(L * T.nsPerUm / budget - 1e-9);
      if (s > 1) { b.stages = s; b.name += ` · ${s} stadi`; }
    }
  }

  window.DIE_FLOORPLANS.z5_2026 = {
    w: W, h: H,
    padRing: 0,
    geoScale: 0.08,           // celle e transistor a 4 nm (passo dei gate ~51 nm contro ~640 nm a 180 nm)
    gateLabel: 'gate FinFET ≈ 6 nm · passo 51 nm',
    short: 'Package 9950X3D2',
    label: 'Ryzen 9 9950X3D2 · 2 CCD + 2 cache 3D + die di I/O',
    blocks, buses, groups, dies, clocks,
    clock: clocks[0],
    padGroups: [],
    offchip: [['DDR5 ×2 canali (DIMM)', 'DIMM'], ['Scheda video PCIe 5.0 x16', 'GPU'], ['SSD NVMe PCIe 5.0', 'SSD']],
    dimRect: null,
  };
})();
