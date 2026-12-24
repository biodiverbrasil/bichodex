// Bicho 2048: a tela do jogo (regras em game2048.ts). Aberto pela aba Jogos (Games.tsx).
// Cada valor de bloco ganha a foto de um animal da região, vinda de fetchDailyCandidates (iNaturalist),
// em marca-d'água. Lê teclado (setas/WASD), deslize na tela e os botões; guarda o recorde em
// localStorage ('bichodex:game2048'). A partida em si não é salva: sair da tela perde o jogo.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchDailyCandidates, type Place, type Taxon } from '../api'
import { displayName } from '../format'
import { SITE_URL } from '../enderecos'
import { applyMove, newGame, SIZE, GOAL, type Direction, type Mode, type GameState } from '../game2048'
import { load, save } from '../storage'

/** Recorde salvo: maior pontuação e maior bloco (podem ser de partidas diferentes). */
interface Best {
  score: number
  maxTile: number
}

/** Tecla → direção (setas e WASD, em minúscula e maiúscula). */
const DIRS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
  W: 'up',
  S: 'down',
  A: 'left',
  D: 'right',
}

/** Cor do bloco conforme o valor, do mais calmo ao mais vibrante. */
const TILE_COLORS: Record<number, string> = {
  2: '#eee4da',
  4: '#ede0c8',
  8: '#f2b179',
  16: '#f59563',
  32: '#f67c5f',
  64: '#f65e3b',
  128: '#edcf72',
  256: '#edcc61',
  512: '#edc850',
  1024: '#edc53f',
  2048: '#edc22e',
}

/** Cor de fundo do bloco; acima de 2048 todos ficam no mesmo tom escuro. */
function tileColor(value: number): string {
  return TILE_COLORS[value] ?? '#3c3a32'
}

/** Tela do Bicho 2048: escolha do modo, tabuleiro, placar, fim de jogo e compartilhamento. */
export function Game2048({ place, radius }: { place: Place; radius: number }) {
  /** Modo escolhido; null mostra a tela de escolha. */
  const [mode, setMode] = useState<Mode | null>(null)
  const [game, setGame] = useState<GameState | null>(null)
  const [animals, setAnimals] = useState<Taxon[]>([])
  const [best, setBest] = useState<Best>(() => load('game2048', { score: 0, maxTile: 0 }))
  /** Animal (foto + nome) fixo para cada valor de bloco: blocos com o mesmo número mostram o mesmo animal. */
  const byValue = useRef(new Map<number, { url: string; name: string }>())
  /** Falso enquanto as fotos são pré-carregadas: os botões de começar ficam desligados. */
  const [photosReady, setPhotosReady] = useState(true)
  /** O resultado foi copiado (quando não há navigator.share). */
  const [copied, setCopied] = useState(false)
  const board = useRef<HTMLDivElement>(null)
  /** Ponto onde o dedo encostou, para medir o deslize. */
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  // O jogo só aceita animais do raio que o usuário já tinha selecionado no app
  // (os mesmos candidatos do bicho do dia: animais com foto e nome popular).
  useEffect(() => {
    const controller = new AbortController()
    fetchDailyCandidates(place, radius, controller.signal)
      .then(setAnimals)
      .catch(() => {})
    return () => controller.abort()
  }, [place.lat, place.lng, radius])

  // grava o recorde sempre que ele muda
  useEffect(() => save('game2048', best), [best])

  // Sorteia um animal para cada valor de bloco e pré-carrega as fotos,
  // para que o bloco já apareça com a foto, sem atraso de carregamento.
  useEffect(() => {
    const map = new Map<number, { url: string; name: string }>()
    const pool = animals
      .filter((a) => a.default_photo?.medium_url || a.default_photo?.square_url)
      .map((a) => ({ url: a.default_photo!.medium_url ?? a.default_photo!.square_url!, name: displayName(a) }))
      .sort(() => Math.random() - 0.5)
    if (!pool.length) {
      byValue.current = map
      setPhotosReady(true)
      return
    }
    const urls = new Set<string>()
    // 2 → 1º animal, 4 → 2º, ... 2048 → 11º; com menos de 11 animais, a lista dá a volta
    for (let value = 2; value <= GOAL; value *= 2) {
      const pick = pool[(Math.log2(value) - 1) % pool.length]
      map.set(value, pick)
      urls.add(pick.url)
    }
    byValue.current = map
    // libera o jogo quando todas as fotos terminarem, com sucesso ou erro (foto quebrada não trava o jogo)
    let pending = urls.size
    setPhotosReady(false)
    const done = () => {
      pending -= 1
      if (pending <= 0) setPhotosReady(true)
    }
    for (const url of urls) {
      const img = new Image()
      img.onload = done
      img.onerror = done
      img.src = url
    }
  }, [animals])

  /** Animal (foto e nome) do bloco com esse valor; undefined se não há fotos (o bloco fica só com o número). */
  function animalFor(value: number): { url: string; name: string } | undefined {
    const known = byValue.current.get(value)
    if (known) return known
    if (!byValue.current.size) return undefined
    // Valores acima de 2048 reutilizam os animais já sorteados.
    const all = [...byValue.current.values()]
    return all[(Math.log2(value) - 1) % all.length]
  }

  /** Começa uma partida nova no modo dado (também serve de "Novo jogo" e "Jogar de novo"). */
  const start = useCallback((m: Mode) => {
    setMode(m)
    setGame(newGame(m))
    setCopied(false)
  }, [])

  /**
   * Faz uma jogada e atualiza o recorde. Usa a forma funcional do setGame para partir sempre do estado
   * mais novo (dois toques rápidos não se perdem). O setBest dentro do updater é idempotente, então não
   * faz mal se o React rodar o updater duas vezes (StrictMode).
   */
  const move = useCallback(
    (dir: Direction) => {
      setGame((current) => {
        if (!current || current.over) return current
        // venceu no normal: o tabuleiro trava até a pessoa escolher continuar no infinito ou recomeçar
        if (current.won && current.mode === 'normal') return current
        const next = applyMove(current, dir)
        if (!next) return current
        const maxTile = Math.max(...next.tiles.map((t) => t.value))
        setBest((b) => (next.score > b.score || maxTile > b.maxTile ? { score: Math.max(b.score, next.score), maxTile: Math.max(b.maxTile, maxTile) } : b))
        return next
      })
    },
    [],
  )

  // teclado só com uma partida na tela; preventDefault impede as setas de rolarem a página
  useEffect(() => {
    if (!game) return
    const onKey = (e: KeyboardEvent) => {
      const dir = DIRS[e.key]
      if (!dir) return
      e.preventDefault()
      move(dir)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [game, move])

  /** Guarda onde o dedo encostou (só com um dedo). */
  function onTouchStart(e: React.TouchEvent) {
    if (e.touches.length === 1) touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
  }

  /** Ao soltar o dedo: deslize de 24 px ou mais vira jogada, no eixo em que andou mais. */
  function onTouchEnd(e: React.TouchEvent) {
    const startPoint = touchStart.current
    touchStart.current = null
    if (!startPoint || e.changedTouches.length !== 1) return
    const dx = e.changedTouches[0].clientX - startPoint.x
    const dy = e.changedTouches[0].clientY - startPoint.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return
    move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up')
  }

  const maxTile = useMemo(() => (game ? Math.max(0, ...game.tiles.map((t) => t.value)) : 0), [game])
  // as 16 casas de fundo; os blocos são desenhados por cima, com posição absoluta
  const cells = useMemo(() => Array.from({ length: SIZE * SIZE }, (_, i) => i), [])

  if (!mode || !game) {
    return (
      <div className="g2048-intro">
        <h2>🧩 Bicho 2048</h2>
        <p>
          O clássico 2048 com os animais da sua região: deslize os blocos para juntar números iguais. Cada bloco traz a
          foto de um animal registrado dentro do seu raio, em marca-d'água.
        </p>
        {animals.length === 0 && <p className="fineprint">Buscando animais da região para ilustrar os blocos…</p>}
        {animals.length > 0 && !photosReady && <p className="fineprint">Carregando as fotos dos animais…</p>}
        <div className="g2048-modes">
          <button className="btn btn-primary btn-lg" onClick={() => start('normal')} disabled={!photosReady}>
            🏆 Modo normal
            <small>Vença ao chegar em 2048</small>
          </button>
          <button className="btn btn-lg" onClick={() => start('infinito')} disabled={!photosReady}>
            ♾️ Modo infinito
            <small>Continue até não haver mais movimentos</small>
          </button>
        </div>
        {(best.score > 0 || best.maxTile > 0) && (
          <p className="fineprint">
            Seu recorde: {best.score.toLocaleString('pt-BR')} pontos · maior bloco {best.maxTile}
          </p>
        )}
      </div>
    )
  }

  // mostra o painel de fim: travou, ou venceu no normal (o "Continuar no infinito" só troca o modo)
  const finished = game.over || (game.won && game.mode === 'normal')

  /** Compartilha o resultado com link direto para o jogo (#/jogos/2048); sem Web Share, copia o texto. */
  async function share() {
    if (!game) return
    const points = game.score.toLocaleString('pt-BR')
    const text = [
      game.won && game.mode === 'normal'
        ? `🎉 Cheguei em 2048 no Bicho 2048 do Bichodex, com ${points} pontos!`
        : `🧩 Fiz ${points} pontos no Bicho 2048 do Bichodex (maior bloco: ${maxTile}).`,
      'Consegue me superar?',
      `${SITE_URL}#/jogos/2048`,
    ].join('\n')
    if (navigator.share) {
      await navigator.share({ text }).catch(() => {})
      return
    }
    await navigator.clipboard
      .writeText(text)
      .then(() => setCopied(true))
      .catch(() => {})
  }

  return (
    <div className="g2048">
      <div className="g2048-bar">
        <div className="g2048-score">
          <span>Pontos</span>
          <strong>{game.score.toLocaleString('pt-BR')}</strong>
        </div>
        <div className="g2048-score">
          <span>Maior bloco</span>
          <strong>{maxTile}</strong>
        </div>
        {/* a etiqueta segue o modo da partida (muda ao continuar no infinito); "Novo jogo" recomeça no modo escolhido */}
        <span className="g2048-mode-tag">{game.mode === 'normal' ? '🏆 Normal' : '♾️ Infinito'}</span>
        <button className="btn" onClick={() => start(mode)}>
          ↻ Novo jogo
        </button>
        <button className="btn" onClick={() => { setMode(null); setGame(null) }}>
          🔁 Trocar modo
        </button>
      </div>

      <div
        ref={board}
        className="g2048-board"
        role="application"
        aria-label="Jogo 2048 com animais da região. Use as setas do teclado ou deslize na tela."
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {cells.map((i) => (
          <div key={i} className="g2048-cell" />
        ))}
        {game.tiles.map((tile) => {
          const info = animalFor(tile.value)
          return (
            <div
              key={tile.id}
              className={`g2048-tile${tile.isNew ? ' is-new' : ''}${tile.justMerged ? ' is-merged' : ''}`}
              style={{
                top: `calc(${tile.row} * (var(--g2048-cell) + var(--g2048-gap)))`,
                left: `calc(${tile.col} * (var(--g2048-cell) + var(--g2048-gap)))`,
                background: tileColor(tile.value),
                color: tile.value <= 4 ? '#776e65' : '#f9f6f2',
              }}
              title={info?.name}
            >
              {info && <span className="g2048-photo" style={{ backgroundImage: `url(${info.url})` }} aria-hidden="true" />}
              <span className="g2048-value">{tile.value}</span>
            </div>
          )
        })}

        {finished && (
          <div className="g2048-over" role="alert">
            <strong>{game.won && game.mode === 'normal' ? '🎉 Você chegou em 2048!' : '😵 Fim de jogo!'}</strong>
            <p>
              {game.score.toLocaleString('pt-BR')} pontos · maior bloco {maxTile}
            </p>
            {game.won && game.mode === 'normal' && (
              <button className="btn" onClick={() => setGame({ ...game, mode: 'infinito' })}>
                ♾️ Continuar no infinito
              </button>
            )}
            <button className="btn btn-primary" onClick={() => start(mode)}>
              ↻ Jogar de novo
            </button>
            <button className="btn" onClick={share}>
              {copied ? '✓ Copiado' : '📤 Compartilhar'}
            </button>
          </div>
        )}
      </div>

      <div className="g2048-pad" aria-hidden={false}>
        <button className="btn" onClick={() => move('up')} aria-label="Mover para cima">↑</button>
        <div>
          <button className="btn" onClick={() => move('left')} aria-label="Mover para a esquerda">←</button>
          <button className="btn" onClick={() => move('down')} aria-label="Mover para baixo">↓</button>
          <button className="btn" onClick={() => move('right')} aria-label="Mover para a direita">→</button>
        </div>
      </div>

      <p className="fineprint g2048-tip">
        Setas do teclado, deslize na tela ou os botões acima. Fotos: animais registrados a até {radius} km de{' '}
        {place.label} (iNaturalist).
      </p>
    </div>
  )
}
