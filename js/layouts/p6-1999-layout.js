/*
 * Planimetria della scheda e del die per il modello P6 (~1999).
 * Coordinate logiche su una tela 1600×920. Ogni CPU futura avrà il suo layout.
 *  - blocks: rettangoli (unità funzionali)
 *  - segs:   fili (polilinee) su cui viaggiano i segnali; il verso è quello del nome
 *            (es. 'fsb' va da BIU a Northbridge; '-fsb' è il verso opposto)
 */
window.CPU_LAYOUTS = window.CPU_LAYOUTS || {};
(function () {
  const blocks = [
    // ---- die: riga A (front-end)
    { id: 'ITLB', x: 40, y: 45, w: 150, h: 80, label: 'ITLB', sub: 'traduce indirizzi codice', cat: 'front' },
    { id: 'L1I', x: 210, y: 45, w: 160, h: 80, label: 'L1 Istruzioni', sub: '16 KB · 4-way', cat: 'mem' },
    { id: 'FETCH', x: 385, y: 45, w: 160, h: 80, label: 'Fetch (IFU)', sub: '16 B/ciclo', cat: 'front' },
    { id: 'BTB', x: 560, y: 45, w: 120, h: 80, label: 'Branch Pred.', sub: 'BTB 512 voci', cat: 'front' },
    { id: 'DEC', x: 695, y: 45, w: 160, h: 80, label: 'Decoder ×3', sub: 'x86 → µop (4-1-1)', cat: 'front' },
    { id: 'PLL', x: 870, y: 45, w: 150, h: 80, label: 'PLL · Clock', sub: '', cat: 'clock' },
    // riga B
    { id: 'ROB', x: 210, y: 150, w: 645, h: 80, label: 'Reorder Buffer (ROB)', sub: '40 µop in volo, ordine del programma', cat: 'ooo' },
    { id: 'RAT', x: 870, y: 150, w: 150, h: 80, label: 'Rename (RAT)', sub: 'registri → ROB', cat: 'ooo' },
    // riga C
    { id: 'RS', x: 210, y: 255, w: 470, h: 80, label: 'Reservation Station', sub: '20 voci · scheduler', cat: 'ooo' },
    { id: 'RF', x: 695, y: 255, w: 160, h: 80, label: 'Register File', sub: '', cat: 'ooo' },
    { id: 'RET', x: 870, y: 255, w: 150, h: 80, label: 'Retire', sub: '3 µop/ciclo in ordine', cat: 'ooo' },
    // riga D: unità di esecuzione
    { id: 'ALU0', x: 210, y: 365, w: 125, h: 100, label: 'ALU 0', sub: 'porta 0 · interi', cat: 'exec' },
    { id: 'ALU1', x: 347, y: 365, w: 125, h: 100, label: 'ALU 1 + Jump', sub: 'porta 1 · salti', cat: 'exec' },
    { id: 'FPU', x: 484, y: 365, w: 125, h: 100, label: 'FPU x87', sub: 'porta 0 · virgola mob.', cat: 'exec' },
    { id: 'SIMD', x: 621, y: 365, w: 125, h: 100, label: 'MMX / SSE', sub: 'porte 0-1 · vettori', cat: 'exec' },
    { id: 'LOAD', x: 758, y: 365, w: 125, h: 100, label: 'Load AGU', sub: 'porta 2', cat: 'exec' },
    { id: 'STORE', x: 895, y: 365, w: 125, h: 100, label: 'Store AGU', sub: 'porte 3-4', cat: 'exec' },
    // riga E: memoria del core
    { id: 'L1D', x: 210, y: 495, w: 200, h: 135, label: 'L1 Dati', sub: '16 KB · 3 cicli', cat: 'mem' },
    { id: 'DTLB', x: 425, y: 495, w: 100, h: 135, label: 'DTLB', sub: '64 voci', cat: 'mem' },
    { id: 'SB', x: 540, y: 495, w: 160, h: 135, label: 'Store Buffer', sub: '12 voci', cat: 'mem' },
    { id: 'APIC', x: 715, y: 495, w: 140, h: 135, label: 'Local APIC', sub: 'interrupt', cat: 'io' },
    { id: 'TDIODE', x: 870, y: 495, w: 150, h: 135, label: 'Diodo termico', sub: '', cat: 'clock' },
    // colonna sinistra
    { id: 'L2', x: 40, y: 160, w: 150, h: 400, label: 'Cache L2', sub: '256 KB · 8-way', cat: 'mem' },
    { id: 'BIU', x: 40, y: 580, w: 150, h: 50, label: 'Bus Interface', sub: 'FSB 133 MHz', cat: 'io' },
    // ---- scheda madre
    { id: 'CLKGEN', x: 1090, y: 40, w: 200, h: 80, label: 'Generatore clock', sub: 'quarzo → 133 MHz', cat: 'clock' },
    { id: 'INFO', x: 1340, y: 40, w: 240, h: 180, label: 'Chip', sub: '', cat: 'info' },
    { id: 'ICH', x: 1090, y: 250, w: 200, h: 110, label: 'Southbridge', sub: 'I/O · timer · IRQ · DMA', cat: 'io' },
    { id: 'DISK', x: 1340, y: 250, w: 240, h: 110, label: 'Hard disk', sub: 'IDE UDMA/66', cat: 'io' },
    { id: 'NB', x: 1090, y: 470, w: 200, h: 130, label: 'Northbridge', sub: 'controller RAM + AGP', cat: 'io' },
    { id: 'RAM', x: 1340, y: 420, w: 240, h: 220, label: 'RAM 256 MB', sub: 'SDRAM PC133 · ~110 ns', cat: 'mem' },
    // ---- scheda video
    { id: 'AGPIF', x: 1100, y: 722, w: 80, h: 70, label: 'AGP IF', sub: '', cat: 'gpu' },
    { id: 'TNL', x: 1195, y: 722, w: 95, h: 70, label: 'Vertex/T&L', sub: 'geometria', cat: 'gpu' },
    { id: 'SETUP', x: 1305, y: 722, w: 85, h: 70, label: 'Setup', sub: 'raster', cat: 'gpu' },
    { id: 'PIX', x: 1405, y: 722, w: 165, h: 70, label: 'Pixel pipes ×2', sub: 'texture + blend', cat: 'gpu' },
    { id: 'VRAM', x: 1100, y: 812, w: 290, h: 75, label: 'VRAM 32 MB', sub: 'framebuffer + texture', cat: 'gpu' },
    { id: 'DAC', x: 1405, y: 812, w: 85, h: 75, label: 'RAMDAC', sub: '', cat: 'gpu' },
    { id: 'MON', x: 1500, y: 812, w: 70, h: 75, label: 'Monitor', sub: '', cat: 'gpu' },
  ];

  const segs = {
    l2_l1i: [[180, 160], [180, 140], [200, 140], [200, 85], [250, 85]],
    l1i_fetch: [[330, 85], [430, 85]],
    btb_fetch: [[600, 72], [500, 72]],
    fetch_dec: [[465, 115], [465, 138], [775, 138], [775, 115]],
    dec_rat: [[830, 115], [830, 142], [945, 142], [945, 165]],
    rat_rob: [[900, 190], [820, 190]],
    rat_rs: [[905, 220], [905, 247], [445, 247], [445, 270]],
    rob_ret: [[820, 215], [820, 241], [960, 241], [960, 270]],
    ret_rf: [[900, 300], [820, 300]],
    ret_sb: [[1000, 320], [1000, 488], [620, 488], [620, 510]],
    load_l1d: [[805, 455], [805, 481], [310, 481], [310, 510]],
    sb_l1d: [[580, 565], [370, 565]],
    l1d_l2: [[240, 530], [150, 530]],
    l2_biu: [[115, 540], [115, 600]],
    fsb: [[115, 615], [115, 668], [1065, 668], [1065, 535], [1120, 535]],
    nb_ram: [[1260, 535], [1380, 535]],
    nb_agp: [[1190, 590], [1190, 705], [1140, 705], [1140, 740]],
    ich_nb: [[1190, 340], [1190, 490]],
    disk_ich: [[1380, 305], [1260, 305]],
    clk: [[1090, 80], [990, 80]],
    biu_apic: [[170, 615], [205, 615], [205, 637], [785, 637], [785, 600]],
    apic_fetch: [[840, 520], [840, 492], [1030, 492], [1030, 132], [500, 132], [500, 115]],
    sb_biu: [[600, 620], [600, 633], [200, 633], [200, 605], [170, 605]],
    ALU1_fetch: [[395, 375], [395, 140], [430, 140], [430, 115]],
    agp_tnl: [[1150, 757], [1235, 757]],
    tnl_setup: [[1260, 757], [1345, 757]],
    setup_pix: [[1360, 757], [1460, 757]],
    pix_vram: [[1480, 785], [1480, 802], [1300, 802], [1300, 830]],
    vram_dac: [[1350, 850], [1440, 850]],
    dac_mon: [[1470, 850], [1530, 850]],
  };
  // fili tra Reservation Station, unità di esecuzione e ROB
  for (const id of ['ALU0', 'ALU1', 'FPU', 'SIMD', 'LOAD', 'STORE']) {
    const b = blocks.find((x) => x.id === id), cx = b.x + b.w / 2;
    segs['rs_' + id] = [[445, 320], [445, 350], [cx - 18, 350], [cx - 18, 385]];
    segs[id + '_rob'] = [[cx + 18, 385], [cx + 18, 215]];
  }

  window.CPU_LAYOUTS.p6_1999 = {
    width: 1600, height: 920,
    die: { x: 20, y: 20, w: 1020, h: 620, label: 'DIE · 180 nm · 28 M transistor · 106 mm²' },
    core: { x: 205, y: 40, w: 820, h: 595 },
    gpuCard: { x: 1090, y: 690, w: 490, h: 210, label: 'SCHEDA VIDEO AGP 4×' },
    scope: { x: 20, y: 690, w: 1040, h: 210 },
    blocks, segs,
    labels: [
      { x: 590, y: 664, text: 'FSB · 64 bit · 133 MHz · 1.06 GB/s' },
      { x: 1300, y: 530, text: 'bus memoria', align: 'left' },
      { x: 1198, y: 665, text: 'AGP', align: 'left' },
      { x: 1198, y: 420, text: 'hub link', align: 'left' },
      { x: 1300, y: 300, text: 'IDE', align: 'left' },
    ],
  };
})();
