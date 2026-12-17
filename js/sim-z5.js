/*
 * Motore ciclo per ciclo dell'AMD Ryzen 9 9950X3D2 (Zen 5, passo 5): 16 core fuori ordine × 2 thread.
 *
 * Il progetto non è pubblico: la macchina segue i dati ufficiali AMD (Hot Chips 2024, Software
 * Optimization Guide famiglia 1Ah) e le misure pubblicate. Per ogni core, a ogni ciclo:
 *  - DISPATCH: fino a 8 µop di UN thread (con SMT i due thread si alternano), dall'op cache (8)
 *    o, quando l'op cache non ha il codice, dal decoder del thread (4). Il ROB da 448 voci viene
 *    diviso a metà quando entrambi i thread lavorano. Si ferma se ROB o scheduler sono pieni.
 *  - ogni µop entra nello scheduler e parte appena i suoi operandi sono pronti e c'è una porta
 *    libera (6 ALU di cui 3 per i salti e 3 per le moltiplicazioni, 4 AGU: fino a 4 load e 2 store,
 *    FPU: 2 pipe somma + 2 pipe moltiplicazione/FMA da 512 bit, divisore non pipelinizzato).
 *    La partenza viene prenotata su un calendario delle porte: chi è entrato prima nello scheduler
 *    prenota prima (il più vecchio vince, come nell'hardware).
 *  - le load scendono nella gerarchia: L1D 4 cicli → L2 14 → L3 50 (+4 se la linea è nella cache 3D
 *    sotto il CCD) → DRAM via Infinity Fabric (link GMI CCD↔I/O die, 32 B/ciclo di fabric in lettura)
 *    e i 2 canali DDR5 del die di I/O; i tempi fuori dal core sono in nanosecondi. 24 miss in corso
 *    per core. Il prefetcher porta in anticipo le linee lette in sequenza, ma consuma la stessa banda.
 *  - un salto predetto male viene scoperto quando viene eseguito: il front-end del thread riparte
 *    13 cicli dopo (le µop del percorso sbagliato non sono simulate: i loro slot contano come persi)
 *  - RITIRO in ordine, fino a 8 µop per ciclo per core.
 * Gli slot di dispatch (8 per core per ciclo) sono classificati come nel metodo "top-down" di AMD/Intel:
 * ritirati, persi per salti sbagliati, front-end, attesa memoria, core (dipendenze/risorse), vuoti.
 * Come negli altri passi ogni stadio ha un tempo fisico: oltre la frequenza del percorso critico
 * gli stadi diventano multiciclo.
 */
(function (global) {
  'use strict';

  const makeRng = global.SimT1.makeRng;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const RING = 8192, MASK = RING - 1;
  // calendari di banda: secchi da BW cicli, ciascuno con BW cicli di trasferimento disponibili
  const BW = 32, NB = 1024, NBM = NB - 1;
  // porte di esecuzione (calendario per core)
  const P = { ALU: 0, BR: 1, MUL: 2, LD: 3, ST: 4, AGU: 5, FADD: 6, FMUL: 7 };
  const NP = 8;
  // scheduler: interi, memoria, virgola mobile
  const S_INT = 0, S_MEM = 1, S_FP = 2;
  const OPS = ['int', 'branch', 'load', 'store', 'fpadd', 'fpmul', 'fpdiv', 'simd', 'mul', 'hlt'];
  const OPI = {}; OPS.forEach((o, i) => { OPI[o] = i; });
  const MNEM = {
    int: ['ADD', 'SUB', 'AND', 'OR', 'XOR', 'CMP', 'TEST', 'LEA', 'MOV', 'SHL', 'INC', 'SETcc'],
    branch: ['JNE', 'JE', 'JL', 'JG', 'JMP', 'CALL', 'RET'],
    load: ['MOV', 'MOVZX', 'VMOVUPS', 'POP', 'CMP m'],
    store: ['MOV m', 'PUSH', 'VMOVUPS m'],
    fpadd: ['VADDPD', 'VSUBPD', 'VADDPS', 'VMAXPS'], fpmul: ['VMULPD', 'VFMADD231PD', 'VFMADD213PS'], fpdiv: ['VDIVPD', 'VSQRTPD'],
    simd: ['VPADDB', 'VPMADDWD', 'VPSHUFB', 'VPAVGB', 'VPERMB', 'VPDPBUSD'],
    mul: ['IMUL'], hlt: ['MWAIT'],
  };
  const MIX_KEYS = ['int', 'branch', 'load', 'store', 'fp', 'simd', 'hlt'];
  const LEV = { L1: 0, L2: 1, L3: 2, RAM: 3 };

  function deriveZ5(w, cpu) {
    const z = w.z5 || {};
    return Object.assign({}, w, {
      threads: z.threads ?? 32,
      pL1iMiss: clamp01(w.l1iMiss * Math.sqrt(16 / cpu.l1i.kb)),
      pOcMiss: clamp01(z.ocMiss ?? (w.l1iMiss * 4 + 0.01)),
      pL1dHit: 1 - clamp01(w.l1dMiss * Math.sqrt(16 / cpu.l1d.kb)),
      pL2Hit: 1 - clamp01((z.l2Miss ?? w.l2Miss) * Math.sqrt(256 / cpu.l2.kb)),
      l3Miss: z.l3Miss ?? 0.3,           // miss locale della L3 con 96 MB per CCD e 16 thread sul CCD
      // con SMT i due thread si dividono L1, op cache e L2: è come avere cache grandi la metà (miss × √2).
      // Vale per la parte dei miss che dipende dalla dimensione della cache, non per i dati letti in
      // sequenza una volta sola (streaming): quelli mancano la cache comunque.
      pL1iMissSmt: clamp01(w.l1iMiss * Math.sqrt(32 / cpu.l1i.kb)),
      pOcMissSmt: clamp01((z.ocMiss ?? (w.l1iMiss * 4 + 0.01)) * Math.SQRT2),
      pL1dHitSmt: 1 - clamp01(w.l1dMiss * Math.sqrt(16 / cpu.l1d.kb) * ((w.stream || 0) + (1 - (w.stream || 0)) * Math.SQRT2)),
      pL2HitSmt: 1 - clamp01((z.l2Miss ?? w.l2Miss) * Math.sqrt(256 / cpu.l2.kb) * ((w.stream || 0) + (1 - (w.stream || 0)) * Math.SQRT2)),
      pMispredict: clamp01(w.mispredict * cpu.bpFactor),
      depProb: z.depProb ?? w.depProb, depDist: z.depDist ?? w.depDist,
      mulFrac: z.mulFrac ?? 0.03,
      fmaFrac: z.fmaFrac ?? 0.6,
      gpuFrac: z.gpuFrac ?? 0,
      dmaPerUs: z.dmaPerUs ?? w.dmaPerUs ?? 0,
      haltNs: z.haltNs ?? w.haltNs,
      stream: w.stream || 0,
    });
  }

  class SimZ5 {
    constructor(cpu, workload, opts = {}) {
      this.cpu = cpu;
      this.seed = opts.seed ?? 1;
      this.freq = opts.freqGHz ?? cpu.nominalGHz;
      this.visual = opts.visual !== false;
      this.fp = opts.floorplan || (global.DIE_FLOORPLANS && global.DIE_FLOORPLANS[cpu.id]) || null;
      this.caps = new Uint8Array(NP);
      const pt = cpu.ports;
      [pt.alu, pt.br, pt.mul, pt.load, pt.store, pt.agu, pt.fpadd, pt.fpmul].forEach((v, i) => { this.caps[i] = v; });
      this.w = deriveZ5(workload, cpu);
      this.computeTiming();
      this.reset();
    }

    // ---------- tempo fisico ----------
    computeTiming() {
      this.kc = {};
      const U = (u) => this.U(u);
      this.kD = Math.max(U('DISP'), U('SCHED'), U('ROB'));      // front-end / dispatch / ritiro
      this.kA = U('ALU'); this.kG = U('AGU'); this.kL1 = U('L1D'); this.kF = U('FPU'); this.kL2 = U('L2'); this.kL3 = U('L3');
    }
    kOf(ns) { return Math.max(1, Math.ceil(ns * this.freq - 1e-9)); }
    stg(name) { return this.fp ? global.SignalTiming.busStages(this.fp, name) : 1; }
    K(name) {
      const n = name.replace(/^-/, '');
      return this.kc[n] || (this.kc[n] = this.stg(n) * this.kOf(global.SignalTiming.busStageNs(this.cpu, this.fp, n)));
    }
    U(unit) {
      const key = '#' + unit;
      return this.kc[key] || (this.kc[key] = this.kOf(global.SignalTiming.unitStageNs(this.cpu, unit)));
    }
    setFreq(f) { this.freq = f; this.computeTiming(); this.l3Rates(); }
    setWorkload(w) { this.w = deriveZ5(w, this.cpu); this.reset(); }
    get halted() { return this.cores.every((c) => c.sleep); }

    reset() {
      const c = this.cpu;
      this.rand = makeRng(this.seed);
      this.now = 0;
      this.ev = new Map();
      this.cores = []; this.threads = [];
      // il sistema operativo mette un thread per core, prima sul CCD 0, poi il secondo thread SMT
      const order = [];
      for (let t = 0; t < c.threadsPerCore; t++) for (let k = 0; k < c.cores; k++) order.push(k * c.threadsPerCore + t);
      const active = new Set(order.slice(0, this.w.threads));
      for (let k = 0; k < c.cores; k++) {
        const core = {
          id: k, ccd: Math.floor(k / c.coresPerCcd), thr: [], rr: 0, rrRet: 0,
          cal: new Uint8Array(NP * RING), sched: [0, 0, 0], schedDec: new Int32Array(3 * RING),
          mshr: [], fdivFree: 0, sleep: false, disp: 0, ret: 0, lastOps: [], lastTid: 0, reason: '',
        };
        for (let t = 0; t < c.threadsPerCore; t++) {
          const g = k * c.threadsPerCore + t, on = active.has(g);
          const th = {
            g, core: k, tid: t, on, st: on ? 'run' : 'off',
            rob: new Float64Array(c.robSize), robLev: new Uint8Array(c.robSize), robOp: new Uint8Array(c.robSize), head: 0, cnt: 0,
            recent: new Float64Array(16), ri: 0, feUntil: 0, feReason: '', ocRun: 0, mn: '', retired: 0, reason: on ? '' : 'nessun lavoro',
          };
          core.thr.push(th); this.threads.push(th);
        }
        this.cores.push(core);
      }
      for (const core of this.cores) core.smt = core.thr[0].on && core.thr[1].on;
      this.ccdThreads = [0, 0];
      for (const th of this.threads) if (th.on) this.ccdThreads[this.cores[th.core].ccd]++;
      this.l3Rates();
      // risorse condivise prenotate su calendari (come le porte dei core): una richiesta che arriva
      // prima non resta bloccata dietro una prenotata più avanti nel tempo
      this.l3Cal = [0, 1].map(() => [0, 1, 2, 3, 4, 5, 6, 7].map(() => new Uint8Array(RING)));   // 1 accesso per ciclo per slice
      const keys = ['umc0', 'umc1', 'rd0', 'rd1', 'wr0', 'wr1'];
      this.bwCal = {}; this.bwDone = { bytes: new Float64Array(NB) };
      for (const k of keys) { this.bwCal[k] = new Float32Array(NB); this.bwDone[k] = new Float64Array(NB); }
      // solo per la vista: fino a quando è prenotata ogni risorsa
      this.l3 = [0, 1].map(() => new Array(8).fill(0));
      this.gmiRd = [0, 0]; this.gmiWr = [0, 0]; this.umc = [0, 0];
      this.pcieFree = 0;
      this.packets = []; this.pkId = 0; this.flashes = []; this.spans = [];
      this.act = {};
      this.trace = [];
      this.resetStats();
    }

    // probabilità di hit nella L3 di ciascun CCD: 96 MB (32 sul CCD + 64 nella cache 3D) condivisi
    // dai thread attivi su quel CCD; con meno L3 i miss crescono come 1/√dimensione
    l3Rates() {
      const c = this.cpu, mb = c.l3.mbOnDie + c.l3.mbStacked;
      const sm = this.w.stream;
      this.pL3Hit = [0, 1].map((d) => 1 - clamp01(this.w.l3Miss * (sm + (1 - sm) * Math.sqrt(96 / mb) * Math.sqrt(Math.max(1, this.ccdThreads[d]) / 16))));
      this.pStacked = c.l3.mbStacked / mb;
    }

    resetStats() {
      this.stats = {
        cycles: 0, dispatched: 0, retired: 0, retiredByOp: {}, threadRetired: new Array(this.threads.length).fill(0),
        slots: 0, slotRet: 0, slotBad: 0, slotFe: 0, slotMem: 0, slotCore: 0, slotIdle: 0, slotMulti: 0,
        branches: 0, mispredicts: 0, ocMiss: 0, l1iAcc: 0, l1iMiss: 0,
        l1dAcc: 0, l1dHit: 0, l2Acc: 0, l2Hit: 0, l3Acc: 0, l3Hit: 0, l3Stacked: 0, ramAcc: 0, prefetched: 0,
        loadLat: [[0, 0], [0, 0], [0, 0], [0, 0]], mshrWait: 0, maxMshr: 0, maxDispPerCore: 0, maxRetPerCore: 0, maxRob: 0, maxPort: 0,
        gmiRdBusy: [0, 0], gmiWrBusy: [0, 0], umcBusy: [0, 0], ramBytes: 0, wrBytes: 0,
        fpOps: 0, gpuCmds: 0, nvme: 0, irqs: 0, hops: 0, multiHops: 0, mpPenalty: [0, 0],
      };
    }

    // ---------- eventi e helper ----------
    at(t, fn) {
      t = Math.max(Math.ceil(t), this.now + 1);
      let l = this.ev.get(t);
      if (!l) this.ev.set(t, (l = []));
      l.push(fn);
    }
    pk(path, t0, t1, kind, label, k) {
      if (k) {
        if (path.length === 1) { const g = this.stg(path[0]); if (g > 1) k = Math.ceil(k / g); }
        this.stats.hops++; if (k > 1) this.stats.multiHops++;
      }
      if (this.use) {
        const d = Math.max(0.5, t1 - t0);
        for (const n0 of path) {
          const n = n0[0] === '-' ? n0.slice(1) : n0, u = this.use[n] || (this.use[n] = { c: 0, kind });
          u.c += d; u.kind = kind;
        }
      }
      if (!this.visual) return;
      this.packets.push({ id: ++this.pkId, path, t0, t1: Math.max(t1, t0 + 0.5), kind, label: label || '', k: k || 1 });
    }
    a(u, n = 1) { this.act[u] = (this.act[u] || 0) + n; }
    span(u, t0, t1) { if (this.visual) this.spans.push({ u, t0, t1 }); }

    // prenota la prima partenza libera da t in poi su una porta (e, se data, su una seconda)
    reserve(core, a, b, t) {
      const cal = core.cal, caps = this.caps, lim = this.now + RING - 64;
      t = Math.ceil(t);
      while (t < lim) {
        const m = t & MASK, ia = a * RING + m;
        if (cal[ia] < caps[a] && (b < 0 || cal[b * RING + m] < caps[b])) {
          cal[ia]++; if (b >= 0) cal[b * RING + m]++;
          return t;
        }
        t++;
      }
      return t;
    }

    // occupa `cost` cicli di una risorsa di banda a partire da t; ritorna quando il trasferimento inizia
    // (ogni secchio ricorda dove finisce l'ultimo trasferimento; quello che sborda occupa il successivo)
    bw(key, t, cost, bytes) {
      const cal = this.bwCal[key], lim = Math.floor(this.now / BW) + NB - 2;
      for (let i = Math.max(Math.floor(t / BW), Math.floor(this.now / BW)); ; i++) {
        const base = i * BW, off = Math.max(cal[i & NBM], cal[(i - 1) & NBM] - BW);
        const start = Math.max(t, base + off);
        if (start < base + BW || i >= lim) {
          cal[i & NBM] = start + cost - base;
          // banda contata quando il trasferimento avviene davvero, non quando viene prenotato
          const dc = this.bwDone[key]; dc[i & NBM] += cost;
          if (bytes) this.bwDone.bytes[i & NBM] += bytes;
          return start;
        }
      }
    }
    // un accesso a una slice della L3 (uno per ciclo)
    slice(d, s, t) {
      const cal = this.l3Cal[d][s], lim = this.now + RING - 64;
      t = Math.ceil(t);
      while (t < lim && cal[t & MASK]) t++;
      cal[t & MASK] = 1;
      return t;
    }

    // ---------- un ciclo ----------
    step() {
      this.act = {};
      this.ci = { disp: 0, ret: 0, miss: 0, ram: 0, fp: 0, run: 0 };
      const evs = this.ev.get(this.now);
      if (evs) { this.ev.delete(this.now); for (const fn of evs) fn(); }
      const pm = (this.now - 1) & MASK;
      for (const d of this.l3Cal) for (const c of d) c[pm] = 0;
      if (this.now % BW === 0) {
        const ib = (Math.floor(this.now / BW) - 1) & NBM, D = this.bwDone, st = this.stats;
        for (const k in this.bwCal) this.bwCal[k][ib] = 0;
        st.umcBusy[0] += D.umc0[ib]; st.umcBusy[1] += D.umc1[ib]; st.gmiRdBusy[0] += D.rd0[ib]; st.gmiRdBusy[1] += D.rd1[ib];
        st.gmiWrBusy[0] += D.wr0[ib]; st.gmiWrBusy[1] += D.wr1[ib]; st.ramBytes += D.bytes[ib];
        for (const k in D) D[k][ib] = 0;
      }
      for (const core of this.cores) this.coreStep(core);
      this.dmaStep();
      this.account();
      this.now++;
    }

    coreStep(core) {
      const now = this.now, m = now & MASK, pm = (now - 1) & MASK;
      for (let s = 0; s < 3; s++) { const i = s * RING + m; core.sched[s] -= core.schedDec[i]; core.schedDec[i] = 0; }
      for (let p = 0; p < NP; p++) core.cal[p * RING + pm] = 0;
      core.disp = 0; core.ret = 0;
      this.retire(core);
      this.dispatch(core);
    }

    robCap(core) {
      const a = core.thr[0].st === 'run', b = core.thr[1].st === 'run';
      return a && b ? this.cpu.robSize >> 1 : this.cpu.robSize;     // ROB diviso a metà con SMT attivo
    }

    retire(core) {
      const now = this.now, st = this.stats;
      if (this.kD > 1 && now % this.kD) return;
      let n = 0;
      const T = core.thr, w = this.cpu.retireWidth;
      for (let pass = 0; pass < 2 && n < w; pass++) {
        const th = T[(core.rrRet + pass) & 1];
        while (n < w && th.cnt > 0 && th.rob[th.head] <= now) {
          const op = OPS[th.robOp[th.head]];
          th.head = (th.head + 1) % th.rob.length; th.cnt--;
          n++; th.retired++; st.threadRetired[th.g]++;
          st.retiredByOp[op] = (st.retiredByOp[op] || 0) + 1;
        }
      }
      core.rrRet ^= 1;
      if (n) {
        st.retired += n; core.ret = n; this.ci.ret += n;
        if (n > st.maxRetPerCore) st.maxRetPerCore = n;
        this.a('C' + core.id + '_ROB', n / 8);
      }
    }

    // perché un thread non può mandare µop in questo ciclo ('' = può)
    blocked(core, th, cap) {
      if (th.st !== 'run') return th.st;
      if (th.feUntil > this.now) return th.feReason;
      if (th.cnt >= cap) return th.robLev[th.head] >= LEV.L2 ? 'mem' : 'core';
      return '';
    }

    dispatch(core) {
      const now = this.now, st = this.stats, c = this.cpu, Wd = c.dispatchWidth;
      st.slots += Wd;
      const T = core.thr;
      if (T[0].st !== 'run' && T[1].st !== 'run') {
        core.sleep = true;
        st.slotIdle += Wd; core.reason = T[0].st === 'halt' || T[1].st === 'halt' ? 'C-state (MWAIT)' : 'nessun lavoro';
        return;
      }
      core.sleep = false;
      if (this.kD > 1 && now % this.kD) { st.slotMulti += Wd; return; }
      const cap = this.robCap(core);
      // dispatch condiviso fra i due thread: il primo (a turno) prende fino a 6 µop dalla sua pipe
      // dell'op cache, l'altro riempie gli slot che restano fino a 8
      let n = 0, why = '';
      core.lastOps.length = 0;
      for (let pass = 0; pass < 2 && n < Wd; pass++) {
        const th = T[(core.rr + pass) & 1], b = this.blocked(core, th, cap);
        if (b) { if (!why && th.st === 'run') why = b; continue; }
        const res = this.dispatchThread(core, th, Wd - n, cap);
        n += res.n; if (res.stop) why = res.stop;
      }
      core.rr ^= 1;
      st.slotRet += n; core.disp = n;
      if (n > st.maxDispPerCore) st.maxDispPerCore = n;
      this.lostSlots(Wd - n, why || 'core');
      core.reason = n ? '' : why;
      if (n) this.ci.run++;
    }

    // µop di un thread in questo ciclo (al massimo maxN). Ritorna quante e perché si è fermato.
    dispatchThread(core, th, maxN, cap) {
      const now = this.now, st = this.stats, c = this.cpu;
      const w = this.w, r = this.rand, n0 = core.id, kD = this.kD;
      // sorgente delle µop: op cache (6 per pipe) o decoder x86 del thread (4)
      if (th.ocRun > 0) th.ocRun--;
      else if (r() < (core.smt ? w.pOcMissSmt : w.pOcMiss)) { th.ocRun = 2; st.ocMiss++; }
      const width = Math.min(maxN, th.ocRun > 0 ? c.decWidth : c.opcWidth);
      let n = 0, stop = width < maxN ? 'fe' : '';
      core.lastTid = th.tid;
      let fpN = 0, ldN = 0, taken = 0;
      while (n < width) {
        if (th.cnt >= cap) { stop = th.robLev[th.head] >= LEV.L2 ? 'mem' : 'core'; break; }
        // tipo di µop
        let x = r(), op = 'int';
        for (const k of MIX_KEYS) { const p = w.mix[k] || 0; if (x < p) { op = k; break; } x -= p; }
        if (op === 'int' && r() < w.mulFrac) op = 'mul';
        if (op === 'fp') { const s = r(), fs = w.fpSplit; op = s < fs[0] ? 'fpadd' : s < fs[0] + fs[1] ? 'fpmul' : 'fpdiv'; }
        const sc = op === 'load' || op === 'store' ? S_MEM : op === 'fpadd' || op === 'fpmul' || op === 'fpdiv' || op === 'simd' ? S_FP : S_INT;
        const schedCap = sc === S_INT ? c.sched.int : sc === S_MEM ? c.sched.mem : c.sched.fp;
        if (core.sched[sc] >= schedCap) { stop = 'core'; break; }
        const list = MNEM[op], mn = list[(r() * list.length) | 0];
        th.mn = mn;
        if (core.lastOps.length < 8) core.lastOps.push(op);
        n++;
        // istruzione nella cache istruzioni? (un miss ferma il front-end di questo thread)
        st.l1iAcc++;
        if (r() < (core.smt ? w.pL1iMissSmt : w.pL1iMiss) / 4) {
          st.l1iMiss++;
          const lat = (r() < (core.smt ? w.pL2HitSmt : w.pL2Hit) ? c.l2.lat * this.kL2 : c.l3.lat * this.kL3);
          th.feUntil = now + lat; th.feReason = 'fe';
          this.a('C' + n0 + '_L1I');
          if (this.visual) this.pk(['c' + n0 + '_l2'], now, now + lat, 'miss', 'I$ MISS', 0);
        }
        // pronta quando lo sono i suoi operandi
        // due operandi: ciascuno, con probabilità depProb, è il risultato di una µop recente
        // (distanza geometrica: le dipendenze vicine sono le più frequenti)
        let ready = now + kD;
        for (let s = 0; s < 2; s++) {
          if (r() >= (s ? w.depProb * 0.6 : w.depProb)) continue;
          const d = Math.min(15, 1 + ((-Math.log(1 - r()) * w.depDist * 0.5) | 0));
          ready = Math.max(ready, th.recent[(th.ri - d) & 15]);
        }
        let t, done, lev = 0;
        switch (op) {
          case 'int': t = this.reserve(core, P.ALU, -1, ready); done = t + this.kA; break;
          case 'mul': t = this.reserve(core, P.MUL, P.ALU, ready); done = t + c.lat.mul * this.kA; break;
          case 'branch': {
            t = this.reserve(core, P.BR, P.ALU, ready); done = t + this.kA;
            st.branches++;
            if (r() < 0.6) taken++;                                // il front-end segue al massimo 2 salti presi per ciclo
            if (r() < w.pMispredict) {
              // scoperto in esecuzione: il front-end del thread riparte dopo la penalità
              st.mispredicts++;
              const back = done + c.mispredictPenalty * kD;
              th.feUntil = Math.max(th.feUntil, back); th.feReason = 'bad';
              st.mpPenalty[0] += back - done; st.mpPenalty[1]++;
              if (this.visual) { this.pk(['c' + n0 + '_fe'], done, back, 'flush', 'REDIRECT', 0); this.flashes.push({ t: done, core: n0 }); }
            }
            break;
          }
          case 'load': {
            t = this.reserve(core, P.LD, P.AGU, ready);
            const res = this.load(core, th, t + this.kG);
            done = res.done; lev = res.lev; ldN++;
            break;
          }
          case 'store': {
            t = this.reserve(core, P.ST, P.AGU, ready); done = t + this.kG;
            this.store(core, th, t);
            break;
          }
          case 'fpadd': t = this.reserve(core, P.FADD, -1, ready); done = t + c.lat.fpadd * this.kF; fpN++; break;
          case 'fpmul': t = this.reserve(core, P.FMUL, -1, ready); done = t + (r() < w.fmaFrac ? c.lat.fma : c.lat.fpmul) * this.kF; fpN++; break;
          case 'fpdiv': {
            t = this.reserve(core, P.FMUL, -1, Math.max(ready, core.fdivFree));
            core.fdivFree = t + 5 * this.kF;                        // divisore: una nuova divisione ogni 5 cicli
            done = t + c.lat.fpdiv * this.kF; fpN++;
            this.span('C' + n0 + '_FPU', t, done);
            break;
          }
          case 'simd': {
            const p = (core.cal[P.FADD * RING + (Math.ceil(ready) & MASK)] < this.caps[P.FADD]) ? P.FADD : P.FMUL;
            t = this.reserve(core, p, -1, ready); done = t + c.lat.simd * this.kF; fpN++;
            break;
          }
          case 'hlt': {
            t = ready; done = t + kD;
            this.halt(core, th);
            break;
          }
        }
        // scheduler: la µop occupa la sua voce finché non parte
        core.sched[sc]++;
        const tq = Math.min(t, now + RING - 64);
        core.schedDec[sc * RING + (tq & MASK)]++;
        // ROB
        const i = (th.head + th.cnt) % th.rob.length;
        th.rob[i] = done; th.robLev[i] = lev; th.robOp[i] = OPI[op]; th.cnt++;
        th.recent[th.ri & 15] = done; th.ri++;
        if (th.cnt > st.maxRob) st.maxRob = th.cnt;
        if (th.st !== 'run') { stop = 'idle'; break; }
        if (taken >= 2 && n < width) { stop = 'fe'; break; }
        if (th.feUntil > now) { stop = th.feReason; break; }
      }
      st.dispatched += n; this.ci.disp += n; this.ci.fp += fpN;
      // attività delle unità
      const C = 'C' + n0 + '_';
      this.a(C + (th.ocRun > 0 ? 'DEC' : 'OPC'), n / 8); this.a(C + 'BP', 0.5); this.a(C + 'REN', n / 8);
      this.a(C + 'SCH', n / 8); this.a(C + 'ALU', (n - fpN - ldN) / 6); this.a(C + 'PRF', n / 8);
      if (fpN) { this.a(C + 'FPU', fpN / 4); this.a(C + 'FPRF', fpN / 4); }
      if (ldN) { this.a(C + 'LSU', ldN / 4); this.a(C + 'L1D', ldN / 4); this.a(C + 'TLB', ldN / 4); }
      this.a('CORE' + n0, n / 8);
      if (this.visual && n) this.pk(['c' + n0 + '_fe'], now, now + kD, 'inst', th.mn, kD);
      return { n, stop };
    }

    lostSlots(k, why) {
      if (k <= 0) return;
      const st = this.stats;
      if (why === 'bad') st.slotBad += k;
      else if (why === 'fe') st.slotFe += k;
      else if (why === 'mem') st.slotMem += k;
      else if (why === 'idle' || why === 'halt' || why === 'off') st.slotIdle += k;
      else st.slotCore += k;
    }

    // ---------- memoria ----------
    // load che parte (indirizzo calcolato) al ciclo t. Ritorna quando il dato è pronto e da dove viene.
    load(core, th, t) {
      const c = this.cpu, st = this.stats, r = this.rand, n0 = core.id, d = core.ccd;
      st.l1dAcc++;
      if (r() < (core.smt ? this.w.pL1dHitSmt : this.w.pL1dHit)) {
        st.l1dHit++;
        const done = t + c.l1d.lat * this.kL1;
        st.loadLat[0][0] += done - t; st.loadLat[0][1]++;
        return { done, lev: LEV.L1 };
      }
      this.ci.miss++;
      // 24 miss in corso per core: se pieni si aspetta che uno finisca
      const ms = core.mshr;
      if (ms.length >= c.l1d.mshr) {
        let j = 0;
        for (let i = 0; i < ms.length; i++) if (ms[i] > t) ms[j++] = ms[i];
        ms.length = j;
      }
      let t0 = t;
      if (ms.length >= c.l1d.mshr) {
        let mn = Infinity, mi = 0;
        for (let i = 0; i < ms.length; i++) if (ms[i] < mn) { mn = ms[i]; mi = i; }
        st.mshrWait += mn - t0; t0 = mn; ms.splice(mi, 1);
      }
      st.l2Acc++;
      let done, lev;
      if (r() < (core.smt ? this.w.pL2HitSmt : this.w.pL2Hit)) {
        st.l2Hit++;
        done = t0 + c.l2.lat * this.kL2; lev = LEV.L2;
        this.a('C' + n0 + '_L2');
        this.pk(['c' + n0 + '_l2'], t0, t0 + this.K('c' + n0 + '_l2'), 'miss', 'L1 MISS', this.K('c' + n0 + '_l2'));
        this.pk(['-c' + n0 + '_l2'], done - this.K('c' + n0 + '_l2'), done, 'fill', 'L2 → L1', 0);
      } else {
        done = this.l3Access(core, t0, false); lev = done.lev; done = done.t;
      }
      ms.push(done);
      if (ms.length > st.maxMshr) st.maxMshr = ms.length;
      const li = lev;
      if (t0 === t) { st.loadLat[li][0] += done - t; st.loadLat[li][1]++; }
      return { done, lev };
    }

    // miss della L2 al ciclo t: L3 del CCD (con la cache 3D) e, se manca anche lì, la DRAM
    l3Access(core, t, write) {
      const c = this.cpu, st = this.stats, r = this.rand, n0 = core.id, d = core.ccd, f = this.freq;
      st.l3Acc++;
      const sl = (r() * 8) | 0, kq = this.K('c' + n0 + '_l3');
      const tSl = this.slice(d, sl, t + c.l2.lat * this.kL2 * 0.4);
      this.l3[d][sl] = Math.max(this.l3[d][sl], tSl + this.kL3);
      this.a('L3_' + d + '_' + sl); this.a('C' + n0 + '_L2');
      this.pk(['c' + n0 + '_l3'], t, t + kq, 'miss', 'L2 MISS', kq);
      if (r() < this.pL3Hit[d]) {
        st.l3Hit++;
        const stacked = r() < this.pStacked;
        let done = Math.ceil(tSl + (c.l3.lat - c.l2.lat * 0.4) * this.kL3);
        if (stacked) {
          st.l3Stacked++;
          done += c.l3.stackedExtra * this.kL3;
          this.pk(['tsv' + d], tSl, tSl + this.kL3 * 2, 'miss', 'V-Cache', 0);
          this.pk(['-tsv' + d], done - kq - this.kL3 * 2, done - kq, 'fill', 'V-Cache', 0);
          this.span('VC' + d, tSl, done - kq);
        }
        this.span('L3_' + d + '_' + sl, tSl, done - kq);
        this.pk(['-c' + n0 + '_l3'], done - kq, done, 'fill', 'L3 → L2', kq);
        return { t: done, lev: LEV.L3 };
      }
      // DRAM: richiesta sul link GMI verso il die di I/O, controller DDR5, ritorno sul link GMI
      st.ramAcc++; this.ci.ram++;
      const ch = (r() * c.mem.channels) | 0, hop = c.fabric.hopNs * f;
      const tMiss = Math.ceil(tSl + (c.l3.lat - c.l2.lat * 0.4) * this.kL3);
      // il prefetcher ha chiesto la linea in anticipo (lettura in sequenza): stessa banda, meno attesa
      const pref = r() < Math.min(0.98, this.w.stream * 1.08);
      if (pref) st.prefetched++;
      // con il prefetch la latenza della DRAM è già passata: la linea arriva appena il canale e il link
      // GMI la possono servire. Se la banda è satura la coda cresce e il prefetch non basta più.
      const tReq = tMiss;
      const lineCh = 64 / (c.mem.mts * 8 / 1000 * c.mem.efficiency) * f;             // 64 B su un canale DDR5 (cicli)
      const lineRd = 64 / (c.fabric.readBytes * c.fabric.fclkMHz / 1000) * f;
      const kG = this.K('ccd' + d + '_gmi'), kI = this.K('iod_gmi' + d), kU = this.K('df_umc' + ch);
      const tIod = tReq + kG + hop * 0.5 + kI;
      const uStart = this.bw('umc' + ch, tIod + kU, lineCh, 64);
      this.umc[ch] = Math.max(this.umc[ch], uStart + lineCh);
      const ready = uStart + (pref ? lineCh : c.mem.latencyNs * f);
      const gStart = this.bw('rd' + d, ready + kU + kI, lineRd);
      this.gmiRd[d] = Math.max(this.gmiRd[d], gStart + lineRd);
      let done = Math.ceil(gStart + lineRd + hop * 0.5 + kG + kq);
      if (pref) done = Math.max(done, Math.ceil(t + c.l2.lat * this.kL2));
      const P0 = Math.max(t, tReq);
      if (this.visual || this.use) {
        this.pk(['ccd' + d + '_gmi', 'gmi' + d + '_wr', 'iod_gmi' + d, 'df_umc' + ch, 'umc' + ch + '_phy', 'ddr' + ch], P0, Math.max(P0 + 1, uStart), 'miss', pref ? 'PREFETCH' : 'RD', 0);
        const back = Math.max(P0 + 2, done - kG - kq - hop * 0.5 - lineRd - kU - kI);
        this.pk(['-ddr' + ch, '-umc' + ch + '_phy', '-df_umc' + ch, '-iod_gmi' + d, 'gmi' + d + '_rd', '-ccd' + d + '_gmi'], back, done - kq, 'fill', 'DATA', 0);
        this.pk(['-c' + n0 + '_l3'], done - kq, done, 'fill', 'DATA', kq);
      }
      this.span('GMI' + d, tIod - kI, tIod); this.span('IGMI' + d, tIod - kI, tIod);
      this.span('UMC' + ch, tIod, uStart + lineCh); this.span('DDRPHY', uStart, ready);
      this.span('DIMM', uStart, ready); this.span('DIMM' + ch, uStart, ready); this.span('DF', tIod, tIod + kU);
      this.span('GMI' + d, gStart, gStart + lineRd); this.span('IGMI' + d, gStart, gStart + lineRd);
      return { t: done, lev: LEV.RAM };
    }

    store(core, th, t) {
      const w = this.w, r = this.rand, st = this.stats, n0 = core.id, d = core.ccd, c = this.cpu, f = this.freq;
      this.a('C' + n0 + '_LSU', 0.25); this.a('C' + n0 + '_L1D', 0.25);
      // comando verso la scheda video (scrittura write-combining in una BAR PCIe)
      if (w.gpuFrac && r() < w.gpuFrac) {
        st.gpuCmds++;
        const t1 = t + this.K('c' + n0 + '_l3') + this.K('ccd' + d + '_gmi') + c.fabric.hopNs * f + this.K('iod_gmi' + d) + this.K('df_pcie');
        this.pk(['c' + n0 + '_l3', 'ccd' + d + '_gmi', 'gmi' + d + '_wr', 'iod_gmi' + d, 'df_pcie', 'pcie_gpu'], t, t1 + c.pcie.latencyNs * f * 0.3, 'agp', 'CMD GPU', 0);
        this.span('PCIE', t1 - this.K('df_pcie'), t1); this.span('GPU', t1, t1 + c.pcie.latencyNs * f);
        return;
      }
      // le scritture che mancano tutte le cache tornano in DRAM (write-back): banda GMI in scrittura e canale DDR5
      if (r() < (1 - w.pL1dHit) * (1 - w.pL2Hit) * (1 - this.pL3Hit[d])) {
        const lineWr = 64 / (c.fabric.writeBytes * c.fabric.fclkMHz / 1000) * f, lineCh = 64 / (c.mem.mts * 8 / 1000 * c.mem.efficiency) * f;
        const g0 = this.bw('wr' + d, t, lineWr); this.gmiWr[d] = Math.max(this.gmiWr[d], g0 + lineWr);
        const ch = (r() * c.mem.channels) | 0, u0 = this.bw('umc' + ch, g0 + c.fabric.hopNs * f, lineCh, 64);
        this.umc[ch] = Math.max(this.umc[ch], u0 + lineCh);
        this.pk(['c' + n0 + '_l3', 'ccd' + d + '_gmi', 'gmi' + d + '_wr', 'iod_gmi' + d, 'df_umc' + ch, 'umc' + ch + '_phy', 'ddr' + ch], g0, u0 + lineCh, 'store', 'WB', 0);
      }
    }

    // MWAIT: il thread si ferma finché non arriva un interrupt (tempi compressi)
    halt(core, th) {
      th.st = 'halt'; th.reason = 'C-state (MWAIT)';
      const d = Math.max(80, Math.round(this.w.haltNs * this.freq * (0.5 + this.rand())));
      const t = this.now + d;
      this.at(t, () => {
        // interrupt dal die di I/O (APIC/SMU) al core
        const dd = core.ccd, k = this.K('iod_gmi' + dd) + this.K('ccd' + dd + '_gmi') + this.cpu.fabric.hopNs * this.freq;
        this.pk(['-iod_gmi' + dd, 'gmi' + dd + '_rd', '-ccd' + dd + '_gmi'], this.now, this.now + k, 'irq', 'INT', 0);
        this.stats.irqs++; this.a('SMU');
        this.at(this.now + k, () => { th.st = 'run'; th.reason = ''; });
      });
    }

    // DMA dall'SSD NVMe (PCIe 5.0 x4) verso la RAM
    dmaStep() {
      const rate = this.w.dmaPerUs || 0;
      if (!rate || this.rand() >= rate / (1000 * this.freq)) return;
      const c = this.cpu, f = this.freq, now = this.now, st = this.stats, ch = (this.rand() * c.mem.channels) | 0;
      st.nvme++;
      const d0 = c.pcie.latencyNs * f * 0.5, lineCh = 64 / (c.mem.mts * 8 / 1000 * c.mem.efficiency) * f;
      const t1 = now + d0 + this.K('df_pcie') + this.K('df_umc' + ch);
      const u0 = this.bw('umc' + ch, t1, lineCh, 64);                                      // 512 B per trasferimento: 8 linee
      for (let i = 1; i < 8; i++) this.bw('umc' + ch, u0, lineCh, 64);
      this.umc[ch] = Math.max(this.umc[ch], u0 + lineCh * 8);
      this.pk(['-pcie_nvme', '-df_pcie', 'df_umc' + ch, 'umc' + ch + '_phy', 'ddr' + ch], now, u0 + lineCh * 8, 'dma', 'DMA', 0);
      this.span('SSD', now, now + d0); this.span('PCIE', now + d0 * 0.8, t1); this.span('UMC' + ch, u0, u0 + lineCh * 8);
    }

    account() {
      const st = this.stats, now = this.now, cpu = this.cpu;
      st.cycles++;
      // attività: un core addormentato (C-state) non consuma potenza dinamica
      let alpha = 0, run = 0, wait = 0;
      for (const core of this.cores) {
        if (core.sleep) { alpha += 0.02; continue; }
        alpha += 0.22 + 0.78 * Math.min(1, (core.disp + core.ret) / 10);
      }
      for (const th of this.threads) { if (th.st === 'run') { if (th.feUntil > now || th.cnt >= this.cpu.robSize >> 1) wait++; else run++; } }
      alpha /= cpu.cores;
      if (this.visual) {
        for (const s of this.spans) if (s.t0 <= now && now < s.t1) this.a(s.u);
        if ((now & 31) === 0) {
          this.spans = this.spans.filter((s) => s.t1 >= now);
          this.packets = this.packets.filter((p) => p.t1 >= now - Math.max(4, 3 * this.freq));
          if (this.packets.length > 6000) this.packets.splice(0, this.packets.length - 6000);
          this.flashes = this.flashes.filter((x) => x.t > now - 40);
        }
      }
      if (this.ci.ram) this.a('DF', 0.5);
      this.trace.push({ iss: this.ci.disp, ret: this.ci.ret, miss: this.ci.miss, ram: this.ci.ram, fp: this.ci.fp, run, wait, alpha });
      if (this.trace.length > 256) this.trace.shift();
    }

    // ---------- grandezze derivate ----------
    windowIPC() { const t = this.trace; if (!t.length) return 0; let s = 0; for (const x of t) s += x.ret; return s / t.length; }
    windowAlpha() { const t = this.trace; if (!t.length) return 0.2; let s = 0; for (const x of t) s += x.alpha; return s / t.length; }
    power(alpha) {
      const c = this.cpu, ratio = this.freq / c.nominalGHz;
      const vr = Math.max(0.62, 0.55 + 0.45 * ratio);       // curva V/f: ~0.8 V a 2 GHz, 1.3 V a 5.6 GHz
      const a = alpha ?? this.windowAlpha();
      const V = c.vNom * vr;
      const P = c.pStatic * vr * vr + c.pDynNom * a * ratio * vr * vr;
      return { V, P, T: c.tAmb + P * c.rth };
    }
    ipc() { return this.stats.cycles ? this.stats.retired / this.stats.cycles : 0; }
    // banda DRAM media in GB/s
    ramGBs() { const s = this.stats; return s.cycles ? s.ramBytes / (s.cycles / this.freq) : 0; }
  }

  SimZ5.MNEM = MNEM;
  SimZ5.LEV = LEV;
  global.SimZ5 = SimZ5;
})(typeof window !== 'undefined' ? window : globalThis);
