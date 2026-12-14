// Endereços públicos do Bichodex. Ao mudar o site de lugar, é aqui que o app fica sabendo.
// Usado por shareCard.ts, ShareAchievement, Trail, Game2048 e Coloring (SITE_URL) e por mudanca.ts (ORIGENS_ANTIGAS).
// Os jogos (biodiversigames/shared/common.js) e o `npm run deploy` (package.json) têm o endereço à parte:
// a lista completa do que trocar está em docs/manutencao.md ("Mudar o site de endereço").

/** Endereço público do Bichodex, com a barra no fim: impresso no cartão e incluído nos textos de compartilhar. */
export const SITE_URL = 'https://robsonbaioco.github.io/bichodex/'

/** SITE_URL sem o `https://` e sem a barra do fim, para imprimir. */
export const SITE_LEGIVEL = SITE_URL.replace(/^https:\/\/|\/$/g, '')

/**
 * Origens de onde o app aceita receber os dados da pessoa sem perguntar (a página de mudança, em
 * endereco-antigo/, fica nelas). Nunca tirar uma origem daqui enquanto a página dela estiver no ar.
 */
export const ORIGENS_ANTIGAS: readonly string[] = ['https://robsonbaioco.github.io']
