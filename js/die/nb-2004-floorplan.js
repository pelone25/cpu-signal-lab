/*
 * Planimetria FISICA del die classe NetBurst (~2004, 90 nm, 112 mm², ~10.7 × 10.5 mm).
 * Coordinate in MICROMETRI.
 *
 * Ricostruita: il layout delle maschere non è pubblico. La disposizione ricalca a grandi
 * linee le foto del die della versione a 90 nm: la L2 da 1 MB occupa tutto un lato,
 * il front-end (trace cache, decoder, microcode ROM, BTB) in alto, il motore
 * out-of-order al centro, le ALU veloci incastrate fra scheduler e L1 dati (è il punto
 * più caldo del chip), l'unità virgola mobile/SSE in basso, l'interfaccia FSB sul bordo.
 * Celle e transistor alla scala del nodo 90 nm (geoScale 0.5 rispetto al passo 1).
 *
 * Stadi "Drive": in questa microarchitettura alcuni stadi della pipeline servono solo a
 * portare il segnale lungo un filo. Qui un bus il cui volo non sta in uno stadio da
 * ~250 ps (la frequenza di progetto) riceve 2 o 3 stadi (campo `stages`): il segnale
 * impiega più cicli, ma il filo resta pipelined (un dato nuovo a ogni ciclo).
 */
window.DIE_FLOORPLANS = window.DIE_FLOORPLANS || {};
(function () {
  const W = 10700, H = 10500;
  const blocks = [
    // ---- L2 da 1 MB: tutto il lato sinistro, due metà da 512 KB
    { id: 'L2', label: 'Cache L2 · 1 MB', kind: 'sram', rects: [[300, 300, 3600, 4850], [300, 5350, 3600, 4850]], ways: 8 },
    // ---- fascia alta: front-end
    { id: 'BTB', label: 'BTB · 4K voci', kind: 'sram', rects: [[4000, 300, 600, 1600]], banks: [1, 2] },
    { id: 'ITLB', label: 'ITLB', kind: 'cam', rects: [[4650, 300, 450, 1600]], banks: [1, 2] },
    { id: 'DEC', label: 'Decoder x86 (1 istruzione/ciclo)', kind: 'logic', rects: [[5150, 300, 1000, 1600]], subs: ['allineatore', 'decoder', 'costruttore di tracce'] },
    { id: 'UROM', label: 'Microcode ROM', kind: 'rom', rects: [[6200, 300, 600, 1600]] },
    { id: 'L1I', label: 'Trace cache · 12K µop', kind: 'sram', rects: [[6850, 300, 2500, 1600]], banks: [3, 2], tag: true },
    { id: 'PLL', label: 'PLL · clock', kind: 'pll', rects: [[9400, 300, 1000, 800]] },
    // ---- seconda fascia: dalla trace cache al ROB
    { id: 'FETCH', label: 'TC next-IP · fetch', kind: 'logic', rects: [[4000, 1950, 900, 1600]], subs: ['next IP', 'predittore trace cache', 'Drive'] },
    { id: 'UQ', label: 'Coda µop', kind: 'regfile', rects: [[4950, 1950, 700, 1600]], banks: [1, 2] },
    { id: 'RAT', label: 'Allocatore + rename', kind: 'cam', rects: [[5700, 1950, 1000, 1600]], banks: [1, 2] },
    { id: 'ROB', label: 'Reorder Buffer · 126 µop', kind: 'regfile', rects: [[6750, 1950, 1900, 1600]], banks: [3, 2] },
    { id: 'RET', label: 'Logica di retire', kind: 'logic', rects: [[8700, 1950, 600, 1600]], subs: ['retire', 'eccezioni'] },
    { id: 'APIC', label: 'Local APIC', kind: 'logic', rects: [[9350, 1950, 500, 1600]], subs: ['interrupt'] },
    { id: 'BIU', label: 'Bus Interface · FSB 800', kind: 'logic', rects: [[9900, 1150, 500, 4400]], subs: ['coda richieste', 'write-combining', 'driver FSB quad-pumped'] },
    // ---- terza fascia: scheduler ed esecuzione intera
    { id: 'RS', label: 'Scheduler (5 code)', kind: 'cam', rects: [[4000, 3600, 1700, 2000]], banks: [2, 2] },
    { id: 'RF', label: 'Register file · 128 + 128', kind: 'regfile', rects: [[5750, 3600, 900, 2000]], banks: [1, 2] },
    { id: 'ALU0', label: 'ALU veloce 0 (2× clock)', kind: 'dp', rects: [[6700, 3600, 550, 2000]], subs: ['bypass', 'sommatore', 'logica'] },
    { id: 'ALU1', label: 'ALU veloce 1 (2× clock) + salti', kind: 'dp', rects: [[7300, 3600, 550, 2000]], subs: ['bypass', 'sommatore', 'salti'] },
    { id: 'LOAD', label: 'AGU load', kind: 'dp', rects: [[7900, 3600, 500, 2000]], subs: ['indirizzo', 'segmenti'] },
    { id: 'STORE', label: 'AGU store', kind: 'dp', rects: [[8450, 3600, 500, 2000]], subs: ['indirizzo', 'dato'] },
    { id: 'SB', label: 'Store buffer / MOB · 32+48', kind: 'cam', rects: [[9000, 3600, 850, 2000]], banks: [1, 2] },
    // ---- quarta fascia: memoria dati e SSE
    { id: 'SIMD', label: 'Unità SSE / SSE2 / SSE3 (128 bit)', kind: 'dp', rects: [[4000, 5650, 2650, 1850]], subs: ['registri XMM', 'ALU vettoriale', 'moltiplicatore vett.', 'shuffle'] },
    { id: 'DTLB', label: 'DTLB', kind: 'cam', rects: [[6700, 5650, 600, 1850]], banks: [1, 2] },
    { id: 'L1D', label: 'Cache L1 dati · 16 KB', kind: 'sram', rects: [[7350, 5650, 2500, 1850]], banks: [3, 2], tag: true },
    { id: 'TDIODE', label: 'Diodo termico', kind: 'diode', rects: [[9900, 5650, 500, 600]] },
    // ---- fascia bassa
    { id: 'FPU', label: 'FPU x87 (80 bit)', kind: 'dp', rects: [[4000, 7550, 3300, 2650]], subs: ['stack registri', 'sommatore FP', 'moltiplicatore', 'divisore/radice', 'arrotondamento'] },
    { id: 'L2CTL', label: 'Controllo L2 · prefetcher hardware', kind: 'logic', rects: [[7350, 7550, 3050, 1300]], subs: ['code di miss', 'prefetcher (rileva sequenze)', 'arbitro L2'] },
    { id: 'THERM', label: 'Thermal monitor (TM2)', kind: 'logic', rects: [[7350, 8900, 1500, 1300]], subs: ['sensori', 'riduzione di frequenza e tensione'] },
    { id: 'DFT', label: 'Logica di test (DFT)', kind: 'logic', rects: [[8900, 8900, 1500, 1300]], subs: ['scan', 'BIST memorie'] },
  ];

  const buses = {
    l2_dec: { pts: [[3900, 1100], [5300, 1100]], bits: 256, logic: 3, name: 'L2 → decoder x86 (linea 256 bit)' },
    dec_tc: { pts: [[6000, 800], [7000, 800]], bits: 128, logic: 4, name: 'decoder → trace cache (µop costruite)' },
    l1i_fetch: { pts: [[7000, 1700], [7000, 1925], [4450, 1925], [4450, 2300]], bits: 192, logic: 5, name: 'trace cache → fetch (3 µop)' },
    btb_fetch: { pts: [[4300, 1700], [4300, 2300]], bits: 32, logic: 5, name: 'BTB → next IP (indirizzo predetto)' },
    fetch_uq: { pts: [[4900, 2700], [5000, 2700]], bits: 192, name: 'fetch → coda µop' },
    uq_rat: { pts: [[5600, 2750], [5800, 2750]], bits: 192, name: 'coda µop → allocatore' },
    rat_rob: { pts: [[6600, 2900], [6900, 2900]], bits: 96, name: 'allocatore → ROB' },
    rat_rs: { pts: [[6200, 3500], [6200, 3580], [4850, 3580], [4850, 3800]], bits: 192, name: 'rename → scheduler' },
    rs_ALU0: { pts: [[5600, 3800], [6975, 3800]], bits: 64, logic: 3, name: 'dispatch porta 0 → ALU veloce 0' },
    rs_ALU1: { pts: [[5600, 3900], [7575, 3900]], bits: 64, logic: 3, name: 'dispatch porta 1 → ALU veloce 1' },
    rs_LOAD: { pts: [[5600, 4000], [8150, 4000]], bits: 64, logic: 3, name: 'dispatch porta 2 → load' },
    rs_STORE: { pts: [[5600, 4100], [8700, 4100]], bits: 64, logic: 3, name: 'dispatch porta 3 → store' },
    rs_FPU: { pts: [[4400, 5500], [4400, 7800]], bits: 64, logic: 3, name: 'dispatch porta 1 → FPU' },
    rs_SIMD: { pts: [[5200, 5500], [5200, 6000]], bits: 128, logic: 3, name: 'dispatch porta 1 → SSE' },
    ALU0_rob: { pts: [[6950, 3650], [6950, 3400]], bits: 40, name: 'writeback ALU0 → ROB' },
    ALU1_rob: { pts: [[7550, 3650], [7550, 3400]], bits: 40, name: 'writeback ALU1 → ROB' },
    LOAD_rob: { pts: [[8150, 3650], [8150, 3400]], bits: 40, name: 'writeback load → ROB' },
    STORE_rob: { pts: [[8700, 3650], [8700, 3590], [8550, 3590], [8550, 3400]], bits: 40, name: 'completamento store → ROB' },
    FPU_rob: { pts: [[6675, 7700], [6675, 3575], [6850, 3575], [6850, 3400]], bits: 40, name: 'writeback FPU → ROB' },
    SIMD_rob: { pts: [[6400, 6000], [6630, 6000], [6630, 3590], [6800, 3590], [6800, 3400]], bits: 40, name: 'writeback SSE → ROB' },
    rob_ret: { pts: [[8500, 2700], [8750, 2700]], bits: 48, logic: 3, name: 'ROB → retire' },
    ret_rf: { pts: [[9000, 3500], [9000, 3565], [6200, 3565], [6200, 3700]], bits: 32, name: 'retire → register file' },
    ret_sb: { pts: [[9200, 3500], [9200, 3800]], bits: 64, name: 'retire → store buffer' },
    load_l1d: { pts: [[8150, 5500], [8150, 5900]], bits: 64, logic: 5, name: 'load ↔ L1D' },
    sb_l1d: { pts: [[9400, 5500], [9400, 5900]], bits: 64, logic: 5, name: 'store buffer → L1D' },
    l1d_l2: { pts: [[7600, 7400], [7600, 7525], [3900, 7525]], bits: 256, name: 'L1D ↔ L2 (linea 256 bit)' },
    l2_biu: { pts: [[3900, 5625], [10150, 5625], [10150, 5500]], bits: 64, name: 'L2 ↔ BIU' },
    fsb: { pts: [[10400, 3000], [10630, 3000]], bits: 64, offchip: true, name: 'FSB 800 MT/s → pad (verso il northbridge)' },
    clk: { pts: [[10630, 700], [10400, 700]], bits: 1, offchip: true, name: 'BCLK 200 MHz dal pad' },
    biu_apic: { pts: [[9900, 2700], [9850, 2700]], bits: 8, name: 'BIU → APIC (interrupt)' },
    apic_fetch: { pts: [[9600, 1950], [9600, 1912], [4750, 1912], [4750, 2300]], bits: 4, name: 'APIC → fetch (risveglio)' },
    sb_biu: { pts: [[9850, 4400], [9900, 4400]], bits: 64, name: 'store buffer → write-combining' },
    ALU1_fetch: { pts: [[7575, 3650], [7575, 3585], [4700, 3585], [4700, 3300]], bits: 32, logic: 2, name: 'REDIRECT: salto sbagliato → next IP' },
  };

  // Stadi Drive: quanti stadi servono al filo perché ognuno stia in ~250 ps
  // (FO4 22 ps, registro 2 FO4, volo 60 ps/mm: le stesse costanti di js/cpus/nb-2004.js)
  const len = (p) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; };
  for (const n in buses) {
    const b = buses[n];
    if (b.offchip) continue;
    const fixed = ((b.logic ?? 2) + 2) * 0.022, wire = len(b.pts) * 0.00006;
    if (fixed + wire > 0.250) b.stages = Math.ceil(wire / (0.250 - fixed));
    if (b.stages > 1) b.name += ` · ${b.stages} stadi Drive`;
  }

  window.DIE_FLOORPLANS.nb_2004 = {
    w: W, h: H,
    padRing: 250,
    geoScale: 0.5,
    gateLabel: 'gate = 50 nm (nodo 90 nm)',
    short: 'Die NetBurst',
    label: 'Classe NetBurst · 90 nm · 7 livelli di metallo in rame',
    blocks, buses,
    clock: { root: [5350, 5250], trunk: [[9450, 1100], [9450, 5250], [5350, 5250]], levels: [2600, 1850, 1300, 920, 650, 460] },
    padGroups: [
      ['right', 1150, 5550, 'FSB 800 MT/s dati/indirizzi', 'BIU'],
      ['right', 300, 1100, 'BCLK / PLL', 'PLL'],
      ['top', 300, 10400, 'VCC / VSS', null],
      ['bottom', 300, 10400, 'VCC / VSS', null],
      ['left', 300, 10200, 'VCC / VSS / test', null],
      ['right', 5550, 10200, 'controllo bus / VCC', 'BIU'],
    ],
    offchip: [['Northbridge (MCH)', 'NB'], ['RAM DDR2', 'RAM'], ['GPU (PCI Express)', 'PIX'], ['Disco SATA', 'DISK']],
  };
})();
