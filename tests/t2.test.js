/* Test del motore dell'UltraSPARC T2 (OpenSPARC T2). I numeri di riferimento sono quelli delle
   specifiche pubblicate da Sun (OpenSPARC T2 Core / SoC Microarchitecture Specification). */
(function () {
  'use strict';
  const CPU = CPU_MODELS.t2_2007, FP = DIE_FLOORPLANS.t2_2007, WL = WORKLOADS, ST = SignalTiming;
  const N = 24000;
  const results = [], cache = {};

  function run(wl, f = 1.4, cycles = N, seed = 7) {
    const key = [wl, f, cycles, seed].join('|');
    if (cache[key]) return cache[key];
    const s = new SimT2(CPU, WL[wl], { freqGHz: f, seed, visual: false, floorplan: FP });
    for (let i = 0; i < cycles; i++) s.step();
    return (cache[key] = s);
  }
  function runT1(wl) {
    const s = new SimT1(CPU_MODELS.t1_2005, WL[wl], { freqGHz: 1.4, seed: 7, visual: false, floorplan: DIE_FLOORPLANS.t1_2005 });
    for (let i = 0; i < N; i++) s.step();
    return s;
  }
  const ipc = (s) => s.stats.retired / s.stats.cycles;
  function test(name, fn) {
    try { const d = fn(); results.push({ name, ok: true, d: d || '' }); }
    catch (e) { results.push({ name, ok: false, d: e.message }); }
  }
  function assert(c, msg) { if (!c) throw new Error(msg); }
  const fresh = (f = 1.4) => new SimT2(CPU, WL.bench, { freqGHz: f, seed: 1, visual: false, floorplan: FP });

  // ---- invarianti
  for (const wl in WL) {
    test(`Invarianti [${wl}]: ≤ 2 istruzioni per core per ciclo, ≤ 1 LSU e ≤ 1 FGU per core, store buffer ≤ ${CPU.sbSize}, miss buffer ≤ ${CPU.l2.mshr}`, () => {
      const s = run(wl), st = s.stats;
      assert(ipc(s) <= 16, 'IPC oltre 16: ' + ipc(s));
      assert(st.maxIssuePerCore <= 2, 'più di 2 istruzioni in un core: ' + st.maxIssuePerCore);
      assert(st.maxLsuPerCycle <= 1 && st.maxFguPerCycle <= 1, `LSU ${st.maxLsuPerCycle}, FGU ${st.maxFguPerCycle} nello stesso ciclo`);
      assert(st.maxSb <= CPU.sbSize, 'store buffer oltre capacità: ' + st.maxSb);
      assert(st.maxMshr <= CPU.l2.mshr, 'miss buffer oltre capacità: ' + st.maxMshr);
      const inflight = st.issued - st.retired - st.rolled;
      assert(inflight >= 0 && inflight <= 64 * 8, `conservazione: emesse ${st.issued}, ritirate ${st.retired}, annullate ${st.rolled}`);
      assert(st.threadIssues.reduce((a, b) => a + b, 0) === st.issued, 'emissioni per thread ≠ totale');
      assert(st.slots === st.cycles * 16, 'ogni core ha 2 slot (uno per gruppo) per ciclo');
      const acc = st.slotIssue + st.slotHazard + st.slotMulti + st.slotMem + st.slotFgu + st.slotOther + st.slotIdle;
      assert(acc === st.slots, `slot contati ${acc} su ${st.slots}`);
      return `IPC ${ipc(s).toFixed(2)} su 16 · 2 istruzioni nello stesso core nel ${(100 * st.dual / st.cycles / 8).toFixed(0)}% dei cicli`;
    });
  }
  test('Ogni thread attivo riceve la sua parte (Pick "meno recente" in ciascun gruppo)', () => {
    const ti = run('bench').stats.threadIssues, mn = Math.min(...ti), mx = Math.max(...ti);
    assert(mn > 0.6 * mx, `squilibrio: min ${mn}, max ${mx}`);
    return `emissioni per thread: min ${mn}, max ${mx} (64 thread)`;
  });

  // ---- latenze delle specifiche
  test('Miss della L1D che colpisce la L2, a vuoto: 26 cicli (SoC spec §1.3.3: 26)', () => {
    const s = fresh(), c = CPU, kp = s.kPipe;
    const arr = s.pcx(0, 100, 0, 'miss', '');
    const out = s.l2Access(0, arr, false, true);
    const back = s.cpx(0, out, 0, 'fill', '');
    const lat = back + c.coreMissFill * kp - 100 + c.coreMissReq * kp;
    assert(lat >= 25 && lat <= 27, 'latenza ' + lat);
    return `${lat} cicli a 1.4 GHz (PQ PA PX1 PX2 · C1–C8 · CQ CA CX1 CX2 · CX3 E M B W)`;
  });
  test('Miss della L1I che colpisce la L2, a vuoto: 24 cicli (specifica: 24)', () => {
    const s = fresh(), c = CPU, kp = s.kPipe;
    const arr = s.pcx(0, 100, 1, 'miss', '');
    s.w.pL2Hit = 1;
    const out = s.l2Access(1, arr, true, false);
    const back = s.cpx(1, out, 0, 'fill', '', 2);
    const lat = back + c.coreImissFill * kp - 100 + c.coreImissReq * kp;
    assert(lat >= 23 && lat <= 25, 'latenza ' + lat);
    return `${lat} cicli a 1.4 GHz`;
  });
  test('Salto preso: il suo thread perde 4 cicli (Core spec: "four cycle mispredict penalty")', () => {
    const s = fresh(), core = s.cores[0], th = core.thr[0];
    s.rand = () => 0; s.ci = { iss: 0, pcx: 0, cpx: 0, miss: 0, fgu: 0, lsu: 0 };
    s.w.pL1iMiss = 0;
    s.doIssue(core, th, 0, 'branch');
    const lost = th.readyAt - s.now - 1;
    assert(lost === 4, 'cicli persi ' + lost);
    return `prossima istruzione del thread ${th.readyAt - s.now} cicli dopo (1 + 4)`;
  });
  test('FGU del core: somme/moltiplicazioni FP e VIS 6 cicli, MULX 5, FDIV 33 (Core spec tab. 7-3)', () => {
    const out = [];
    for (const [op, want] of [['fpadd', 6], ['fpmul', 6], ['vis', 6], ['mul', 5], ['fpdiv', 33]]) {
      const s = fresh(), core = s.cores[0];
      s.rand = () => 0.99; s.ci = { iss: 0, pcx: 0, cpx: 0, miss: 0, fgu: 0, lsu: 0 }; s.w.pL1iMiss = 0;
      s.doIssue(core, core.thr[0], 0, op);
      const e = core.fguPipe[core.fguPipe.length - 1], lat = e.t1 - e.t0;
      assert(lat === want, `${op}: ${lat} cicli invece di ${want}`);
      out.push(`${op.toUpperCase()} ${lat}`);
    }
    return out.join(' · ');
  });
  test('Load con hit speculato: il dipendente parte 2 cicli dopo; il miss si scopre in B (4 cicli dopo Pick)', () => {
    assert(CPU.loadUse === 2 && CPU.missAt === 4 && CPU.pipeline.join('') === 'FCPDEMBW', 'parametri diversi dalla specifica');
    const s = run('highload'), st = s.stats;
    assert(st.rolled > 0, 'nessuna istruzione annullata dopo un miss');
    return `pipeline ${CPU.pipeline.join(' ')} · annullate ${(100 * st.rolled / st.issued).toFixed(1)}% delle istruzioni (carico elevato)`;
  });
  test('Lettura dalla RAM FB-DIMM: tempo costante in nanosecondi', () => {
    const r = [0.7, 1.4].map((f) => { const s = run('image', f, 16000); return s.stats.ramLat[0] / s.stats.ramLat[1] / f; });
    assert(Math.abs(r[0] - r[1]) / r[1] < 0.25, `${r[0].toFixed(0)} ns contro ${r[1].toFixed(0)} ns`);
    assert(r[1] > CPU.mem.latencyNs, 'più veloce della RAM');
    return `0.7 GHz: ${r[0].toFixed(0)} ns · 1.4 GHz: ${r[1].toFixed(0)} ns (MCU + FB-DIMM a vuoto: ${CPU.mem.latencyNs} ns)`;
  });

  // ---- crossbar e bus dell'RTL
  test('Crossbar: un pacchetto per ciclo per destinazione (9 sulla PCX: 8 banchi + NCU) e per core sulla CPX', () => {
    let tot = 0;
    for (const wl of ['bench', 'highload', 'numeric', 'image']) {
      const st = run(wl).stats;
      assert(st.maxPcxPerDest <= 1 && st.maxCpxPerDest <= 1, `${wl}: PCX ${st.maxPcxPerDest}, CPX ${st.maxCpxPerDest}`);
      tot += st.pcxPk + st.cpxPk;
    }
    return `${tot} pacchetti controllati`;
  });
  test('Ampiezze dei bus prese dall\'RTL di OpenSPARC T2', () => {
    const w = (n) => FP.buses[n].bits;
    const want = { pcx_c0: 130, cpx_c0: 146, pcx_b0: 130, cpx_b7: 146, scd_b0: 156, mcu_b0: 156, wb_b0: 64, sii_b0: 32, fbd_s0: 120, fbd_n0: 168, niu_sii: 128, dmu_sii: 128, ncu_dmu: 64 };
    for (const k in want) assert(w(k) === want[k], `${k}: ${w(k)} invece di ${want[k]}`);
    return Object.entries(want).map(([k, v]) => `${k} ${v}`).join(' · ');
  });
  test('Il die contiene i blocchi del cpu.v: 8 core, 8 × l2t/l2d/l2b, 4 MCU, NIU, DMU, PEU, NCU, SII, SIO', () => {
    const ids = new Set(FP.blocks.map((b) => b.id));
    for (let i = 0; i < 8; i++) for (const p of ['L2T', 'L2D', 'L2B']) assert(ids.has(p + i), 'manca ' + p + i);
    for (let i = 0; i < 4; i++) assert(ids.has('MCU' + i), 'manca MCU' + i);
    for (const x of ['NCU', 'SII', 'SIO', 'DMU', 'PEU', 'MAC', 'RDP', 'RTX', 'TDS', 'CCU', 'TCU', 'EFU', 'RST', 'MIO', 'FSR_L', 'FSR_R', 'FSR_B', 'ESR', 'PSR']) assert(ids.has(x), 'manca ' + x);
    const cores = FP.groups.filter((g) => g.id.startsWith('CORE')).length;
    assert(cores === 8, 'core ' + cores);
    return `${FP.blocks.length} blocchi sul die`;
  });

  // ---- fisica e frequenza
  test('Frequenza massima dal percorso critico ≈ massimo reale (1.4 GHz il più veloce venduto)', () => {
    const fm = ST.fmaxGHz(CPU, FP), c = ST.stages(CPU, FP)[0];
    assert(fm > 1.4 && fm < 1.6, 'fmax ' + fm.toFixed(2));
    return `percorso critico: ${c.name}, ${(c.ns * 1000).toFixed(0)} ps → ${fm.toFixed(2)} GHz`;
  });
  function physicsCheck(f) {
    const s = new SimT2(CPU, WL.highload, { freqGHz: f, seed: 3, visual: true, floorplan: FP });
    let bad = 0, total = 0, multi = 0;
    for (let i = 0; i < 2500; i++) {
      s.step();
      for (const p of s.packets) {
        if (p.t0 !== s.now - 1 || p.path.length !== 1) continue;
        const n = p.path[0].replace(/^-/, ''), bus = FP.buses[n];
        if (!bus || bus.offchip) continue;
        total++;
        if ((p.t1 - p.t0) / f + 1e-9 < ST.busStageNs(CPU, FP, n) * ST.busStages(FP, n)) bad++;
        if (p.k > 1) multi++;
      }
    }
    return { bad, total, multi };
  }
  test('A 1.4 GHz ogni segnale sul die arriva in tempo (i fili a 2 stadi in 2 cicli, come da progetto)', () => {
    const r = physicsCheck(1.4);
    assert(r.total > 300 && r.bad === 0 && r.multi === 0, `${r.bad} troppo veloci, ${r.multi} multiciclo su ${r.total}`);
    return `${r.total} trasferimenti, tutti in orario`;
  });
  test('A 5 GHz nessun segnale arriva "per magia" e i fili diventano multiciclo', () => {
    const r = physicsCheck(5);
    assert(r.total > 300 && r.bad === 0 && r.multi > 0, `${r.bad} più veloci della fisica, ${r.multi} multiciclo su ${r.total}`);
    return `${r.multi} su ${r.total} trasferimenti multiciclo, 0 più veloci del filo`;
  });
  test('Fino al percorso critico il benchmark scala con i GHz; oltre, più GHz non danno più MIPS', () => {
    const m = (f) => ipc(run('bench', f, 12000)) * f * 1000;
    const a = m(0.7), b = m(1.4), c = m(5), d = m(10);
    assert(b > a * 1.9, `0.7→1.4 GHz: ${a.toFixed(0)} → ${b.toFixed(0)} MIPS`);
    assert(c < b * 1.12 && d < b * 1.12, `oltre fmax: ${c.toFixed(0)} e ${d.toFixed(0)} MIPS contro ${b.toFixed(0)}`);
    return `0.7 GHz ${a.toFixed(0)} · 1.4 GHz ${b.toFixed(0)} · 5 GHz ${c.toFixed(0)} · 10 GHz ${d.toFixed(0)} MIPS`;
  });

  // ---- confronto con il T1 e comportamento dei carichi
  test('Due gruppi per core: allo stesso clock il T2 fa quasi il doppio del T1 nel benchmark', () => {
    const a = ipc(run('bench')), b = ipc(runT1('bench'));
    assert(a > 1.7 * b && a > 12, `T2 ${a.toFixed(2)}, T1 ${b.toFixed(2)}`);
    return `IPC T2 ${a.toFixed(2)} su 16 contro T1 ${b.toFixed(2)} su 8 (1.4 GHz)`;
  });
  test('Conflitti fra i gruppi: quando entrambi vogliono la LSU, uno aspetta (bit load-favor)', () => {
    const st = run('bench').stats;
    assert(st.lsuConf > 0 && st.maxLsuPerCycle === 1, `conflitti ${st.lsuConf}, LSU max ${st.maxLsuPerCycle}`);
    return `${st.lsuConf} conflitti LSU in ${st.cycles} cicli · ${(100 * st.slotHazard / st.slots).toFixed(1)}% degli slot`;
  });
  test('Simulazione numerica: con una FGU per core sparisce il collo di bottiglia del T1', () => {
    const a = run('numeric'), b = runT1('numeric');
    assert(ipc(a) > 3 * ipc(b), `T2 ${ipc(a).toFixed(2)}, T1 ${ipc(b).toFixed(2)}`);
    assert(a.stats.slotFgu / a.stats.slots < 0.2, 'slot in attesa della FGU ' + (a.stats.slotFgu / a.stats.slots).toFixed(2));
    return `IPC T2 ${ipc(a).toFixed(2)} contro T1 ${ipc(b).toFixed(2)} · in attesa della FGU ${(100 * a.stats.slotFgu / a.stats.slots).toFixed(0)}% degli slot (T1: ${(100 * b.stats.slotFpu / b.stats.slots).toFixed(0)}%)`;
  });
  test('Gaming (1-2 thread): il singolo thread non va più veloce che sul T1', () => {
    const g = ipc(run('gaming')), t1 = ipc(runT1('gaming')), b = ipc(run('bench'));
    assert(g < b / 6, `gaming ${g.toFixed(2)}, bench ${b.toFixed(2)}`);
    assert(g < t1 * 1.6, `gaming T2 ${g.toFixed(2)}, T1 ${t1.toFixed(2)}`);
    assert(run('gaming').stats.pio > 0, 'nessun comando verso PCI-Express');
    return `IPC gaming T2 ${g.toFixed(2)} · T1 ${t1.toFixed(2)} · benchmark T2 ${b.toFixed(2)}`;
  });
  test('Rete sul chip: i pacchetti delle porte 10 Gb arrivano in L2 via DMA (NIU → SII)', () => {
    const s = run('highload', 1.4, 40000), st = s.stats;
    assert(st.net > 0, 'nessun pacchetto di rete');
    return `${st.net} pacchetti di rete e ${st.pcie} DMA PCI-Express in ${(st.cycles / 1.4 / 1000).toFixed(1)} µs simulati`;
  });
  test('IDLE: gli slot restano per lo più vuoti', () => {
    const st = run('idle').stats;
    assert(st.slotIdle / st.slots > 0.5, 'slot vuoti ' + (st.slotIdle / st.slots).toFixed(2));
    return `${(100 * st.slotIdle / st.slots).toFixed(0)}% degli slot vuoti`;
  });
  test('Determinismo: stesso seed → stessi risultati', () => {
    const a = new SimT2(CPU, WL.image, { seed: 11, visual: false, floorplan: FP }), b = new SimT2(CPU, WL.image, { seed: 11, visual: false, floorplan: FP });
    for (let i = 0; i < 5000; i++) { a.step(); b.step(); }
    assert(a.stats.retired === b.stats.retired && a.stats.rolled === b.stats.rolled, 'risultati diversi');
    return `${a.stats.retired} istruzioni in entrambe le esecuzioni`;
  });
  test('Potenza a 1.4 GHz: pieno carico ~84 W (dato Sun), IDLE molto meno', () => {
    const p = run('bench').power().P, q = run('idle').power().P;
    assert(p > 74 && p < 95 && q < p * 0.65, `${p.toFixed(0)} W pieno, ${q.toFixed(0)} W idle`);
    return `${p.toFixed(0)} W a pieno carico, ${q.toFixed(0)} W in IDLE`;
  });

  // ---- output
  const tb = document.getElementById('results-t2');
  for (const r of results) {
    const tr = tb.insertRow();
    tr.insertCell().textContent = r.name;
    const c = tr.insertCell(); c.textContent = r.ok ? 'OK' : 'FALLITO'; c.className = r.ok ? 'ok' : 'ko';
    tr.insertCell().textContent = r.d;
  }
  const suites = [['P6', window.__testResults || []], ['T1', window.__testResultsT1 || []], ['NetBurst', window.__testResultsNB || []], ['T2', results]];
  const all = suites.flatMap((x) => x[1]), okAll = all.filter((r) => r.ok).length;
  const sum = document.getElementById('summary');
  sum.textContent = `${okAll}/${all.length} test superati (` + suites.map(([n, r]) => `${n}: ${r.filter((x) => x.ok).length}/${r.length}`).join(' · ') + ')';
  sum.className = okAll === all.length ? 'ok' : 'ko';
  document.title = (okAll === all.length ? 'PASS ' : 'FAIL ') + okAll + '/' + all.length;

  const t = document.getElementById('table-t2');
  t.innerHTML = '<tr><th>Carico</th><th>IPC (su 16)</th><th>MIPS</th><th>emissione</th><th>conflitti</th><th>memoria</th><th>FGU</th><th>vuoti</th><th>2 istr./core</th><th>hit L2</th><th>potenza</th></tr>';
  for (const wl in WL) {
    const s = run(wl), st = s.stats, p = (a, b) => (b ? (100 * a / b).toFixed(0) + '%' : '—');
    t.insertAdjacentHTML('beforeend', `<tr><td>${WL[wl].name}</td><td>${ipc(s).toFixed(2)}</td><td>${(ipc(s) * 1400).toFixed(0)}</td><td>${p(st.slotIssue, st.slots)}</td><td>${p(st.slotHazard, st.slots)}</td><td>${p(st.slotMem, st.slots)}</td><td>${p(st.slotFgu, st.slots)}</td><td>${p(st.slotIdle, st.slots)}</td><td>${p(st.dual, st.cycles * 8)}</td><td>${p(st.l2Hit, st.l2Acc)}</td><td>${s.power().P.toFixed(0)} W</td></tr>`);
  }
  window.__testResultsT2 = results;
})();
