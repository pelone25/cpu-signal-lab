/*
 * Motore ciclo per ciclo dell'UltraSPARC T2 / OpenSPARC T2 (8 core × 8 thread).
 *
 * Segue le specifiche ufficiali OpenSPARC T2 (Core e SoC Microarchitecture Specification):
 *  - gli 8 thread di un core sono divisi in 2 gruppi da 4; a ogni ciclo ciascun gruppo sceglie
 *    (stadio Pick) il suo thread pronto scelto meno di recente → fino a 2 istruzioni per ciclo
 *  - ogni gruppo ha la sua unità intera (EXU0, EXU1); LSU e FGU sono una per core:
 *    se entrambi i gruppi scelgono un load/store, uno dei due aspetta (il bit "load-favor"
 *    si alterna); lo stesso per due operazioni FGU; le moltiplicazioni si accettano un ciclo sì
 *    e uno no
 *  - salti previsti non presi: un salto preso costa 4 cicli al suo thread
 *  - load con hit speculato: il miss si scopre in B (4 cicli dopo Pick), le istruzioni seguenti
 *    di quel thread vengono annullate e il thread aspetta il ritorno dalla L2
 *  - FGU del core: 6 cicli, pipelinata; moltiplicazione intera 5; FDIV 33 e divisione intera
 *    12-41 nel divisore (FPD), non pipelinato
 *  - crossbar con 9 destinazioni (8 banchi L2 + NCU) e 8+1 sorgenti, un pacchetto per ciclo per
 *    destinazione, più cicli di trasmissione sui fili lunghi (PX1 PX2, CX1 CX2)
 *  - L2 in 8 banchi; ogni coppia di banchi ha il suo MCU sul chip con 2 canali FB-DIMM;
 *    i tempi della memoria sono in nanosecondi (92,75 ns a vuoto)
 *  - NIU (2 × 10 Gb Ethernet) e PCI-Express scrivono in L2 via DMA attraverso il SIU
 * Riusa dal T1 gli strumenti comuni (eventi, pacchetti, tempi fisici, potenza).
 */
(function (global) {
  'use strict';
  const SimT1 = global.SimT1;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const MNEM = Object.assign({}, SimT1.MNEM, {
    fpadd: ['FADDd', 'FSUBd', 'FCMPd', 'FiTOd'], fpmul: ['FMULd', 'FsMULd'], fpdiv: ['FDIVd', 'FSQRTd'],
    vis: ['FPADD16', 'FMUL8x16', 'FPACK16', 'PDIST', 'FALIGNDATA'],
    mul: ['MULX', 'SMUL', 'UMUL'], div: ['SDIVX', 'UDIVX'],
  });
  const MIX_KEYS = ['int', 'branch', 'load', 'store', 'fp', 'simd', 'hlt'];
  const NBANK = 8, NCU = 8;                          // destinazioni PCX: banchi 0-7, NCU = 8
  const PRIO = { imiss: 0, ldmiss: 1, st: 2, io: 3 };
  const FGU_OPS = { fpadd: 1, fpmul: 1, fpdiv: 1, vis: 1, mul: 1, div: 1 };
  const LSU_OPS = { load: 1, store: 1 };

  function deriveT2(w, cpu) {
    const t = w.t2 || {};
    const n = t.threads ?? 64;
    const effL2 = cpu.l2.kb / Math.sqrt(Math.max(1, n));
    return Object.assign({}, w, {
      threads: n,
      pL1iMiss: clamp01(w.l1iMiss * Math.sqrt(16 / cpu.l1i.kb)),
      pL1dHit: 1 - clamp01(w.l1dMiss * Math.sqrt(16 / cpu.l1d.kb)),
      pL2Hit: 1 - clamp01(w.l2Miss * Math.sqrt(256 / effL2)),
      mulFrac: t.mulFrac ?? 0.01, divFrac: t.divFrac ?? 0.002,
      pioFrac: t.pioFrac ?? w.agpFrac ?? 0,
      haltNs: t.haltNs ?? w.haltNs,
      dmaPerUs: t.dmaPerUs ?? w.dmaPerUs ?? 0,
      netPerUs: t.netPerUs ?? 0,
    });
  }

  class SimT2 extends SimT1 {
    derive(w, cpu) { return deriveT2(w, cpu); }

    computeTiming() {
      this.kc = {};
      this.kPipe = Math.max(this.U('PICK'), this.U('EXU'), this.U('LSU'));
    }
    // un bus diviso dal progetto in più stadi (PX1 PX2) richiede un ciclo per stadio
    K(name) {
      const n = name.replace(/^-/, '');
      if (this.kc[n]) return this.kc[n];
      const ST = global.SignalTiming;
      return (this.kc[n] = ST.busStages(this.fp, n) * this.kOf(ST.busStageNs(this.cpu, this.fp, n)));
    }

    // k dei pacchetti normalizzato per stadio: un filo diviso dal progetto in 2 stadi che arriva
    // in 2 cicli è in orario (non multiciclo)
    pk(path, t0, t1, kind, label, k) {
      if (k && path.length === 1) k = Math.max(1, Math.round(k / global.SignalTiming.busStages(this.fp, path[0])));
      super.pk(path, t0, t1, kind, label, k);
    }

    reset() {
      const c = this.cpu;
      this.rand = SimT1.makeRng(this.seed);
      this.now = 0;
      this.ev = new Map();
      this.cores = [];
      this.threads = [];
      // i thread attivi sono distribuiti su core e gruppi in modo uniforme
      const order = [], within = [0, 4, 1, 5, 2, 6, 3, 7];
      for (const t of within) for (let k = 0; k < c.cores; k++) order.push(k * 8 + t);
      const active = new Set(order.slice(0, this.w.threads));
      for (let k = 0; k < c.cores; k++) {
        const core = { id: k, thr: [], busy: [0, 0], lsuFavor: 0, fguFavor: 0, fpdBusy: 0, mulBlock: 0,
          lsuQ: [], lsuBusy: 0, pipe: [[], []], fguPipe: [], lastIss: [null, null] };
        for (let t = 0; t < 8; t++) {
          const g = k * 8 + t, on = active.has(g);
          const th = { g, core: k, tid: t, grp: t >> 2, on, st: on ? 'rdy' : 'off', readyAt: 0, spec: false, specUntil: 0, specList: [],
            reason: on ? '' : 'parcheggiato', lastSel: -1 - t, sb: 0, sbBusy: false, mn: '', next: null };
          core.thr.push(th);
          this.threads.push(th);
        }
        this.cores.push(core);
      }
      this.pcxFree = new Array(9).fill(0);
      this.cpxFree = this.cores.map(() => 0);
      this.banks = [];
      for (let b = 0; b < NBANK; b++) this.banks.push({ id: b, freeAt: 0, mshr: [] });
      this.mcu = [0, 1, 2, 3].map(() => ({ freeAt: 0 }));
      this.dram = this.mcu;                            // nome usato dalle viste del T1
      this.packets = []; this.pkId = 0; this.flashes = []; this.spans = [];
      this.act = {};
      this.trace = [];
      this.resetStats();
    }

    resetStats() {
      this.stats = {
        cycles: 0, issued: 0, retired: 0, rolled: 0, retiredByOp: {},
        slots: 0, slotIssue: 0, slotMulti: 0, slotHazard: 0, slotMem: 0, slotFgu: 0, slotOther: 0, slotIdle: 0,
        dual: 0, lsuConf: 0, fguConf: 0, taken: 0,
        l1iAcc: 0, l1iMiss: 0, l1dAcc: 0, l1dHit: 0, l2Acc: 0, l2Hit: 0, ramAcc: 0,
        missLat: [0, 0], ramLat: [0, 0], fguLat: [0, 0],
        pcxPk: 0, cpxPk: 0, pcxWait: 0, maxPcxPerDest: 0, maxCpxPerDest: 0,
        fguOps: 0, fpdBusy: 0, maxFguPerCycle: 0, maxIssuePerCore: 0, maxLsuPerCycle: 0,
        stores: 0, sbFull: 0, pio: 0, dma: 0, net: 0, pcie: 0, irqs: 0,
        hops: 0, multiHops: 0, maxMshr: 0, maxSb: 0, threadIssues: new Array(64).fill(0),
      };
      this.pcxCount = new Map(); this.cpxCount = new Map();
    }

    countDest(map, d, t, key) {
      const k = t * 16 + d, n = (map.get(k) || 0) + 1;
      map.set(k, n);
      if (n > this.stats[key]) this.stats[key] = n;
    }

    // pacchetto sulla PCX: dal core c (al ciclo t) verso il banco d (0-7) o la NCU (8)
    pcx(c, t, d, kind, label) {
      const k1 = this.K('pcx_c' + c), ka = this.U('CCX');
      const want = t + k1 + ka - 1;                        // PQ + PA (+ PX1 nel filo lungo)
      const deliver = Math.max(want, this.pcxFree[d]);    // un pacchetto per ciclo per destinazione
      this.pcxFree[d] = deliver + 1;
      this.stats.pcxPk++; this.stats.pcxWait += deliver - want;
      this.countDest(this.pcxCount, d, deliver, 'maxPcxPerDest');
      const bus2 = d < NBANK ? 'pcx_b' + d : 'pcx_ncu', k2 = this.K(bus2);
      this.pk(['pcx_c' + c], t, t + k1, kind, label, k1);
      this.pk([bus2], deliver, deliver + k2, kind, label, k2);
      this.span('PCX', t + k1, deliver + 1);
      return deliver + k2;
    }
    // pacchetto/i sulla CPX dalla sorgente s (banco 0-7 o NCU = 8) al core c, pronto al ciclo t
    cpx(s, t, c, kind, label, npk = 1) {
      const bus1 = s < NBANK ? 'cpx_b' + s : 'cpx_ncu';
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

    // accesso al banco L2 b al ciclo t; ritorna il ciclo in cui il dato esce dal banco
    l2Access(b, t, imiss, write) {
      const c = this.cpu, bank = this.banks[b], st = this.stats, kL = this.U('L2');
      const start = Math.max(t, bank.freeAt);
      bank.freeAt = start + kL;
      st.l2Acc++;
      this.a('L2T' + b);
      const pipe = (imiss ? c.l2.ipipe : c.l2.pipe) * kL;
      const hit = write || this.rand() < this.w.pL2Hit;
      if (hit) {
        st.l2Hit++;
        this.span('L2D' + b, start + 3 * kL, start + 6 * kL);
        return start + pipe;
      }
      // miss: miss buffer (32 voci) → MCU della coppia di banchi → FB-DIMM (tempi in ns)
      bank.mshr = bank.mshr.filter((x) => x > start);
      let s2 = start;
      if (bank.mshr.length >= c.l2.mshr) s2 = Math.min(...bank.mshr);
      const f = this.freq, m = b >> 1, mc = this.mcu[m];
      const kq = this.K('mcu_b' + b);
      const tReq = s2 + 3 * kL;
      const dStart = Math.max(tReq + kq, mc.freeAt);
      mc.freeAt = dStart + c.mem.lineNs * f;               // banda: una linea da 64 B per MCU ogni ~6 ns
      const lat = c.mem.latencyNs * f, ready = Math.ceil(dStart + lat);
      this.pk(['-mcu_b' + b], tReq, tReq + kq, 'miss', 'RD REQ', kq);
      this.pk(['fbd_s' + m], dStart + 0.08 * lat, dStart + 0.25 * lat, 'miss', 'RD frame');
      this.pk(['fbd_n' + m], ready - 0.4 * lat, ready - 0.05 * lat, 'fill', 'DATA frame');
      this.pk(['mcu_b' + b], ready, ready + kq, 'fill', 'DATA', kq);
      this.span('MCU' + m, tReq, ready); this.span('DIMM' + m, dStart + 0.25 * lat, ready - 0.4 * lat); this.span('DIMM', dStart + 0.25 * lat, ready - 0.4 * lat);
      this.span('L2B' + b, ready, ready + kq + 2);
      if (this.rand() < 0.25) {                            // riga sporca sfrattata: write-back verso la RAM
        this.pk(['wb_b' + b], tReq, tReq + this.K('wb_b' + b) + 8, 'wb', 'WB');
        this.pk(['fbd_s' + m], dStart + 0.3 * lat, dStart + 0.45 * lat, 'wb', 'WR frame');
      }
      const done = ready + kq + pipe;
      bank.mshr.push(done);
      if (bank.mshr.length > st.maxMshr) st.maxMshr = bank.mshr.length;
      st.ramAcc++; st.ramLat[0] += done - start; st.ramLat[1]++;
      return done;
    }

    // ---------- un ciclo ----------
    step() {
      this.act = {};
      this.ci = { iss: 0, pcx: 0, cpx: 0, miss: 0, fgu: 0, lsu: 0 };
      const evs = this.ev.get(this.now);
      if (evs) { this.ev.delete(this.now); for (const fn of evs) fn(); }
      for (const core of this.cores) { this.lsuStep(core); this.issue(core); }
      this.dmaStep();
      this.account();
      this.now++;
    }

    pickGroup(core, g) {
      const now = this.now;
      let best = null, bestP = 9;
      for (let i = g * 4; i < g * 4 + 4; i++) {
        const th = core.thr[i];
        if (th.st !== 'rdy' || th.readyAt > now) continue;
        const p = th.spec && th.specUntil > now ? 1 : 0;
        if (p < bestP || (p === bestP && th.lastSel < best.lastSel)) { best = th; bestP = p; }
      }
      return best;
    }

    // tipo della prossima istruzione del thread (resta la stessa se il thread viene fermato)
    nextOp(th) {
      if (th.next) return th.next;
      const w = this.w, r = this.rand;
      let x = r(), op = 'int';
      for (const k of MIX_KEYS) { const p = w.mix[k] || 0; if (x < p) { op = k; break; } x -= p; }
      if (op === 'simd') op = 'vis';
      if (op === 'int') { const y = r(); if (y < w.mulFrac) op = 'mul'; else if (y < w.mulFrac + w.divFrac) op = 'div'; }
      if (op === 'fp') { const s = r(), fs = w.fpSplit; op = s < fs[0] ? 'fpadd' : s < fs[0] + fs[1] ? 'fpmul' : 'fpdiv'; }
      return (th.next = op);
    }

    issue(core) {
      const now = this.now, st = this.stats;
      const cand = [null, null];
      for (let g = 0; g < 2; g++) {
        st.slots++;
        if (now < core.busy[g]) { st.slotMulti++; continue; }
        const th = this.pickGroup(core, g);
        if (!th) { this.classifyIdle(core, g); continue; }
        cand[g] = th;
      }
      // conflitti risolti in Decode fra i due gruppi (Core spec §3.1.4)
      if (cand[0] && cand[1]) {
        const o0 = this.nextOp(cand[0]), o1 = this.nextOp(cand[1]);
        let lose = -1;
        if (LSU_OPS[o0] && LSU_OPS[o1]) { lose = 1 - core.lsuFavor; core.lsuFavor ^= 1; st.lsuConf++; }
        else if (FGU_OPS[o0] && FGU_OPS[o1]) { lose = 1 - core.fguFavor; core.fguFavor ^= 1; st.fguConf++; }
        if (lose >= 0) { cand[lose].reason = 'conflitto ' + (LSU_OPS[o0] ? 'LSU' : 'FGU'); cand[lose] = null; st.slotHazard++; }
      }
      let n = 0, nF = 0, nL = 0;
      for (let g = 0; g < 2; g++) {
        const th = cand[g];
        if (!th) continue;
        const op = this.nextOp(th);
        // blocco del moltiplicatore (pipelinato un ciclo sì e uno no) e divisore occupato
        if (op === 'mul' && core.mulBlock > now) { th.reason = 'blocco MUL'; st.slotHazard++; continue; }
        if ((op === 'fpdiv' || op === 'div') && core.fpdBusy > now) {
          th.readyAt = core.fpdBusy; th.reason = 'divisore occupato'; st.slotHazard++; continue;
        }
        if (FGU_OPS[op]) nF++;
        if (LSU_OPS[op]) nL++;
        this.doIssue(core, th, g, op);
        n++;
      }
      if (n === 2) st.dual++;
      if (n > st.maxIssuePerCore) st.maxIssuePerCore = n;
      if (nF > st.maxFguPerCycle) st.maxFguPerCycle = nF;
      if (nL > st.maxLsuPerCycle) st.maxLsuPerCycle = nL;
    }

    doIssue(core, th, g, op) {
      const now = this.now, c = this.cpu, w = this.w, st = this.stats, r = this.rand, kp = this.kPipe;
      th.next = null;
      core.busy[g] = now + kp;
      th.lastSel = now;
      th.reason = '';
      st.slotIssue++; st.issued++; st.threadIssues[th.g]++;
      this.ci.iss++;
      const list = MNEM[op], mn = list[(r() * list.length) | 0];
      th.mn = mn;
      const ins = { th, op, mn, t: now, rolled: false };
      const inSpec = th.spec && th.specUntil > now;
      if (inSpec) th.specList.push(ins);
      core.pipe[g].unshift({ tid: th.tid, mn, op, t: now });
      if (core.pipe[g].length > 6) core.pipe[g].length = 6;
      core.lastIss[g] = { tid: th.tid, mn, op, t: now };
      const cn = core.id, P = 'C' + cn + '_';
      this.a(P + 'IFU'); this.a(P + 'IRF' + g); this.a(P + 'EXU' + g); this.a('CORE' + cn);
      // ritiro in W (P→D→E→M→B→W)
      this.at(now + 5 * kp, () => {
        if (ins.rolled) return;
        st.retired++; st.retiredByOp[op] = (st.retiredByOp[op] || 0) + 1;
      });
      // miss nella cache istruzioni
      st.l1iAcc++; this.a(P + 'ICACHE');
      if (r() < w.pL1iMiss) {
        st.l1iMiss++;
        this.wait(th, 'miss I$', Infinity);
        this.lsuReq(core, { kind: 'imiss', t: now + c.coreImissReq * kp, th });
        ins.rolled = true; st.rolled++;
        return;
      }
      const tE = now + 2 * kp, tB = now + c.missAt * kp, kF = this.U('FGU');
      // nella finestra speculativa di un load gli store e le divisioni non partono (verrebbero
      // annullati se il load manca la cache): il thread riprova quando il load è confermato
      if (inSpec && (op === 'store' || op === 'fpdiv' || op === 'div' || op === 'hlt')) {
        ins.rolled = true; st.rolled++;
        th.readyAt = th.specUntil + 1;
        return;
      }
      if (FGU_OPS[op]) { this.a(P + 'FGU'); this.ci.fgu++; st.fguOps++; }
      switch (op) {
        case 'branch':
          if (r() < c.takenFrac) {                        // previsto non preso: un salto preso costa 4 cicli
            st.taken++;
            th.readyAt = now + (1 + c.takenPenalty) * kp;
            th.reason = 'salto preso';
          } else th.readyAt = now + 1;
          break;
        case 'load': {
          st.l1dAcc++; this.a(P + 'DCACHE'); this.a(P + 'DTLB'); this.a(P + 'LSU'); this.ci.lsu++;
          const hit = r() < w.pL1dHit;
          th.readyAt = now + (r() < w.depProb ? c.loadUse * kp : 1);
          th.spec = true; th.specUntil = tB; th.specList = [];
          if (hit) { st.l1dHit++; break; }
          // miss scoperto in B: annullate le istruzioni seguenti del thread
          this.at(tB, () => {
            if (ins.rolled) return;
            for (const i of th.specList) if (!i.rolled) { i.rolled = true; st.rolled++; }
            th.specList = [];
            th.spec = false;
            this.wait(th, 'miss D$', Infinity);
            this.ci.miss = 1;
            this.lsuReq(core, { kind: 'ldmiss', t: tB + c.coreMissReq * kp - 1, th, t0: tB });
          });
          break;
        }
        case 'store': {
          this.a(P + 'STB'); this.a(P + 'LSU'); this.ci.lsu++;
          const pio = r() < w.pioFrac;
          if (th.sb >= c.sbSize) {
            ins.rolled = true; st.rolled++; st.sbFull++;
            this.wait(th, 'store buffer pieno', Infinity);
            th.waitSb = true;
            break;
          }
          th.sb++; st.stores++; if (th.sb > st.maxSb) st.maxSb = th.sb;
          th.readyAt = now + 1;
          if (!th.sbBusy) this.drainStore(core, th, tB, pio);
          else (th.sbQ || (th.sbQ = [])).push(pio);
          break;
        }
        case 'fpadd': case 'fpmul': case 'vis': case 'mul': {
          const lat = (op === 'mul' ? c.fgu.mulLat : c.fgu.lat) * kF;
          if (op === 'mul') core.mulBlock = tE + 2 * kF;
          core.fguPipe.push({ tid: th.tid, mn, t0: tE, t1: tE + lat });
          this.span(P + 'FGU', tE, tE + lat);
          const dep = r() < c.depProb;
          th.readyAt = dep ? tE + lat - kp : now + 1;          // il dipendente aspetta il bypass in FB
          if (dep) th.reason = 'aspetta la FGU';
          st.fguLat[0] += lat; st.fguLat[1]++;
          break;
        }
        case 'fpdiv': case 'div': {
          const cyc = op === 'fpdiv' ? c.fgu.divLat : c.fgu.idiv[0] + Math.floor(r() * (c.fgu.idiv[1] - c.fgu.idiv[0] + 1));
          const done = tE + cyc * kF;
          core.fpdBusy = done;
          st.fpdBusy += cyc * kF;
          core.fguPipe.push({ tid: th.tid, mn, t0: tE, t1: done, div: true });
          this.span(P + 'FGU', tE, done);
          th.readyAt = done - kp; th.reason = 'divisione (FPD)';
          break;
        }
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
      if (core.fguPipe.length > 12) core.fguPipe = core.fguPipe.filter((x) => x.t1 > now);
    }

    classifyIdle(core, g) {
      const st = this.stats;
      let mem = 0, fgu = 0, other = 0, on = 0;
      for (let i = g * 4; i < g * 4 + 4; i++) {
        const th = core.thr[i];
        if (th.st === 'off' || th.st === 'halt') continue;
        on++;
        if (th.reason.startsWith('miss') || th.reason.startsWith('store')) mem++;
        else if (th.reason.includes('FGU') || th.reason.includes('FPD') || th.reason.includes('divisore')) fgu++;
        else other++;
      }
      if (!on) st.slotIdle++;
      else if (mem >= fgu && mem >= other) st.slotMem++;
      else if (fgu >= other) st.slotFgu++;
      else st.slotOther++;
    }

    // interrupt dalla NCU: il thread si sveglia
    wake(core, th) {
      const t = this.now;
      this.a('NCU');
      const arr = this.cpx(NCU, t, core.id, 'irq', 'INT');
      this.stats.irqs++;
      this.ready(th, arr + 2);
    }

    // la LSU (attraverso il gasket) invia al più un pacchetto per ciclo sulla PCX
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
      this.a('C' + core.id + '_GKT'); this.a('PCX');
      const c = this.cpu, kp = this.kPipe, st = this.stats, th = q.th;
      if (q.kind === 'ldmiss' || q.kind === 'imiss') {
        const im = q.kind === 'imiss', b = (this.rand() * NBANK) | 0;   // banco = bit 8:6 dell'indirizzo
        const arr = this.pcx(core.id, now, b, 'miss', im ? 'I$ MISS' : 'LD MISS');
        const out = this.l2Access(b, arr, im, false);
        const back = this.cpx(b, out, core.id, 'fill', im ? 'I$ FILL' : 'DATA', im ? 2 : 1);
        const done = back + (im ? c.coreImissFill : c.coreMissFill) * kp;
        this.a('C' + core.id + (im ? '_ICACHE' : '_DCACHE'));
        if (!im) { st.missLat[0] += done - q.t0; st.missLat[1]++; }
        this.ready(th, done);
      } else if (q.kind === 'st') {
        const b = q.pio ? NCU : (this.rand() * NBANK) | 0;
        const arr = this.pcx(core.id, now, b, q.pio ? 'agp' : 'store', q.pio ? 'PIO' : 'ST');
        let out;
        if (q.pio) {                                   // scrittura verso un dispositivo PCI-Express
          st.pio++;
          this.a('NCU'); this.a('DMU'); this.a('PEU');
          const t1 = arr + 2, k1 = this.K('ncu_dmu'), k2 = this.K('dmu_peu');
          this.pk(['ncu_dmu'], t1, t1 + k1, 'agp', 'PIO', k1);
          this.pk(['dmu_peu'], t1 + k1, t1 + k1 + k2, 'agp', 'PIO', k2);
          const tl = t1 + k1 + k2, lat = c.ncu.latencyNs * this.freq;
          this.pk(['pcie', 'io_dev'], tl, tl + lat, 'agp', 'TLP');
          this.span('PCIE', tl, tl + lat); this.span('IODEV', tl, tl + lat);
          out = arr + 3;
        } else out = this.l2Access(b, arr, false, true);
        const ack = this.cpx(b, out, core.id, 'wb', 'ACK');
        this.at(ack + 1, () => this.storeDone(core, th));
      }
    }

    // DMA: pacchetti di rete (NIU, 2 × 10 Gb) e trasferimenti PCI-Express scritti in L2 dal SIU
    dmaStep() {
      const w = this.w, f = this.freq, perCyc = 1 / (1000 * f);
      const pNet = (w.netPerUs || 0) * perCyc, pDma = (w.dmaPerUs || 0) * perCyc;
      if (!pNet && !pDma) return;
      const x = this.rand();
      if (x >= pNet + pDma) return;
      const net = x < pNet, now = this.now, b = (this.rand() * NBANK) | 0, st = this.stats;
      st.dma++;
      let t = now;
      if (net) {
        st.net++;
        const port = (this.rand() * 2) | 0, d = Math.max(6, 60 * f);
        this.pk(['xaui' + port], t, t + d, 'dma', 'ETH');
        this.span('ETH' + port, t, t + d); this.span('ETH', t, t + d);
        t += d;
        this.a('NIU');
        this.span('NIU', t, t + 10);
        const k = this.K('niu_sii'); this.pk(['niu_sii'], t + 6, t + 6 + k, 'dma', 'DMA', k); t += 6 + k;
      } else {
        st.pcie++;
        const d = Math.max(6, 120 * f);
        this.pk(['pcie'], t, t + d, 'dma', 'DMA');
        this.span('PCIE', t, t + d);
        t += d;
        this.a('PEU'); this.a('DMU');
        this.span('DMU', t, t + 8);
        const k = this.K('dmu_sii'); this.pk(['dmu_sii'], t + 4, t + 4 + k, 'dma', 'DMA', k); t += 4 + k;
      }
      this.span('SII', t, t + 3);
      const k = this.K('sii_b' + b);
      this.pk(['sii_b' + b], t + 2, t + 2 + k, 'dma', 'DMA', k);
      this.at(t + 2 + k, () => this.l2Access(b, this.now, false, true));
    }

    account() {
      const st = this.stats, now = this.now;
      st.cycles++;
      let running = 0, waiting = 0;
      for (const th of this.threads) { if (th.st === 'rdy') running++; else if (th.st === 'wait') waiting++; }
      const alpha = 0.25 + 0.75 * (this.ci.iss / (2 * this.cpu.cores));
      if (this.visual) {
        for (const s of this.spans) if (s.t0 <= now && now < s.t1) this.a(s.u);
        if ((now & 31) === 0) {
          this.spans = this.spans.filter((s) => s.t1 >= now);
          this.packets = this.packets.filter((p) => p.t1 >= now - Math.max(4, 3 * this.freq));
          if (this.packets.length > 8000) this.packets.splice(0, this.packets.length - 8000);
          for (const m of [this.pcxCount, this.cpxCount]) for (const k of m.keys()) if (k / 16 < now - 64) m.delete(k);
        }
        if (this.act.PEU) this.a('IODEV', 0.3);
      } else if ((now & 1023) === 0) {
        for (const m of [this.pcxCount, this.cpxCount]) for (const k of m.keys()) if (k / 16 < now - 2048) m.delete(k);
        for (const core of this.cores) if (core.fguPipe.length) core.fguPipe = core.fguPipe.filter((x) => x.t1 > now);
      }
      this.trace.push({ iss: this.ci.iss, pcx: this.ci.pcx, miss: this.ci.miss, fgu: this.ci.fgu, lsu: this.ci.lsu, run: running, wait: waiting, alpha });
      if (this.trace.length > 256) this.trace.shift();
    }
  }

  SimT2.NBANK = NBANK;
  global.SimT2 = SimT2;
})(typeof window !== 'undefined' ? window : globalThis);
