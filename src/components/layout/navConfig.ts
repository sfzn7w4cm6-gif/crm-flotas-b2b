import { RolApp } from '../../lib/types'

export interface NavItem {
  to: string
  label: string
  icon: string
  roles?: RolApp[] // si se omite, visible para todos los roles
  /** Nombre para el administrador, que ve todas las pantallas a la vez (hay dos "Inicio"). */
  etiquetaAdmin?: string
  /** Solo para quien, con ese rol, además lleva Equipo Flotas. */
  soloFlotas?: boolean
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/mi-actividad', label: 'Inicio', icon: 'home', roles: [RolApp.Concesionario] },
  // Inicio del equipo de ventas: las cifras de toda la red y el análisis del pipeline.
  { to: '/panel-kpi', label: 'Inicio', etiquetaAdmin: 'Inicio de la red', icon: 'dashboard', roles: [RolApp.EquipoVentas] },
  { to: '/mis-leads', label: 'Mis oportunidades', icon: 'list', roles: [RolApp.Concesionario] },
  { to: '/nuevo-lead', label: 'Nueva oportunidad', icon: 'add', roles: [RolApp.Concesionario] },
  // Quien es de ventas y lleva Equipo Flotas también da de alta oportunidades (de ese equipo).
  { to: '/nuevo-lead', label: 'Nueva oportunidad', icon: 'add', roles: [RolApp.EquipoVentas], soloFlotas: true },
  { to: '/empresas', label: 'Empresas', icon: 'building', roles: [RolApp.Concesionario, RolApp.EquipoVentas] },
  { to: '/seguimiento', label: 'Oportunidades', icon: 'list', roles: [RolApp.EquipoVentas] },
  // Cargas hechas desde un Excel (el histórico) y lo que le falta a cada oportunidad.
  { to: '/importaciones', label: 'Importaciones', icon: 'download', roles: [RolApp.EquipoVentas] },
  { to: '/info', label: 'Info', icon: 'building', roles: [RolApp.EquipoVentas] },
  { to: '/configuracion', label: 'Configuración', icon: 'settings', roles: [RolApp.EquipoVentas] },
  // Quién entra y qué sedes lleva cada uno.
  { to: '/usuarios', label: 'Usuarios y accesos', icon: 'people', roles: [RolApp.EquipoVentas] },
]
