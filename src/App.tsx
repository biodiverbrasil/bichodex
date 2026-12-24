// Componente raiz e dono do estado do app: local e raio, filtros, lista de espécies da área, dex (avistadas,
// onde e quando), progresso das missões, trilha e tema. Busca as espécies via api.ts, grava o estado no
// localStorage via storage.ts e distribui tudo para as abas (Explorar, Mapa, Minha dex, Missões, Jogos)
// e para as camadas por cima (ficha, compartilhar, colorir, baralho, trilha, temas, trocar local).
// A navegação é por hash: #/<aba>, #/jogos/<id> e #/especie/<id> (ficha).
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  PER_PAGE,
  fetchCategoryCounts,
  fetchSpecies,
  reverseGeocode,
  rotuloDasCoordenadas,
  searchWorldSpecies,
  type Place,
  type SpeciesCount,
  type Taxon,
} from './api'
import { municipioDoPonto } from './municipios'
import { CATEGORIES, type Category } from './categories'
import { Backup } from './components/Backup'
import { Coloring } from './components/Coloring'
import { Deck } from './components/Deck'
import { Dex } from './components/Dex'
import { Games } from './components/Games'
import { Highlights } from './components/Highlights'
import { LocationPicker } from './components/LocationPicker'
import { Missions } from './components/Missions'
import { ShareAchievement } from './components/ShareAchievement'
import { SpeciesCard } from './components/SpeciesCard'
import { SpeciesDetail } from './components/SpeciesDetail'
import { ThemePicker } from './components/ThemePicker'
import { Trail, type TrailState } from './components/Trail'
import { RARITIES, displayName, formatNumber, localDateTime, normalizeText, type Rarity, type SeenWhere } from './format'
import { dailyCategory, loadProgress, withOpened, withSighting, withoutSighting } from './missions'
import type { SpecialDay } from './specialDays'
import { load, pedirPersistencia, save } from './storage'
import {
  applyTextSize,
  applyTheme,
  loadIntensity,
  loadTextSize,
  loadTheme,
  type Intensity,
  type TextSize,
  type ThemeId,
} from './themes'

// o mapa traz uma biblioteca grande: só é baixado quando a aba é aberta
const MapView = lazy(() => import('./components/MapView'))

/** Abas da barra inferior; o id é também o trecho do endereço (#/explorar...). */
type View = 'explorar' | 'mapa' | 'dex' | 'missoes' | 'jogos'

/** Abas na ordem em que aparecem na barra de navegação. */
const TABS: { id: View; label: string; emoji: string }[] = [
  { id: 'explorar', label: 'Explorar', emoji: '🔎' },
  { id: 'mapa', label: 'Mapa', emoji: '🗺️' },
  { id: 'dex', label: 'Minha dex', emoji: '📖' },
  { id: 'missoes', label: 'Missões', emoji: '🎯' },
  { id: 'jogos', label: 'Jogos', emoji: '🎮' },
]

/**
 * Aba indicada pelo endereço; nulo quando o endereço é o de uma ficha (ou qualquer outro não reconhecido),
 * caso em que a aba atual não muda e a ficha abre por cima dela.
 */
function viewFromHash(): View | null {
  if (location.hash.length <= 1) return 'explorar'
  // #/jogos/<id> abre direto um jogo (link compartilhado).
  const match = location.hash.match(/^#\/(explorar|mapa|dex|missoes|jogos)$/) ?? location.hash.match(/^#\/(jogos)\/[\w-]+$/)
  return match ? (match[1] as View) : null
}

/** Limites do raio de busca, em km. */
const MIN_RADIUS = 1
const MAX_RADIUS = 100

/**
 * Lista de espécies da área carregada até agora. `total` é o que o iNaturalist diz existir; `page`, a última
 * página baixada. Status: carregando a 1ª página, pronta, erro na 1ª, carregando mais, erro ao carregar mais.
 */
interface ListState {
  items: SpeciesCount[]
  total: number
  page: number
  status: 'loading' | 'done' | 'error' | 'more' | 'moreError'
}

/** Lista vazia à espera da primeira página (usada ao mudar qualquer filtro). */
const EMPTY_LIST: ListState = { items: [], total: 0, page: 0, status: 'loading' }

/** Id da espécie da ficha aberta, lido de #/especie/<id>; nulo se o endereço não for de ficha. */
function selectedFromHash(): number | null {
  const match = location.hash.match(/^#\/especie\/(\d+)$/)
  return match ? Number(match[1]) : null
}

/** Faixa de registros de uma raridade por extenso, para a linha de resumo ("5 a 24 registros"). */
function rarityRange(rarity: Rarity): string {
  if (rarity.max === Infinity) return `${rarity.min} registros ou mais`
  if (rarity.min <= 1) return `até ${rarity.max} registros`
  return `${rarity.min} a ${rarity.max} registros`
}

/** Ícone do app (decorativo: o nome vem ao lado). */
function Logo() {
  return <img className="logo" src="./icon.svg" alt="" width="36" height="36" />
}

/**
 * App inteiro. Sem local escolhido mostra só a tela de boas-vindas; com local, o cabeçalho, a aba ativa e
 * a barra de abas. Estados marcados como persistidos são gravados no localStorage a cada mudança.
 */
export default function App() {
  // persistidos: place, radius, seen, zoo, seenAt, progress, trail (tema e letra são gravados por themes.ts)
  const [place, setPlace] = useState<Place | null>(() => load('place', null))
  const [radius, setRadius] = useState<number>(() => load('radius', 10))
  /** Valor do controle de raio enquanto é arrastado; só vira `radius` (e refaz as buscas) após uma pausa. */
  const [radiusDraft, setRadiusDraft] = useState(radius)
  /** Ids das espécies avistadas, na ordem da marcação (a posição + 1 é o "nº da sua dex"). */
  const [seen, setSeen] = useState<number[]>(() => load('seen', []))
  /** Entre as avistadas, as que foram vistas no zoológico (as demais, na natureza). */
  const [zooIds, setZooIds] = useState<number[]>(() => load('zoo', []))
  /** Quando cada espécie foi vista (data e hora locais, AAAA-MM-DDTHH:MM); começa no momento da marcação e pode ser mudado. */
  const [seenAt, setSeenAt] = useState<Record<number, string>>(() => load('seenAt', {}))
  /** Grupo de uma data comemorativa usado como filtro, no lugar de uma categoria fixa. */
  const [special, setSpecial] = useState<Category | null>(null)
  /** Resultados da busca por nome no catálogo mundial (para a seção "Fora da sua região"). */
  const [worldResults, setWorldResults] = useState<Taxon[]>([])
  const [categoryId, setCategoryId] = useState('all')
  /** Termo do campo "Filtrar por nome" (compartilhado entre Explorar e Mapa). */
  const [query, setQuery] = useState('')
  /** Painel "Trocar local" aberto. */
  const [changingPlace, setChangingPlace] = useState(false)
  const [list, setList] = useState<ListState>(EMPTY_LIST)
  /** Quantidade de espécies por grupo icônico na área, mostrada nas categorias. */
  const [counts, setCounts] = useState<Record<string, number>>({})
  /** Espécie da ficha aberta; acompanha o hash #/especie/<id>. */
  const [selectedId, setSelectedId] = useState(selectedFromHash)
  /** Aumentar refaz a busca da lista (botão "Tentar de novo"). */
  const [reloadKey, setReloadKey] = useState(0)
  /** Espécie aberta no cartão de conquista (compartilhar avistamento). */
  const [sharing, setSharing] = useState<Taxon | null>(null)
  /** Espécie aberta na página de colorir. */
  const [coloring, setColoring] = useState<Taxon | null>(null)
  const [rarityId, setRarityId] = useState('all')
  const [threatened, setThreatened] = useState(false)
  /** Páginas grandes, ligadas na primeira busca por nome, que percorre o catálogo inteiro da área. */
  const [bulk, setBulk] = useState(false)
  /** Registros da espécie mais registrada da área: escala do medidor de frequência da ficha. */
  const [topCount, setTopCount] = useState(1)
  const [theme, setTheme] = useState<ThemeId>(loadTheme)
  const [pickingTheme, setPickingTheme] = useState(false)
  const [intensity, setIntensity] = useState<Intensity>(loadIntensity)
  const [textSize, setTextSize] = useState<TextSize>(loadTextSize)
  const [view, setView] = useState<View>(() => viewFromHash() ?? 'explorar')
  /** Progresso das missões e conquistas (missions.ts). */
  const [progress, setProgress] = useState(loadProgress)
  /** Baralho de espécies não vistas ("já viu este?") aberto. */
  const [deckOpen, setDeckOpen] = useState(false)
  /** Trilha em andamento (sobrevive a recarregar a página); nula quando não há trilha. */
  const [trail, setTrail] = useState<TrailState | null>(() => load('trail', null))
  /** Tela da trilha aberta; minimizada, vira um botão flutuante. */
  const [trailOpen, setTrailOpen] = useState(false)
  /** Último avistamento feito fora da ficha, mostrado num aviso rápido que não interrompe a navegação. */
  const [justSeen, setJustSeen] = useState<{ taxon: Taxon; ordinal: number } | null>(null)

  /** Número da busca da lista em vigor; respostas de buscas antigas (filtros já trocados) são descartadas. */
  const request = useRef(0)
  /** Se a ficha aberta foi aberta de dentro do app (aí fechar volta no histórico) ou veio de um link. */
  const openedHere = useRef(false)
  /** Elemento no fim da lista que dispara a rolagem infinita ao aparecer. */
  const sentinel = useRef<HTMLDivElement>(null)

  // a data comemorativa, quando escolhida, tem prioridade sobre a categoria da barra
  const category: Category = special ?? CATEGORIES.find((c) => c.id === categoryId) ?? CATEGORIES[0]
  const seenSet = useMemo(() => new Set(seen), [seen])

  // Com filtro de raridade as páginas são maiores, para atravessar rápido as espécies fora da faixa;
  // as raras ficam no fim da lista, então são pedidas em ordem crescente.
  const rarity = RARITIES.find((r) => r.id === rarityId) ?? null
  const order = rarity?.id === 'rare' ? 'asc' : 'desc'
  const perPage = bulk ? 500 : rarity ? 200 : PER_PAGE

  /** Posição da espécie no ranking regional (1 = mais registrada), qualquer que seja a ordem carregada. */
  const numberAt = useCallback(
    (index: number) => (order === 'asc' ? list.total - index : index + 1),
    [order, list.total],
  )

  // as buscas dependem da posição, e não do objeto `place`: o nome da cidade chega depois e não pode refazê-las
  const lat = place?.lat
  const lng = place?.lng

  useEffect(() => save('place', place), [place])
  // o app foi fechado antes de o nome chegar: procura de novo, só no aparelho
  useEffect(() => {
    if (place) void darNome(place, municipioDoPonto)
  }, [])
  useEffect(() => save('radius', radius), [radius])
  // espera 400 ms sem mexer no controle de raio antes de aplicar, para não disparar uma busca por passo
  useEffect(() => {
    const timer = setTimeout(() => setRadius(radiusDraft), 400)
    return () => clearTimeout(timer)
  }, [radiusDraft])
  useEffect(() => save('seen', seen), [seen])
  useEffect(() => save('zoo', zooIds), [zooIds])
  useEffect(() => save('seenAt', seenAt), [seenAt])
  useEffect(() => applyTheme(theme, intensity), [theme, intensity])
  useEffect(() => applyTextSize(textSize), [textSize])
  useEffect(() => save('progress', progress), [progress])
  useEffect(() => save('trail', trail), [trail])
  // abrir uma ficha conta para as missões do dia (fichas abertas hoje)
  useEffect(() => {
    if (selectedId != null) setProgress((current) => withOpened(current, selectedId))
  }, [selectedId])

  // Navegação: o hash manda na aba e na ficha (os botões voltar/avançar do navegador funcionam).
  useEffect(() => {
    const onHashChange = () => {
      setSelectedId(selectedFromHash())
      const next = viewFromHash()
      if (next) {
        setView(next)
        window.scrollTo({ top: 0 })
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  // Contagem de espécies por categoria; refeita ao mudar local, raio ou o filtro de ameaça.
  useEffect(() => {
    if (!place) return
    const controller = new AbortController()
    setCounts({})
    fetchCategoryCounts(place, radius, threatened, controller.signal)
      .then(setCounts)
      .catch(() => {}) // contagens são um complemento; a lista funciona sem elas
    return () => controller.abort()
  }, [lat, lng, radius, threatened])

  // Primeira página da lista: qualquer mudança de local, raio, categoria ou filtro recomeça do zero.
  useEffect(() => {
    if (!place) return
    const controller = new AbortController()
    const id = ++request.current
    setList(EMPTY_LIST)
    fetchSpecies({ place, radiusKm: radius, category, threatened, page: 1, perPage, order }, controller.signal)
      .then((data) => {
        if (id !== request.current) return
        setList({ items: data.results, total: data.total, page: 1, status: 'done' })
        if (order === 'desc') setTopCount(data.results[0]?.count ?? 1)
      })
      .catch((error) => {
        if (error.name !== 'AbortError' && id === request.current) setList({ ...EMPTY_LIST, status: 'error' })
      })
    // na ordem crescente a lista não traz a espécie mais registrada, usada como escala do medidor da ficha
    if (order === 'asc') {
      fetchSpecies({ place, radiusKm: radius, category, threatened, page: 1, perPage: 1 }, controller.signal)
        .then((data) => id === request.current && setTopCount(data.results[0]?.count ?? 1))
        .catch(() => {})
    }
    return () => controller.abort()
  }, [lat, lng, radius, category, threatened, perPage, order, reloadKey])

  // A lista vem ordenada por registros: passada a faixa da raridade escolhida, não há mais o que buscar.
  const lastCount = list.items[list.items.length - 1]?.count
  const pastRarity =
    !!rarity && lastCount != null && (order === 'asc' ? lastCount > rarity.max : lastCount < rarity.min)
  const hasMore = list.items.length < list.total && !pastRarity

  /**
   * Baixa a próxima página da lista e junta às já carregadas (sem repetir espécies). Não faz nada se não
   * houver mais páginas ou se já houver uma busca em curso. Não usa AbortController: se os filtros mudarem
   * no meio, a resposta é descartada pela comparação com `request`.
   */
  const loadMore = useCallback(() => {
    if (!place || !hasMore || (list.status !== 'done' && list.status !== 'moreError')) return
    const id = request.current
    const page = list.page + 1
    setList((current) => ({ ...current, status: 'more' }))
    fetchSpecies({ place, radiusKm: radius, category, threatened, page, perPage, order })
      .then((data) => {
        if (id !== request.current) return
        setList((current) => {
          const known = new Set(current.items.map((item) => item.taxon.id))
          const fresh = data.results.filter((item) => !known.has(item.taxon.id))
          const items = [...current.items, ...fresh]
          // página vazia: o servidor não tem mais nada, mesmo que o total diga o contrário
          return { items, total: data.results.length ? data.total : items.length, page, status: 'done' }
        })
      })
      .catch(() => {
        if (id === request.current) setList((current) => ({ ...current, status: 'moreError' }))
      })
  }, [lat, lng, radius, category, threatened, perPage, order, hasMore, list.status, list.page])

  const filtering = query.trim().length > 0
  const riskNote = threatened ? ' · em risco de extinção' : ''

  // A busca por nome vale para todas as espécies da área, não só as já carregadas: com um termo digitado
  // (e uma pausa na digitação), as páginas restantes são baixadas em sequência, sem depender da rolagem.
  /** Busca por nome ativa: as páginas restantes vão sendo baixadas sozinhas. */
  const [searchAll, setSearchAll] = useState(false)
  // `bulk` não volta a falso quando o termo é apagado: as páginas seguem grandes até recarregar o app
  useEffect(() => {
    if (!query.trim()) return setSearchAll(false)
    const timer = setTimeout(() => {
      setSearchAll(true)
      setBulk(true)
    }, 350)
    return () => clearTimeout(timer)
  }, [query])

  // A mesma busca também consulta o catálogo mundial, para achar espécies sem registro na área
  // (vistas no zoológico ou em viagem, por exemplo).
  useEffect(() => {
    const term = query.trim()
    setWorldResults([])
    if (term.length < 3) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchWorldSpecies(term, controller.signal)
        .then(setWorldResults)
        .catch(() => {})
    }, 500)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  // Com a busca por nome ativa, cada página que termina de chegar puxa a seguinte (só na aba Explorar).
  useEffect(() => {
    if (view === 'explorar' && searchAll && hasMore && list.status === 'done') loadMore()
  }, [view, searchAll, hasMore, list.status, loadMore])

  // Rolagem infinita; durante a busca por nome quem carrega é o efeito acima.
  useEffect(() => {
    const node = sentinel.current
    if (!node || filtering || list.status !== 'done' || !hasMore) return
    const observer = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), {
      rootMargin: '600px',
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [filtering, list.status, hasMore, loadMore, view])

  // O que aparece na grade: a lista carregada, com o número do ranking, filtrada por raridade e pelo nome
  // (popular ou científico). A raridade é filtrada aqui porque a API não tem filtro por quantidade de registros.
  const visible = useMemo(() => {
    const term = normalizeText(query.trim())
    return list.items
      .map((entry, index) => ({ entry, number: numberAt(index) }))
      .filter(
        ({ entry }) =>
          (!rarity || (entry.count >= rarity.min && entry.count <= rarity.max)) &&
          (!term || normalizeText(`${entry.taxon.preferred_common_name ?? ''} ${entry.taxon.name}`).includes(term)),
      )
  }, [list.items, query, rarity, numberAt])

  /** Grava onde a espécie foi vista: entra na lista `zoo` ou sai dela (natureza é o padrão). */
  function setWhere(id: number, where: SeenWhere) {
    setZooIds((current) => {
      const others = current.filter((x) => x !== id)
      return where === 'zoo' ? [...others, id] : others
    })
  }

  // Marcar pela home (cartões, destaques, mapa, dex) mostra só um aviso rápido com a opção de
  // compartilhar, para dar para marcar várias espécies em sequência sem nada abrir por cima.
  // Na ficha o cartão de conquista continua abrindo; o baralho e a trilha têm fluxo próprio, sem aviso.
  // Desmarcar apenas remove.
  /**
   * Marca ou desmarca uma espécie como avistada, atualizando juntos `seen`, `zoo`, `seenAt` e o progresso
   * das missões. `where` só vale ao marcar; `feedback` escolhe entre aviso rápido, cartão de conquista ou nada.
   * Ao marcar, também pede ao navegador para não apagar os dados do site (pedirPersistencia).
   */
  function toggleSeen(taxon: Taxon, where: SeenWhere = 'wild', feedback: 'toast' | 'card' | 'none' = 'toast') {
    if (seenSet.has(taxon.id)) {
      setSeen((current) => current.filter((id) => id !== taxon.id))
      setWhere(taxon.id, 'wild')
      setSeenAt(({ [taxon.id]: _, ...rest }) => rest)
      setProgress((current) => withoutSighting(current, taxon.id))
      setJustSeen((current) => (current?.taxon.id === taxon.id ? null : current))
    } else {
      // pedido feito aqui, no gesto da pessoa, e não ao abrir o app: o Firefox mostra um aviso de permissão
      void pedirPersistencia()
      setSeen((current) => [...current, taxon.id])
      setWhere(taxon.id, where)
      setSeenAt((current) => ({ ...current, [taxon.id]: localDateTime(new Date()) }))
      setProgress((current) => withSighting(current, taxon))
      // o cartão de conquista precisa do nome do local; sem local (ficha aberta por link na boas-vindas) cai no aviso
      if (feedback === 'card' && place) setSharing(taxon)
      else if (feedback !== 'none') setJustSeen({ taxon, ordinal: seen.length + 1 })
    }
  }

  // o aviso de avistamento some sozinho depois de 6 s
  useEffect(() => {
    if (!justSeen) return
    const timer = setTimeout(() => setJustSeen(null), 6000)
    return () => clearTimeout(timer)
  }, [justSeen])

  /** Muda a data e hora do avistamento; valor vazio (campo apagado) é ignorado para não perder a data. */
  const changeSeenAt = useCallback((id: number, value: string) => {
    if (value) setSeenAt((current) => ({ ...current, [id]: value }))
  }, [])

  /** Abre a trilha; se não houver uma em andamento, começa agora no local atual. */
  function startTrail() {
    if (!place) return
    if (!trail) setTrail({ start: Date.now(), place: place.label, found: [] })
    setTrailOpen(true)
  }

  /**
   * Na trilha, tocar numa espécie a inclui (ou tira) do resumo; se ainda não estava na dex, entra também.
   * Tirar da trilha não tira da dex.
   */
  function toggleTrail(taxon: Taxon) {
    setTrail((current) => {
      if (!current) return current
      const found = current.found.some((f) => f.id === taxon.id)
        ? current.found.filter((f) => f.id !== taxon.id)
        : [...current.found, { id: taxon.id, name: displayName(taxon) }]
      return { ...current, found }
    })
    if (!seenSet.has(taxon.id)) toggleSeen(taxon, 'wild', 'none')
  }

  /** Abre a ficha de uma espécie mudando o hash (o efeito de hashchange faz o resto). */
  function openSpecies(id: number) {
    openedHere.current = true
    location.hash = `#/especie/${id}`
  }

  /** Filtra a lista pelo grupo de uma data comemorativa (vindo dos destaques), como uma categoria temporária. */
  function exploreGroup(day: SpecialDay) {
    setSpecial({ id: 'special', label: day.group, emoji: day.emoji, color: 'var(--brand)', taxonId: day.taxonId })
    setQuery('')
  }

  const closeSharing = useCallback(() => setSharing(null), [])
  const closeColoring = useCallback(() => setColoring(null), [])
  const coloringSheet = coloring && <Coloring taxon={coloring} onClose={closeColoring} />

  /**
   * Fecha a ficha. Aberta de dentro do app, volta no histórico (o voltar do celular também fecha);
   * aberta por link, não há para onde voltar, então só limpa o hash sem criar entrada no histórico.
   */
  const closeDetail = useCallback(() => {
    if (openedHere.current) {
      openedHere.current = false
      history.back()
    } else {
      history.replaceState(null, '', location.pathname + location.search)
      setSelectedId(null)
    }
  }, [])

  /**
   * Troca o rótulo provisório (coordenadas) pelo nome que `procurar` achar. Não faz nada se o lugar já tem nome,
   * se nada for achado ou se a pessoa tiver trocado de local enquanto isso.
   */
  async function darNome(alvo: Place, procurar: (lat: number, lng: number) => Promise<string | null>) {
    if (alvo.label !== rotuloDasCoordenadas(alvo.lat, alvo.lng)) return
    const label = await procurar(alvo.lat, alvo.lng).catch(() => null)
    if (label) setPlace((atual) => (atual?.label === alvo.label ? { ...atual, label } : atual))
  }

  /** Troca o local (o efeito de place grava e as buscas recomeçam na hora, sem esperar o nome) e fecha o painel de troca. */
  function pickPlace(next: Place) {
    setPlace(next)
    void darNome(next, reverseGeocode)
    setChangingPlace(false)
    setQuery('')
  }

  // só depois de a busca regional terminar, para uma espécie não aparecer aqui e depois "mudar" para a lista
  const worldOnly = useMemo(() => {
    if (hasMore || list.status !== 'done') return []
    const regional = new Set(list.items.map((item) => item.taxon.id))
    return worldResults.filter((taxon) => !regional.has(taxon.id))
  }, [worldResults, list.items, list.status, hasMore])

  // posição da espécie da ficha na lista carregada; -1 se ela não estiver lá (a ficha busca os dados sozinha)
  const selectedIndex = selectedId == null ? -1 : list.items.findIndex((item) => item.taxon.id === selectedId)

  // Fora do retorno principal porque um link de espécie compartilhado abre a ficha mesmo antes de haver local.
  const detail = selectedId != null && (
    <SpeciesDetail
      id={selectedId}
      entry={list.items[selectedIndex]}
      number={selectedIndex >= 0 ? numberAt(selectedIndex) : undefined}
      maxCount={topCount}
      seen={seenSet.has(selectedId)}
      where={zooIds.includes(selectedId) ? 'zoo' : 'wild'}
      seenAt={seenAt[selectedId]}
      onSeenAtChange={(value) => changeSeenAt(selectedId, value)}
      onToggleSeen={(taxon) => toggleSeen(taxon, 'wild', 'card')}
      onShare={place ? setSharing : undefined}
      onColor={setColoring}
      onClose={closeDetail}
    />
  )

  const themePicker = pickingTheme && (
    <ThemePicker
      current={theme}
      intensity={intensity}
      onPick={setTheme}
      onIntensity={setIntensity}
      textSize={textSize}
      onTextSize={setTextSize}
      onClose={() => setPickingTheme(false)}
    />
  )

  // espécies da lista ainda não vistas: as cartas do baralho
  const unseenRegional = useMemo(
    () => list.items.filter((entry) => !seenSet.has(entry.taxon.id)),
    [list.items, seenSet],
  )

  // Sem local: tela de boas-vindas (escolher local, mudar tema, importar dados de outro aparelho).
  if (!place) {
    return (
      <>
        <main className="welcome">
          <div className="welcome-card">
            <div className="radar" aria-hidden="true">
              <Logo />
            </div>
            <h1>Bichodex</h1>
            <p>
              O catálogo dos seres vivos ao seu redor. Informe onde você está para ver os animais, plantas, fungos e
              outros organismos já registrados na região.
            </p>
            <LocationPicker onPick={pickPlace} />
            <p className="fineprint">
              Sua localização é arredondada (~1 km) e usada apenas para consultar as espécies da área e o nome do
              lugar. <a href="./privacidade.html">Privacidade</a>
              <br />
              Limites municipais: IBGE, Malha Municipal Digital (CC BY 4.0), simplificados.
            </p>
            <button className="link-btn theme-link" onClick={() => setPickingTheme(true)}>
              🎨 Mudar o tema e o tamanho da letra
            </button>
            <Backup importOnly />
          </div>
        </main>
        {detail}
        {coloringSheet}
        {themePicker}
      </>
    )
  }

  // Os filtros são os mesmos em Explorar e no Mapa; lá as categorias viram uma lista, já que não há a barra lateral.
  const filterBar = (withCategory: boolean) => (
      <div className="toolbar">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filtrar por nome…"
          aria-label="Filtrar por nome"
        />
        {withCategory && (
          <label className="radius">
            <span>Categoria</span>
            <select
              value={special ? 'special' : categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value)
                setSpecial(null)
              }}
            >
              {special && <option value="special">{special.label}</option>}
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="radius radius-slider">
          <span>Raio</span>
          <input
            type="range"
            min={MIN_RADIUS}
            max={MAX_RADIUS}
            step={1}
            value={radiusDraft}
            onChange={(e) => setRadiusDraft(Number(e.target.value))}
            aria-valuetext={`${radiusDraft} km`}
          />
          <output>{radiusDraft} km</output>
        </label>
        <label className="radius">
          <span>Raridade</span>
          <select value={rarityId} onChange={(e) => setRarityId(e.target.value)}>
            <option value="all">Todas</option>
            {RARITIES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label className="toggle" title="Espécies classificadas de quase ameaçadas a criticamente em perigo">
          <input type="checkbox" checked={threatened} onChange={(e) => setThreatened(e.target.checked)} />
          <span>⚠ Em risco de extinção</span>
        </label>
      </div>
  )

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="./">
            <Logo />
            <span>Bichodex</span>
          </a>
          <button className="place-pill" onClick={() => setChangingPlace(true)} title="Trocar local">
            <span aria-hidden="true">📍</span>
            <span className="place-name">{place.label}</span>
          </button>
          <span className="seen-counter" title="Espécies que você marcou como avistadas">
            ✓ {formatNumber(seen.length)}
          </span>
          <button className="theme-btn" onClick={() => setPickingTheme(true)} aria-label="Tema e tamanho da letra" title="Tema e tamanho da letra">
            <span aria-hidden="true">🎨</span>
          </button>
        </div>
      </header>

      {view === 'explorar' && (
      <div className="layout">
        <nav className="categories" aria-label="Categorias">
          {special && (
            <button
              className="chip is-active"
              style={{ '--c': special.color } as CSSProperties}
              onClick={() => setSpecial(null)}
              title="Remover este filtro"
            >
              <span aria-hidden="true">{special.emoji}</span>
              <span className="chip-label">{special.label}</span>
              <span className="chip-count">✕</span>
            </button>
          )}
          {CATEGORIES.map((c) => {
            // na categoria ativa o total da lista é o mais exato; nas outras, a contagem por grupo icônico
            const count = c.id === category.id && list.page > 0 ? list.total : c.iconic ? counts[c.iconic] : undefined
            return (
              <button
                key={c.id}
                className={`chip${c.id === category.id ? ' is-active' : ''}`}
                style={{ '--c': c.color } as CSSProperties}
                onClick={() => {
                  setCategoryId(c.id)
                  setSpecial(null)
                  setQuery('')
                  window.scrollTo({ top: 0 })
                }}
                aria-pressed={c.id === category.id}
              >
                <span aria-hidden="true">{c.emoji}</span>
                <span className="chip-label">{c.label}</span>
                {count != null && <span className="chip-count">{formatNumber(count)}</span>}
              </button>
            )
          })}
        </nav>

        <main className="content">
          {!filtering && !special && (
            <Highlights
              place={place}
              radius={radius}
              seen={seenSet}
              onOpen={openSpecies}
              onMarkSeen={toggleSeen}
              onShare={setSharing}
              onExploreGroup={exploreGroup}
            />
          )}

          {filterBar(false)}

          <p className="summary-line" aria-live="polite">
            {list.status === 'loading'
              ? 'Consultando espécies da região…'
              : list.status === 'error'
                ? ''
                : filtering
                  ? hasMore && list.status !== 'moreError'
                    ? `${formatNumber(visible.length)} encontradas · buscando em todas as espécies da área… (${formatNumber(list.items.length)} de ${formatNumber(list.total)})`
                    : `${formatNumber(visible.length)} encontradas · ${category.label}${rarity ? ` · ${rarity.label}` : ''}${riskNote}`
                  : rarity
                    ? `${formatNumber(visible.length)}${hasMore ? '+' : ''} espécies · ${category.label} · ${rarity.label} (${rarityRange(rarity)} na região)${riskNote}`
                    : `${formatNumber(list.total)} espécies · ${category.label}${riskNote} · mais registradas primeiro`}
          </p>

          {list.status === 'error' && (
            <div className="notice notice-error" role="alert">
              Não foi possível consultar as espécies. Verifique sua conexão.{' '}
              <button className="btn" onClick={() => setReloadKey((k) => k + 1)}>
                🔄 Tentar de novo
              </button>
            </div>
          )}

          {list.status === 'done' && visible.length === 0 && !hasMore && (
            <p className="notice">
              {filtering && list.items.length > 0
                ? `Nenhuma espécie com "${query.trim()}" no nome nesta categoria dentro de ${radius} km.`
                : rarity && list.items.length > 0
                ? `Nenhuma espécie na faixa "${rarity.label}" nesta categoria dentro de ${radius} km.`
                : threatened
                  ? `Nenhuma espécie em risco de extinção registrada nesta categoria dentro de ${radius} km. Experimente aumentar o raio.`
                  : `Nenhuma espécie registrada nesta categoria dentro de ${radius} km. Experimente aumentar o raio.`}
            </p>
          )}

          <div className="grid">
            {visible.map(({ entry, number }) => (
              <SpeciesCard
                key={entry.taxon.id}
                entry={entry}
                number={number}
                seen={seenSet.has(entry.taxon.id)}
                onOpen={() => (openedHere.current = true)}
                onToggleSeen={() => toggleSeen(entry.taxon)}
              />
            ))}
            {(list.status === 'loading' || (list.status === 'more' && !filtering)) &&
              Array.from({ length: 8 }, (_, i) => <div key={i} className="card skeleton" aria-hidden="true" />)}
          </div>

          <div ref={sentinel} className="more">
            {hasMore && (list.status === 'moreError' || (list.status === 'done' && !filtering)) && (
              <button className="btn" onClick={loadMore}>
                {list.status === 'moreError' ? 'Falhou. Tentar de novo' : 'Carregar mais espécies'}
              </button>
            )}
          </div>

          {filtering && worldOnly.length > 0 && (
            <section className="world">
              <h2>Fora da sua região</h2>
              <p>Espécies sem registro na área. Viu uma no zoológico ou em uma viagem? Marque como avistada.</p>
              <div className="grid">
                {worldOnly.map((taxon) => (
                  <SpeciesCard
                    key={taxon.id}
                    entry={{ taxon }}
                    seen={seenSet.has(taxon.id)}
                    onOpen={() => (openedHere.current = true)}
                    onToggleSeen={() => toggleSeen(taxon, 'zoo')}
                  />
                ))}
              </div>
            </section>
          )}

          <footer className="footer">
            Dados e fotos:{' '}
            <a href="https://www.inaturalist.org" target="_blank" rel="noreferrer">
              iNaturalist
            </a>{' '}
            (registros de ciência cidadã). A lista mostra o que já foi observado na área, não tudo o que existe nela.
            Limites municipais: IBGE, Malha Municipal Digital (CC BY 4.0), simplificados.{' '}
            <a href="./privacidade.html">Privacidade</a>
          </footer>
        </main>
      </div>
      )}

      {view !== 'explorar' && (
        <main className="content page">
          {view === 'mapa' && (
            <Suspense fallback={<p className="notice">Carregando o mapa…</p>}>
              <MapView
                place={place}
                radius={radius}
                category={category}
                threatened={threatened}
                rarity={rarity}
                query={query}
                filters={filterBar(true)}
                seen={seenSet}
                onOpen={openSpecies}
                onToggleSeen={toggleSeen}
              />
            </Suspense>
          )}
          {view === 'dex' && (
            <Dex
              seen={seen}
              counts={counts}
              regional={list.items}
              onOpen={() => (openedHere.current = true)}
              onToggleSeen={toggleSeen}
              onStartDeck={() => setDeckOpen(true)}
            />
          )}
          {view === 'jogos' && <Games place={place} radius={radius} seen={seen} onColor={setColoring} />}
          {view === 'missoes' && (
            <Missions
              progress={progress}
              category={dailyCategory()}
              seenCount={seen.length}
              trailActive={!!trail}
              ready={list.items.length > 0}
              onStartDeck={() => setDeckOpen(true)}
              onStartTrail={startTrail}
            />
          )}
        </main>
      )}

      {trail && !trailOpen && (
        <button className="trail-chip" onClick={() => setTrailOpen(true)}>
          {trail.ended == null ? '🥾 Trilha em andamento' : '🏁 Trilha encerrada'} · {trail.found.length}
        </button>
      )}

      {justSeen && (
        <div className={`seen-toast${trail && !trailOpen ? ' is-raised' : ''}`} role="status">
          <span className="seen-toast-text">
            ✓ {displayName(justSeen.taxon)} · nº {justSeen.ordinal} da sua dex
          </span>
          <button
            className="seen-toast-share"
            onClick={() => {
              setSharing(justSeen.taxon)
              setJustSeen(null)
            }}
          >
            📤 Compartilhar
          </button>
          <button className="seen-toast-close" onClick={() => setJustSeen(null)} aria-label="Fechar aviso">
            ✕
          </button>
        </div>
      )}

      <nav className="tabs" aria-label="Seções">
        {TABS.map((tab) => (
          <a
            key={tab.id}
            href={`#/${tab.id}`}
            className={view === tab.id ? 'is-active' : ''}
            aria-current={view === tab.id ? 'page' : undefined}
          >
            <span aria-hidden="true">{tab.emoji}</span>
            <span>{tab.label}</span>
          </a>
        ))}
      </nav>

      {deckOpen && (
        <Deck
          items={unseenRegional}
          onSeen={(taxon) => toggleSeen(taxon, 'wild', 'none')}
          onClose={() => setDeckOpen(false)}
        />
      )}

      {trail && trailOpen && (
        <Trail
          trail={trail}
          items={list.items}
          onToggle={toggleTrail}
          onMinimize={() => setTrailOpen(false)}
          onEnd={() => setTrail((current) => current && { ...current, ended: Date.now() })}
          onFinish={() => {
            setTrail(null)
            setTrailOpen(false)
          }}
        />
      )}

      {detail}

      {coloringSheet}

      {sharing && (
        <ShareAchievement
          taxon={sharing}
          place={place.label}
          ordinal={seen.indexOf(sharing.id) + 1 || seen.length}
          where={zooIds.includes(sharing.id) ? 'zoo' : 'wild'}
          onWhereChange={(where) => setWhere(sharing.id, where)}
          seenAt={seenAt[sharing.id]}
          onSeenAtChange={(value) => changeSeenAt(sharing.id, value)}
          onClose={closeSharing}
        />
      )}

      {themePicker}

      {changingPlace && (
        <div className="overlay" onClick={() => setChangingPlace(false)}>
          <section className="sheet sheet-small" role="dialog" aria-modal="true" aria-label="Trocar local" onClick={(e) => e.stopPropagation()}>
            <header className="detail-bar">
              <span className="detail-number">Trocar local</span>
              <button className="icon-btn" onClick={() => setChangingPlace(false)} aria-label="Fechar">
                ✕
              </button>
            </header>
            <div className="sheet-pad">
              <LocationPicker onPick={pickPlace} />
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
