// Testes do municipios.ts (Vitest, `npm test`), com o arquivo de verdade que vai para o site: capitais, cidade
// com o nome do estado, ilha, litoral, pontos fora do Brasil. E do reverseGeocode: qual serviço é chamado.
import texto from '../public/municipios-ibge.json?raw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { acharMunicipio, type MalhaMunicipal } from './municipios'

const malha = JSON.parse(texto) as MalhaMunicipal

describe('acharMunicipio', () => {
  it.each([
    ['Ribeirão Preto, São Paulo', -21.17, -47.81],
    ['São Paulo', -23.55, -46.63],
    ['Brasília, Distrito Federal', -15.79, -47.88],
    ['Manaus, Amazonas', -3.1, -60.02],
    ['Rio de Janeiro', -22.98, -43.19],
    ['Fernando de Noronha, Pernambuco', -3.84, -32.41],
  ])('%s', (nome, lat, lng) => {
    expect(acharMunicipio(malha, lat, lng)).toBe(nome)
  })

  it.each([
    ['Buenos Aires', -34.6, -58.38],
    ['Lisboa', 38.72, -9.14],
    ['alto-mar', -25, -40],
  ])('fora do Brasil é nulo: %s', (_nome, lat, lng) => {
    expect(acharMunicipio(malha, lat, lng)).toBeNull()
  })
})

describe('reverseGeocode', () => {
  // módulos novos a cada teste: a malha baixada fica guardada em municipios.ts
  beforeEach(() => vi.resetModules())
  afterEach(() => vi.unstubAllGlobals())

  /** Troca o fetch por um que serve a malha (ou falha) e responde no lugar da BigDataCloud; devolve a função e as URLs pedidas. */
  async function simular(malhaNoAr = true) {
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      if (url.includes('bigdatacloud')) return Response.json({ city: 'Pela reserva', principalSubdivision: 'Estado' })
      return malhaNoAr ? new Response(texto) : new Response(null, { status: 503 })
    })
    const { reverseGeocode } = await import('./api')
    return { reverseGeocode, urls }
  }

  it('no Brasil usa só o IBGE: a posição não vai à BigDataCloud', async () => {
    const { reverseGeocode, urls } = await simular()
    expect(await reverseGeocode(-21.17, -47.81)).toBe('Ribeirão Preto, São Paulo')
    expect(urls).toEqual(['./municipios-ibge.json'])
  })

  it('longe do Brasil pergunta à BigDataCloud, sem baixar a malha', async () => {
    const { reverseGeocode, urls } = await simular()
    expect(await reverseGeocode(38.72, -9.14)).toBe('Pela reserva, Estado')
    expect(urls).toHaveLength(1)
  })

  it('em país vizinho, a malha não reconhece e a BigDataCloud responde', async () => {
    const { reverseGeocode } = await simular()
    expect(await reverseGeocode(-25.28, -57.63)).toBe('Pela reserva, Estado')
  })

  it('usa a BigDataCloud se a malha não puder ser baixada', async () => {
    const { reverseGeocode } = await simular(false)
    expect(await reverseGeocode(-21.17, -47.81)).toBe('Pela reserva, Estado')
  })
})
