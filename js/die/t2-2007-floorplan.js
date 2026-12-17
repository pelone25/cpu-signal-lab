/*
 * Planimetria FISICA del die UltraSPARC T2 / OpenSPARC T2 (65 nm, 342 mm², ~18.6 × 18.4 mm).
 * Coordinate in MICROMETRI.
 *
 * Cosa viene dal progetto originale (RTL OpenSPARC T2, design/sys/iop/cpu/rtl/cpu.v e moduli):
 *   - i blocchi e la loro quantità: 8 × spc, ccx, 8 × l2t / l2d / l2b, 4 × mcu,
 *     fsr_left / fsr_right / fsr_bottom (SerDes FB-DIMM), ncu, sii, sio, niu (mac, rdp, rtx, tds),
 *     esr (SerDes Ethernet), dmu, peu, psr (SerDes PCI-Express), ccu, tcu, efu, rst, mio, db0/db1
 *   - i lati: nel crossbar spc0/1/4/5 e sctag0/1/4/5 sono "PINDEF:TOP", spc2/3/6/7 e
 *     sctag2/3/6/7 "PINDEF:BOT"; fsr_left serve mcu0 e mcu1, fsr_right mcu2 e un canale di mcu3,
 *     fsr_bottom l'altro canale di mcu3; NIU e DMU arrivano al SII/SIO dal basso ("PINDEF:BOT")
 *   - i nomi e le larghezze dei bus: spc0_pcx_data_pa[129:0], cpx_spc0_data_cx2[145:0],
 *     pcx_sctag0_data_px2[129:0], sctag0_cpx_data_ca[145:0], l2d_l2t_decc_c6[155:0],
 *     mcu_l2b_data_r3[127:0] + ecc[27:0], l2b0_mcu_wr_data_r5[63:0], fsr0_mcu_data[167:0] (14 linee
 *     × 12 bit verso il chip), mcu_fsr0_data[119:0] (10 linee × 12 bit verso i DIMM),
 *     sii_l2t0_req[31:0], niu_sii_data[127:0], dmu_sii_data[127:0], pcx_fpio_data_px2[129:0] (→ NCU),
 *     io_cpx_data_ca[145:0], ncu_dmu_pio_data[63:0]
 *   - i cicli di trasmissione del crossbar: PQ PA PX1 PX2 e CQ CA CX1 CX2 (SoC spec §2.1.10):
 *     i fili lunghi verso le destinazioni sono divisi in 2 stadi
 * Cosa è ricostruito: le coordinate esatte (il layout GDS non è pubblico) seguono la foto del die
 * e i lati indicati nell'RTL: core in due file da quattro, L2 e crossbar nella fascia centrale,
 * controller di memoria e SerDes FB-DIMM ai lati, rete e PCI-Express lungo il bordo inferiore.
 * Il contenuto delle celle è generato con le dimensioni del nodo 65 nm (geoScale 0.36 rispetto
 * ai 180 nm del passo 1).
 */
window.DIE_FLOORPLANS = window.DIE_FLOORPLANS || {};
(function () {
  const W = 18600, H = 18400;
  const blocks = [], buses = {}, groups = [];
  const B = (o) => { blocks.push(o); return o; };

  // ---------------- righe e colonne ----------------
  const TOP = [350, 4250], MID = [4350, 11650], BOT = [11750, 15650], IO = [15750, 18050];
  const CX0 = 1200, CORE_W = 3975, CGAP = 100;
  const coreX = (i) => CX0 + i * (CORE_W + CGAP);
  // posizione dei core: in alto 0 1 4 5, in basso 2 3 6 7 (lati del crossbar nell'RTL)
  const CORE_POS = { 0: [0, true], 1: [1, true], 4: [2, true], 5: [3, true], 2: [0, false], 3: [1, false], 6: [2, false], 7: [3, false] };

  // ---------------- 8 core SPARC ----------------
  // unità dall'esterno del chip verso la fascia centrale (il gasket parla col crossbar)
  const UNITS = [
    ['ICACHE', 'L1 istruzioni 16 KB · 8 vie', 'sram', 'front', 12, { banks: [8, 2], tag: true }],
    ['ITLB', 'ITLB 64 voci', 'cam', 'front', 3, { banks: [2, 1] }],
    ['IFU', 'IFU: fetch · buffer istruzioni · Pick · Decode', 'logic', 'front', 9, { subs: ['buffer istruzioni ×8', 'Pick TG0', 'Pick TG1', 'decode + conflitti'] }],
    ['IRF0', 'Register file interi · gruppo 0', 'regfile', 'exec', 5, { banks: [4, 1] }],
    ['EXU0', 'EXU0 · unità intera del gruppo 0', 'dp', 'exec', 6, { subs: ['bypass', 'ALU 64 bit', 'shifter'] }],
    ['EXU1', 'EXU1 · unità intera del gruppo 1', 'dp', 'exec', 6, { subs: ['bypass', 'ALU 64 bit', 'shifter'] }],
    ['IRF1', 'Register file interi · gruppo 1', 'regfile', 'exec', 5, { banks: [4, 1] }],
    ['FGU', 'FGU: virgola mobile · VIS · MUL · DIV', 'dp', 'fpu', 10, { subs: ['FRF', 'FPX somma/molt.', 'FGX VIS', 'FPD divisore'] }],
    ['SPU', 'SPU (crittografia)', 'logic', 'exec', 4, { subs: ['MAU modulare', 'cifrari (DES/AES/RC4)', 'hash (MD5/SHA)'] }],
    ['TLU', 'Trap logic', 'logic', 'ooo', 3, { subs: ['stack trap', 'interrupt'] }],
    ['MMU', 'MMU · tablewalk hardware', 'logic', 'mem', 3, { subs: ['tablewalk ×4'] }],
    ['DCACHE', 'L1 dati 8 KB · 4 vie', 'sram', 'mem', 9, { banks: [4, 1], tag: true }],
    ['DTLB', 'DTLB 128 voci', 'cam', 'mem', 4, { banks: [4, 1] }],
    ['STB', 'Store buffer 64 voci (8 per thread)', 'cam', 'mem', 3, { banks: [4, 1] }],
    ['LSU', 'LSU · load miss queue', 'logic', 'mem', 4, { subs: ['LMQ', 'conflitti di accesso'] }],
    ['GKT', 'Gasket · interfaccia crossbar', 'logic', 'mem', 3, { subs: ['code PCX', 'ritorni CPX'] }],
  ];
  const coreH = TOP[1] - TOP[0];
  const unitSum = UNITS.reduce((a, u) => a + u[4], 0);
  const coreRect = (n) => { const [i, top] = CORE_POS[n]; return { x: coreX(i), y: top ? TOP[0] : BOT[0], top }; };
  for (let n = 0; n < 8; n++) {
    const c = coreRect(n);
    const order = c.top ? UNITS : UNITS.slice().reverse();
    let y = c.y;
    for (const [uid, label, kind, cat, hw, extra] of order) {
      const h = Math.round(coreH * hw / unitSum);
      B(Object.assign({ id: `C${n}_${uid}`, label, kind, cat, rects: [[c.x, y, CORE_W, h - 20]], group: 'CORE' + n, unit: uid, core: n }, extra));
      y += h;
    }
    groups.push({ id: 'CORE' + n, label: `SPARC core ${n} · 8 thread`, rect: [c.x, c.y, CORE_W, coreH], cat: 'exec' });
  }

  // ---------------- fascia centrale: MCU, L2, crossbar ----------------
  // banchi: 0,1 in alto a sinistra, 2,3 in basso a sinistra, 4,5 in alto a destra, 6,7 in basso a destra
  const half = (MID[1] - MID[0] - 100) / 2;                 // 3600
  const bankY = (b) => { const q = b & 3, hi = q < 2; const y0 = hi ? MID[0] : MID[0] + half + 100; return y0 + (q & 1) * (half / 2 + 50); };
  const bankH = half / 2 - 50;                               // 1750
  const SIDE = {
    L: { mcu: [1200, 1100], l2b: [2400, 500], l2d: [3000, 3000], l2t: [6100, 1200] },
    R: { mcu: [16300, 1100], l2b: [15700, 500], l2d: [12600, 3000], l2t: [11300, 1200] },
  };
  for (let b = 0; b < 8; b++) {
    const S = b < 4 ? SIDE.L : SIDE.R, y = bankY(b);
    B({ id: 'L2D' + b, label: `L2 dati · banco ${b}`, kind: 'sram', cat: 'mem', rects: [[S.l2d[0], y, S.l2d[1], bankH]], banks: [8, 2], ways: 16, group: 'L2' + b });
    B({ id: 'L2T' + b, label: `L2 tag · banco ${b}`, kind: 'logic', cat: 'mem', rects: [[S.l2t[0], y, S.l2t[1], bankH]], subs: ['tag 16 vie', 'directory L1', 'miss buffer 32', 'pipeline C1–C8'], group: 'L2' + b });
    B({ id: 'L2B' + b, label: `L2 buffer · banco ${b}`, kind: 'logic', cat: 'mem', rects: [[S.l2b[0], y, S.l2b[1], bankH]], subs: ['fill ×8', 'write-back ×8', 'DMA'], group: 'L2' + b });
    const gx = Math.min(S.l2d[0], S.l2t[0], S.l2b[0]), gx1 = Math.max(S.l2d[0] + S.l2d[1], S.l2t[0] + S.l2t[1], S.l2b[0] + S.l2b[1]);
    groups.push({ id: 'L2' + b, label: `Cache L2 · banco ${b} · 512 KB`, rect: [gx, y, gx1 - gx, bankH], cat: 'mem' });
  }
  for (let m = 0; m < 4; m++) {
    const S = m < 2 ? SIDE.L : SIDE.R, y = MID[0] + (m & 1) * (half + 100);
    B({ id: 'MCU' + m, label: `MCU ${m} · controller FB-DIMM (banchi ${2 * m}-${2 * m + 1})`, kind: 'logic', cat: 'io', rects: [[S.mcu[0], y, S.mcu[1], half]], subs: ['coda letture RRQ', 'coda scritture WRQ', 'scheduler DRAM', 'frame FB-DIMM · CRC', 'ECC'] });
  }
  const CXL = 7400, CXW = 3800;
  B({ id: 'NCU', label: 'NCU · non-cacheable unit', kind: 'logic', cat: 'io', rects: [[CXL, MID[0], CXW, 1000]], subs: ['decodifica I/O', 'interrupt (mondo)', 'registri di sistema'] });
  B({ id: 'PCX', label: 'Crossbar PCX (core → L2 / NCU)', kind: 'dp', cat: 'xbar', rects: [[CXL, MID[0] + 1100, CXW, 2500]], subs: ['code per destinazione', 'arbitri (il più vecchio vince)', 'mux 8 → 9', 'ripetitori PX1/PX2'] });
  B({ id: 'CPX', label: 'Crossbar CPX (L2 / NCU → core)', kind: 'dp', cat: 'xbar', rects: [[CXL, MID[0] + 3700, CXW, 2500]], subs: ['code per destinazione', 'arbitri', 'mux 9 → 8', 'ripetitori CX1/CX2'] });
  B({ id: 'SII', label: 'SII · ingresso DMA in L2', kind: 'logic', cat: 'io', rects: [[CXL, MID[0] + 6300, CXW / 2 - 50, 1000]], subs: ['code NIU', 'code DMU', 'ordinamento PCIe'] });
  B({ id: 'SIO', label: 'SIO · uscita DMA dalla L2', kind: 'logic', cat: 'io', rects: [[CXL + CXW / 2 + 50, MID[0] + 6300, CXW / 2 - 50, 1000]], subs: ['ritorni NIU', 'ritorni DMU'] });

  // ---------------- bordi: SerDes, I/O, clock ----------------
  B({ id: 'FSR_L', label: 'SerDes FB-DIMM sinistra (canali 0-3)', kind: 'strip', cat: 'io', rects: [[300, MID[0], 800, MID[1] - MID[0]]] });
  B({ id: 'FSR_R', label: 'SerDes FB-DIMM destra (canali 4-6)', kind: 'strip', cat: 'io', rects: [[17500, MID[0], 800, MID[1] - MID[0]]] });
  B({ id: 'ESR', label: 'SerDes Ethernet (XAUI ×2)', kind: 'strip', cat: 'io', rects: [[300, BOT[0], 800, IO[1] - BOT[0]]] });
  B({ id: 'MIO', label: 'MIO · I/O lenti, boot, test', kind: 'logic', cat: 'clock', rects: [[300, TOP[0], 800, coreH]], subs: ['SSI (boot ROM)', 'JTAG', 'pin di reset'] });
  B({ id: 'DBG', label: 'Debug (db0 · db1)', kind: 'logic', cat: 'clock', rects: [[17500, TOP[0], 800, coreH]], subs: ['porta debug', 'trigger'] });
  B({ id: 'EFU', label: 'eFuse', kind: 'logic', cat: 'clock', rects: [[17500, BOT[0], 800, 1900]], subs: ['thread abilitati', 'numero di serie'] });
  B({ id: 'RST', label: 'Reset', kind: 'logic', cat: 'clock', rects: [[17500, BOT[0] + 2000, 800, 1900]], subs: ['sequenza di reset'] });
  const ioH = IO[1] - IO[0];
  B({ id: 'MAC', label: 'MAC Ethernet 10 Gb ×2', kind: 'logic', cat: 'io', rects: [[1200, IO[0], 1500, ioH]], subs: ['MAC 0', 'MAC 1', 'PCS XAUI'], group: 'NIU' });
  B({ id: 'RDP', label: 'NIU · ricezione (RDP)', kind: 'logic', cat: 'io', rects: [[2800, IO[0], 1500, ioH]], subs: ['classificatore pacchetti', 'TCAM', 'DMA ricezione ×16'], group: 'NIU' });
  B({ id: 'RTX', label: 'NIU · code (RTX)', kind: 'sram', cat: 'io', rects: [[4400, IO[0], 1500, ioH]], banks: [4, 2], group: 'NIU' });
  B({ id: 'TDS', label: 'NIU · trasmissione (TDS)', kind: 'logic', cat: 'io', rects: [[6000, IO[0], 1500, ioH]], subs: ['DMA trasmissione ×16', 'checksum'], group: 'NIU' });
  groups.push({ id: 'NIU', label: 'NIU · rete 2 × 10 Gb', rect: [1200, IO[0], 6300, ioH], cat: 'io' });
  B({ id: 'DMU', label: 'DMU · gestione DMA PCI-Express', kind: 'logic', cat: 'io', rects: [[7600, IO[0], 2100, ioH]], subs: ['IOMMU', 'interrupt MSI', 'riassemblaggio TLP'] });
  B({ id: 'PEU', label: 'PEU · PCI-Express x8', kind: 'logic', cat: 'io', rects: [[9800, IO[0], 1600, ioH]], subs: ['transaction layer', 'data link', 'MAC fisico'] });
  B({ id: 'PSR', label: 'SerDes PCI-Express (8 linee)', kind: 'strip', cat: 'io', rects: [[11500, IO[0], 1400, ioH]] });
  B({ id: 'CCU', label: 'CCU · PLL · clock', kind: 'pll', cat: 'clock', rects: [[13000, IO[0], 900, ioH]] });
  B({ id: 'TCU', label: 'TCU · test e scan', kind: 'logic', cat: 'clock', rects: [[14000, IO[0], 1500, ioH]], subs: ['JTAG', 'catene di scan', 'MBIST'] });
  B({ id: 'FSR_B', label: 'SerDes FB-DIMM sotto (canale 7)', kind: 'strip', cat: 'io', rects: [[15600, IO[0], 2700, ioH]] });

  // titoli di sezione per la vista d'insieme
  for (const id of ['NCU', 'PCX', 'CPX', 'SII', 'SIO']) blocks.find((b) => b.id === id).group = 'XBAR';
  groups.push({ id: 'XBAR', label: 'Crossbar CCX · NCU · SII/SIO', rect: [CXL, MID[0], CXW, MID[1] - MID[0]], cat: 'xbar' });
  for (const [id, g] of [['MCU0', 'MEML'], ['MCU1', 'MEML'], ['FSR_L', 'MEML'], ['MCU2', 'MEMR'], ['MCU3', 'MEMR'], ['FSR_R', 'MEMR'], ['DMU', 'PCIE'], ['PEU', 'PCIE'], ['PSR', 'PCIE']]) blocks.find((b) => b.id === id).group = g;
  groups.push({ id: 'MEML', label: 'MCU 0-1 · FB-DIMM', rect: [300, MID[0], 2000, MID[1] - MID[0]], cat: 'io' });
  groups.push({ id: 'MEMR', label: 'MCU 2-3 · FB-DIMM', rect: [16300, MID[0], 2000, MID[1] - MID[0]], cat: 'io' });
  groups.push({ id: 'PCIE', label: 'PCI-Express x8', rect: [7600, IO[0], 5300, ioH], cat: 'io' });

  // ---------------- bus globali (nomi e larghezze dall'RTL) ----------------
  const PCX_Y = MID[0] + 1100, CPX_Y = MID[0] + 3700;
  const entry = (n) => CXL + 250 + n * 440;
  for (let n = 0; n < 8; n++) {
    const c = coreRect(n), cx = c.x + CORE_W / 2, e = entry(n);
    if (c.top) {
      const yE = c.y + coreH, lane = TOP[1] + 30 + n * 8;
      buses['pcx_c' + n] = { pts: [[cx - 300, yE - 120], [cx - 300, lane], [e, lane], [e, PCX_Y + 250]], bits: 130, name: `spc${n}_pcx_data_pa[129:0] · core ${n} → PCX` };
      buses['cpx_c' + n] = { pts: [[e + 160, CPX_Y + 250], [e + 160, lane + 40], [cx + 300, lane + 40], [cx + 300, yE - 120]], bits: 146, stages: 2, name: `cpx_spc${n}_data_cx2[145:0] · CPX → core ${n} (CX1 CX2)` };
    } else {
      const yE = c.y, lane = BOT[0] - 30 - n * 8;
      buses['pcx_c' + n] = { pts: [[cx - 300, yE + 120], [cx - 300, lane], [e, lane], [e, PCX_Y + 2250]], bits: 130, name: `spc${n}_pcx_data_pa[129:0] · core ${n} → PCX` };
      buses['cpx_c' + n] = { pts: [[e + 160, CPX_Y + 2250], [e + 160, lane - 40], [cx + 300, lane - 40], [cx + 300, yE + 120]], bits: 146, stages: 2, name: `cpx_spc${n}_data_cx2[145:0] · CPX → core ${n} (CX1 CX2)` };
    }
  }
  for (let b = 0; b < 8; b++) {
    const left = b < 4, S = left ? SIDE.L : SIDE.R, y = bankY(b), ym = y + bankH / 2;
    const edge = left ? CXL : CXL + CXW;                     // bordo del crossbar
    const tagIn = left ? S.l2t[0] + S.l2t[1] : S.l2t[0];     // lato del tag verso il crossbar
    const q = b & 3, py = PCX_Y + 300 + q * 500, cy = CPX_Y + 300 + q * 500;
    const lx = left ? CXL - 60 - q * 12 : CXL + CXW + 60 + q * 12;
    buses['pcx_b' + b] = { pts: [[edge, py], [lx, py], [lx, ym - 250], [tagIn, ym - 250]], bits: 130, stages: 2, name: `pcx_sctag${b}_data_px2[129:0] · PCX → banco ${b} (PX1 PX2)` };
    buses['cpx_b' + b] = { pts: [[tagIn, ym + 250], [lx + (left ? -30 : 30), ym + 250], [lx + (left ? -30 : 30), cy], [edge, cy]], bits: 146, name: `sctag${b}_cpx_data_ca[145:0] · banco ${b} → CPX` };
    // tag ↔ dati, dati ↔ buffer ↔ MCU
    const dIn = left ? S.l2d[0] + S.l2d[1] : S.l2d[0];
    buses['scd_b' + b] = { pts: [[dIn, ym], [tagIn + (left ? -S.l2t[1] : S.l2t[1]), ym]], bits: 156, name: `l2d${b}_l2t_decc_c6[155:0] · dati L2 → tag` };
    const m = b >> 1, mEdge = left ? S.mcu[0] + S.mcu[1] : S.mcu[0], bIn = left ? S.l2b[0] : S.l2b[0] + S.l2b[1];
    const bOut = left ? S.l2b[0] + S.l2b[1] : S.l2b[0], dOut = left ? S.l2d[0] : S.l2d[0] + S.l2d[1];
    buses['mcu_b' + b] = { pts: [[mEdge, ym - 200], [bIn, ym - 200], [bOut, ym - 200], [dOut, ym - 200]], bits: 156, name: `mcu${m}_l2b${b}_data_r3[127:0]+ecc[27:0] · MCU ${m} → banco ${b}` };
    buses['wb_b' + b] = { pts: [[bIn, ym + 200], [mEdge, ym + 200]], bits: 64, name: `l2b${b}_mcu_wr_data_r5[63:0] · banco ${b} → MCU ${m} (scritture)` };
    buses['sii_b' + b] = { pts: [[CXL + CXW / 4 + (left ? -80 : 80) - q * 30, MID[0] + 6300], [CXL + CXW / 4 + (left ? -80 : 80) - q * 30, MID[0] + 6250 - q * 15], [left ? CXL - 160 - q * 12 : CXL + CXW + 160 + q * 12, MID[0] + 6250 - q * 15], [left ? CXL - 160 - q * 12 : CXL + CXW + 160 + q * 12, ym + 500], [tagIn, ym + 500]], bits: 32, name: `sii_l2t${b}_req[31:0] · DMA → banco ${b}` };
  }
  // MCU ↔ SerDes FB-DIMM (sul die) → pin
  for (let m = 0; m < 4; m++) {
    const left = m < 2, S = left ? SIDE.L : SIDE.R, y = MID[0] + (m & 1) * (half + 100) + half / 2;
    const x0 = left ? S.mcu[0] : S.mcu[0] + S.mcu[1], xs = left ? 700 : 17900, pad = left ? 300 : 18300;
    buses['fbd_s' + m] = { pts: [[x0, y - 300], [xs, y - 300], [pad, y - 300]], bits: 120, name: `mcu${m}_fsr_data[119:0] · FB-DIMM verso i DIMM (10 linee × 12 bit, 4.0 Gb/s)`, offchip: true };
    buses['fbd_n' + m] = { pts: [[pad, y + 300], [xs, y + 300], [x0, y + 300]], bits: 168, name: `fsr_mcu${m}_data[167:0] · FB-DIMM dai DIMM (14 linee × 12 bit)`, offchip: true };
  }
  // NCU ↔ crossbar, NCU → DMU, I/O → SII
  buses.pcx_ncu = { pts: [[CXL + 1200, PCX_Y], [CXL + 1200, MID[0] + 1000]], bits: 130, stages: 2, name: 'pcx_fpio_data_px2[129:0] · PCX → NCU' };
  buses.cpx_ncu = { pts: [[CXL + 2600, MID[0] + 1000], [CXL + 2600, CPX_Y + 100], [CXL + CXW - 300, CPX_Y + 100]], bits: 146, name: 'io_cpx_data_ca[145:0] · NCU → CPX' };
  buses.ncu_dmu = { pts: [[CXL + CXW - 150, MID[0] + 500], [CXL + CXW + 40, MID[0] + 500], [CXL + CXW + 40, MID[1] + 40], [8700, MID[1] + 40], [8700, IO[0]]], bits: 64, stages: 2, name: 'ncu_dmu_pio_data[63:0] · NCU → DMU (comandi PIO)' };
  buses.dmu_peu = { pts: [[9700, IO[0] + 1150], [9800, IO[0] + 1150]], bits: 128, name: 'DMU → PEU · pacchetti TLP' };
  buses.dmu_sii = { pts: [[8400, IO[0]], [8400, MID[1] - 500], [CXL + 900, MID[1] - 500], [CXL + 900, MID[0] + 7300]], bits: 128, stages: 2, name: 'dmu_sii_data[127:0] · DMA PCI-Express → SII' };
  buses.niu_sii = { pts: [[6750, IO[0]], [6750, MID[1] + 80], [CXL + 300, MID[1] + 80], [CXL + 300, MID[0] + 7300]], bits: 128, stages: 2, name: 'niu_sii_data[127:0] · DMA rete → SII' };
  buses.pcie = { pts: [[11400, IO[0] + 1150], [11500, IO[0] + 1150], [12200, IO[0] + 1150], [12200, H - 300]], bits: 8, name: 'PCI-Express x8 · 2.5 Gb/s per linea', offchip: true };
  buses.xaui0 = { pts: [[300, IO[0] + 600], [700, IO[0] + 600], [1200, IO[0] + 600]], bits: 4, name: 'XAUI 0 · Ethernet 10 Gb/s (4 linee)', offchip: true };
  buses.xaui1 = { pts: [[300, IO[0] + 1700], [700, IO[0] + 1700], [1200, IO[0] + 1700]], bits: 4, name: 'XAUI 1 · Ethernet 10 Gb/s (4 linee)', offchip: true };

  window.DIE_FLOORPLANS.t2_2007 = {
    w: W, h: H,
    padRing: 250,
    geoScale: 0.36,           // celle e transistor a 65 nm (0.36 × le dimensioni dei 180 nm)
    gateLabel: 'gate = 65 nm',
    short: 'Die T2',
    label: 'UltraSPARC T2 · 65 nm · 11 livelli di metallo in rame',
    blocks, buses, groups,
    clock: { root: [W / 2, 9200], trunk: [[13450, IO[0]], [13450, MID[1] + 160], [W / 2, MID[1] + 160], [W / 2, 9200]], levels: [4600, 3200, 2250, 1600, 1100, 760] },
    padGroups: [
      ['left', MID[0], MID[1], 'FB-DIMM canali 0-3', 'FSR_L'],
      ['left', BOT[0], IO[1], 'Ethernet XAUI ×2', 'ESR'],
      ['left', TOP[0], TOP[1], 'boot · JTAG · reset', 'MIO'],
      ['right', MID[0], MID[1], 'FB-DIMM canali 4-6', 'FSR_R'],
      ['right', TOP[0], TOP[1], 'debug', 'DBG'],
      ['bottom', 11500, 12900, 'PCI-Express x8', 'PSR'],
      ['bottom', 15600, 18300, 'FB-DIMM canale 7', 'FSR_B'],
      ['bottom', 13000, 13900, 'clock di riferimento', 'CCU'],
    ],
    offchip: [['FB-DIMM ×8 canali', 'DIMM'], ['Rete 10 Gb ×2', 'ETH'], ['PCI-Express → dischi / video', 'IODEV']],
    dimRect: null,
  };
})();
