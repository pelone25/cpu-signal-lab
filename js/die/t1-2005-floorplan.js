/*
 * Planimetria FISICA del die UltraSPARC T1 / OpenSPARC T1 (90 nm, 378 mm², ~19.5 × 19.4 mm).
 * Coordinate in MICROMETRI.
 *
 * Cosa viene dal progetto originale (RTL OpenSPARC T1 1.7, design/sys/iop/rtl/iop.v):
 *   - i blocchi e la loro quantità: 8 × sparc, ccx, fpu, 4 × sctag / scdata / scbuf,
 *     2 × dram (dram02 e dram13), iobdg, jbi, ctu, efc, pad_ddr0-3, pad_jbusl/r
 *   - la posizione nord/sud dei controller DRAM: i ripetitori di dram1/dram3 si chiamano
 *     "dram_ddr_rptr_south", quelli di dram0/dram2 no → banchi L2 0 e 2 a nord, 1 e 3 a sud
 *   - i nomi e le larghezze dei bus: spc_pcx_data_pa[123:0], cpx_spc_data_cx2[144:0],
 *     pcx_sctag_data_px2[123:0], sctag_cpx_data_ca[144:0], scdata_sctag_decc_c6[155:0],
 *     dram_scbuf_data_r2[127:0] + ecc[27:0], scbuf_dram_wr_data_r5[63:0], jbi_sctag_req[31:0],
 *     iob_jbi_pio_data[63:0], pcx_fpio_data_px2[123:0], fp_cpx_data_ca[144:0]
 * Cosa è ricostruito: le coordinate esatte (il layout GDS non è stato pubblicato) ricalcano
 * la foto del die: L2 nei quattro angoli, core in due file da quattro, crossbar al centro.
 * Il contenuto delle celle è generato con le dimensioni del nodo 90 nm (geoScale 0.5 rispetto
 * ai 180 nm del passo 1: cella SRAM ≈ 1.3 × 1.1 µm, gate 90 nm, righe di celle alte 2.5 µm).
 */
window.DIE_FLOORPLANS = window.DIE_FLOORPLANS || {};
(function () {
  const W = 19500, H = 19400;
  const blocks = [], buses = {}, groups = [];
  const B = (o) => { blocks.push(o); return o; };

  // ---------------- L2: quattro banchi negli angoli ----------------
  // colonna sinistra: banco 0 (nord) e 1 (sud); destra: banco 2 (nord) e 3 (sud)
  const LX = 350, RX = 14350, CW = 4800;
  const bankGeo = {
    0: { x: LX, north: true }, 1: { x: LX, north: false },
    2: { x: RX, north: true }, 3: { x: RX, north: false },
  };
  for (const b of [0, 1, 2, 3]) {
    const g = bankGeo[b], x = g.x;
    // nord: dati in alto, poi buffer, poi tag (verso il centro); sud: specchiato
    const dataY = g.north ? 350 : 14250, bufY = g.north ? 5250 : 13450, tagY = g.north ? 6050 : 9950;
    B({ id: 'L2D' + b, label: `L2 dati · banco ${b}`, kind: 'sram', cat: 'mem', rects: [[x, dataY, CW, 4800]], banks: [4, 4], ways: 12, group: 'L2' + b });
    B({ id: 'L2B' + b, label: `scbuf ${b}`, kind: 'logic', cat: 'mem', rects: [[x, bufY, CW, 700]], subs: ['fill buffer', 'write-back buffer', 'buffer DMA'], group: 'L2' + b });
    B({ id: 'L2T' + b, label: `L2 tag · banco ${b}`, kind: 'logic', cat: 'mem', rects: [[x, tagY, CW, 3400]], subs: ['array tag (12 vie)', 'directory (ombra dei tag L1)', 'MSHR · 16 miss', 'arbitro e pipeline C1–C8'], group: 'L2' + b });
    groups.push({ id: 'L2' + b, label: `Cache L2 · banco ${b} · 768 KB`, rect: [x, Math.min(dataY, tagY), CW, 9100], cat: 'mem' });
  }

  // ---------------- colonna centrale ----------------
  const MX = 5350, MW = 8800;
  B({ id: 'DRAM0', label: 'Controller DRAM 0', kind: 'logic', cat: 'io', rects: [[MX, 350, 4300, 1000]], subs: ['code lettura/scrittura', 'scheduler RAS/CAS', 'refresh · ECC'] });
  B({ id: 'DRAM2', label: 'Controller DRAM 2', kind: 'logic', cat: 'io', rects: [[MX + 4500, 350, 4300, 1000]], subs: ['code lettura/scrittura', 'scheduler RAS/CAS', 'refresh · ECC'] });
  B({ id: 'DRAM1', label: 'Controller DRAM 1', kind: 'logic', cat: 'io', rects: [[MX, 18050, 4300, 1000]], subs: ['code lettura/scrittura', 'scheduler RAS/CAS', 'refresh · ECC'] });
  B({ id: 'DRAM3', label: 'Controller DRAM 3', kind: 'logic', cat: 'io', rects: [[MX + 4500, 18050, 4300, 1000]], subs: ['code lettura/scrittura', 'scheduler RAS/CAS', 'refresh · ECC'] });

  // ---------------- 8 core SPARC ----------------
  // Dentro il core: ordine delle unità dall'esterno verso il crossbar (le unità che parlano
  // col crossbar, LSU, stanno sul lato del centro del chip). Altezze relative.
  const UNITS = [
    ['ICACHE', 'L1 istruzioni 16 KB', 'sram', 'front', 13, { banks: [4, 2], tag: true }],
    ['ITLB', 'ITLB 64 voci', 'cam', 'front', 4, { banks: [2, 1] }],
    ['IFU', 'IFU: fetch · thread select · decode', 'logic', 'front', 9, { subs: ['buffer istruzioni ×4', 'selezione thread', 'decode'] }],
    ['IRF', 'Register file interi (4 thread)', 'regfile', 'exec', 7, { banks: [4, 1] }],
    ['EXU', 'EXU: ALU · shifter · divisore', 'dp', 'exec', 9, { subs: ['bypass', 'ALU 64 bit', 'shifter', 'divisore'] }],
    ['MUL', 'Moltiplicatore', 'dp', 'exec', 4, { subs: ['moltiplicatore 64×64'] }],
    ['FFU', 'FFU + FP register file', 'regfile', 'exec', 4, { banks: [2, 1] }],
    ['SPU', 'SPU (crittografia)', 'logic', 'exec', 3, { subs: ['MAU modulare'] }],
    ['TLU', 'Trap logic', 'logic', 'ooo', 4, { subs: ['stack trap', 'interrupt'] }],
    ['DCACHE', 'L1 dati 8 KB', 'sram', 'mem', 8, { banks: [4, 1], tag: true }],
    ['DTLB', 'DTLB 64 voci', 'cam', 'mem', 3, { banks: [2, 1] }],
    ['STB', 'Store buffer 32 voci', 'cam', 'mem', 3, { banks: [2, 1] }],
    ['LSU', 'LSU · interfaccia crossbar', 'logic', 'mem', 5, { subs: ['code PCX', 'ritorni CPX'] }],
  ];
  const coreW = 2125, coreH = 6100, coreGap = 100;
  const coreRect = (n) => {
    const top = n < 4, i = n % 4;
    return { x: MX + i * (coreW + coreGap), y: top ? 1550 : 11750, top };
  };
  const unitSum = UNITS.reduce((a, u) => a + u[4], 0);
  for (let n = 0; n < 8; n++) {
    const c = coreRect(n);
    const order = c.top ? UNITS : UNITS.slice().reverse();     // i core sud sono specchiati
    let y = c.y;
    for (const [uid, label, kind, cat, hw, extra] of order) {
      const h = Math.round(coreH * hw / unitSum);
      B(Object.assign({ id: `C${n}_${uid}`, label: `${label}`, kind, cat, rects: [[c.x, y, coreW, h - 20]], group: 'CORE' + n, unit: uid, core: n }, extra));
      y += h;
    }
    groups.push({ id: 'CORE' + n, label: `SPARC core ${n}`, rect: [c.x, c.y, coreW, coreH], cat: 'exec' });
  }

  // ---------------- banda centrale: crossbar, FPU, I/O, clock ----------------
  const CY = 7850, CH = 3700;
  B({ id: 'IOB', label: 'I/O bridge (IOB)', kind: 'logic', cat: 'io', rects: [[MX, CY, 1500, 1800]], subs: ['decodifica indirizzi I/O', 'interrupt esterni', 'registri di controllo'] });
  B({ id: 'JBI', label: 'J-Bus interface (JBI)', kind: 'logic', cat: 'io', rects: [[MX, CY + 1900, 1500, 1800]], subs: ['code DMA', 'PIO', 'sincronizzazione 200 MHz'] });
  B({ id: 'PCX', label: 'Crossbar PCX (core → L2/FPU/IOB)', kind: 'dp', cat: 'xbar', rects: [[MX + 1600, CY, 5600, 1800]], subs: ['code ×2 per destinazione', 'arbitri (il più vecchio vince)', 'mux 8 → 6'] });
  B({ id: 'CPX', label: 'Crossbar CPX (L2/FPU/IOB → core)', kind: 'dp', cat: 'xbar', rects: [[MX + 1600, CY + 1900, 5600, 1800]], subs: ['code ×2 per destinazione', 'arbitri', 'mux 6 → 8'] });
  B({ id: 'FPU', info: 'FPU_T1', label: 'FPU condivisa', kind: 'dp', cat: 'fpu', rects: [[MX + 7300, CY, 1500, 2300]], subs: ['sommatore FPA', 'moltiplicatore FPM', 'divisore FPD'] });
  B({ id: 'CTU', label: 'CTU · PLL · clock', kind: 'pll', cat: 'clock', rects: [[MX + 7300, CY + 2400, 1500, 900]] });
  B({ id: 'EFC', label: 'eFuse', kind: 'logic', cat: 'clock', rects: [[MX + 7300, CY + 3400, 1500, 300]], subs: ['fusibili (core abilitati, n. di serie)'] });

  // ---------------- bus globali (nomi e larghezze dall'RTL) ----------------
  const pcxY0 = CY + 200, cpxY0 = CY + 1900 + 200;
  for (let n = 0; n < 8; n++) {
    const c = coreRect(n), cx = c.x + coreW / 2;
    const entry = MX + 1600 + 350 + n * 680;           // ingresso nel crossbar
    if (c.top) {
      const yE = c.y + coreH;                            // bordo sud del core (LSU)
      buses['pcx_c' + n] = { pts: [[cx - 250, yE - 150], [cx - 250, CY - 120 - n * 12], [entry, CY - 120 - n * 12], [entry, pcxY0 + 300]], bits: 124, name: `spc${n}_pcx_data_pa[123:0] · core ${n} → PCX` };
      buses['cpx_c' + n] = { pts: [[entry + 140, cpxY0 + 300], [entry + 140, CY - 260 - n * 12], [cx + 250, CY - 260 - n * 12], [cx + 250, yE - 150]], bits: 145, name: `cpx_spc${n}_data_cx2[144:0] · CPX → core ${n}` };
    } else {
      const yE = c.y;                                    // bordo nord del core
      buses['pcx_c' + n] = { pts: [[cx - 250, yE + 150], [cx - 250, CY + CH + 120 + (n - 4) * 12], [entry, CY + CH + 120 + (n - 4) * 12], [entry, pcxY0 + 1300]], bits: 124, name: `spc${n}_pcx_data_pa[123:0] · core ${n} → PCX` };
      buses['cpx_c' + n] = { pts: [[entry + 140, cpxY0 + 1300], [entry + 140, CY + CH + 260 + (n - 4) * 12], [cx + 250, CY + CH + 260 + (n - 4) * 12], [cx + 250, yE + 150]], bits: 145, name: `cpx_spc${n}_data_cx2[144:0] · CPX → core ${n}` };
    }
  }
  // crossbar ↔ banchi L2 (i tag stanno vicino al centro)
  const tagMid = { 0: [LX + CW, 7750], 1: [LX + CW, 11650], 2: [RX, 7750], 3: [RX, 11650] };
  for (const b of [0, 1, 2, 3]) {
    const left = b < 2, [tx, ty] = tagMid[b];
    const xbx = left ? MX + 1600 : MX + 7200;          // bordo del crossbar
    const py = pcxY0 + 500 + (b & 1) * 500, cy2 = cpxY0 + 500 + (b & 1) * 500;
    const lane = left ? MX - 80 - (b & 1) * 60 : RX - 120 + (b & 1) * 60;
    buses['pcx_b' + b] = { pts: [[xbx, py], [lane, py], [lane, ty - 300], [tx + (left ? -150 : 150), ty - 300]], bits: 124, name: `pcx_sctag${b}_data_px2[123:0] · PCX → banco ${b}` };
    buses['cpx_b' + b] = { pts: [[tx + (left ? -150 : 150), ty + 300], [lane + (left ? -40 : 40), ty + 300], [lane + (left ? -40 : 40), cy2], [xbx, cy2]], bits: 145, name: `sctag${b}_cpx_data_ca[144:0] · banco ${b} → CPX` };
    // tag ↔ dati, dati ↔ DRAM
    const g = bankGeo[b], x0 = g.x + CW / 2;
    const dataEdge = g.north ? 5150 : 14250, tagEdge = g.north ? 6050 : 13350;
    buses['scd_b' + b] = { pts: [[x0, dataEdge], [x0, tagEdge]], bits: 156, name: `scdata${b}_sctag_decc_c6[155:0] · dati L2 → tag` };
    const dr = g.north ? (b === 0 ? [MX + 300, 1350] : [MX + 8500, 1350]) : (b === 1 ? [MX + 300, 18050] : [MX + 8500, 18050]);
    const bufMid = g.north ? 5600 : 13800, edge = left ? LX + CW : RX;
    buses['dram_b' + b] = { pts: [[dr[0], dr[1]], [dr[0], bufMid], [edge, bufMid]], bits: 156, name: `dram${b}_scbuf_data_r2[127:0]+ecc · DRAM ${b} → L2` };
    buses['wb_b' + b] = { pts: [[edge, bufMid + 200], [dr[0] + (left ? 160 : -160), bufMid + 200], [dr[0] + (left ? 160 : -160), dr[1]]], bits: 64, name: `scbuf${b}_dram_wr_data_r5[63:0] · L2 → DRAM ${b} (scritture)` };
    // DRAM ↔ pad DDR2 (fuori dal die)
    const pad = g.north ? 300 : H - 300;
    buses['ddr' + b] = { pts: [[dr[0] + (left ? 1800 : -1800), dr[1] + (g.north ? -1000 : 1000)], [dr[0] + (left ? 1800 : -1800), pad]], bits: 144, name: `DDR2 canale ${b} · 128 bit + 16 ECC`, offchip: true };
    // JBI → L2 (DMA)
  }
  buses.jbi_l2 = { pts: [[MX, CY + 2800], [MX - 300, CY + 2800], [MX - 300, 10800], [LX + CW, 10800]], bits: 32, name: 'jbi_sctag_req[31:0] · DMA J-Bus → L2' };
  buses.pcx_fpu = { pts: [[MX + 7200, pcxY0 + 800], [MX + 7300, pcxY0 + 800]], bits: 124, name: 'pcx_fpio_data_px2[123:0] · PCX → FPU' };
  buses.cpx_fpu = { pts: [[MX + 7550, CY + 2300], [MX + 7550, cpxY0 + 400], [MX + 7200, cpxY0 + 400]], bits: 145, name: 'fp_cpx_data_ca[144:0] · FPU → CPX' };
  buses.pcx_iob = { pts: [[MX + 1600, pcxY0 + 1300], [MX + 1500, pcxY0 + 1300]], bits: 124, name: 'pcx_iob_data_px2[123:0] · PCX → IOB' };
  buses.cpx_iob = { pts: [[MX + 1300, CY + 1800], [MX + 1300, cpxY0 + 1300], [MX + 1600, cpxY0 + 1300]], bits: 145, name: 'iob_cpx_data_ca[144:0] · IOB → CPX' };
  buses.iob_jbi = { pts: [[MX + 750, CY + 1800], [MX + 750, CY + 1900]], bits: 64, name: 'iob_jbi_pio_data[63:0] · IOB → JBI' };
  buses.jbus = { pts: [[MX, CY + 2300], [300, CY + 2300]], bits: 128, name: 'J-Bus · 128 bit · 200 MHz (verso il bridge PCI)', offchip: true };

  window.DIE_FLOORPLANS.t1_2005 = {
    w: W, h: H,
    padRing: 250,
    geoScale: 0.5,            // celle e transistor alla metà delle dimensioni dei 180 nm
    gateLabel: 'gate = 90 nm',
    short: 'Die T1',
    label: 'UltraSPARC T1 · 90 nm · 9 livelli di metallo in rame',
    blocks, buses, groups,
    clock: { root: [W / 2, 9700], trunk: [[MX + 8050, CY + 2850], [MX + 8050, 9700], [W / 2, 9700]], levels: [4700, 3300, 2350, 1650, 1150, 800] },
    padGroups: [
      ['top', 300, 9700, 'DDR2 canale 0', 'DRAM0'],
      ['top', 9800, 19200, 'DDR2 canale 2', 'DRAM2'],
      ['bottom', 300, 9700, 'DDR2 canale 1', 'DRAM1'],
      ['bottom', 9800, 19200, 'DDR2 canale 3', 'DRAM3'],
      ['left', 300, 19100, 'J-Bus (pad_jbusl)', 'JBI'],
      ['right', 300, 9600, 'J-Bus (pad_jbusr) · SSI', 'JBI'],
      ['right', 9600, 19100, 'CTU · clock · test · eFuse', 'CTU'],
    ],
    offchip: [['DIMM DDR2 ×4 canali', 'DIMM'], ['J-Bus → bridge PCI', 'JBUS'], ['Scheda video / rete / disco', 'IODEV']],
    dimRect: null,
  };
})();
