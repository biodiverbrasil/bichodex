// Testes da mudança de endereço (Vitest, `npm test`): a página antiga de verdade (endereco-antigo/mudanca.js)
// monta o link com um navegador de mentira, e src/mudanca.ts lê, valida e junta os dados.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import scriptAntigo from '../endereco-antigo/mudanca.js?raw'
import { jaTrazido, juntar, juntarEstatisticas, lerPacote, lerPedido, origemConhecida, trazer } from './mudanca'
import { exportBackup, migrarArmazenamento, parseBackup, restoreBackup } from './storage'

/** localStorage em memória; com `limite`, recusa gravações depois de tantas. */
class Memoria {
  itens = new Map<string, string>()
  limite: number | null = null
  get length() {
    return this.itens.size
  }
  key(index: number) {
    return [...this.itens.keys()][index] ?? null
  }
  getItem(key: string) {
    return this.itens.get(key) ?? null
  }
  setItem(key: string, value: string) {
    if (this.limite !== null && this.limite-- <= 0) {
      this.limite = null
      throw new Error('QuotaExceededError')
    }
    this.itens.set(key, value)
  }
  removeItem(key: string) {
    this.itens.delete(key)
  }
  tudo() {
    return Object.fromEntries(this.itens)
  }
}

let memoria: Memoria
beforeEach(() => {
  memoria = new Memoria()
  vi.stubGlobal('localStorage', memoria)
})
afterEach(() => vi.unstubAllGlobals())

/** Roda a página antiga com esses dados guardados; devolve o endereço de destino e o armazenamento dela. */
async function paginaAntiga(itens: Record<string, unknown>, { hash = '', semCompactar = false } = {}) {
  const antiga = new Memoria()
  for (const [key, value] of Object.entries(itens)) antiga.itens.set(key, typeof value === 'string' ? value : JSON.stringify(value))
  const antes = antiga.tudo()
  let destino = ''
  const elementos: Record<string, Record<string, unknown>> = {}
  const janela: { mudancaPronta?: Promise<void> } = {}
  const documento = { getElementById: (id: string) => (elementos[id] ??= { hidden: true }) }
  const local = { hash, replace: (url: string) => void (destino = url) }
  new Function('window', 'document', 'location', 'localStorage', 'navigator', 'CompressionStream', scriptAntigo)(
    janela, documento, local, antiga, {}, semCompactar ? undefined : CompressionStream,
  )
  await janela.mudancaPronta
  expect(antiga.tudo()).toEqual(antes) // a página antiga nunca mexe nos dados
  return { destino, elementos }
}

/** Bytes em base64url, como no link. */
const base64url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
/** Link montado à mão com um objeto qualquer (sem compactar). */
const codigoDe = (value: unknown) => '0.' + base64url(new TextEncoder().encode(JSON.stringify(value)))
/** Pedido de um endereço completo. */
const pedidoDe = (url: string) => lerPedido(new URL(url).hash)

const STATS = { played: 10, wins: 8, streak: 3, best: 5, last: 100, dist: [1, 2, 3, 2], lastRecorded: 100 }
const ANTIGOS = {
  'bichodex:seen': [101, 202, 303],
  'bichodex:zoo': [202],
  'bichodex:seenAt': { 101: '2026-10-01T08:00' },
  'bichodex:place': { lat: -21.2, lng: -47.8, label: 'Ribeirão Preto · São José 🐦' },
  'bichodex:radius': 25,
  'bichodex:theme': '"cordel"',
  'bichodex:progress': { day: '2026-12-13', opened: [1], sightings: [], streak: 4, best: 9 },
  'bichodex:game2048': { score: 900, maxTile: 128 },
  'bichodex:daily': { key: 'x', taxon: { id: 1 } },
  'bichodex:seen:corrupt': '[1,',
  'parentes:stats': STATS,
  'parentes:day:100': { done: true },
  'conexoes:photos': false,
  'outro-site': 'segredo',
}

describe('da página antiga ao app novo', () => {
  it.each([false, true])('leva tudo para um navegador vazio (sem compactar: %s)', async (semCompactar) => {
    const { destino } = await paginaAntiga(ANTIGOS, { hash: '#/especie/42', semCompactar })
    expect(destino).toContain(semCompactar ? '#migrar=0.' : '#migrar=1.')
    const { codigo, rota } = pedidoDe(destino)
    expect(rota).toBe('#/especie/42')

    migrarArmazenamento()
    const pacote = await lerPacote(codigo!)
    expect(pacote.especies).toBe(3)
    trazer(pacote)
    const data = exportBackup().data
    expect(data.seen).toEqual([101, 202, 303])
    expect(data.zoo).toEqual([202])
    expect(data.seenAt).toEqual({ 101: '2026-10-01T08:00' })
    expect(data.place).toEqual(ANTIGOS['bichodex:place'])
    expect(data.radius).toBe(25)
    expect(data.theme).toBe('cordel')
    expect(data.progress).toEqual(ANTIGOS['bichodex:progress'])
    expect(data.game2048).toEqual({ score: 900, maxTile: 128 })
    expect(JSON.parse(memoria.getItem('parentes:stats')!)).toEqual(STATS)
    expect(memoria.getItem('conexoes:photos')).toBe('false')
    // não vêm: cache, cópias ilegíveis, partida do dia e dados de outros sites da mesma origem
    for (const key of ['bichodex:daily', 'bichodex:seen:corrupt', 'parentes:day:100', 'outro-site']) expect(memoria.getItem(key)).toBeNull()
  })

  it('sem dados do Bichodex, só redireciona, mantendo a rota', async () => {
    expect((await paginaAntiga({ 'outro-site': 'x' }, { hash: '#/jogos/2048' })).destino).toMatch(/\/#\/jogos\/2048$/)
    expect((await paginaAntiga({})).destino).not.toContain('#')
    // um # que não é rota do app não passa adiante
    expect((await paginaAntiga({}, { hash: '#migrar=0.abc' })).destino).not.toContain('#')
  })

  it('um valor ilegível na página antiga não impede de levar os outros', async () => {
    const { destino } = await paginaAntiga({ 'bichodex:seen': [5], 'bichodex:trail': '{quebrado' })
    expect((await lerPacote(pedidoDe(destino).codigo!)).dados).toEqual({ seen: [5] })
  })

  it('uma dex enorme cabe no link', async () => {
    const seen = Array.from({ length: 10_000 }, (_, i) => 1000 + ((i * 7919) % 1_500_000))
    const seenAt = Object.fromEntries(seen.map((id, i) => [id, `2026-0${(i % 9) + 1}-1${i % 10}T1${i % 10}:${10 + (i % 50)}`]))
    const { destino } = await paginaAntiga({ 'bichodex:seen': seen, 'bichodex:seenAt': seenAt })
    expect(destino.length).toBeLessThan(300_000)
    expect((await lerPacote(pedidoDe(destino).codigo!)).especies).toBe(new Set(seen).size)
  })

  it('se o link ficar grande demais, não redireciona e oferece a cópia, que o app importa', async () => {
    const { destino, elementos } = await paginaAntiga(
      { 'bichodex:seen': [1], 'bichodex:seenAt': Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [i, '2026-01-01T10:00'])) },
      { semCompactar: true },
    )
    expect(destino).toBe('')
    expect(elementos.baixar.hidden).toBe(false)
    expect(elementos.novo.hidden).toBe(false)
  })
})

describe('abrir de novo', () => {
  it('o mesmo pacote não entra duas vezes: espécie desmarcada aqui não volta', async () => {
    const abrir = async () => lerPacote(pedidoDe((await paginaAntiga(ANTIGOS)).destino).codigo!)
    migrarArmazenamento()
    trazer(await abrir())
    memoria.setItem('bichodex:seen', '[101,303]')
    const antes = memoria.tudo()
    const denovo = await abrir()
    expect(jaTrazido(denovo)).toBe(true)
    trazer(denovo)
    expect(memoria.tudo()).toEqual(antes)
  })

  it('restaurar um backup não faz o pacote antigo entrar outra vez, e a anotação não vai na cópia', async () => {
    migrarArmazenamento()
    const pacote = await lerPacote(pedidoDe((await paginaAntiga(ANTIGOS)).destino).codigo!)
    trazer(pacote)
    expect(exportBackup().data).not.toHaveProperty('migratedFrom')
    const lido = parseBackup(JSON.stringify({ app: 'bichodex', version: 1, data: { seen: [7] } }))
    if (!lido.ok) throw new Error('a cópia devia ser aceita')
    restoreBackup(lido.backup)
    expect(jaTrazido(pacote)).toBe(true)
  })
})

describe('juntar com o que já existe', () => {
  it('soma as espécies, com as antigas primeiro, e respeita o que foi marcado aqui', () => {
    const r = juntar(
      { seen: [303, 404], zoo: [404], seenAt: { 303: 'aqui' }, theme: 'campo', radius: 10, place: null },
      { seen: [101, 303], zoo: [101, 303], seenAt: { 101: 'veio', 303: 'veio' }, theme: 'cordel', radius: 50, place: { lat: 1, lng: 2, label: 'x' } },
    )
    expect(r.seen).toEqual([101, 303, 404])
    expect(r.zoo).toEqual([101, 404])
    expect(r.seenAt).toEqual({ 101: 'veio', 303: 'aqui' })
    expect(r.theme).toBe('campo')
    expect(r.radius).toBe(10)
    expect(r.place).toEqual({ lat: 1, lng: 2, label: 'x' }) // não havia local aqui
  })

  it('se o app novo só foi aberto, sem espécies, valem as preferências antigas', () => {
    const r = juntar({ seen: [], theme: 'original', radius: 10 }, { seen: [1], theme: 'cordel', radius: 50 })
    expect([r.theme, r.radius]).toEqual(['cordel', 50])
  })

  it('emenda a sequência de dias seguidos e guarda o maior recorde', () => {
    const p = (day: string, streak: number, best: number, opened: number[] = []) => ({ day, streak, best, opened, sightings: [] })
    const seq = (aqui: object, veio: object) => juntar({ progress: aqui }, { progress: veio }).progress
    expect(seq(p('2026-12-14', 1, 1), p('2026-12-13', 4, 9))).toMatchObject({ day: '2026-12-14', streak: 5, best: 9 })
    expect(seq(p('2026-12-14', 1, 1), p('2026-12-10', 4, 9))).toMatchObject({ streak: 1, best: 9 })
    expect(seq(p('2027-01-01', 1, 1, [1]), p('2027-01-01', 7, 7, [2]))).toMatchObject({ streak: 7, opened: [1, 2] })
    expect(seq(p('2027-01-01', 2, 2), p('2026-12-30', 3, 3))).toMatchObject({ streak: 5, best: 5 })
  })

  it('soma as estatísticas dos jogos', () => {
    const r = juntarEstatisticas({ played: 2, wins: 2, streak: 2, best: 2, last: 102, dist: [2, 0, 0, 0], lastRecorded: 102 }, STATS)
    expect(r).toEqual({ played: 12, wins: 10, streak: 5, best: 5, last: 102, dist: [3, 2, 3, 2], lastRecorded: 102 })
    const nunca = { played: 1, wins: 0, streak: 0, best: 0, last: null, dist: [0, 0, 0, 0], lastRecorded: 101 }
    expect(juntarEstatisticas(nunca, STATS)).toMatchObject({ played: 11, streak: 3, last: 100, lastRecorded: 101 })
  })

  it('se faltar espaço no meio, tudo volta como estava', async () => {
    migrarArmazenamento()
    memoria.setItem('bichodex:seen', '[9]')
    memoria.setItem('parentes:stats', JSON.stringify(STATS))
    const pacote = await lerPacote(pedidoDe((await paginaAntiga(ANTIGOS)).destino).codigo!)
    // 11 gravações: 8 chaves do app, 2 dos jogos e a anotação do pacote; falha em cada uma delas
    for (let n = 0; n < 11; n++) {
      const antes = memoria.tudo()
      memoria.limite = n
      expect(() => trazer(pacote)).toThrow()
      expect(memoria.tudo()).toEqual(antes)
    }
    memoria.limite = null
    trazer(pacote)
    expect(exportBackup().data.seen).toEqual([101, 202, 303, 9])
  })
})

describe('links montados por outra pessoa', () => {
  it('só a origem antiga dispensa a pergunta', () => {
    expect(origemConhecida('https://robsonbaioco.github.io/bichodex/')).toBe(true)
    for (const url of ['', 'https://mal.example/', 'https://robsonbaioco.github.io.mal.example/', 'http://robsonbaioco.github.io/']) {
      expect(origemConhecida(url)).toBe(false)
    }
  })

  it('a rota só pode ser do app', () => {
    expect(lerPedido('#migrar=1.ab&rota=%23%2Fdex')).toEqual({ codigo: '1.ab', rota: '#/dex' })
    for (const rota of ['https%3A%2F%2Fmal.example', 'javascript%3Aalert(1)', '%23%2F%3Cscript%3E', '%E0%A4%A']) {
      expect(lerPedido(`#migrar=1.ab&rota=${rota}`).rota).toBe('')
    }
    expect(lerPedido('#/dex').codigo).toBeNull()
    expect(lerPedido('').codigo).toBeNull()
  })

  it('recusa pacote quebrado, de outro app ou de formato mais novo', async () => {
    for (const codigo of ['', '1.', '0.!!', '2.abcd', '1.abcd', '0.abcd', codigoDe([]), codigoDe({ app: 'outro', data: {} }), codigoDe({ app: 'bichodex', version: 99, data: {} })]) {
      await expect(lerPacote(codigo)).rejects.toThrow()
    }
  })

  it('recusa um pacote pequeno que se abre num texto gigante', async () => {
    const bytes = new TextEncoder().encode(' '.repeat(9_000_000))
    const pequeno = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    await expect(lerPacote('1.' + base64url(new Uint8Array(pequeno)))).rejects.toThrow('grande demais')
  })

  it('descarta chaves desconhecidas e valores fora do formato', async () => {
    const pacote = await lerPacote(
      codigoDe({
        app: 'bichodex',
        version: 2,
        data: { seen: [1, 1, -5, 'x'], place: 'aqui', radius: -1, daily: { key: 'k', taxon: { id: 1 } }, novidade: 1, schemaVersion: 99, migratedFrom: ['a'] },
        jogos: { 'parentes:stats': { played: 'muito' }, 'conexoes:day:1': { x: 1 }, 'onde-vive:seen-help': true, 'bichodex:seen': [9], 'outro-site': 'x' },
      }),
    )
    expect(pacote.dados).toEqual({ seen: [1] })
    expect(pacote.jogos).toEqual({ 'onde-vive:seen-help': true })
  })
})
