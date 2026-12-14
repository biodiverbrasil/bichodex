// Exportar e importar os dados do app em arquivo JSON. Usa exportBackup/parseBackup/restoreBackup de
// storage.ts, que leem e gravam todas as chaves `bichodex:` do localStorage. Aparece na tela de
// boas-vindas (só importar) e na aba Minha dex (exportar e importar). Também traz o LembreteDeBackup,
// o aviso que a Minha dex mostra quando faz tempo que a pessoa não exporta uma cópia.
import { useMemo, useRef, useState } from 'react'
import { formatNumber } from '../format'
import {
  adiarLembreteDeBackup,
  exportBackup,
  lembreteDeBackupDevido,
  parseBackup,
  registrarBackupFeito,
  restoreBackup,
  type BackupData,
} from '../storage'

interface Props {
  /** Na tela de boas-vindas só faz sentido trazer dados; não há nada para levar ainda. */
  importOnly?: boolean
  /** Avisa quem mostra o lembrete (a Minha dex) que a cópia foi baixada, para ele fechar sem esperar a próxima visita. */
  onExportado?: () => void
}

/** Baixa a cópia como `bichodex-AAAA-MM-DD.json`, por um link temporário, e anota a data para o lembrete. */
function baixarBackup() {
  const backup = exportBackup()
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `bichodex-${backup.exportedAt.slice(0, 10)}.json`
  document.body.append(link)
  link.click()
  link.remove()
  // libera o endereço do blob depois de o navegador começar o download
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  registrarBackupFeito()
}

/**
 * Cópia dos dados em arquivo, para trocar de navegador ou de aparelho sem perder a dex. Ao baixar a
 * cópia chama `onExportado`, se vier; a importação recarrega a página, então não precisa avisar ninguém.
 */
export function Backup({ importOnly = false, onExportado }: Props) {
  /** Seletor de arquivo escondido, acionado pelos botões de importar. */
  const input = useRef<HTMLInputElement>(null)
  /** Cópia já lida, válida e migrada para o formato atual, esperando a confirmação para substituir os dados. */
  const [pending, setPending] = useState<BackupData | null>(null)
  /** Quantos itens da cópia pendente estavam ilegíveis e vão ficar de fora. */
  const [ignored, setIgnored] = useState(0)
  const [error, setError] = useState('')

  /** Lê o arquivo escolhido e, se for uma cópia válida, pede confirmação (nada é gravado ainda). */
  async function pick(file: File | undefined) {
    if (!file) return
    setError('')
    const result = parseBackup(await file.text())
    if (result.ok) {
      setPending(result.backup)
      setIgnored(result.ignoradas.length)
    } else if (result.motivo === 'versao-mais-nova') {
      setError(
        'Esta cópia foi feita por uma versão mais nova do Bichodex. Atualize o app neste aparelho (feche e abra de novo) e tente importar outra vez.',
      )
    } else {
      setError('Este arquivo não é uma cópia de dados do Bichodex.')
    }
    // limpa o seletor para escolher o mesmo arquivo de novo disparar o onChange
    if (input.current) input.current.value = ''
  }

  /** Grava a cópia pendente no localStorage (apagando os dados atuais) e recarrega o app. */
  function confirm() {
    if (!pending) return
    try {
      restoreBackup(pending)
    } catch {
      setError('Não foi possível gravar os dados neste navegador. Os dados que já estavam aqui foram mantidos.')
      setPending(null)
      return
    }
    // recarrega para todo o app ler os dados novos de uma vez (tema, local, dex, missões…)
    location.reload()
  }

  // `seen` pode ter ficado de fora da cópia (ilegível): aí a contagem é zero
  const seenCount = Array.isArray(pending?.data.seen) ? pending.data.seen.length : 0
  const exportedAt = pending ? new Date(pending.exportedAt) : null

  return (
    <section className="backup">
      {!importOnly && (
        <>
          <h2>Trocar de aparelho</h2>
          <p>
            Seus dados ficam só neste navegador. Exporte uma cópia e importe no outro navegador ou aparelho para levar a
            dex, as missões e as preferências.
          </p>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => pick(e.target.files?.[0])}
      />
      {pending ? (
        <div className="backup-confirm" role="alert">
          <p>
            {exportedAt && !Number.isNaN(exportedAt.getTime())
              ? `Cópia de ${exportedAt.toLocaleDateString('pt-BR')}`
              : 'Cópia sem data'}
            , com {formatNumber(seenCount)} {seenCount === 1 ? 'espécie avistada' : 'espécies avistadas'}. Os dados
            atuais deste aparelho serão substituídos.
            {ignored > 0 &&
              ` ${ignored === 1 ? 'Um item da cópia estava ilegível e vai ficar de fora.' : `${formatNumber(ignored)} itens da cópia estavam ilegíveis e vão ficar de fora.`}`}
          </p>
          <div className="backup-actions">
            <button className="btn btn-primary" onClick={confirm}>
              📥 Substituir e importar
            </button>
            <button className="btn" onClick={() => setPending(null)}>
              ✕ Cancelar
            </button>
          </div>
        </div>
      ) : importOnly ? (
        <button className="link-btn" onClick={() => input.current?.click()}>
          📥 Já usa o Bichodex em outro aparelho? Importar dados
        </button>
      ) : (
        <div className="backup-actions">
          <button
            className="btn"
            onClick={() => {
              baixarBackup()
              onExportado?.()
            }}
          >
            📤 Exportar dados
          </button>
          <button className="btn" onClick={() => input.current?.click()}>
            📥 Importar dados
          </button>
        </div>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

/**
 * Lembrete discreto de backup, no alto da Minha dex: aparece quando lembreteDeBackupDevido (storage.ts)
 * diz que é hora e some quando `fechado` é true, o que a Minha dex faz ao exportar a cópia (por aqui ou
 * pelo botão do fim da página) ou ao tocar em "Depois" (volta em 30 dias). Os dois botões chamam `onFechar`.
 */
export function LembreteDeBackup({
  seenCount,
  fechado,
  onFechar,
}: {
  /** Quantas espécies a pessoa já avistou (o lembrete só aparece a partir de um mínimo). */
  seenCount: number
  /** Quem mostra o lembrete já o fechou nesta visita. */
  fechado: boolean
  /** Chamado depois de exportar ou de adiar, para a Minha dex esconder o lembrete. */
  onFechar: () => void
}) {
  // a regra é lida do localStorage só quando a contagem muda, não a cada render
  const devido = useMemo(() => lembreteDeBackupDevido(seenCount), [seenCount])
  if (fechado || !devido) return null

  return (
    <aside className="notice backup-reminder" aria-label="Lembrete de cópia dos dados">
      <p>
        💾 Sua dex fica só neste navegador e pode se perder se os dados do site forem apagados. Que tal guardar uma
        cópia?
      </p>
      <div className="backup-actions">
        <button
          className="btn"
          onClick={() => {
            baixarBackup()
            onFechar()
          }}
        >
          📤 Exportar dados
        </button>
        <button
          className="link-btn"
          onClick={() => {
            adiarLembreteDeBackup()
            onFechar()
          }}
        >
          Depois
        </button>
      </div>
    </aside>
  )
}
