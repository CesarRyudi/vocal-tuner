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

## Camadas Planejadas (Entregas Incrementais)

- `src/music/`: modelo canônico `Song`, parsers MIDI e MusicXML/MXL, motor geométrico de partitura SVG e persistência local.
- `src/practice/`: máquinas de estado puras das 3 etapas de treino com cobertura unitária no Vitest.
