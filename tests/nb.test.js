/* Test del motore della CPU a pipeline lunghissima (classe NetBurst, ~2004). */
(function () {
  'use strict';
  const CPU = CPU_MODELS.nb_2004;
  const FP = DIE_FLOORPLANS.nb_2004;
  const WL = WORKLOADS;
  const ST = SignalTiming;
  const N = 40000;
  const results = [];
  const cache = {};

  function run(wl, f = 3.4, cycles = N, seed = 7, cpu = CPU, wlObj = null) {
    const key = [wl, f, cycles, seed, cpu === CPU ? '' : JSON.stringify(cpu.l2), wlObj ? JSON.stringify(wlObj) : ''].join('|');
    if (cache[key]) return cache[key];
    const s = new SimNB(cpu, wlObj || WL[wl], { freqGHz: f, seed, visual: false, floorplan: FP });
    for (let i = 0; i < cycles; i++) s.step();
    cache[key] = s;
    return s;
  }
  const ipc = (s) => s.stats.retired / s.stats.cycles;
  const mips = (s) => ipc(s) * s.freq * 1000;
  function test(name, fn) {
    try { const d = fn(); results.push({ name, ok: true, d: d || '' }); }
    catch (e) { results.push({ name, ok: false, d: e.message }); }
  }
  function assert(c, msg) { if (!c) throw new Error(msg); }

  // ---- invarianti (la macchina out-of-order è quella del passo 1, con più stadi)
  for (const wl in WL) {
    test(`Invarianti [${wl}]: ROB ≤ ${CPU.robSize}, scheduler ≤ ${CPU.rsSize}, retire in ordine, niente speculativo ritirato, conservazione`, () => {
      const s = run(wl), st = s.stats;
      assert(st.maxRob <= CPU.robSize, 'ROB oltre capacità: ' + st.maxRob);
      assert(st.maxRs <= CPU.rsSize, 'scheduler oltre capacità: ' + st.maxRs);
      assert(st.orderErr === 0, 'retire fuori ordine: ' + st.orderErr);
      assert(st.wpRetired === 0, 'istruzioni del percorso sbagliato ritirate: ' + st.wpRetired);
      const inflight = s.fetchQ.length + s.decQ.length + s.rob.length;
      assert(st.fetched === st.retired + st.flushed + inflight, `conservazione: fetched ${st.fetched} ≠ ${st.retired} + ${st.flushed} + ${inflight}`);
      assert(ipc(s) <= CPU.retireWidth, 'IPC oltre il limite di retire');
      return `IPC ${ipc(s).toFixed(2)} · ${mips(s).toFixed(0)} MIPS a 3.4 GHz · replay ${st.replays}`;
    });
  }

  // ---- pipeline lunga
  test('Un salto si verifica ~31 stadi dopo il fetch (la versione precedente ne aveva 20, il passo 1 ~12)', () => {
    const d = run('bench').branchDepth();
    assert(d >= 29 && d <= 33, 'profondità ' + d);
    return `${d} cicli dal fetch alla verifica del salto`;
  });
  function mispredCost(sim, cpu, f) {
    // stesso programma (tutto in cache, per isolare l'effetto) con 8% e 0% di salti sbagliati:
    // i cicli in più divisi per il numero di salti sbagliati
    const w1 = Object.assign({}, WL.bench, { mispredict: 0.08 }), w0 = Object.assign({}, WL.bench, { mispredict: 0 });
    const a = new sim(cpu, w1, { freqGHz: f, seed: 5, visual: false });
    const b = new sim(cpu, w0, { freqGHz: f, seed: 5, visual: false });
    for (let i = 0; i < 60000; i++) { a.step(); b.step(); }
    const cpiA = a.stats.cycles / a.stats.retired, cpiB = b.stats.cycles / b.stats.retired;
    return (cpiA - cpiB) * a.stats.retired / Math.max(1, a.stats.mispredicts);
  }
  test('Un salto sbagliato costa molti più cicli che sulla CPU del passo 1', () => {
    const nb = mispredCost(SimNB, CPU, 3.4), p6 = mispredCost(Sim, CPU_MODELS.p6_1999, 0.733);
    assert(nb > 24 && nb > p6 * 1.7, `pipeline lunga ${nb.toFixed(1)} cicli, passo 1 ${p6.toFixed(1)}`);
    return `~${nb.toFixed(0)} cicli persi per salto sbagliato (passo 1: ~${p6.toFixed(0)})`;
  });
  test('Trace cache: dopo un miss il decoder costruisce la traccia a 1 µop per ciclo', () => {
    const st = run('highload').stats, per = st.tcBuildCycles / Math.max(1, st.l1iMiss);
    assert(st.l1iMiss > 0 && per > 2 && per <= CPU.tcBuild + 0.01, `${per.toFixed(1)} cicli di costruzione per miss`);
    return `${st.l1iMiss} miss della trace cache, ${per.toFixed(1)} cicli a 1 µop per ciclo dopo ognuno`;
  });

  // ---- scheduler speculativo e replay
  test('Replay: le µop dipendenti da una load che manca la L1 partono comunque e rigirano', () => {
    const b = run('bench').stats, h = run('highload').stats;
    assert(h.replays > 0, 'nessun replay');
    assert(b.replays / b.issued < h.replays / h.issued / 5, `bench ${b.replays}/${b.issued}, highload ${h.replays}/${h.issued}`);
    const misses = h.l1dAcc - h.l1dHit;
    return `carico elevato: ${(100 * h.replays / h.issued).toFixed(1)}% delle emissioni sono replay (${(h.replays / Math.max(1, misses)).toFixed(1)} per miss L1D) · benchmark tutto in L1: ${(100 * b.replays / b.issued).toFixed(2)}%`;
  });
  test('ALU a doppia frequenza: due µop intere sulla stessa porta nello stesso ciclo, finché mezzo ciclo basta', () => {
    const a = run('bench', 3.4), b = run('bench', 5);
    assert(a.dpump && a.stats.dualIssue > 0, 'a 3.4 GHz nessuna doppia emissione');
    assert(!b.dpump && b.stats.dualIssue === 0, 'a 5 GHz lo stadio da mezzo ciclo non ci sta, ma la doppia frequenza è ancora attiva');
    const ns = ST.unitStageNs(CPU, 'ALU0');
    return `stadio ALU ${(ns * 1000).toFixed(0)} ps: doppia frequenza fino a ${(1 / (2 * ns)).toFixed(2)} GHz · a 3.4 GHz ${(100 * a.stats.dualIssue / a.stats.cycles).toFixed(0)}% dei cicli con 2 µop sulla stessa ALU`;
  });

  // ---- fisica e frequenza
  test('Frequenza massima dal percorso critico ≈ massimo reale (3.8 GHz; il modello a 4 GHz fu cancellato)', () => {
    const fm = ST.fmaxGHz(CPU, FP), c = ST.stages(CPU, FP)[0];
    assert(fm > 3.75 && fm < 4.1, 'fmax ' + fm.toFixed(2));
    return `percorso critico: ${c.name}, ${(c.ns * 1000).toFixed(0)} ps → ${fm.toFixed(2)} GHz`;
  });
  test('Stadi Drive: i fili troppo lunghi per un ciclo sono divisi in più stadi dal progetto', () => {
    const drive = Object.entries(FP.buses).filter(([, b]) => b.stages > 1);
    assert(drive.length > 0, 'nessun filo con stadi Drive');
    for (const [n] of drive) assert(ST.busStageNs(CPU, FP, n) * 3.8 <= 1 + 1e-9, n + ' non sta in un ciclo neppure diviso');
    const s = run('bench'), k = s.K(drive[0][0]), ko = s.Ko(drive[0][0]);
    assert(k === drive[0][1].stages && ko === 1, `${drive[0][0]}: ${k} cicli, ${ko} per stadio`);
    return drive.map(([n, b]) => `${n} ×${b.stages}`).join(' · ');
  });
  function physicsCheck(f) {
    const s = new SimNB(CPU, WL.highload, { freqGHz: f, seed: 3, visual: true, floorplan: FP });
    let bad = 0, total = 0, multi = 0;
    for (let i = 0; i < 4000; i++) {
      s.step();
      for (const p of s.packets) if (p.t0 === s.now - 1 && p.path.length === 1) {
        const n = p.path[0].replace(/^-/, ''), b = FP.buses[n];
        if (!b || b.offchip) continue;
        total++;
        if ((p.t1 - p.t0) / f + 1e-9 < ST.busStageNs(CPU, FP, n) * ST.busStages(FP, n)) bad++;
        if (p.k > 1) multi++;
      }
    }
    return { bad, total, multi };
  }
  test('A 3.4 GHz ogni stadio sta in un ciclo (anche quelli dei fili divisi)', () => {
    const r = physicsCheck(3.4);
    assert(r.total > 500 && r.bad === 0 && r.multi === 0, `${r.bad} troppo veloci, ${r.multi} multiciclo su ${r.total}`);
    return `${r.total} trasferimenti, nessuno multiciclo`;
  });
  test('A 6 GHz nessun segnale più veloce del filo e gli stadi diventano multiciclo', () => {
    const r = physicsCheck(6);
    assert(r.total > 300 && r.bad === 0 && r.multi > 0, `${r.bad} più veloci della fisica, ${r.multi} multiciclo su ${r.total}`);
    return `${r.multi} su ${r.total} trasferimenti multiciclo`;
  });
  test('Oltre il percorso critico più GHz non danno più velocità', () => {
    const a = mips(run('bench', 3.8, 20000)), b = mips(run('bench', 5, 20000)), c = mips(run('bench', 10, 20000));
    assert(b < a && c < a * 1.05, `3.8 GHz ${a.toFixed(0)}, 5 GHz ${b.toFixed(0)}, 10 GHz ${c.toFixed(0)} MIPS`);
    return `3.8 GHz ${a.toFixed(0)} · 5 GHz ${b.toFixed(0)} · 10 GHz ${c.toFixed(0)} MIPS`;
  });
  test('La RAM resta a ~95 ns (+ FSB e northbridge): a 3.4 GHz un miss costa centinaia di cicli', () => {
    const r = [];
    for (const f of [2, 3.4]) { const s = run('highload', f, 30000), L = s.stats.loadLat.RAM; r.push([L[0] / L[1], L[0] / L[1] / f]); }
    assert(Math.abs(r[0][1] - r[1][1]) / r[1][1] < 0.2 && r[1][0] > 250, JSON.stringify(r));
    return `2 GHz: ${r[0][0].toFixed(0)} cicli = ${r[0][1].toFixed(0)} ns · 3.4 GHz: ${r[1][0].toFixed(0)} cicli = ${r[1][1].toFixed(0)} ns`;
  });
  test('Prefetcher L2: alza gli hit dei programmi che leggono in sequenza, non degli altri', () => {
    const off = Object.assign({}, CPU, { l2: Object.assign({}, CPU.l2, { prefetch: 0 }) });
    const hi = (s) => s.stats.l2Hit / s.stats.l2Acc;
    const img = hi(run('image')), img0 = hi(run('image', 3.4, N, 7, off));
    const bench = hi(run('bench')), bench0 = hi(run('bench', 3.4, N, 7, off));
    assert(img > img0 + 0.03 && Math.abs(bench - bench0) < 0.02, `immagini ${img0.toFixed(2)}→${img.toFixed(2)}, benchmark ${bench0.toFixed(2)}→${bench.toFixed(2)}`);
    return `elaborazione immagini: hit L2 ${(100 * img0).toFixed(0)}% → ${(100 * img).toFixed(0)}% con il prefetcher`;
  });
  test('Potenza: ~100 W a 3.4 GHz, ~115 W a 3.8 GHz; anche in IDLE il leakage brucia decine di watt', () => {
    const p34 = run('bench').power().P, p38 = run('bench', 3.8, 20000).power().P, pi = run('idle').power().P;
    assert(p34 > 85 && p34 < 110 && p38 > 105 && p38 < 128 && pi > 25 && pi < 50, `${p34.toFixed(0)} / ${p38.toFixed(0)} / idle ${pi.toFixed(0)} W`);
    return `${p34.toFixed(0)} W a 3.4 GHz · ${p38.toFixed(0)} W a 3.8 GHz · IDLE ${pi.toFixed(0)} W`;
  });
  test('Più veloce del passo 1 in assoluto, ma molte meno istruzioni per ciclo', () => {
    const nb = run('highload'), p6 = new Sim(CPU_MODELS.p6_1999, WL.highload, { freqGHz: 1.0, seed: 7, visual: false });
    for (let i = 0; i < 30000; i++) p6.step();
    assert(mips(nb) > mips(p6) * 1.5 && ipc(nb) < ipc(p6), `NB ${ipc(nb).toFixed(2)} IPC / ${mips(nb).toFixed(0)} MIPS, P6 ${ipc(p6).toFixed(2)} / ${mips(p6).toFixed(0)}`);
    return `carico elevato: ${mips(nb).toFixed(0)} MIPS (IPC ${ipc(nb).toFixed(2)}) contro ${mips(p6).toFixed(0)} MIPS (IPC ${ipc(p6).toFixed(2)}) del passo 1 a 1 GHz`;
  });
  test('Determinismo: stesso seed → stessi risultati', () => {
    const a = new SimNB(CPU, WL.gaming, { seed: 11, visual: false }), b = new SimNB(CPU, WL.gaming, { seed: 11, visual: false });
    for (let i = 0; i < 8000; i++) { a.step(); b.step(); }
    assert(a.stats.retired === b.stats.retired && a.stats.replays === b.stats.replays, 'risultati diversi');
    return `${a.stats.retired} istruzioni in entrambe le esecuzioni`;
  });

  // ---- output
  const tb = document.getElementById('results-nb');
  let ok = 0;
  for (const r of results) {
    if (r.ok) ok++;
    const tr = tb.insertRow();
    tr.insertCell().textContent = r.name;
    const c = tr.insertCell(); c.textContent = r.ok ? 'OK' : 'FALLITO'; c.className = r.ok ? 'ok' : 'ko';
    tr.insertCell().textContent = r.d;
  }
  const suites = [['P6', window.__testResults || []], ['T1', window.__testResultsT1 || []], ['NetBurst', results]];
  const all = suites.flatMap((x) => x[1]), okAll = all.filter((r) => r.ok).length;
  const sum = document.getElementById('summary');
  sum.textContent = `${okAll}/${all.length} test superati (` + suites.map(([n, r]) => `${n}: ${r.filter((x) => x.ok).length}/${r.length}`).join(' · ') + ')';
  sum.className = okAll === all.length ? 'ok' : 'ko';
  document.title = (okAll === all.length ? 'PASS ' : 'FAIL ') + okAll + '/' + all.length;

  const t = document.getElementById('table-nb');
  t.innerHTML = '<tr><th>Carico</th><th>IPC</th><th>MIPS a 3.4 GHz</th><th>hit TC</th><th>hit L1D</th><th>hit L2</th><th>salti sbagliati</th><th>replay</th><th>potenza</th></tr>';
  for (const wl in WL) {
    const s = run(wl), st = s.stats, p = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
    t.insertAdjacentHTML('beforeend', `<tr><td>${WL[wl].name}</td><td>${ipc(s).toFixed(2)}</td><td>${mips(s).toFixed(0)}</td><td>${p(st.l1iAcc - st.l1iMiss, st.l1iAcc)}</td><td>${p(st.l1dHit, st.l1dAcc)}</td><td>${p(st.l2Hit, st.l2Acc)}</td><td>${p(st.mispredicts, st.branches)}</td><td>${p(st.replays, st.issued)}</td><td>${s.power().P.toFixed(0)} W</td></tr>`);
  }
  window.__testResultsNB = results;
})();
