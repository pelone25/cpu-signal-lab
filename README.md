# CPU Signal Lab

Visualizzazione interattiva di **cosa succede fisicamente dentro una CPU**, al rallentatore:
il die zoomabile dalla vista d'insieme fino al singolo transistor, con i segnali che
corrono sui fili lasciando una scia, guidati da un simulatore ciclo per ciclo.

**Demo online: https://pelone25.github.io/cpu-signal-lab/** · test: https://pelone25.github.io/cpu-signal-lab/tests/

In locale si apre `index.html` in un browser (meglio servito in locale, ad es. `python -m http.server`).
Nessuna dipendenza esterna, nessun build.

## Passo 1 — CPU classe P6 (~1999)

x86 superscalare out-of-order, 1 core, 180 nm, ~28 M transistor, L1 16+16 KB, L2 256 KB on-die,
FSB 133 MHz, RAM SDRAM PC133, scheda video AGP.

### Due viste
- **Die fisico**: planimetria del chip con zoom semantico
  - lontano: le sezioni (cache, decoder, ROB, FPU...) con i loro titoli
  - medio: banchi delle cache, righe di standard cell, nomi delle sottosezioni
  - vicino: celle (NAND2, DFF, SRAM 6T...) con polisilicio, diffusioni P/N, contatti, metal 1-3
  - vicinissimo: etichette dei singoli transistor (PMOS/NMOS, wordline, bitline...)
  - bus globali come fasci di fili reali (es. 256 fili L2→L1): i bit a 1 si accendono
  - albero del clock (H-tree) con i fronti che si propagano dal PLL
  - strati attivabili/disattivabili come in un editor di layout
- **Schema**: vista a blocchi con scheda madre, RAM, GPU, oscilloscopio logico

### Controlli
- 6 carichi di lavoro: IDLE, carico elevato, elaborazione immagini, simulazione numerica, gaming, benchmark
- frequenza 0.1–10 GHz (con indicatore di realismo: oltre ~1.1 GHz questo chip non esisteva)
- rallentatore espresso in tempo fisico: "1 secondo reale = X ns (o ps) di CPU"
- pulsante **Tempo reale**: 1 secondo qui = 1 secondo di CPU. A quel ritmo un segnale attraversa il chip in
  un paio di nanosecondi, quindi non si vede muovere: i fili si accendono in proporzione a quanto sono occupati
  e l'albero del clock resta sempre acceso. Il browser non calcola un miliardo di cicli al secondo: ogni
  fotogramma simula per intero un campione di cicli consecutivi (1 su qualche migliaio) e lo usa come immagine
  di quel fotogramma. Le medie sono esatte, i totali nel tempo reale sono stime dichiarate come tali.

### Fisica rispettata
- La **velocità di propagazione dei segnali è fissa** (~80 ps/mm, filo globale con ripetitori a 180 nm)
  e non dipende dal clock: abbassando i GHz i fronti arrivano solo più di rado.
- **Ogni stadio ha un tempo fisico**: logica (in FO4, ~65 ps a 180 nm) + registro (3 FO4) + volo sul filo,
  con le lunghezze vere dei bus del die. Se il ciclo è più corto, lo stadio diventa **multiciclo**: tiene il dato
  ⌈tempo/periodo⌉ cicli, quindi la latenza cresce e passa un'operazione ogni k cicli (segnali in **arancione**).
  Nessun segnale arriva "per magia" in un ciclo. Il percorso critico (ALU 0 + bypass, ~880 ps) dà una frequenza
  massima di ~1.14 GHz, come il massimo reale della famiglia (1.13 GHz): oltre, più GHz non danno più velocità
  (e la potenza continua a salire).
- La latenza di RAM/FSB/GPU è in **nanosecondi**: più GHz = più cicli di attesa (muro della memoria).
- Potenza ∝ C·V²·f con la tensione che deve salire con la frequenza; temperatura a regime.

### Cosa è reale e cosa è generato
Il layout transistor per transistor di una CPU x86 commerciale non è pubblico. La **planimetria**
ricalca le foto del die dell'epoca; il **contenuto** di ogni sezione è generato proceduralmente con
strutture fisicamente corrette per il nodo 180 nm (cella SRAM 6T ≈ 2.6 × 2.15 µm, standard cell alte
5 µm, gate da 0.18 µm, passo dei gate 0.64 µm). Il programma eseguito è statistico (mix di istruzioni,
hit rate, salti), la macchina è simulata ciclo per ciclo.

## Passo 2 — UltraSPARC T1 / OpenSPARC T1 (2005)

Il primo processore commerciale di cui il produttore ha pubblicato **il progetto originale**: Sun ha
rilasciato l'RTL Verilog completo come OpenSPARC T1. 8 core SPARC V9 in ordine × 4 thread hardware
(32 thread), pipeline a 6 stadi (F S D E M W), crossbar PCX/CPX, L2 da 3 MB in 4 banchi, 4 controller
DDR2 integrati, una FPU condivisa da tutto il chip, J-Bus verso l'I/O. 90 nm, 279 M transistor, 1.0–1.4 GHz.

### Dal progetto originale
Presi dall'RTL (`iop.v` e moduli) e dalla *OpenSPARC T1 Microarchitecture Specification*:
- l'elenco e la disposizione dei blocchi (`sparc0-7`, `ccx`, `sctag/scdata/scbuf0-3`, `dram02/dram13`,
  `iobdg`, `jbi`, `fpu`, `ctu`, `efc`; banchi 0 e 2 a nord, 1 e 3 a sud come i ripetitori `dram_ddr_rptr_south`)
- i **nomi e le larghezze dei bus** (`spc*_pcx_data_pa[123:0]`, pacchetti CPX da 145 bit,
  `scdata*_sctag_decc_c6[155:0]`, `dram_scbuf_data_r2[127:0]` + ECC, `scbuf_dram_wr_data_r5[63:0]`,
  `jbi_sctag_req[31:0]`, `iob_jbi_pio_data[63:0]`...)
- la microarchitettura: selezione del thread "meno recentemente eseguito" fra quelli pronti, load
  speculate come hit con rollback, nessuna predizione dei salti, store buffer da 8 per thread, L1D
  write-through, crossbar a 3 stadi con un pacchetto per ciclo per destinazione, banco L2 scelto dai bit
  7:6 dell'indirizzo, pipeline L2 da 8 cicli, 16 MSHR per banco
- le latenze: miss L1D a vuoto 23 cicli, miss L1I 22, MUL 5, FADD 4, FMUL 7, FDIV 32 (una ogni 29)

### Ricostruito
- Le coordinate esatte dei blocchi (non esiste un GDS pubblico della T1): planimetria dalle foto del die.
- Il contenuto delle celle: la stessa geometria procedurale del passo 1 scalata a 90 nm.
- Il programma resta statistico e l'RTL non viene simulato porta per porta: il motore riproduce i tempi
  e i conflitti della specifica, ciclo per ciclo, per ognuno dei 32 thread.

## Passo 3 — x86 a pipeline lunghissima, classe NetBurst (~2004)

1 core x86 out-of-order, 90 nm, 125 M transistor, 112 mm², 2.8–3.8 GHz, fino a 115 W. L'idea opposta alla T1:
stadi cortissimi (~12 FO4) per salire di frequenza.
- **~31 stadi di pipeline**: un salto sbagliato si scopre ~31 cicli dopo il fetch (passo 1: ~12)
- **trace cache** da 12K µop al posto della L1 istruzioni: le µop arrivano già decodificate; dopo un miss
  il decoder x86 ricostruisce la traccia a 1 µop per ciclo
- **ALU veloci a doppia frequenza**: 2 operazioni intere per porta per ciclo, finché mezzo ciclo basta
  fisicamente allo stadio dell'ALU (oltre ~4 GHz non più)
- **scheduler speculativo e replay**: le µop dipendenti da una load partono come se la load fosse un hit;
  se è un miss arrivano all'ALU a vuoto e rigirano ogni ~7 stadi finché il dato c'è
- **stadi Drive**: i fili troppo lunghi per un ciclo sono divisi in più stadi dal progetto (pipelined)
- ROB 126, store buffer 32, L1D 16 KB 4 cicli, L2 1 MB con prefetcher hardware, FSB 800 MT/s verso il
  northbridge con DDR2 dual channel e PCI Express x16

Il controller RAM integrato, previsto all'inizio per questo passo, nel 2004 era su un'altra famiglia x86
(64 bit, pipeline corta): è il passo successivo. Hyper-Threading (2 thread logici) non è simulato.
I parametri vengono dai manuali di ottimizzazione e dalle presentazioni pubbliche dell'epoca; la planimetria
è ricostruita dalle foto del die e le celle sono procedurali, come nel passo 1.

## Passo 4 — UltraSPARC T2 / OpenSPARC T2 (2007)

Il seguito della T1, anche questo con **il progetto originale pubblico** (RTL Verilog OpenSPARC T2, GPL v2).
8 core × 8 thread (64 thread), 65 nm, 503 M transistor, 342 mm², 1.2–1.4 GHz, 84 W. Le novità rispetto alla T1:
- ogni core divide gli 8 thread in **2 gruppi da 4** e sceglie un thread per gruppo a ogni ciclo (stadio Pick):
  fino a **2 istruzioni per ciclo per core**, con 2 unità intere
- **una FGU per core** (nella T1 c'era una sola FPU per tutto il chip): virgola mobile, VIS e moltiplicazioni
  in 6 cicli, una per ciclo
- pipeline a 8 stadi (F C P D E M B W); salti previsti non presi, un salto preso costa 4 cicli al suo thread
- L2 da 4 MB in **8 banchi**; **4 controller di memoria sul chip** con 8 canali FB-DIMM
- **rete 2 × 10 Gb Ethernet e PCI-Express x8 sul chip**, che scrivono in L2 via DMA

### Dal progetto originale
Presi dall'RTL (`cpu.v` e moduli) e dalle *OpenSPARC T2 Core / SoC Microarchitecture Specification*:
- l'elenco dei blocchi (`spc0-7`, `ccx`, `l2t/l2d/l2b0-7`, `mcu0-3`, `fsr_left/right/bottom`, `ncu`, `sii`, `sio`,
  `niu` con `mac/rdp/rtx/tds`, `esr`, `dmu`, `peu`, `psr`, `ccu`, `tcu`, `efu`, `rst`, `mio`, `db0/db1`)
- i lati dei blocchi dichiarati nell'RTL (`PINDEF:TOP/BOT`: core e banchi 0, 1, 4, 5 in alto, 2, 3, 6, 7 in basso;
  `fsr_left` serve MCU 0-1, `fsr_right` MCU 2 e un canale di MCU 3, `fsr_bottom` l'altro)
- i **nomi e le larghezze dei bus**: `spc*_pcx_data_pa[129:0]`, `cpx_spc*_data_cx2[145:0]`, `l2d_l2t_decc_c6[155:0]`,
  `mcu_l2b_data_r3[127:0]` + ECC, `l2b_mcu_wr_data_r5[63:0]`, `mcu_fsr_data[119:0]` e `fsr_mcu_data[167:0]`
  (linee FB-DIMM), `sii_l2t_req[31:0]`, `niu_sii_data[127:0]`, `dmu_sii_data[127:0]`, `ncu_dmu_pio_data[63:0]`
- la microarchitettura: Pick "meno recente" per gruppo, conflitti fra i gruppi su LSU e FGU risolti in Decode
  (bit load-favor), blocco del moltiplicatore, hit dei load speculato con miss scoperto in B e annullamento,
  store buffer 8 per thread, crossbar con 9 destinazioni e 2 cicli di trasmissione (PX1 PX2, CX1 CX2),
  miss buffer 32 per banco
- le latenze: miss L1D a vuoto 26 cicli, miss L1I 24, FGU 6, MULX 5, FDIV 33, divisione intera 12-41,
  lettura FB-DIMM 92,75 ns

### Ricostruito
- Le coordinate dei blocchi: non esiste un GDS pubblico; la planimetria segue la foto del die e i lati dell'RTL.
- Il contenuto delle celle: geometria procedurale scalata a 65 nm.
- Come per la T1, il programma è statistico e il motore riproduce tempi e conflitti della specifica ciclo per
  ciclo, senza simulare l'RTL porta per porta.

## Passo 5 — AMD Ryzen 9 9950X3D2 (Zen 5, 2026)

Il processore desktop più potente in vendita a dicembre 2026 (Zen 6 e Nova Lake sono attesi per il 2027).
**Il progetto non è pubblico**: come i passi 1 e 3 è ricostruito da dati ufficiali AMD (specifiche del prodotto,
presentazione Zen 5 a Hot Chips 2024, Software Optimization Guide della famiglia 1Ah) e da misure pubblicate.
- non più un die ma un **package con 5 pezzi di silicio**: 2 CCD da 8 core (TSMC N4P), 2 die di cache 3D da
  64 MB incollati **sotto** i CCD (nella vista die sono disegnati di lato) e un die di I/O (TSMC N6)
- 16 core **fuori ordine** × 2 thread (SMT): fino a 8 µop per ciclo per core, ROB da 448 voci (diviso a metà
  quando lavorano entrambi i thread), 6 ALU, 4 AGU, FPU a 512 bit (AVX-512) con 2 FADD + 2 FMA
- L1 32 + 48 KB, L2 1 MB per core, **L3 96 MB per CCD** (32 sul CCD + 64 nella cache 3D): 192 MB in tutto
- i CCD parlano col die di I/O con i link **GMI** del package (Infinity Fabric, 32 B/ciclo in lettura a ~2 GHz);
  il die di I/O ha 2 canali DDR5-5600, PCIe 5.0 (scheda video x16, SSD x4) e una piccola GPU RDNA 2
- 4.3 GHz base, 5.6 GHz boost, TDP 200 W

Il motore simula ogni core ciclo per ciclo: dispatch condiviso fra i due thread, scheduler, porte di esecuzione
prenotate su un calendario (il più vecchio parte per primo), dipendenze fra µop, ritiro in ordine, salti sbagliati
scoperti in esecuzione, load nella gerarchia L1 → L2 → L3/cache 3D → DRAM con 24 miss in corso per core, prefetcher,
banda dei link GMI e dei canali DDR5 su calendari. Gli slot di dispatch sono divisi come nell'analisi "top-down":
µop utili, salti sbagliati, front-end, memoria, core, vuoti.

### Cosa si vede
- **Benchmark**: ~7 µop per ciclo per core su 8, ~260 W a 5.6 GHz (PPT reale 270 W), ~93 °C
- **Elaborazione immagini**: limitata dalla **banda della DDR5** (~77 GB/s su 89.6 teorici); il secondo thread SMT non aiuta
- **Gaming**: 8 thread sul CCD 0, il CCD 1 dorme; con la cache 3D la L3 trova ~77% dei dati contro ~62% con 32 MB
- **IDLE**: i core sono in sonno (C-state); i ~33 W sono quasi tutti del die di I/O
- percorso critico: lo scheduler (~174 ps) → **~5.7 GHz**, appena sopra i 5.6 GHz di boost reali

### Ricostruito
- Microarchitettura e latenze da dati pubblici (L1D 4, L2 14, L3 ~50 cicli, RAM ~79 ns); il percorso sbagliato
  dopo un salto non è simulato (i suoi slot contano come persi).
- Posizione dei die e delle unità dalle foto pubblicate; celle e transistor procedurali, scalati a 4 nm
  (i transistor sono disegnati planari, quelli veri sono FinFET).
- Il programma è statistico, come negli altri passi.

## Verifica
`tests/index.html` esegue 130 controlli (33 per il P6, 23 per la T1, 21 per la NetBurst, 28 per la T2, 25 per lo Zen 5).
Per lo Zen 5: al più 8 µop inviate e ritirate per core per ciclo, porte mai oltre capacità, ROB e miss buffer entro i
limiti, latenze L1D/L2/L3/RAM, penalità dei salti sbagliati, frequenza massima ~5.7 GHz con stadi in più sui fili
lunghi, niente guadagno oltre il limite fisico, SMT utile solo quando il core aspetta, CCD 1 a riposo nel gioco,
effetto della cache 3D, banda DDR5 satura nelle immagini, potenza (~260 W a pieno carico, ~33 W in IDLE). Per la T2:
al più 2 istruzioni per core per ciclo, mai due load/store o due operazioni FGU nello stesso core e ciclo, latenze
della specifica (L2 26/24 cicli, salto preso 4, FGU 6, MULX 5, FDIV 33), larghezze dei bus e blocchi dall'RTL,
frequenza massima ~1.47 GHz, nessun segnale più veloce del filo, confronto con la T1 (quasi il doppio nel
benchmark, collo di bottiglia della FPU sparito nel calcolo numerico, singolo thread non più veloce), DMA di rete,
potenza (~84 W dichiarati da Sun). Per la NetBurst:
profondità della pipeline (31), costo di un salto sbagliato (~29 cicli contro ~15 del passo 1), trace cache,
replay, doppia frequenza delle ALU e suo limite fisico, stadi Drive, frequenza massima ~3.9 GHz, nessun
segnale più veloce del filo, RAM costante in ns, effetto del prefetcher, potenza (~95 W a 3.4 GHz, ~115 W a 3.8). Per la T1: invarianti (store buffer,
MSHR, conservazione delle istruzioni), equità fra i 32 thread, latenze della specifica, crossbar mai oltre
un pacchetto per ciclo per destinazione, larghezze dei bus dall'RTL, frequenza massima, nessun segnale più
veloce del filo, FPU unica come collo di bottiglia del calcolo numerico, potenza (~72 W dichiarati da Sun).
Per il P6: invarianti della pipeline (ROB/RS, retire in ordine, niente
istruzioni speculative ritirate, conservazione), coerenza col carico (mix, hit rate, salti sbagliati),
fisica del tempo (latenza RAM costante in ns, muro della memoria, frequenza massima dal percorso critico,
nessun trasferimento più veloce del suo tempo fisico, niente guadagno oltre la frequenza massima),
potenza plausibile, determinismo.

## Struttura
```
index.html, css/          interfaccia
js/sim*.js                motori ciclo per ciclo (P6, T1, NetBurst, T2, Zen 5)
js/timing.js              tempo fisico dei segnali sui fili
js/cpus/                  parametri di ogni CPU
js/workloads.js           carichi di lavoro
js/die/                   planimetria fisica, geometria delle celle, renderer zoomabile
js/layouts/, render*.js   vista schema
tests/                    test nel browser
```

## Roadmap
1. ✅ ~1999 · classe P6, 1 core, L2 on-die
2. ✅ 2005 · UltraSPARC T1 (OpenSPARC T1): 8 core × 4 thread, crossbar, progetto originale pubblico
3. ✅ ~2004 · x86 a pipeline lunghissima (classe NetBurst): 31 stadi, trace cache, ALU a doppia frequenza
4. ✅ 2007 · UltraSPARC T2 (OpenSPARC T2): 8 core × 8 thread, FGU per core, RAM/rete/PCIe sul chip, progetto originale pubblico
5. ✅ 2026 · AMD Ryzen 9 9950X3D2 (Zen 5): 16 core fuori ordine × 2 thread, chiplet, cache 3D, ricostruito da dati pubblici
6. ~2004 · x86 a 64 bit con controller RAM integrato
7. ~2021 · XuanTie C910: core RISC-V fuori ordine, progetto originale pubblico

Altri progetti con RTL originale pubblico, candidati per passi futuri: IBM A2I (2011, solo core),
T-Head XuanTie C910 (2021-2023, core fuori ordine RISC-V).
