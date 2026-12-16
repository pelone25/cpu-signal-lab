/* Test del motore di simulazione (girano nel browser: apri tests/index.html). */
(function () {
  'use strict';
  const CPU = CPU_MODELS.p6_1999;
  const WL = WORKLOADS;
  const N = 60000;
  const results = [];
  const cache = {};

  function run(wl, f = 1, cycles = N, seed = 7) {
    const key = [wl, f, cycles, seed].join('|');
    if (cache[key]) return cache[key];
    const s = new Sim(CPU, WL[wl], { freqGHz: f, seed, visual: false });
    for (let i = 0; i < cycles; i++) s.step();
    cache[key] = s;
    return s;
  }
  const ipc = (s) => s.stats.retired / s.stats.cycles;
  function test(name, fn) {
    try { const d = fn(); results.push({ name, ok: true, d: d || '' }); }
    catch (e) { results.push({ name, ok: false, d: e.message }); }
  }
  function assert(c, msg) { if (!c) throw new Error(msg); }
  const near = (a, b, tol, what) => assert(Math.abs(a - b) <= tol, `${what}: ${a.toFixed(4)} invece di ${b.toFixed(4)} ± ${tol}`);

  // ---- invarianti della macchina
  for (const wl in WL) {
    test(`Invarianti [${wl}]: ROB ≤ ${CPU.robSize}, RS ≤ ${CPU.rsSize}, retire in ordine, niente speculativo ritirato, conservazione`, () => {
      const s = run(wl), st = s.stats;
      assert(st.maxRob <= CPU.robSize, 'ROB oltre capacità: ' + st.maxRob);
      assert(st.maxRs <= CPU.rsSize, 'RS oltre capacità: ' + st.maxRs);
      assert(st.orderErr === 0, 'retire fuori ordine: ' + st.orderErr);
      assert(st.wpRetired === 0, 'istruzioni del percorso sbagliato ritirate: ' + st.wpRetired);
      const inflight = s.fetchQ.length + s.decQ.length + s.rob.length;
      assert(st.fetched === st.retired + st.flushed + inflight, `conservazione: fetched ${st.fetched} ≠ ritirate ${st.retired} + buttate ${st.flushed} + in volo ${inflight}`);
      assert(ipc(s) <= CPU.retireWidth, 'IPC oltre il limite di retire');
      return `IPC ${ipc(s).toFixed(2)}, ritirate ${st.retired}, buttate ${st.flushed}`;
    });
  }

  // ---- il programma eseguito rispetta il carico scelto
  for (const wl of ['highload', 'image', 'numeric', 'gaming', 'bench']) {
    test(`Mix istruzioni ritirate = mix del carico [${wl}]`, () => {
      const s = run(wl), st = s.stats, m = WL[wl].mix, r = st.retiredByOp;
      const got = {
        int: r.int || 0, branch: r.branch || 0, load: r.load || 0, store: r.store || 0,
        fp: (r.fpadd || 0) + (r.fpmul || 0) + (r.fpdiv || 0), simd: r.simd || 0,
      };
      const out = [];
      for (const k in got) { near(got[k] / st.retired, m[k] || 0, 0.015, k); out.push(`${k} ${(100 * got[k] / st.retired).toFixed(1)}%`); }
      return out.join(', ');
    });
    test(`Hit rate L1D e salti sbagliati coerenti con il modello [${wl}]`, () => {
      const s = run(wl), st = s.stats, w = s.w;
      near(st.l1dHit / st.l1dAcc, w.pL1dHit, 0.01, 'hit L1D');
      if (st.branches > 1000) near(st.mispredicts / st.branches, w.pMispredict, 0.012, 'mispredict');
      return `hit L1D ${(100 * st.l1dHit / st.l1dAcc).toFixed(2)}% (atteso ${(100 * w.pL1dHit).toFixed(2)}%), mispredict ${(100 * st.mispredicts / st.branches).toFixed(2)}% (atteso ${(100 * w.pMispredict).toFixed(2)}%)`;
    });
  }

  // ---- fisica del tempo
  test('La latenza della RAM è costante in NANOSECONDI (e cresce in cicli con la frequenza)', () => {
    const out = [];
    for (const f of [0.5, 1, 2, 4]) {
      const s = run('numeric', f), L = s.stats.loadLat.RAM, cyc = L[0] / L[1], ns = cyc / f;
      const minNs = CPU.mem.latencyNs, maxNs = CPU.mem.latencyNs * 1.8 + (CPU.l1d.lat + CPU.l2.lat + 3) / f;
      assert(ns >= minNs && ns <= maxNs, `a ${f} GHz load da RAM = ${ns.toFixed(0)} ns (atteso ${minNs}–${maxNs.toFixed(0)})`);
      out.push(`${f} GHz: ${cyc.toFixed(0)} cicli = ${ns.toFixed(0)} ns`);
    }
    return out.join(' · ');
  });
  test('Muro della memoria: con carichi che mancano la cache l\'IPC scende al salire dei GHz', () => {
    const fs = [0.5, 1, 2, 5, 10], v = fs.map((f) => ipc(run('numeric', f)));
    for (let i = 1; i < v.length; i++) assert(v[i] < v[i - 1], `IPC non decrescente: ${v.map((x) => x.toFixed(2)).join(' → ')}`);
    assert(v[4] < v[0] * 0.5, 'a 10 GHz l\'IPC dovrebbe essere meno della metà che a 0.5 GHz');
    return fs.map((f, i) => `${f} GHz: ${v[i].toFixed(2)}`).join(' · ');
  });
  test('Fino alla frequenza del percorso critico il benchmark (tutto in cache) scala con i GHz', () => {
    const a = ipc(run('bench', 0.5)), b = ipc(run('bench', 1.1));
    assert(b > a * 0.9, `IPC crolla da ${a.toFixed(2)} a ${b.toFixed(2)}`);
    return `IPC 0.5 GHz: ${a.toFixed(2)} · 1.1 GHz: ${b.toFixed(2)} → ${(a * 500).toFixed(0)} → ${(b * 1100).toFixed(0)} MIPS`;
  });
  test('Oltre il percorso critico più GHz NON danno più velocità (gli stadi diventano multiciclo)', () => {
    const out = [];
    for (const wl of ['bench', 'highload', 'numeric']) {
      const ref = ipc(run(wl, 1.1)) * 1.1;
      for (const f of [1.5, 2, 3, 5, 10]) {
        const m = ipc(run(wl, f)) * f;
        assert(m < ref * 1.1, `${wl} a ${f} GHz: ${(m * 1000).toFixed(0)} MIPS > ${(ref * 1000).toFixed(0)} MIPS di 1.1 GHz`);
      }
      out.push(`${wl}: 1.1 GHz ${(ref * 1000).toFixed(0)} → 10 GHz ${(ipc(run(wl, 10)) * 10000).toFixed(0)} MIPS`);
    }
    return out.join(' · ');
  });
  // ---- confronti tra carichi
  test('Ordinamento plausibile: benchmark ha l\'IPC più alto, IDLE il più basso', () => {
    const v = {};
    for (const wl in WL) v[wl] = ipc(run(wl));
    const max = Object.keys(v).reduce((a, b) => (v[a] > v[b] ? a : b));
    const min = Object.keys(v).reduce((a, b) => (v[a] < v[b] ? a : b));
    assert(max === 'bench', 'IPC massimo: ' + max);
    assert(min === 'idle', 'IPC minimo: ' + min);
    assert(v.bench > 1.2, 'benchmark sotto 1.2 IPC: ' + v.bench.toFixed(2));
    return Object.entries(v).map(([k, x]) => `${k} ${x.toFixed(2)}`).join(' · ');
  });
  test('IDLE: il core dorme (HLT) la maggior parte del tempo e viene svegliato dagli interrupt', () => {
    const s = run('idle'), st = s.stats;
    assert(st.haltCycles / st.cycles > 0.6, 'tempo in HLT ' + (st.haltCycles / st.cycles).toFixed(2));
    assert(st.irqs > 10 && Math.abs(st.irqs - st.halts) <= 1, `halts ${st.halts}, risvegli ${st.irqs}`);
    return `in HLT ${(100 * st.haltCycles / st.cycles).toFixed(0)}% · ${st.irqs} risvegli`;
  });
  test('Gaming manda comandi alla GPU via AGP e completa frame; gli altri carichi no', () => {
    const g = run('gaming').stats;
    assert(g.agpLines > 0 && g.gpuFrames > 0, `linee AGP ${g.agpLines}, frame ${g.gpuFrames}`);
    for (const wl of ['image', 'numeric', 'bench']) assert(run(wl).stats.agpLines === 0, wl + ' usa AGP');
    return `linee AGP ${g.agpLines}, comandi ${g.gpuCmds}, frame ${g.gpuFrames}`;
  });
  test('Gaming: più GHz (fino al percorso critico) = più comandi alla GPU; oltre, la GPU non riceve di più', () => {
    const u = (f) => run('gaming', f).stats.gpuCmds / (run('gaming', f).stats.cycles / f);
    const a = u(0.5), b = u(1.1), c = u(10);
    assert(b > a, 'comandi/ns non aumentano da 0.5 a 1.1 GHz');
    assert(c < b * 1.25, 'a 10 GHz la CPU manda molti più comandi che a 1.1 GHz?');
    return `comandi GPU per µs: 0.5 GHz ${(a * 1000).toFixed(1)} · 1.1 GHz ${(b * 1000).toFixed(1)} · 10 GHz ${(c * 1000).toFixed(1)}`;
  });
  test('Il bus FSB non viene mai usato oltre il 100%', () => {
    const out = [];
    for (const f of [1, 10]) {
      const s = run('image', f), u = s.stats.fsbBusy / s.stats.cycles;
      assert(u <= 1.02, `FSB ${(100 * u).toFixed(0)}% a ${f} GHz`);
      out.push(`${f} GHz: ${(100 * u).toFixed(0)}%`);
    }
    return 'image · ' + out.join(' · ');
  });
  test('Determinismo: stesso seed → stessi risultati', () => {
    const a = new Sim(CPU, WL.gaming, { seed: 99, visual: false }), b = new Sim(CPU, WL.gaming, { seed: 99, visual: true });
    for (let i = 0; i < 20000; i++) { a.step(); b.step(); }
    const ka = JSON.stringify(a.stats), kb = JSON.stringify(b.stats);
    assert(ka === kb, 'statistiche diverse tra modalità con/senza grafica');
  });
  test('Potenza plausibile alla frequenza nominale (733 MHz): pieno carico ~15-25 W, IDLE < 6 W', () => {
    const b = run('bench', CPU.nominalGHz), i = run('idle', CPU.nominalGHz);
    const pb = b.power(avgAlpha(b)).P, pi = i.power(avgAlpha(i)).P;
    assert(pb > 14 && pb < 26, 'benchmark ' + pb.toFixed(1) + ' W');
    assert(pi < 6, 'idle ' + pi.toFixed(1) + ' W');
    return `benchmark ${pb.toFixed(1)} W · idle ${pi.toFixed(1)} W`;
  });
  test('I salti sbagliati causano flush di µop speculative', () => {
    const st = run('highload').stats;
    assert(st.flushes > 0 && st.flushed > st.flushes, `flush ${st.flushes}, µop buttate ${st.flushed}`);
    return `${st.flushes} flush, ${st.flushed} µop buttate (${(st.flushed / st.flushes).toFixed(1)} per flush)`;
  });

  // ---- fisica dei fili sul die
  const FP = DIE_FLOORPLANS.p6_1999, ST = SignalTiming;
  const busNs = (name) => { const b = FP.buses[name]; if (!b) return ST.OFFCHIP_NS; return ST.wireNs(FP, name); };
  const pathNs = (path) => path.reduce((a, s) => a + busNs(s.replace(/^-/, '')), 0);
  // ogni trasferimento sul die deve durare almeno quanto il suo tempo fisico (logica + filo)
  function physicsCheck(f) {
    const s = new Sim(CPU, WL.bench, { freqGHz: f, seed: 5 });
    let bad = 0, total = 0, multi = 0;
    for (let i = 0; i < 3000; i++) {
      s.step();
      for (const p of s.packets) if (p.t0 === s.now - 1 && p.path.length === 1 && FP.buses[p.path[0].replace(/^-/, '')]) {
        total++;
        const need = ST.busStageNs(CPU, FP, p.path[0]);
        if ((p.t1 - p.t0) / f + 1e-9 < need) bad++;
        if (p.k > 1) multi++;
      }
    }
    return { bad, total, multi };
  }
  test('Frequenza massima dal percorso critico ≈ massimo reale di questa famiglia (1.13 GHz)', () => {
    const fm = ST.fmaxGHz(CPU, FP), c = ST.stages(CPU, FP)[0];
    assert(fm > 1.0 && fm < 1.3, 'fmax ' + fm.toFixed(2));
    return `percorso critico: ${c.name}, ${(c.ns * 1000).toFixed(0)} ps → ${fm.toFixed(2)} GHz`;
  });
  test('Alla frequenza reale (1 GHz) ogni segnale arriva entro il ciclo: nessuno stadio multiciclo', () => {
    const r = physicsCheck(1.0);
    assert(r.total > 1000 && r.bad === 0 && r.multi === 0, `${r.bad} troppo veloci, ${r.multi} multiciclo su ${r.total}`);
    const die = Math.hypot(FP.w, FP.h) * ST.NS_PER_UM;
    return `${r.total} trasferimenti, tutti in 1 ciclo · attraversare la diagonale del die: ${(die * 1000).toFixed(0)} ps`;
  });
  for (const f of [2, 10]) {
    test(`A ${f} GHz nessun segnale arriva "per magia": ogni trasferimento dura almeno il suo tempo fisico`, () => {
      const r = physicsCheck(f);
      assert(r.total > 300 && r.bad === 0, `${r.bad} trasferimenti più veloci della fisica su ${r.total}`);
      assert(r.multi > 0, 'nessuno stadio multiciclo?');
      return `${r.multi} su ${r.total} trasferimenti richiedono più cicli (${(100 * r.multi / r.total).toFixed(0)}%), 0 più veloci del filo`;
    });
  }
  test('La latenza in ns di una ALU non scende sotto il suo tempo fisico al salire dei GHz', () => {
    const out = [];
    for (const f of [1, 2, 5, 10]) {
      const s = new Sim(CPU, WL.bench, { freqGHz: f, visual: false });
      const ns = (s.K('rs_ALU0') + CPU.lat.int * s.U('ALU0') + s.K('ALU0_rob') - 1) / f;
      const ref = 2 / 1.13;   // 2 cicli alla frequenza di progetto
      assert(ns >= ref * 0.85, `${f} GHz: ${ns.toFixed(2)} ns, più veloce di quanto il circuito permetta (${ref.toFixed(2)} ns)`);
      out.push(`${f} GHz: ${(ns * f).toFixed(0)} cicli = ${ns.toFixed(2)} ns`);
    }
    return 'dispatch + ADD + writeback · ' + out.join(' · ');
  });

  function avgAlpha(s) { return s.trace.reduce((a, x) => a + x.alpha, 0) / s.trace.length; }

  // ---- output
  const tb = document.getElementById('results');
  let ok = 0;
  for (const r of results) {
    if (r.ok) ok++;
    const tr = tb.insertRow();
    tr.insertCell().textContent = r.name;
    const c = tr.insertCell(); c.textContent = r.ok ? 'OK' : 'FALLITO'; c.className = r.ok ? 'ok' : 'ko';
    tr.insertCell().textContent = r.d;
  }
  const sum = document.getElementById('summary');
  sum.textContent = `${ok}/${results.length} test superati`;
  sum.className = ok === results.length ? 'ok' : 'ko';
  document.title = (ok === results.length ? 'PASS ' : 'FAIL ') + ok + '/' + results.length;

  const t = document.getElementById('table');
  t.innerHTML = '<tr><th>Carico</th><th>IPC</th><th>MIPS</th><th>hit L1I</th><th>hit L1D</th><th>hit L2</th><th>mispred.</th><th>FSB</th><th>stallo memoria</th><th>front-end</th><th>HLT</th></tr>';
  for (const wl in WL) {
    const s = run(wl), st = s.stats, p = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
    t.insertAdjacentHTML('beforeend', `<tr><td>${WL[wl].name}</td><td>${ipc(s).toFixed(2)}</td><td>${(ipc(s) * 1000).toFixed(0)}</td><td>${p(st.l1iAcc - st.l1iMiss, st.l1iAcc)}</td><td>${p(st.l1dHit, st.l1dAcc)}</td><td>${p(st.l2Hit, st.l2Acc)}</td><td>${p(st.mispredicts, st.branches)}</td><td>${p(Math.min(st.fsbBusy, st.cycles), st.cycles)}</td><td>${p(st.stallMemory, st.cycles)}</td><td>${p(st.stallFrontend, st.cycles)}</td><td>${p(st.haltCycles, st.cycles)}</td></tr>`);
  }
  const fq = document.getElementById('freq'), fs = [0.5, 1, 2, 5, 10];
  fq.innerHTML = '<tr><th>Carico</th>' + fs.map((f) => `<th>${f} GHz</th>`).join('') + '</tr>';
  for (const wl of ['bench', 'highload', 'gaming', 'image', 'numeric']) {
    fq.insertAdjacentHTML('beforeend', `<tr><td>${WL[wl].name}</td>` + fs.map((f) => { const s = run(wl, f, 30000); return `<td>${ipc(s).toFixed(2)} <small>(${(ipc(s) * f * 1000).toFixed(0)} MIPS)</small></td>`; }).join('') + '</tr>');
  }
  window.__testResults = results;
})();
