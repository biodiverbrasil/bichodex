# Dados e APIs

## O que fica salvo no aparelho

Tudo passa por `load`/`save` de `src/storage.ts`, que gravam JSON no `localStorage` com o prefixo **`bichodex:`** e ignoram falhas (modo anônimo, cota cheia). O `load` confere o formato do que leu, e o `save` deixa de gravar em dois casos, para não cobrir dados que o app não conseguiu ler (ver [Versão do formato e validação](#versão-do-formato-e-validação)).

| Chave | Quem grava | Conteúdo |
|---|---|---|
| `bichodex:place` | App | `{ lat, lng, label }` (coordenadas arredondadas, ~1 km) |
| `bichodex:radius` | App | raio em km (padrão 10) |
| `bichodex:seen` | App | `number[]`: ids avistados, na ordem da marcação |
| `bichodex:zoo` | App | ids vistos em zoológico |
| `bichodex:seenAt` | App | `{ [id]: "AAAA-MM-DDTHH:MM" }`: quando foi visto |
| `bichodex:progress` | App via `missions.ts` | sequência, recorde e missões do dia |
| `bichodex:trail` | App | trilha em andamento ou encerrada (`TrailState`; `ended` só existe depois de encerrar) ou `null` |
| `bichodex:daily` | `highlights.ts` | cache do bicho do dia (data, local, raio, espécie) |
| `bichodex:game2048` | `Game2048.tsx` | recorde `{ score, maxTile }` |
| `bichodex:theme`, `bichodex:intensity`, `bichodex:textSize` | `themes.ts` | aparência |

Chaves de controle (não são dados da pessoa e **não entram no backup**):

| Chave | Quem grava | Conteúdo |
|---|---|---|
| `bichodex:schemaVersion` | `storage.ts` (`migrarArmazenamento`, `restoreBackup`) | versão do formato salvo (hoje 2) |
| `bichodex:lastBackupAt` | `storage.ts` (`registrarBackupFeito`, `restoreBackup`) | data ISO da última cópia exportada ou importada (na importação, a data do arquivo, ou a de agora se a do arquivo estiver no futuro) |
| `bichodex:backupSnoozedAt` | `storage.ts` (`adiarLembreteDeBackup`) | data ISO em que a pessoa tocou em "Depois" no lembrete |
| `bichodex:migratedFrom` | `mudanca.ts` (`trazer`) | ids dos pacotes já trazidos do endereço antigo (até 10); a restauração de um backup não apaga |
| `bichodex:<chave>:corrupt` | `storage.ts` (`load`) | texto bruto de uma chave que estava ilegível ou fora do formato (a primeira vez) |
| `bichodex:<chave>:corrupt:<momento>` | `storage.ts` (`load`) | o mesmo, das vezes seguintes: `<momento>` é o `Date.now()` da cópia (com `-1`, `-2`... se o nome já existir) |

Os jogos do Biodiversigames rodam na mesma origem (iframe) e gravam no mesmo `localStorage`, mas **sem** o prefixo: `parentes:*`, `conexoes:*`, `onde-vive:*` (ver [Biodiversigames](biodiversigames.md)).

Não há IndexedDB. O único Cache Storage é `bichodex-v1`, do service worker.

### Versão do formato e validação

O formato salvo tem um número de versão, `VERSAO_DO_FORMATO` em `storage.ts`, gravado em `bichodex:schemaVersion` e no campo `version` do backup.

| Versão | O que é |
|---|---|
| 1 | Formato original. Não gravava `schemaVersion`: dados sem essa chave são da versão 1. |
| 2 | Mesmas chaves. `seen` e `zoo` são listas de ids inteiros sem repetição (a ordem de `seen` é mantida, porque é o número da dex) e `seenAt` só tem textos. |

- **Migração ao abrir**: `main.tsx` chama `migrarArmazenamento()` antes de montar o app. Se a versão salva é menor que a atual, os dados passam pela cadeia `MIGRACOES` (uma função por versão, `migrarV1paraV2`...) e são regravados de uma vez só; se a gravação falhar, tudo volta como estava. Versão igual: não faz nada. Versão **maior** (dados gravados por um app mais novo): não toca em nada e devolve `'mais-novo'`. As cópias `:corrupt` não passam pela migração.
- **App antigo sobre dados mais novos**: acontece com uma aba antiga que ficou aberta ou com um pacote antigo servido pelo cache do service worker. Quando `migrarArmazenamento()` devolve `'mais-novo'`, o `main.tsx` **não monta o App** nem aplica o tema: mostra só a tela `AvisoDeVersaoAntiga` ("Esta aba está com uma versão antiga do Bichodex. Feche e abra o app de novo para atualizar.", com o botão "Atualizar agora", que recarrega a página) e o `UpdatePrompt`, que recarrega sozinho quando acha o pacote novo. Essa tela não lê nem grava dados. Além disso, o `storage.ts` confere a versão salva a cada chamada: enquanto ela for maior que a do app, `load` não move nada para `:corrupt` (devolve o valor, se o entender, ou o padrão) e `save` não grava. Isso vale também para a aba que já estava aberta quando outra aba, com o app novo, migrou os dados: o que for marcado nessa aba antiga a partir daí não é salvo.
- **Validação ao ler**: `load` confere o valor com o validador da chave (`VALIDADORES`, um por chave da tabela acima). Se o texto não é JSON ou está fora do formato, o app **não quebra**: o texto bruto é copiado para `bichodex:<chave>:corrupt`, a chave original é apagada e `load` devolve o valor padrão. A cópia fica lá para recuperar à mão (pelas ferramentas do navegador). Uma cópia **nunca é sobrescrita**: se `<chave>:corrupt` já existe com outro texto, a nova vai para `<chave>:corrupt:<momento>`; se o texto é o mesmo, não é criada outra. Nada apaga essas cópias sozinho. Chaves sem validador são lidas como estão.
- **Cópia que não coube**: se não há espaço para gravar a cópia `:corrupt` (cota cheia), o texto bruto continua na chave original e `load` devolve o padrão. Para o App não gravar esse padrão por cima, o `storage.ts` lembra da chave (só na memória da aba) e `save` **não grava nela**: a cada `save` tenta a cópia de novo e só grava depois que ela couber. A trava cai se o valor da chave for trocado por outro caminho (restauração de backup, outra aba). Enquanto ela durar, as mudanças nessa chave não são salvas.
- Os validadores conferem só o necessário para o app não quebrar e aceitam campos a mais. Ao acrescentar um campo **obrigatório** a uma chave, crie uma migração que preencha o campo; sem isso, o validador mandaria os dados antigos para `:corrupt`.

A receita para mudar o formato está em [Manutenção](manutencao.md#mudar-o-formato-de-um-dado-salvo).

### Armazenamento persistente

Quando a pessoa marca uma espécie como avistada (`toggleSeen`, no App), o App chama `pedirPersistencia()` (`navigator.storage.persist()`), que pede ao navegador para não apagar os dados do site quando faltar espaço. O pedido sai do gesto da pessoa, e nunca ao abrir o app, porque o Firefox mostra um aviso de permissão; se o armazenamento já está persistente, `pedirPersistencia` não pede de novo. Cada navegador decide do seu jeito (o Chrome concede sozinho para sites instalados ou muito usados; o Firefox pergunta à pessoa); se negar, nada muda e o pedido se repete na próxima espécie marcada. Isso **não protege** contra a pessoa limpar os dados do site: para isso existe o backup.

### Backup

`exportBackup` gera um JSON `{ app: 'bichodex', version, exportedAt, data }` com as chaves `bichodex:` de dados (as de controle ficam de fora) e `version` igual à `VERSAO_DO_FORMATO`; `Backup.tsx` baixa como `bichodex-AAAA-MM-DD.json` e anota a data em `lastBackupAt`.

`parseBackup` lê o arquivo e confere a versão:

- **versão menor** que a do app (ou arquivo sem `version`, tratado como 1): os dados passam pelas mesmas migrações e a cópia é aceita;
- **versão maior**: a cópia é recusada com o motivo `versao-mais-nova`, e o Backup pede para atualizar o app antes de importar;
- arquivo que não é uma cópia do Bichodex: motivo `invalido`.

Depois de migrar, `seen` e `zoo` são limpos em qualquer versão (só ids inteiros positivos, sem repetição, na ordem): um arquivo que se declara da versão atual não passa pelas migrações e poderia trazer ids repetidos. Em seguida cada chave conhecida passa pelo validador: a que estiver fora do formato sai da cópia e entra em `ignoradas` (o Backup avisa quantos itens vão ficar de fora antes de a pessoa confirmar).

`restoreBackup` apaga as chaves atuais e grava as do arquivo, mais `schemaVersion` e `lastBackupAt` (a data da cópia; se ela estiver no futuro, a de agora; se for ilegível, nenhuma); o app recarrega depois. Se a gravação falhar no meio (cota cheia), ele desfaz e devolve os valores antigos, e o Backup avisa que os dados foram mantidos. As cópias `:corrupt` (com ou sem `:<momento>`) não são apagadas pela restauração, não entram no backup e são descartadas se vierem num arquivo.

- As estatísticas dos jogos do Biodiversigames **não entram** no backup (não têm o prefixo).
- Backups antigos continuam sendo importados: é para isso que cada mudança de formato precisa da sua migração.

### Lembrete de backup

No alto da Minha dex, `LembreteDeBackup` (`Backup.tsx`) mostra um aviso com "Exportar dados" e "Depois" quando `lembreteDeBackupDevido` diz que é hora: a pessoa tem pelo menos 5 espécies avistadas e não exportou, importou nem adiou nos últimos 30 dias (`LEMBRETE_MINIMO_DE_ESPECIES` e `LEMBRETE_INTERVALO_EM_DIAS`). Datas ilegíveis ou no futuro em `lastBackupAt` e `backupSnoozedAt` são ignoradas, como se não existissem.

### Mudança de endereço

O navegador guarda os dados por endereço: sem ajuda, quem usa o Bichodex abriria o endereço novo com a dex vazia. A passagem é automática e fica toda no navegador:

1. A página do endereço antigo (`endereco-antigo/`) lê as chaves `bichodex:` e as dos jogos, compacta e redireciona para `<novo>#migrar=<pacote>&rota=<#/...>`. O que vem depois do `#` não é enviado a servidor. Ela nunca apaga nada.
2. O `main.tsx` tira o pacote do endereço, e `src/mudanca.ts` valida (a mesma leitura do backup, `parseBackup`) e junta com o que já existe, antes de montar o App.

Regras de `mudanca.ts`:

- **Só acrescenta**: as espécies antigas entram antes das daqui (a ordem é o número da dex). Para uma espécie que está nos dois, vale a data e o zoológico daqui. Tema, raio e local antigos só valem se a dex daqui está vazia. A sequência de dias é emendada se for contínua, os recordes ficam com o maior e as estatísticas dos jogos são somadas.
- **Uma vez só**: o pacote é identificado pelo conteúdo (`migratedFrom`). Abrir o link antigo de novo não traz de volta uma espécie desmarcada aqui.
- **Tudo ou nada**: se faltar espaço, volta ao que era e a tela avisa.
- **Link de terceiros**: sem clique só quando a visita vem de uma origem de `ORIGENS_ANTIGAS` (`src/enderecos.ts`, conferida pelo `document.referrer`). De outro lugar, ou se o navegador esconde a origem, a tela `Mudanca` pergunta antes.
- **Não vêm**: `daily` (cache), as cópias `:corrupt` e a partida do dia dos jogos (recomeça, sem contar duas vezes nas estatísticas).

Limites: é preciso abrir o endereço antigo no mesmo navegador; o app instalado pelo endereço antigo precisa ser instalado de novo; no iPhone, o app instalado guarda os dados separados do Safari (não testado). A saída manual é o backup.

## APIs externas

Todas públicas, sem chave. As chamadas do app estão em `src/api.ts` (a malha municipal, arquivo do próprio site, é baixada por `src/municipios.ts`).

| Serviço | Endereço | Para quê |
|---|---|---|
| iNaturalist | `https://api.inaturalist.org/v1/observations/species_counts` | Lista da região, candidatos ao bicho do dia e ao 2048, contagens |
| | `/observations/iconic_taxa_species_counts` | Números das categorias |
| | `/observations` | Registros recentes do mapa |
| | `/taxa/{id}` | Ficha (fotos, Wikipédia, classificação); lotes de 30 ids na dex |
| | `/taxa?q=` | Busca no mundo todo |
| BigDataCloud | `https://api.bigdatacloud.net/data/reverse-geocode-client` | Nome do lugar a partir das coordenadas, de reserva (fora do Brasil) |
| Open-Meteo | `https://geocoding-api.open-meteo.com/v1/search` | Busca de cidade |
| OpenStreetMap | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Mapa da aba Mapa (com atribuição) |
| CDN de fotos do iNaturalist | `inaturalist-open-data.s3.amazonaws.com` | Fotos |

Os parâmetros comuns das buscas por área (`areaParams`) são: círculo `lat`/`lng`/`radius`, só registros verificáveis, `locale=pt-BR` e, com o filtro "em risco", `threatened=true`.

**Limite de uso**: o iNaturalist limita requisições por minuto. A busca por nome dispara várias páginas em sequência; evite criar recursos que façam muitas chamadas em laço. As fichas (`fetchTaxon`) ficam guardadas na memória da página depois da primeira busca: a ficha, o cartão e o colorir da mesma espécie fazem uma requisição só.

### Nome do lugar

O nome não atrasa as buscas: o `LocationPicker` entrega a posição na hora, com as coordenadas como rótulo provisório, e o `App` (`darNome`) troca pelo nome quando ele chega. Por isso os efeitos de busca dependem de `lat`/`lng`, **nunca do objeto `place`**: senão a chegada do nome refaria todas. Se o app fechar antes, a próxima abertura procura só na malha.

`reverseGeocode` procura primeiro no próprio aparelho: `src/municipios.ts` baixa `public/municipios-ibge.json` (malha municipal simplificada do IBGE, ~400 KB na rede) e acha o município cujo contorno contém o ponto. A BigDataCloud é a **reserva**: só recebe a posição se o ponto ficar fora do Brasil ou se a malha não puder ser baixada. Longe do Brasil, a malha nem é baixada. Se nada servir, a tela mostra as coordenadas.

Limites da malha: só município, sem bairro; é de 2022 (falta Boa Esperança do Norte, MT); perto de divisas pode sair o vizinho (97% de acerto em 176 pontos sorteados); até 3 km fora do contorno ainda vale a cidade brasileira mais próxima, por causa do litoral simplificado, então uma cidade estrangeira colada na fronteira pode sair com o nome da brasileira.

A licença do IBGE (CC BY 4.0) exige crédito: ele fica na tela de boas-vindas e no rodapé da lista (`App.tsx`). Não tire enquanto o arquivo for usado.

### Fotos em canvas (CORS)

O cartão de conquista e a página de colorir desenham fotos em `<canvas>`. Para o canvas não ficar "contaminado" (o que faz `toBlob`/`getImageData` falharem), as fotos são baixadas por `loadImage` (`shareCard.ts`) com `fetch` em `mode: 'cors'` e `cache: 'reload'`. O `reload` é necessário porque as `<img>` da lista já deixaram no cache do navegador respostas sem cabeçalho CORS. Só são usadas fotos com licença Creative Commons sem "nd" (`isReusable`, em `src/photos.ts`, junto com `largeUrl`).

## Service worker (`public/sw.js`)

Registrado só em produção.

- `install` ativa na hora (`skipWaiting`); `activate` apaga caches com outro nome e assume as abas abertas (`clients.claim`).
- Só intercepta **GET da mesma origem**. APIs e fotos passam direto, sem cache.
- Estratégia "rede primeiro": busca na rede (navegações com `cache: 'no-cache'`, porque há hospedagens que mandam guardar a página por alguns minutos; respostas redirecionadas são refeitas, porque o navegador as recusa vindas do service worker), guarda a cópia (só de respostas de sucesso) e, sem rede, serve a cópia. Navegação sem cópia recebe a página inicial (as rotas são por `#`).
- Para jogar fora o cache antigo de todo mundo, troque o nome `bichodex-v1`.

## Aviso de atualização (`src/updates.ts` + `UpdatePrompt.tsx`)

Não depende do service worker. `watchForUpdates` baixa `./` com `no-store` e compara o nome do script `assets/index-<hash>.js` com o da página aberta. Confere quando o app volta a ficar visível e a cada 30 min enquanto está visível. Ao achar versão nova: fora dos jogos, recarrega sozinho; dentro de `#/jogos`, mostra um cartão com "Atualizar" (para não perder a partida).

Se a saída do Vite deixar de gerar `assets/index-*.js`, a detecção para **em silêncio**.
