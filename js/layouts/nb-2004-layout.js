/*
 * Schema a blocchi della CPU a pipeline lunghissima (classe NetBurst, ~2004) e della
 * sua scheda madre: FSB 800 MT/s, northbridge con controller DDR2 e PCI Express x16.
 * Stessa tela 1600×920 e stessi nomi di blocchi del passo 1 dove la funzione è la stessa.
 */
window.CPU_LAYOUTS = window.CPU_LAYOUTS || {};
(function () {
  const blocks = [
    // ---- die: riga A (front-end con trace cache)
    { id: 'ITLB', x: 40, y: 45, w: 95, h: 80, label: 'ITLB', sub: 'indirizzi codice', cat: 'front' },
    { id: 'DEC', x: 145, y: 45, w: 120, h: 80, label: 'Decoder x86', sub: '1/ciclo · solo su miss', cat: 'front', painter: 'xdec' },
    { id: 'L1I', x: 275, y: 45, w: 170, h: 80, label: 'Trace cache', sub: '12K µop già decodificate', cat: 'mem' },
    { id: 'BTB', x: 455, y: 45, w: 95, h: 80, label: 'Branch Pred.', sub: 'BTB 4K voci', cat: 'front' },
    { id: 'FETCH', x: 560, y: 45, w: 130, h: 80, label: 'TC fetch', sub: '3 µop/ciclo', cat: 'front' },
    { id: 'UQ', x: 700, y: 45, w: 155, h: 80, label: 'Coda µop', sub: 'stadi Drive + coda', cat: 'front', painter: 'uq' },
    { id: 'PLL', x: 870, y: 45, w: 150, h: 80, label: 'PLL · Clock', sub: '', cat: 'clock' },
    // riga B
    { id: 'ROB', x: 210, y: 150, w: 645, h: 80, label: 'Reorder Buffer (ROB)', sub: '126 µop in volo, ordine del programma', cat: 'ooo' },
    { id: 'RAT', x: 870, y: 150, w: 150, h: 80, label: 'Allocatore + rename', sub: '128 registri fisici', cat: 'ooo' },
    // riga C
    { id: 'RS', x: 210, y: 255, w: 470, h: 80, label: 'Scheduler', sub: '46 voci · speculativo (replay)', cat: 'ooo' },
    { id: 'RF', x: 695, y: 255, w: 160, h: 80, label: 'Register File', sub: '', cat: 'ooo' },
    { id: 'RET', x: 870, y: 255, w: 150, h: 80, label: 'Retire', sub: '3 µop/ciclo in ordine', cat: 'ooo' },
    // riga D: unità di esecuzione
    { id: 'ALU0', x: 210, y: 365, w: 125, h: 100, label: 'ALU veloce 0', sub: '2× clock · porta 0', cat: 'exec' },
    { id: 'ALU1', x: 347, y: 365, w: 125, h: 100, label: 'ALU veloce 1', sub: '2× clock · porta 1 · salti', cat: 'exec' },
    { id: 'FPU', x: 484, y: 365, w: 125, h: 100, label: 'FPU x87', sub: 'porta 1 · virgola mob.', cat: 'exec' },
    { id: 'SIMD', x: 621, y: 365, w: 125, h: 100, label: 'SSE/SSE2/SSE3', sub: 'porta 1 · 128 bit', cat: 'exec' },
    { id: 'LOAD', x: 758, y: 365, w: 125, h: 100, label: 'Load AGU', sub: 'porta 2', cat: 'exec' },
    { id: 'STORE', x: 895, y: 365, w: 125, h: 100, label: 'Store AGU', sub: 'porta 3', cat: 'exec' },
    // riga E: memoria del core
    { id: 'L1D', x: 210, y: 495, w: 200, h: 135, label: 'L1 Dati', sub: '16 KB · 4 cicli', cat: 'mem' },
    { id: 'DTLB', x: 425, y: 495, w: 100, h: 135, label: 'DTLB', sub: '64 voci', cat: 'mem' },
    { id: 'SB', x: 540, y: 495, w: 160, h: 135, label: 'Store Buffer', sub: '32 voci', cat: 'mem' },
    { id: 'APIC', x: 715, y: 495, w: 140, h: 135, label: 'Local APIC', sub: 'interrupt', cat: 'io' },
    { id: 'TDIODE', x: 870, y: 495, w: 150, h: 135, label: 'Diodo termico', sub: '', cat: 'clock' },
    // colonna sinistra
    { id: 'L2', x: 40, y: 160, w: 150, h: 400, label: 'Cache L2', sub: '1 MB · 8-way · prefetcher', cat: 'mem' },
    { id: 'BIU', x: 40, y: 580, w: 150, h: 50, label: 'Bus Interface', sub: 'FSB 800 MT/s', cat: 'io' },
    // ---- scheda madre
    { id: 'CLKGEN', x: 1090, y: 40, w: 200, h: 80, label: 'Generatore clock', sub: 'quarzo → 200 MHz', cat: 'clock' },
    { id: 'INFO', x: 1340, y: 40, w: 240, h: 180, label: 'Chip', sub: '', cat: 'info' },
    { id: 'ICH', x: 1090, y: 250, w: 200, h: 110, label: 'Southbridge', sub: 'I/O · SATA · IRQ · DMA', cat: 'io' },
    { id: 'DISK', x: 1340, y: 250, w: 240, h: 110, label: 'Hard disk', sub: 'SATA 150 MB/s', cat: 'io' },
    { id: 'NB', x: 1090, y: 470, w: 200, h: 130, label: 'Northbridge (MCH)', sub: 'controller DDR2 + PCI-E', cat: 'io' },
    { id: 'RAM', x: 1340, y: 420, w: 240, h: 220, label: 'RAM 1 GB', sub: 'DDR2-533 dual channel · ~95 ns', cat: 'mem' },
    // ---- scheda video
    { id: 'AGPIF', x: 1100, y: 722, w: 80, h: 70, label: 'PCI-E IF', sub: 'x16', cat: 'gpu' },
    { id: 'TNL', x: 1195, y: 722, w: 95, h: 70, label: 'Vertex shader', sub: '×6', cat: 'gpu' },
    { id: 'SETUP', x: 1305, y: 722, w: 85, h: 70, label: 'Setup', sub: 'raster', cat: 'gpu' },
    { id: 'PIX', x: 1405, y: 722, w: 165, h: 70, label: 'Pixel shader ×16', sub: 'texture + blend', cat: 'gpu' },
    { id: 'VRAM', x: 1100, y: 812, w: 290, h: 75, label: 'VRAM 256 MB', sub: 'GDDR3', cat: 'gpu' },
    { id: 'DAC', x: 1405, y: 812, w: 85, h: 75, label: 'RAMDAC', sub: '', cat: 'gpu' },
    { id: 'MON', x: 1500, y: 812, w: 70, h: 75, label: 'Monitor', sub: '', cat: 'gpu' },
  ];

  const segs = {
    l2_dec: [[180, 160], [180, 140], [205, 140], [205, 125]],
    dec_tc: [[265, 85], [275, 85]],
    l1i_fetch: [[445, 72], [450, 72], [450, 132], [600, 132], [600, 125]],
    btb_fetch: [[550, 85], [560, 85]],
    fetch_uq: [[690, 85], [700, 85]],
    uq_rat: [[830, 115], [830, 142], [945, 142], [945, 165]],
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
    apic_fetch: [[840, 520], [840, 492], [1030, 492], [1030, 137], [640, 137], [640, 125]],
    sb_biu: [[600, 620], [600, 633], [200, 633], [200, 605], [170, 605]],
    ALU1_fetch: [[395, 375], [395, 140], [620, 140], [620, 125]],
    agp_tnl: [[1150, 757], [1235, 757]],
    tnl_setup: [[1260, 757], [1345, 757]],
    setup_pix: [[1360, 757], [1460, 757]],
    pix_vram: [[1480, 785], [1480, 802], [1300, 802], [1300, 830]],
    vram_dac: [[1350, 850], [1440, 850]],
    dac_mon: [[1470, 850], [1530, 850]],
  };
  for (const id of ['ALU0', 'ALU1', 'FPU', 'SIMD', 'LOAD', 'STORE']) {
    const b = blocks.find((x) => x.id === id), cx = b.x + b.w / 2;
    segs['rs_' + id] = [[445, 320], [445, 350], [cx - 18, 350], [cx - 18, 385]];
    segs[id + '_rob'] = [[cx + 18, 385], [cx + 18, 215]];
  }

  window.CPU_LAYOUTS.nb_2004 = {
    width: 1600, height: 920,
    umPerPx: 10,
    infoPrefix: 'NB_',
    die: { x: 20, y: 20, w: 1020, h: 620, label: 'DIE · 90 nm · 125 M transistor · 112 mm² · ~31 stadi' },
    core: { x: 40, y: 40, w: 985, h: 595 },
    gpuCard: { x: 1090, y: 690, w: 490, h: 210, label: 'SCHEDA VIDEO PCI EXPRESS x16' },
    scope: { x: 20, y: 690, w: 1040, h: 210 },
    blocks, segs,
    labels: [
      { x: 590, y: 664, text: 'FSB · 64 bit · 800 MT/s · 6.4 GB/s' },
      { x: 1300, y: 530, text: 'DDR2 ×2', align: 'left' },
      { x: 1198, y: 665, text: 'PCI-E x16', align: 'left' },
      { x: 1198, y: 420, text: 'DMI', align: 'left' },
      { x: 1300, y: 300, text: 'SATA', align: 'left' },
    ],
  };
})();
