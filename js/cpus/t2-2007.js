/*
 * Modello CPU #4 — Sun UltraSPARC T2 "Niagara 2" (2007), pubblicato da Sun come OpenSPARC T2.
 *
 * Come per il T1 il progetto ORIGINALE è pubblico (Verilog RTL, GPL v2, OpenSPARC T2 1.x).
 * I parametri vengono da lì e dalle specifiche ufficiali incluse nel pacchetto
 * (OpenSPARC T2 Core Microarchitecture Specification, dicembre 2007;
 *  OpenSPARC T2 SoC Microarchitecture Specification, maggio 2008):
 *   - 8 core SPARC V9, 8 thread per core divisi in 2 gruppi da 4 (TG0, TG1)
 *   - pipeline intera a 8 stadi: Fetch, Cache, Pick, Decode, Execute, Memory, Bypass, Writeback;
 *     ogni gruppo sceglie (Pick) un thread per ciclo → fino a 2 istruzioni per ciclo per core
 *   - 2 unità intere (EXU0 per TG0, EXU1 per TG1), 1 LSU e 1 FGU condivise dagli 8 thread:
 *     se entrambi i gruppi vogliono la LSU (o la FGU) nello stesso ciclo, uno aspetta
 *     (il bit "load-favor" si alterna)
 *   - salti: previsti non presi; un salto preso costa 4 cicli al suo thread
 *   - load: hit speculato, l'istruzione dipendente parte 2 cicli dopo; il miss si scopre in B
 *     e le istruzioni successive di quel thread vengono annullate
 *   - FGU per core (non più UNA per chip): latenza fissa 6 cicli, 1 operazione per ciclo;
 *     moltiplicazioni intere 5 cicli; FDIV 33 cicli (doppia precisione); divisione intera 12-41
 *   - L1I 16 KB 8 vie linea 32 B, L1D 8 KB 4 vie linea 16 B, ITLB 64, DTLB 128, store buffer 8/thread
 *   - crossbar: PCX (core → 8 banchi L2 + NCU, 130 bit) e CPX (→ core, 146 bit),
 *     richiesta, arbitraggio e più cicli di trasmissione per la distanza (PQ PA PX1 PX2)
 *   - L2 4 MB, 8 banchi (bit 8:6 dell'indirizzo), 16 vie, linea 64 B, miss buffer 32 voci per banco;
 *     a vuoto: 26 cicli per un miss L1D, 24 per un miss L1I
 *   - 4 controller di memoria (MCU) sul chip, uno per coppia di banchi, ognuno con 2 canali FB-DIMM;
 *     lettura a vuoto 92,75 ns (MCU → ultimo degli 8 DIMM e ritorno)
 *   - sul chip anche 2 MAC Ethernet 10 Gb/s (NIU) e PCI-Express x8 (DMU + PEU), collegati alla L2 dal SIU
 * Dati fisici: 65 nm (11 livelli di metallo), 503 M transistor, 342 mm², 1.2–1.4 GHz, 84 W a 1.4 GHz.
 */
window.CPU_MODELS = window.CPU_MODELS || {};
window.CPU_MODELS.t2_2007 = {
  id: 't2_2007',
  engine: 'SimT2',
  wlKey: 't2',
  unitPrefix: 'T2_',
  infoPrefix: 'T2_',
  name: 'UltraSPARC T2 (OpenSPARC) · 2007',
  longName: '8 core × 8 thread · 2 pipeline intere per core · FGU per core · RAM, rete 10 Gb e PCIe sul chip · 65 nm · progetto originale pubblico (OpenSPARC T2)',
  era: '2007–2010',
  processNm: 65,
  transistorsM: 503,
  dieMm2: 342,
  cores: 8,
  threadsPerCore: 8,
  groupsPerCore: 2,

  // Elettrico / termico (dato Sun: 84 W a 1.4 GHz, 1.1 V)
  nominalGHz: 1.4,
  maxRealGHz: 1.4,
  vNom: 1.1,
  pStatic: 22,         // leakage a 65 nm
  pDynNom: 68,         // potenza dinamica con attività = 1 a 1.4 GHz
  rth: 0.4,
  tAmb: 40,
  tjMax: 105,

  // Tempo fisico degli stadi. 65 nm: FO4 ≈ 22 ps, filo globale con ripetitori ≈ 50 ps/mm.
  // Le memorie sono state progettate per 1.4 GHz (714 ps, OpenSPARC T2 MegaCell spec).
  // Percorso critico: stadio Pick (scelta del thread + controllo dei conflitti) ≈ 0.68 ns → ~1.47 GHz.
  timing: {
    nsPerUm: 0.00005,
    fo4Ns: 0.022,
    latchFO4: 3,
    busLogicFO4: 2,
    unitFO4: { PICK: 28, EXU: 27.5, LSU: 27.2, FGU: 27, L2: 26.5, CCX: 24, MCU: 20 },
    unitNames: {
      PICK: 'stadio Pick: scelta del thread + conflitti', EXU: 'stadio E: ALU + bypass', LSU: 'lettura L1D + DTLB (stadio M)',
      FGU: 'stadio della FGU', L2: 'stadio pipeline L2', CCX: 'arbitro crossbar', MCU: 'logica MCU (lato core)',
    },
  },

  // Core (cicli alla frequenza di progetto, dalla specifica)
  pipeline: ['F', 'C', 'P', 'D', 'E', 'M', 'B', 'W'],
  takenPenalty: 4,     // "the design has a four cycle mispredict penalty" (salto preso)
  takenFrac: 0.6,      // frazione dei salti condizionati presi
  loadUse: 2,          // dipendente 2 cicli dopo il load (hit speculato)
  missAt: 4,           // il miss L1D si scopre in B: 4 cicli dopo Pick
  sbSize: 8,           // store buffer per thread
  fgu: { lat: 6, mulLat: 5, divLat: 33, idiv: [12, 41] },
  depProb: 0.45,       // probabilità che l'istruzione dopo un'operazione FGU ne usi il risultato

  // Crossbar e memoria
  l2: { kb: 4096, banks: 8, ways: 16, line: 64, pipe: 9, ipipe: 9, mshr: 32 },
  coreMissReq: 5,      // dal B del load alla richiesta sulla PCX (load miss queue, gasket, PQ)
  coreMissFill: 6,     // dal pacchetto CPX al dato nel registro (CX3 … W) (totale a vuoto: 26 cicli)
  coreImissReq: 4, coreImissFill: 4,                     // miss L1I a vuoto: 24 cicli
  l1i: { kb: 16 },
  l1d: { kb: 8 },
  mem: { latencyNs: 92.75, type: 'FB-DIMM DDR2-667 · 4 MCU × 2 canali', sizeMB: 65536, lineNs: 6 },
  ncu: { latencyNs: 60 },
};
