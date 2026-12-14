// Ponto de entrada: carrega fontes e CSS, migra os dados salvos para o formato atual (storage.ts), aplica
// o tema salvo, monta o App com os avisos de instalação e
// de atualização e, em produção, registra o service worker (public/sw.js) para o app abrir offline.
// Se o link traz os dados do endereço antigo (#migrar=, ver mudanca.ts), eles entram antes de o App montar.
// Se os dados salvos são de um app mais novo que este pacote, não monta o App: mostra só o
// AvisoDeVersaoAntiga, que não lê nem grava dados.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { InstallPrompt } from './components/InstallPrompt'
import { Mudanca } from './components/Mudanca'
import { UpdatePrompt } from './components/UpdatePrompt'
import { jaTrazido, lerPacote, lerPedido, origemConhecida, trazer } from './mudanca'
import { migrarArmazenamento } from './storage'
import { applyTheme, loadIntensity, loadTheme } from './themes'
// fontes dos temas (themes.ts), empacotadas no build em vez de vir do Google Fonts
import '@fontsource/permanent-marker/latin-400.css'
import '@fontsource/cinzel/latin-700.css'
import '@fontsource/press-start-2p/latin-400.css'
import '@fontsource/rubik-wet-paint/latin-400.css'
import '@fontsource/alfa-slab-one/latin-400.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/vt323/latin-400.css'
import '@fontsource/orbitron/latin-800.css'
import '@fontsource/bangers/latin-400.css'
import '@fontsource/bebas-neue/latin-400.css'
import './styles.css'
import './themes.css'
import './themes-ousados.css'
import './views.css'

/**
 * Tela mostrada no lugar do App quando os dados salvos são de uma versão mais nova do formato (aba antiga
 * que ficou aberta ou pacote antigo servido pelo cache do service worker). Não lê nem grava dados: o App
 * antigo leria as chaves com validadores antigos e gravaria o valor padrão por cima da dex.
 */
function AvisoDeVersaoAntiga() {
  return (
    <main className="welcome">
      <div className="welcome-card">
        <h1>Bichodex</h1>
        <p>Esta aba está com uma versão antiga do Bichodex. Feche e abra o app de novo para atualizar.</p>
        <p>Seus dados continuam guardados neste aparelho.</p>
        <button className="btn btn-primary btn-lg" onClick={() => location.reload()}>
          Atualizar agora
        </button>
      </div>
    </main>
  )
}

// antes de qualquer leitura: dados de versões antigas do app passam pelas migrações do formato
const migracao = migrarArmazenamento()
const root = createRoot(document.getElementById('root')!)

if (migracao === 'mais-novo') {
  // nem o tema é lido. O UpdatePrompt (que não usa o storage) recarrega a página quando acha o pacote novo.
  root.render(
    <StrictMode>
      <AvisoDeVersaoAntiga />
      <UpdatePrompt />
    </StrictMode>,
  )
} else {
  void receberDados(migracao !== 'falhou')
}

/** Aplica o tema salvo e monta o app. */
function abrirApp() {
  // antes da primeira pintura, para o app não piscar no tema original
  applyTheme(loadTheme(), loadIntensity())

  root.render(
    <StrictMode>
      <App />
      <InstallPrompt />
      <UpdatePrompt />
    </StrictMode>,
  )
}

/**
 * Se o link traz os dados do endereço antigo, junta com os daqui e abre o app; sem pacote, só abre o app.
 * Vindo da página antiga é automático; de outro lugar, pergunta antes. `podeGravar` é false se a migração
 * do formato falhou: aí não é seguro juntar nada.
 */
async function receberDados(podeGravar: boolean) {
  const { codigo, rota } = lerPedido(location.hash)
  if (codigo === null) return abrirApp()
  // tira o pacote do endereço já: não fica no histórico nem vai junto se a pessoa copiar o link
  history.replaceState(null, '', location.pathname + location.search + rota)

  /** Mostra a pergunta (número de espécies) ou o aviso de falha (nulo). */
  const mostrar = (especies: number | null, onTrazer = () => {}) =>
    root.render(
      <StrictMode>
        <Mudanca especies={especies} onTrazer={onTrazer} onSeguir={abrirApp} />
      </StrictMode>,
    )
  try {
    if (!podeGravar) throw new Error('Os dados deste navegador não puderam ser atualizados')
    const pacote = await lerPacote(codigo)
    /** Junta os dados e abre o app, ou avisa que não deu. */
    const trazerEAbrir = () => {
      try {
        trazer(pacote)
      } catch {
        return mostrar(null)
      }
      abrirApp()
    }
    if (jaTrazido(pacote) || origemConhecida(document.referrer)) trazerEAbrir()
    else mostrar(pacote.especies, trazerEAbrir)
  } catch {
    mostrar(null)
  }
}

// Só em produção: no `npm run dev` o cache do service worker atrapalharia o recarregamento do Vite.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}
