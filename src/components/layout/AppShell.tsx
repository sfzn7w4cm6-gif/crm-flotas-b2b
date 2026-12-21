import { useState, type CSSProperties } from 'react'
import { NavLink, Outlet } from 'react-router-dom'
import { Icon } from '../Icon'
import { Campanita } from '../Campanita'
import { NAV_ITEMS } from './navConfig'
import { useAuth } from '../../context/AuthContext'
import { useLlevaFlotas } from '../../context/useLlevaFlotas'
import { RolApp, RolAppLabel } from '../../lib/types'
import ebroLogo from '../../assets/ebro-logo.png'
import fotoEbro from '../../assets/ebro-trasera.jpg'
import './AppShell.css'

const SIDEBAR_HIDDEN_KEY = 'crmflotas.sidebarHidden'

export function AppShell() {
  const { usuario, concesionario, ubicacion, sedes, concesionarios, effectiveRol, isAdmin, viewAsRole, setViewAsRole } = useAuth()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1')

  const toggleSidebar = () => {
    setSidebarHidden((v) => {
      const next = !v
      localStorage.setItem(SIDEBAR_HIDDEN_KEY, next ? '1' : '0')
      return next
    })
  }

  // El Administrador real ve siempre todas las pantallas. Al simular "Ver como
  // rol" se respeta el menu restringido de ese rol, que es justo el punto de
  // esa funcion de prueba (igual que en PeopleFlow).
  const llevaFlotas = useLlevaFlotas()
  const visibleItems = NAV_ITEMS.filter((item) =>
    isAdmin && viewAsRole === null
      ? !item.soloFlotas // el administrador ya ve la entrada normal
      : !item.roles || (effectiveRol !== null && item.roles.includes(effectiveRol) && (!item.soloFlotas || llevaFlotas === true)),
  )
  // La campanita es cosa del equipo de ventas (y del administrador viendo la app normal,
  // no simulando el rol de concesionario): son quienes gestionan % de marca y duplicados.
  const muestraCampanita = (isAdmin && viewAsRole === null) || effectiveRol === RolApp.EquipoVentas

  const initials = (usuario?.fl_nombre || '?')
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()

  // Lo que lleva el usuario: su sede, o cuántas si lleva varias.
  const subtitulo =
    effectiveRol === RolApp.EquipoVentas
      ? `${RolAppLabel[effectiveRol]}${concesionario ? ` · ${concesionario.fl_nombre}` : ''}`
      : concesionarios.length > 1
      ? `${concesionarios.length} concesionarios · ${sedes.length} sedes`
      : concesionario && sedes.length > 1
        ? `${concesionario.fl_nombre} · ${sedes.length} sedes`
        : concesionario
          ? `${concesionario.fl_nombre}${ubicacion ? ` · ${ubicacion.fl_ciudad ?? ubicacion.fl_nombre}` : ''}`
          : effectiveRol !== null
            ? RolAppLabel[effectiveRol]
            : '—'

  return (
    <div className={`shell ${sidebarHidden ? 'is-sidebar-hidden' : ''}`}>
      {/* Solo en móvil y tableta: barra fija con la marca; el botón de menú y la campanita van encima. */}
      <header className="shell-barra-movil" aria-hidden="true">
        <img src={ebroLogo} alt="" className="shell-barra-movil-logo" />
        <span className="shell-barra-movil-divisor" />
        <span className="shell-barra-movil-nombre">Business</span>
      </header>

      {muestraCampanita && (
        <div className="shell-topbar">
          <Campanita />
        </div>
      )}

      <button
        type="button"
        className="shell-menu-btn"
        aria-label="Abrir menú de navegación"
        aria-expanded={mobileOpen}
        onClick={() => setMobileOpen((v) => !v)}
      >
        <Icon name={mobileOpen ? 'close' : 'menu'} />
      </button>

      <button
        type="button"
        className="shell-collapse-btn"
        aria-label={sidebarHidden ? 'Mostrar panel lateral' : 'Ocultar panel lateral'}
        title={sidebarHidden ? 'Mostrar panel lateral' : 'Ocultar panel lateral'}
        onClick={toggleSidebar}
      >
        <Icon name={sidebarHidden ? 'chevronRight' : 'chevronLeft'} size={12} />
      </button>

      <nav
        className={`shell-sidebar ${mobileOpen ? 'is-open' : ''} ${sidebarHidden ? 'is-hidden' : ''}`}
        style={{ '--foto-sidebar': `url(${fotoEbro})` } as CSSProperties}
        aria-label="Navegación principal"
      >
        <div className="shell-foto" aria-hidden="true" />
        <div className="shell-brand">
          <img src={ebroLogo} alt="EBRO" className="shell-brand-logo" />
          <span className="shell-brand-divider" />
          <span className="shell-brand-label">Business</span>
        </div>

        <ul className="shell-navlist">
          {visibleItems.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                className={({ isActive }) => `shell-navlink ${isActive ? 'is-active' : ''}`}
                onClick={() => setMobileOpen(false)}
              >
                <Icon name={item.icon as never} />
                <span>{isAdmin && viewAsRole === null && item.etiquetaAdmin ? item.etiquetaAdmin : item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>

        <div className="shell-footer">
          {isAdmin && (
            <label className="shell-viewas">
              <span>Ver como</span>
              <select
                value={viewAsRole ?? ''}
                onChange={(e) => setViewAsRole(e.target.value ? (Number(e.target.value) as RolApp) : null)}
                aria-label="Ver la aplicación como otro rol"
              >
                <option value="">Administrador (yo)</option>
                <option value={RolApp.Concesionario}>Concesionario</option>
                <option value={RolApp.EquipoVentas}>Equipo de Ventas</option>
              </select>
            </label>
          )}
          <div className="shell-user" title={usuario?.fl_correo}>
            <span className="shell-avatar">{initials}</span>
            <div className="shell-user-info">
              <span className="shell-user-name">{usuario?.fl_nombre}</span>
              <span className="shell-user-role">{subtitulo}</span>
            </div>
          </div>
        </div>
      </nav>

      {mobileOpen && (
        <button type="button" className="shell-scrim" aria-label="Cerrar menú" onClick={() => setMobileOpen(false)} />
      )}

      <main className="shell-main">
        <Outlet />
      </main>
    </div>
  )
}
