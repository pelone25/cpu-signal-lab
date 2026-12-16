/*
 * Motore di simulazione ciclo per ciclo (modello statistico).
 *
 * Il programma eseguito è generato a caso secondo il carico di lavoro scelto
 * (mix di istruzioni, dipendenze, hit rate delle cache, salti sbagliati), ma la
 * MACCHINA è simulata davvero ciclo per ciclo: fetch → decode → rename → RS →
 * porte di esecuzione → ROB → retire, con cache, MSHR, bus FSB conteso,
 * store buffer, flush dopo un salto sbagliato, HLT e interrupt, GPU su AGP.
 *
 * Il tempo base è il CICLO di clock del core. Tutto ciò che sta fuori dal core
 * (RAM, FSB, AGP, GPU) ha latenze fisse in NANOSECONDI: quindi a frequenza più
 * alta costa più cicli. È il "muro della memoria".
 *
 * Anche DENTRO il chip il tempo è fisico: ogni stadio ha un tempo in ns (logica
 * in FO4 + registro + volo sul filo, vedi timing.js). A frequenza alta uno stadio
 * che non sta in un ciclo diventa multiciclo: tiene il dato k = ⌈t/T⌉ cicli
 * (latenza +k-1 e un'operazione ogni k cicli). Nessun segnale "arriva in tempo per
 * magia": oltre la frequenza del percorso critico più GHz non danno più velocità.
 *
 * Gli eventi visivi (pacchetti che viaggiano sui fili) sono emessi come
 * { path:[segmenti], t0, t1, kind, label } in unità di ciclo: il renderer li
 * interpola. Con opts.visual = false non vengono generati (test veloci).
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

  const MNEM = {
    int: ['ADD', 'SUB', 'MOV', 'AND', 'XOR', 'INC', 'LEA', 'SHL', 'CMP', 'OR', 'DEC', 'TEST'],
    branch: ['JNZ', 'JE', 'JL', 'JMP', 'CALL', 'RET', 'LOOP'],
    load: ['LD', 'LD', 'POP', 'LD'],
    store: ['ST', 'ST', 'PUSH'],
    fpadd: ['FADD', 'FSUB', 'FCOM'],
    fpmul: ['FMUL'],
    fpdiv: ['FDIV', 'FSQRT'],
    simd: ['PADDW', 'PMULLW', 'PSUBB', 'ADDPS', 'MULPS', 'PAND', 'PSRLW', 'MOVQ'],
    hlt: ['HLT'],
  };
  const MIX_KEYS = ['int', 'branch', 'load', 'store', 'fp', 'simd', 'hlt'];

  // Porte di emissione → unità per tipo di µop (P0, P1, P2 load, P3/4 store)
  const PORT_OPS = [
    { int: 'ALU0', fpadd: 'FPU', fpmul: 'FPU', fpdiv: 'FPU', simd: 'SIMD' },
    { int: 'ALU1', branch: 'ALU1', simd: 'SIMD' },
    { load: 'LOAD' },
    { store: 'STORE' },
  ];
  const EXEC_UNITS = ['ALU0', 'ALU1', 'FPU', 'SIMD', 'LOAD', 'STORE'];

  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const depOk = (d) => !d || d.state === 'done' || d.state === 'ret' || d.state === 'flushed';

  function deriveWorkload(w, cpu) {
    const sq = (ref, kb) => Math.sqrt(ref / kb);
    return Object.assign({}, w, {
      pL1iMiss: clamp01(w.l1iMiss * sq(16, cpu.l1i.kb)),
      pL1dHit: 1 - clamp01(w.l1dMiss * sq(16, cpu.l1d.kb)),
      pL2Hit: 1 - clamp01(w.l2Miss * sq(256, cpu.l2.kb)),
      pMispredict: clamp01(w.mispredict * cpu.bpFactor),
    });
  }

  class Sim {
    constructor(cpu, workload, opts = {}) {
      this.cpu = cpu;
      this.seed = opts.seed ?? 1;
      this.freq = opts.freqGHz ?? 1;
      this.visual = opts.visual !== false;
      this.rawWorkload = workload;
      this.w = deriveWorkload(workload, cpu);
      this.fp = opts.floorplan || (global.DIE_FLOORPLANS && global.DIE_FLOORPLANS[cpu.id]) || null;
      this.computeTiming();
      this.reset();
    }

    // ---------- tempo fisico degli stadi ----------
    computeTiming() {
      this.kc = {};
      const T = global.SignalTiming;
      this.hasTiming = !!(T && this.cpu.timing);
      // composizione di stadi in serie: latenza = 1 + Σ(k-1), occupazione = max k
      // la latenza somma i cicli di ogni stadio (anche gli stadi Drive di un filo lungo);
      // l'occupazione è quella dello stadio più lento (un filo diviso in stadi è pipelined)
      const lat = (...ks) => 1 + ks.reduce((a, k) => a + k - 1, 0);
      const U = (u) => this.U(u), K = (n) => this.K(n), O = (n) => this.Ko(n);
      this.stF = { lat: lat(U('L1I'), K('l1i_fetch')), occ: Math.max(U('L1I'), O('l1i_fetch'), O('btb_fetch')) };
      this.stD = { lat: lat(K('fetch_dec'), K('dec_rat')), occ: Math.max(O('fetch_dec'), O('dec_rat')) };
      this.stR = { lat: lat(U('RAT'), K('rat_rs')), occ: Math.max(U('RAT'), O('rat_rs')) };
      this.stRet = { lat: lat(K('rob_ret'), U('RET')), occ: Math.max(O('rob_ret'), U('RET')) };
      this.kFront = Math.max(this.stF.occ, this.stD.occ, this.stR.occ);
    }
    kOf(ns) { return Math.max(1, Math.ceil(ns * this.freq - 1e-9)); }
    // cicli per uno stadio che termina sul bus `name`
    K(name) {
      if (!this.hasTiming) return 1;
      const n = name.replace(/^-/, '');
      return this.kc[n] || (this.kc[n] = this.stg(n) * this.Ko(n));
    }
    // cicli di UNO stadio del bus (= occupazione); stg = stadi di pipeline del filo
    Ko(name) {
      if (!this.hasTiming) return 1;
      const n = name.replace(/^-/, ''), key = '%' + n;
      return this.kc[key] || (this.kc[key] = this.kOf(global.SignalTiming.busStageNs(this.cpu, this.fp, n)));
    }
    stg(name) { return this.fp ? global.SignalTiming.busStages(this.fp, name) : 1; }
    // cicli per uno stadio interno di un'unità
    U(unit) {
      if (!this.hasTiming) return 1;
      const key = '#' + unit;
      return this.kc[key] || (this.kc[key] = this.kOf(global.SignalTiming.unitStageNs(this.cpu, unit)));
    }

    setWorkload(w) {
      this.rawWorkload = w;
      this.w = deriveWorkload(w, this.cpu);
      this.resetStats();
    }

    setFreq(f) { this.freq = f; this.computeTiming(); }

    reset() {
      this.rand = makeRng(this.seed);
      this.now = 0;
      this.nextId = 1;
      this.lastRetiredId = 0;
      this.fetchQ = []; this.decQ = []; this.rob = []; this.rs = []; this.exec = []; this.sb = [];
      this.robTail = 0;
      this.recent = [];
      this.fe = { stallUntil: 0, stallReason: null, wrongPath: false, halting: false };
      this.halted = false; this.wakeAt = 0;
      this.busFreeAt = 0;
      this.mshrList = [];
      this.fpdivBusyUntil = 0;
      this.unitBusy = {};
      this.fetchBusy = 0; this.decBusy = 0; this.renBusy = 0; this.retBusy = 0;
      this.sbBusyUntil = 0;
      this.wcCount = 0;
      this.gpu = { queue: [], busyUntil: 0, inFrame: 0, lastFrameAt: -1e9 };
      this.packets = []; this.spans = []; this.flashes = []; this.pkId = 0;
      this.act = {};
      this.trace = [];
      this.regs = new Uint32Array(8).map(() => (Math.random() * 0xffffffff) >>> 0);
      this.fregs = new Float64Array(8).map(() => Math.random() * 100);
      this.lastReg = { i: -1, t: -1, fp: false };
      this.lastIrqAt = -1e9;
      this.resetStats();
    }

    resetStats() {
      this.stats = {
        cycles: 0, fetched: 0, retired: 0, flushed: 0, issued: 0,
        retiredByOp: {}, branches: 0, mispredicts: 0, flushes: 0,
        l1iAcc: 0, l1iMiss: 0, l1dAcc: 0, l1dHit: 0, l2Acc: 0, l2Hit: 0, ramAcc: 0, ramQueue: 0,
        loadLat: { L1: [0, 0], L2: [0, 0], RAM: [0, 0] },
        haltCycles: 0, halts: 0, irqs: 0,
        stallFrontend: 0, stallMemory: 0, stallExec: 0, robFullCycles: 0, sbFullCycles: 0,
        fsbBusy: 0, agpLines: 0, gpuCmds: 0, gpuFrames: 0, gpuBusy: 0, gpuStallCycles: 0, dma: 0,
        wpRetired: 0, orderErr: 0, maxRob: 0, maxRs: 0, hops: 0, multiHops: 0,
      };
    }

    // ---------- helpers visivi ----------
    pk(path, t0, t1, kind, label, k) {
      if (k && path.length === 1) { const g = this.stg(path[0]); if (g > 1) k = Math.ceil(k / g); }   // k per stadio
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
    // trasferimento su un bus del die: dura i cicli che servono davvero al segnale
    hop(bus, t0, kind, label) {
      const k = this.K(bus);
      this.pk([bus], t0, t0 + k, kind, label, k);
      return k;
    }
    span(u, t0, t1) {
      if (!this.visual) return;
      this.spans.push({ u, t0, t1 });
    }
    a(u, n = 1) { this.act[u] = (this.act[u] || 0) + n; }

    // ---------- risorse condivise ----------
    busAcquire(t) {
      const c = this.cpu;
      const xfer = (c.fsb.lineBytes / c.fsb.bytes) / c.fsb.mhz * 1000 * this.freq; // cicli core
      const start = Math.max(t, this.busFreeAt);
      this.busFreeAt = start + xfer;
      this.stats.fsbBusy += xfer;
      return start;
    }

    // Richiesta che lascia l'L2 al ciclo t verso la RAM. Ritorna il ciclo in cui il dato è in L2.
    ramAccess(t) {
      const c = this.cpu, f = this.freq;
      const start = this.busAcquire(t);
      const total = Math.max(4, c.mem.latencyNs * f);
      const ready = Math.ceil(start + total);
      this.stats.ramAcc++;
      this.stats.ramQueue += start - t;
      if (this.visual) {
        const req = Math.max(1, total * 0.25), ret = Math.max(1, total * 0.3);
        this.pk(['l2_biu', 'fsb', 'nb_ram'], t, start + req, 'miss', 'REQ');
        this.span('BIU', t, start + 1);
        this.span('NB', start + req * 0.6, start + req);
        this.span('RAM', start + req, ready - ret);
        this.span('NB', ready - ret, ready - ret * 0.6);
        this.pk(['-nb_ram', '-fsb', '-l2_biu'], ready - ret, ready, 'fill', 'DATA');
      }
      return ready;
    }

    // ---------- generazione del programma ----------
    genInstr(wp) {
      const w = this.w, r = this.rand;
      let x = r(), op = 'int';
      for (const k of MIX_KEYS) {
        const p = w.mix[k] || 0;
        if (x < p) { op = k; break; }
        x -= p;
      }
      if (op === 'hlt' && wp) op = 'int';
      if (op === 'fp') {
        const s = r(), fs = w.fpSplit;
        op = s < fs[0] ? 'fpadd' : s < fs[0] + fs[1] ? 'fpmul' : 'fpdiv';
      }
      const list = MNEM[op];
      const ins = {
        id: this.nextId++, op, mn: list[Math.floor(r() * list.length)], wp,
        state: 'fq', t: this.now, dep: null, dep2: null, slot: -1,
      };
      if (op === 'branch') { ins.mispred = !wp && r() < w.pMispredict; ins.taken = r() < 0.6; }
      if (op === 'store') ins.agp = !wp && r() < w.agpFrac;
      if (op === 'load' || (op === 'store' && !ins.agp)) {
        ins.mem = r() < w.pL1dHit ? 'L1' : r() < w.pL2Hit ? 'L2' : 'RAM';
      }
      const rec = this.recent;
      if (rec.length && r() < w.depProb) ins.dep = rec[rec.length - 1 - Math.floor(r() * Math.min(w.depDist, rec.length))];
      if (rec.length && r() < w.depProb * 0.4) ins.dep2 = rec[rec.length - 1 - Math.floor(r() * Math.min(w.depDist * 2, rec.length))];
      rec.push(ins);
      if (rec.length > 32) rec.shift();
      this.stats.fetched++;
      return ins;
    }

    // ---------- un ciclo di clock ----------
    step() {
      this.act = {};
      this.ci = { ret: 0, iss: 0, miss: 0, robFull: false, sbFull: false };
      this.complete();
      this.retire();
      this.drainStoreBuffer();
      this.issue();
      this.rename();
      this.decode();
      this.fetch();
      this.gpuStep();
      this.dmaStep();
      this.account();
      this.now++;
    }

    complete() {
      const now = this.now;
      if (!this.exec.length) return;
      this.exec.sort((a, b) => a.id - b.id);
      const remaining = [];
      for (const ins of this.exec) {
        if (ins.state === 'flushed') continue;
        if (ins.doneAt <= now) {
          ins.state = 'done';
          const kw = this.K(ins.unit + '_rob');
          this.pk([ins.unit + '_rob'], now - kw + 1, now + 1, ins.wp ? 'wp' : 'wb', ins.mn, kw);
          if (ins.op === 'branch' && ins.mispred) this.flush(ins);
        } else remaining.push(ins);
      }
      this.exec = remaining.filter((i) => i.state !== 'flushed');
    }

    flush(br) {
      const id = br.id, now = this.now;
      let n = 0;
      const kill = (arr) => {
        const keep = [];
        for (const x of arr) {
          if (x.id > id) { if (x.state !== 'flushed') { x.state = 'flushed'; n++; } }
          else keep.push(x);
        }
        return keep;
      };
      this.fetchQ = kill(this.fetchQ);
      this.decQ = kill(this.decQ);
      this.rob = kill(this.rob);
      this.rs = this.rs.filter((x) => x.state !== 'flushed');
      this.robTail = (br.slot + 1) % this.cpu.robSize;
      this.stats.flushed += n;
      this.stats.flushes++;
      this.fe.wrongPath = false;
      this.fe.halting = false;
      const kr = this.K(this.redirectBus || 'ALU1_fetch');
      this.fe.stallUntil = now + kr + (this.cpu.redirectPenalty - 1) * this.kFront;
      this.fe.stallReason = 'mispredict';
      if (this.visual) this.flashes.push({ t: now, kind: 'flush', n });
      this.pk([this.redirectBus || 'ALU1_fetch'], now, now + kr + 1, 'flush', 'REDIRECT', kr);
    }

    retire() {
      const now = this.now, c = this.cpu, st = this.stats;
      let n = 0, stores = 0;
      if (now < this.retBusy) { this.ci.ret = 0; return; }
      const kRet = this.stRet.lat, ksb = this.K('ret_sb');
      while (n < c.retireWidth && this.rob.length) {
        const ins = this.rob[0];
        if (ins.state !== 'done' || ins.doneAt + kRet - 1 > now) break;
        if (ins.op === 'store') {
          if (this.sb.length >= c.sbSize) { this.ci.sbFull = true; st.sbFullCycles++; break; }
          this.sb.push({ id: ins.id, t: now + ksb - 1, agp: ins.agp, mem: ins.mem, mn: ins.mn });
          stores++;
        }
        this.rob.shift();
        ins.state = 'ret';
        n++;
        st.retired++;
        st.retiredByOp[ins.op] = (st.retiredByOp[ins.op] || 0) + 1;
        if (ins.wp) st.wpRetired++;
        if (ins.id <= this.lastRetiredId) st.orderErr++;
        this.lastRetiredId = ins.id;
        if (ins.op === 'branch') { st.branches++; if (ins.mispred) st.mispredicts++; }
        if (ins.op === 'load') { const L = st.loadLat[ins.mem]; L[0] += ins.lat; L[1]++; }
        this.updateRegs(ins);
        if (ins.op === 'hlt') { this.enterHalt(); break; }
      }
      this.ci.ret = n;
      if (n) {
        this.retBusy = now + this.stRet.occ;
        this.a('RET', n); this.a('ROB'); this.a('RF', n);
        const kr = this.K('rob_ret');
        this.pk(['rob_ret'], now - kr + 1, now + 1, 'wb', '', kr);
        this.hop('ret_rf', now, 'wb');
        if (stores) { this.hop('ret_sb', now, 'store'); this.a('SB'); }
      }
    }

    updateRegs(ins) {
      if (!this.visual) return;
      if (ins.op === 'int' || ins.op === 'load' || ins.op === 'simd') {
        const i = (Math.random() * 8) | 0;
        this.regs[i] = (Math.random() * 0xffffffff) >>> 0;
        this.lastReg = { i, t: this.now, fp: false };
      } else if (ins.op.startsWith('fp')) {
        const i = (Math.random() * 8) | 0;
        this.fregs[i] = (Math.random() - 0.3) * 10 ** ((Math.random() * 6) | 0);
        this.lastReg = { i, t: this.now, fp: true };
      }
    }

    enterHalt() {
      const now = this.now, f = this.freq;
      this.halted = true;
      this.fe.halting = false;
      const d = Math.max(30, Math.round(this.w.haltNs * f));
      this.wakeAt = now + d;
      this.stats.halts++;
      if (this.visual) {
        const travel = Math.max(6, 60 * f);
        this.span('ICH', this.wakeAt - travel - 4, this.wakeAt - travel);
        this.pk(['ich_nb', '-fsb', 'biu_apic'], this.wakeAt - travel, this.wakeAt, 'irq', 'IRQ0');
      }
    }

    drainStoreBuffer() {
      const now = this.now, c = this.cpu, f = this.freq, st = this.stats;
      if (!this.sb.length || now < this.sbBusyUntil) return;
      const e = this.sb[0];
      if (e.t >= now) return;
      if (e.agp) {
        if (this.gpu.queue.length >= c.gpu.queueMax) { st.gpuStallCycles++; return; }
        this.sb.shift();
        this.a('SB'); this.a('BIU');
        const kb = this.hop('sb_biu', now, 'agp');
        if (++this.wcCount >= 8) { // buffer write-combining pieno: una linea da 32 B parte sul bus
          this.wcCount = 0;
          const start = this.busAcquire(now + kb);
          const arrive = start + Math.max(2, c.agp.latencyNs * f);
          this.pk(['fsb', 'nb_agp'], start, arrive, 'agp', 'AGP');
          this.span('NB', start, arrive);
          this.gpu.queue.push(arrive);
          st.agpLines++;
        }
        this.sbBusyUntil = now + kb;
      } else {
        this.sb.shift();
        st.l1dAcc++;
        this.a('SB'); this.a('L1D'); this.a('DTLB');
        const ks = this.hop('sb_l1d', now, 'store', e.mn);
        if (e.mem === 'L1') {
          st.l1dHit++;
          this.sbBusyUntil = now + ks;
        } else { // write-allocate: la linea va prima letta (RFO)
          st.l2Acc++;
          const t = now + ks;
          const km = this.hop('l1d_l2', t, 'miss', 'RFO'), l2c = c.l2.lat * this.U('L2');
          let ready;
          if (e.mem === 'L2') { st.l2Hit++; ready = t + km + l2c; this.span('L2', t + km, ready); }
          else { this.span('L2', t + km, t + km + l2c); ready = this.ramAccess(t + km + l2c); }
          const kf = this.K('l1d_l2');
          this.pk(['-l1d_l2'], ready, ready + kf, 'fill', '', kf);
          this.sbBusyUntil = ready + kf;
        }
      }
    }

    issue() {
      const now = this.now, c = this.cpu;
      if (this.mshrList.length) this.mshrList = this.mshrList.filter((t) => t > now);
      const used = {};
      for (let p = 0; p < PORT_OPS.length; p++) {
        const map = PORT_OPS[p];
        for (let i = 0; i < this.rs.length; i++) {
          const ins = this.rs[i];
          if (ins.t >= now) continue;
          const unit = map[ins.op];
          if (!unit || used[unit] || this.unitBusy[unit] > now) continue;
          if (ins.op === 'fpdiv' && now < this.fpdivBusyUntil) continue;
          if (!depOk(ins.dep) || !depOk(ins.dep2)) continue;
          if (ins.op === 'load' && ins.mem !== 'L1' && this.mshrList.length >= c.mshr) continue;
          this.rs.splice(i, 1);
          used[unit] = 1;
          this.unitBusy[unit] = now + this.U(unit);
          this.execute(ins, unit);
          this.ci.iss++;
          this.stats.issued++;
          break;
        }
      }
      if (this.ci.iss) this.a('RS', this.ci.iss);
    }

    execute(ins, unit) {
      const now = this.now, c = this.cpu, st = this.stats;
      ins.state = 'ex'; ins.unit = unit; ins.issueAt = now;
      const ki = this.hop('rs_' + unit, now, ins.wp ? 'wp' : 'inst', ins.mn);
      const kw = this.K(unit + '_rob');
      let done;
      if (ins.op === 'load') {
        st.l1dAcc++;
        const tl = now + ki, kl = this.K('load_l1d');
        const l1c = kl + (c.l1d.lat - 1) * this.U('L1D');      // accesso L1D in cicli
        this.span('LOAD', tl, tl + 1);
        this.span('DTLB', tl, tl + 1);
        this.span('L1D', tl, tl + l1c);
        this.hop('load_l1d', tl, 'load', ins.mn);
        if (ins.mem === 'L1') {
          st.l1dHit++;
          done = tl + l1c + kw - 1;
          this.pk(['-load_l1d'], tl + l1c - kl, tl + l1c, 'fill', '', kl);
        } else {
          st.l2Acc++;
          this.ci.miss = 1;
          const tm = tl + l1c, km = this.K('l1d_l2'), l2c = c.l2.lat * this.U('L2');
          this.pk(['l1d_l2'], tm - 1, tm + km - 1, 'miss', 'MISS', km);
          const t2 = tm + km - 1;
          let ready;
          if (ins.mem === 'L2') { st.l2Hit++; ready = t2 + l2c; this.span('L2', t2, ready); }
          else { this.span('L2', t2, t2 + l2c); ready = this.ramAccess(t2 + l2c); }
          this.pk(['-l1d_l2'], ready, ready + km, 'fill', '', km);
          this.pk(['-load_l1d'], ready + km, ready + km + kl, 'fill', '', kl);
          done = ready + km + kl + kw - 1;
          this.mshrList.push(done);
        }
      } else {
        const lat = c.lat[ins.op] * this.U(unit);
        done = now + ki + lat + kw - 1;
        if (ins.op === 'fpdiv') this.fpdivBusyUntil = done;
        this.span(unit, now + ki, done);
      }
      ins.doneAt = done;
      ins.lat = done - now;
      this.exec.push(ins);
    }

    rename() {
      const now = this.now, c = this.cpu;
      let n = 0;
      if (now < this.renBusy) return;
      while (n < c.renameWidth && this.decQ.length && this.decQ[0].t < now) {
        if (this.rob.length >= c.robSize) { this.ci.robFull = true; break; }
        const ins = this.decQ[0];
        if (ins.op !== 'hlt' && this.rs.length >= c.rsSize) break;
        this.decQ.shift();
        ins.t = now + this.stR.lat - 1;
        ins.slot = this.robTail;
        this.robTail = (this.robTail + 1) % c.robSize;
        this.rob.push(ins);
        if (ins.op === 'hlt') { ins.state = 'done'; ins.doneAt = now; }
        else { ins.state = 'rs'; this.rs.push(ins); }
        n++;
      }
      if (n) {
        this.renBusy = now + this.stR.occ;
        this.a('RAT', n);
        this.hop('rat_rob', now, 'inst');
        this.hop('rat_rs', now + this.stR.lat - this.K('rat_rs'), 'inst');
      }
      if (this.rob.length > this.stats.maxRob) this.stats.maxRob = this.rob.length;
      if (this.rs.length > this.stats.maxRs) this.stats.maxRs = this.rs.length;
    }

    decode() {
      const now = this.now, c = this.cpu;
      let n = 0;
      if (now < this.decBusy) return;
      while (n < c.decodeWidth && this.fetchQ.length && this.fetchQ[0].t < now && this.decQ.length < c.decQSize) {
        const ins = this.fetchQ.shift();
        ins.state = 'dq';
        ins.t = now + this.stD.lat - 1;
        this.decQ.push(ins);
        n++;
      }
      if (n) {
        this.decBusy = now + this.stD.occ;
        this.a('DEC', n);
        const kf = this.hop('fetch_dec', now, 'inst');
        this.hop('dec_rat', now + kf - 1, 'inst');
      }
    }

    fetch() {
      const now = this.now, c = this.cpu, w = this.w, st = this.stats;
      if (this.halted) {
        if (now >= this.wakeAt) {
          this.halted = false;
          st.irqs++;
          this.lastIrqAt = now;
          this.a('APIC');
          const ka = this.K('apic_fetch');
          this.pk(['apic_fetch'], now, now + ka + 1, 'irq', 'WAKE', ka);
          this.fe.stallUntil = now + ka + 1;
          this.fe.stallReason = 'irq';
        }
        return;
      }
      if (this.fe.halting || now < this.fe.stallUntil || now < this.fetchBusy) return;
      if (this.fetchQ.length > c.fetchQSize - c.fetchWidth) return;
      st.l1iAcc++;
      this.a('L1I'); this.a('ITLB'); this.a('FETCH');
      if (this.rand() < w.pL1iMiss) {
        st.l1iMiss++;
        st.l2Acc++;
        const kq = this.K('l2_l1i'), t = now + kq, l2c = c.l2.lat * this.U('L2');
        this.pk(['-l2_l1i'], now, t, 'miss', 'MISS', kq);
        let ready;
        if (this.rand() < w.pL2Hit) { st.l2Hit++; ready = t + l2c; this.span('L2', t, ready); }
        else { this.span('L2', t, t + l2c); ready = this.ramAccess(t + l2c); }
        this.pk(['l2_l1i'], ready, ready + kq, 'fill', '', kq);
        this.fe.stallUntil = ready + kq;
        this.fe.stallReason = 'icache';
        return;
      }
      let n = 0;
      this.fetchBusy = now + this.stF.occ;
      while (n < c.fetchWidth) {
        const ins = this.genInstr(this.fe.wrongPath);
        ins.t = now + this.stF.lat - 1;
        this.fetchQ.push(ins);
        n++;
        if (ins.op === 'hlt') { this.fe.halting = true; break; }
        if (ins.op === 'branch') {
          this.a('BTB');
          this.hop('btb_fetch', now, 'ctrl');
          if (ins.mispred) this.fe.wrongPath = true;
          if (ins.taken) break;
        }
      }
      const kl = this.K('l1i_fetch');
      this.pk(['l1i_fetch'], now + this.stF.lat - kl, now + this.stF.lat, this.fe.wrongPath ? 'wp' : 'inst', '', kl);
    }

    gpuStep() {
      const g = this.gpu, gc = this.cpu.gpu, f = this.freq, now = this.now, st = this.stats;
      if (!(g.queue.length && g.queue[0] <= now && now >= g.busyUntil)) return;
      g.queue.shift();
      const T = Math.max(3, gc.cmdNs * f);
      const b = now + T * 0.3, d = b + T * 0.25, e = d + T * 0.45;
      this.span('AGPIF', now, now + T * 0.1);
      this.pk(['agp_tnl'], now, now + T * 0.1, 'gpu');
      this.span('TNL', now, b);
      this.pk(['tnl_setup'], b - T * 0.05, b + T * 0.05, 'gpu');
      this.span('SETUP', b, d);
      this.pk(['setup_pix'], d - T * 0.05, d + T * 0.05, 'gpu');
      this.span('PIX', d, e);
      this.span('VRAM', d, e);
      this.pk(['pix_vram'], e - T * 0.1, e, 'gpu');
      g.busyUntil = now + T * 0.4;
      st.gpuBusy += T * 0.4;
      st.gpuCmds++;
      if (++g.inFrame >= gc.cmdsPerFrame) {
        g.inFrame = 0;
        st.gpuFrames++;
        this.span('DAC', e, e + T * 0.5);
        this.pk(['vram_dac', 'dac_mon'], e, e + T * 0.5, 'gpu', 'FRAME');
        g.lastFrameAt = e + T * 0.5;
      }
    }

    dmaStep() {
      const rate = this.w.dmaPerUs || 0;
      if (!rate) return;
      if (this.rand() < rate / (1000 * this.freq)) {
        const now = this.now, d = Math.max(8, 150 * this.freq);
        this.stats.dma++;
        this.span('DISK', now, now + d * 0.4);
        this.span('ICH', now + d * 0.3, now + d * 0.6);
        this.span('NB', now + d * 0.6, now + d * 0.8);
        this.span('RAM', now + d * 0.8, now + d);
        this.pk(['disk_ich', 'ich_nb', 'nb_ram'], now, now + d, 'dma', 'DMA');
      }
    }

    account() {
      const st = this.stats, ci = this.ci, now = this.now;
      st.cycles++;
      if (this.halted) st.haltCycles++;
      else if (ci.ret === 0) {
        if (!this.rob.length) st.stallFrontend++;
        else {
          const h = this.rob[0];
          if ((h.op === 'load' && h.mem !== 'L1') || ci.sbFull) st.stallMemory++;
          else st.stallExec++;
        }
      }
      if (ci.robFull) st.robFullCycles++;

      // potenza: fattore di attività di questo ciclo
      const busy = Math.min(1, ci.iss / 2.5);
      const alpha = this.halted ? 0.05 : 0.35 + 0.65 * busy;

      if (this.visual) {
        for (const s of this.spans) if (s.t0 <= now && now < s.t1) this.a(s.u);
        if ((now & 31) === 0) {
          this.spans = this.spans.filter((s) => s.t1 >= now);
          // i pacchetti restano un po' oltre t1: il renderer li fa arrivare a velocità fisica e sfumare
          this.packets = this.packets.filter((p) => p.t1 >= now - Math.max(4, 3 * this.freq));
          this.flashes = this.flashes.filter((f) => f.t >= now - 8);
          if (this.packets.length > 4000) this.packets.splice(0, this.packets.length - 4000);
        }
        if (this.busFreeAt > now) this.a('BIU');
      }
      this.trace.push({
        ret: ci.ret, iss: ci.iss, miss: ci.miss, fsb: this.busFreeAt > now ? 1 : 0,
        halt: this.halted ? 1 : 0, stall: !this.halted && ci.ret === 0 ? 1 : 0, alpha,
      });
      if (this.trace.length > 256) this.trace.shift();
    }

    // ---------- grandezze derivate ----------
    windowIPC() {
      const t = this.trace;
      if (!t.length) return 0;
      let s = 0;
      for (const x of t) s += x.ret;
      return s / t.length;
    }
    windowAlpha() {
      const t = this.trace;
      if (!t.length) return 0.05;
      let s = 0;
      for (const x of t) s += x.alpha;
      return s / t.length;
    }
    // Tensione richiesta, potenza e temperatura a regime per la frequenza corrente.
    power(alpha) {
      const c = this.cpu, ratio = this.freq / c.nominalGHz;
      const vr = Math.max(0.7, 0.7 + 0.3 * ratio);
      const a = alpha ?? this.windowAlpha();
      const V = c.vNom * vr;
      const P = c.pStatic * vr * vr + c.pDynNom * a * ratio * vr * vr;
      const T = c.tAmb + P * c.rth;
      return { V, P, T };
    }
  }

  Sim.EXEC_UNITS = EXEC_UNITS;
  Sim.deriveWorkload = deriveWorkload;
  global.Sim = Sim;
  if (typeof module !== 'undefined' && module.exports) module.exports = { Sim };
})(typeof window !== 'undefined' ? window : globalThis);
