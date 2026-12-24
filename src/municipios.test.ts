// Testes do municipios.ts (Vitest, `npm test`), com o arquivo de verdade que vai para o site: capitais, cidade
// com o nome do estado, ilha, litoral, pontos fora do Brasil. E do reverseGeocode: qual serviço é chamado.
import texto from '../public/municipios-ibge.json?raw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reverseGeocode } from './api'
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
  afterEach(() => vi.unstubAllGlobals())

  /** Troca o fetch por um que serve a malha local e responde (ou falha) no lugar da BigDataCloud; devolve as URLs pedidas. */
  function simular(busca: string, bigDataCloud: () => Response) {
    const urls: string[] = []
    vi.stubGlobal('location', { search: busca })
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      return url.includes('bigdatacloud') ? bigDataCloud() : new Response(texto)
    })
    return urls
  }

  it('usa a BigDataCloud por padrão', async () => {
    const urls = simular('', () => Response.json({ city: 'Santos', principalSubdivision: 'São Paulo' }))
    expect(await reverseGeocode(-23.96, -46.33)).toBe('Santos, São Paulo')
    expect(urls).toHaveLength(1)
  })

  it('cai no IBGE quando a BigDataCloud falha', async () => {
    simular('', () => new Response(null, { status: 503 }))
    expect(await reverseGeocode(-21.17, -47.81)).toBe('Ribeirão Preto, São Paulo')
  })

  it('com ?lugar=ibge não chama a BigDataCloud', async () => {
    const urls = simular('?lugar=ibge', () => Response.json({ city: 'errado' }))
    expect(await reverseGeocode(-21.17, -47.81)).toBe('Ribeirão Preto, São Paulo')
    expect(urls.some((u) => u.includes('bigdatacloud'))).toBe(false)
  })
})
