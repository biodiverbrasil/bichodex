# Manutenção

Receitas para as mudanças mais comuns e a lista de pontos frágeis conhecidos.

Antes de terminar qualquer mudança: `npm run build` (faz a checagem de tipos), `npm test` (testes do `storage.ts` e do `mudanca.ts`) e um teste em `npm run dev`. O GitHub Actions roda o build e os testes a cada push e pull request (`.github/workflows/ci.yml`); ele **não publica** o site: o deploy continua manual. O `localStorage` do servidor local pode ter dados de teste; se for mexer neles, exporte um backup antes (aba Minha dex).

## Publicar (deploy)

```sh
npm run deploy
```

Gera o `dist/` e publica no Cloudflare Pages do biodiverbrasil (`scripts/publicar.mjs`, projeto `bichodex`). Precisa de `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` no `.env` da raiz. O site fica em <https://bichodex.biodiverbrasil.com.br/>. Quem está com o app aberto recebe a versão nova sozinho (ver [aviso de atualização](dados-e-apis.md)).

Primeira vez: criar o projeto (`npx wrangler pages project create bichodex --production-branch=main --force`; sem o `--force`, o wrangler desvia para Workers) e ligar o domínio no painel da Cloudflare (projeto → Custom domains).

## Mudar o site de endereço

Os dados de quem já usa passam sozinhos para o endereço novo (ver [Mudança de endereço](dados-e-apis.md#mudança-de-endereço)), desde que a ordem seja esta:

1. Trocar o endereço em: `src/enderecos.ts` (`SITE_URL`), `biodiversigames/shared/common.js` (`bichodexUrl`; `npm run jogos` copia para os três jogos), `package.json` (`deploy`), `README.md`, `biodiversigames/README.md`, `docs/biodiversigames.md` e este arquivo. Com domínio próprio no GitHub Pages, criar `public/CNAME`.
2. Conferir que a origem antiga está em `ORIGENS_ANTIGAS` (`src/enderecos.ts`).
3. Publicar no endereço novo e testar.
4. Só então pôr a página de `endereco-antigo/` no endereço antigo (passos no `LEIA-ME.md` de lá).

## Mudar o formato de um dado salvo

Vale para qualquer mudança no que fica no `localStorage` com o prefixo `bichodex:` (campo obrigatório novo, chave renomeada, tipo diferente). Quem já usa o app não pode perder a dex, e backups antigos precisam continuar entrando.

1. Em `src/storage.ts`, some 1 em `VERSAO_DO_FORMATO` e descreva a versão nova no comentário dela.
2. Escreva a função `migrarV<n>paraV<n+1>`, que recebe os dados da versão anterior (chaves sem o prefixo, valores já decodificados) e devolve os da nova, e acrescente no **fim** de `MIGRACOES`. Nunca altere uma migração que já foi publicada.
3. Ajuste o validador da chave em `VALIDADORES` (chave nova precisa de validador novo).
4. Em `src/storage.test.ts`, acrescente um teste da migração com dados no formato anterior.
5. Atualize a tabela de versões e a de chaves em [Dados e APIs](dados-e-apis.md).

Campo **opcional** novo não precisa de versão nova: basta o validador aceitar a falta dele (como `best` em `progress` e `ended` em `trail`).

## Data comemorativa nova

Há três listas, conforme o tipo de data:

| A data é... | Onde | Formato |
|---|---|---|
| Sobre um animal/planta (Dia do Pinguim) | `src/specialDays.ts`, `SPECIAL_DAYS` | `{ name, group, emoji, taxonId, month, ... }` |
| De outro assunto, com um bicho associado (Dia do Farmacêutico → jararaca) | `src/associatedDays.ts`, `ASSOCIATED_DAYS` | mesmo formato + `reason` (frase explicando a ligação) |
| Só um lembrete em texto, sem bicho | `src/reminders.ts`, `REMINDERS` | `'MM-DD': ['Nome da data']` (dois dígitos) |

A regra de data é uma destas:

```ts
{ ..., month: 4, day: 25 }                       // dia fixo
{ ..., month: 2, weekday: SATURDAY, nth: 3 }     // 3º sábado de fevereiro
{ ..., month: 3, weekday: WEDNESDAY, nth: -1 }   // última quarta de março
{ ..., easter: true }                            // Páscoa
```

`taxonId` é o número do táxon no iNaturalist (o número no fim de `inaturalist.org/taxa/<número>`). Confira, porque um id errado abre a ficha de outro ser vivo. Se houver `day`, a regra móvel é ignorada. Para ver como fica, abra o app com `?data=AAAA-MM-DD`.

## Tema novo

1. Em `src/themes.ts`, acrescente o id em `ThemeId` e uma entrada em `THEMES` com `label`, `emoji`, descrição, `chrome` (cor da barra do navegador), `swatch` (amostra no seletor), `displayFont`/`displayWeight` e `card` (cores do cartão de conquista, que é canvas e não lê CSS).
2. No CSS (`themes.css` ou `themes-ousados.css`), crie `:root[data-theme='<id>'] { ... }` redefinindo os tokens de `:root` em `styles.css` (`--bg`, `--surface`, `--ink`, `--brand`, `--line`, `--font-display`...). Acrescente ajustes de forma se quiser.
3. Teste no modo **suave**: os enfeites novos (imagens de fundo, sombras, `::before`/`::after`) precisam cair nos seletores que o bloco suave de `views.css` já anula, ou ser acrescentados a ele.
4. Fonte nova: `npm install @fontsource/<fonte>` e importe em `src/main.tsx`.

## Categoria nova

Acrescente em `CATEGORIES` (`src/categories.ts`) com `id`, `label`, `emoji`, `color` e o filtro: `iconic` (nome do grupo icônico do iNaturalist, como `Aves`) ou `taxonId`. Confira também `categoryOf`, que decide a categoria de cada espécie, e os números da categoria, que vêm de `fetchCategoryCounts` (só cobre grupos icônicos). Se a categoria entrar no rodízio das missões, inclua o id em `DAILY_GROUPS` (`src/missions.ts`): **todo id de lá precisa existir em `CATEGORIES`**.

## Conteúdo dos jogos diários

Veja "Adicionando conteúdo" no [README do Biodiversigames](../biodiversigames/README.md#adicionando-conteúdo). Resumo:

1. Edite `biodiversigames/tools/puzzles/<jogo>.mjs` (o cabeçalho de cada arquivo explica o formato).
2. De dentro de `biodiversigames/`, rode `node tools/build-<jogo>.mjs` e leia os avisos `!` no console (correções de nome feitas pelas APIs).
3. Confira o `data.js` gerado e rode `npm run dev` para jogar.

Acrescente **no fim e em lotes**: mudar a quantidade de puzzles reembaralha todos os dias seguintes. Para dados novos das APIs, apague `biodiversigames/tools/.cache/`.

## Jogo novo na aba Jogos

- **Jogo React** (como o 2048): crie o componente em `src/components/` e uma entrada em `GAMES` (`src/components/Games.tsx`).
- **Jogo do Biodiversigames** (HTML puro): crie a pasta em `biodiversigames/<id>/` seguindo o modelo dos outros (`index.html`, `game.js`, `style.css`, `data.js`) e acrescente o id em **três** lugares: `GAMES` de `scripts/copiar-jogos.mjs`, `GAMES` de `biodiversigames/tools/package.mjs` e `GAMES` de `Games.tsx` (com `src`). Use uma chave de `localStorage` própria (`<id>:...`).

## Página de privacidade

`public/privacidade.html` é uma página solta, com link na tela de boas-vindas e no rodapé. **Serviço novo na CSP ou dado novo salvo ou enviado: atualize a página e a data dela no mesmo commit.**

## Malha dos municípios

`npm run municipios` baixa do IBGE os limites e os nomes e refaz `public/municipios-ibge.json`; o console lista os municípios que ainda não têm limite na malha. Rode quando o IBGE publicar uma malha nova e, depois, `npm test`.

## Ícones do app

`npm run icons` gera os PNGs a partir de `public/icon.svg` (config em `pwa-assets.config.ts`). Os nomes dos arquivos estão escritos à mão em `public/manifest.webmanifest` e no `index.html`; se mudarem, atualize os dois.

## Código compartilhado dos jogos

Edite só `biodiversigames/shared/` (`common.js`, `base.css`). As cópias em cada pasta de jogo são atualizadas por `npm run dev`/`build` ou por `node tools/package.mjs --sync`. `shared/` não pode ter subpastas.

## Pontos frágeis conhecidos

Coisas que funcionam hoje, mas quebram fácil ou têm comportamento que surpreende. O que está aqui não tem correção simples: depende de serviço externo, de decisão de produto ou de implementar um recurso novo (o motivo vai entre parênteses quando não é óbvio).

**Rede e imagens**
- Fotos em canvas dependem dos cabeçalhos CORS do CDN do iNaturalist (ver [Dados e APIs](dados-e-apis.md#fotos-em-canvas-cors)). Se mudarem, o cartão de conquista e o colorir quebram.
- `largeUrl` (troca `/medium.` ou `/square.` por `/large.` na URL da foto) depende do padrão de nomes do iNaturalist.
- O iNaturalist tem limite de requisições; a busca por nome dispara várias páginas seguidas.

**Código duplicado** (mudou num, mude no outro)
- A lista de jogos está em três lugares (ver "Jogo novo").

**Estado e dias**
- Sequência e missões só viram o dia ao abrir/recarregar o app (virar sozinho à meia-noite seria recurso novo).
- O rodízio da categoria do dia recomeça a cada ano (mudar a regra muda a categoria de todo mundo: decisão de produto).
- Medalhas de avistamento somem se a pessoa desmarcar espécies; as de sequência ficam (decisão de produto: guardar medalhas exigiria um dado novo salvo).
- Depois da primeira busca por nome, `bulk` não volta a falso: a lista segue em páginas de 500 até recarregar. É de propósito: voltar para páginas pequenas mudaria `perPage` e recarregaria a lista do começo.
- O bicho do dia guarda um único local no cache; trocar de local e voltar refaz a busca (só custa uma requisição).

**Bicho 2048**
- "Continuar no infinito" muda só `game.mode` (a etiqueta acompanha); "Novo jogo" recomeça no modo escolhido no início, que continua em `mode`.
- A partida não é salva (recurso novo).

**Mapa**
- Mostra no máximo os 200 registros mais recentes.

**Dados salvos**
- Versão antiga do app sobre dados de um formato mais novo: a partir desta versão o app mostra só a tela "versão antiga" e o `storage.ts` não grava nada (ver [Dados e APIs](dados-e-apis.md#versão-do-formato-e-validação)). Os pacotes publicados **antes** dessa trava (formato 2 ou anterior, ainda em cache em algum aparelho) não a têm: sobre dados de um formato 3 ou maior, o `load` deles pode mandar para `:corrupt` uma chave que não reconhecem e gravar o padrão. Leve isso em conta ao criar o formato 3.
- Uma aba antiga que já estava aberta quando outra aba migrou os dados para um formato mais novo para de gravar em silêncio: não há aviso na tela até a página recarregar (o `UpdatePrompt` recarrega sozinho fora dos jogos).
- Chave com valor ilegível cuja cópia `:corrupt` não coube (cota cheia): o `save` não grava nessa chave até a cópia caber, e a pessoa não é avisada de que as mudanças não estão sendo salvas (ver [Dados e APIs](dados-e-apis.md#versão-do-formato-e-validação)).
- As cópias `bichodex:<chave>:corrupt` e `:corrupt:<momento>` não têm tela: só dá para ver e recuperar pelas ferramentas do navegador. Nada as apaga, então ocupam espaço até alguém remover à mão.
- Não há detecção de "os dados sumiram" (o navegador apagou o `localStorage`): quem perde os dados cai na tela de boas-vindas, que oferece importar a cópia.

**Infra**
- O CI (`ci.yml`) só confere build e testes. O deploy segue manual por `npm run deploy` (Cloudflare Pages).
- Para limpar o cache do `sw.js` de todos, troque o nome `bichodex-v1`.
- `updates.ts` depende do padrão `assets/index-*.js` no HTML.
- O cartão de instalação não aparece no Safari/iOS (lá não existe `beforeinstallprompt`).
- No build dos jogos, um nome inexistente (`inatTaxon`, `gbifMatch`, `ottIds`) interrompe o build inteiro. (O `data.js` só é regravado quando o conteúdo muda, então a data do cabeçalho não gera diff sozinha.)
- No build dos jogos, só a busca em observações filtra licença de foto; a foto padrão e as do táxon aceitam qualquer CC, inclusive NC (ver licenças no README do Biodiversigames). Continua assim porque restringir é decisão de licenciamento (e muda as fotos dos puzzles já publicados).
