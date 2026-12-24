// Gera public/municipios-ibge.json: os limites dos municípios do Brasil (malha simplificada do IBGE) com nome e
// estado, para o app descobrir a cidade sem mandar a localização a ninguém (src/municipios.ts).
// Uso: npm run municipios. Só precisa rodar de novo quando o IBGE publicar uma malha nova.
import { writeFile } from 'node:fs/promises'

const API = 'https://servicodados.ibge.gov.br/api'
const MALHA = `${API}/v3/malhas/paises/BR?intrarregiao=municipio&qualidade=minima&formato=application/json`
const NOMES = `${API}/v1/localidades/municipios?view=nivelado`
const SAIDA = new URL('../public/municipios-ibge.json', import.meta.url)

/** Baixa um JSON; lança erro em status HTTP fora de 2xx. */
async function baixar(url) {
  const resposta = await fetch(url)
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status} em ${url}`)
  return resposta.json()
}

const [malha, lista] = await Promise.all([baixar(MALHA), baixar(NOMES)])
const nomes = new Map(lista.map((m) => [String(m['municipio-id']), [m['municipio-nome'], m['UF-nome']]]))
const formas = Object.values(malha.objects)[0].geometries

const municipios = formas.map((forma) => {
  const nome = nomes.get(forma.properties.codarea)
  if (!nome) throw new Error(`Município sem nome: ${forma.properties.codarea}`)
  // No TopoJSON, o índice negativo (~i) é a mesma linha percorrida ao contrário; aqui o sentido não importa.
  return [...nome, forma.arcs.flat(Infinity).map((i) => (i < 0 ? ~i : i))]
})
if (municipios.length < 5570) throw new Error(`Só ${municipios.length} municípios na malha; esperava 5570 ou mais`)

const naMalha = new Set(formas.map((f) => f.properties.codarea))
const faltando = [...nomes].filter(([id]) => !naMalha.has(id)).map(([, nome]) => nome.join(', '))

const { scale, translate } = malha.transform
const texto = JSON.stringify({ fonte: 'IBGE, malha municipal (qualidade mínima)', scale, translate, arcs: malha.arcs, municipios })
await writeFile(SAIDA, texto)
console.log(`${municipios.length} municípios, ${Math.round(texto.length / 1024)} KB. Sem limite na malha: ${faltando.join('; ') || 'nenhum'}`)
