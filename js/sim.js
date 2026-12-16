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
      this.reset();
    }

    setWorkload(w) {
      this.rawWorkload = w;
      this.w = deriveWorkload(w, this.cpu);
      this.resetStats();
    }

    setFreq(f) { this.freq = f; }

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
        wpRetired: 0, orderErr: 0, maxRob: 0, maxRs: 0,
      };
    }

    // ---------- helpers visivi ----------
    pk(path, t0, t1, kind, label) {
      if (!this.visual) return;
      this.packets.push({ id: ++this.pkId, path, t0, t1: Math.max(t1, t0 + 0.5), kind, label: label || '' });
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
          this.pk([ins.unit + '_rob'], now, now + 1, ins.wp ? 'wp' : 'wb', ins.mn);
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
      this.fe.stallUntil = now + this.cpu.redirectPenalty;
      this.fe.stallReason = 'mispredict';
      if (this.visual) {
        this.flashes.push({ t: now, kind: 'flush', n });
        this.pk(['ALU1_fetch'], now, now + 2, 'flush', 'REDIRECT');
      }
    }

    retire() {
      const now = this.now, c = this.cpu, st = this.stats;
      let n = 0, stores = 0;
      while (n < c.retireWidth && this.rob.length) {
        const ins = this.rob[0];
        if (ins.state !== 'done') break;
        if (ins.op === 'store') {
          if (this.sb.length >= c.sbSize) { this.ci.sbFull = true; st.sbFullCycles++; break; }
          this.sb.push({ id: ins.id, t: now, agp: ins.agp, mem: ins.mem, mn: ins.mn });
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
        this.a('RET', n); this.a('ROB'); this.a('RF', n);
        this.pk(['rob_ret'], now, now + 1, 'wb');
        this.pk(['ret_rf'], now, now + 1, 'wb');
        if (stores) { this.pk(['ret_sb'], now, now + 1, 'store'); this.a('SB'); }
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
        this.pk(['sb_biu'], now, now + 1, 'agp');
        if (++this.wcCount >= 8) { // buffer write-combining pieno: una linea da 32 B parte sul bus
          this.wcCount = 0;
          const start = this.busAcquire(now + 1);
          const arrive = start + Math.max(2, c.agp.latencyNs * f);
          this.pk(['fsb', 'nb_agp'], start, arrive, 'agp', 'AGP');
          this.span('NB', start, arrive);
          this.gpu.queue.push(arrive);
          st.agpLines++;
        }
        this.sbBusyUntil = now + 1;
      } else {
        this.sb.shift();
        st.l1dAcc++;
        this.a('SB'); this.a('L1D'); this.a('DTLB');
        this.pk(['sb_l1d'], now, now + 1, 'store', e.mn);
        if (e.mem === 'L1') {
          st.l1dHit++;
          this.sbBusyUntil = now + 1;
        } else { // write-allocate: la linea va prima letta (RFO)
          st.l2Acc++;
          const t = now + 1;
          this.pk(['l1d_l2'], t, t + 1, 'miss', 'RFO');
          let ready;
          if (e.mem === 'L2') { st.l2Hit++; ready = t + 1 + c.l2.lat; this.span('L2', t + 1, ready); }
          else { this.span('L2', t + 1, t + 1 + c.l2.lat); ready = this.ramAccess(t + 1 + c.l2.lat); }
          this.pk(['-l1d_l2'], ready, ready + 1, 'fill');
          this.sbBusyUntil = ready + 1;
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
          if (!unit || used[unit]) continue;
          if (ins.op === 'fpdiv' && now < this.fpdivBusyUntil) continue;
          if (!depOk(ins.dep) || !depOk(ins.dep2)) continue;
          if (ins.op === 'load' && ins.mem !== 'L1' && this.mshrList.length >= c.mshr) continue;
          this.rs.splice(i, 1);
          used[unit] = 1;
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
      this.pk(['rs_' + unit], now, now + 1, ins.wp ? 'wp' : 'inst', ins.mn);
      let done;
      if (ins.op === 'load') {
        st.l1dAcc++;
        const tl = now + 1;
        this.span('LOAD', tl, tl + 1);
        this.span('DTLB', tl, tl + 1);
        this.span('L1D', tl, tl + c.l1d.lat);
        this.pk(['load_l1d'], tl, tl + 1, 'load', ins.mn);
        if (ins.mem === 'L1') {
          st.l1dHit++;
          done = now + 1 + c.l1d.lat;
          this.pk(['-load_l1d'], done - 1, done, 'fill');
        } else {
          st.l2Acc++;
          this.ci.miss = 1;
          const tm = now + 1 + c.l1d.lat;
          this.pk(['l1d_l2'], tm - 1, tm, 'miss', 'MISS');
          let ready;
          if (ins.mem === 'L2') { st.l2Hit++; ready = tm + c.l2.lat; this.span('L2', tm, ready); }
          else { this.span('L2', tm, tm + c.l2.lat); ready = this.ramAccess(tm + c.l2.lat); }
          this.pk(['-l1d_l2'], ready, ready + 1, 'fill');
          this.pk(['-load_l1d'], ready + 1, ready + 2, 'fill');
          done = ready + 2;
          this.mshrList.push(done);
        }
      } else {
        const lat = c.lat[ins.op];
        done = now + 1 + lat;
        if (ins.op === 'fpdiv') this.fpdivBusyUntil = done;
        this.span(unit, now + 1, done);
      }
      ins.doneAt = done;
      ins.lat = done - now;
      this.exec.push(ins);
    }

    rename() {
      const now = this.now, c = this.cpu;
      let n = 0;
      while (n < c.renameWidth && this.decQ.length && this.decQ[0].t < now) {
        if (this.rob.length >= c.robSize) { this.ci.robFull = true; break; }
        const ins = this.decQ[0];
        if (ins.op !== 'hlt' && this.rs.length >= c.rsSize) break;
        this.decQ.shift();
        ins.t = now;
        ins.slot = this.robTail;
        this.robTail = (this.robTail + 1) % c.robSize;
        this.rob.push(ins);
        if (ins.op === 'hlt') { ins.state = 'done'; ins.doneAt = now; }
        else { ins.state = 'rs'; this.rs.push(ins); }
        n++;
      }
      if (n) {
        this.a('RAT', n);
        this.pk(['rat_rob'], now, now + 1, 'inst');
        this.pk(['rat_rs'], now, now + 1, 'inst');
      }
      if (this.rob.length > this.stats.maxRob) this.stats.maxRob = this.rob.length;
      if (this.rs.length > this.stats.maxRs) this.stats.maxRs = this.rs.length;
    }

    decode() {
      const now = this.now, c = this.cpu;
      let n = 0;
      while (n < c.decodeWidth && this.fetchQ.length && this.fetchQ[0].t < now && this.decQ.length < c.decQSize) {
        const ins = this.fetchQ.shift();
        ins.state = 'dq';
        ins.t = now;
        this.decQ.push(ins);
        n++;
      }
      if (n) {
        this.a('DEC', n);
        this.pk(['fetch_dec'], now, now + 1, 'inst');
        this.pk(['dec_rat'], now, now + 1, 'inst');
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
          this.pk(['apic_fetch'], now, now + 2, 'irq', 'WAKE');
          this.fe.stallUntil = now + 2;
          this.fe.stallReason = 'irq';
        }
        return;
      }
      if (this.fe.halting || now < this.fe.stallUntil) return;
      if (this.fetchQ.length > c.fetchQSize - c.fetchWidth) return;
      st.l1iAcc++;
      this.a('L1I'); this.a('ITLB'); this.a('FETCH');
      if (this.rand() < w.pL1iMiss) {
        st.l1iMiss++;
        st.l2Acc++;
        const t = now + 1;
        this.pk(['-l2_l1i'], now, t, 'miss', 'MISS');
        let ready;
        if (this.rand() < w.pL2Hit) { st.l2Hit++; ready = t + c.l2.lat; this.span('L2', t, ready); }
        else { this.span('L2', t, t + c.l2.lat); ready = this.ramAccess(t + c.l2.lat); }
        this.pk(['l2_l1i'], ready, ready + 1, 'fill');
        this.fe.stallUntil = ready + 1;
        this.fe.stallReason = 'icache';
        return;
      }
      let n = 0;
      while (n < c.fetchWidth) {
        const ins = this.genInstr(this.fe.wrongPath);
        this.fetchQ.push(ins);
        n++;
        if (ins.op === 'hlt') { this.fe.halting = true; break; }
        if (ins.op === 'branch') {
          this.a('BTB');
          this.pk(['btb_fetch'], now, now + 1, 'ctrl');
          if (ins.mispred) this.fe.wrongPath = true;
          if (ins.taken) break;
        }
      }
      this.pk(['l1i_fetch'], now, now + 1, this.fe.wrongPath ? 'wp' : 'inst');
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
