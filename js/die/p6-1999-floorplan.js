/*
 * Planimetria FISICA del die classe P6 (~1999, 180 nm, ~10.4 × 10.2 mm).
 * Coordinate in MICROMETRI (µm), origine in alto a sinistra del die.
 *
 * La disposizione delle sezioni ricalca le foto del die dell'epoca (L2 on-die
 * che occupa la parte bassa, front-end in alto, unità di esecuzione al centro);
 * il contenuto di ogni sezione è generato proceduralmente con strutture reali
 * (celle SRAM 6T, standard cell CMOS, ROM NOR, datapath bit-slice...).
 *
 * kind: sram | cam | regfile | rom | logic | dp (datapath) | pll | diode
 * buses: fili globali sui metalli alti (M4/M5) che collegano le sezioni.
 *        logic: profondità della logica dello stadio che pilota il bus, in FO4
 *        (se assente: solo driver/ricevitore, cpu.timing.busLogicFO4).
 *        Le chiavi coincidono con i segmenti emessi dal simulatore.
 */
window.DIE_FLOORPLANS = window.DIE_FLOORPLANS || {};
window.DIE_FLOORPLANS.p6_1999 = {
  w: 10400,
  h: 10200,
  padRing: 250,
  label: 'Die classe P6 · 180 nm · 6 livelli di metallo',
  blocks: [
    // ---- fascia alta: front-end
    { id: 'L1I', label: 'Cache L1 istruzioni', kind: 'sram', rects: [[300, 300, 2400, 1600]], banks: [3, 2], tag: true },
    { id: 'ITLB', label: 'ITLB', kind: 'cam', rects: [[2750, 300, 600, 1600]], banks: [1, 2] },
    { id: 'BTB', label: 'Branch Target Buffer', kind: 'sram', rects: [[3400, 300, 1500, 1600]], banks: [2, 2] },
    { id: 'FETCH', label: 'Fetch (IFU)', kind: 'logic', rects: [[4950, 300, 1350, 1600]], subs: ['buffer prefetch', 'decoder lunghezza', 'allineatore'] },
    { id: 'DEC', label: 'Decoder x86 → µop', kind: 'logic', rects: [[6350, 300, 1950, 1600]], subs: ['decoder complesso', 'decoder semplice 1', 'decoder semplice 2', 'coda µop'] },
    { id: 'UROM', label: 'Microcode ROM', kind: 'rom', rects: [[8350, 300, 950, 1600]] },
    { id: 'PLL', label: 'PLL · clock', kind: 'pll', rects: [[9350, 300, 750, 1600]] },
    // ---- fascia centrale: motore out-of-order
    { id: 'RAT', label: 'Register Alias Table', kind: 'cam', rects: [[300, 1950, 1200, 1700]], banks: [1, 2] },
    { id: 'ROB', label: 'Reorder Buffer', kind: 'regfile', rects: [[1550, 1950, 2800, 1700]], banks: [3, 2] },
    { id: 'RS', label: 'Reservation Station', kind: 'cam', rects: [[4400, 1950, 2000, 1700]], banks: [2, 2] },
    { id: 'RF', label: 'Register File', kind: 'regfile', rects: [[6450, 1950, 1050, 1700]], banks: [1, 2] },
    { id: 'RET', label: 'Logica di retire', kind: 'logic', rects: [[7550, 1950, 850, 1700]], subs: ['controllo retire', 'eccezioni'] },
    { id: 'APIC', label: 'Local APIC', kind: 'logic', rects: [[8450, 1950, 650, 1700]], subs: ['controller interrupt'] },
    { id: 'BIU', label: 'Bus Interface Unit', kind: 'logic', rects: [[9150, 1950, 950, 3750]], subs: ['coda richieste', 'write-combining', 'driver FSB'] },
    // ---- fascia esecuzione
    { id: 'ALU0', label: 'ALU 0 (interi)', kind: 'dp', rects: [[300, 3700, 1000, 2000]], subs: ['operandi', 'bypass', 'sommatore', 'logica', 'shifter'] },
    { id: 'ALU1', label: 'ALU 1 + salti', kind: 'dp', rects: [[1350, 3700, 1000, 2000]], subs: ['operandi', 'bypass', 'sommatore', 'unità salti'] },
    { id: 'FPU', label: 'FPU x87 (80 bit)', kind: 'dp', rects: [[2400, 3700, 2500, 2000]], subs: ['stack registri', 'sommatore FP', 'moltiplicatore (Wallace)', 'divisore/radice', 'arrotondamento'] },
    { id: 'SIMD', label: 'Unità MMX / SSE', kind: 'dp', rects: [[4950, 3700, 1950, 2000]], subs: ['registri XMM', 'ALU vettoriale', 'moltiplicatore vett.', 'shuffle'] },
    { id: 'LOAD', label: 'AGU load', kind: 'dp', rects: [[6950, 3700, 700, 2000]], subs: ['indirizzo', 'segmenti'] },
    { id: 'STORE', label: 'AGU store', kind: 'dp', rects: [[7700, 3700, 700, 2000]], subs: ['indirizzo', 'dato'] },
    { id: 'SB', label: 'Store buffer / MOB', kind: 'cam', rects: [[8450, 3700, 650, 1300]], banks: [1, 2] },
    { id: 'TDIODE', label: 'Diodo termico', kind: 'diode', rects: [[8450, 5050, 650, 650]] },
    // ---- fascia bassa: memoria
    { id: 'DTLB', label: 'DTLB', kind: 'cam', rects: [[6800, 5750, 650, 1650]], banks: [1, 2] },
    { id: 'L1D', label: 'Cache L1 dati', kind: 'sram', rects: [[7500, 5750, 2600, 1650]], banks: [3, 2], tag: true },
    { id: 'L2', label: 'Cache L2 · 256 KB', kind: 'sram', rects: [[300, 5750, 6450, 1650], [300, 7450, 9800, 2450]], ways: true },
  ],

  // Bus globali: punti in µm, numero di fili, nome.
  buses: {
    l2_l1i: { pts: [[1400, 5800], [1400, 1500]], bits: 256, logic: 3, name: 'L2 → L1I (linea 256 bit)' },
    l1i_fetch: { pts: [[2400, 1300], [5300, 1300]], bits: 128, logic: 6, name: 'L1I → fetch (16 byte)' },
    btb_fetch: { pts: [[4300, 800], [5300, 800]], bits: 32, logic: 5, name: 'BTB → fetch (indirizzo predetto)' },
    fetch_dec: { pts: [[5800, 1000], [6800, 1000]], bits: 128, logic: 9, name: 'fetch → decoder' },
    dec_rat: { pts: [[7000, 1500], [7000, 1925], [900, 1925], [900, 2300]], bits: 96, name: 'decoder → rename (3 µop)' },
    rat_rob: { pts: [[1200, 2900], [1900, 2900]], bits: 96, name: 'rename → ROB' },
    rat_rs: { pts: [[1000, 3200], [1000, 3560], [5300, 3560], [5300, 3200]], bits: 96, name: 'rename → reservation station' },
    rs_ALU0: { pts: [[4600, 3300], [4600, 3750], [800, 3750], [800, 4300]], bits: 64, logic: 4, name: 'dispatch porta 0 → ALU0' },
    rs_ALU1: { pts: [[4750, 3300], [4750, 3830], [1850, 3830], [1850, 4300]], bits: 64, logic: 4, name: 'dispatch porta 1 → ALU1' },
    rs_FPU: { pts: [[4900, 3300], [4900, 3910], [3650, 3910], [3650, 4300]], bits: 64, logic: 4, name: 'dispatch porta 0 → FPU' },
    rs_SIMD: { pts: [[5900, 3300], [5900, 4300]], bits: 64, logic: 4, name: 'dispatch porte 0/1 → SIMD' },
    rs_LOAD: { pts: [[6050, 3300], [6050, 3750], [7300, 3750], [7300, 4300]], bits: 64, logic: 4, name: 'dispatch porta 2 → load' },
    rs_STORE: { pts: [[6200, 3300], [6200, 3830], [8050, 3830], [8050, 4300]], bits: 64, logic: 4, name: 'dispatch porte 3/4 → store' },
    ALU0_rob: { pts: [[1000, 4300], [1000, 3990], [2000, 3990], [2000, 3300]], bits: 40, name: 'writeback ALU0 → ROB' },
    ALU1_rob: { pts: [[2050, 4300], [2050, 4070], [2400, 4070], [2400, 3300]], bits: 40, name: 'writeback ALU1 → ROB' },
    FPU_rob: { pts: [[3900, 4300], [3900, 3300]], bits: 40, name: 'writeback FPU → ROB' },
    SIMD_rob: { pts: [[6100, 4300], [6100, 4150], [4050, 4150], [4050, 3300]], bits: 40, name: 'writeback SIMD → ROB' },
    LOAD_rob: { pts: [[7500, 4300], [7500, 4230], [4150, 4230], [4150, 3300]], bits: 40, name: 'writeback load → ROB' },
    STORE_rob: { pts: [[8250, 4300], [8250, 4310], [4250, 4310], [4250, 3300]], bits: 40, name: 'completamento store → ROB' },
    rob_ret: { pts: [[4000, 2300], [4000, 2100], [7975, 2100], [7975, 2500]], bits: 48, logic: 3, name: 'ROB → retire' },
    ret_rf: { pts: [[7700, 2900], [7200, 2900]], bits: 32, name: 'retire → register file' },
    ret_sb: { pts: [[8200, 3200], [8200, 3500], [8775, 3500], [8775, 3900]], bits: 64, name: 'retire → store buffer' },
    load_l1d: { pts: [[7300, 5100], [7300, 5725], [8600, 5725], [8600, 6200]], bits: 64, logic: 5, name: 'load ↔ L1D' },
    sb_l1d: { pts: [[8900, 4900], [8900, 6200]], bits: 64, logic: 5, name: 'store buffer → L1D' },
    l1d_l2: { pts: [[8000, 7000], [8000, 7700]], bits: 256, name: 'L1D ↔ L2 (linea 256 bit)' },
    l2_biu: { pts: [[9800, 7600], [9800, 5500]], bits: 64, name: 'L2 ↔ BIU' },
    fsb: { pts: [[9900, 3800], [10330, 3800]], bits: 64, offchip: true, name: 'FSB → pad (verso Northbridge)' },
    clk: { pts: [[10330, 1100], [9800, 1100]], bits: 1, offchip: true, name: 'BCLK 133 MHz dal pad' },
    biu_apic: { pts: [[9300, 2600], [8900, 2600]], bits: 8, name: 'BIU → APIC (interrupt)' },
    apic_fetch: { pts: [[8600, 2300], [8600, 1700], [5800, 1700], [5800, 1500]], bits: 4, name: 'APIC → fetch (risveglio)' },
    sb_biu: { pts: [[9050, 4200], [9400, 4200]], bits: 64, name: 'store buffer → write-combining' },
    ALU1_fetch: { pts: [[1700, 4300], [1700, 1700], [5200, 1700], [5200, 1500]], bits: 32, logic: 2, name: 'REDIRECT: salto sbagliato → fetch' },
  },
  // Albero del clock (H-tree sui metalli alti) e tronco dal PLL
  clock: { root: [5200, 4400], trunk: [[9725, 1100], [9725, 1925], [9050, 1925], [9050, 4400], [5200, 4400]], levels: [2400, 1700, 1200, 850, 600] },
  // Gruppi di pad sul bordo: [lato, da, a, funzione, blocco che li attiva]
  padGroups: [
    ['right', 2400, 5400, 'FSB dati/indirizzi', 'BIU'],
    ['right', 700, 1500, 'BCLK / PLL', 'PLL'],
    ['top', 300, 10100, 'VCC / VSS', null],
    ['bottom', 300, 10100, 'VCC / VSS', null],
    ['left', 300, 9900, 'VCC / VSS / test', null],
    ['right', 5400, 9900, 'controllo bus / VCC', 'BIU'],
  ],
};
