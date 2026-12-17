/*
 * Modello CPU #5 — AMD Ryzen 9 9950X3D2 (Zen 5, 2026): il processore desktop più potente
 * in vendita a dicembre 2026 (Zen 6 e Nova Lake sono attesi per il 2027).
 *
 * Il progetto NON è pubblico: i parametri vengono da dati ufficiali AMD (specifiche del prodotto,
 * presentazioni Hot Chips 2024 su Zen 5, Software Optimization Guide per la famiglia 1Ah) e da
 * misure pubblicate da recensioni e analisi indipendenti. Dove le fonti divergono si usa il valore
 * più citato; il motore è una ricostruzione, come nei passi 1 e 3.
 *   - package a chiplet: 2 CCD (8 core ciascuno, TSMC N4P, ~71 mm², 8.3 G transistor)
 *     + 1 die di I/O (TSMC N6, ~122 mm², 3.4 G transistor); su ENTRAMBI i CCD un die di cache
 *     3D V-Cache da 64 MB incollato sotto e collegato con TSV (il "2" del nome)
 *   - 16 core × 2 thread (SMT); fino a 8 µop per ciclo fra dispatch e ritiro; ROB 448
 *   - front-end: op cache 6K µop, 2 decoder da 4 (uno per thread con SMT), predittore a 2 salti per ciclo
 *   - esecuzione: 6 ALU, 4 AGU (fino a 4 load e 2 store per ciclo), FPU con 4 pipe da 512 bit (AVX-512)
 *   - cache: L1I 32 KB, L1D 48 KB (4 cicli), L2 1 MB per core (14 cicli), L3 32 MB + 64 MB per CCD
 *   - CCD e die di I/O collegati da Infinity Fabric (GMI): 32 B per ciclo di fabric in lettura,
 *     16 B in scrittura, FCLK ~2 GHz; RAM DDR5 a 2 canali; PCIe 5.0; GPU integrata RDNA 2 (2 CU)
 * Frequenze: 4.3 GHz base, 5.6 GHz boost. TDP 200 W.
 */
window.CPU_MODELS = window.CPU_MODELS || {};
window.CPU_MODELS.z5_2026 = {
  id: 'z5_2026',
  engine: 'SimZ5',
  wlKey: 'z5',
  infoPrefix: 'Z5_',
  unitPrefix: 'Z5_',
  name: 'AMD Ryzen 9 9950X3D2 (Zen 5) · 2026',
  longName: '16 core × 2 thread · fuori ordine 8 µop/ciclo · AVX-512 · 3 chiplet + 2 cache 3D · 192 MB di L3 · 4 nm + 6 nm · ricostruito da dati pubblici',
  era: '2026',
  processNm: 4,
  transistorsM: 20000,      // ~2 × 8.3 G (CCD) + 3.4 G (I/O); i die di cache 3D esclusi
  dieMm2: 264,              // 2 × 71 + 122 (CCD + I/O)
  cores: 16,
  threadsPerCore: 2,
  ccds: 2,
  coresPerCcd: 8,

  // Elettrico / termico
  nominalGHz: 5.6,
  baseGHz: 4.3,
  maxRealGHz: 5.6,
  vNom: 1.3,
  pStatic: 28,
  pDynNom: 240,             // dinamica con attività = 1 su tutti i 16 core a 5.6 GHz (PPT reale: 270 W)
  rth: 0.24,                // giunzione → aria: chiplet piccoli e densi sotto lo spessore della cache 3D, liquido da 360 mm
  tAmb: 30,
  tjMax: 95,

  // Tempo fisico. 4 nm: FO4 ≈ 8.5 ps; filo globale con ripetitori ≈ 70 ps/mm (i fili non migliorano come i transistor).
  // Stadi brevissimi (~20 FO4 con il registro): percorso critico ≈ 174 ps → ~5.7 GHz.
  timing: {
    nsPerUm: 0.00007,
    fo4Ns: 0.0085,
    latchFO4: 3,
    busLogicFO4: 2,
    unitFO4: { DISP: 17.4, SCHED: 17.5, ALU: 17.2, AGU: 17.0, L1D: 17.3, FPU: 17.1, L2: 16.5, L3: 16, ROB: 16.8 },
    unitNames: {
      DISP: 'rename + dispatch (8 µop)', SCHED: 'scheduler: sveglia + selezione', ALU: 'stadio ALU + bypass', AGU: 'calcolo indirizzi',
      L1D: 'lettura L1D', FPU: 'stadio FPU 512 bit', L2: 'stadio L2', L3: 'stadio L3', ROB: 'ritiro dal ROB',
    },
  },

  // Core
  dispatchWidth: 8,
  retireWidth: 8,
  robSize: 448,
  sched: { int: 88, mem: 56, fp: 96 },
  ports: { alu: 6, br: 3, mul: 3, load: 4, store: 2, agu: 4, fpadd: 2, fpmul: 2 },
  opcWidth: 6, decWidth: 4,   // op cache: 2 pipe da 6 µop (una per thread per ciclo); decoder: 2 da 4
  mispredictPenalty: 13,    // cicli minimi dalla scoperta al nuovo flusso di µop dall'op cache
  bpFactor: 0.6,            // predittore molto migliore di quello di riferimento dei carichi
  lat: { int: 1, mul: 3, branch: 1, store: 1, fpadd: 2, fpmul: 3, fma: 4, fpdiv: 13, simd: 2 },
  l1i: { kb: 32 },
  l1d: { kb: 48, lat: 4, mshr: 24 },
  l2: { kb: 1024, lat: 14 },
  l3: { mbOnDie: 32, mbStacked: 64, lat: 50, stackedExtra: 4 },
  fabric: { fclkMHz: 2000, readBytes: 32, writeBytes: 16, hopNs: 6 },
  mem: { latencyNs: 58, type: 'DDR5-5600 · 2 canali', channels: 2, mts: 5600, sizeMB: 65536, efficiency: 0.88 },   // ~12% della banda persa in refresh e cambi di banco/direzione
  pcie: { gen: 5, gpuLanes: 16, nvmeLanes: 4, latencyNs: 250 },
};
