import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useLlevaFlotas } from '../../context/useLlevaFlotas'
import { Icon } from '../../components/Icon'
import { FaseColumnas } from '../../components/charts/FaseColumnas'
import { FiltroMulti, FiltroSimple } from '../../components/filtros/Filtros'
import { CalendarioTareas, FilaTarea } from '../../components/tareas/Tareas'
import { esSuOportunidad, fetchMisLeads, fetchTodosLosLeads } from '../../lib/leadsService'
import { calcularHitos, dentroDePeriodos, fetchMiHistorico, nombrePeriodos, periodoActual, rangoPeriodo, resumenPeriodos } from '../../lib/actividadService'
import type { PeriodoMulti } from '../../lib/actividadService'
import { fetchModelos } from '../../lib/catalogosService'
import { claveComercial, coincideModelo, opcionesComercial } from '../../lib/filtrosLeads'
import { crearNotaConAdjuntos } from '../../lib/notasService'
import {
  cambiarEstadoTarea,
  fetchMisTareas,
  fetchObjetivos,
  objetivoDeRed,
  tareaAbierta,
  tareaVencida,
} from '../../lib/tareasService'
import { fetchConcesionarios, fetchUbicaciones, fetchUsuariosApp } from '../../lib/usuariosService'
import { comercialesDeSedes, fetchAsignaciones } from '../../lib/asignacionesService'
import { fetchZonas } from '../../lib/catalogosService'
import { FASES_ACTIVAS, Fase, FaseLabel, RolApp } from '../../lib/types'
import type { Asignacion, Concesionario, EstadoTarea, FaseHistorico, Lead, Modelo, Objetivo, Tarea, Ubicacion, UsuarioApp, Zona } from '../../lib/types'
import { PeriodoFiltro } from './PeriodoFiltro'
import { AvisoDescuentos } from '../../components/AvisoDescuentos'
import { descuentoPendiente } from '../../lib/descuento'
import { DialogoVista } from './VistaPersonal'
import { guardarVistas, leerVistas, type VistaPersonal } from './vistasPersonales'
import './MiActividad.css'

const TAREAS_VISIBLES = 5

type VistaTabla = 'zona' | 'concesionario' | 'ubicacion' | 'modelo' | 'comercial'
type VistaId = 'zona-concesionario' | 'concesionario-sede' | 'concesionario-comercial' | 'zona' | 'concesionario' | 'sede' | 'modelo'
// Opción del desplegable que abre el diálogo de vista nueva (no es una vista).
const NUEVA_VISTA = 'nueva'
// Vistas ya armadas (como un desplegable de informes, no dos selectores
// sueltos que hay que combinar): cada una trae ya decidido que va de fila
// principal y que va anidado debajo, o si es la vista especial de Modelo
// (un ranking aparte, no esta tabla de fases).
const VISTAS: { value: VistaId; label: string; principal: VistaTabla; hijo?: VistaTabla }[] = [
  { value: 'zona-concesionario', label: 'Zona → Concesionario', principal: 'zona', hijo: 'concesionario' },
  { value: 'concesionario-sede', label: 'Concesionario → Sede', principal: 'concesionario', hijo: 'ubicacion' },
  { value: 'concesionario-comercial', label: 'Concesionario → Comercial', principal: 'concesionario', hijo: 'comercial' },
  { value: 'zona', label: 'Solo zona', principal: 'zona' },
  { value: 'concesionario', label: 'Solo concesionario', principal: 'concesionario' },
  { value: 'sede', label: 'Solo sede', principal: 'ubicacion' },
  { value: 'modelo', label: 'Modelo (ranking)', principal: 'modelo' },
]
const COLUMNA_PRINCIPAL: Record<VistaTabla, string> = { zona: 'Zona', concesionario: 'Concesionario', ubicacion: 'Sede', modelo: 'Modelo', comercial: 'Comercial' }
// Nombres cortos de fase para cabeceras de tabla (sin el "N. " del FaseLabel completo).
const FASE_LABEL_CORTO: Record<Fase, string> = Object.fromEntries(
  FASES_ACTIVAS.map((f) => [f, FaseLabel[f].replace(/^\d+\.\s*/, '')]),
) as Record<Fase, string>
// Un tinte clarito del acento de marca (marron tierra) por fase, solo para
// diferenciar las columnas de un vistazo — mismo tono para todas, distinta
// intensidad, nada de colores nuevos fuera de la paleta de la app.
// Un color clarito distinto por fase (progresion fria -> calida, como un
// embudo de ventas), para diferenciar las columnas de un vistazo. Solo se
// usa con FASES_ACTIVAS: "Perdido" sigue con su rojo de badge en el resto
// de la app, nunca este tinte.
const FASE_TINT: Record<Fase, string> = {
  [Fase.Prospeccion]: '#e8eef7',
  [Fase.PrimerContacto]: '#dbe9fb',
  [Fase.Cualificacion]: '#d6f0f1',
  [Fase.Propuesta]: '#d9f3e6',
  [Fase.Negociacion]: '#e3f3d2',
  [Fase.Cierre]: '#faf0c7',
  [Fase.Entrega]: '#fbe3cf',
  [Fase.Perdido]: '#fbe9e7',
}

type Evento = { fecha: Date; valor: number }

interface FilaDetalle {
  id: string
  nombre: string
  total: number
  perdidos: number
  porFase: Partial<Record<Fase, number>>
}
interface FilaPrincipal extends FilaDetalle {
  hijos: FilaDetalle[]
}

/** Lo que la pantalla de inicio de la red pasa al análisis de debajo, ya filtrado. */
export interface DatosInicio {
  leads: Lead[]
  historico: FaseHistorico[]
  periodo: PeriodoMulti
  concesionarios: Concesionario[]
}

/** Pantalla de entrada del concesionario. */
export function MiActividad() {
  return <InicioPanel modo="concesionario" />
}

/**
 * Inicio: las mismas cifras para el concesionario (sus oportunidades, con sus tareas) y para el
 * equipo de ventas (toda la red, con filtros por concesionario, empresa y modelo).
 */
export function InicioPanel({ modo, debajo }: { modo: 'concesionario' | 'red'; debajo?: (d: DatosInicio) => ReactNode }) {
  const red = modo === 'red'
  const { usuario, concesionario, sedes, effectiveRol } = useAuth()
  // Quien de ventas lleva Equipo Flotas no recibe el aviso de descuento de marca pendiente.
  const sinAvisoDescuento = useLlevaFlotas() === true && effectiveRol === RolApp.EquipoVentas
  const [todosLeads, setLeads] = useState<Lead[]>([])
  const [historico, setHistorico] = useState<FaseHistorico[]>([])
  const [tareas, setTareas] = useState<Tarea[] | null>(null)
  // null = no se ha podido leer (la tabla aún no existe en el entorno).
  const [objetivos, setObjetivos] = useState<Objetivo[] | null>(null)
  // Quien lleva varias sedes puede mirar solo algunas (vacío = todas).
  const [filtroSede, setFiltroSede] = useState<string[]>([])
  const [concesionarios, setConcesionarios] = useState<Concesionario[]>([])
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  const [zonas, setZonas] = useState<Zona[]>([])
  const [modelos, setModelos] = useState<Modelo[]>([])
  const [cargando, setCargando] = useState(true)
  // El periodo de arriba mueve las 4 tarjetas; la tabla de leads de abajo
  // (solo red) tiene su propio periodo independiente, porque se quiere mirar
  // por separado (ej. tarjetas del mes en curso, tabla de todo el trimestre pasado).
  const [periodo, setPeriodo] = useState<PeriodoMulti>(() => [periodoActual()])
  const [periodoTabla, setPeriodoTabla] = useState<PeriodoMulti>(() => [periodoActual()])
  // Filtros sueltos de la tabla de abajo, independientes de la "vista" elegida (que solo
  // decide cómo se agrupan las filas): no hace falta crear una vista para filtrar por esto.
  const [zonaFiltroTabla, setZonaFiltroTabla] = useState<string[]>([])
  const [concesionarioFiltroTabla, setConcesionarioFiltroTabla] = useState<string[]>([])
  const [sedeFiltroTabla, setSedeFiltroTabla] = useState<string[]>([])
  // Quién lleva la oportunidad: separa a las personas que comparten sede (p. ej. "Sin concesionario").
  const [comercialFiltroTabla, setComercialFiltroTabla] = useState<string[]>([])
  // Solo para ofrecer en ese filtro a quien aún no tiene oportunidades; si no se pueden leer, no pasa nada.
  const [usuariosApp, setUsuariosApp] = useState<UsuarioApp[]>([])
  const [asignaciones, setAsignaciones] = useState<Asignacion[]>([])
  const [modeloFiltroTabla, setModeloFiltroTabla] = useState<string[]>([])
  const [verTodas, setVerTodas] = useState(false)
  const [exportando, setExportando] = useState(false)
  const [calendario, setCalendario] = useState(false)
  // Tareas cerradas desde esta pantalla: se siguen mostrando (tachadas) hasta recargar.
  const [cambiadas, setCambiadas] = useState<Set<string>>(new Set())
  // Vista de la tabla: una de las ya armadas o una personal (su id), que cada usuario se crea.
  const [vista, setVista] = useState<string>('zona-concesionario')
  const [personales, setPersonales] = useState<VistaPersonal[]>(() => leerVistas())
  // null = cerrado; 'nueva' o el id de la vista personal que se edita.
  const [editandoVista, setEditandoVista] = useState<string | null>(null)
  const personal = useMemo(() => personales.find((v) => v.id === vista), [personales, vista])
  const vistaDef = personal ?? VISTAS.find((v) => v.value === vista) ?? VISTAS[0]
  // Con el filtro Comercial puesto, la tabla se desglosa sola por comercial dentro de cada
  // concesionario, para ver cuánto lleva cada persona (p. ej. las dos de "Sin concesionario").
  const porComercial = comercialFiltroTabla.length > 0 && vista !== 'modelo'
  const agruparPor: VistaTabla = porComercial ? 'concesionario' : vistaDef.principal
  const luegoPor: VistaTabla | undefined = porComercial ? 'comercial' : vistaDef.hijo
  const fasesTabla = personal ? personal.fases : FASES_ACTIVAS
  const conPerdidos = personal ? personal.perdidos : true
  const opcionesVista = [
    ...VISTAS,
    ...personales.map((v) => ({ value: v.id, label: v.nombre })),
    { value: NUEVA_VISTA, label: '+ Nueva vista…' },
  ]
  const elegirVista = (v: string) => (v === NUEVA_VISTA ? setEditandoVista(NUEVA_VISTA) : setVista(v))
  const guardarPersonal = (v: VistaPersonal) => {
    const lista = personales.some((x) => x.id === v.id) ? personales.map((x) => (x.id === v.id ? v : x)) : [...personales, v]
    setPersonales(lista)
    guardarVistas(lista)
    setVista(v.id)
    setEditandoVista(null)
  }
  const borrarPersonal = (id: string) => {
    const lista = personales.filter((x) => x.id !== id)
    setPersonales(lista)
    guardarVistas(lista)
    setVista('zona-concesionario')
    setEditandoVista(null)
  }

  useEffect(() => {
    if (red) {
      Promise.all([
        fetchTodosLosLeads(),
        fetchMiHistorico(),
        fetchObjetivos().catch(() => null),
        fetchConcesionarios(),
        fetchUbicaciones(),
        fetchZonas(),
        fetchModelos().catch(() => []),
      ])
        .then(([l, h, obj, c, u, z, m]) => {
          setLeads(l)
          setHistorico(h)
          setObjetivos(obj)
          setConcesionarios(c)
          setUbicaciones(u)
          setZonas(z)
          setModelos(m)
        })
        .finally(() => setCargando(false))
      fetchUsuariosApp()
        .then(setUsuariosApp)
        .catch(() => undefined)
      fetchAsignaciones()
        .then(setAsignaciones)
        .catch(() => undefined)
      return
    }
    Promise.all([
      fetchMisLeads(),
      fetchMiHistorico(),
      fetchMisTareas().catch(() => null),
      fetchObjetivos().catch(() => null),
    ])
      .then(([l, h, t, obj]) => {
        setLeads(l)
        setHistorico(h)
        // Ve las oportunidades de su sede, pero sus tareas pendientes son solo las de las que lleva él.
        const ajenas = new Set(l.filter((x) => !esSuOportunidad(x, usuario)).map((x) => x.fl_leadid))
        setTareas(t ? t.filter((x) => !ajenas.has(x._fl_lead_value)) : t)
        setObjetivos(obj)
      })
      .finally(() => setCargando(false))
  }, [red])

  const variasSedes = !red && sedes.length > 1
  // Con filtro de sede, todas las cifras del comercial salen solo de esas sedes.
  const leads = useMemo(
    () => (red || !filtroSede.length ? todosLeads : todosLeads.filter((l) => filtroSede.includes(l._fl_ubicacion_value))),
    [red, todosLeads, filtroSede],
  )

  const nombreConc = useMemo(() => new Map(concesionarios.map((c) => [c.fl_concesionarioid, c.fl_nombre])), [concesionarios])
  const nombreUbic = useMemo(() => new Map(ubicaciones.map((u) => [u.fl_ubicacionid, u.fl_nombre])), [ubicaciones])
  const idsFiltrados = useMemo(() => new Set(leads.map((l) => l.fl_leadid)), [leads])
  const historicoFiltrado = useMemo(() => historico.filter((h) => idsFiltrados.has(h._fl_lead_value)), [historico, idsFiltrados])

  const ubicacionPorId = useMemo(() => new Map(ubicaciones.map((u) => [u.fl_ubicacionid, u])), [ubicaciones])

  // Zona -> Concesionario -> Sede en cascada, igual que en Oportunidades: cada filtro solo
  // ofrece las opciones que tienen sentido segun lo que ya se eligio arriba.
  const ubicacionesDeZonaTabla = useMemo(
    () => (zonaFiltroTabla.length ? ubicaciones.filter((u) => u._fl_zona_value && zonaFiltroTabla.includes(u._fl_zona_value)) : ubicaciones),
    [ubicaciones, zonaFiltroTabla],
  )
  const concesionarioIdsDeZonaTabla = useMemo(() => new Set(ubicacionesDeZonaTabla.map((u) => u._fl_concesionario_value)), [ubicacionesDeZonaTabla])
  const concesionariosDeZonaTabla = useMemo(
    () => (zonaFiltroTabla.length ? concesionarios.filter((c) => concesionarioIdsDeZonaTabla.has(c.fl_concesionarioid)) : concesionarios),
    [concesionarios, zonaFiltroTabla, concesionarioIdsDeZonaTabla],
  )
  const ubicacionesDelConcesionarioTabla = useMemo(
    () => (concesionarioFiltroTabla.length ? ubicacionesDeZonaTabla.filter((u) => concesionarioFiltroTabla.includes(u._fl_concesionario_value)) : ubicacionesDeZonaTabla),
    [ubicacionesDeZonaTabla, concesionarioFiltroTabla],
  )

  // Comerciales que se pueden elegir: los que llevan alguna oportunidad dentro de la zona, el
  // concesionario y la sede ya elegidos (con "Sin concesionario", las personas de EBRO).
  const opcionesComercialTabla = useMemo(() => {
    if (!red) return []
    return opcionesComercial(
      leads.filter((l) => {
        if (zonaFiltroTabla.length && !zonaFiltroTabla.includes(ubicacionPorId.get(l._fl_ubicacion_value)?._fl_zona_value ?? '')) return false
        if (concesionarioFiltroTabla.length && !concesionarioFiltroTabla.includes(l._fl_concesionario_value)) return false
        if (sedeFiltroTabla.length && !sedeFiltroTabla.includes(l._fl_ubicacion_value)) return false
        return true
      }),
      comercialesDeSedes(
        usuariosApp,
        asignaciones,
        sedeFiltroTabla.length ? ubicacionesDelConcesionarioTabla.filter((u) => sedeFiltroTabla.includes(u.fl_ubicacionid)) : ubicacionesDelConcesionarioTabla,
      ),
    )
  }, [red, leads, ubicacionPorId, zonaFiltroTabla, concesionarioFiltroTabla, sedeFiltroTabla, usuariosApp, asignaciones, ubicacionesDelConcesionarioTabla])

  // Tabla general (solo red): todos los leads, acotados a la fecha de alta
  // dentro de SU PROPIO periodo (periodoTabla) — independiente del periodo
  // de las 4 tarjetas de arriba.
  const leadsTabla = useMemo(() => {
    if (!red) return []
    // Una vista personal puede quedarse solo con unas zonas o unos concesionarios.
    const zonasVista = personal?.zonas ?? []
    const concVista = personal?.concesionarios ?? []
    const modsFiltro = modelos.filter((m) => modeloFiltroTabla.includes(m.fl_modeloid))
    return leads.filter((l) => {
      if (!l.fl_fechaprimercontacto) return false
      const f = new Date(l.fl_fechaprimercontacto)
      if (!dentroDePeriodos(f, periodoTabla)) return false
      if (concVista.length && !concVista.includes(l._fl_concesionario_value)) return false
      if (zonasVista.length && !zonasVista.includes(ubicacionPorId.get(l._fl_ubicacion_value)?._fl_zona_value ?? '')) return false
      if (zonaFiltroTabla.length && !zonaFiltroTabla.includes(ubicacionPorId.get(l._fl_ubicacion_value)?._fl_zona_value ?? '')) return false
      if (concesionarioFiltroTabla.length && !concesionarioFiltroTabla.includes(l._fl_concesionario_value)) return false
      if (sedeFiltroTabla.length && !sedeFiltroTabla.includes(l._fl_ubicacion_value)) return false
      if (comercialFiltroTabla.length && !comercialFiltroTabla.includes(claveComercial(l))) return false
      if (modsFiltro.length && !coincideModelo(l, modsFiltro)) return false
      return true
    })
  }, [red, leads, periodoTabla, personal, ubicacionPorId, zonaFiltroTabla, concesionarioFiltroTabla, sedeFiltroTabla, comercialFiltroTabla, modeloFiltroTabla, modelos])

  const nombreZona = useMemo(() => new Map(zonas.map((z) => [z.fl_zonaid, z.fl_nombre])), [zonas])

  // Valores de UNA dimension para un lead. Zona/Concesionario/Sede dan siempre
  // un unico valor; Modelo puede dar varios (o ninguno) porque un lead puede
  // interesarse en mas de un modelo — en ese caso el lead cuenta en cada fila.
  const valoresDeDimension = (l: Lead, dim: VistaTabla): string[] => {
    if (dim === 'concesionario') return [nombreConc.get(l._fl_concesionario_value) ?? 'Sin concesionario']
    if (dim === 'ubicacion') return [nombreUbic.get(l._fl_ubicacion_value) ?? 'Sin sede']
    if (dim === 'comercial') return [l.fl_comercialresponsable || 'Sin comercial']
    if (dim === 'zona') {
      const zonaId = ubicacionPorId.get(l._fl_ubicacion_value)?._fl_zona_value
      return [zonaId ? (nombreZona.get(zonaId) ?? 'Sin zona') : 'Sin zona']
    }
    const propios = modelos.filter((m) => coincideModelo(l, [m])).map((m) => m.fl_nombre)
    return propios.length > 0 ? propios : ['Sin modelo']
  }

  const acumular = (mapa: Map<string, FilaDetalle>, nombre: string, l: Lead) => {
    const fila = mapa.get(nombre) ?? { id: nombre, nombre, total: 0, perdidos: 0, porFase: {} }
    fila.total += 1
    if (l.fl_faseactual === Fase.Perdido) fila.perdidos += 1
    else fila.porFase[l.fl_faseactual] = (fila.porFase[l.fl_faseactual] ?? 0) + 1
    mapa.set(nombre, fila)
  }

  // Tabla general, de 2 niveles (como un Excel con subtotales): fila
  // principal = "Agrupar por" (con el subtotal de todos sus leads), filas
  // hijas debajo = "luego por" (opcional). Columnas = fases, con los mismos
  // leads ya acotados por los filtros y el periodo de arriba.
  const gruposAnidados = useMemo<FilaPrincipal[]>(() => {
    if (!red) return []
    const principales = new Map<string, FilaDetalle>()
    const hijosPorPrincipal = new Map<string, Map<string, FilaDetalle>>()
    for (const l of leadsTabla) {
      for (const nombreP of valoresDeDimension(l, agruparPor)) {
        acumular(principales, nombreP, l)
        if (luegoPor) {
          let hijos = hijosPorPrincipal.get(nombreP)
          if (!hijos) {
            hijos = new Map()
            hijosPorPrincipal.set(nombreP, hijos)
          }
          for (const nombreH of valoresDeDimension(l, luegoPor)) acumular(hijos, nombreH, l)
        }
      }
    }
    return [...principales.values()]
      .map((p): FilaPrincipal => ({
        ...p,
        hijos: [...(hijosPorPrincipal.get(p.id)?.values() ?? [])].sort((a, b) => b.total - a.total),
      }))
      .sort((a, b) => b.total - a.total)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- valoresDeDimension/acumular dependen de los mapas ya listados
  }, [red, leadsTabla, agruparPor, luegoPor, ubicacionPorId, nombreConc, nombreUbic, nombreZona, modelos])
  // Ranking de modelos (vista "Modelo"): un lead con varios modelos de
  // interes cuenta en cada uno, igual que en la tabla de fases.
  const rankingModelos = useMemo(() => {
    if (!red || vista !== 'modelo') return []
    const m = new Map<string, number>()
    for (const l of leadsTabla) for (const nombre of valoresDeDimension(l, 'modelo')) m.set(nombre, (m.get(nombre) ?? 0) + 1)
    return [...m.entries()].map(([nombre, total]) => ({ nombre, total })).sort((a, b) => b.total - a.total)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- valoresDeDimension depende de "modelos", ya listado
  }, [red, vista, leadsTabla, modelos])
  const maxModelo = Math.max(1, ...rankingModelos.map((r) => r.total))

  // ---------------------------------------------------------------- cifras

  const hitos = useMemo(() => calcularHitos(leads, historicoFiltrado), [leads, historicoFiltrado])
  const leadPorId = useMemo(() => new Map(leads.map((l) => [l.fl_leadid, l])), [leads])
  const infoLead = useCallback(
    (id: string) => {
      const l = leadPorId.get(id)
      return { nombre: l?.fl_razonsocial ?? 'Oportunidad', numero: l?.fl_numero }
    },
    [leadPorId],
  )

  const eventosActivados = useMemo<Evento[]>(
    () => [...hitos.values()].filter((h) => h.activado).map((h) => ({ fecha: h.activado!, valor: 1 })),
    [hitos],
  )
  const cierres = useMemo(
    () =>
      [...hitos.entries()]
        .filter(([, h]) => h.cerrado)
        .map(([id, h]) => ({ lead: leadPorId.get(id)!, fecha: h.cerrado! }))
        // Un lead que llego a cierre y luego se perdio no cuenta como venta.
        .filter((c) => c.lead && c.lead.fl_faseactual !== Fase.Perdido)
        .sort((a, b) => b.fecha.getTime() - a.fecha.getTime()),
    [hitos, leadPorId],
  )
  const eventosVentas = useMemo<Evento[]>(() => cierres.map((c) => ({ fecha: c.fecha, valor: 1 })), [cierres])
  const eventosCreados = useMemo<Evento[]>(
    () => leads.filter((l) => l.fl_fechaprimercontacto).map((l) => ({ fecha: new Date(l.fl_fechaprimercontacto), valor: 1 })),
    [leads],
  )
  // Primer año que se ofrece en el filtro: el del dato mas antiguo, y como minimo el anterior al actual.
  const primerAnio = useMemo(() => {
    const anios = leads.filter((l) => l.fl_fechaprimercontacto).map((l) => new Date(l.fl_fechaprimercontacto).getFullYear())
    return Math.min(new Date().getFullYear() - 1, ...anios)
  }, [leads])

  // El objetivo es la suma del de cada sede (la suya propia o, si no tiene, la de su
  // concesionario, o si no, la general): en la red, de todas las sedes; para el
  // comercial, de las suyas, o solo de las que haya filtrado.
  const sedesObjetivo = useMemo(() => {
    if (red) return ubicaciones
    if (filtroSede.length) return sedes.filter((u) => filtroSede.includes(u.fl_ubicacionid))
    return sedes
  }, [red, ubicaciones, filtroSede, sedes])
  const objetivoMes = objetivos == null ? undefined : objetivoDeRed(objetivos, sedesObjetivo)

  // Con filtro de sede, solo las tareas de oportunidades de esas sedes.
  const tareasDeSede = useMemo(
    () => (filtroSede.length ? (tareas ?? []).filter((t) => leadPorId.has(t._fl_lead_value)) : (tareas ?? [])),
    [tareas, filtroSede, leadPorId],
  )
  const tareasLista = useMemo(() => tareasDeSede.filter((t) => tareaAbierta(t) || cambiadas.has(t.fl_tareaid)), [tareasDeSede, cambiadas])
  const pendientes = tareasDeSede.filter(tareaAbierta)
  const vencidas = pendientes.filter(tareaVencida).length

  const cambiarEstado = async (tarea: Tarea, estado: EstadoTarea) => {
    await cambiarEstadoTarea(tarea.fl_tareaid, estado)
    setTareas((ts) => (ts ?? []).map((t) => (t.fl_tareaid === tarea.fl_tareaid ? { ...t, fl_estado: estado } : t)))
    setCambiadas((s) => new Set(s).add(tarea.fl_tareaid))
  }
  // Las notas se guardan en la tarea pero aquí no se muestran: se ven en la ficha de la oportunidad.
  const guardarNota = async (tarea: Tarea, texto: string, archivos: File[]) => {
    if (!usuario) throw new Error('No se pudo identificar tu usuario.')
    await crearNotaConAdjuntos(tarea._fl_lead_value, texto, archivos, usuario, tarea.fl_tareaid)
  }

  if (cargando) return <p className="wizard-loading">Cargando…</p>

  const hoy = new Date()
  const tareasMostradas = verTodas ? tareasLista : tareasLista.slice(0, TAREAS_VISIBLES)
  const etiquetaPeriodo = nombrePeriodos(periodo)
  const etiquetaPeriodoTabla = nombrePeriodos(periodoTabla)
  const abiertos = leads.filter((l) => l.fl_faseactual !== Fase.Perdido)

  // Exporta a Excel la tabla de oportunidades tal y como se ve: mismas filas, desglose y filtros.
  const exportarTabla = async () => {
    setExportando(true)
    try {
      const { exportarTablaFasesExcel } = await import('../../lib/tablaFasesExcel')
      const elegidos = (etiqueta: string, ids: string[], nombre: (id: string) => string | undefined) =>
        ids.length ? [`${etiqueta}: ${ids.map((id) => nombre(id) ?? '').filter(Boolean).join(', ')}`] : []
      const filtros = [
        ...elegidos('Zona', zonaFiltroTabla, (id) => nombreZona.get(id)),
        ...elegidos('Concesionario', concesionarioFiltroTabla, (id) => nombreConc.get(id)),
        ...elegidos('Sede', sedeFiltroTabla, (id) => nombreUbic.get(id)),
        ...elegidos('Comercial', comercialFiltroTabla, (id) => opcionesComercialTabla.find((o) => o.value === id)?.label),
        ...elegidos('Modelo', modeloFiltroTabla, (id) => modelos.find((m) => m.fl_modeloid === id)?.fl_nombre),
      ]
      const nombreVista = porComercial ? 'Concesionario → Comercial' : (opcionesVista.find((o) => o.value === vista)?.label ?? '')
      const detalles = [
        `Periodo: ${etiquetaPeriodoTabla} · Vista: ${nombreVista}`,
        filtros.length ? `Filtros: ${filtros.join(' · ')}` : 'Sin filtros: toda la red',
        `Generado el ${hoy.toLocaleDateString('es-ES')} · ${leadsTabla.length} oportunidades`,
      ]
      const nombreArchivo = `oportunidades-ebro-business-${hoy.toISOString().slice(0, 10)}`
      if (vista === 'modelo') {
        await exportarTablaFasesExcel({
          titulo: 'Oportunidades por modelo',
          detalles: [...detalles, 'Una oportunidad interesada en varios modelos cuenta una vez en cada uno.'],
          columnaPrincipal: 'Modelo',
          columnaTotal: 'Oportunidades',
          columnas: [],
          filas: rankingModelos.map((r) => ({ nombre: r.nombre, total: r.total, valores: [], nivel: 0 })),
          nombreArchivo,
        })
        return
      }
      const valores = (f: FilaDetalle) => [...fasesTabla.map((fase) => f.porFase[fase]), ...(conPerdidos ? [f.perdidos] : [])]
      const totalPorFase: Partial<Record<Fase, number>> = {}
      for (const l of leadsTabla) if (l.fl_faseactual !== Fase.Perdido) totalPorFase[l.fl_faseactual] = (totalPorFase[l.fl_faseactual] ?? 0) + 1
      await exportarTablaFasesExcel({
        titulo: 'Oportunidades por fase',
        detalles,
        columnaPrincipal: luegoPor ? `${COLUMNA_PRINCIPAL[agruparPor]} / ${COLUMNA_PRINCIPAL[luegoPor]}` : COLUMNA_PRINCIPAL[agruparPor],
        columnaTotal: 'Total',
        columnas: [...fasesTabla.map((f) => ({ label: FASE_LABEL_CORTO[f], color: FASE_TINT[f] })), ...(conPerdidos ? [{ label: 'Perdido', color: FASE_TINT[Fase.Perdido] }] : [])],
        filas: gruposAnidados.flatMap((g) => [
          { nombre: g.nombre, total: g.total, valores: valores(g), nivel: 0 as const },
          ...g.hijos.map((h) => ({ nombre: h.nombre, total: h.total, valores: valores(h), nivel: 1 as const })),
        ]),
        // Con Modelo de por medio una oportunidad cuenta en varias filas: ahí el total no sumaría.
        total:
          agruparPor === 'modelo'
            ? undefined
            : {
                nombre: 'Total',
                total: leadsTabla.length,
                valores: [...fasesTabla.map((f) => totalPorFase[f]), ...(conPerdidos ? [leadsTabla.filter((l) => l.fl_faseactual === Fase.Perdido).length] : [])],
              },
        nombreArchivo,
      })
    } catch (e) {
      console.error(e)
      window.alert('No se ha podido generar el Excel. Inténtalo de nuevo.')
    } finally {
      setExportando(false)
    }
  }
  const vehiculosAbiertos = abiertos.reduce((acc, l) => acc + (l.fl_numvehiculosrenovarampliar || 0), 0)

  return (
    <div className="inicio">
      <header className="inicio-cabecera">
        <div>
          <p className="inicio-fecha">
            {hoy.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}
            {red ? ' · Toda la red' : variasSedes ? ` · ${sedes.length} sedes` : concesionario ? ` · ${concesionario.fl_nombre}` : ''}
          </p>
          <h1 className="inicio-saludo">Hola{usuario?.fl_nombre ? `, ${usuario.fl_nombre.split(' ')[0]}` : ''}</h1>
        </div>
        <div className="inicio-acciones">
          <PeriodoFiltro value={periodo} onChange={setPeriodo} primerAnio={primerAnio} etiqueta={etiquetaPeriodo} />
          {!red && (
            <Link to="/nuevo-lead" className="btn-primary inicio-nuevo">
              <Icon name="add" size={15} /> Nueva oportunidad
            </Link>
          )}
        </div>
      </header>

      {variasSedes && (
        <div className="lista-filtros inicio-filtros">
          <FiltroMulti
            etiqueta="Sede"
            opciones={sedes.map((u) => ({ value: u.fl_ubicacionid, label: u.fl_nombre }))}
            value={filtroSede}
            onChange={setFiltroSede}
          />
          {filtroSede.length > 0 && (
            <button type="button" className="lista-limpiar" onClick={() => setFiltroSede([])}>
              Limpiar filtros
            </button>
          )}
        </div>
      )}

      {red && !sinAvisoDescuento && <AvisoDescuentos n={leads.filter(descuentoPendiente).length} enlace="/seguimiento?descuento=pendiente" />}

      <section className="inicio-resumen" aria-label={`Resumen de ${etiquetaPeriodo}`}>
        <Metrica titulo="Oportunidades activadas" ayuda="Oportunidades con las que ya hubo al menos un primer contacto" eventos={eventosActivados} periodo={periodo} />
        <Metrica titulo="Ventas" ayuda="Oportunidades que han llegado a la fase de cierre" eventos={eventosVentas} periodo={periodo} />
        <MetricaObjetivo objetivo={objetivoMes} eventos={eventosCreados} periodo={periodo} red={red} />
        <MetricaConversion activados={eventosActivados} ventas={eventosVentas} periodo={periodo} />
      </section>

      {red ? (
        <section className="inicio-bloque">
          <div className="inicio-bloque-cabecera">
            <h2>Oportunidades</h2>
            <span className="inicio-bloque-nota">
              {leadsTabla.length} de {etiquetaPeriodoTabla}
            </span>
            <button
              type="button"
              className="inicio-icono-btn"
              onClick={exportarTabla}
              disabled={exportando || leadsTabla.length === 0}
              title={exportando ? 'Generando el Excel…' : 'Exportar esta tabla a Excel'}
              aria-label="Exportar esta tabla a Excel"
            >
              <Icon name="download" size={15} />
            </button>
            <Link to="/seguimiento" className="inicio-icono-btn inicio-icono-btn-junto" title="Ver el listado completo en Seguimiento de oportunidades" aria-label="Ver el listado completo en Seguimiento de oportunidades">
              <Icon name="expand" size={15} />
            </Link>
          </div>

          <div className="tabla-grupos-controles">
            <label className="tabla-grupos-control">
              Periodo
              <PeriodoFiltro value={periodoTabla} onChange={setPeriodoTabla} primerAnio={primerAnio} etiqueta={etiquetaPeriodoTabla} />
            </label>
            <div className="tabla-grupos-control">
              Vista
              <FiltroSimple opciones={opcionesVista} value={vista} porDefecto={vista} onChange={elegirVista} />
              {personal && (
                <button type="button" className="inicio-icono-btn" onClick={() => setEditandoVista(personal.id)} title="Editar esta vista" aria-label="Editar esta vista">
                  <Icon name="pencil" size={14} />
                </button>
              )}
            </div>
            <FiltroMulti
              etiqueta="Zona"
              opciones={zonas.map((z) => ({ value: z.fl_zonaid, label: z.fl_nombre }))}
              value={zonaFiltroTabla}
              onChange={(v) => {
                setZonaFiltroTabla(v)
                setConcesionarioFiltroTabla([])
                setSedeFiltroTabla([])
                setComercialFiltroTabla([])
              }}
            />
            <FiltroMulti
              etiqueta="Concesionario"
              opciones={concesionariosDeZonaTabla.map((c) => ({ value: c.fl_concesionarioid, label: c.fl_nombre }))}
              value={concesionarioFiltroTabla}
              onChange={(v) => {
                setConcesionarioFiltroTabla(v)
                setSedeFiltroTabla([])
                setComercialFiltroTabla([])
              }}
            />
            <FiltroMulti
              etiqueta="Sede"
              opciones={ubicacionesDelConcesionarioTabla.map((u) => ({ value: u.fl_ubicacionid, label: u.fl_nombre }))}
              value={sedeFiltroTabla}
              onChange={(v) => {
                setSedeFiltroTabla(v)
                setComercialFiltroTabla([])
              }}
            />
            <FiltroMulti etiqueta="Comercial" opciones={opcionesComercialTabla} value={comercialFiltroTabla} onChange={setComercialFiltroTabla} />
            <FiltroMulti etiqueta="Modelo" opciones={modelos.map((m) => ({ value: m.fl_modeloid, label: m.fl_nombre }))} value={modeloFiltroTabla} onChange={setModeloFiltroTabla} />
            {(zonaFiltroTabla.length > 0 || concesionarioFiltroTabla.length > 0 || sedeFiltroTabla.length > 0 || comercialFiltroTabla.length > 0 || modeloFiltroTabla.length > 0) && (
              <button
                type="button"
                className="lista-limpiar"
                onClick={() => {
                  setZonaFiltroTabla([])
                  setConcesionarioFiltroTabla([])
                  setSedeFiltroTabla([])
                  setComercialFiltroTabla([])
                  setModeloFiltroTabla([])
                }}
              >
                Limpiar filtros
              </button>
            )}
          </div>

          {vista === 'modelo' ? (
            <>
              <p className="tabla-grupos-nota">Una oportunidad interesada en varios modelos cuenta una vez en cada uno.</p>
              {rankingModelos.length === 0 ? (
                <p className="inicio-vacio">No hay oportunidades que coincidan con el periodo y los filtros elegidos.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table tabla-ranking">
                    <thead>
                      <tr>
                        <th>Posición</th>
                        <th>Modelo</th>
                        <th>Oportunidades</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rankingModelos.map((r, i) => (
                        <tr key={r.nombre}>
                          <td className="flow-meta">{i + 1}</td>
                          <td className="cell-strong">{r.nombre}</td>
                          <td>
                            <span className="grupo-total">
                              <span className="grupo-total-barra" aria-hidden="true">
                                <span style={{ width: `${(r.total / maxModelo) * 100}%` }} />
                              </span>
                              <span className="grupo-total-cifra">{r.total}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : gruposAnidados.length === 0 ? (
            <p className="inicio-vacio">No hay oportunidades que coincidan con el periodo y los filtros elegidos.</p>
          ) : (
            <>
            {porComercial && <p className="tabla-grupos-nota">Con el filtro Comercial, la tabla se desglosa por comercial dentro de cada concesionario.</p>}
            <div className="table-wrap">
              <table className="data-table tabla-grupos">
                <thead>
                  <tr>
                    <th>{COLUMNA_PRINCIPAL[agruparPor]}</th>
                    <th>Total</th>
                    {fasesTabla.map((f) => (
                      <th key={f} className="col-fase" title={FaseLabel[f]} style={{ background: FASE_TINT[f] }}>
                        {FASE_LABEL_CORTO[f]}
                      </th>
                    ))}
                    {conPerdidos && <th className="col-fase">Perdido</th>}
                  </tr>
                </thead>
                <tbody>
                  {gruposAnidados.map((g) => (
                    <FragmentoGrupo key={g.id} grupo={g} fases={fasesTabla} conPerdidos={conPerdidos} />
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>
      ) : (
        <div className="inicio-grid">
          <section className="inicio-bloque">
            <div className="inicio-bloque-cabecera">
              <h2>Últimas ventas</h2>
              {cierres.length > 0 && <span className="inicio-bloque-nota">{cierres.length} en total</span>}
            </div>
            {cierres.length === 0 ? (
              <p className="inicio-vacio">Aún no hay ventas cerradas.</p>
            ) : (
              <ul className="inicio-lista">
                {cierres.slice(0, 5).map(({ lead, fecha }) => {
                  const vehiculos = lead.fl_numvehiculosrenovarampliar
                  return (
                    <li key={lead.fl_leadid}>
                      <Link to={`/lead/${lead.fl_leadid}`} className="venta-fila">
                        <span className="venta-cuerpo">
                          <span className="venta-empresa">{lead.fl_razonsocial}</span>
                          <span className="venta-meta">
                            {fecha.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '')}
                            {lead.fl_modelosinteres && ` · ${lead.fl_modelosinteres}`}
                          </span>
                        </span>
                        <span className="venta-importe">{vehiculos ? `${vehiculos} vehículo${vehiculos === 1 ? '' : 's'}` : '—'}</span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="inicio-bloque">
            <div className="inicio-bloque-cabecera">
              <h2>Tareas</h2>
              {tareas && (
                <span className="inicio-bloque-nota">
                  {pendientes.length} pendiente{pendientes.length === 1 ? '' : 's'}
                  {vencidas > 0 && (
                    <span className="inicio-vencidas">
                      {' '}
                      · {vencidas} vencida{vencidas === 1 ? '' : 's'}
                    </span>
                  )}
                </span>
              )}
              {tareas && (
                <button type="button" className="inicio-icono-btn" onClick={() => setCalendario(true)} title="Ver en el calendario" aria-label="Ver en el calendario">
                  <Icon name="calendar" size={16} />
                </button>
              )}
            </div>
            {tareas === null ? (
              <p className="inicio-vacio">Las tareas aún no están activadas en la base de datos.</p>
            ) : tareasLista.length === 0 ? (
              <p className="inicio-vacio">Nada pendiente. Las tareas se crean desde la ficha de cada oportunidad.</p>
            ) : (
              <>
                <ul className={`tarea-lista${verTodas ? ' is-desplazable' : ''}`}>
                  {tareasMostradas.map((t) => (
                    <FilaTarea
                      key={t.fl_tareaid}
                      tarea={t}
                      lead={{ id: t._fl_lead_value, ...infoLead(t._fl_lead_value) }}
                      onCambiarEstado={(e) => cambiarEstado(t, e)}
                      onGuardarNota={(texto, archivos) => guardarNota(t, texto, archivos)}
                    />
                  ))}
                </ul>
                {tareasLista.length > TAREAS_VISIBLES && (
                  <button type="button" className="inicio-ver-mas" onClick={() => setVerTodas((v) => !v)}>
                    {verTodas ? 'Ver menos' : `Ver todas (${tareasLista.length})`}
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <section className="inicio-bloque">
        <div className="inicio-bloque-cabecera">
          <h2>Oportunidades por fase</h2>
          <span className="inicio-bloque-nota">
            {abiertos.length} oportunidades · {vehiculosAbiertos} vehículos
          </span>
        </div>
        <FaseColumnas leads={abiertos} destino={red ? '/seguimiento' : '/mis-leads'} />
      </section>

      {debajo?.({ leads, historico: historicoFiltrado, periodo, concesionarios })}

      {editandoVista && (
        <DialogoVista
          inicial={personales.find((v) => v.id === editandoVista) ?? null}
          zonas={zonas}
          concesionarios={concesionarios}
          ubicaciones={ubicaciones}
          onGuardar={guardarPersonal}
          onBorrar={editandoVista !== NUEVA_VISTA ? () => borrarPersonal(editandoVista) : undefined}
          onCerrar={() => setEditandoVista(null)}
        />
      )}

      {calendario && tareas && (
        <CalendarioTareas tareas={tareas} infoLead={infoLead} onCambiarEstado={cambiarEstado} onGuardarNota={guardarNota} onClose={() => setCalendario(false)} />
      )}
    </div>
  )
}

function Metrica({
  titulo,
  ayuda,
  eventos,
  periodo,
  formato = (n: number) => (Math.round(n * 10) / 10).toLocaleString('es-ES'),
}: {
  titulo: string
  ayuda: string
  eventos: Evento[]
  periodo: PeriodoMulti
  formato?: (n: number) => string
}) {
  const r = resumenPeriodos(eventos, periodo)
  const diff = r.comparado > 0 ? Math.round(((r.valor - r.comparado) / r.comparado) * 100) : null

  return (
    <div className="inicio-metrica">
      <span className="inicio-metrica-titulo" title={ayuda}>
        {titulo}
      </span>
      <span className="inicio-metrica-valor">{formato(r.valor)}</span>
      <span className="inicio-metrica-nota">
        {diff === null ? (
          'Sin datos para comparar'
        ) : (
          <>
            <span className={diff > 0 ? 'is-up' : diff < 0 ? 'is-down' : ''}>
              {diff > 0 ? '+' : diff < 0 ? '−' : ''}
              {Math.abs(diff)} %
            </span>{' '}
            {r.comparadoEtiqueta.replace('vs. ', 'frente a ')}
          </>
        )}
      </span>
    </div>
  )
}

function MetricaObjetivo({ objetivo, eventos, periodo, red }: { objetivo: number | null | undefined; eventos: Evento[]; periodo: PeriodoMulti; red: boolean }) {
  if (!objetivo) {
    return (
      <div className="inicio-metrica">
        <span className="inicio-metrica-titulo">Objetivo de oportunidades</span>
        {red && <span className="inicio-metrica-ayuda">Suma de los objetivos de todas las sedes</span>}
        <span className="inicio-metrica-valor is-vacio">—</span>
        <span className="inicio-metrica-nota">
          {objetivo === undefined ? 'Objetivos aún no activados' : red ? 'Ningún concesionario tiene objetivo todavía. Ponlo en Configuración.' : 'Sin objetivo asignado'}
        </span>
      </div>
    )
  }
  // Sin periodo elegido ("Todo") se usa 12 meses como aproximacion anual, igual que en el Panel KPI.
  const meses = periodo.length === 0 ? 12 : periodo.reduce((acc, p) => acc + rangoPeriodo(p).meses, 0)
  const meta = objetivo * meses
  const creados = eventos.filter((e) => dentroDePeriodos(e.fecha, periodo)).length
  const pct = Math.round((creados / meta) * 100)

  return (
    <div className="inicio-metrica">
      <span className="inicio-metrica-titulo">Objetivo de oportunidades</span>
      {red && <span className="inicio-metrica-ayuda">Suma de los objetivos de todas las sedes</span>}
      <span className="inicio-metrica-valor">
        {creados}
        <span className="inicio-metrica-meta"> / {meta}</span>
      </span>
      <div className="objetivo-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`objetivo-fill${creados >= meta ? ' is-completo' : ''}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span className="inicio-metrica-nota">{pct} % del objetivo</span>
    </div>
  )
}

/** Tasa de conversion: de los leads que tuvieron primer contacto en el
 *  periodo, cuantos de ESOS MISMOS llegaron a venta (en cualquier momento,
 *  no solo dentro del periodo — un lead activado a final de mes puede
 *  cerrarse el mes siguiente). Sustituye a "Facturado" en los dos inicios. */
function MetricaConversion({ activados, ventas, periodo }: { activados: Evento[]; ventas: Evento[]; periodo: PeriodoMulti }) {
  const activadosPeriodo = activados.filter((e) => dentroDePeriodos(e.fecha, periodo)).length
  const ventasPeriodo = ventas.filter((e) => dentroDePeriodos(e.fecha, periodo)).length
  const pct = activadosPeriodo > 0 ? Math.round((ventasPeriodo / activadosPeriodo) * 100) : null

  return (
    <div className="inicio-metrica">
      <span className="inicio-metrica-titulo">Tasa de conversión</span>
      <span className="inicio-metrica-ayuda">Contactados que acaban en venta</span>
      <span className="inicio-metrica-valor">{pct === null ? '—' : `${pct}%`}</span>
      {pct !== null && (
        <div className="objetivo-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={`objetivo-fill${pct >= 100 ? ' is-completo' : ''}`} style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      )}
      <span className="inicio-metrica-nota">
        {activadosPeriodo === 0 ? 'Sin oportunidades activadas en el periodo' : `${ventasPeriodo} de ${activadosPeriodo} contactados se convirtieron en venta`}
      </span>
    </div>
  )
}

/** Fila de grupo (con subtotal, en negrita) y, debajo, sus filas hijas
 *  indentadas si hay un segundo nivel de agrupacion ("luego por"). */
function FragmentoGrupo({ grupo, fases, conPerdidos }: { grupo: FilaPrincipal; fases: Fase[]; conPerdidos: boolean }) {
  return (
    <>
      <FilaTablaGrupos fila={grupo} fases={fases} conPerdidos={conPerdidos} esPrincipal />
      {grupo.hijos.map((h) => (
        <FilaTablaGrupos key={h.id} fila={h} fases={fases} conPerdidos={conPerdidos} />
      ))}
    </>
  )
}

function FilaTablaGrupos({ fila, fases, conPerdidos, esPrincipal }: { fila: FilaDetalle; fases: Fase[]; conPerdidos: boolean; esPrincipal?: boolean }) {
  return (
    <tr className={esPrincipal ? 'fila-grupo-principal' : 'fila-grupo-hija'}>
      <td className={esPrincipal ? 'cell-strong' : undefined}>{fila.nombre}</td>
      <td className="grupo-total-cifra">{fila.total}</td>
      {fases.map((f) => (
        <td key={f} className="col-fase">
          {fila.porFase[f] ?? ''}
        </td>
      ))}
      {conPerdidos && <td className={`col-fase${fila.perdidos > 0 ? ' col-fase-perdido' : ''}`}>{fila.perdidos || ''}</td>}
    </tr>
  )
}
