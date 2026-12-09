# Afinador Vocal & Estúdio de Prática Musical

Ferramenta interativa **mobile-first** de afinação e estudo musical para **canto e instrumentos**, rodando 100% no navegador via **Web Audio API** (sem backend).

## Seções do Aplicativo

### 1. Afinador (Home)
- **Detecção precisa em tempo real:** algoritmo **YIN** com interpolação parabólica, zero alocações no loop e perfis calibrados para **Voz** (`60–1500 Hz`, modo Normal/Vibrato) e **Instrumento** (`40–3200 Hz`, resposta ágil).
- **Feedback imediato:** display de nota com setas laterais (`♭ Abaixo` / `Acima ♯`), medidor centralizado de desvio (`-50¢..+50¢`), régua cromática deslizante a 60fps e calibração `A4` (`430–450 Hz`), alternância `C D E` ↔ `Dó Ré Mi` e **Screen Wake Lock**.

### 2. Repertório Próprio (`#repertorio`)
- **Importação autônoma:** arraste ou selecione arquivos **MIDI** (`.mid`, `.midi`) ou **MusicXML** (`.musicxml`, `.xml`, `.mxl` compactado).
- **Multi-faixa/parte:** seleção da faixa vocal ou instrumental desejada, descarte automático de canal de percussão em MIDI, extração de melodia principal, prévia em áudio e persistência local no navegador.
- **Exemplos integrados:** acompanha 3 peças prontas (*Escala de Dó Maior*, *Ode à Alegria* e *Parabéns pra Você*) para teste imediato.

### 3. Estúdio de Treino (`#treino`)
- **Partitura tradicional com foco visual:** renderização SVG em pauta de 5 linhas (Clave de Sol e Clave de Fá, armadura, compasso, linhas suplementares, acidentes, pausas e letras) com **hierarquia de opacidade** (nota alvo 100% em destaque, contexto translúcido), marcador de afinação ao vivo projetado na pauta e toque em qualquer nota para ouvir o tom.
- **Ajuste de Oitava e Tom por música:** troca rápida de oitava (`−2 8ª`, `−1 8ª Grave`, `Original`, `+1 8ª Aguda`, `+2 8ª` ou `8ª Livre`) para adaptar qualquer repertório a vozes masculinas/femininas, além de transposição fina em **tons e meios-tons** (`−1 tom`, `−½`, `+½`, `+1 tom`), atualizando partitura, armadura, áudio de referência, extensão exibida e validação ao vivo (salvo automaticamente por música).
- **Progressão em 3 etapas sobre a mesma música:**
  1. **Nota por Nota:** aguarda afinação correta (tolerância calibrável `±12¢` / `Padrão` / `±35¢`, transposição de oitava `-2..+2` ou `8ª Livre`), avança automaticamente no acerto, exige re-articulação em notas repetidas e bloqueia no erro até corrigir.
  2. **Por Trechos:** isola frases sugeridas ou intervalo livre de compassos e exige acerto limpo de todas as notas em sequência (erros sustentados reiniciam o trecho até dominar a passagem).
  3. **Tempo & Ritmo:** metrônomo com contagem de 1 compasso, andamento ajustável (`60%–100%` BPM), playhead contínuo e avaliação completa de **Afinação + Entrada (`cedo`/`no tempo`/`tarde`) + Duração**, com relatório final e atalho direto para reforçar compassos fracos na Etapa 2.

## Desenvolvimento Local

```bash
npm install
npm run dev       # http://localhost:4200
npm test          # Testes unitários (Vitest)
npm run typecheck # Verificação estática TypeScript
npm run build     # Build de produção em dist/
```

Documentação técnica detalhada em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Deploy na VPS via Coolify (Static Site)

Segue o padrão estático (`.node-version` + `.npmrc` com `include=dev`):

1. **Build Pack:** `Nixpacks` com **"Is it a static site?"** ativado.
2. **Build Command:** `npm run build`
3. **Publish Directory:** `dist`
4. **Domínio:** subdomínio com **`https://`** (obrigatório para o navegador liberar o microfone via `getUserMedia`).
