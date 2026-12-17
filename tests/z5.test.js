/* Test del motore del Ryzen 9 9950X3D2 (Zen 5, passo 5). I numeri di riferimento sono quelli pubblicati
   da AMD (Hot Chips 2024, Software Optimization Guide famiglia 1Ah, specifiche del prodotto) e dalle
   misure indipendenti (latenze delle cache, banda DDR5). */
(function () {
  'use strict';
  const CPU = CPU_MODELS.z5_2026, FP = DIE_FLOORPLANS.z5_2026, WL = WORKLOADS, ST = SignalTiming;
  const N = 12000;
  const results = [], cache = {};

  function run(wl, f = 5.6, cycles = N, seed = 7, cpu = CPU, threads) {
    const key = [wl, f, cycles, seed, cpu.id + (cpu.l3.mbStacked), threads].join('|');
    if (cache[key]) return cache[key];
    let w = WL[wl];
    if (threads) w = Object.assign({}, w, { z5: Object.assign({}, w.z5, { threads }) });
    const s = new SimZ5(cpu, w, { freqGHz: f, seed, visual: false, floorplan: FP });
    for (let i = 0; i < cycles; i++) s.step();
    return (cache[key] = s);
  }
  const ipc = (s) => s.stats.retired / s.stats.cycles;
  const lat = (s, i) => s.stats.loadLat[i][0] / Math.max(1, s.stats.loadLat[i][1]);
  function test(name, fn) {
    try { const d = fn(); results.push({ name, ok: true, d: d || '' }); }
    catch (e) { results.push({ name, ok: false, d: e.message }); }
  }
  function assert(c, msg) { if (!c) throw new Error(msg); }

  // ---- invarianti
  for (const wl in WL) {
    test(`Invarianti [${wl}]: ≤ 8 µop inviate e ritirate per core per ciclo, ROB ≤ ${CPU.robSize}, miss L1D in corso ≤ ${CPU.l1d.mshr}`, () => {
      const s = run(wl), st = s.stats;
      assert(st.maxDispPerCore <= CPU.dispatchWidth, 'dispatch oltre 8: ' + st.maxDispPerCore);
      assert(st.maxRetPerCore <= CPU.retireWidth, 'ritiro oltre 8: ' + st.maxRetPerCore);
      assert(st.maxRob <= CPU.robSize, 'ROB oltre capacità: ' + st.maxRob);
      assert(st.maxMshr <= CPU.l1d.mshr, 'miss buffer oltre capacità: ' + st.maxMshr);
      const inflight = st.dispatched - st.retired;
      assert(inflight >= 0 && inflight <= 32 * CPU.robSize, `conservazione: inviate ${st.dispatched}, ritirate ${st.retired}`);
      assert(st.threadRetired.reduce((a, b) => a + b, 0) === st.retired, 'ritiri per thread ≠ totale');
      assert(st.slots === st.cycles * 16 * 8, 'ogni core ha 8 slot di dispatch per ciclo');
      const acc = st.slotRet + st.slotBad + st.slotFe + st.slotMem + st.slotCore + st.slotIdle + st.slotMulti;
      assert(acc === st.slots, `slot contati ${acc} su ${st.slots}`);
      assert(st.slotRet === st.dispatched, 'gli slot "ritirati" sono le µop inviate (il percorso sbagliato non è simulato)');
      return `IPC ${ipc(s).toFixed(1)} su 128 · ${(ipc(s) / 16).toFixed(2)} per core`;
    });
  }
  test('Il calendario delle porte non supera mai le unità: 6 ALU, 4 load, 2 store, 4 AGU, 2+2 FPU per ciclo', () => {
    const s = new SimZ5(CPU, WL.bench, { seed: 3, visual: false, floorplan: FP });
    let worst = 0;
    for (let i = 0; i < 3000; i++) {
      s.step();
      for (const core of s.cores) for (let p = 0; p < 8; p++) {
        const v = core.cal[p * 8192 + ((s.now + 5) & 8191)];
        if (v > s.caps[p]) worst = Math.max(worst, v - s.caps[p]);
      }
    }
    assert(worst === 0, 'porta sovraprenotata di ' + worst);
    return 'nessuna porta oltre capacità in 3000 cicli × 16 core';
  });

  // ---- latenze
  test('Latenze di una load: L1D 4 cicli, L2 14, L3 ~50 (+4 dalla cache 3D) (dati AMD)', () => {
    const s = run('highload');
    const l1 = lat(s, 0), l2 = lat(s, 1), l3 = lat(s, 2);
    assert(Math.abs(l1 - 4) < 0.01 && Math.abs(l2 - 14) < 0.01, `L1 ${l1}, L2 ${l2}`);
    assert(l3 >= 50 && l3 <= 58, 'L3 ' + l3.toFixed(1));
    return `L1D ${l1.toFixed(0)} · L2 ${l2.toFixed(0)} · L3 ${l3.toFixed(1)} cicli`;
  });
  test('Miss di L3 verso la DDR5 a vuoto: ~75-85 ns (misure pubblicate sui Ryzen 9000)', () => {
    const s = run('highload', 5.6, N, 7, CPU, 1), ns = lat(s, 3) / 5.6;
    assert(s.stats.loadLat[3][1] > 0 && ns > 70 && ns < 90, 'latenza ' + ns.toFixed(0) + ' ns');
    return `${ns.toFixed(0)} ns = ${lat(s, 3).toFixed(0)} cicli a 5.6 GHz`;
  });
  test('La latenza della RAM è in nanosecondi: in cicli cresce con il clock', () => {
    const a = run('highload', 3, N, 7, CPU, 1), b = run('highload', 5.6, N, 7, CPU, 1);
    const ca = lat(a, 3), cb = lat(b, 3);
    assert(cb > ca * 1.5, `${ca.toFixed(0)} cicli a 3 GHz, ${cb.toFixed(0)} a 5.6`);
    return `${ca.toFixed(0)} cicli a 3 GHz (${(ca / 3).toFixed(0)} ns) → ${cb.toFixed(0)} a 5.6 GHz (${(cb / 5.6).toFixed(0)} ns): la parte DRAM resta ~${CPU.mem.latencyNs} ns, la L3 costa ~50 cicli a ogni clock`;
  });
  test('Salto predetto male: il front-end riparte ≥ 13 cicli dopo la scoperta', () => {
    const st = run('highload').stats, p = st.mpPenalty[0] / st.mpPenalty[1];
    assert(st.mispredicts > 0 && p >= 13, 'penalità ' + p);
    return `${st.mispredicts} salti sbagliati, ${p.toFixed(0)} cicli di redirect ciascuno, ${(100 * st.slotBad / st.slots).toFixed(0)}% degli slot persi`;
  });

  // ---- tempo fisico
  test('Percorso critico: lo scheduler (~174 ps) → fmax ~5.7 GHz, sopra i 5.6 GHz di boost reali', () => {
    const stg = ST.stages(CPU, FP), f = ST.fmaxGHz(CPU, FP);
    assert(f > 5.6 && f < 5.9, 'fmax ' + f.toFixed(2));
    assert(stg[0].wire === 0, 'il percorso critico dovrebbe essere logica, non un filo: ' + stg[0].name);
    return `${stg[0].name}: ${(stg[0].ns * 1000).toFixed(0)} ps → ${f.toFixed(2)} GHz`;
  });
  test('I fili lunghi dentro un die hanno stadi di pipeline in più (budget ~170 ps)', () => {
    const b = FP.buses.ccd0_gmi, fix = (CPU.timing.busLogicFO4 + CPU.timing.latchFO4) * CPU.timing.fo4Ns;
    assert(b.stages >= 2, 'L3 → GMI senza stadi in più');
    for (const n in FP.buses) if (!FP.buses[n].offchip) assert(ST.busStageNs(CPU, FP, n) <= 0.175, n + ' non sta in uno stadio');
    return `L3 → PHY GMI: ${(ST.polyLen(b.pts) / 1000).toFixed(1)} mm in ${b.stages} stadi da ${(ST.busStageNs(CPU, FP, 'ccd0_gmi') * 1000).toFixed(0)} ps (logica + registro ${(fix * 1000).toFixed(0)} ps)`;
  });
  test('Oltre il limite fisico più GHz non danno più µop al secondo', () => {
    const a = run('bench', 5.6), b = run('bench', 7), c = run('bench', 10);
    const ra = ipc(a) * 5.6, rb = ipc(b) * 7, rc = ipc(c) * 10;
    assert(rb <= ra * 1.02 && rc <= ra * 1.02, `${ra.toFixed(0)} / ${rb.toFixed(0)} / ${rc.toFixed(0)} G µop/s`);
    assert(b.stats.slotMulti > 0, 'a 7 GHz dovrebbero esserci stadi multiciclo');
    return `5.6 GHz: ${ra.toFixed(0)} · 7 GHz: ${rb.toFixed(0)} · 10 GHz: ${rc.toFixed(0)} miliardi di µop/s`;
  });
  test('La propagazione non dipende dal clock (~70 ps/mm a 4 nm)', () => {
    assert(ST.speed(CPU) === 0.00007, 'velocità ' + ST.speed(CPU));
    const ns = ST.wireNs(FP, 'ccd0_gmi', ST.speed(CPU));
    return `L3 → PHY GMI: ${(ns * 1000).toFixed(0)} ps a qualsiasi frequenza`;
  });

  // ---- architettura
  test('SMT: 2 thread per core aiutano quando il core aspetta, non quando la RAM è satura', () => {
    const one = run('highload', 5.6, N, 7, CPU, 16), two = run('highload'), i1 = run('image', 5.6, N, 7, CPU, 16), i2 = run('image');
    assert(ipc(two) > ipc(one) * 1.1, `${ipc(one).toFixed(1)} con 16 thread, ${ipc(two).toFixed(1)} con 32`);
    assert(ipc(i2) < ipc(i1) * 1.1, 'con la banda satura SMT non dovrebbe aiutare');
    return `carico elevato: 16 thread ${ipc(one).toFixed(1)} µop/ciclo → 32 thread ${ipc(two).toFixed(1)} (+${(100 * (ipc(two) / ipc(one) - 1)).toFixed(0)}%) · immagini, banda satura: ${ipc(i1).toFixed(1)} → ${ipc(i2).toFixed(1)}`;
  });
  test('Gaming: 8 thread sul CCD 0, il CCD 1 dorme', () => {
    const s = run('gaming');
    const ccd1 = s.cores.slice(8).every((c) => c.thr.every((t) => t.st === 'off'));
    const r = s.stats.threadRetired, c0 = r.slice(0, 16).reduce((a, b) => a + b, 0), c1 = r.slice(16).reduce((a, b) => a + b, 0);
    assert(ccd1 && c1 === 0 && c0 > 0, 'thread sul CCD 1');
    return `${(c0 / s.stats.cycles).toFixed(1)} µop/ciclo tutte sul CCD 0`;
  });
  test('Cache 3D: con 96 MB di L3 il gioco manca la L3 molto meno che con 32 MB', () => {
    const no3d = Object.assign({}, CPU, { l3: Object.assign({}, CPU.l3, { mbStacked: 0 }) });
    const a = run('gaming'), b = run('gaming', 5.6, N, 7, no3d);
    const ha = a.stats.l3Hit / a.stats.l3Acc, hb = b.stats.l3Hit / b.stats.l3Acc;
    assert(ha > hb + 0.05, `hit L3 ${(100 * ha).toFixed(0)}% contro ${(100 * hb).toFixed(0)}%`);
    assert(ipc(a) >= ipc(b), 'la cache 3D non dovrebbe peggiorare');
    return `hit L3 ${(100 * ha).toFixed(0)}% (96 MB) contro ${(100 * hb).toFixed(0)}% (32 MB) · RAM ${a.stats.ramAcc} contro ${b.stats.ramAcc} accessi · µop/ciclo ${ipc(a).toFixed(1)} contro ${ipc(b).toFixed(1)}`;
  });
  test('Elaborazione immagini: limitata dalla banda DDR5 (89.6 GB/s teorici, ~79 utilizzabili)', () => {
    const s = run('image'), bw = s.ramGBs(), st = s.stats;
    assert(bw > 60 && bw <= 89.6 * CPU.mem.efficiency + 0.5, 'banda ' + bw.toFixed(1));
    assert(st.slotMem / st.slots > 0.4, 'slot fermi sulla memoria ' + (st.slotMem / st.slots).toFixed(2));
    const u = st.umcBusy.map((x) => x / st.cycles);
    assert(u.every((x) => x <= 1.0001), 'canale oltre il 100%');
    return `${bw.toFixed(1)} GB/s · canali occupati ${u.map((x) => (100 * x).toFixed(0) + '%').join(' / ')} · ${(100 * st.slotMem / st.slots).toFixed(0)}% degli slot aspetta la memoria`;
  });
  test('Benchmark: il core largo lavora quasi a pieno ritmo', () => {
    const s = run('bench'), st = s.stats;
    assert(st.slotRet / st.slots > 0.6, 'slot utili ' + (st.slotRet / st.slots).toFixed(2));
    return `${(ipc(s) / 16).toFixed(1)} µop per ciclo per core su 8 · ${(ipc(s) * 5.6).toFixed(0)} miliardi di µop/s`;
  });
  test('IDLE: i core dormono quasi sempre', () => {
    const st = run('idle').stats;
    assert(st.slotIdle / st.slots > 0.8, 'slot vuoti ' + (st.slotIdle / st.slots).toFixed(2));
    return `${(100 * st.slotIdle / st.slots).toFixed(0)}% degli slot vuoti · ${st.irqs} interrupt`;
  });
  test('Gaming: comandi verso la scheda video su PCIe; DMA dall\'SSD in RAM', () => {
    const g = run('gaming').stats, h = run('image', 5.6, 40000).stats;
    assert(g.gpuCmds > 0, 'nessun comando GPU');
    assert(h.nvme > 0, 'nessun DMA dall\'SSD');
    return `${g.gpuCmds} comandi alla GPU nel gioco · ${h.nvme} DMA dall'SSD in 40 000 cicli di elaborazione immagini`;
  });
  test('Determinismo: stesso seed → stessi risultati', () => {
    const a = new SimZ5(CPU, WL.image, { seed: 11, visual: false, floorplan: FP }), b = new SimZ5(CPU, WL.image, { seed: 11, visual: false, floorplan: FP });
    for (let i = 0; i < 3000; i++) { a.step(); b.step(); }
    assert(a.stats.retired === b.stats.retired && a.stats.ramAcc === b.stats.ramAcc, 'risultati diversi');
    return `${a.stats.retired} µop in entrambe le esecuzioni`;
  });
  test('Potenza a 5.6 GHz: pieno carico ~230-280 W (PPT 270 W), IDLE ~30 W; sotto Tj max 95 °C', () => {
    const p = run('bench').power(), q = run('idle').power();
    assert(p.P > 220 && p.P < 290 && q.P < 50, `${p.P.toFixed(0)} W pieno, ${q.P.toFixed(0)} W idle`);
    assert(p.T <= CPU.tjMax + 1, 'temperatura ' + p.T.toFixed(0));
    return `${p.P.toFixed(0)} W a pieno carico (${p.T.toFixed(0)} °C), ${q.P.toFixed(0)} W in IDLE`;
  });
  test('Tempo reale: l\'occupazione dei fili viene misurata', () => {
    const s = new SimZ5(CPU, WL.image, { seed: 5, visual: false, floorplan: FP });
    s.use = {};
    for (let i = 0; i < 3000; i++) s.step();
    const k = Object.keys(s.use);
    assert(k.includes('ddr0') || k.includes('ddr1'), 'nessun uso dei canali DDR5: ' + k.slice(0, 5).join(','));
    return `${k.length} fili usati in 3000 cicli`;
  });

  // ---- output
  const tb = document.getElementById('results-z5');
  for (const r of results) {
    const tr = tb.insertRow();
    tr.insertCell().textContent = r.name;
    const c = tr.insertCell(); c.textContent = r.ok ? 'OK' : 'FALLITO'; c.className = r.ok ? 'ok' : 'ko';
    tr.insertCell().textContent = r.d;
  }
  const suites = [['P6', window.__testResults || []], ['T1', window.__testResultsT1 || []], ['NetBurst', window.__testResultsNB || []], ['T2', window.__testResultsT2 || []], ['Zen 5', results]];
  const all = suites.flatMap((x) => x[1]), okAll = all.filter((r) => r.ok).length;
  const sum = document.getElementById('summary');
  sum.textContent = `${okAll}/${all.length} test superati (` + suites.map(([n, r]) => `${n}: ${r.filter((x) => x.ok).length}/${r.length}`).join(' · ') + ')';
  sum.className = okAll === all.length ? 'ok' : 'ko';
  document.title = (okAll === all.length ? 'PASS ' : 'FAIL ') + okAll + '/' + all.length;

  const t = document.getElementById('table-z5');
  t.innerHTML = '<tr><th>Carico</th><th>µop/ciclo (su 128)</th><th>per core</th><th>ritirate</th><th>salti sbagliati</th><th>front-end</th><th>memoria</th><th>core</th><th>vuoti</th><th>hit L3</th><th>RAM GB/s</th><th>potenza</th></tr>';
  for (const wl in WL) {
    const s = run(wl), st = s.stats, p = (a, b) => (b ? (100 * a / b).toFixed(0) + '%' : '—');
    t.insertAdjacentHTML('beforeend', `<tr><td>${WL[wl].name}</td><td>${ipc(s).toFixed(1)}</td><td>${(ipc(s) / 16).toFixed(2)}</td><td>${p(st.slotRet, st.slots)}</td><td>${p(st.slotBad, st.slots)}</td><td>${p(st.slotFe, st.slots)}</td><td>${p(st.slotMem, st.slots)}</td><td>${p(st.slotCore, st.slots)}</td><td>${p(st.slotIdle, st.slots)}</td><td>${p(st.l3Hit, st.l3Acc)}</td><td>${s.ramGBs().toFixed(1)}</td><td>${s.power().P.toFixed(0)} W</td></tr>`);
  }
  window.__testResultsZ5 = results;
})();
