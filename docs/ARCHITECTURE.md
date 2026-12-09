# Arquitetura — Vocal Tuner & Estúdio de Prática Musical

Aplicação 100% client-side (React 19 + TypeScript + Vite 6 + Vitest) publicada como site estático na VPS Coolify.

## 1. Navegação e Estrutura de Seções

- **Home (`Afinador`, `#`):** tela inicial imediata ao abrir o aplicativo.
- **Repertório (`#repertorio`):** importação local de arquivos MIDI e MusicXML/MXL, seleção de faixa/parte, prévia em áudio e persistência em `localStorage`.
- **Treino (`#treino`):** partitura interativa SVG com foco visual e progressão em 3 etapas sobre a mesma música.
- Roteamento via hash (`window.location.hash`) garantindo compatibilidade direta com hospedagem estática sem regras customizadas de fallback SPA.

## 2. Pipeline de Áudio (`src/audio/`)

- `pitchDetector.ts` (`YinPitchDetector`): detector YIN com CMNDF e interpolação parabólica, zero alocações no loop e reconfiguração dinâmica via `setOptions()`.
- `inputProfiles.ts`: calibração dual:
  - **Voz (`voice`):** passa-faixa `65–1600 Hz`, YIN `60–1500 Hz`, suavização `Normal`/`Vibrato`, tolerância padrão `±25¢`, confirmação `140ms`, tolerância a vibrato `75ms`.
  - **Instrumento (`instrument`):** passa-faixa `40–3500 Hz`, YIN `40–3200 Hz`, suavização `fast`, tolerância padrão `±18¢`, confirmação `90ms`.
- `onsetTracker.ts`: detector de envelope RMS para distinguir re-ataques em notas consecutivas de mesma altura.
- `useVocalTuner.ts`: gerencia `AudioContext`, filtros `BiquadFilterNode`, `AnalyserNode`, Screen Wake Lock e entrega frames (~40 Hz) via callback `onFrame` para os motores de treino sem atraso de renderização React.
- `synthEngine.ts` (`MusicSynthEngine`): síntese Web Audio pura (sem arquivos externos) para notas de referência, pré-escuta de trechos/músicas e cliques de metrônomo.

## 3. Repertório, Parsers & Partitura (`src/music/`)

- `types.ts` & `musicTheory.ts`: modelo canônico `Song` / `SongTrack` / `ScoreNote` / `ScoreRest`, grafia sensível à armadura (`fifths`), inferência de clave (`treble`/`bass`) e quantização rítmica.
- `transpose.ts`: transposição combinada de **Oitava** (`-2..+2` oitavas para voz masculina/feminina e instrumentos) + **Tom/Semitom** (`-11..+11` semitons, com carry automático de oitava), recalculando armadura pelo Ciclo de Quintas (`[-5, +6]`), grafia enarmônica das notas, extensão resultante e persistência por música.
- `midiParser.ts`: parser binário SMF 0/1 com multi-faixa, descarte automático de canal 10 (percussão), extração de melodia principal em acordes (nota mais aguda) e leitura de andamento, compasso, tonalidade e letras.
- `musicXmlParser.ts`, `xmlLite.ts` & `mxlUnzip.ts`: parser MusicXML (`.musicxml`/`.xml`) + descompactador ZIP nativo de `.mxl` via `DecompressionStream('deflate-raw')`, preservando claves, acidentes, ligaduras (`<tie>`), pausas, partes e letras.
- `repertoireStore.ts` & `builtinSongs.ts`: persistência de músicas importadas e progresso por música em `localStorage`, mais 3 peças-exemplo embutidas.
- `sheetLayout.ts` & `src/components/SheetMusicView.tsx`: layout geométrico tradicional (pauta de 5 linhas, Sol/Fá, armadura, fórmula de compasso, linhas suplementares, acidentes por compasso, pausas, letras), hierarquia de opacidade (`1.0` alvo, `0.56` próxima, `0.48` avaliadas, `0.27` contexto, `0.13` fora do trecho), auto-scroll e cursor de afinação ao vivo projetado verticalmente na pauta.

## 4. Motores de Treino Progressivo (`src/practice/`)

Todas as etapas usam máquinas de estado puras desacopladas da UI React e cobertas por testes unitários determinísticos:

- `pitchMatch.ts`: avalia altura detectada vs. alvo com transposição de oitava (`-2..+2`), modo `8ª Livre` e calibração (`±35¢`, padrão do perfil, `±12¢`).
- `noteByNoteEngine.ts` (**Etapa 1 — Nota por Nota**): avanço automático ao sustentar a nota afinada (com janela anti-vibrato), bloqueio no erro com orientação direcional, detecção de re-articulação em notas repetidas e silenciamento temporário da avaliação durante audição de referência (`muteEvalUntilRef`).
- `sectionEngine.ts` (**Etapa 2 — Por Trechos**): frases sugeridas por compassos + seleção livre, proteção de cauda de transição da nota anterior (`transitionTailGraceMs`), reinício automático do trecho em erro sustentado e persistência de trechos dominados.
- `rhythmEngine.ts` (**Etapa 3 — Tempo & Ritmo**): contagem de 1 compasso + metrônomo sincronizado, controle de andamento (`60%–100%`), playhead contínuo, avaliação composta por nota (**50% Afinação + 25% Entrada + 25% Duração**), badges na partitura (`cedo`, `tarde`, `curta`, `errou`), relatório final e atalho direto para treinar compassos fracos na Etapa 2.
