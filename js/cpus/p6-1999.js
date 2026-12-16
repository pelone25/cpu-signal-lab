/*
 * Modello CPU #1 — x86 superscalare out-of-order, classe "P6" (circa 1999).
 * Parametri ispirati alla microarchitettura P6 nella sua versione con L2 on-die
 * (180 nm, ~28 M transistor). I numeri sono valori tipici documentati per
 * quell'epoca; il modello è didattico, non cycle-accurate.
 */
window.CPU_MODELS = window.CPU_MODELS || {};
window.CPU_MODELS.p6_1999 = {
  id: 'p6_1999',
  name: 'Classe P6 · ~1999',
  longName: 'x86 superscalare out-of-order · 1 core · 180 nm',
  era: '1999–2000',
  processNm: 180,
  transistorsM: 28,
  dieMm2: 106,
  cores: 1,

  // Elettrico / termico
  nominalGHz: 0.733,   // frequenza tipica di vendita
  maxRealGHz: 1.13,    // massimo raggiunto in produzione da questa famiglia
  vNom: 1.65,          // Vcore nominale (V)
  pStatic: 1.5,        // potenza di leakage a Vnom (W) — bassa a 180 nm
  pDynNom: 21,         // potenza dinamica con attività = 1 a fNom, Vnom (W)
  rth: 1.4,            // resistenza termica giunzione→aria con dissipatore stock (°C/W)
  tAmb: 35,            // temperatura aria nel case (°C)
  tjMax: 85,           // temperatura massima di giunzione (°C)

  // Front-end e motore out-of-order
  fetchWidth: 3,
  decodeWidth: 3,      // decoder 4-1-1 (semplificato a 3 µop/ciclo)
  renameWidth: 3,
  retireWidth: 3,
  fetchQSize: 6,
  decQSize: 6,
  robSize: 40,
  rsSize: 20,
  sbSize: 12,
  mshr: 4,             // miss L1D contemporanei
  redirectPenalty: 9,  // cicli extra di front-end dopo un salto sbagliato (~12 totali)
  bpFactor: 1.0,       // qualità del branch predictor (1 = riferimento)

  // Latenze di esecuzione (cicli)
  lat: { int: 1, branch: 1, fpadd: 3, fpmul: 5, fpdiv: 32, simd: 2, store: 1 },

  // Gerarchia di memoria
  l1i: { kb: 16 },
  l1d: { kb: 16, lat: 3 },
  l2: { kb: 256, lat: 7, onDie: true },
  fsb: { mhz: 133, bytes: 8, lineBytes: 32 },          // 64 bit @ 133 MHz ≈ 1.06 GB/s
  mem: { latencyNs: 110, type: 'SDRAM PC133', sizeMB: 256 },
  agp: { latencyNs: 40, label: 'AGP 4×' },
  gpu: { name: 'Scheda video AGP (~1999)', cmdNs: 120, cmdsPerFrame: 12, queueMax: 16 },
};
