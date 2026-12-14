// Tela da mudança de endereço, mostrada pelo main.tsx no lugar do app só quando a passagem dos dados não
// pode ser automática: a visita não veio do endereço antigo (pergunta antes) ou algo deu errado (avisa).
// No caminho normal ninguém a vê. Não lê nem grava dados; a regra fica em mudanca.ts.

interface Props {
  /** Quantas espécies avistadas o link traz; nulo = a passagem falhou. */
  especies: number | null
  /** Trazer os dados do link. */
  onTrazer: () => void
  /** Abrir o app sem trazer nada. */
  onSeguir: () => void
}

/** Pergunta se é para trazer os dados do link ou, com `especies` nulo, avisa que não deu. */
export function Mudanca({ especies, onTrazer, onSeguir }: Props) {
  if (especies === null) {
    return (
      <main className="welcome">
        <div className="welcome-card">
          <h1>Não deu para trazer seus dados</h1>
          <p>Eles continuam guardados no endereço antigo do Bichodex. Abra o link antigo de novo para tentar outra vez.</p>
          <button className="btn btn-primary btn-lg" onClick={onSeguir}>
            Abrir o Bichodex
          </button>
        </div>
      </main>
    )
  }
  return (
    <main className="welcome">
      <div className="welcome-card">
        <h1>Trazer seus dados?</h1>
        <p>
          Este link traz dados do endereço antigo do Bichodex, com {especies}{' '}
          {especies === 1 ? 'espécie avistada' : 'espécies avistadas'}. Eles serão somados aos deste aparelho.
        </p>
        <p>Se você não abriu o Bichodex pelo endereço antigo, toque em “Agora não”.</p>
        <button className="btn btn-primary btn-lg" onClick={onTrazer}>
          Trazer meus dados
        </button>
        <button className="btn btn-lg" onClick={onSeguir}>
          Agora não
        </button>
      </div>
    </main>
  )
}
