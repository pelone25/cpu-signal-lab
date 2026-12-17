/*
 * Motore ciclo per ciclo dell'UltraSPARC T1 / OpenSPARC T1 (8 core × 4 thread).
 *
 * Segue la microarchitettura descritta nella specifica ufficiale OpenSPARC T1:
 *  - ogni core emette UNA istruzione per ciclo; a ogni ciclo sceglie il thread pronto
 *    eseguito meno di recente (priorità Rdy > SpecRdy > Run), nessun riordino, nessun
 *    branch predictor: un salto toglie il thread finché non è risolto in E
 *  - un load viene considerato hit (il thread resta schedulabile a bassa priorità, SpecRdy);
 *    se in M si scopre il miss, le istruzioni successive di quel thread vengono annullate
 *    (rollback) e il thread aspetta il ritorno dalla L2
 *  - la LSU di ogni core manda al massimo un pacchetto per ciclo sulla PCX, con priorità
 *    miss I$ > miss D$ > store > FPU/I/O; un solo load e un solo store TSO in corso per thread
 *  - crossbar: 3 stadi (richiesta, arbitraggio, trasmissione), un pacchetto per ciclo per
 *    destinazione, il più vecchio vince; il ritorno dei miss I$ sono 2 pacchetti consecutivi
 *  - L2: 4 banchi indipendenti, pipeline di 8 cicli (9 per I$), 16 miss in corso per banco,
 *    ognuno col suo controller DRAM; i tempi della DRAM sono in nanosecondi
 *  - FPU unica per tutto il chip, raggiunta via crossbar: FADD 4, FMUL 7 (1 ogni 2), FDIV 32
 *  - il programma è statistico (mix, hit rate), la macchina è simulata davvero
 * Come nel passo 1, ogni stadio ha un tempo fisico (logica + filo): oltre la frequenza del
 * percorso critico gli stadi diventano multiciclo.
 */
(function (global) {
  'use strict';

  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const MNEM = {
    int: ['ADD', 'SUB', 'OR', 'AND', 'XOR', 'SLL', 'SRL', 'SETHI', 'CMP', 'MOV', 'ADDcc', 'ANDN'],
    branch: ['BNE', 'BE', 'BG', 'BA', 'CALL', 'RET', 'BRZ'],
    load: ['LDX', 'LDUW', 'LDUB', 'LDX'],
    store: ['STX', 'STW', 'STB'],
    fpadd: ['FADDd', 'FSUBd', 'FCMPd'], fpmul: ['FMULd'], fpdiv: ['FDIVd'],
    mul: ['MULX', 'SMUL'], div: ['UDIVX', 'SDIVX'],
    hlt: ['WRHPR'],
  };
  const MIX_KEYS = ['int', 'branch', 'load', 'store', 'fp', 'simd', 'hlt'];
  // destinazioni della PCX (ordine dei bit di spc_pcx_req_pq[4:0] + FPU)
  const DESTS = ['L2_0', 'L2_1', 'L2_2', 'L2_3', 'IOB', 'FPU'];
  const PRIO = { imiss: 0, ldmiss: 1, st: 2, fp: 3, io: 3 };

  function deriveT1(w, cpu) {
    const t = w.t1 || {};
    const n = t.threads ?? 32;
    const effL2 = cpu.l2.kb / Math.sqrt(Math.max(1, n));       // la L2 è condivisa da tutti i thread attivi
    return Object.assign({}, w, {
      threads: n,
      pL1iMiss: clamp01(w.l1iMiss * Math.sqrt(16 / cpu.l1i.kb)),
      pL1dHit: 1 - clamp01(w.l1dMiss * Math.sqrt(16 / cpu.l1d.kb)),
      pL2Hit: 1 - clamp01(w.l2Miss * Math.sqrt(256 / effL2)),
      mulFrac: t.mulFrac ?? 0.01, divFrac: t.divFrac ?? 0.002,
      pioFrac: t.pioFrac ?? w.agpFrac ?? 0,
      haltNs: t.haltNs ?? w.haltNs,
    });
  }

  class SimT1 {
    constructor(cpu, workload, opts = {}) {
      this.cpu = cpu;
      this.seed = opts.seed ?? 1;
      this.freq = opts.freqGHz ?? cpu.nominalGHz;
      this.visual = opts.visual !== false;
      this.fp = opts.floorplan || (global.DIE_FLOORPLANS && global.DIE_FLOORPLANS[cpu.id]) || null;
      this.w = this.derive(workload, cpu);
      this.computeTiming();
      this.reset();
    }

    // ---------- tempo fisico ----------
    computeTiming() {
      this.kc = {};
      this.kPipe = Math.max(this.U('IFU'), this.U('EXU'), this.U('LSU'));
    }
    kOf(ns) { return Math.max(1, Math.ceil(ns * this.freq - 1e-9)); }
    K(name) {
      const n = name.replace(/^-/, '');
      return this.kc[n] || (this.kc[n] = this.kOf(global.SignalTiming.busStageNs(this.cpu, this.fp, n)));
    }
    U(unit) {
      const key = '#' + unit;
      return this.kc[key] || (this.kc[key] = this.kOf(global.SignalTiming.unitStageNs(this.cpu, unit)));
    }
    setFreq(f) { this.freq = f; this.computeTiming(); }
    derive(w, cpu) { return deriveT1(w, cpu); }
    setWorkload(w) { this.w = this.derive(w, this.cpu); this.reset(); }
    get halted() { return false; }

    reset() {
      const c = this.cpu;
      this.rand = makeRng(this.seed);
      this.now = 0;
      this.ev = new Map();
      this.cores = [];
      this.threads = [];
      const nAct = this.w.threads;
      // i thread attivi sono distribuiti sui core in modo uniforme (come fa Solaris)
      const order = [];
      for (let t = 0; t < c.threadsPerCore; t++) for (let k = 0; k < c.cores; k++) order.push(k * c.threadsPerCore + t);
      const active = new Set(order.slice(0, nAct));
      for (let k = 0; k < c.cores; k++) {
        const core = { id: k, thr: [], issueBusy: 0, mulBusy: 0, divBusy: 0, lsuQ: [], lsuBusy: 0, pipe: [], selSeq: 0 };
        for (let t = 0; t < c.threadsPerCore; t++) {
          const g = k * c.threadsPerCore + t;
          const th = { g, core: k, tid: t, on: active.has(g), st: active.has(g) ? 'rdy' : 'off', readyAt: 0, spec: false, specUntil: 0, specList: [],
            reason: active.has(g) ? '' : 'parcheggiato', lastSel: -1 - t, sb: 0, sbBusy: false, mn: '' };
          core.thr.push(th);
          this.threads.push(th);
        }
        this.cores.push(core);
      }
      this.pcxFree = DESTS.map(() => 0);
      this.cpxFree = this.cores.map(() => 0);
      this.banks = [0, 1, 2, 3].map((b) => ({ id: b, freeAt: 0, mshr: [] }));
      this.dram = [0, 1, 2, 3].map(() => ({ freeAt: 0 }));
      this.fpu = { fpadd: 0, fpmul: 0, fpdiv: 0, inFree: 0 };
      this.packets = []; this.pkId = 0; this.flashes = []; this.spans = [];
      this.act = {};
      this.trace = [];
      this.resetStats();
    }

    resetStats() {
      this.stats = {
        cycles: 0, issued: 0, retired: 0, rolled: 0, retiredByOp: {},
        slots: 0, slotIssue: 0, slotMulti: 0, slotMem: 0, slotFpu: 0, slotOther: 0, slotIdle: 0,
        l1iAcc: 0, l1iMiss: 0, l1dAcc: 0, l1dHit: 0, l2Acc: 0, l2Hit: 0, ramAcc: 0,
        missLat: [0, 0], ramLat: [0, 0], fpLat: [0, 0],
        pcxPk: 0, cpxPk: 0, pcxWait: 0, maxPcxPerDest: 0, maxCpxPerDest: 0,
        fpuBusyBy: { fpadd: 0, fpmul: 0, fpdiv: 0 }, fpOps: 0, stores: 0, sbFull: 0, pio: 0, dma: 0, irqs: 0,
        hops: 0, multiHops: 0, maxMshr: 0, maxSb: 0, threadIssues: new Array(32).fill(0),
      };
      this.pcxCount = new Map(); this.cpxCount = new Map();
    }

    // ---------- eventi e helper ----------
    at(t, fn) {
      t = Math.max(t, this.now + 1);
      let l = this.ev.get(t);
      if (!l) this.ev.set(t, (l = []));
      l.push(fn);
    }
    pk(path, t0, t1, kind, label, k) {
      if (k) { this.stats.hops++; if (k > 1) this.stats.multiHops++; }
      if (this.use) {                                   // tempo reale: quanto è occupato ogni filo
        const d = Math.max(0.5, t1 - t0);
        for (const n0 of path) {
          const n = n0[0] === '-' ? n0.slice(1) : n0, u = this.use[n] || (this.use[n] = { c: 0, kind });
          u.c += d; u.kind = kind;
        }
      }
      if (!this.visual) return;
      this.packets.push({ id: ++this.pkId, path, t0, t1: Math.max(t1, t0 + 0.5), kind, label: label || '', k: k || 1 });
    }
    hop(bus, t0, kind, label) { const k = this.K(bus); this.pk([bus], t0, t0 + k, kind, label, k); return k; }
    a(u, n = 1) { this.act[u] = (this.act[u] || 0) + n; }
    span(u, t0, t1) { if (this.visual) this.spans.push({ u, t0, t1 }); }

    // pacchetto sulla PCX: dal core c (al ciclo t) verso la destinazione d. Ritorna il ciclo di arrivo.
    pcx(c, t, d, kind, label) {
      const dest = DESTS[d];
      const k1 = this.K('pcx_c' + c), ka = this.U('CCX');
      const want = t + k1 + ka - 1;                       // PQ + PA
      const deliver = Math.max(want, this.pcxFree[d]);    // PX: un pacchetto per ciclo per destinazione
      this.pcxFree[d] = deliver + 1;
      this.stats.pcxPk++; this.stats.pcxWait += deliver - want;
      this.countDest(this.pcxCount, d, deliver, 'maxPcxPerDest');
      const bus2 = d < 4 ? 'pcx_b' + d : d === 4 ? 'pcx_iob' : 'pcx_fpu';
      const k2 = this.K(bus2);
      this.pk(['pcx_c' + c], t, t + k1, kind, label, k1);
      this.pk([bus2], deliver, deliver + k2, kind, label, k2);
      this.span('PCX', t + k1, deliver + 1);
      return deliver + k2;
    }
    // pacchetto/i sulla CPX dalla sorgente s (0-3 banchi, 4 IOB, 5 FPU) al core c, pronto al ciclo t.
    cpx(s, t, c, kind, label, npk = 1) {
      const bus1 = s < 4 ? 'cpx_b' + s : s === 4 ? 'cpx_iob' : 'cpx_fpu';
      const k1 = this.K(bus1), ka = this.U('CCX');
      const want = t + k1 + ka - 1;
      const deliver = Math.max(want, this.cpxFree[c]);
      this.cpxFree[c] = deliver + npk;
      this.stats.cpxPk += npk;
      for (let i = 0; i < npk; i++) this.countDest(this.cpxCount, c, deliver + i, 'maxCpxPerDest');
      const k2 = this.K('cpx_c' + c);
      this.pk([bus1], t, t + k1, kind, label, k1);
      this.pk(['cpx_c' + c], deliver, deliver + k2 + npk - 1, kind, label, k2);
      this.span('CPX', t + k1, deliver + npk);
      return deliver + k2 + npk - 1;
    }
    countDest(map, d, t, key) {
      const k = t * 8 + d, n = (map.get(k) || 0) + 1;
      map.set(k, n);
      if (n > this.stats[key]) this.stats[key] = n;
    }

    // accesso a un banco L2 che arriva al ciclo t. Ritorna il ciclo in cui il dato esce dal banco.
    l2Access(b, t, imiss, write) {
      const c = this.cpu, bank = this.banks[b], st = this.stats, kL = this.U('L2');
      const start = Math.max(t, bank.freeAt);
      bank.freeAt = start + kL;
      st.l2Acc++;
      this.a('L2T' + b); this.a('L2_' + b);
      const pipe = (imiss ? c.l2.ipipe : c.l2.pipe) * kL;
      const hit = write || this.rand() < this.w.pL2Hit;
      if (hit) {
        st.l2Hit++;
        this.span('L2D' + b, start + 2 * kL, start + pipe);
        return start + pipe;
      }
      // miss: MSHR → controller DRAM del banco (tempi in ns) → riempimento
      bank.mshr = bank.mshr.filter((x) => x > start);
      let s2 = start;
      if (bank.mshr.length >= c.l2.mshr) s2 = Math.min(...bank.mshr);
      const f = this.freq, dr = this.dram[b];
      const kq = this.K('dram_b' + b);
      const tReq = s2 + 3 * kL;
      const dStart = Math.max(tReq + kq, dr.freeAt);
      dr.freeAt = dStart + c.mem.lineNs * f;               // banda: una linea da 64 B per canale ogni ~7.5 ns
      const ready = Math.ceil(dStart + c.mem.latencyNs * f);
      this.pk(['-dram_b' + b, 'ddr' + b], tReq, dStart + c.mem.latencyNs * f * 0.3, 'miss', 'RAS/CAS');
      this.pk(['-ddr' + b, 'dram_b' + b], ready - c.mem.latencyNs * f * 0.25, ready + kq, 'fill', 'DATA');
      this.span('DRAM' + b, tReq, ready); this.span('DIMM', dStart, ready); this.span('DIMM' + b, dStart, ready);
      const done = ready + kq + pipe;
      bank.mshr.push(done);
      if (bank.mshr.length > st.maxMshr) st.maxMshr = bank.mshr.length;
      st.ramAcc++; st.ramLat[0] += done - start; st.ramLat[1]++;
      return done;
    }

    // ---------- un ciclo ----------
    step() {
      this.act = {};
      this.ci = { iss: 0, pcx: 0, cpx: 0, miss: 0, fpu: 0 };
      const evs = this.ev.get(this.now);
      if (evs) { this.ev.delete(this.now); for (const fn of evs) fn(); }
      for (const core of this.cores) { this.lsuStep(core); this.issue(core); }
      this.dmaStep();
      this.account();
      this.now++;
    }

    pick(core) {
      const now = this.now;
      let best = null, bestP = 9;
      for (const th of core.thr) {
        if (th.st !== 'rdy' || th.readyAt > now) continue;
        const p = th.spec && th.specUntil > now ? 1 : 0;       // Rdy prima di SpecRdy
        if (p < bestP || (p === bestP && th.lastSel < best.lastSel)) { best = th; bestP = p; }
      }
      return best;
    }

    issue(core) {
      const now = this.now, c = this.cpu, w = this.w, st = this.stats, r = this.rand, kp = this.kPipe;
      st.slots++;
      if (now < core.issueBusy) { st.slotMulti++; return; }     // stadio multiciclo: la pipeline tiene il dato
      const th = this.pick(core);
      if (!th) { this.classifyIdle(core); return; }
      core.issueBusy = now + kp;
      th.lastSel = now;
      th.reason = '';
      st.slotIssue++; st.issued++; st.threadIssues[th.g]++;
      this.ci.iss++;
      // istruzione
      let x = r(), op = 'int';
      for (const k of MIX_KEYS) { const p = w.mix[k] || 0; if (x < p) { op = k; break; } x -= p; }
      if (op === 'simd') op = 'int';                 // il T1 non ha un'unità SIMD
      if (op === 'int') { const y = r(); if (y < w.mulFrac) op = 'mul'; else if (y < w.mulFrac + w.divFrac) op = 'div'; }
      if (op === 'fp') { const s = r(), fs = w.fpSplit; op = s < fs[0] ? 'fpadd' : s < fs[0] + fs[1] ? 'fpmul' : 'fpdiv'; }
      const list = MNEM[op], mn = list[(r() * list.length) | 0];
      th.mn = mn;
      const ins = { th, op, mn, t: now, rolled: false };
      const inSpec = th.spec && th.specUntil > now;
      if (inSpec) th.specList.push(ins);
      core.pipe.unshift({ tid: th.tid, mn, op, t: now });
      if (core.pipe.length > 6) core.pipe.length = 6;
      const cn = core.id, P = 'C' + cn + '_';
      this.a(P + 'IFU'); this.a(P + 'IRF'); this.a(P + 'EXU'); this.a('CORE' + cn);
      // ritiro in W (S→D→E→M→W) se non annullata
      this.at(now + 4 * kp, () => {
        if (ins.rolled) return;
        st.retired++; st.retiredByOp[op] = (st.retiredByOp[op] || 0) + 1;
      });
      // miss nella cache istruzioni (una linea da 32 B = 8 istruzioni, 2 lette per ciclo)
      if (r() < w.pL1iMiss) {
        st.l1iAcc++; st.l1iMiss++;
        this.a(P + 'ICACHE');
        this.wait(th, 'miss I$', Infinity);
        this.lsuReq(core, { kind: 'imiss', t: now + c.coreImissReq * kp, th });
        ins.rolled = true; st.rolled++;
        return;
      }
      st.l1iAcc++; this.a(P + 'ICACHE');
      const tE = now + 2 * kp, tM = now + 3 * kp;
      // durante la finestra speculativa di un load, un'istruzione a lunga latenza non può partire:
      // viene annullata (rollback per conflitto) e il thread riprova quando il load è confermato
      if (inSpec && op !== 'int' && op !== 'branch') {
        ins.rolled = true; st.rolled++;
        th.readyAt = th.specUntil + 1;
        return;
      }
      switch (op) {
        case 'branch':
          th.readyAt = now + (c.branchWait + 1) * kp;          // fuori finché il salto non è risolto
          th.reason = 'salto';
          break;
        case 'load': {
          st.l1dAcc++; this.a(P + 'DCACHE'); this.a(P + 'DTLB'); this.a(P + 'LSU');
          const hit = r() < w.pL1dHit;
          th.readyAt = now + 1;
          th.spec = true; th.specUntil = tM; th.specList = [];     // SpecRdy: speculato hit
          if (hit) { st.l1dHit++; break; }
          // miss scoperto in M: rollback delle istruzioni successive del thread
          this.at(tM, () => {
            if (ins.rolled) return;
            for (const i of th.specList) if (!i.rolled) { i.rolled = true; st.rolled++; }
            th.specList = [];
            th.spec = false;
            this.wait(th, 'miss D$', Infinity);
            this.ci.miss = 1;
            this.lsuReq(core, { kind: 'ldmiss', t: tM + c.coreMissReq * kp - 1, th, t0: tM });
          });
          break;
        }
        case 'store': {
          this.a(P + 'STB'); this.a(P + 'LSU');
          const pio = r() < w.pioFrac;
          if (th.sb >= c.sbSize) {                           // store buffer pieno: rollback, il thread aspetta
            ins.rolled = true; st.rolled++; st.sbFull++;
            this.wait(th, 'store buffer pieno', Infinity);
            th.waitSb = true;
            break;
          }
          th.sb++; st.stores++; if (th.sb > st.maxSb) st.maxSb = th.sb;
          th.readyAt = now + 1;
          if (!th.sbBusy) this.drainStore(core, th, tM, pio);
          else (th.sbQ || (th.sbQ = [])).push(pio);
          break;
        }
        case 'mul':
          if (core.mulBusy > tE) { th.readyAt = core.mulBusy; ins.rolled = true; st.rolled++; th.reason = 'MUL occupato'; break; }
          core.mulBusy = tE + 2 * this.U('MUL');
          this.a(P + 'MUL'); this.span(P + 'MUL', tE, tE + c.mulLat * this.U('MUL'));
          th.readyAt = tE + c.mulLat * this.U('MUL') - kp; th.reason = 'moltiplicazione';
          break;
        case 'div':
          if (core.divBusy > tE) { th.readyAt = core.divBusy; ins.rolled = true; st.rolled++; th.reason = 'DIV occupato'; break; }
          core.divBusy = tE + c.divLat * this.U('EXU');
          this.span(P + 'EXU', tE, core.divBusy);
          th.readyAt = core.divBusy; th.reason = 'divisione';
          break;
        case 'fpadd': case 'fpmul': case 'fpdiv':
          this.a(P + 'FFU');
          this.wait(th, 'FPU', Infinity);                    // il thread esce finché il risultato non torna
          this.lsuReq(core, { kind: 'fp', t: tE, th, fop: op, t0: now });
          break;
        case 'hlt': {
          this.wait(th, 'in pausa (idle)', Infinity);
          th.st = 'halt';
          const d = Math.max(60, Math.round(w.haltNs * this.freq * (0.5 + this.rand())));
          this.at(now + d, () => this.wake(core, th));
          break;
        }
        default:
          th.readyAt = now + 1;
      }
    }

    wait(th, reason, until) { th.st = 'wait'; th.reason = reason; th.readyAt = until; }
    ready(th, t) {
      const go = () => { th.st = 'rdy'; th.readyAt = this.now; th.reason = ''; th.spec = false; };
      if (t <= this.now) go(); else this.at(t, go);
    }

    classifyIdle(core) {
      const st = this.stats;
      let mem = 0, fpu = 0, other = 0, on = 0;
      for (const th of core.thr) {
        if (th.st === 'off' || th.st === 'halt') continue;
        on++;
        if (th.reason === 'FPU') fpu++;
        else if (th.reason.startsWith('miss') || th.reason.startsWith('store')) mem++;
        else other++;
      }
      if (!on) st.slotIdle++;
      else if (mem >= fpu && mem >= other) st.slotMem++;
      else if (fpu >= other) st.slotFpu++;
      else st.slotOther++;
    }

    // interrupt dall'IOB: il thread si sveglia
    wake(core, th) {
      const t = this.now;
      this.a('IOB');
      const arr = this.cpx(4, t, core.id, 'irq', 'INT');
      this.stats.irqs++;
      this.ready(th, arr + 2);
    }

    lsuReq(core, req) { core.lsuQ.push(req); }

    // la LSU invia al più una richiesta per ciclo sulla PCX (priorità dalla specifica)
    lsuStep(core) {
      const now = this.now;
      if (!core.lsuQ.length || now < core.lsuBusy) return;
      let bi = -1;
      for (let i = 0; i < core.lsuQ.length; i++) {
        const q = core.lsuQ[i];
        if (q.t > now) continue;
        if (bi < 0 || PRIO[q.kind] < PRIO[core.lsuQ[bi].kind] || (PRIO[q.kind] === PRIO[core.lsuQ[bi].kind] && q.t < core.lsuQ[bi].t)) bi = i;
      }
      if (bi < 0) return;
      const q = core.lsuQ.splice(bi, 1)[0];
      core.lsuBusy = now + this.kPipe;
      this.ci.pcx++;
      this.a('C' + core.id + '_LSU'); this.a('PCX');
      const c = this.cpu, kp = this.kPipe, st = this.stats, th = q.th;
      if (q.kind === 'ldmiss' || q.kind === 'imiss') {
        const im = q.kind === 'imiss', b = (this.rand() * 4) | 0;   // banco = bit 7:6 dell'indirizzo
        const arr = this.pcx(core.id, now, b, 'miss', im ? 'I$ MISS' : 'LD MISS');
        const out = this.l2Access(b, arr, im, false);
        const back = this.cpx(b, out, core.id, 'fill', im ? 'I$ FILL' : 'DATA', im ? 2 : 1);
        const done = back + (im ? c.coreImissFill : c.coreMissFill) * kp;
        this.a('C' + core.id + (im ? '_ICACHE' : '_DCACHE'));
        if (!im) { st.missLat[0] += done - q.t0; st.missLat[1]++; }
        this.ready(th, done);
      } else if (q.kind === 'st') {
        const b = q.pio ? 4 : (this.rand() * 4) | 0;
        const arr = this.pcx(core.id, now, b, q.pio ? 'agp' : 'store', q.pio ? 'PIO' : 'ST');
        let out;
        if (q.pio) {                                   // scrittura verso un dispositivo sul J-Bus
          st.pio++;
          this.a('IOB'); this.a('JBI');
          const tj = arr + 2 + this.K('iob_jbi');
          this.pk(['iob_jbi', 'jbus', 'io_dev'], arr + 2, tj + this.cpu.jbus.latencyNs * this.freq * 0.5, 'agp', 'PIO');
          this.span('JBUS', tj, tj + this.cpu.jbus.latencyNs * this.freq * 0.5); this.span('IODEV', tj, tj + 30);
          out = arr + 3;
        } else out = this.l2Access(b, arr, false, true);
        const ack = this.cpx(b, out, core.id, 'wb', 'ACK');
        this.at(ack + 1, () => this.storeDone(core, th));
      } else if (q.kind === 'fp') {
        const arr = this.pcx(core.id, now, 5, 'inst', q.fop === 'fpdiv' ? 'FDIV' : q.fop === 'fpmul' ? 'FMUL' : 'FADD');
        const unit = q.fop === 'fpadd' ? 'FPA' : q.fop === 'fpmul' ? 'FPM' : 'FPD', ku = this.U(unit);
        const start = Math.max(arr, this.fpu[q.fop], this.fpu.inFree);   // un'operazione accettata per ciclo
        this.fpu.inFree = start + 1;
        this.fpu[q.fop] = start + c.fpIssue[q.fop] * ku;
        const done = start + c.fpLat[q.fop] * ku;
        st.fpuBusyBy[q.fop] += c.fpIssue[q.fop] * ku; st.fpOps++;
        this.span('FPU', start, done); this.a('FPU');
        const back = this.cpx(5, done, core.id, 'wb', 'FP RES');
        const ready = back + 2 * kp;
        st.fpLat[0] += ready - q.t0; st.fpLat[1]++;
        this.ready(th, ready);
      }
    }

    drainStore(core, th, t, pio) {
      th.sbBusy = true;
      this.lsuReq(core, { kind: 'st', t, th, pio });
    }
    storeDone(core, th) {
      th.sb--;
      th.sbBusy = false;
      if (th.sbQ && th.sbQ.length) this.drainStore(core, th, this.now, th.sbQ.shift());
      else if (th.sb > 0) this.drainStore(core, th, this.now, false);
      if (th.waitSb && th.sb < this.cpu.sbSize) { th.waitSb = false; this.ready(th, this.now + 1); }
    }

    dmaStep() {
      const rate = this.w.dmaPerUs || 0;
      if (!rate || this.rand() >= rate / (1000 * this.freq)) return;
      const now = this.now, b = (this.rand() * 4) | 0, d = Math.max(8, 150 * this.freq);
      this.stats.dma++;
      this.pk(['jbus'], now, now + d * 0.6, 'dma', 'DMA');
      this.pk(['jbi_l2'], now + d * 0.6, now + d * 0.6 + this.K('jbi_l2'), 'dma', 'DMA');
      this.span('JBI', now + d * 0.5, now + d * 0.7);
      this.at(now + d * 0.6 + this.K('jbi_l2'), () => this.l2Access(b, this.now, false, true));
    }

    account() {
      const st = this.stats, now = this.now;
      st.cycles++;
      let running = 0, waiting = 0;
      for (const th of this.threads) { if (th.st === 'rdy') running++; else if (th.st === 'wait') waiting++; }
      const alpha = 0.25 + 0.75 * (this.ci.iss / this.cpu.cores);
      if (this.visual) {
        for (const s of this.spans) if (s.t0 <= now && now < s.t1) this.a(s.u);
        if ((now & 31) === 0) {
          this.spans = this.spans.filter((s) => s.t1 >= now);
          this.packets = this.packets.filter((p) => p.t1 >= now - Math.max(4, 3 * this.freq));
          if (this.packets.length > 6000) this.packets.splice(0, this.packets.length - 6000);
          // pulizia dei contatori del crossbar (solo il passato recente)
          for (const m of [this.pcxCount, this.cpxCount]) for (const k of m.keys()) if (k / 8 < now - 64) m.delete(k);
        }
        if (this.act.IOB || this.act.JBI) this.a('IODEV', 0.3);
      } else if ((now & 1023) === 0) {
        for (const m of [this.pcxCount, this.cpxCount]) for (const k of m.keys()) if (k / 8 < now - 2048) m.delete(k);
      }
      this.trace.push({ iss: this.ci.iss, pcx: this.ci.pcx, miss: this.ci.miss, run: running, wait: waiting, fpu: this.fpu.fpadd > now || this.fpu.fpmul > now || this.fpu.fpdiv > now ? 1 : 0, alpha });
      if (this.trace.length > 256) this.trace.shift();
    }

    // ---------- grandezze derivate ----------
    windowIPC() { const t = this.trace; if (!t.length) return 0; let s = 0; for (const x of t) s += x.iss; return s / t.length; }
    windowAlpha() { const t = this.trace; if (!t.length) return 0.25; let s = 0; for (const x of t) s += x.alpha; return s / t.length; }
    power(alpha) {
      const c = this.cpu, ratio = this.freq / c.nominalGHz;
      const vr = Math.max(0.75, 0.75 + 0.25 * ratio);
      const a = alpha ?? this.windowAlpha();
      const V = c.vNom * vr;
      const P = c.pStatic * vr * vr + c.pDynNom * a * ratio * vr * vr;
      return { V, P, T: c.tAmb + P * c.rth };
    }
    ipc() { return this.stats.cycles ? this.stats.retired / this.stats.cycles : 0; }
  }

  SimT1.DESTS = DESTS;
  SimT1.MNEM = MNEM;
  SimT1.makeRng = makeRng;
  global.SimT1 = SimT1;
})(typeof window !== 'undefined' ? window : globalThis);
