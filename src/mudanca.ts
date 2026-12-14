// Mudança de endereço: recebe os dados que a página do endereço antigo (endereco-antigo/) manda no link.
// O navegador guarda o localStorage por endereço, então a página antiga lê o que a pessoa tem, compacta e
// redireciona para `#migrar=<pacote>&rota=<#/...>`. O que vem depois do # não é enviado a servidor nenhum.
// Usado só pelo main.tsx, antes de montar o app. Testes em mudanca.test.ts.
//
// Regras:
// - só acrescenta: nada que já está neste navegador é apagado (ver juntar e juntarEstatisticas);
// - o mesmo pacote não entra duas vezes (chave `bichodex:migratedFrom`), para uma espécie desmarcada aqui não
//   voltar quando a pessoa abrir o link antigo de novo;
// - o link pode ter sido montado por qualquer um: o conteúdo é validado e, se a visita não veio do endereço
//   antigo (origemConhecida), o main.tsx pergunta antes de trazer.

import { ORIGENS_ANTIGAS } from './enderecos'
import { CHAVE_MUDANCA, PREFIX, load, parseBackup, substituirChaves } from './storage'

/** Tamanho máximo do pacote já aberto, em caracteres. Uma dex com milhares de espécies fica bem abaixo disso. */
const TAMANHO_MAXIMO = 8_000_000
/** Quantos pacotes já trazidos ficam anotados em `migratedFrom`. */
const MAXIMO_DE_PACOTES = 10

/** Dados sem o prefixo, já decodificados do JSON. */
type Dados = Record<string, unknown>

/** Estatísticas de um jogo do Biodiversigames (chave `<jogo>:stats`, ver biodiversigames/shared/common.js). */
interface Estatisticas {
  played: number
  wins: number
  streak: number
  best: number
  last: number | null
  dist: number[]
  lastRecorded?: number
}

/** Pacote lido do link, validado e pronto para juntar. */
export interface Pacote {
  /** Identifica o conteúdo: o mesmo pacote tem sempre o mesmo id. */
  id: string
  /** Dados do app, migrados para o formato atual. */
  dados: Dados
  /** Dados dos jogos, com o nome inteiro da chave (`parentes:stats`). */
  jogos: Dados
  /** Quantas espécies avistadas vieram. */
  especies: number
}

/** O que o endereço pede: o texto do pacote (nulo se não há) e a rota para abrir depois (`#/...` ou vazio). */
export interface Pedido {
  codigo: string | null
  rota: string
}

/** Lê `#migrar=<pacote>&rota=<rota>`. Rota que não é do app (`#/...`) é descartada. */
export function lerPedido(hash: string): Pedido {
  const match = hash.match(/^#migrar=([\w.-]*)(?:&rota=([^&]*))?$/)
  if (!match) return { codigo: null, rota: '' }
  let rota = ''
  try {
    rota = decodeURIComponent(match[2] ?? '')
  } catch {
    // rota ilegível: abre a página inicial
  }
  return { codigo: match[1], rota: /^#\/[\w/-]+$/.test(rota) ? rota : '' }
}

/** true se a visita veio da página de um endereço antigo do Bichodex (`referrer` = document.referrer). */
export function origemConhecida(referrer: string): boolean {
  try {
    return ORIGENS_ANTIGAS.includes(new URL(referrer).origin)
  } catch {
    return false // sem referrer (alguns navegadores não mandam)
  }
}

/** Resumo SHA-256 do texto, em hexadecimal. */
async function resumo(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Abre o texto do pacote: `1.` = deflate + base64url; `0.` = só base64url (navegador sem CompressionStream). */
async function abrir(codigo: string): Promise<string> {
  const [tipo, corpo] = [codigo.slice(0, 2), codigo.slice(2)]
  if ((tipo !== '0.' && tipo !== '1.') || !corpo) throw new Error('Pacote em formato desconhecido')
  const bytes = Uint8Array.from(atob(corpo.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  let stream: ReadableStream<Uint8Array> = new Blob([bytes]).stream()
  if (tipo === '1.') stream = stream.pipeThrough(new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>)
  // lê aos poucos para parar cedo se um pacote pequeno se abrir num texto gigante
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const reader = stream.getReader()
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    text += decoder.decode(value, { stream: true })
    if (text.length > TAMANHO_MAXIMO) {
      void reader.cancel()
      throw new Error('Pacote grande demais')
    }
  }
}

/** true se o valor é um objeto comum (nem nulo, nem lista). */
function objeto(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** true se o valor é um inteiro de 0 para cima. */
function contagem(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

/** true se o valor tem o formato das estatísticas de um jogo. */
function estatisticas(value: unknown): value is Estatisticas {
  return (
    objeto(value) &&
    contagem(value.played) &&
    contagem(value.wins) &&
    contagem(value.streak) &&
    contagem(value.best) &&
    (value.last === null || contagem(value.last)) &&
    (value.lastRecorded === undefined || contagem(value.lastRecorded)) &&
    Array.isArray(value.dist) &&
    value.dist.length <= 20 &&
    Array.from(value.dist as unknown[]).every(contagem)
  )
}

/** Das chaves dos jogos, só as conhecidas e no formato certo. A partida do dia (`day`) não vem: é recomeçada. */
function jogosValidos(value: unknown): Dados {
  if (!objeto(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(([key, item]) => {
      const campo = key.match(/^(?:parentes|conexoes|onde-vive):(stats|photos|seen-help)$/)?.[1]
      return campo === 'stats' ? estatisticas(item) : campo !== undefined && typeof item === 'boolean'
    }),
  )
}

/** Chaves do app que vêm no pacote. `daily` fica de fora: é só um cache, refeito na primeira abertura. */
const CHAVES = ['place', 'radius', 'seen', 'zoo', 'seenAt', 'progress', 'trail', 'game2048', 'theme', 'intensity', 'textSize']

/** Abre e valida o pacote do link. Lança erro se ele não for um pacote do Bichodex ou for de um formato mais novo. */
export async function lerPacote(codigo: string): Promise<Pacote> {
  const text = await abrir(codigo)
  // o pacote é uma cópia de backup com o campo `jogos` a mais: a mesma leitura migra e valida
  const lido = parseBackup(text)
  if (!lido.ok) throw new Error(`Pacote recusado: ${lido.motivo}`)
  const dados = Object.fromEntries(Object.entries(lido.backup.data).filter(([key]) => CHAVES.includes(key)))
  return {
    id: await resumo(text),
    dados,
    jogos: jogosValidos((JSON.parse(text) as Dados).jogos),
    especies: lista(dados.seen).length,
  }
}

/** O valor como lista de ids (vazia se não houver). */
function lista(value: unknown): number[] {
  return Array.isArray(value) ? (value as number[]) : []
}

/** Progresso das missões, como em missions.ts. */
interface Progresso {
  day: string
  opened: number[]
  sightings: { id: number }[]
  streak: number
  best?: number
}

/** Número do dia (dias desde a época) de uma data AAAA-MM-DD; NaN se ilegível. */
const numeroDoDia = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000)

/**
 * Sequência de dias que junta duas, cada uma dada pelo último dia e pelo tamanho. Se uma emenda na outra (ou
 * se cruzam), vale do começo da primeira ao fim da última; senão, vale só a mais recente.
 */
function juntarSequencias(a: { fim: number; dias: number }, b: { fim: number; dias: number }): number {
  const [antes, depois] = a.fim <= b.fim ? [a, b] : [b, a]
  if (!depois.dias || !antes.dias) return depois.dias
  const comeco = depois.fim - depois.dias + 1
  return antes.fim >= comeco - 1 ? depois.fim - Math.min(comeco, antes.fim - antes.dias + 1) + 1 : depois.dias
}

/** Junta o progresso daqui com o que veio: missões do dia mais recente, sequência emendada e maior recorde. */
function juntarProgresso(aqui: Progresso, veio: Progresso): Progresso {
  const [a, v] = [numeroDoDia(aqui.day), numeroDoDia(veio.day)]
  if (Number.isNaN(v)) return aqui
  if (Number.isNaN(a)) return veio
  const base = v > a ? veio : aqui
  const streak = juntarSequencias({ fim: a, dias: aqui.streak }, { fim: v, dias: veio.streak })
  const mesmoDia = a === v
  const vistos = new Set(aqui.sightings.map((s) => s.id))
  return {
    ...base,
    opened: mesmoDia ? [...new Set([...aqui.opened, ...veio.opened])] : base.opened,
    sightings: mesmoDia ? [...aqui.sightings, ...veio.sightings.filter((s) => !vistos.has(s.id))] : base.sightings,
    streak,
    best: Math.max(streak, aqui.best ?? 0, veio.best ?? 0),
  }
}

/**
 * Junta os dados que vieram com os daqui (sem o prefixo). As espécies do endereço antigo entram primeiro,
 * porque foram vistas antes e a ordem é o número da dex. Para uma espécie que está nos dois, vale o que
 * está aqui (data, zoológico). Local, tema e outras preferências só vêm se a dex daqui está vazia ou se
 * não há nada aqui: o app grava os padrões ao abrir, e eles não devem ganhar da escolha da pessoa.
 */
export function juntar(aqui: Dados, veio: Dados): Dados {
  const next = { ...aqui }
  const seenAqui = new Set(lista(aqui.seen))
  const seen = [...new Set([...lista(veio.seen), ...seenAqui])]
  next.seen = seen
  next.zoo = [...new Set([...lista(veio.zoo).filter((id) => !seenAqui.has(id)), ...lista(aqui.zoo)])]
  next.seenAt = { ...(veio.seenAt as Dados | undefined), ...(aqui.seenAt as Dados | undefined) }

  const semUso = seenAqui.size === 0
  for (const key of ['place', 'radius', 'trail', 'theme', 'intensity', 'textSize']) {
    if (veio[key] !== undefined && veio[key] !== null && (semUso || aqui[key] === undefined || aqui[key] === null)) next[key] = veio[key]
  }

  if (veio.progress) {
    next.progress = aqui.progress ? juntarProgresso(aqui.progress as Progresso, veio.progress as Progresso) : veio.progress
  }
  const [a, v] = [aqui.game2048, veio.game2048] as ({ score: number; maxTile: number } | undefined)[]
  if (v) next.game2048 = { score: Math.max(a?.score ?? 0, v.score), maxTile: Math.max(a?.maxTile ?? 0, v.maxTile) }
  return next
}

/** Soma as estatísticas de um jogo dos dois endereços, emendando a sequência se os dias forem seguidos. */
export function juntarEstatisticas(aqui: Estatisticas, veio: Estatisticas): Estatisticas {
  const streak =
    aqui.last === null || veio.last === null
      ? (aqui.last === null ? veio : aqui).streak
      : juntarSequencias({ fim: aqui.last, dias: aqui.streak }, { fim: veio.last, dias: veio.streak })
  const registros = [aqui.lastRecorded, veio.lastRecorded].filter((dia) => dia !== undefined)
  return {
    played: aqui.played + veio.played,
    wins: aqui.wins + veio.wins,
    streak,
    best: Math.max(streak, aqui.best, veio.best),
    last: aqui.last === null ? veio.last : veio.last === null ? aqui.last : Math.max(aqui.last, veio.last),
    dist: Array.from({ length: Math.max(aqui.dist.length, veio.dist.length) }, (_, i) => (aqui.dist[i] ?? 0) + (veio.dist[i] ?? 0)),
    ...(registros.length ? { lastRecorded: Math.max(...registros) } : {}),
  }
}

/** Ids dos pacotes que já entraram neste navegador. */
function pacotesTrazidos(): string[] {
  return load<string[]>(CHAVE_MUDANCA, [])
}

/** true se este pacote já entrou aqui antes (o link antigo foi aberto de novo). */
export function jaTrazido(pacote: Pacote): boolean {
  return pacotesTrazidos().includes(pacote.id)
}

/**
 * Grava o pacote neste navegador, junto com o que já existe, tudo ou nada: se falhar (cota cheia, por
 * exemplo), volta ao que era e lança o erro. Pacote que já entrou não faz nada. Chamar só depois de
 * migrarArmazenamento, com os dados daqui no formato atual.
 */
export function trazer(pacote: Pacote): void {
  if (jaTrazido(pacote)) return
  const aqui: Dados = {}
  for (const key of CHAVES) {
    const value = load<unknown>(key, undefined)
    // valor ilegível que nem para a cópia :corrupt coube: gravar por cima perderia o único exemplar
    if (value === undefined && localStorage.getItem(PREFIX + key) !== null) throw new Error(`Não deu para ler ${key}`)
    if (value !== undefined) aqui[key] = value
  }
  const next = Object.entries(juntar(aqui, pacote.dados)).map(([key, value]): [string, string] => [PREFIX + key, JSON.stringify(value)])

  for (const [key, veio] of Object.entries(pacote.jogos)) {
    const raw = localStorage.getItem(key)
    let atual: unknown
    try {
      atual = raw === null ? undefined : JSON.parse(raw)
    } catch {
      // ilegível: o jogo também não conseguiria ler; fica o que veio
    }
    if (estatisticas(veio) && estatisticas(atual)) next.push([key, JSON.stringify(juntarEstatisticas(atual, veio))])
    else if (atual === undefined || estatisticas(veio)) next.push([key, JSON.stringify(veio)])
  }

  const trazidos = [...pacotesTrazidos(), pacote.id].slice(-MAXIMO_DE_PACOTES)
  next.push([PREFIX + CHAVE_MUDANCA, JSON.stringify(trazidos)])
  const previous = next.flatMap(([key]): [string, string][] => {
    const raw = localStorage.getItem(key)
    return raw === null ? [] : [[key, raw]]
  })
  substituirChaves(previous, next)
}
