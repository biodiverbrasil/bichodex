# Página do endereço antigo

Vai no lugar do Bichodex em `robsonbaioco.github.io/bichodex/` quando ele mudar de endereço. Lê os dados da pessoa (dex, missões, trilha, tema, jogos), manda para o endereço novo dentro do link e redireciona, sem nenhum clique. Nunca apaga nada daqui.

**Não publicar antes de o endereço novo estar no ar com o código de `src/mudanca.ts`.**

1. Conferir `NOVO` em `mudanca.js`.
2. Conferir que a origem antiga está em `ORIGENS_ANTIGAS` (`src/enderecos.ts`) do app novo: sem isso, ele pergunta antes de trazer os dados.
3. **Antes** de o repositório do Bichodex sair da conta `robsonbaioco`, copiar `index.html`, `mudanca.js` e `sw.js` para a pasta `bichodex/` do repositório `robsonbaioco.github.io` e publicar. Enquanto o Pages do repositório do Bichodex existir, é ele que responde; quando sair, esta página assume. Conferir logo depois da transferência. Não criar outro repositório `robsonbaioco/bichodex`: isso desliga o redirecionamento do GitHub.
4. Deixar no ar por tempo indeterminado: quem só volta daqui a um ano também precisa dela.

Como funciona, regras e limites: [docs/dados-e-apis.md](../docs/dados-e-apis.md#mudança-de-endereço).
