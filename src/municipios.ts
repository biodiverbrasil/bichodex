// Descobre o município de um ponto dentro do próprio aparelho, com os limites do IBGE guardados em
// public/municipios-ibge.json (gerado por scripts/gerar-municipios.mjs). A localização não sai daqui.
// O arquivo (~400 KB comprimido) só é baixado quando `municipioDoPonto` é chamada. Usado pelo api.ts.

/** Conteúdo de municipios-ibge.json: linhas de divisa compartilhadas, no formato compacto do TopoJSON. */
export interface MalhaMunicipal {
  /** Fator [lng, lat] que transforma os inteiros das linhas em graus. */
  scale: [number, number]
  /** Origem [lng, lat], em graus. */
  translate: [number, number]
  /** Cada linha é uma lista de pontos inteiros; do segundo em diante, a diferença para o anterior. */
  arcs: number[][][]
  /** Nome, estado e índices das linhas que formam o contorno. */
  municipios: [string, string, number[]][]
}

/** Um ponto fora de todos os contornos ainda vale para a divisa mais próxima até esta distância (a malha é simplificada). */
const TOLERANCIA_KM = 3
/** Retângulo, em graus, que contém o Brasil com as ilhas; fora dele nem vale baixar a malha. */
const BRASIL = { sul: -34, norte: 5.5, oeste: -74.1, leste: -28.7 }
/** Quilômetros em um grau de latitude. */
const KM_POR_GRAU = 111.2

/** Distância, em km, da origem (0, 0) ao segmento a–b, com os pontos já em km. */
function distanciaAoSegmento(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const tamanho = dx * dx + dy * dy
  const t = tamanho ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / tamanho)) : 0
  return Math.hypot(ax + t * dx, ay + t * dy)
}

/**
 * "Cidade, Estado" do ponto, ou nulo fora do Brasil. Um ponto está dentro do município quando uma reta que sai
 * dele cruza o contorno um número ímpar de vezes; como a divisa é compartilhada, cada linha é contada uma vez só.
 */
export function acharMunicipio(malha: MalhaMunicipal, lat: number, lng: number): string | null {
  const kmPorGrauLng = KM_POR_GRAU * Math.cos((lat * Math.PI) / 180)
  const cruzaImpar: boolean[] = []
  let maisPerto = -1
  let menorDistancia = TOLERANCIA_KM

  malha.arcs.forEach((linha, indice) => {
    let impar = false
    let x = 0
    let y = 0
    let anteriorX = 0
    let anteriorY = 0
    linha.forEach(([dx, dy], i) => {
      x += dx
      y += dy
      // posição em km, com o ponto procurado na origem
      const px = (x * malha.scale[0] + malha.translate[0] - lng) * kmPorGrauLng
      const py = (y * malha.scale[1] + malha.translate[1] - lat) * KM_POR_GRAU
      if (i > 0) {
        if (py > 0 !== anteriorY > 0 && px - (py * (anteriorX - px)) / (anteriorY - py) > 0) impar = !impar
        const distancia = distanciaAoSegmento(anteriorX, anteriorY, px, py)
        if (distancia < menorDistancia) {
          menorDistancia = distancia
          maisPerto = indice
        }
      }
      anteriorX = px
      anteriorY = py
    })
    cruzaImpar.push(impar)
  })

  const achado =
    malha.municipios.find(([, , linhas]) => linhas.reduce((dentro, i) => dentro !== cruzaImpar[i], false)) ??
    malha.municipios.find(([, , linhas]) => linhas.includes(maisPerto))
  // o Set evita "São Paulo, São Paulo"
  return achado ? [...new Set([achado[0], achado[1]])].join(', ') : null
}

/** Download da malha em andamento ou pronto; volta a nulo se falhar, para a próxima chamada tentar de novo. */
let malhaBaixada: Promise<MalhaMunicipal> | null = null

/** Baixa a malha (uma vez por página aberta) e devolve o município do ponto, ou nulo fora do Brasil; lança erro se o download falhar. */
export async function municipioDoPonto(lat: number, lng: number): Promise<string | null> {
  if (lat < BRASIL.sul || lat > BRASIL.norte || lng < BRASIL.oeste || lng > BRASIL.leste) return null
  malhaBaixada ??= fetch('./municipios-ibge.json')
    .then((resposta) => {
      if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
      return resposta.json() as Promise<MalhaMunicipal>
    })
    .catch((erro) => {
      malhaBaixada = null
      throw erro
    })
  return acharMunicipio(await malhaBaixada, lat, lng)
}
