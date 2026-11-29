import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import './index.css'
import './styles/common.css'
import App from './App.tsx'
import { AuthProvider } from './context/AuthContext.tsx'
// Va la última: adapta a móvil y tableta los estilos de todas las pantallas.
import './styles/movil.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </HashRouter>
  </StrictMode>,
)
