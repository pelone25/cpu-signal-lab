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

## Verifica
`tests/index.html` esegue 56 controlli (33 per il P6, 23 per la T1). Per la T1: invarianti (store buffer,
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
js/sim.js, js/sim-t1.js    motori ciclo per ciclo (P6, T1)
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
3. ~2004 · x86 con pipeline lunghissima, alte frequenze, controller RAM integrato
4. ~2006 · dual-core con L2 condivisa
5. ~2011 · quad-core + GPU integrata, ring bus
6. ~2023 · core ibridi P/E, chiplet
