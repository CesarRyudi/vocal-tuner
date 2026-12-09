# Arquitetura — Vocal Tuner & Estúdio de Prática Musical

Aplicação 100% client-side (React 19 + TypeScript + Vite 6) publicada como site estático na VPS Coolify.

## Navegação e Estrutura de Seções

- **Home (`Afinador`, `#`):** permanece como tela inicial imediata ao abrir o aplicativo.
- **Repertório (`#repertorio`):** importação de arquivos `.mid`/`.midi` e `.musicxml`/`.xml`/`.mxl`, seleção de faixa/parte e biblioteca local.
- **Treino (`#treino`):** partitura interativa com foco visual e progressão em 3 etapas (*Nota por Nota*, *Por Trechos* e *Tempo & Ritmo*).
- Roteamento via hash para compatibilidade direta com hospedagem estática sem regras de rewrite no servidor.

## Pipeline de Áudio (`src/audio/`)

- `pitchDetector.ts` (`YinPitchDetector`): algoritmo YIN com CMNDF e interpolação parabólica, zero alocações por frame, reconfigurável em tempo real.
- `inputProfiles.ts`: calibração dual:
  - **Voz (`voice`):** passa-faixa `65–1600 Hz`, YIN `60–1500 Hz`, suavização `Normal`/`Vibrato`, tolerância padrão `±25¢`.
  - **Instrumento (`instrument`):** passa-faixa `40–3500 Hz`, YIN `40–3200 Hz`, suavização `fast`, tolerância padrão `±18¢`.
- `onsetTracker.ts`: detector de envelope RMS para distinguir ataques repetidos em notas consecutivas de mesma altura.
- `useVocalTuner.ts`: gerencia `AudioContext`, filtros `BiquadFilterNode`, `AnalyserNode`, Screen Wake Lock e entrega frames (~40 Hz) via callback `onFrame` para motores de prática sem latência de renderização.
- `synthEngine.ts` (`MusicSynthEngine`): síntese Web Audio pura para audição de notas de referência, pré-escuta de trechos/músicas e cliques de metrônomo.

## Repertório & Parsers (`src/music/`)

- `types.ts` & `musicTheory.ts`: modelo canônico `Song` / `SongTrack` / `ScoreNote` / `ScoreRest`, grafia por armadura de clave (`fifths`), inferência de clave (`treble`/`bass`) e quantização rítmica.
- `midiParser.ts`: parser binário SMF 0/1 com seleção de faixa, descarte automático do canal de percussão (canal 10), extração de melodia principal em acordes (nota mais aguda) e leitura de andamento, compasso, tonalidade e letras.
- `musicXmlParser.ts`, `xmlLite.ts` & `mxlUnzip.ts`: parser MusicXML (`.musicxml`/`.xml`) + descompactador nativo de `.mxl` (ZIP via `DecompressionStream`), preservando claves, acidentes, ligaduras (`<tie>`), pausas, partes e letras.
- `repertoireStore.ts` & `builtinSongs.ts`: persistência em `localStorage` com progresso por música e 3 exemplos prontos para prática imediata.

## Visualização em Partitura (`src/music/sheetLayout.ts` & `SheetMusicView.tsx`)

- `sheetLayout.ts`: engine geométrica para Clave de Sol e Clave de Fá, armadura de clave, fórmula de compasso, linhas suplementares, acidentes com memória por compasso, cabeças cheias/vazadas, hastes, colchetes, pausas e projeção contínua de MIDI para coordenada vertical da pauta (`midiFloatToStaffY`).
- `SheetMusicView.tsx`: hierarquia de foco por opacidade (`1.0` nota alvo + halo/anel de progresso + badge, `0.56` próxima nota, `0.48` avaliadas, `0.27` contexto, `0.13` fora do trecho), auto-scroll suave, cursor de afinação ao vivo projetado na pauta e clique em qualquer nota para audição imediata.

## Motores de Prática (`src/practice/`)

- `pitchMatch.ts`: avalia a altura detectada contra o alvo considerando transposição de oitava (`-2..+2`), modo `8ª Livre` e calibração de tolerância (`Livre ±35¢`, `Padrão` por perfil Voz/Instrumento, `Rigoroso ±12¢`).
- `noteByNoteEngine.ts` (**Etapa 1 — Nota por Nota**): máquina de estado pura com confirmação de sustentação tolerante a vibrato (`holdDropoutGraceMs`), bloqueio rigoroso de avanço em erro, detecção de re-articulação em notas consecutivas de mesma altura e guarda automática de microfone durante audição de referência (`muteEvalUntilRef`).
- `sectionEngine.ts` (**Etapa 2 — Por Trechos**): segmentação sugerida por blocos de compassos + intervalo livre, imunidade à cauda de transição da nota anterior (`transitionTailGraceMs`), reinício automático da sequência ao sustentar nota errada e persistência de trechos dominados.

## Próximas Camadas

- `rhythmEngine.ts` (Etapa 3 — Validação de Tempo e Ritmo com metrônomo e relatório completo).
