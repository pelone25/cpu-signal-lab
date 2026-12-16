/*
 * Modello CPU #2 — Sun UltraSPARC T1 "Niagara" (2005), pubblicato da Sun come OpenSPARC T1.
 *
 * A differenza del passo 1, qui il progetto ORIGINALE è pubblico (Verilog RTL, GPL v2,
 * OpenSPARC T1 1.7). I parametri sotto vengono da lì e dalla documentazione ufficiale
 * inclusa nel pacchetto (OpenSPARC T1 Microarchitecture Specification, Datasheet):
 *   - 8 core SPARC V9, 4 thread per core, pipeline in ordine a 6 stadi (F S D E M W),
 *     1 istruzione per ciclo per core, cambio di thread a ogni ciclo (il meno recente pronto)
 *   - L1I 16 KB 4-way linea 32 B, L1D 8 KB 4-way linea 16 B write-through, store buffer 8/thread
 *   - crossbar CCX: PCX (core → L2/FPU/IOB, pacchetti da 124 bit) e CPX (→ core, 145 bit),
 *     pipeline a 3 stadi, un pacchetto per ciclo per destinazione, il richiedente più vecchio vince
 *   - L2 3 MB, 4 banchi (bit 7:6 dell'indirizzo), 12-way, linea 64 B, 8 cicli di pipeline,
 *     23 cicli a vuoto per un miss L1D (22 per un miss L1I), 16 miss in corso per banco
 *   - 4 controller DDR2 (uno per banco L2, 128 bit + 16 ECC), J-Bus 128 bit 200 MHz
 *   - UNA FPU condivisa da tutti gli 8 core: FADD 4 cicli, FMUL 7 (1 ogni 2), FDIV 32/61
 *   - moltiplicatore intero 5 cicli (1 per core), divisore 1 per core
 * Dati fisici: 90 nm, 279 M transistor, 378 mm², 1.0–1.4 GHz, ~72 W.
 */
window.CPU_MODELS = window.CPU_MODELS || {};
window.CPU_MODELS.t1_2005 = {
  id: 't1_2005',
  engine: 'SimT1',
  wlKey: 't1',
  name: 'UltraSPARC T1 (OpenSPARC) · 2005',
  longName: '8 core × 4 thread · SPARC V9 in ordine · crossbar · 90 nm · progetto originale pubblico (OpenSPARC T1)',
  era: '2005–2007',
  processNm: 90,
  transistorsM: 279,
  dieMm2: 378,
  cores: 8,
  threadsPerCore: 4,

  // Elettrico / termico
  nominalGHz: 1.2,
  maxRealGHz: 1.4,
  vNom: 1.3,
  pStatic: 16,         // leakage a 90 nm: non più trascurabile
  pDynNom: 60,         // potenza dinamica con attività = 1 a 1.2 GHz
  rth: 0.45,           // dissipatore da server (°C/W)
  tAmb: 40,
  tjMax: 105,

  // Tempo fisico degli stadi (vedi js/timing.js). 90 nm: FO4 ≈ 30 ps, filo globale ≈ 60 ps/mm.
  // Pipeline corta (6 stadi) con stadi "lunghi": ~20 FO4 di logica per stadio.
  // Percorso critico: stadio E (ALU + bypass) ≈ 0.69 ns → ~1.45 GHz (massimo venduto: 1.4 GHz).
  timing: {
    nsPerUm: 0.00006,
    fo4Ns: 0.030,
    latchFO4: 3,
    busLogicFO4: 2,
    unitFO4: { IFU: 19, EXU: 20, LSU: 19.5, MUL: 19, L2: 18, CCX: 15, FPA: 19, FPM: 19.5, FPD: 18 },
    unitNames: {
      IFU: 'selezione thread + decode', EXU: 'stadio E: ALU + bypass', LSU: 'lettura L1D + DTLB', MUL: 'stadio moltiplicatore',
      L2: 'stadio pipeline L2', CCX: 'arbitro crossbar', FPA: 'stadio FPU sommatore', FPM: 'stadio FPU moltiplicatore', FPD: 'iterazione divisore FPU',
    },
  },

  // Core (cicli alla frequenza di progetto, dalla specifica)
  pipeline: ['F', 'S', 'D', 'E', 'M', 'W'],
  branchWait: 2,       // niente branch predictor: il thread esce finché il salto non è risolto in E
  loadUse: 3,          // latenza load con hit in L1D
  mulLat: 5,           // throughput 1 ogni 2 cicli, uno in corso per core
  divLat: 72,          // divisore non-restoring 64 bit, uno per core
  sbSize: 8,           // store buffer per thread
  fpLat: { fpadd: 4, fpmul: 7, fpdiv: 32 },
  fpIssue: { fpadd: 1, fpmul: 2, fpdiv: 29 },

  // Crossbar e memoria
  ccxStages: 3,        // PCX: PQ → PA → PX ; CPX: CQ → CA → CX
  l2: { kb: 3072, banks: 4, ways: 12, line: 64, pipe: 8, ipipe: 9, mshr: 16 },
  coreMissReq: 4,      // dal rilevamento del miss in M alla richiesta sulla PCX
  coreMissFill: 7,     // dal pacchetto CPX al thread di nuovo pronto (calibrato: miss L1D a vuoto = 23 cicli, come da specifica)
  coreImissReq: 3, coreImissFill: 5,                    // miss L1I a vuoto = 22 cicli (specifica)
  l1i: { kb: 16 },
  l1d: { kb: 8 },
  mem: { latencyNs: 95, type: 'DDR2-533 · 4 canali', sizeMB: 16384, lineNs: 7.5 },
  jbus: { mhz: 200, latencyNs: 180 },
  fpuCcxNs: 0,         // la FPU è sul die: il viaggio è nei cicli del crossbar
};
