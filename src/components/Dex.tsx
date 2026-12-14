// Aba "Minha dex": o álbum das espécies avistadas, com barras de progresso por categoria e
// sugestões de espécies da região que ainda faltam. Usada pelo App.tsx, que guarda a lista de
// avistadas (só ids, no localStorage) e as contagens da região. Os dados de cada espécie
// avistada (nome, foto) vêm do iNaturalist por fetchTaxaByIds. No alto, o lembrete de backup (quando
// é hora); no fim, o Backup.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { fetchTaxaByIds, type SpeciesCount, type Taxon } from '../api'
import { CATEGORIES, categoryOf } from '../categories'
import { formatNumber } from '../format'
import { Backup, LembreteDeBackup } from './Backup'
import { SpeciesCard } from './SpeciesCard'

interface Props {
  /** Ids das espécies avistadas, na ordem em que foram marcadas (a última é a mais recente). */
  seen: number[]
  /** Espécies por grupo icônico na região, para a barra de progresso de cada categoria. */
  counts: Record<string, number>
  /** Espécies da região já carregadas, de onde saem as sugestões do que procurar. */
  regional: SpeciesCount[]
  /** Repassado ao SpeciesCard, que abre a ficha da espécie. */
  onOpen: () => void
  onToggleSeen: (taxon: Taxon) => void
  /** Abre o baralho de descobertas (botão do estado vazio). */
  onStartDeck: () => void
}

/** Álbum das espécies avistadas, com o progresso por categoria e sugestões do que ainda falta. */
export function Dex({ seen, counts, regional, onOpen, onToggleSeen, onStartDeck }: Props) {
  /** Dados das espécies já baixadas, por id. */
  const [taxa, setTaxa] = useState<Map<number, Taxon>>(new Map())
  const [failed, setFailed] = useState(false)
  /** Ids já pedidos ao servidor (com ou sem resposta), para não pedir de novo. */
  const requested = useRef(new Set<number>())
  /** Lembrete de backup fechado nesta visita (exportou pelo lembrete ou pelo botão do fim, ou adiou). */
  const [lembreteFechado, setLembreteFechado] = useState(false)

  // só busca o que ainda não foi pedido, para marcar ou desmarcar não recarregar o álbum inteiro
  useEffect(() => {
    const missing = seen.filter((id) => !requested.current.has(id))
    if (!missing.length) return
    missing.forEach((id) => requested.current.add(id))
    setFailed(false)
    fetchTaxaByIds(missing)
      .then((found) => setTaxa((current) => new Map([...current, ...found.map((t) => [t.id, t] as const)])))
      .catch(() => {
        // libera os ids para que a próxima mudança em `seen` tente de novo
        missing.forEach((id) => requested.current.delete(id))
        setFailed(true)
      })
  }, [seen])

  // mais recentes primeiro; as que ainda não chegaram do servidor ficam de fora (o flatMap some com elas)
  const album = useMemo(
    () => [...seen].reverse().flatMap((id) => taxa.get(id) ?? []),
    [seen, taxa],
  )

  // quantas avistadas há em cada categoria, para as barras de progresso
  const byCategory = useMemo(() => {
    const totals = new Map<string, number>()
    for (const taxon of album) {
      const id = categoryOf(taxon).id
      totals.set(id, (totals.get(id) ?? 0) + 1)
    }
    return totals
  }, [album])

  const seenSet = useMemo(() => new Set(seen), [seen])
  // registros na região, para as avistadas que também aparecem na lista regional
  const regionalCount = useMemo(() => new Map(regional.map((entry) => [entry.taxon.id, entry.count])), [regional])
  // sugestões: as 12 primeiras da lista regional (que vem das mais registradas) ainda não avistadas e com foto
  const toFind = useMemo(
    () => regional.filter((entry) => !seenSet.has(entry.taxon.id) && entry.taxon.default_photo).slice(0, 12),
    [regional, seenSet],
  )
  // ainda há espécies pedidas sem resposta: mostra cartões "esqueleto" no lugar delas
  const loading = album.length < seen.length && !failed && taxa.size < requested.current.size

  return (
    <>
      <header className="page-head">
        <h2>Minha dex</h2>
        <p>
          {seen.length === 0
            ? 'Nenhuma espécie avistada ainda.'
            : `${formatNumber(seen.length)} ${seen.length === 1 ? 'espécie avistada' : 'espécies avistadas'}`}
        </p>
      </header>

      <LembreteDeBackup
        seenCount={seen.length}
        fechado={lembreteFechado}
        onFechar={() => setLembreteFechado(true)}
      />

      <ul className="dex-progress">
        {CATEGORIES.filter((c) => c.iconic && (counts[c.iconic] || byCategory.get(c.id))).map((c) => {
          const have = byCategory.get(c.id) ?? 0
          // as avistadas podem ser de fora da região atual, então o total nunca fica abaixo delas
          const total = Math.max(counts[c.iconic!] ?? 0, have)
          return (
            <li key={c.id} style={{ '--c': c.color } as CSSProperties}>
              <span className="dex-progress-label">
                <span>
                  {c.emoji} {c.label}
                </span>
                <span className="dex-progress-count">
                  {formatNumber(have)} de {formatNumber(total)}
                </span>
              </span>
              <span className="meter" aria-hidden="true">
                <span style={{ width: `${have ? Math.max(3, (have / total) * 100) : 0}%` }} />
              </span>
            </li>
          )
        })}
      </ul>

      {seen.length === 0 ? (
        <div className="notice empty-state">
          <p>
            Marque no catálogo as espécies que você já viu, ou passe pelo baralho de descobertas para preencher a dex em
            poucos minutos.
          </p>
          <button className="btn btn-primary" onClick={onStartDeck} disabled={!regional.length}>
            🃏 Abrir o baralho
          </button>
        </div>
      ) : (
        <div className="grid">
          {album.map((taxon) => (
            <SpeciesCard key={taxon.id} entry={{ taxon, count: regionalCount.get(taxon.id) }} seen onOpen={onOpen} onToggleSeen={() => onToggleSeen(taxon)} />
          ))}
          {loading &&
            Array.from({ length: Math.min(8, seen.length - album.length) }, (_, i) => (
              <div key={i} className="card skeleton" aria-hidden="true" />
            ))}
        </div>
      )}

      {failed && (
        <p className="notice notice-error" role="alert">
          Não foi possível carregar as espécies avistadas. Verifique sua conexão.
        </p>
      )}

      {toFind.length > 0 && (
        <section className="world">
          <h2>Para procurar por perto</h2>
          <p>As mais registradas da sua região que ainda faltam na sua dex.</p>
          <div className="grid is-locked">
            {toFind.map((entry) => (
              <SpeciesCard
                key={entry.taxon.id}
                entry={entry}
                seen={false}
                onOpen={onOpen}
                onToggleSeen={() => onToggleSeen(entry.taxon)}
              />
            ))}
          </div>
        </section>
      )}

      <Backup onExportado={() => setLembreteFechado(true)} />
    </>
  )
}
