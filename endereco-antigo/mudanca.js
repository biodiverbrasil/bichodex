// Lógica da página do endereço antigo (index.html desta pasta). Script clássico, sem build.
// Lê os dados do Bichodex guardados neste endereço, compacta e redireciona para
// `<NOVO>#migrar=<pacote>&rota=<rota>`; quem recebe é src/mudanca.ts. Sem dados, só redireciona.
// Nunca apaga nem altera o que está guardado aqui: se algo der errado, é só abrir o link de novo.
// O que vem depois do # fica no navegador: não vai para servidor nenhum.
(() => {
  /** Endereço novo do Bichodex, com a barra no fim. CONFERIR antes de publicar. */
  const NOVO = 'https://bichodex.biodiverbrasil.com.br/';
  const PREFIXO = 'bichodex:';
  /** Chaves do app que não vão: controle, cópias de valores ilegíveis e o cache do bicho do dia. */
  const FORA = /^(schemaVersion|lastBackupAt|backupSnoozedAt|migratedFrom|daily)$|:corrupt(:[\d-]+)?$/;
  const DOS_JOGOS = /^(parentes|conexoes|onde-vive):(stats|photos|seen-help)$/;
  /** Acima disso o link pode não caber no navegador (o Firefox corta em 1 MB). */
  const LINK_MAXIMO = 1_000_000;

  /** Valor da chave, decodificado do JSON; undefined se ilegível. */
  function ler(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return undefined;
    }
  }

  /**
   * Junta os dados no formato do backup do app, mais o campo `jogos`; nulo se não há nada. As chaves vão em
   * ordem alfabética e sem a data, para o mesmo conteúdo gerar sempre o mesmo pacote (o app novo reconhece
   * o que já recebeu). Este endereço é dividido com outros sites: só entram as chaves do Bichodex.
   */
  function juntarDados() {
    const data = {};
    const jogos = {};
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
    for (const key of keys) {
      const curta = key.startsWith(PREFIXO) ? key.slice(PREFIXO.length) : null;
      if (curta === null ? !DOS_JOGOS.test(key) : FORA.test(curta)) continue;
      const value = ler(key);
      if (value === undefined) continue;
      if (curta === null) jogos[key] = value;
      else data[curta] = value;
    }
    if (!Object.keys(data).length && !Object.keys(jogos).length) return null;
    const version = ler(PREFIXO + 'schemaVersion');
    return { app: 'bichodex', version: Number.isSafeInteger(version) && version >= 1 ? version : 1, data, jogos };
  }

  /** Texto → `1.` + deflate em base64url, ou `0.` + base64url se o navegador não souber compactar. */
  async function empacotar(text) {
    let bytes = new TextEncoder().encode(text);
    let tipo = '0.';
    if (typeof CompressionStream !== 'undefined') {
      try {
        const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        tipo = '1.';
      } catch {
        // navegador sem deflate-raw: vai sem compactar
      }
    }
    let binario = '';
    for (let i = 0; i < bytes.length; i += 8192) binario += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return tipo + btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /** Mostra a saída manual: baixar a cópia (o app novo importa em Minha dex) e o link do endereço novo. */
  function mostrarFalha(dados) {
    const $ = (id) => document.getElementById(id);
    $('aviso').hidden = true;
    $('novo').href = NOVO;
    $('novo').hidden = false;
    if (!dados) return;
    $('falha').hidden = false;
    $('baixar').hidden = false;
    $('baixar').onclick = () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify({ ...dados, exportedAt: new Date().toISOString() })], { type: 'application/json' }));
      link.download = 'bichodex-meus-dados.json';
      link.click();
    };
  }

  /** Tudo junto: lê, empacota e redireciona, mantendo a rota do link aberto (`#/especie/123`). */
  async function mudar() {
    let dados = null;
    try {
      const rota = /^#\/[\w/-]+$/.test(location.hash) ? location.hash : '';
      try {
        dados = juntarDados();
      } catch {
        // navegador sem acesso ao armazenamento: não há dados para levar
      }
      if (!dados) return location.replace(NOVO + rota);
      const destino = `${NOVO}#migrar=${await empacotar(JSON.stringify(dados))}${rota ? `&rota=${encodeURIComponent(rota)}` : ''}`;
      if (destino.length > LINK_MAXIMO) return mostrarFalha(dados);
      location.replace(destino);
    } catch {
      mostrarFalha(dados);
    }
  }

  // o service worker do app antigo se troca pelo sw.js desta pasta, que se remove
  if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
  window.mudancaPronta = mudar();
})();
