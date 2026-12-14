// Testes do storage.ts (Vitest, `npm test`): migração do formato, validação ao ler, cópias `:corrupt`,
// travas de gravação (dados de app mais novo, cópia que não coube), backup de ida e volta, versões
// desconhecidas, restauração atômica, lembrete de backup e armazenamento persistente.
// Rodam no Node, com um localStorage de mentira em memória (MemoriaLocal) no lugar do navegador.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LEMBRETE_INTERVALO_EM_DIAS,
  VERSAO_DO_FORMATO,
  adiarLembreteDeBackup,
  exportBackup,
  lembreteDeBackupDevido,
  load,
  migrarArmazenamento,
  migrarDados,
  parseBackup,
  pedirPersistencia,
  registrarBackupFeito,
  restoreBackup,
  save,
} from './storage'

/**
 * localStorage em memória, com duas formas de simular cota cheia: falhar na enésima gravação (uma vez) ou
 * recusar sempre as chaves que casam com um padrão.
 */
class MemoriaLocal {
  private itens = new Map<string, string>()
  /** Quantas gravações ainda dão certo antes de uma falhar (uma vez só); nulo = nunca falha. */
  falharApos: number | null = null
  /** Chaves cuja gravação sempre falha enquanto o padrão estiver aqui; nulo = nenhuma. */
  recusar: RegExp | null = null

  get length() {
    return this.itens.size
  }
  /** Nome da chave na posição `index`, como no navegador. */
  key(index: number) {
    return [...this.itens.keys()][index] ?? null
  }
  /** Texto bruto da chave, ou nulo. */
  getItem(key: string) {
    return this.itens.get(key) ?? null
  }
  /** Grava o texto; lança erro se a chave casa com `recusar` ou quando a contagem de `falharApos` chega a zero. */
  setItem(key: string, value: string) {
    if (this.recusar?.test(key)) throw new Error('QuotaExceededError')
    if (this.falharApos !== null) {
      if (this.falharApos === 0) {
        this.falharApos = null
        throw new Error('QuotaExceededError')
      }
      this.falharApos--
    }
    this.itens.set(key, value)
  }
  /** Apaga a chave. */
  removeItem(key: string) {
    this.itens.delete(key)
  }
  /** Todo o conteúdo, para comparar o antes e o depois. */
  tudo() {
    return Object.fromEntries(this.itens)
  }
}

let memoria: MemoriaLocal

/** Grava direto o texto bruto de uma chave `bichodex:`, como uma versão antiga do app teria deixado. */
function bruto(key: string, raw: string) {
  memoria.setItem('bichodex:' + key, raw)
}

/** Dados de quem já usa o app no formato 1 (sem a chave de versão). */
function gravarDadosV1() {
  bruto('place', JSON.stringify({ lat: -21.18, lng: -47.81, label: 'Ribeirão Preto' }))
  bruto('radius', '10')
  bruto('seen', '[101,202,303]')
  bruto('zoo', '[202]')
  bruto('seenAt', JSON.stringify({ 101: '2026-10-01T09:30', 202: '2026-10-02T15:00' }))
  bruto('progress', JSON.stringify({ day: '2026-11-20', opened: [101], sightings: [{ id: 101, iconic: 'Aves' }], streak: 3, best: 7 }))
  bruto('theme', '"original"')
}

beforeEach(() => {
  memoria = new MemoriaLocal()
  vi.stubGlobal('localStorage', memoria)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('migração do formato salvo', () => {
  it('leva os dados do formato 1 para o atual sem perder a dex', () => {
    gravarDadosV1()
    expect(migrarArmazenamento()).toBe('migrado')
    expect(load('schemaVersion', 0)).toBe(VERSAO_DO_FORMATO)
    expect(load('seen', [])).toEqual([101, 202, 303])
    expect(load('zoo', [])).toEqual([202])
    expect(load('seenAt', {})).toEqual({ 101: '2026-10-01T09:30', 202: '2026-10-02T15:00' })
    expect(load('place', null)).toEqual({ lat: -21.18, lng: -47.81, label: 'Ribeirão Preto' })
    expect(load('radius', 0)).toBe(10)
    expect(load<{ streak: number; best: number } | null>('progress', null)).toMatchObject({ streak: 3, best: 7 })
    expect(load('theme', '')).toBe('original')
  })

  it('1 → 2 limpa ids repetidos ou ilegíveis mantendo a ordem da dex', () => {
    const migrado = migrarDados({ seen: [5, '7', 5, null, 3.5, -1, 9], zoo: ['7', 7], seenAt: { 5: '2026-01-01T10:00', 7: 123 }, radius: 25 }, 1)
    expect(migrado).toEqual({ seen: [5, 7, 9], zoo: [7], seenAt: { 5: '2026-01-01T10:00' }, radius: 25 })
  })

  it('não mexe em quem já está na versão atual', () => {
    gravarDadosV1()
    migrarArmazenamento()
    const antes = memoria.tudo()
    expect(migrarArmazenamento()).toBe('atual')
    expect(memoria.tudo()).toEqual(antes)
  })

  it('em navegador vazio só grava a versão', () => {
    expect(migrarArmazenamento()).toBe('migrado')
    expect(memoria.tudo()).toEqual({ 'bichodex:schemaVersion': String(VERSAO_DO_FORMATO) })
  })

  it('não toca em dados gravados por um app mais novo', () => {
    gravarDadosV1()
    bruto('schemaVersion', String(VERSAO_DO_FORMATO + 1))
    const antes = memoria.tudo()
    expect(migrarArmazenamento()).toBe('mais-novo')
    expect(memoria.tudo()).toEqual(antes)
  })

  it('com dados de um app mais novo, ler e gravar não mudam nada no armazenamento', () => {
    gravarDadosV1()
    // valores que só o formato novo entenderia: para este app, estão fora do formato
    bruto('seen', '{"ids":[101,202]}')
    bruto('trail', '{quebrado')
    bruto('schemaVersion', String(VERSAO_DO_FORMATO + 1))
    const antes = memoria.tudo()
    expect(migrarArmazenamento()).toBe('mais-novo')
    expect(load('seen', [])).toEqual([])
    expect(load('trail', null)).toBeNull()
    expect(load('radius', 5)).toBe(10)
    save('seen', [])
    save('radius', 3)
    registrarBackupFeito()
    adiarLembreteDeBackup()
    expect(memoria.tudo()).toEqual(antes)
  })

  it('a migração não mexe nas cópias :corrupt, com ou sem o momento no nome', () => {
    gravarDadosV1()
    bruto('seen:corrupt', '[9,9]')
    bruto('seen:corrupt:1790000000000', '["x"]')
    bruto('seen:corrupt:1790000000000-1', '{quebrado')
    expect(migrarArmazenamento()).toBe('migrado')
    expect(memoria.getItem('bichodex:seen:corrupt')).toBe('[9,9]')
    expect(memoria.getItem('bichodex:seen:corrupt:1790000000000')).toBe('["x"]')
    expect(memoria.getItem('bichodex:seen:corrupt:1790000000000-1')).toBe('{quebrado')
  })

  it('se a gravação falhar no meio, os dados ficam como estavam', () => {
    gravarDadosV1()
    const antes = memoria.tudo()
    memoria.falharApos = 3
    expect(migrarArmazenamento()).toBe('falhou')
    expect(memoria.tudo()).toEqual(antes)
  })

  it('deixa quieta a chave que não é JSON e não mexe nas chaves de outros apps da origem', () => {
    gravarDadosV1()
    bruto('trail', '{quebrado')
    memoria.setItem('parentes:stats', '{"jogos":3}')
    expect(migrarArmazenamento()).toBe('migrado')
    expect(memoria.getItem('bichodex:trail')).toBe('{quebrado')
    expect(memoria.getItem('parentes:stats')).toBe('{"jogos":3}')
    expect(load('seen', [])).toEqual([101, 202, 303])
  })

  it('recusa versão maior que a atual ou sem sentido', () => {
    expect(() => migrarDados({}, VERSAO_DO_FORMATO + 1)).toThrow()
    expect(() => migrarDados({}, 0)).toThrow()
    expect(() => migrarDados({}, 1.5)).toThrow()
  })
})

describe('validação ao ler', () => {
  it('devolve o valor salvo quando o formato está certo', () => {
    save('seen', [1, 2])
    save('trail', { start: 1, place: 'Mata', found: [{ id: 4, name: 'Sabiá' }] })
    expect(load('seen', [])).toEqual([1, 2])
    expect(load('trail', null)).toEqual({ start: 1, place: 'Mata', found: [{ id: 4, name: 'Sabiá' }] })
  })

  it('devolve o padrão quando a chave não existe, sem criar nada', () => {
    expect(load('seen', [9])).toEqual([9])
    expect(memoria.length).toBe(0)
  })

  it('JSON quebrado: segue com o padrão e guarda o bruto em :corrupt', () => {
    bruto('seen', '[1,2,')
    expect(load('seen', [])).toEqual([])
    expect(memoria.getItem('bichodex:seen:corrupt')).toBe('[1,2,')
    expect(memoria.getItem('bichodex:seen')).toBeNull()
  })

  it('formato errado: segue com o padrão e guarda o bruto em :corrupt', () => {
    const casos: [string, string, unknown][] = [
      ['seen', '{"a":1}', []],
      ['seen', 'null', []],
      ['zoo', '["x"]', []],
      ['seenAt', '[1]', {}],
      ['place', '{"lat":"x","lng":1,"label":"a"}', null],
      ['radius', '"dez"', 10],
      ['radius', '0', 10],
      ['progress', '{"day":1}', null],
      ['trail', '{"start":1}', null],
      ['daily', '{"key":"k"}', null],
      ['game2048', '[]', { score: 0, maxTile: 0 }],
      ['theme', '42', 'original'],
    ]
    for (const [key, raw, padrao] of casos) {
      // cada caso começa sem cópia anterior da chave (a segunda cópia iria para outra chave)
      memoria.removeItem(`bichodex:${key}:corrupt`)
      bruto(key, raw)
      expect(load(key, padrao), `${key} = ${raw}`).toEqual(padrao)
      expect(memoria.getItem(`bichodex:${key}:corrupt`), `${key} = ${raw}`).toBe(raw)
    }
  })

  it('aceita os formatos antigos válidos: progresso sem recorde e trilha encerrada', () => {
    bruto('progress', JSON.stringify({ day: '2026-01-01', opened: [], sightings: [], streak: 1 }))
    bruto('trail', JSON.stringify({ start: 1, place: 'Mata', found: [], ended: 2 }))
    bruto('place', 'null')
    expect(load<{ streak: number } | null>('progress', null)?.streak).toBe(1)
    expect(load<{ ended: number } | null>('trail', null)?.ended).toBe(2)
    expect(load('place', { lat: 0 })).toBeNull()
    expect(memoria.length).toBe(3)
  })

  it('chave sem validador é lida como está', () => {
    bruto('novidade', '{"x":1}')
    expect(load('novidade', null)).toEqual({ x: 1 })
  })

  it('sem espaço para a cópia :corrupt, o bruto fica na chave original', () => {
    bruto('seen', '"oi"')
    memoria.falharApos = 0
    expect(load('seen', [])).toEqual([])
    expect(memoria.getItem('bichodex:seen')).toBe('"oi"')
  })

  it('sem espaço para a cópia :corrupt, gravar a chave não cobre o bruto', () => {
    bruto('seen', '[1,2,')
    memoria.recusar = /:corrupt/
    expect(load('seen', [])).toEqual([])
    // é o que o App faz ao montar: grava de volta o valor padrão que acabou de ler
    save('seen', [])
    save('seen', [7])
    expect(memoria.getItem('bichodex:seen')).toBe('[1,2,')
    // as outras chaves seguem gravando
    save('radius', 3)
    expect(memoria.getItem('bichodex:radius')).toBe('3')

    // quando a cópia passa a caber, ela é feita antes de gravar o valor novo
    memoria.recusar = null
    save('seen', [7])
    expect(memoria.getItem('bichodex:seen:corrupt')).toBe('[1,2,')
    expect(memoria.getItem('bichodex:seen')).toBe('[7]')
  })

  it('a trava de gravação cai quando o valor ilegível da chave já foi trocado por outro', () => {
    bruto('seen', '[1,2,')
    memoria.recusar = /:corrupt/
    expect(load('seen', [])).toEqual([])
    // outra aba (ou a restauração de um backup) gravou um valor bom
    bruto('seen', '[5]')
    save('seen', [5, 6])
    expect(memoria.getItem('bichodex:seen')).toBe('[5,6]')
  })

  it('duas quarentenas da mesma chave guardam as duas cópias, sem cobrir a primeira', () => {
    bruto('seen', '[1,2,')
    expect(load('seen', [])).toEqual([])
    bruto('seen', '{"a":1}')
    expect(load('seen', [])).toEqual([])
    expect(memoria.getItem('bichodex:seen')).toBeNull()
    expect(memoria.getItem('bichodex:seen:corrupt')).toBe('[1,2,')
    const outras = Object.entries(memoria.tudo()).filter(([key]) => key.startsWith('bichodex:seen:corrupt:'))
    expect(outras).toHaveLength(1)
    expect(outras[0][0]).toMatch(/^bichodex:seen:corrupt:\d+$/)
    expect(outras[0][1]).toBe('{"a":1}')

    // o mesmo texto da primeira cópia não gera outra
    bruto('seen', '[1,2,')
    expect(load('seen', [])).toEqual([])
    expect(Object.keys(memoria.tudo()).filter((key) => key.startsWith('bichodex:seen'))).toHaveLength(2)
  })

  it('localStorage indisponível não derruba a leitura nem a gravação', () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('SecurityError')
      },
      setItem() {
        throw new Error('SecurityError')
      },
    })
    expect(load('seen', [1])).toEqual([1])
    expect(() => save('seen', [2])).not.toThrow()
    expect(migrarArmazenamento()).toBe('falhou')
  })
})

describe('backup', () => {
  it('ida e volta: exportar, ler e restaurar em outro navegador dá os mesmos dados', () => {
    gravarDadosV1()
    migrarArmazenamento()
    const copia = exportBackup()
    expect(copia.version).toBe(VERSAO_DO_FORMATO)
    const texto = JSON.stringify(copia)

    memoria = new MemoriaLocal()
    vi.stubGlobal('localStorage', memoria)
    const lido = parseBackup(texto)
    if (!lido.ok) throw new Error('a cópia devia ser aceita')
    expect(lido.ignoradas).toEqual([])
    restoreBackup(lido.backup)

    expect(exportBackup().data).toEqual(copia.data)
    expect(load('seen', [])).toEqual([101, 202, 303])
    expect(load('schemaVersion', 0)).toBe(VERSAO_DO_FORMATO)
    // quem acabou de importar tem uma cópia daquela data: o lembrete não aparece logo em seguida
    expect(load('lastBackupAt', '')).toBe(copia.exportedAt)
  })

  it('a cópia não leva chaves de controle nem cópias :corrupt', () => {
    gravarDadosV1()
    migrarArmazenamento()
    registrarBackupFeito()
    adiarLembreteDeBackup()
    bruto('trail:corrupt', '{"start":1}')
    bruto('trail:corrupt:1790000000000', '{"start":2}')
    const { data } = exportBackup()
    expect(Object.keys(data).sort()).toEqual(['place', 'progress', 'radius', 'seen', 'seenAt', 'theme', 'zoo'])
  })

  it('cópia antiga (versão 1, como o app exportava antes) é migrada ao ler', () => {
    const antiga = { app: 'bichodex', version: 1, exportedAt: '2026-06-01T12:00:00.000Z', data: { seen: [4, 4, '8'], zoo: [4], radius: 5 } }
    const lido = parseBackup(JSON.stringify(antiga))
    if (!lido.ok) throw new Error('a cópia antiga devia ser aceita')
    expect(lido.backup.version).toBe(VERSAO_DO_FORMATO)
    expect(lido.backup.data).toEqual({ seen: [4, 8], zoo: [4], radius: 5 })
    expect(lido.backup.exportedAt).toBe('2026-06-01T12:00:00.000Z')
  })

  it('cópia sem o campo de versão é tratada como versão 1', () => {
    const lido = parseBackup(JSON.stringify({ app: 'bichodex', exportedAt: '2026-06-01T12:00:00.000Z', data: { seen: [1, 1] } }))
    expect(lido.ok && lido.backup.data).toEqual({ seen: [1] })
  })

  it('cópia de versão maior que a do app é recusada, com motivo próprio', () => {
    const futura = { app: 'bichodex', version: VERSAO_DO_FORMATO + 1, exportedAt: '2027-01-01T00:00:00.000Z', data: { seen: [1] } }
    expect(parseBackup(JSON.stringify(futura))).toEqual({ ok: false, motivo: 'versao-mais-nova' })
  })

  it('arquivo que não é cópia do Bichodex é recusado', () => {
    const invalidos = [
      'não é json',
      'null',
      '[]',
      JSON.stringify({ app: 'outro', version: 1, data: {} }),
      JSON.stringify({ app: 'bichodex', version: 1, data: null }),
      JSON.stringify({ app: 'bichodex', version: 1, data: [] }),
      JSON.stringify({ app: 'bichodex', version: '2', data: {} }),
      JSON.stringify({ app: 'bichodex', version: 0, data: {} }),
    ]
    for (const texto of invalidos) expect(parseBackup(texto), texto).toEqual({ ok: false, motivo: 'invalido' })
  })

  it('chave fora do formato sai da cópia e é listada; chaves de controle do arquivo são descartadas', () => {
    const copia = {
      app: 'bichodex',
      version: VERSAO_DO_FORMATO,
      exportedAt: '2026-06-01T12:00:00.000Z',
      data: {
        seen: [1, 2],
        place: 'aqui',
        radius: -3,
        schemaVersion: 99,
        'seen:corrupt': 'x',
        'seen:corrupt:1790000000000': 'y',
        lastBackupAt: 'ontem',
      },
    }
    const lido = parseBackup(JSON.stringify(copia))
    if (!lido.ok) throw new Error('a cópia devia ser aceita')
    expect(lido.backup.data).toEqual({ seen: [1, 2] })
    expect(lido.ignoradas.sort()).toEqual(['place', 'radius'])
  })

  it('cópia que se declara da versão atual também tem os ids de seen e zoo limpos', () => {
    const copia = { app: 'bichodex', version: VERSAO_DO_FORMATO, exportedAt: '', data: { seen: [5, 5, 5, -1, 0], zoo: [5, 0, 5], radius: 3 } }
    const lido = parseBackup(JSON.stringify(copia))
    if (!lido.ok) throw new Error('a cópia devia ser aceita')
    expect(lido.backup.data).toEqual({ seen: [5], zoo: [5], radius: 3 })
    expect(lido.ignoradas).toEqual([])
  })

  it('restaurar grava a data da cópia; data no futuro vira a de agora e data ilegível não é gravada', () => {
    const agora = new Date('2026-11-27T12:00:00.000Z')
    /** Restaura uma cópia com essa data e devolve o texto bruto de lastBackupAt. */
    const restaurarCom = (exportedAt: string) => {
      const lido = parseBackup(JSON.stringify({ app: 'bichodex', version: VERSAO_DO_FORMATO, exportedAt, data: { seen: [1] } }))
      if (!lido.ok) throw new Error('a cópia devia ser aceita')
      restoreBackup(lido.backup, agora)
      return memoria.getItem('bichodex:lastBackupAt')
    }
    expect(restaurarCom('2026-06-01T12:00:00.000Z')).toBe('"2026-06-01T12:00:00.000Z"')
    expect(restaurarCom('2999-01-01T00:00:00.000Z')).toBe('"2026-11-27T12:00:00.000Z"')
    // com a data corrigida, o lembrete volta no prazo normal
    const depois = new Date(agora.getTime() + LEMBRETE_INTERVALO_EM_DIAS * 24 * 60 * 60 * 1000)
    expect(lembreteDeBackupDevido(50, agora)).toBe(false)
    expect(lembreteDeBackupDevido(50, depois)).toBe(true)
    expect(restaurarCom('sem data')).toBeNull()
  })

  it('restaurar substitui os dados atuais, mas preserva as cópias :corrupt e as chaves de outros apps', () => {
    gravarDadosV1()
    migrarArmazenamento()
    bruto('game2048', '{"score":10,"maxTile":8}')
    bruto('trail:corrupt', '{quebrado')
    bruto('trail:corrupt:1790000000000', '[outro')
    memoria.setItem('parentes:stats', '{"jogos":3}')
    const lido = parseBackup(JSON.stringify({ app: 'bichodex', version: 1, exportedAt: 'sem data', data: { seen: [77] } }))
    if (!lido.ok) throw new Error('a cópia devia ser aceita')
    restoreBackup(lido.backup)
    expect(memoria.tudo()).toEqual({
      'bichodex:seen': '[77]',
      'bichodex:schemaVersion': String(VERSAO_DO_FORMATO),
      'bichodex:trail:corrupt': '{quebrado',
      'bichodex:trail:corrupt:1790000000000': '[outro',
      'parentes:stats': '{"jogos":3}',
    })
  })

  it('restauração atômica: se a gravação falhar no meio, volta tudo como estava e relança o erro', () => {
    gravarDadosV1()
    migrarArmazenamento()
    const antes = memoria.tudo()
    const lido = parseBackup(JSON.stringify({ app: 'bichodex', version: 1, exportedAt: '2026-06-01T12:00:00.000Z', data: { seen: [1], zoo: [], radius: 3 } }))
    if (!lido.ok) throw new Error('a cópia devia ser aceita')
    memoria.falharApos = 2
    expect(() => restoreBackup(lido.backup)).toThrow('QuotaExceededError')
    expect(memoria.tudo()).toEqual(antes)
  })

  it('restoreBackup recusa cópia que não passou por parseBackup', () => {
    gravarDadosV1()
    const antes = memoria.tudo()
    expect(() => restoreBackup({ app: 'bichodex', version: 1, exportedAt: '', data: { seen: [1] } })).toThrow()
    expect(memoria.tudo()).toEqual(antes)
  })
})

describe('lembrete de backup', () => {
  const agora = new Date('2026-11-27T12:00:00.000Z')
  /** Data `dias` dias antes de `agora`. */
  const diasAtras = (dias: number) => new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000)

  it('não aparece para quem tem poucas espécies', () => {
    expect(lembreteDeBackupDevido(0, agora)).toBe(false)
    expect(lembreteDeBackupDevido(4, agora)).toBe(false)
  })

  it('aparece para quem tem espécies e nunca exportou', () => {
    expect(lembreteDeBackupDevido(5, agora)).toBe(true)
  })

  it('some depois de exportar e volta quando passa o intervalo', () => {
    registrarBackupFeito(diasAtras(LEMBRETE_INTERVALO_EM_DIAS - 1))
    expect(lembreteDeBackupDevido(50, agora)).toBe(false)
    registrarBackupFeito(diasAtras(LEMBRETE_INTERVALO_EM_DIAS))
    expect(lembreteDeBackupDevido(50, agora)).toBe(true)
  })

  it('"Depois" adia pelo mesmo intervalo, mesmo com a última cópia antiga', () => {
    registrarBackupFeito(diasAtras(90))
    adiarLembreteDeBackup(diasAtras(2))
    expect(lembreteDeBackupDevido(50, agora)).toBe(false)
    adiarLembreteDeBackup(diasAtras(LEMBRETE_INTERVALO_EM_DIAS + 1))
    expect(lembreteDeBackupDevido(50, agora)).toBe(true)
  })

  it('data ilegível conta como nunca exportou', () => {
    save('lastBackupAt', 'ontem')
    expect(lembreteDeBackupDevido(50, agora)).toBe(true)
  })

  it('data no futuro é ignorada: não cala o lembrete', () => {
    save('lastBackupAt', '2999-01-01T00:00:00.000Z')
    expect(lembreteDeBackupDevido(50, agora)).toBe(true)
    // o "Depois" de verdade continua valendo, e um "Depois" no futuro também é ignorado
    adiarLembreteDeBackup(diasAtras(2))
    expect(lembreteDeBackupDevido(50, agora)).toBe(false)
    save('backupSnoozedAt', '2999-01-01T00:00:00.000Z')
    expect(lembreteDeBackupDevido(50, agora)).toBe(true)
  })
})

describe('armazenamento persistente', () => {
  it('pede ao navegador e devolve a resposta', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { storage: { persisted: async () => false, persist } })
    expect(await pedirPersistencia()).toBe(true)
    expect(persist).toHaveBeenCalledOnce()
  })

  it('não pede de novo se já está persistente', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', { storage: { persisted: async () => true, persist } })
    expect(await pedirPersistencia()).toBe(true)
    expect(persist).not.toHaveBeenCalled()
  })

  it('devolve falso quando o navegador nega, não tem a função ou dá erro', async () => {
    vi.stubGlobal('navigator', { storage: { persisted: async () => false, persist: async () => false } })
    expect(await pedirPersistencia()).toBe(false)
    vi.stubGlobal('navigator', {})
    expect(await pedirPersistencia()).toBe(false)
    vi.stubGlobal('navigator', {
      storage: {
        persist: async () => {
          throw new Error('negado')
        },
      },
    })
    expect(await pedirPersistencia()).toBe(false)
  })
})
