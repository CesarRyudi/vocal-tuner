# Afinador Vocal Cromático

Afinador cromático **mobile-first** otimizado para canto, rodando 100% no navegador via **Web Audio API** (sem backend).

## Recursos

- **Otimizado para voz humana:** algoritmo **YIN** com interpolação parabólica (resistente a erros de oitava causados por formantes vocais), filtros passa-alta (`65 Hz`) / passa-baixa (`1600 Hz`) e desativação de `echoCancellation`/`noiseSuppression`/`autoGainControl`.
- **Escala cromática deslizante:** régua contínua a 60fps indicando visualmente a nota mais próxima e se o som está abaixo (`♭`) ou acima (`♯`), com zona afinada de `±8 cents`.
- **Leitura de frequência em tempo real:** frequência detectada em Hz + frequência alvo da nota + medidor de captação.
- **Anti-vibrato e pausa de respiração:** modo **Normal** ou **Vibrato** (suavização extra) com snap rápido ao trocar de nota e *hold* breve ao respirar.
- **Mobile-first & PWA:** viewport travado em `100dvh` com `safe-area-inset`, alternância rápida entre **`C D E`** e **`Dó Ré Mi`**, calibração `A4` (`430–450 Hz`) e **Screen Wake Lock** para manter a tela acesa enquanto pratica.

## Desenvolvimento Local

```bash
npm install
npm run dev      # http://localhost:4200
npm test         # Testes unitários do motor de áudio (Vitest)
npm run build    # Build de produção em dist/
```

## Deploy na VPS via Coolify (Static Site)

Este projeto segue o mesmo padrão estático do frontend do Dyswis (`.node-version` + `.npmrc` com `include=dev`):

1. No Coolify, crie um novo recurso apontando para este repositório Git.
2. **Build Pack:** `Nixpacks` com **"Is it a static site?"** ativado.
3. **Build Command:** `npm run build`
4. **Publish Directory:** `dist`
5. **Domínio:** configure um subdomínio com **`https://`** (ex.: `https://afinador.harutech.com.br`).

> **Importante:** o navegador exige **HTTPS** para liberar o microfone (`getUserMedia`). Se o SSL não emitir automaticamente após criar o domínio, recarregue o proxy Traefik no painel do Coolify.
