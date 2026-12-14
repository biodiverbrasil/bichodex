// Persistência local do app: tudo vai para o localStorage com o prefixo `bichodex:`, em JSON.
// Não há servidor. Quem usa:
// - main.tsx: migrarArmazenamento, ao abrir, antes de montar o app;
// - App.tsx: load/save (local, raio, dex, trilha, progresso) e pedirPersistencia (ao marcar uma espécie);
// - themes.ts, highlights.ts, missions.ts e Game2048.tsx: load/save das chaves deles;
// - Backup.tsx: exportar/importar (exportBackup, parseBackup, restoreBackup) e o lembrete de backup
//   (lembreteDeBackupDevido, registrarBackupFeito, adiarLembreteDeBackup);
// - mudanca.ts: parseBackup, load e substituirChaves, para receber os dados do endereço antigo.
//
// O formato salvo tem versão (`bichodex:schemaVersion`): migrarArmazenamento aplica a cadeia MIGRACOES
// aos dados de versões antigas. Cada leitura confere o formato da chave (VALIDADORES); o que não passa vai
// para `bichodex:<chave>:corrupt` e o app segue com o valor padrão.
//
// Duas travas protegem os dados de serem cobertos pelo valor padrão: enquanto os dados salvos forem de um
// formato mais novo que o deste app, `load` não move nada e `save` não grava; e a chave cujo valor ilegível
// não pôde ser copiado para `:corrupt` não é regravada por `save`. Os testes ficam em storage.test.ts.

/** Prefixo de todas as chaves do app no localStorage (separa dos outros sites da mesma origem). */
export const PREFIX = 'bichodex:'

/**
 * Versão atual do formato salvo, gravada em `bichodex:schemaVersion` e no campo `version` do backup.
 * - 1: formato original (sem a chave de versão).
 * - 2: mesmas chaves; `seen` e `zoo` são listas de ids inteiros sem repetição e `seenAt` só tem textos.
 * Ao mudar o formato de alguma chave: some 1 aqui, acrescente a migração em MIGRACOES e um teste.
 */
export const VERSAO_DO_FORMATO = 2

/** Chave (sem o prefixo) com a versão do formato salvo neste navegador. */
const CHAVE_VERSAO = 'schemaVersion'
/** Chave com a data (ISO) da última cópia exportada ou importada, para o lembrete de backup. */
const CHAVE_ULTIMO_BACKUP = 'lastBackupAt'
/** Chave com a data (ISO) em que a pessoa adiou o lembrete de backup. */
const CHAVE_LEMBRETE_ADIADO = 'backupSnoozedAt'
/** Chave com os ids dos pacotes já trazidos do endereço antigo (mudanca.ts). */
export const CHAVE_MUDANCA = 'migratedFrom'
/**
 * Sufixo da chave que guarda o valor bruto de uma chave ilegível ou fora do formato. A primeira cópia de
 * uma chave fica em `<chave>:corrupt`; as seguintes, em `<chave>:corrupt:<momento>` (ver guardarCorrompido).
 */
const SUFIXO_CORROMPIDO = ':corrupt'
/** Reconhece as chaves de cópia: `<chave>:corrupt` e `<chave>:corrupt:<momento>` (com ou sem o prefixo). */
const CHAVE_DE_COPIA_CORROMPIDA = /:corrupt(:[\d-]+)?$/

/**
 * Chaves (sem o prefixo) cujo valor ilegível não pôde ser copiado para `:corrupt` (cota cheia), com o
 * texto bruto que continua na chave original. Enquanto esse texto estiver lá, `save` não grava a chave,
 * para o valor padrão devolvido por `load` não cobrir o único exemplar dos dados. Vale só para esta aba.
 */
const quarentenaFalhou = new Map<string, string>()

/** Dados do app como no backup: chaves sem o prefixo, valores já decodificados do JSON. */
type Dados = Record<string, unknown>

/** true se a chave (com ou sem o prefixo) é uma cópia de valor ilegível: `:corrupt` ou `:corrupt:<momento>`. */
function copiaCorrompida(key: string): boolean {
  return CHAVE_DE_COPIA_CORROMPIDA.test(key)
}

/**
 * true para chaves de controle (versão, lembrete, mudança de endereço, cópias `:corrupt` e `:corrupt:<momento>`), que não são
 * dados: ficam fora do backup e da migração.
 */
function chaveDeControle(key: string): boolean {
  return [CHAVE_VERSAO, CHAVE_ULTIMO_BACKUP, CHAVE_LEMBRETE_ADIADO, CHAVE_MUDANCA].includes(key) || copiaCorrompida(key)
}

// ---------- Validação do formato ----------

/** true se o valor é um objeto comum (nem nulo, nem lista). */
function objeto(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** true se o valor é um número de verdade (nem NaN, nem infinito). */
function numero(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** true se o valor é uma lista de ids (números inteiros). */
function listaDeIds(value: unknown): boolean {
  return Array.isArray(value) && value.every((id) => Number.isSafeInteger(id))
}

/**
 * Formato esperado de cada chave conhecida (a tabela está em docs/dados-e-apis.md). Confere só o que o
 * app precisa para não quebrar ao ler; campos a mais são aceitos. Chave que não está aqui não é validada.
 */
const VALIDADORES: Record<string, (value: unknown) => boolean> = {
  place: (v) => v === null || (objeto(v) && numero(v.lat) && numero(v.lng) && typeof v.label === 'string'),
  radius: (v) => numero(v) && v > 0,
  seen: listaDeIds,
  zoo: listaDeIds,
  seenAt: (v) => objeto(v) && Object.values(v).every((quando) => typeof quando === 'string'),
  // `best` não existia nas primeiras versões: missions.ts já trata a falta dele
  progress: (v) =>
    v === null ||
    (objeto(v) &&
      typeof v.day === 'string' &&
      listaDeIds(v.opened) &&
      Array.isArray(v.sightings) &&
      v.sightings.every((s) => objeto(s) && numero(s.id)) &&
      numero(v.streak) &&
      (v.best === undefined || numero(v.best))),
  trail: (v) =>
    v === null ||
    (objeto(v) &&
      numero(v.start) &&
      typeof v.place === 'string' &&
      Array.isArray(v.found) &&
      v.found.every((f) => objeto(f) && numero(f.id) && typeof f.name === 'string') &&
      (v.ended === undefined || numero(v.ended))),
  daily: (v) => v === null || (objeto(v) && typeof v.key === 'string' && objeto(v.taxon) && numero(v.taxon.id)),
  game2048: (v) => objeto(v) && numero(v.score) && numero(v.maxTile),
  theme: (v) => typeof v === 'string',
  intensity: (v) => typeof v === 'string',
  textSize: (v) => typeof v === 'string',
  [CHAVE_VERSAO]: (v) => Number.isSafeInteger(v) && (v as number) >= 1,
  [CHAVE_ULTIMO_BACKUP]: (v) => typeof v === 'string',
  [CHAVE_LEMBRETE_ADIADO]: (v) => typeof v === 'string',
  [CHAVE_MUDANCA]: (v) => Array.isArray(v) && v.every((id) => typeof id === 'string'),
}

/** true se `value` está no formato esperado da chave (chaves sem validador sempre passam). */
function formatoValido(key: string, value: unknown): boolean {
  const validar = VALIDADORES[key]
  return validar ? validar(value) : true
}

/**
 * Tira do caminho um valor ilegível: copia o texto bruto para `bichodex:<key>:corrupt` (para dar para
 * recuperar à mão) e apaga a chave original. Nunca cobre uma cópia que já existe: se `<key>:corrupt` está
 * ocupada por outro texto, a cópia nova vai para `<key>:corrupt:<momento>` (Date.now()). Devolve true se o
 * valor ficou guardado numa cópia. Se nem a cópia couber, deixa a original onde está, anota a chave em
 * `quarentenaFalhou` (para `save` não cobrir o valor) e devolve false.
 */
function guardarCorrompido(key: string, raw: string): boolean {
  try {
    const base = PREFIX + key + SUFIXO_CORROMPIDO
    // mesmo texto já guardado na primeira cópia: não precisa de outra
    if (localStorage.getItem(base) !== raw) {
      let destino = base
      for (let n = 0; localStorage.getItem(destino) !== null; n++) destino = `${base}:${Date.now()}${n ? `-${n}` : ''}`
      localStorage.setItem(destino, raw)
    }
    localStorage.removeItem(PREFIX + key)
    quarentenaFalhou.delete(key)
    return true
  } catch {
    // sem espaço para a cópia: o valor bruto continua na chave original
    quarentenaFalhou.set(key, raw)
    return false
  }
}

/** Versão do formato escrita no texto bruto de `schemaVersion`; sem a chave ou com valor ilegível, 1. */
function lerVersao(rawVersion: string | null): number {
  try {
    const parsed: unknown = rawVersion ? JSON.parse(rawVersion) : 1
    if (formatoValido(CHAVE_VERSAO, parsed)) return parsed as number
  } catch {
    // versão ilegível: trata como o formato original
  }
  return 1
}

/**
 * true se os dados deste navegador foram gravados por uma versão mais nova do app (formato maior que a
 * VERSAO_DO_FORMATO). Acontece com uma aba antiga que ficou aberta ou com um pacote antigo servido pelo
 * cache do service worker. Lido do localStorage a cada chamada, para valer também quando outra aba migra
 * os dados com esta ainda aberta. Nesse estado `load` e `save` não escrevem nada.
 */
function dadosDeAppMaisNovo(): boolean {
  try {
    return lerVersao(localStorage.getItem(PREFIX + CHAVE_VERSAO)) > VERSAO_DO_FORMATO
  } catch {
    return false
  }
}

// ---------- Ler e gravar ----------

/**
 * Lê a chave `bichodex:<key>` do localStorage. Devolve `fallback` se ela não existir, não for JSON válido
 * ou estiver fora do formato esperado; nos dois últimos casos o valor bruto vai para uma cópia `:corrupt`
 * (guardarCorrompido). Com dados de um app mais novo (dadosDeAppMaisNovo) só lê: o que este app não
 * entende fica onde está, porque pode ser um valor válido do formato novo.
 */
export function load<T>(key: string, fallback: T): T {
  let raw: string | null
  try {
    raw = localStorage.getItem(PREFIX + key)
  } catch {
    return fallback
  }
  if (!raw) return fallback
  let value: unknown
  let valido = false
  try {
    value = JSON.parse(raw)
    valido = formatoValido(key, value)
  } catch {
    // não é JSON: segue como inválido
  }
  if (valido) return value as T
  if (!dadosDeAppMaisNovo()) guardarCorrompido(key, raw)
  return fallback
}

/**
 * Grava `value` em JSON na chave `bichodex:<key>`; falhas (cota cheia, modo privado) são ignoradas.
 * Não grava em dois casos, para não cobrir dados que o app não conseguiu ler:
 * - os dados salvos são de um app mais novo (dadosDeAppMaisNovo);
 * - a chave tem um valor ilegível que `load` não conseguiu copiar para `:corrupt` (quarentenaFalhou) e a
 *   cópia continua não cabendo. Antes de desistir, tenta a cópia de novo; se o valor da chave já é outro
 *   (restauração de backup, outra aba), a trava cai e a gravação segue.
 */
export function save(key: string, value: unknown): void {
  try {
    if (dadosDeAppMaisNovo()) return
    const preso = quarentenaFalhou.get(key)
    if (preso !== undefined) {
      if (localStorage.getItem(PREFIX + key) !== preso) quarentenaFalhou.delete(key)
      else if (!guardarCorrompido(key, preso)) return
    }
    localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch {
    // armazenamento indisponível (modo privado etc.): o app segue funcionando sem persistir
  }
}

/** Todas as chaves `bichodex:` deste navegador (com o prefixo) e seus textos brutos. */
function chavesSalvas(): [string, string][] {
  const entries: [string, string][] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith(PREFIX)) entries.push([key, localStorage.getItem(key) ?? 'null'])
  }
  return entries
}

/**
 * Troca um conjunto de chaves por outro, tudo ou nada: apaga `previous` e grava `next` (chaves com o
 * prefixo, textos brutos). Se a gravação falhar no meio (cota cheia, por exemplo), desfaz: apaga o que já
 * foi gravado, devolve os valores antigos, exatamente como estavam, e relança o erro.
 */
export function substituirChaves(previous: readonly (readonly [string, string])[], next: readonly (readonly [string, string])[]): void {
  try {
    previous.forEach(([key]) => localStorage.removeItem(key))
    for (const [key, raw] of next) localStorage.setItem(key, raw)
  } catch (error) {
    next.forEach(([key]) => localStorage.removeItem(key))
    for (const [key, raw] of previous) {
      try {
        localStorage.setItem(key, raw)
      } catch {
        // sem espaço nem para o valor antigo: não há o que fazer além de seguir com os outros
      }
    }
    throw error
  }
}

// ---------- Versão do formato e migrações ----------

/**
 * Lista de ids limpa: mantém os inteiros positivos (aceita "123" em texto), na ordem, sem repetição.
 * O que não é lista volta como veio, para a validação decidir.
 */
function normalizarIds(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  const ids = new Set<number>()
  for (const item of value) {
    const id = typeof item === 'string' && /^\d+$/.test(item) ? Number(item) : item
    if (Number.isSafeInteger(id) && id > 0) ids.add(id)
  }
  return [...ids]
}

/**
 * Migração 1 → 2: limpa `seen` e `zoo` (ids inteiros, sem repetição, mantendo a ordem, que é o número
 * da dex) e tira de `seenAt` o que não for texto. Nada é descartado além dos itens ilegíveis.
 */
function migrarV1paraV2(data: Dados): Dados {
  const next = { ...data }
  if ('seen' in next) next.seen = normalizarIds(next.seen)
  if ('zoo' in next) next.zoo = normalizarIds(next.zoo)
  if (objeto(next.seenAt)) {
    next.seenAt = Object.fromEntries(Object.entries(next.seenAt).filter(([, quando]) => typeof quando === 'string'))
  }
  return next
}

/** Cadeia de migrações: a posição `n - 1` leva os dados da versão `n` para a `n + 1`. */
const MIGRACOES: ((data: Dados) => Dados)[] = [migrarV1paraV2]

/**
 * Leva dados da versão `from` até a VERSAO_DO_FORMATO, aplicando as migrações em ordem. Não mexe em
 * `data`; devolve um objeto novo. Lança erro se a versão for maior que a atual ou não tiver migração.
 */
export function migrarDados(data: Dados, from: number): Dados {
  if (!Number.isSafeInteger(from) || from < 1 || from > VERSAO_DO_FORMATO) {
    throw new Error(`Versão de formato desconhecida: ${from}`)
  }
  let current = data
  for (let version = from; version < VERSAO_DO_FORMATO; version++) current = MIGRACOES[version - 1](current)
  return current
}

/** O que migrarArmazenamento fez: nada a fazer, migrou, dados de um app mais novo ou falha (dados intactos). */
export type ResultadoDaMigracao = 'atual' | 'migrado' | 'mais-novo' | 'falhou'

/**
 * Atualiza os dados deste navegador para a VERSAO_DO_FORMATO. Chamado por main.tsx antes de montar o app.
 * Sem a chave de versão, os dados são do formato 1 (ou o navegador está vazio). A troca é tudo ou nada:
 * se falhar, os dados ficam como estavam e a validação de `load` protege o app. Dados gravados por uma
 * versão mais nova do app (aba antiga aberta, por exemplo) não são tocados e o resultado é 'mais-novo':
 * main.tsx não monta o App nesse caso, e `load`/`save` não escrevem enquanto durar. Chaves que não são
 * JSON válido e as cópias `:corrupt` ficam de fora: `load` cuida das primeiras quando forem lidas.
 */
export function migrarArmazenamento(): ResultadoDaMigracao {
  try {
    const rawVersion = localStorage.getItem(PREFIX + CHAVE_VERSAO)
    const stored = lerVersao(rawVersion)
    if (stored === VERSAO_DO_FORMATO) return 'atual'
    if (stored > VERSAO_DO_FORMATO) return 'mais-novo'

    const previous: [string, string][] = []
    const data: Dados = {}
    for (const [fullKey, raw] of chavesSalvas()) {
      const key = fullKey.slice(PREFIX.length)
      if (chaveDeControle(key)) continue
      try {
        data[key] = JSON.parse(raw)
        previous.push([fullKey, raw])
      } catch {
        // ilegível: fica como está
      }
    }
    const next = Object.entries(migrarDados(data, stored)).map(([key, value]) => [PREFIX + key, JSON.stringify(value)] as const)
    if (rawVersion !== null) previous.push([PREFIX + CHAVE_VERSAO, rawVersion])
    substituirChaves(previous, [...next, [PREFIX + CHAVE_VERSAO, String(VERSAO_DO_FORMATO)]])
    return 'migrado'
  } catch {
    return 'falhou'
  }
}

// ---------- Backup ----------

/**
 * Formato do arquivo de cópia: `data` tem as chaves sem o prefixo, com os valores já decodificados, e
 * `version` é a versão do formato desses dados (arquivos antigos têm 1; os novos, a VERSAO_DO_FORMATO).
 */
export interface BackupData {
  app: 'bichodex'
  version: number
  exportedAt: string
  data: Record<string, unknown>
}

/**
 * Resultado da leitura de um arquivo de cópia. Com `ok`, `backup` já está migrado para a versão atual e
 * `ignoradas` lista as chaves conhecidas que estavam fora do formato e ficaram de fora. Sem `ok`, o
 * motivo: `invalido` (não é uma cópia do Bichodex) ou `versao-mais-nova` (feita por um app mais novo).
 */
export type LeituraDoBackup =
  | { ok: true; backup: BackupData; ignoradas: string[] }
  | { ok: false; motivo: 'invalido' | 'versao-mais-nova' }

/** Tudo o que o app guarda neste navegador, para levar a outro aparelho (sem as chaves de controle). */
export function exportBackup(): BackupData {
  const data: Record<string, unknown> = {}
  for (const [fullKey, raw] of chavesSalvas()) {
    const key = fullKey.slice(PREFIX.length)
    if (chaveDeControle(key)) continue
    try {
      data[key] = JSON.parse(raw)
    } catch {
      // valor corrompido: fica de fora da cópia
    }
  }
  return { app: 'bichodex', version: VERSAO_DO_FORMATO, exportedAt: new Date().toISOString(), data }
}

/**
 * Lê uma cópia exportada. Confere a versão: cópia antiga é migrada para o formato atual; cópia de versão
 * maior que a deste app é recusada (o app precisa ser atualizado antes). Em qualquer versão, `seen` e
 * `zoo` passam por normalizarIds (o arquivo vem de fora: um que se declare da versão atual não passa pelas
 * migrações e poderia trazer ids repetidos, zero ou negativos). Chaves conhecidas fora do formato saem da
 * cópia e são listadas em `ignoradas`. Arquivos sem `version` são tratados como versão 1.
 */
export function parseBackup(text: string): LeituraDoBackup {
  try {
    const file: unknown = JSON.parse(text)
    if (!objeto(file) || file.app !== 'bichodex' || !objeto(file.data)) return { ok: false, motivo: 'invalido' }
    const version = file.version ?? 1
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return { ok: false, motivo: 'invalido' }
    if (version > VERSAO_DO_FORMATO) return { ok: false, motivo: 'versao-mais-nova' }

    const dataOnly = Object.fromEntries(Object.entries(file.data).filter(([key]) => !chaveDeControle(key)))
    const data: Dados = {}
    const ignoradas: string[] = []
    const migrado = { ...migrarDados(dataOnly, version) }
    if ('seen' in migrado) migrado.seen = normalizarIds(migrado.seen)
    if ('zoo' in migrado) migrado.zoo = normalizarIds(migrado.zoo)
    for (const [key, value] of Object.entries(migrado)) {
      if (formatoValido(key, value)) data[key] = value
      else ignoradas.push(key)
    }
    const exportedAt = typeof file.exportedAt === 'string' ? file.exportedAt : ''
    return { ok: true, backup: { app: 'bichodex', version: VERSAO_DO_FORMATO, exportedAt, data }, ignoradas }
  } catch {
    return { ok: false, motivo: 'invalido' }
  }
}

/**
 * Substitui os dados deste navegador pelos da cópia (já lida por parseBackup, na versão atual): apaga as
 * chaves `bichodex:` e grava as da cópia, a versão do formato e a data da cópia (para o lembrete de backup).
 * A data vem do arquivo, que não é confiável: se estiver no futuro em relação a `now`, grava `now` (uma
 * data futura calaria o lembrete para sempre); se for ilegível, não grava nenhuma.
 * As cópias `:corrupt` não são apagadas, nem `migratedFrom` (senão o link antigo somaria os dados de novo). Se a gravação falhar no meio (cota cheia, por exemplo), desfaz:
 * devolve os valores antigos, exatamente como estavam, e relança o erro para quem chama avisar a pessoa.
 */
export function restoreBackup(backup: BackupData, now = new Date()): void {
  if (backup.version !== VERSAO_DO_FORMATO) throw new Error('A cópia precisa passar por parseBackup antes de ser restaurada.')
  // chaves e valores atuais são lidos antes de apagar: servem para desfazer se algo der errado
  const previous = chavesSalvas().filter(([key]) => !copiaCorrompida(key) && key !== PREFIX + CHAVE_MUDANCA)
  // os textos a gravar são montados antes de apagar qualquer coisa (um valor que não vira JSON falha aqui)
  const next = Object.entries(backup.data)
    .filter(([key]) => !chaveDeControle(key))
    .map(([key, value]) => [PREFIX + key, JSON.stringify(value)] as const)
  const control: [string, string][] = [[PREFIX + CHAVE_VERSAO, String(VERSAO_DO_FORMATO)]]
  const exportadoEm = Date.parse(backup.exportedAt)
  if (!Number.isNaN(exportadoEm)) {
    const data = exportadoEm > now.getTime() ? now.toISOString() : backup.exportedAt
    control.push([PREFIX + CHAVE_ULTIMO_BACKUP, JSON.stringify(data)])
  }
  substituirChaves(previous, [...next, ...control])
}

// ---------- Lembrete de backup e armazenamento persistente ----------

/** A partir de quantas espécies avistadas o lembrete de backup aparece. */
export const LEMBRETE_MINIMO_DE_ESPECIES = 5
/** De quantos em quantos dias o lembrete de backup volta, contando da última cópia ou do "Depois". */
export const LEMBRETE_INTERVALO_EM_DIAS = 30

/** Anota que uma cópia foi exportada agora; o lembrete some pelos próximos LEMBRETE_INTERVALO_EM_DIAS. */
export function registrarBackupFeito(now = new Date()): void {
  save(CHAVE_ULTIMO_BACKUP, now.toISOString())
}

/** Anota que a pessoa adiou o lembrete; ele volta depois de LEMBRETE_INTERVALO_EM_DIAS. */
export function adiarLembreteDeBackup(now = new Date()): void {
  save(CHAVE_LEMBRETE_ADIADO, now.toISOString())
}

/**
 * true se é hora de lembrar a pessoa de exportar uma cópia: ela tem pelo menos
 * LEMBRETE_MINIMO_DE_ESPECIES avistadas e não exportou, importou nem adiou o lembrete nos últimos
 * LEMBRETE_INTERVALO_EM_DIAS. Datas ilegíveis ou no futuro (relógio mexido, valor estranho) são ignoradas,
 * como se não existissem.
 */
export function lembreteDeBackupDevido(seenCount: number, now = new Date()): boolean {
  if (seenCount < LEMBRETE_MINIMO_DE_ESPECIES) return false
  const dates = [load<string | null>(CHAVE_ULTIMO_BACKUP, null), load<string | null>(CHAVE_LEMBRETE_ADIADO, null)]
    .map((text) => (text ? Date.parse(text) : NaN))
    .filter((time) => !Number.isNaN(time) && time <= now.getTime())
  if (!dates.length) return true
  return now.getTime() - Math.max(...dates) >= LEMBRETE_INTERVALO_EM_DIAS * 24 * 60 * 60 * 1000
}

/**
 * Pede ao navegador para não apagar os dados do site quando faltar espaço (navigator.storage.persist).
 * Devolve true se o armazenamento está (ou ficou) persistente; false se o navegador negou ou não tem a
 * função. Alguns navegadores decidem sozinhos, outros perguntam à pessoa (o Firefox abre um aviso de
 * permissão): por isso o App só chama a partir de um gesto da pessoa (marcar uma espécie), nunca ao abrir.
 */
export async function pedirPersistencia(): Promise<boolean> {
  try {
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (!storage?.persist) return false
    if (await storage.persisted?.()) return true
    return await storage.persist()
  } catch {
    return false
  }
}
