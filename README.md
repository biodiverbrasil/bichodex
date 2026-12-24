# Bichodex

Catálogo dos seres vivos ao seu redor: informe sua localização e veja os animais, plantas, fungos e outros organismos já registrados na região, com ficha de cada espécie e cartão de conquista para compartilhar o que você avistou.

**Acesse:** [bichodex.biodiverbrasil.com.br](https://bichodex.biodiverbrasil.com.br/) — funciona no navegador e pode ser instalado como aplicativo.

## O que tem

- Catálogo por localização, com filtro por categoria, raio, raridade, risco de extinção e nome.
- Ficha de cada espécie, com fotos, classificação e quantidade de registros na região.
- Marcação de espécies avistadas (na natureza ou no zoológico), com dia e horário editáveis, e cartão de conquista para compartilhar.
- Página de colorir: a foto da espécie avistada vira um desenho para pintar na tela ou imprimir em preto e branco.
- Lista das espécies do mapa com a distância aproximada até você.
- Tamanho da letra ajustável (Normal, Grande, Enorme).
- Bicho do dia e datas comemorativas com o animal associado.
- Abas de navegação: Explorar, Mapa dos registros recentes, Minha dex (álbum com progresso por categoria) e Missões (missões diárias, sequência e medalhas).
- Baralho de descobertas e modo trilha para marcar várias espécies em sequência.
- Aba Jogos: Bicho 2048 e os três jogos diários do Biodiversigames (Parentes, Conexões Selvagens e Onde Vive?).
- Dez temas visuais, cada um em intensidade suave ou forte: Original, Graffiti, Élfico, Jogo, Cordel, Naturalista, Terminal, Noturno, Colecionável e Parque.

## Como funciona

- Os dados e as fotos vêm da API pública do [iNaturalist](https://www.inaturalist.org) (registros de ciência cidadã). A lista mostra o que já foi observado na área, não tudo o que existe nela.
- A localização é arredondada (~1 km) e usada apenas para consultar as espécies; a busca por cidade usa a Open-Meteo e o nome do local é achado no próprio aparelho com a malha municipal do IBGE (fora do Brasil, vem da BigDataCloud). Detalhes na [página de privacidade](https://bichodex.biodiverbrasil.com.br/privacidade).
- As espécies marcadas como avistadas ficam salvas só no próprio aparelho.

## Desenvolvimento

React + TypeScript + Vite, sem backend.

```sh
npm install
npm run dev      # servidor de desenvolvimento
npm run build    # checagem de tipos + build em dist/
npm test         # testes automáticos (Vitest)
npm run deploy   # build e publicação no Cloudflare Pages (conta do biodiverbrasil)
npm run jogos    # copia os jogos de biodiversigames/ para public/jogos/ (já roda antes do dev e do build)
```

A documentação para manutenção (arquitetura, dados salvos, APIs, como cada tela funciona, receitas e pontos frágeis) está em [`docs/`](docs/README.md). Cada arquivo de código também explica no topo o seu papel, e cada função tem um comentário dizendo o que faz.

Os jogos diários têm código, dados e gerador próprios em [`biodiversigames/`](biodiversigames/README.md), que é a única fonte deles; `public/jogos/` é gerado e fica fora do git.
