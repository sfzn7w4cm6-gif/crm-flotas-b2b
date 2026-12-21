import type { ReactNode } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { AppShell } from './components/layout/AppShell'
import { useAuth } from './context/AuthContext'
import { RolApp } from './lib/types'
import { NuevoLead } from './pages/NuevoLead'
import { MisLeads } from './pages/MisLeads'
import { DetalleLead } from './pages/DetalleLead'
import { DetalleEmpresa } from './pages/DetalleEmpresa'
import { Empresas } from './pages/Empresas'
import { MiActividad } from './pages/MiActividad'
import { SeguimientoLeads } from './pages/SeguimientoLeads'
import { PanelKPI } from './pages/PanelKPI'
import { Info } from './pages/Info'
import { Configuracion } from './pages/Configuracion'
import { Usuarios } from './pages/Usuarios'
import { Importaciones } from './pages/Importaciones'
import './App.css'

function Home() {
  const { effectiveRol } = useAuth()
  if (effectiveRol === RolApp.EquipoVentas) return <Navigate to="/panel-kpi" replace />
  return <Navigate to="/mi-actividad" replace />
}

/** Pantallas de administración: solo para el administrador (y no mientras "ve como" otro rol). */
/** Equipo de ventas y administración (sin "Ver como" otro rol). */
function SoloGestion({ children }: { children: ReactNode }) {
  const { isAdmin, viewAsRole, effectiveRol } = useAuth()
  if (effectiveRol !== RolApp.EquipoVentas && !(isAdmin && viewAsRole === null)) return <Navigate to="/" replace />
  return children
}

function App() {
  const { loading, error } = useAuth()

  if (loading) {
    return (
      <div className="app-status">
        <p className="wizard-loading">Cargando Ebro Business…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="app-status">
        <p className="app-status-error" style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>{error}</p>
      </div>
    )
  }

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Home />} />
        <Route path="/nuevo-lead" element={<NuevoLead />} />
        <Route path="/mis-leads" element={<MisLeads />} />
        <Route path="/mi-actividad" element={<MiActividad />} />
        <Route path="/lead/:id" element={<DetalleLead />} />
        <Route path="/empresas" element={<Empresas />} />
        <Route path="/empresa/:id" element={<DetalleEmpresa />} />
        <Route path="/seguimiento" element={<SeguimientoLeads />} />
        <Route path="/panel-kpi" element={<PanelKPI />} />
        <Route path="/info" element={<Info />} />
        <Route path="/configuracion" element={<Configuracion />} />
        <Route path="/importaciones" element={<SoloGestion><Importaciones /></SoloGestion>} />
        <Route path="/usuarios" element={<SoloGestion><Usuarios /></SoloGestion>} />
      </Route>
    </Routes>
  )
}

export default App
