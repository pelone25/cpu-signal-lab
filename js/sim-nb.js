/*
 * Motore della CPU a pipeline lunghissima (classe NetBurst, ~2004).
 *
 * Riusa la macchina out-of-order del passo 1 (sim.js) e cambia ciò che rende diversa
 * questa microarchitettura:
 *   - pipeline da ~31 stadi corti: ogni stadio in più è uno stadio fisico (STG) che a
 *     frequenza troppo alta diventa multiciclo come tutti gli altri
 *   - trace cache: le µop arrivano già decodificate; dopo un miss il decoder x86 ne
 *     costruisce una alla volta (1 per ciclo) mentre le salva nella trace cache
 *   - scheduler speculativo: le µop dipendenti partono quando il produttore "dovrebbe"
 *     aver finito (per una load: quando sarebbe un hit in L1D). Se il dato non c'è,
 *     la µop è già partita a vuoto: torna indietro e rigira (replay) ogni ~7 stadi
 *   - ALU veloci a doppia frequenza: 2 operazioni intere per porta per ciclo, ma solo
 *     finché un mezzo ciclo basta allo stadio dell'ALU (verificato con il tempo fisico)
 *   - porte: 0 = ALU veloce 0; 1 = ALU veloce 1 + salti + FPU + SSE; 2 = load; 3 = store
 *   - prefetcher hardware della L2 per i carichi che leggono la memoria in sequenza
 */
(function (global) {
  'use strict';
  const Sim = global.Sim;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));

  const PORTS = [
    { int: 'ALU0' },
    { int: 'ALU1', branch: 'ALU1', fpadd: 'FPU', fpmul: 'FPU', fpdiv: 'FPU', simd: 'SIMD' },
    { load: 'LOAD' },
    { store: 'STORE' },
  ];
  const FAST = { ALU0: 1, ALU1: 1 };

  class SimNB extends Sim {
    constructor(cpu, workload, opts = {}) {
      super(cpu, workload, opts);
      this.redirectBus = 'ALU1_fetch';
      this.w = this.derive(workload);
    }

    derive(w) {
      const c = this.cpu, base = Sim.deriveWorkload(w, c);
      // prefetcher: copre una parte dei miss di L2 dei programmi che leggono in sequenza
      const pf = (c.l2.prefetch || 0) * (w.stream || 0);
      return Object.assign(base, { pL2Hit: 1 - clamp01((1 - base.pL2Hit) * (1 - pf)) });
    }
    setWorkload(w) { this.rawWorkload = w; this.w = this.derive(w); this.resetStats(); }

    computeTiming() {
      this.kc = {};
      const T = global.SignalTiming;
      this.hasTiming = !!(T && this.cpu.timing);
      const p = this.cpu.pipe, U = (u) => this.U(u), K = (n) => this.K(n), O = (n) => this.Ko(n);
      const lat = (...ks) => 1 + ks.reduce((a, k) => a + k - 1, 0);
      const s = U('STG');
      this.kStg = s;
      // front-end: TC next-IP + lettura della trace cache + Drive
      this.stF = { lat: lat(U('L1I'), K('l1i_fetch')) + p.fetch * s, occ: Math.max(U('L1I'), O('l1i_fetch'), O('btb_fetch'), s) };
      this.stD = { lat: lat(K('fetch_uq'), K('uq_rat')) + p.queue * s, occ: Math.max(O('fetch_uq'), O('uq_rat'), s) };
      this.stR = { lat: lat(U('RAT'), K('rat_rs')) + p.rename * s, occ: Math.max(U('RAT'), O('rat_rs'), s) };
      this.stRet = { lat: lat(K('rob_ret'), U('RET')), occ: Math.max(O('rob_ret'), U('RET')) };
      this.kFront = Math.max(this.stF.occ, this.stD.occ, this.stR.occ);
      // dalla selezione nello scheduler al risultato: schedule, dispatch, lettura registri...
      this.preEx = (p.sched + p.regread) * s;
      // ...e dopo l'esecuzione: flag, verifica del salto, Drive verso il ROB
      this.postEx = p.brcheck * s;
      this.replayLoop = p.replay * s;
      this.kSched = U('SCHED');
      // ALU a doppia frequenza: lo stadio dell'ALU deve stare in MEZZO ciclo
      this.dpump = !this.hasTiming || T.unitStageNs(this.cpu, 'ALU0') * 2 * this.freq <= 1 + 1e-9;
    }

    reset() {
      super.reset();
      this.tcBuild = 0;
      this.schedBusy = 0;
    }
    resetStats() {
      super.resetStats();
      Object.assign(this.stats, { replays: 0, tcBuildCycles: 0, dualIssue: 0, prefetchHits: 0 });
    }

    // ---------- front-end: trace cache ----------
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
      let width = c.fetchWidth;
      if (this.tcBuild > 0) {
        // costruzione della traccia: il decoder x86 produce 1 µop per ciclo
        width = 1;
        this.a('DEC'); this.a('UROM', 0.3);
        st.tcBuildCycles++;
        const kd = this.K('dec_tc');
        this.pk(['dec_tc'], now, now + kd, 'inst', 'BUILD', kd);
      } else {
        st.l1iAcc++;
        this.a('L1I'); this.a('ITLB', 0.3); this.a('FETCH');
        if (this.rand() < w.pL1iMiss) {
          // miss della trace cache: le istruzioni x86 vengono lette dalla L2 e decodificate
          st.l1iMiss++;
          st.l2Acc++;
          const kq = this.K('l2_dec'), kd = this.K('dec_tc'), l2c = c.l2.lat * this.U('L2');
          this.pk(['-dec_tc', '-l2_dec'], now, now + kd + kq, 'miss', 'TC MISS');
          const t = now + kd + kq;
          let ready;
          if (this.rand() < w.pL2Hit) { st.l2Hit++; ready = t + l2c; this.span('L2', t, ready); }
          else { this.span('L2', t, t + l2c); ready = this.ramAccess(t + l2c); }
          this.pk(['l2_dec'], ready, ready + kq, 'fill', 'x86', kq);
          this.span('DEC', ready + kq, ready + kq + c.tcBuild);
          this.fe.stallUntil = ready + kq;
          this.fe.stallReason = 'icache';
          this.tcBuild = c.tcBuild;
          return;
        }
      }
      let n = 0;
      this.fetchBusy = now + this.stF.occ;
      while (n < width) {
        const ins = this.genInstr(this.fe.wrongPath);
        ins.t = now + this.stF.lat - 1;
        this.fetchQ.push(ins);
        n++;
        if (this.tcBuild > 0) this.tcBuild--;
        if (ins.op === 'hlt') { this.fe.halting = true; break; }
        if (ins.op === 'branch') {
          this.a('BTB');
          this.hop('btb_fetch', now, 'ctrl');
          if (ins.mispred) this.fe.wrongPath = true;
          if (ins.taken && width > 1) break;
        }
      }
      const kl = this.K('l1i_fetch');
      this.pk(['l1i_fetch'], now + this.stF.lat - kl, now + this.stF.lat, this.fe.wrongPath ? 'wp' : 'inst', '', kl);
    }

    // coda delle µop (al posto del decoder del passo 1: qui le µop sono già decodificate)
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
        this.a('UQ', n);
        const kf = this.hop('fetch_uq', now, 'inst');
        this.hop('uq_rat', now + kf - 1, 'inst');
      }
    }

    // ---------- scheduler speculativo ----------
    // pronta = il produttore "dovrebbe" aver finito quando questa µop arriva all'ALU
    sched(d, now) {
      if (!d || d.state === 'done' || d.state === 'ret' || d.state === 'flushed') return true;
      return d.state === 'ex' && now >= d.wakeAt;
    }
    // il dato c'è davvero?
    real(d, now) {
      if (!d || d.state === 'done' || d.state === 'ret' || d.state === 'flushed') return true;
      return d.state === 'ex' && now >= d.dataAt;
    }

    issue() {
      const now = this.now, c = this.cpu, st = this.stats;
      if (this.mshrList.length) this.mshrList = this.mshrList.filter((t) => t > now);
      if (now < this.schedBusy) return;
      const used = {};
      for (let p = 0; p < PORTS.length; p++) {
        const map = PORTS[p];
        let n = 0;
        for (let i = 0; i < this.rs.length && n < 2; i++) {
          const ins = this.rs[i];
          if (ins.t >= now) continue;
          const unit = map[ins.op];
          if (!unit) continue;
          // seconda µop sulla stessa porta nello stesso ciclo: solo sull'ALU veloce a doppia frequenza
          if (n === 1 && !(FAST[unit] && this.dpump && used[unit] === 1)) continue;
          if (n === 0 && (used[unit] || this.unitBusy[unit] > now)) continue;
          if (ins.op === 'fpdiv' && now < this.fpdivBusyUntil) continue;
          if (!this.sched(ins.dep, now) || !this.sched(ins.dep2, now)) continue;
          if (ins.op === 'load' && ins.mem !== 'L1' && this.mshrList.length >= c.mshr) continue;
          used[unit] = (used[unit] || 0) + 1;
          n++;
          this.ci.iss++;
          st.issued++;
          if (n === 2) st.dualIssue++;
          if (!(FAST[unit] && this.dpump)) this.unitBusy[unit] = now + this.U(unit);
          if (!this.real(ins.dep, now) || !this.real(ins.dep2, now)) {
            // REPLAY: la µop parte ma il dato non sarà sul bypass quando arriva all'ALU.
            // Ha occupato lo slot e l'ALU per niente: rientra e riprova dopo il giro di replay.
            st.replays++;
            ins.t = now + this.replayLoop;
            this.span(unit, now + this.preEx, now + this.preEx + 1);
            this.hop('rs_' + unit, now, 'flush', 'REPLAY');
            continue;
          }
          this.rs.splice(i, 1); i--;
          this.execute(ins, unit);
          if (!(FAST[unit] && this.dpump)) break;
        }
      }
      if (this.ci.iss) { this.a('RS', this.ci.iss); this.schedBusy = now + this.kSched; }
    }

    execute(ins, unit) {
      // la µop selezionata attraversa prima gli stadi di schedule, dispatch e lettura registri:
      // l'esecuzione (e tutti i suoi segnali) parte preEx cicli dopo la selezione
      const now = this.now, c = this.cpu;
      this.now = now + this.preEx;
      super.execute(ins, unit);
      this.now = now;
      const ki = this.K('rs_' + unit), kw = this.K(unit + '_rob');
      // tempi misurati "al momento della selezione": una dipendente selezionata al ciclo t
      // arriva all'ALU dopo gli stessi stadi del produttore.
      ins.dataAt = ins.doneAt - kw + 1 - ki - this.preEx;            // il dato è davvero sul bypass
      ins.wakeAt = ins.op === 'load'
        ? now + this.K('load_l1d') + (c.l1d.lat - 1) * this.U('L1D')  // lo scheduler scommette sull'hit
        : ins.dataAt;
      // dopo l'esecuzione: flag, verifica del salto, Drive verso il ROB
      ins.doneAt += this.postEx;
      ins.lat = ins.doneAt - now;
      if (ins.op === 'fpdiv') this.fpdivBusyUntil = ins.doneAt;
    }

    // ---------- statistiche specifiche ----------
    branchDepth() {
      // cicli fra il fetch di un salto e il momento in cui si scopre che era sbagliato, a vuoto
      return this.stF.lat + this.stD.lat + this.stR.lat + this.preEx + this.K('rs_ALU1') + this.U('ALU1') + this.postEx + this.K('ALU1_fetch');
    }
  }

  global.SimNB = SimNB;
})(typeof window !== 'undefined' ? window : globalThis);
