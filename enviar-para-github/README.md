# 🎭 Quem é o Impostor?

Jogo web multiplayer de **dedução social** para **3 a 6 jogadores**, em salas privadas.
Todo mundo recebe a mesma palavra secreta — menos o impostor. Cada um dá **uma pista de uma palavra** (digitando ou **falando na chamada**), o grupo conversa e vota em quem parece estar blefando. Se o impostor for pego, ele ainda pode **adivinhar a palavra** e roubar a vitória.

- 👑 **Sem cronômetro nenhum**: o host decide quando cada fase começa e termina, pula a votação, pede outra rodada ou encerra o jogo
- 🌎 **Português e inglês**, e cada jogador escolhe o seu: na mesma sala, um vê "Já falei" e o outro vê "I've spoken" — até a palavra secreta vem no idioma de cada um
- 📞 Modo **"Estamos em chamada"**: ninguém digita pista, é só falar no Discord/FaceTime e apertar o botão
- 🤫 **A categoria da palavra é segredo**: só o host vê, e só no lobby
- 📱 Mobile-first (feito para jogar com uma mão), funciona também em tablet e desktop
- ⚡ Tempo real com Socket.IO, regras **100% no servidor**
- 🔁 Reconexão automática: fechou o navegador? Volta para a mesma sala, com o mesmo papel e os mesmos pontos
- 🎨 6 temas de cores (Neon, Pôr do sol, Oceano, Galáxia, Hacker, Vampiro), animações rápidas, efeitos sonoros e música de fundo opcionais
- 📲 Instalável como app (PWA): ícone na tela inicial, tela cheia, tela sempre acesa durante a partida
- 📚 34 categorias e **6.051 palavras** em português (**5.340** também em inglês), cada uma com um par "parecido" — e cada celular lembra as palavras que já viu, para o grupo **não repetir palavra** de uma noite para outra
- 🎓 Tutorial rápido na primeira visita e imagem do resultado para compartilhar no grupo
- 😂 Reações ao vivo, notas pessoais de suspeita, QR code do convite, ferramentas do host e "destaques da sala"

---

## Sumário

1. [Como executar](#como-executar)
2. [Como jogar e pontuação](#como-jogar-e-pontuação)
3. [Arquitetura](#arquitetura)
4. [Estrutura de pastas](#estrutura-de-pastas)
5. [Autoridade do servidor e segurança](#autoridade-do-servidor-e-segurança)
6. [Como funciona a reconexão](#como-funciona-a-reconexão)
7. [Idiomas](#idiomas)
8. [Banco de palavras (`words.json`)](#banco-de-palavras-wordsjson)
9. [Testes](#testes)
10. [Variáveis de ambiente](#variáveis-de-ambiente)
11. [Deploy](#deploy)
12. [Decisões de design](#decisões-de-design)

---

## Como executar

**Requisitos:** Node.js **20.19+** (recomendado 22 — veja `.nvmrc`) e npm 10+.

```bash
npm install
npm run dev
```

- Cliente (Vite + React): <http://localhost:5173>
- Servidor (Express + Socket.IO): <http://localhost:3001> (o Vite faz proxy de `/socket.io`)

`npm run dev` sobe os dois ao mesmo tempo (via `concurrently`), com hot reload no front e reinício automático do servidor.

### Testando com vários jogadores no mesmo computador

- Abra várias **abas** em <http://localhost:5173>: cada aba nova vira um jogador diferente (a identidade é separada por aba — veja [reconexão](#como-funciona-a-reconexão)).
- Ou use janelas anônimas / navegadores diferentes.

### Testando no celular (mesma rede Wi-Fi)

O Vite já escuta na rede. Rode `npm run dev`, veja o endereço `Network: http://192.168.x.x:5173` no terminal e abra no celular.

### Modo produção local

```bash
npm run build   # gera client/dist
npm start       # o servidor entrega o front + Socket.IO em http://localhost:3001
```

---

## Como jogar e pontuação

Vocabulário: um **jogo** é uma palavra secreta. Dentro dele cabem quantas **rodadas** (pistas → discussão → votação) o host quiser. Uma **partida** é a disputa até X pontos, se o host ligar essa opção.

**Nenhuma fase tem tempo e nenhuma avança sozinha.** Toda seta é um toque do host (a única exceção é o palpite digitado pelo impostor, que já leva ao resultado):

```
lobby → carta → pistas → discussão → votação → votos na tela → última chance → resultado
                  ▲           │          │           │                             ▲
                  │           └──────────┴── pular   └── ninguém saiu               │
                  │                            ▼           ▼                        │
                  └─── outra rodada ◀──────── FIM DA RODADA ───▶ encerrar o jogo ───┘
```

(Se o grupo eliminar um inocente, os votos levam direto ao resultado: o impostor escapou.)

1. **Tela inicial** — escolha o idioma, o apelido e o avatar. **Criar sala** gera um código de 6 caracteres (sem 0/O/1/I para não confundir); **Entrar em uma sala** pede o código. Links `/?sala=CODIGO` já abrem com o código preenchido.
2. **Lobby** — código grande com **Copiar**, **Enviar** e **QR code** (aponta a câmera e entra), jogadores como cards (👑 host, "Você", online/💤 desconectado), escolha de avatar (16 opções, sem repetição) e reações. No **⋯** de cada jogador o host pode **passar o host** ou **remover da sala** (quem é removido não consegue voltar com o mesmo aparelho). Só o host altera as configurações:
   - **Como vocês vão jogar?**: ⌨️ *modo texto* (padrão: cada um digita a pista) ou 📞 *Estamos em chamada* (as pistas são faladas)
   - **Discussão** (só no modo texto): 💬 *chat no app* ou 🗣️ *por voz* (o chat some)
   - **Categorias**: uma, várias ou 🎲 todas as 34 — a cada jogo o servidor sorteia uma das escolhidas. **Só o host vê** as categorias e quantas palavras **ninguém da sala viu ainda** (veja [sem repetir](#sem-repetir-palavra-entre-uma-noite-e-outra)). Se o host escolher uma só e for sorteado impostor, ele já sabe a categoria: vale escolher várias
   - **Impostores**: 1, ou 2 quando a sala tem 6 jogadores
   - **Modo do impostor**: 🙈 *sem palavra* ou 🎭 *palavra parecida* (ex.: lasanha em vez de pizza)
   - **Ajuda do impostor** (modo sem palavra): 🔥 *nenhuma* ou 🍀 *nº de letras* da palavra. A categoria ele nunca vê
   - **Mais opções**: 1 ou 2 **voltas de pistas** antes da discussão, **votos secretos** (só a contagem aparece) e **partida até 10/15/20 pontos** (o primeiro a chegar é o campeão 👑 e o placar zera na próxima partida)

   Quem não é host vê o resumo **Regras da partida** (um quadradinho por regra, que muda na hora quando o host mexe em algo). No lugar da categoria aparece só "🤫 Categoria secreta".
3. **Carta** — carta fechada "TOQUE PARA REVELAR", animação de virada, 🟢 INOCENTE + palavra ou 🔴 IMPOSTOR. Palavra com mais de um sentido vem explicada: "Cruzeiro (time)". Depois, "Toquei e vi". O botão 🃏 no topo deixa espiar a carta durante o jogo. O host vê quem já olhou a carta e toca em **Começar as pistas**.
4. **Pistas** — ordem sorteada exibida a todos, vez atual em destaque.
   - **Modo texto**: **uma palavra**; o servidor bloqueia a palavra secreta e variações (maiúsculas, acentos, plural, diminutivo, erro de digitação, partes de palavras compostas) e pistas repetidas.
   - **Em chamada**: não existe campo para digitar. Na sua vez aparece "Fale a sua pista na chamada" e um botão grande **Já falei** (*I've spoken*), que passa a vez para o próximo.
   - O host pode **pular a vez** de quem travou ou caiu, **encerrar as pistas agora**, pedir **mais uma volta** (quantas quiser) ou **ir para a discussão**.
5. **Discussão** — chat em tempo real (avatar + nome, aviso de novas mensagens, limite de 200 caracteres, anti-spam) ou conversa por voz. Cada um pode marcar **"Pronto para votar"**: é só um aviso para o host (`3/5 prontos`), nada começa sozinho. O host toca em **Abrir votação** ou **Pular votação**.
6. **Votação** — cards clicáveis com as pistas de cada jogador + opção **⏭️ Pular voto**, voto confirmado e **oculto**. O host acompanha quantos votaram e toca em **Revelar os votos** quando quiser (se faltar alguém, o app avisa quem) — ou pula a votação ali mesmo, e os votos já dados são descartados sem aparecer. Todos os votos são revelados juntos, com o carimbo **ELIMINADO**; o host toca em **Continuar**.
7. **Fim da rodada** — se ninguém saiu (o "pular" teve mais votos, **empate no topo**, ninguém votou ou o host pulou a votação), aparece a tela "E agora?" e o host escolhe:
   - 🔁 **Outra rodada**: mesma palavra e mesmo impostor, pistas novas. Sem limite de rodadas.
   - 🏁 **Encerrar o jogo**: revela o impostor e a palavra. Se o impostor sobreviveu a pelo menos uma votação, ele escapou (+3); se nunca houve votação, ninguém pontua.
8. **Última chance** — se o impostor for eliminado, ele tem **uma tentativa** de adivinhar, sem pressa. No modo texto ele digita (acento, caixa, plural e erro de digitação não importam — mas outra palavra do jogo não vale: "Cabra" não acerta "Cobra"; vale em qualquer idioma). Em chamada ele fala e o host marca **Acertou** ou **Errou** (se preferir, pode digitar). Se ele não quiser palpitar, o host encerra.
9. **Resultado** — suspense "O IMPOSTOR ERA…", revelação, tela cheia de **VITÓRIA!** / **DERROTA** (com confete 🎉), botão **📸 Compartilhar resultado** (gera uma imagem com o placar), palavra e palavra do impostor, pontos do jogo com animação, **placar** estilo leaderboard (🥇🥈🥉, você, maior pontuação, vitórias) e **estatísticas** por jogador (toque no nome). Host: **Novo jogo** (mesmos jogadores e configurações, palavra e impostor novos) ou voltar ao lobby. Todos: **Sair da sala**.

O host também pode **cancelar o jogo** a qualquer momento (🚪 no topo): todos voltam ao lobby, sem pontos e sem revelar nada.

| Resultado | Pontos |
|---|---|
| Grupo elimina o impostor | **+2** para cada inocente |
| Impostor escapa (o grupo eliminou um inocente, ou o host encerrou depois de uma votação) | **+3** para o impostor |
| Impostor eliminado, mas adivinha a palavra | **+2** para o impostor, 0 para o grupo |
| Host encerra sem ter havido votação | ninguém pontua |

Estatísticas (enquanto a sala existir): pontos, vitórias, jogos, vezes como impostor, impostores descobertos (votou no impostor), fugas, vitórias roubadas e partidas vencidas.

### Extras para jogar em grupo

- **Reações ao vivo** (😂 🤔 🤨 😱 🤡 👏): flutuam na tela de todo mundo, com o nome de quem mandou. Aparecem no lobby, na discussão por voz, na revelação dos votos, no fim da rodada, na última chance e no resultado. Têm um freio contra spam (e spam de reação nunca derruba ninguém).
- **Notas de suspeita**: na discussão, toque num jogador para marcar 🤔 suspeito ou ✅ confio. As marcas aparecem nos cards da votação e ficam **só no seu aparelho** (o servidor nem fica sabendo).
- **Quem está pronto**: a fileira de jogadores mostra quem já viu a carta, marcou "pronto" ou votou — informação para o host decidir a hora de seguir.
- **Resenha no resultado**: "Como foram as votações" (cada rodada, quem saiu, a contagem e — se os votos não forem secretos — quem votou em quem) e **Destaques da sala** (👑 Rei da sala, 🕵️ Detetive, 🎭 Mestre do disfarce, 🦹 Ladrão de vitória, 🐑 Bode expiatório, 😈 Cara de impostor).
- **Servidor acordando**: no plano grátis o servidor dorme sem jogadores; o jogo mostra "Acordando o servidor…" com um contador e conecta sozinho quando ele volta.

### Ajustes pessoais (⚙️)

Ficam salvos só no aparelho de cada jogador: **idioma**, **tema de cores**, **efeitos sonoros**, **música de fundo** (gerada na hora, muda de clima em cada fase: calma no lobby, tensão nas pistas/votação, suspense na revelação), **vibração**, **palavras já vistas** (quantas o aparelho lembra, com botão para esquecer), **instalar como app** e **rever o tutorial**.

### Instalar como app (PWA)

- **Android / Chrome / Edge**: botão **📲 Instalar como app** na tela inicial (ou em ⚙️ Ajustes).
- **iPhone (Safari)**: Compartilhar → **Adicionar à Tela de Início** (o jogo mostra o passo a passo).
- O app abre em tela cheia e a tela do celular **não apaga** durante a partida (Screen Wake Lock).
- O service worker (`client/public/sw.js`) guarda só a "casca" do app. Se o servidor demorar para responder (ex.: acordando no plano grátis), o jogo abre na hora e conecta sozinho quando o servidor voltar. O Socket.IO nunca passa pelo cache.
- Os ícones ficam em `client/public/icons` (para gerar de novo: `node scripts/make-icons.mjs`).

---

## Arquitetura

```
 Navegador (React)                         Servidor (Node)
┌──────────────────────────┐   Socket.IO   ┌──────────────────────────────────────┐
│ GameProvider (useReducer)│ ◀──────────── │ socketHandlers  validação + rate limit │
│  • guarda a última visão │  room:state   │        │                              │
│  • envia só intenções    │ ────────────▶ │ RoomManager  salas em memória, TTL    │
│ Telas por fase           │  eventos c/   │        │                              │
│ i18n: códigos → textos   │  ack          │ Room  máquina de estados autoritativa │
└──────────────────────────┘               │  host • votos • pontos • visões       │
                                           │ wordBank ← words.json, words.en.json  │
                                           └──────────────────────────────────────┘
```

- **Monorepo com npm workspaces**: `client/` (React 19 + Vite 7 + Tailwind 4 + Motion) e `server/` (Express 5 + Socket.IO 4). Sem banco de dados: o estado vive em memória.
- **Máquina de estados no servidor** (`server/src/room.js`): `lobby → reveal → clues → discussion → voting → voteReveal → (roundEnd → clues…) → lastChance → result`. Toda troca de fase é uma ação do host, conferida no servidor.
- **Visões por jogador**: a cada mudança o servidor monta uma visão filtrada para *cada* jogador (`viewFor`). Só o próprio jogador recebe sua carta. Várias mudanças no mesmo "tick" viram **um único envio**.
- **Sem cronômetros**: não existe prazo em nenhuma fase. A única espera do servidor é a do host que caiu (veja [reconexão](#como-funciona-a-reconexão)).
- **O servidor fala em códigos**: erros e avisos saem como `{ code, params }`; quem escreve a frase, no idioma de cada um, é o cliente (veja [Idiomas](#idiomas)).
- **Versão do protocolo**: o cliente se apresenta com um número (`PROTOCOL`, em `client/src/lib/socket.js`). Quem estiver com um app antigo guardado no celular recebe "O jogo foi atualizado! Recarregue a página" em vez de um jogo quebrado.
- **Chat** trafega como eventos incrementais (`chat:message`), não dentro do estado — o histórico vai só na (re)conexão.

### Eventos Socket.IO (cliente → servidor, todos com confirmação)

Resposta: `{ ok: true, … }` ou `{ ok: false, code, params }`.

**O que cada jogador faz** (nada disto muda a fase):

| Evento | Payload | Quem/quando |
|---|---|---|
| `room:create` | `{ clientId, nickname, avatar?, lang? }` | qualquer um |
| `room:join` | `{ clientId, code, nickname, avatar?, lang? }` | sala existente (reconecta se o `clientId` já estiver nela) |
| `room:resume` | `{ clientId, code, lang? }` | reconexão |
| `room:leave` | — | sair de vez |
| `player:avatar` | `{ avatar }` | qualquer jogador |
| `player:lang` | `{ lang }` | qualquer jogador, a qualquer momento (muda só a própria carta) |
| `card:seen` | — | participante, fase `reveal` |
| `clue:submit` | `{ text }` | jogador da vez, só no modo texto |
| `clue:spoken` | — | jogador da vez, só em chamada ("Já falei") |
| `chat:send` | `{ text }` | participante, fase `discussion`, só com o chat ligado |
| `discussion:ready` | — | participante (alterna) |
| `vote:cast` | `{ targetId }` | participante, uma vez |
| `vote:skip` | — | participante, uma vez (pular voto) |
| `guess:submit` | `{ text }` | só o impostor eliminado |
| `reaction:send` | `{ emoji }` | qualquer jogador da sala (lista fixa de emojis; limite próprio, sem "strike") |
| `words:seen` | `{ codes }` | qualquer jogador da sala, ao entrar/reconectar (códigos de 5 caracteres colados, até 600) |

**O que só o host faz** (os outros recebem `NOT_HOST`; fora da fase certa, `WRONG_PHASE`):

| Evento | Payload | Fase | Efeito |
|---|---|---|---|
| `settings:update` | `{ playMode?, discussionMode?, categories?, impostorCount?, impostorMode?, impostorHint?, clueRounds?, anonymousVotes?, targetScore? }` | lobby/resultado | muda as configurações |
| `game:start` / `game:playAgain` | — | lobby / resultado | sorteia palavra e impostor e distribui as cartas |
| `reveal:startClues` | — | `reveal` | começa as pistas |
| `clue:skipTurn` | `{ playerId }` | `clues` | pula a vez dessa pessoa (recusado se a vez já tiver mudado) |
| `clues:anotherLap` | — | `clues`, todos já deram a pista | mais uma volta |
| `clues:startDiscussion` | — | `clues` | abre a discussão |
| `discussion:startVoting` | — | `discussion` | abre a votação |
| `voting:skip` | — | `discussion` ou `voting` | pula a votação → fim da rodada |
| `voting:close` | — | `voting` | revela os votos |
| `voteReveal:continue` | — | `voteReveal` | última chance, resultado ou fim da rodada |
| `round:next` / `round:endGame` | — | `roundEnd` | outra rodada / encerra e revela tudo |
| `guess:judge` | `{ correct }` | `lastChance`, em chamada | diz se o palpite falado está certo |
| `guess:skip` | — | `lastChance` | encerra sem palpite |
| `game:toLobby` | — | resultado | todos voltam ao lobby |
| `game:end` | — | qualquer fase do jogo | cancela o jogo, sem pontos |
| `host:transfer` | `{ targetId }` | sempre | passa a coroa (jogador conectado) |
| `player:kick` | `{ targetId }` | lobby/resultado | remove da sala (quem estava online não volta com o mesmo aparelho; quem já tinha caído pode voltar pelo link) |

Servidor → cliente: `server:meta`, `room:state`, `chat:message`, `chat:history`, `chat:reset`, `notice`, `reaction`, `room:closed`, `room:kicked`, `session:replaced`.

---

## Estrutura de pastas

```
.
├── package.json            # workspaces + scripts (dev, build, start, test, simulate, visual)
├── Dockerfile · render.yaml
├── client/
│   ├── index.html · vite.config.js · .oxlintrc.json
│   ├── public/                                # favicon, ícones, manifest e service worker (PWA)
│   ├── src/
│   │   ├── main.jsx · App.jsx · index.css      # entrada, roteamento por fase, identidade visual
│   │   ├── i18n/                               # idiomas: locales/pt-BR.json, locales/en.json e o tradutor
│   │   ├── hooks/useGame.jsx                   # estado global + ações (GameProvider)
│   │   ├── hooks/useWakeLock.js                # tela sempre acesa durante a partida
│   │   ├── lib/                                # socket, identidade, sons, música, temas/ajustes, PWA, imagem de resultado,
│   │   │                                       # palavras já vistas (seenWords.js)
│   │   ├── components/                         # ui, Shell (topo/toasts/modais), HostBar (controles do host),
│   │   │                                       # LanguagePicker, Chat, Leaderboard…
│   │   └── screens/                            # Home, Lobby, Reveal, Clues, Discussion, Voting,
│   │                                           # VoteReveal, RoundEnd, LastChance, Result, Error
│   └── test/                                   # testes dos textos (i18n) e de formatação
├── server/
│   ├── src/
│   │   ├── index.js · app.js                   # boot, Express, Socket.IO, arquivos estáticos
│   │   ├── config.js                           # regras, limites, pontuação, avatares, versão do protocolo
│   │   ├── room.js                             # máquina de estados do jogo (fonte da verdade)
│   │   ├── roomManager.js                      # salas em memória, códigos, expiração
│   │   ├── socketHandlers.js                   # eventos → validação → rate limit → sala
│   │   ├── text.js                             # sanitização, regras de pista/palpite/apelido
│   │   ├── validation.js · rateLimiter.js · logger.js
│   │   ├── wordBank.js                         # carrega as palavras (e traduções) e sorteia, preferindo as inéditas
│   │   ├── wordCode.js                         # código curto de cada palavra (a memória dos celulares)
│   │   ├── words.json                          # banco de palavras em português (edite à vontade)
│   │   └── words.en.json                       # as mesmas palavras em inglês
│   └── test/                                   # testes unitários e de integração (node:test)
└── scripts/
    ├── simulate.mjs                            # simulação narrada: 6 jogadores, 2 idiomas, 4 jogos
    ├── visual-check.mjs                        # E2E visual com Playwright (6 dispositivos, 2 idiomas)
    ├── smoke-remote.mjs                        # robôs jogam no servidor publicado
    └── make-icons.mjs                          # gera os ícones do app a partir do logo
```

---

## Autoridade do servidor e segurança

O cliente **nunca decide nada**. Ele só envia intenções ("quero votar em X"); o servidor valida tudo e responde com a nova visão.

- **Sorteios** (impostor, palavra, categoria aleatória, ordem das pistas) usam `crypto.randomInt`.
- **Nada sensível vaza**: a palavra só vai na carta de quem pode vê-la; o impostor nunca recebe a palavra secreta (nem o código dela); inocentes nunca recebem a palavra do impostor; a lista de impostores só aparece no resultado; votos individuais só aparecem na revelação (durante a votação só "quem já votou").
- **A categoria é segredo**: a lista de categorias (e a contagem de palavras, que também a denunciaria) só vai para o host, e só no lobby. Durante o jogo **ninguém** a recebe — nem o host, que pode ser o impostor. Testes inspecionam **todos** os pacotes recebidos por cada jogador para garantir isso.
- **O ritmo é do host**: nenhum evento de jogador muda a fase, e cada ação do host só vale na fase certa. Um toque duplo (ou dois hosts durante a troca de cargo) nunca pula duas fases.
- **Identidade**: o jogador é identificado pelo socket vinculado no servidor — não existe campo "playerId" confiável vindo do cliente, então ninguém envia pista/voto em nome de outro. O `clientId` de reconexão é secreto e nunca é enviado a outros jogadores (eles só veem um id público).
- **Validação de payloads** (`validation.js`): objeto simples, campos tipados, enums para configurações, regex para código/ids, tamanho máximo; campos extras são descartados.
- **Regras de fase**: cada ação checa fase, host, participante, vez, modo (texto/chamada), voto único, auto-voto, alvo válido.
- **Sanitização**: remove caracteres de controle, zero-width e bidi overrides; colapsa espaços; limita tamanho. O React escapa tudo na renderização (sem `dangerouslySetInnerHTML`).
- **Limites anti-abuso**: rate limit por socket (token bucket; chat mais restrito), pacote máximo de 4 KB, limite de conexões por IP, limite de salas, eventos desconhecidos/invalidos contam "strikes" e o socket abusivo é desconectado.
- **Erros amigáveis**: o cliente só recebe `{ ok: false, code, params }` e mostra a frase no idioma do jogador — nunca stack trace. No front, um Error Boundary evita tela branca.
- Cabeçalhos básicos de segurança (`nosniff`, `X-Frame-Options: DENY`) e sem `X-Powered-By`.

---

## Como funciona a reconexão

1. Na primeira visita, o navegador gera um **`clientId` aleatório** (secreto) e salva no `localStorage`, junto com o código da sala atual.
2. Ao abrir o jogo (ou quando o Socket.IO reconecta sozinho), o cliente envia `room:resume { clientId, code }`.
3. O servidor encontra o jogador pelo `clientId` e **reaproveita o mesmo jogador**: mesmo id público, mesma carta/papel, mesma pontuação, mesmo lugar na ordem. Nada é duplicado. O histórico do chat é reenviado.
4. Se o mesmo jogador abrir em outra aba/dispositivo, a sessão antiga recebe "Jogo aberto em outro lugar" (com opção de voltar).
5. Enquanto está desconectado, o jogador aparece como 💤. Nada anda sem o host: se for a vez dele nas pistas, o host pode esperar ou **pular a vez**.
6. **Host**: se o host cair, depois de **20 s** o cargo passa automaticamente para o próximo jogador conectado (todos veem "👑 Fulano agora é o host") — sem isso o jogo ficaria parado. Os 20 s dão tempo de trocar de app no celular (abrir o Discord, por exemplo) e voltar sem ninguém perceber. Quando ele volta, **a coroa volta para ele**, mesmo que já tenha passado adiante. Só não volta se foi dada de propósito ("passar a coroa") ou se ele saiu pela porta 🚪, caso em que a troca é imediata e definitiva.
7. **Várias abas**: cada aba segura sua identidade com a Web Locks API. A primeira aba usa o `clientId` principal; abas extras simultâneas ganham uma identidade própria (no `sessionStorage`) — por isso dá para testar vários jogadores no mesmo navegador e, ainda assim, fechar e reabrir o navegador volta para o mesmo jogador.
8. Salas sem atividade por **30 minutos** são removidas da memória (com um jogo rolando e alguém conectado a sala nunca expira, demore o quanto demorar); quem tentar voltar vê a tela "Sessão expirada".

---

## Idiomas

O jogo vem em **português (pt-BR)** e **inglês (en)**. A escolha é **de cada jogador**: fica na tela inicial e em ⚙️ Ajustes, vale só para aquele aparelho e pode mudar no meio do jogo sem afetar ninguém. Na primeira visita o jogo segue o idioma do navegador (português ou inglês; outro idioma cai no inglês). Quem já jogava antes continua em português.

- **Textos da tela**: `client/src/i18n/locales/pt-BR.json` e `en.json` (~660 textos cada). Nenhum texto fica escrito dentro dos componentes — um teste lê o código e falha se achar algum.
- **Erros e avisos**: o servidor manda só o código (`NICK_TAKEN`, `playerLeft`…) e cada cliente mostra a frase no seu idioma. Numa sala misturada, o mesmo aviso aparece em português para um e em inglês para outro.
- **Palavra secreta**: vem no idioma de cada um (`words.en.json`). Numa sala misturada só saem palavras que existem nos dois idiomas; as muito brasileiras (*Cafuné*, *Saci*, novelas…) saem só quando todo mundo joga em português.
- **Pistas**: o bloqueio de pista vale para a palavra nos dois idiomas ("pizzas" é recusada para quem joga em inglês também). O palpite do impostor vale em qualquer idioma.

### Acrescentar um idioma

1. Copie `client/src/i18n/locales/en.json` para, por exemplo, `es.json` e traduza os textos (mantenha `{variáveis}` e `<b>`).
2. Em `client/src/i18n/index.js`, importe o arquivo e acrescente **uma linha** em `LANGUAGES`.
3. (Opcional) Crie `server/src/words.es.json` no formato do `words.en.json`: o servidor acha o arquivo sozinho. Sem ele o jogo funciona, mas a palavra secreta aparece em português.
4. Rode `npm test`: ele aponta texto faltando, sobrando, vazio ou com variável diferente.

---

## Banco de palavras (`words.json`)

Arquivo: `server/src/words.json`. Pode ser editado sem mexer no código (reinicie o servidor).

```json
{
  "categories": {
    "comida": {
      "label": "Comida",
      "emoji": "🍕",
      "words": [
        { "word": "Pizza", "similar": "Lasanha" },
        { "word": "Brigadeiro", "similar": "Beijinho" }
      ]
    }
  }
}
```

- `word`: palavra secreta; `similar`: palavra parecida entregue ao impostor no modo 🎭.
- Categorias atuais (34): Comida, Animais, Futebol, Filmes, Objetos, Lugares, Geral, Profissões, Tecnologia, Jogos, Música, Marcas, Países, Esportes, Escola, Internet, Cultura Pop, Veículos, Roupas, Natureza, Brasil, Casa, Fantasia, Séries e novelas, Desenhos e animes, Heróis e vilões, Feriados e festas, Bebidas, Doces e sobremesas, Corpo humano, Espaço e ciência, História, Ações e Sentimentos — todas com **112 a 265 palavras** (**6.051** no total). Uma palavra secreta aparece em uma categoria só (fora 21 antigas com dois sentidos, como Bateria e Tênis).
- **Notas**: ninguém vê a categoria, então palavra com mais de um sentido se explica entre parênteses: `"Cruzeiro (time)"`, `"Vela (barco)"`, `"Queen (banda)"`. A nota aparece em letra menor na carta e no resultado; não conta como palpite, nem como pista proibida, nem no "nº de letras". Um teste impede que a nota repita o nome de uma categoria.
- **Inglês** (`words.en.json`): `"palavra do words.json": ["Word", "Similar"]`. Palavra sem tradução continua valendo, mas só sai quando todos na sala jogam em português. Se você acrescentar palavras novas só no `words.json`, tudo continua funcionando.
- Para criar uma categoria nova, adicione uma chave (letras/números, começando com minúscula, ex.: `desenhos`). Ela aparece automaticamente no seletor de categorias do host (para o nome sair em inglês, acrescente a categoria com `label` no `words.en.json`).
- O servidor valida o arquivo ao iniciar: entradas sem par, pares iguais ou palavras repetidas são ignoradas com um aviso no log; categorias com menos de 10 palavras válidas são puladas. Um teste garante 100+ palavras por categoria (o `_leia-me` no topo do arquivo resume as regras).
- Palavras já sorteadas não se repetem na mesma sala até a categoria acabar — e, entre noites diferentes, o jogo evita as que alguém do grupo já viu (abaixo).
- Dica para bons pares: parecidos o bastante para o impostor conseguir blefar, diferentes o bastante para gerar suspeita (ex.: *Nescau/Toddy*, *Violão/Guitarra*, *Suíça/Suécia*).

### Sem repetir palavra entre uma noite e outra

As salas vivem só na memória do servidor (e somem após 30 min paradas), então o servidor não sabe o que vocês jogaram ontem. Quem lembra é **cada celular**:

1. Toda palavra que aparece para você (na sua carta e no resultado) vira um **código curto de 5 caracteres** (`wordCode.js`, no servidor: tira nota, acento, caixa e espaços e aplica um hash FNV-1a). O código é o mesmo em qualquer idioma. O aparelho guarda os **600 mais recentes** no `localStorage` — só os códigos, nunca as palavras.
2. Ao entrar (ou reconectar) numa sala, o celular manda essa lista (`words:seen`) e a sala junta as listas de todo mundo (até 5.000 códigos). A palavra de cada jogo também entra na lista da sala.
3. No sorteio, o servidor escolhe uma categoria que ainda tenha palavras **que ninguém da sala viu** e sorteia uma delas. Só quando as inéditas acabam ele aceita uma já vista — e continua sem repetir na mesma sala.
4. O lobby mostra, só para o host, "🆕 N palavras que ninguém daqui viu ainda"; com menos de 15, aparece um aviso para escolher mais categorias.
5. Em ⚙️ Ajustes → 🧠 Palavras dá para ver quantas palavras o aparelho lembra e **esquecer** tudo.

Se você editar uma palavra no `words.json`, ela ganha um código novo e volta a contar como inédita (acrescentar ou mudar só a nota não muda o código).

---

## Testes

```bash
npm test            # 140 testes: unitários + integração (servidor real + clientes Socket.IO) + textos dos idiomas
npm run simulate    # simulação narrada: 6 jogadores (3 em português, 3 em inglês), 4 jogos completos
npm run visual      # build + E2E visual com Playwright em 6 dispositivos (gera ./screenshots)
SWAP_LANGS=1 npm run visual   # o mesmo, com o idioma de cada aparelho trocado (./screenshots-swap)
ONLY=cantos npm run visual    # só os "cantos difíceis" (~1 min)
npm run lint        # oxlint no front
npm run check       # lint + testes + build + simulação
npm run smoke -- https://seu-jogo.onrender.com   # 6 robôs jogam no servidor publicado
```

Os testes de integração cobrem:

- **Ritmo do host** (`host.test.js`): nada avança sozinho, mesmo com todo mundo pronto ou todos os votos dados; nenhum convidado consegue mudar a fase; toque duplo não pula duas fases; pular a vez, outra volta, encerrar as pistas, abrir/pular/encerrar a votação, outra rodada (várias seguidas), encerrar com e sem votação, encerrar sem palpite, cancelar
- **Modo chamada** (`call.test.js`): "Já falei" passa a vez na ordem e só para quem está na vez; pista digitada e chat recusados; toque duplo; vez pulada pelo host; duas voltas; palpite falado que o host marca certo ou errado; o modo texto continua igual
- **Categoria secreta** (`theme.test.js`): inspeciona todos os pacotes de todos os jogadores no lobby, no jogo inteiro, no resultado e nos avisos — inclusive quando a coroa passa para o impostor no meio do jogo
- **Idiomas** (`language.test.js` e `client/test/i18n.test.js`): sala misturada, troca de idioma no meio do jogo, palavras sem tradução, regras de pista e palpite em inglês, `words.en.json` completo; as duas traduções com as mesmas chaves e variáveis, nenhuma chave sobrando ou faltando, nenhum texto solto nas telas, todo erro e aviso do servidor com texto nos dois idiomas
- **Fluxo completo com 6 jogadores** e **pontuação**: grupo acerta (+2 cada), impostor escapa (+3), impostor que adivinha (+2), encerrado sem votação (0), estatísticas
- **Votação**: "pular" vencendo, empate, empate com o "pular", ninguém votando, votos secretos
- **Social**: reações (só para a própria sala, só emojis da lista, spam limitado sem desconectar), host removendo jogador, passando a coroa e "bode expiatório"
- **Reconexão** em todas as fases (mesmo id, papel, palavra, pontos e histórico do chat; sem duplicar), outra aba assumindo a sessão, saída definitiva
- **Troca de host**: queda com transferência, host que volta recupera a coroa (mas não se ela foi dada de propósito ou se ele saiu da sala), refresh rápido não troca, saída imediata
- **Validações e segurança**: sala cheia, inexistente, código inválido, apelido duplicado, menos de 3 jogadores, eventos e payloads inválidos, auto-voto, voto duplo, pista fora da vez; nenhum pacote vaza a palavra, o `clientId` de outro jogador ou a lista de impostores antes da hora; app antigo recebe o aviso para recarregar
- **Anti-abuso**: rate limit do chat, mensagem grande demais, pacote > 4 KB, flood de eventos, limite de conexões por IP
- **Expiração** de sala inativa (e sala com jogo rolando que não expira) e **carga**: 20 salas simultâneas
- **Palavras**: sorteio preferindo inéditas, memória dos celulares, notas entre parênteses, regras de texto (`pizza/Pizza/pizzas/piza/pizzaria` bloqueadas, `forno/queijo/Itália` aceitas, `bolacha` não é bloqueada por `bola`; `cabra` ≠ `Cobra`)

O teste visual (`scripts/visual-check.mjs`) joga pela interface com iPhone SE, iPhone Pro Max, Android, Android pequeno, iPad e desktop — **metade em português e metade em inglês, cada aparelho com um tema de cores**. Passa pelo tutorial, ajustes, seletor de categorias, "mais opções", QR code, remoção de um visitante, jogos em modo texto e em chamada, votação pulada, várias rodadas, jogo encerrado pelo host, palpite falado, votos secretos, imagem de compartilhar e o aviso de servidor acordando. No fim vêm os **cantos difíceis**: celular de 320px, celular deitado, apelido de 16 letras, as palavras mais compridas do banco, "KKKK…" no chat e gente caindo no meio do jogo. Tira ~220 screenshots e falha se encontrar erro no console, scroll horizontal, qualquer coisa passando da margem, botão cortado, alvo de toque menor que 40px, **texto no idioma errado**, **fase que andou sozinha** ou **a categoria na tela (ou nos pacotes) de quem não devia ver**. Se o Playwright não tiver navegador, rode `npx playwright install chromium` (ou defina `CHROMIUM_PATH`).

---

## Variáveis de ambiente

Servidor (`server/.env.example`):

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3001` | Porta HTTP |
| `NODE_ENV` | `development` | `production` (ou `npm start`) ativa cache estático e CORS de mesma origem |
| `CLIENT_ORIGIN` | — | Origens permitidas no CORS (vírgula). Só se o front estiver em outro domínio |
| `TRUST_PROXY` | — | `1` atrás de proxy (Render, Railway, Fly, Nginx) para ler o IP real |
| `ROOM_TTL_MINUTES` | `30` | Inatividade até a sala expirar |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent` |
| `MAX_ROOMS` | `2000` | Máximo de salas simultâneas |
| `MAX_CONNECTIONS_PER_IP` | `30` | Conexões simultâneas por IP |
| `HOST_GRACE_MS` | `20000` | Quanto tempo esperar o host que caiu antes de passar o cargo adiante |
| `WORDS_FILE` | `server/src/words.json` | Caminho alternativo do banco de palavras (as traduções são procuradas na mesma pasta: `nome.en.json`) |

Cliente (`client/.env.example`):

| Variável | Descrição |
|---|---|
| `VITE_SERVER_URL` | URL do servidor quando o front é hospedado separado (ex.: Vercel + Render). Em dev e no deploy único não é necessário. |

---

## Deploy

O jeito recomendado é **um único serviço Node** que builda o React e serve front + Socket.IO na mesma origem (sem CORS, WebSocket direto).

> ⚠️ O estado das salas fica na memória do processo. Rode **uma instância só** (sem escalar horizontalmente). Para várias instâncias seria preciso sticky sessions + um adapter compartilhado (ex.: Redis), fora do escopo deste projeto.

### Render (recomendado, tem plano gratuito)

Com o projeto no GitHub, o botão abaixo cria tudo sozinho a partir do `render.yaml` (troque `SEU-USUARIO/SEU-REPO` pelo seu repositório público):

`https://render.com/deploy?repo=https://github.com/SEU-USUARIO/SEU-REPO`

1. Suba o projeto para o GitHub.
2. No Render: **New → Blueprint** e selecione o repositório (usa o `render.yaml`), **ou** **New → Web Service** com:
   - Build: `npm ci && npm run build`
   - Start: `npm start`
   - Variáveis: `NODE_VERSION=22`, `TRUST_PROXY=1`, `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
   - Health check: `/health`
3. Abra a URL gerada e compartilhe com os amigos. (No plano gratuito o serviço "dorme" sem uso; a primeira visita demora alguns segundos.)

### Railway / Fly.io / VPS com Docker

```bash
docker build -t impostor .
docker run -p 3001:3001 -e TRUST_PROXY=1 impostor
```

O `Dockerfile` faz o build do front e gera uma imagem enxuta só com o servidor e o `client/dist`. No Railway basta conectar o repositório (ele detecta o Dockerfile). No Fly.io: `fly launch` e `fly deploy`.

### Front e back separados (opcional)

Front estático (Vercel/Netlify) com `VITE_SERVER_URL=https://seu-back.onrender.com` e back com `CLIENT_ORIGIN=https://seu-front.vercel.app`.

---

## Decisões de design

- **Sem cronômetro**: quem conhece o ritmo da mesa é o host. "Pronto", "vi a carta" e os votos dados são informação para ele, nunca gatilho.
- **Pular voto e empates** (regra estilo "Among Us"): só sai quem tiver mais votos que todo mundo *e* que o "pular". Empate no topo, "pular" vencendo ou ninguém votando = ninguém sai, e o host decide se tem outra rodada. Quem não votou antes de o host revelar simplesmente não conta.
- **Encerrar sem votação não dá pontos**: se o host pudesse encerrar e valer como fuga, ele daria +3 ao impostor (ou a si mesmo) sem ninguém ter tido chance de votar.
- **Em chamada o app não guarda as pistas**: só quem já falou. A conversa também é na chamada, então o chat fica desligado.
- **Categoria escondida até do host durante o jogo**: ele pode ser o impostor. Por isso as antigas ajudas "normal" e "fácil", que mostravam a categoria, saíram.
- **2 impostores** só com 6 jogadores. Eliminar um deles encerra o jogo com a pontuação normal; se o eliminado acertar a palavra, os dois impostores ganham +2. Impostores não sabem quem é o outro.
- **Modo palavra parecida**: o impostor sabe que é o impostor e recebe a palavra parecida para blefar (por definição, ela dá uma ideia do assunto; para o máximo de dificuldade use *sem palavra*). A pista dele não pode ser a própria palavra; a palavra secreta nunca é usada para validar a pista do impostor (senão o bloqueio revelaria a palavra).
- **Pistas repetidas** na mesma rodada são recusadas, para forçar pistas novas.
- **Chat só na discussão**, apenas para quem está no jogo, e só com o chat ligado (por voz ou em chamada o servidor recusa mensagens).
- **Quem entra no meio da partida** (ou estava desconectado quando ela começou) assiste como espectador e joga a partir do próximo jogo.
- **Saídas no meio do jogo**: se um inocente sai, o jogo segue; se o impostor sai (ou sobram menos de 3), o jogo é cancelado sem pontos e todos voltam ao lobby.
- **Sala cheia**: se houver alguém desconectado há mais de 2 minutos no lobby, a vaga é liberada para quem está entrando.
- **Espaço**: salas vazias são apagadas na hora; inativas por 30 min são removidas pelo "varredor".
- **Memória de palavras no celular**: continua sem banco de dados — cada aparelho guarda só códigos curtos das palavras que viu e manda para a sala ao entrar. Quem joga sempre no mesmo celular não recebe palavra repetida enquanto houver inéditas nas categorias escolhidas (o aparelho lembra as 600 mais recentes — centenas de partidas).
- **Remover jogador** só no lobby/resultado (no meio do jogo atrapalharia); o `clientId` removido fica bloqueado naquela sala.
- **Build**: as bibliotecas ficam num arquivo `vendor` separado do código do jogo, então numa atualização o navegador baixa de novo só a parte que mudou; o QR code é carregado só quando alguém abre o QR.
