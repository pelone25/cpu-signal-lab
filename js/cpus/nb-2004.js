/*
 * Modello CPU #3 — x86 a pipeline lunghissima, classe "NetBurst" (2004, 90 nm).
 *
 * È l'idea opposta al passo 2: invece di tanti core semplici, UN core con stadi
 * cortissimi (~12 FO4 l'uno) per arrivare a frequenze altissime. Parametri della
 * versione a 90 nm documentati nei manuali di ottimizzazione e nelle presentazioni
 * pubbliche dell'epoca:
 *   - ~31 stadi di pipeline (20 nella versione precedente): un salto sbagliato costa ~30 cicli
 *   - trace cache da 12K µop al posto della L1 istruzioni: le istruzioni x86 vengono
 *     decodificate UNA volta (1 per ciclo) e salvate già come µop; il core legge 3 µop/ciclo
 *   - due ALU "veloci" che lavorano a DOPPIA frequenza (double-pumped): fino a 4 operazioni
 *     intere semplici per ciclo; stadi "Drive" dedicati solo a portare i segnali sui fili lunghi
 *   - scheduler che emette le µop dipendenti da una load PRIMA di sapere se la load è un hit:
 *     se è un miss, le dipendenti tornano indietro e rigirano (replay) finché il dato arriva
 *   - ROB 126 µop, store buffer 32, L1D 16 KB 4 cicli, L2 1 MB 8-way ~27 cicli, prefetcher L2
 *   - FSB 64 bit a 800 MT/s (6.4 GB/s) verso il northbridge: il controller RAM NON è nel chip
 *   - 125 M transistor, 112 mm², 2.8–3.8 GHz, fino a 115 W; la versione a 4 GHz fu cancellata
 * Hyper-Threading (2 thread logici) esisteva ma qui non è simulato: un thread.
 */
window.CPU_MODELS = window.CPU_MODELS || {};
window.CPU_MODELS.nb_2004 = {
  id: 'nb_2004',
  engine: 'SimNB',
  wlKey: 'nb',           // descrizioni dei carichi specifiche (js/workloads.js)
  infoPrefix: 'NB_',     // spiegazioni dei blocchi specifiche (js/descriptions.js)
  name: 'Classe NetBurst · ~2004',
  longName: 'x86 out-of-order · 31 stadi · trace cache · 1 core · 90 nm',
  era: '2004–2005',
  processNm: 90,
  transistorsM: 125,
  dieMm2: 112,
  cores: 1,

  // Elettrico / termico: a 90 nm la corrente di leakage è enorme (un terzo della potenza)
  nominalGHz: 3.4,
  maxRealGHz: 3.8,
  vNom: 1.385,
  pStatic: 32,
  pDynNom: 95,
  rth: 0.33,
  tAmb: 40,
  tjMax: 73,           // temperatura massima del case: oltre, il chip si autolimita (TM2)

  fetchWidth: 3,       // µop lette dalla trace cache per ciclo
  decodeWidth: 3,
  renameWidth: 3,
  retireWidth: 3,
  fetchQSize: 12,
  decQSize: 12,
  robSize: 126,
  rsSize: 46,
  sbSize: 32,
  mshr: 8,
  redirectPenalty: 1,  // la penalità vera è la profondità della pipeline (stadi sotto)
  bpFactor: 0.75,      // predittore migliore del passo 1 (BTB 4K voci): -25% salti sbagliati
  tcBuild: 6,          // µop costruite a 1 per ciclo dopo un miss della trace cache

  // Stadi corti in più rispetto al modello del passo 1 (ognuno ~12 FO4)
  pipe: { fetch: 5, queue: 2, rename: 4, sched: 6, regread: 3, brcheck: 3, replay: 7 },

  // FO4 ≈ 22 ps (processo a 90 nm, gate da 50 nm). Registri a impulso: 2 FO4.
  // Il ciclo a 3.8 GHz (263 ps) contiene ~12 FO4. Il percorso critico è il loop dello
  // scheduler (wakeup + select): ~3.9 GHz. Le ALU veloci hanno uno stadio da mezzo ciclo.
  timing: {
    nsPerUm: 0.00006,
    fo4Ns: 0.022,
    latchFO4: 2,
    busLogicFO4: 2,
    unitFO4: { SCHED: 9.6, STG: 9.0, ALU0: 3.6, ALU1: 3.6, FPU: 9.3, SIMD: 9.2, LOAD: 9.4, STORE: 9.0, L1I: 9.2, L1D: 9.3, L2: 8.5, RAT: 9.4, RET: 9.0 },
    unitNames: {
      SCHED: 'scheduler: wakeup + select', STG: 'stadio generico della pipeline', ALU0: 'ALU veloce 0 (mezzo ciclo)', ALU1: 'ALU veloce 1 (mezzo ciclo)',
      FPU: 'stadio FPU', SIMD: 'stadio SSE', LOAD: 'AGU load', STORE: 'AGU store', L1I: 'lettura trace cache', L1D: 'lettura L1D',
      L2: 'stadio L2', RAT: 'rename', RET: 'logica di retire',
    },
  },

  // Latenze (cicli alla frequenza di progetto)
  lat: { int: 1, branch: 1, fpadd: 6, fpmul: 8, fpdiv: 43, simd: 2, store: 1 },

  l1i: { kb: 16, uops: 12288, label: 'Trace cache 12K µop' },   // equivalente in hit rate a ~16 KB di codice
  l1d: { kb: 16, lat: 4 },
  l2: { kb: 1024, lat: 27, onDie: true, prefetch: 0.6 },       // il prefetcher copre il 60% dei miss in streaming
  fsb: { mhz: 800, clockMhz: 200, bytes: 8, lineBytes: 64 },   // 200 MHz × 4 trasferimenti = 800 MT/s × 64 bit = 6.4 GB/s
  mem: { latencyNs: 95, type: 'DDR2-533 dual channel', sizeMB: 1024 },
  agp: { latencyNs: 120, label: 'PCI Express x16' },
  gpu: { name: 'Scheda video PCI Express (~2004)', cmdNs: 40, cmdsPerFrame: 24, queueMax: 32 },
};
