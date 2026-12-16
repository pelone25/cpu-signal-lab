/* Test del motore della UltraSPARC T1 (OpenSPARC T1). I numeri di riferimento sono quelli
   della specifica pubblicata da Sun (OpenSPARC T1 Microarchitecture Specification). */
(function () {
  'use strict';
  const CPU = CPU_MODELS.t1_2005;
  const FP = DIE_FLOORPLANS.t1_2005;
  const WL = WORKLOADS;
  const ST = SignalTiming;
  const N = 30000;
  const results = [];
  const cache = {};

  function run(wl, f = 1.2, cycles = N, seed = 7) {
    const key = [wl, f, cycles, seed].join('|');
    if (cache[key]) return cache[key];
    const s = new SimT1(CPU, WL[wl], { freqGHz: f, seed, visual: false, floorplan: FP });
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
  // simulatore "vuoto" alla frequenza f: per misurare latenze senza code
  const fresh = (f = 1.2) => new SimT1(CPU, WL.bench, { freqGHz: f, seed: 1, visual: false, floorplan: FP });

  // ---- invarianti
  for (const wl in WL) {
    test(`Invarianti [${wl}]: IPC ≤ 8 core, store buffer ≤ ${CPU.sbSize}, MSHR ≤ ${CPU.l2.mshr}, conservazione delle istruzioni`, () => {
      const s = run(wl), st = s.stats;
      assert(ipc(s) <= 8, 'IPC oltre 8: ' + ipc(s));
      assert(st.maxSb <= CPU.sbSize, 'store buffer oltre capacità: ' + st.maxSb);
      assert(st.maxMshr <= CPU.l2.mshr, 'MSHR oltre capacità: ' + st.maxMshr);
      const inflight = st.issued - st.retired - st.rolled;
      assert(inflight >= 0 && inflight <= 32 * 8, `conservazione: emesse ${st.issued}, ritirate ${st.retired}, annullate ${st.rolled}`);
      const thr = st.threadIssues.reduce((a, b) => a + b, 0);
      assert(thr === st.issued, 'emissioni per thread ≠ totale');
      assert(st.slots === st.cycles * 8, 'ogni core ha uno slot di emissione per ciclo');
      return `IPC ${ipc(s).toFixed(2)} su 8, annullate (rollback) ${st.rolled}, store buffer max ${st.maxSb}, MSHR max ${st.maxMshr}`;
    });
  }

  test('Ogni thread hardware attivo riceve la sua parte di slot (selezione "meno recente")', () => {
    const s = run('bench'), ti = s.stats.threadIssues;
    const mn = Math.min(...ti), mx = Math.max(...ti);
    assert(mn > 0.6 * mx, `squilibrio fra i thread: min ${mn}, max ${mx}`);
    return `emissioni per thread: min ${mn}, max ${mx} (32 thread)`;
  });

  // ---- latenze della specifica
  test('Miss della L1D che colpisce la L2, a vuoto: ~23 cicli (specifica: 23)', () => {
    const s = fresh(), c = CPU, kp = s.kPipe;
    const arr = s.pcx(0, 100, 0, 'miss', '');
    const out = s.l2Access(0, arr, false, true);       // write=true forza il percorso di hit
    const back = s.cpx(0, out, 0, 'fill', '');
    const lat = back + c.coreMissFill * kp - 100 + c.coreMissReq * kp;
    assert(lat >= 22 && lat <= 24, 'latenza ' + lat);
    return `${lat} cicli a 1.2 GHz`;
  });
  test('Miss della L1I che colpisce la L2, a vuoto: ~22 cicli (specifica: 22)', () => {
    const s = fresh(), c = CPU, kp = s.kPipe;
    const arr = s.pcx(0, 100, 1, 'miss', '');
    const hitWas = s.w.pL2Hit; s.w.pL2Hit = 1;
    const out = s.l2Access(1, arr, true, false);
    s.w.pL2Hit = hitWas;
    const back = s.cpx(1, out, 0, 'fill', '', 2);
    const lat = back + c.coreImissFill * kp - 100 + c.coreImissReq * kp;
    assert(lat >= 21 && lat <= 23, 'latenza ' + lat);
    return `${lat} cicli a 1.2 GHz`;
  });
  test('Latenza delle operazioni della FPU condivisa: FADD 4, FMUL 7, FDIV 32 cicli (+ viaggio sulla crossbar)', () => {
    const out = [];
    for (const op of ['fpadd', 'fpmul', 'fpdiv']) {
      const s = fresh(), core = s.cores[0], th = s.threads[0];
      const t0 = s.now;
      let got = null;
      s.ci = { iss: 0, pcx: 0, cpx: 0, miss: 0, fpu: 0 };
      s.ready = (t, at) => { if (t === th) got = at; };
      s.lsuReq(core, { kind: 'fp', fop: op, t: t0, t0, th });
      s.lsuStep(core);
      assert(got !== null, 'risultato non arrivato');
      const xbar = got - t0 - CPU.fpLat[op];
      assert(xbar >= 4 && xbar <= 12, `${op}: ${got - t0} cicli totali, crossbar ${xbar}`);
      out.push(`${op.toUpperCase()} ${CPU.fpLat[op]} + ${xbar} crossbar`);
    }
    return out.join(' · ');
  });
  test('Miss della L2 verso la DDR2: la latenza è costante in nanosecondi', () => {
    const r = [];
    for (const f of [0.6, 1.2]) {
      const s = run('highload', f, 20000), ns = s.stats.ramLat[0] / s.stats.ramLat[1] / f;
      r.push(ns);
    }
    assert(Math.abs(r[0] - r[1]) / r[1] < 0.25, `${r[0].toFixed(0)} ns contro ${r[1].toFixed(0)} ns`);
    return `0.6 GHz: ${r[0].toFixed(0)} ns · 1.2 GHz: ${r[1].toFixed(0)} ns`;
  });

  // ---- crossbar
  test('Crossbar: al più un pacchetto per ciclo per destinazione, sia sulla PCX sia sulla CPX', () => {
    let tot = 0;
    for (const wl of ['bench', 'highload', 'numeric']) {
      const st = run(wl).stats;
      assert(st.maxPcxPerDest <= 1 && st.maxCpxPerDest <= 1, `${wl}: PCX ${st.maxPcxPerDest}, CPX ${st.maxCpxPerDest}`);
      tot += st.pcxPk + st.cpxPk;
    }
    return `${tot} pacchetti controllati`;
  });
  test('Ampiezze dei bus prese dall\'RTL: PCX 124 bit, CPX 145 bit, dati L2 156 bit, J-Bus 128 bit', () => {
    const w = (n) => FP.buses[n].bits;
    assert(w('pcx_c0') === 124 && w('cpx_c0') === 145 && w('scd_b0') === 156 && w('jbus') === 128, 'ampiezze diverse dall\'RTL');
    return 'pcx 124 · cpx 145 · scdata 156 · jbus 128';
  });

  // ---- fisica e frequenza
  test('Frequenza massima dal percorso critico ≈ massimo reale (1.2 GHz in produzione, 1.4 GHz il più veloce)', () => {
    const fm = ST.fmaxGHz(CPU, FP), c = ST.stages(CPU, FP)[0];
    assert(fm > 1.3 && fm < 1.6, 'fmax ' + fm.toFixed(2));
    return `percorso critico: ${c.name}, ${(c.ns * 1000).toFixed(0)} ps → ${fm.toFixed(2)} GHz`;
  });
  function physicsCheck(f) {
    const s = new SimT1(CPU, WL.highload, { freqGHz: f, seed: 3, visual: true, floorplan: FP });
    let bad = 0, total = 0, multi = 0;
    for (let i = 0; i < 3000; i++) {
      s.step();
      for (const p of s.packets) if (p.t0 === s.now - 1 && p.path.length === 1 && FP.buses[p.path[0].replace(/^-/, '')] && !FP.buses[p.path[0].replace(/^-/, '')].offchip) {
        total++;
        if ((p.t1 - p.t0) / f + 1e-9 < ST.busStageNs(CPU, FP, p.path[0])) bad++;
        if (p.k > 1) multi++;
      }
    }
    return { bad, total, multi };
  }
  test('A 1.2 GHz ogni segnale sul die arriva entro il ciclo', () => {
    const r = physicsCheck(1.2);
    assert(r.total > 300 && r.bad === 0 && r.multi === 0, `${r.bad} troppo veloci, ${r.multi} multiciclo su ${r.total}`);
    return `${r.total} trasferimenti, tutti in 1 ciclo`;
  });
  test('A 5 GHz nessun segnale arriva "per magia" e i fili lunghi diventano multiciclo', () => {
    const r = physicsCheck(5);
    assert(r.total > 300 && r.bad === 0 && r.multi > 0, `${r.bad} più veloci della fisica, ${r.multi} multiciclo su ${r.total}`);
    return `${r.multi} su ${r.total} trasferimenti multiciclo, 0 più veloci del filo`;
  });
  test('Fino al percorso critico il benchmark scala con i GHz; oltre, più GHz non danno più MIPS', () => {
    const m = (f) => ipc(run('bench', f, 20000)) * f * 1000;
    const a = m(0.6), b = m(1.4), c = m(5), d = m(10);
    assert(b > a * 1.9, `0.6→1.4 GHz: ${a.toFixed(0)} → ${b.toFixed(0)} MIPS`);
    assert(c < b * 1.12 && d < b * 1.12, `oltre fmax: ${c.toFixed(0)} e ${d.toFixed(0)} MIPS contro ${b.toFixed(0)}`);
    return `0.6 GHz ${a.toFixed(0)} · 1.4 GHz ${b.toFixed(0)} · 5 GHz ${c.toFixed(0)} · 10 GHz ${d.toFixed(0)} MIPS`;
  });

  // ---- comportamento dei carichi
  test('Molti thread nascondono la memoria: il benchmark tiene quasi pieni gli 8 core', () => {
    const v = ipc(run('bench'));
    assert(v > 6, 'IPC ' + v.toFixed(2));
    return `IPC ${v.toFixed(2)} su 8`;
  });
  test('Simulazione numerica: l\'unica FPU del chip è il collo di bottiglia', () => {
    const s = run('numeric'), st = s.stats;
    assert(st.slotFpu > st.slotIssue, `slot in attesa della FPU ${st.slotFpu} vs emissioni ${st.slotIssue}`);
    assert(ipc(s) < ipc(run('highload')) * 0.6, 'numeric non più lento del carico intero');
    return `IPC ${ipc(s).toFixed(2)} · ${(100 * st.slotFpu / st.slots).toFixed(0)}% degli slot aspetta la FPU`;
  });
  test('Gaming (1-2 thread) sfrutta pochissimo il chip rispetto al benchmark', () => {
    const g = ipc(run('gaming')), b = ipc(run('bench'));
    assert(g < b / 4, `gaming ${g.toFixed(2)}, bench ${b.toFixed(2)}`);
    assert(run('gaming').stats.pio > 0, 'nessun comando verso il J-Bus');
    return `IPC gaming ${g.toFixed(2)} contro ${b.toFixed(2)}`;
  });
  test('IDLE: gli slot restano per lo più vuoti', () => {
    const st = run('idle').stats;
    assert(st.slotIdle / st.slots > 0.5, 'slot vuoti ' + (st.slotIdle / st.slots).toFixed(2));
    return `${(100 * st.slotIdle / st.slots).toFixed(0)}% degli slot vuoti`;
  });
  test('Determinismo: stesso seed → stessi risultati', () => {
    const a = new SimT1(CPU, WL.image, { seed: 11, visual: false, floorplan: FP }), b = new SimT1(CPU, WL.image, { seed: 11, visual: false, floorplan: FP });
    for (let i = 0; i < 5000; i++) { a.step(); b.step(); }
    assert(a.stats.retired === b.stats.retired && a.stats.rolled === b.stats.rolled, 'risultati diversi');
    return `${a.stats.retired} istruzioni in entrambe le esecuzioni`;
  });
  test('Potenza plausibile a 1.2 GHz: pieno carico ~60-80 W (dato Sun: 72 W), IDLE molto meno', () => {
    const p = run('bench').power().P, q = run('idle').power().P;
    assert(p > 50 && p < 90 && q < p * 0.6, `${p.toFixed(0)} W pieno, ${q.toFixed(0)} W idle`);
    return `${p.toFixed(0)} W a pieno carico, ${q.toFixed(0)} W in IDLE`;
  });

  // ---- output
  const tb = document.getElementById('results-t1');
  let ok = 0;
  for (const r of results) {
    if (r.ok) ok++;
    const tr = tb.insertRow();
    tr.insertCell().textContent = r.name;
    const c = tr.insertCell(); c.textContent = r.ok ? 'OK' : 'FALLITO'; c.className = r.ok ? 'ok' : 'ko';
    tr.insertCell().textContent = r.d;
  }
  const all = (window.__testResults || []).concat(results), okAll = all.filter((r) => r.ok).length;
  const sum = document.getElementById('summary');
  sum.textContent = `${okAll}/${all.length} test superati (P6: ${okAll - ok}/${all.length - results.length} · T1: ${ok}/${results.length})`;
  sum.className = okAll === all.length ? 'ok' : 'ko';
  document.title = (okAll === all.length ? 'PASS ' : 'FAIL ') + okAll + '/' + all.length;

  const t = document.getElementById('table-t1');
  t.innerHTML = '<tr><th>Carico</th><th>IPC (su 8)</th><th>MIPS</th><th>emissione</th><th>memoria</th><th>FPU</th><th>vuoti</th><th>hit L2</th><th>pacchetti crossbar/ciclo</th></tr>';
  for (const wl in WL) {
    const s = run(wl), st = s.stats, p = (a, b) => (b ? (100 * a / b).toFixed(0) + '%' : '—');
    t.insertAdjacentHTML('beforeend', `<tr><td>${WL[wl].name}</td><td>${ipc(s).toFixed(2)}</td><td>${(ipc(s) * 1200).toFixed(0)}</td><td>${p(st.slotIssue, st.slots)}</td><td>${p(st.slotMem, st.slots)}</td><td>${p(st.slotFpu, st.slots)}</td><td>${p(st.slotIdle, st.slots)}</td><td>${p(st.l2Hit, st.l2Acc)}</td><td>${((st.pcxPk + st.cpxPk) / st.cycles).toFixed(2)}</td></tr>`);
  }
  window.__testResultsT1 = results;
})();
