import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useLlevaFlotas } from '../../context/useLlevaFlotas'
import { Icon } from '../../components/Icon'
import { FaseBadge } from '../../components/StatusBadge'
import { NuevaTareaForm } from '../../components/tareas/Tareas'
import { getRecord, Tables } from '../../lib/dataverseClient'
import {
  actualizarLead,
  asignarmeOportunidad,
  cambiarComercial,
  cifEnOtraEmpresa,
  condicionesPorRevisar,
  esDeEquipoDeSede,
  esSuOportunidad,
  fetchHistoricoDeFase,
  fetchLead,
  marcarCondicionesRevisadas,
  type ActualizarLeadInput,
} from '../../lib/leadsService'
import { guardarCambiosLineas, type CambioLinea } from '../../lib/lineasService'
import { esSinConcesionario } from '../../lib/descuento'
import { fetchAdjuntos, subirAdjuntos } from '../../lib/adjuntosService'
import { borrarNota, crearNotaConAdjuntos, fetchNotas } from '../../lib/notasService'
import { cambiarEstadoTarea, crearTarea, fetchTareasDeLead, tareaAbierta } from '../../lib/tareasService'
import { fetchComercialesDeConcesionario, fetchComercialesDeSede, type ComercialConSedes } from '../../lib/asignacionesService'
import { buscarEmpresaDuplicadaEnOtroConcesionario } from '../../lib/empresasService'
import { fechaLarga, normalizarTexto } from '../../lib/formato'
import { faltantes, requisitosHasta } from '../../lib/camposFase'
import { Fase, RolApp } from '../../lib/types'
import type { Adjunto, Concesionario, Empresa, EstadoTarea, FaseHistorico, Lead, LineaOportunidad, Modelo, Nota, Tarea, Ubicacion, UsuarioApp } from '../../lib/types'
import { BloqueDatos, Dato, type DefDato } from './DatosLead'
import { HistorialTareas } from './HistorialTareas'
import { NotasLead } from './NotasLead'
import { LineasOportunidad } from './LineasOportunidad'
import { CambioFaseDialog } from './CambioFaseDialog'
import { AvisoFase } from './AvisoFase'
import { InfoRegistro } from './InfoRegistro'
import { OfertaLead } from './OfertaLead'
import { OfertaVersiones } from './OfertaVersiones'
import { crearVersionOferta } from '../../lib/notasService'
import { CierreOperacion } from './CierreOperacion'
import './DetalleLead.css'

const EMPRESA: DefDato[] = [
  { clave: 'razonSocial', label: 'Empresa', tipo: 'texto', ancho: true, ayuda: 'Nombre fiscal (razón social), como aparece en el CIF' },
  { clave: 'cif', label: 'CIF / NIF', tipo: 'cif' },
  { clave: 'nombreResponsable', label: 'Responsable', tipo: 'texto' },
  { clave: 'telefonoCorporativo', label: 'Teléfono', tipo: 'telefono' },
  { clave: 'emailCorporativo', label: 'E-mail', tipo: 'email' },
]
// Solo en las oportunidades de Equipo Flotas.
const CANAL: DefDato[] = [
  { clave: 'canalVenta', label: 'Canal de venta', tipo: 'canal' },
  { clave: 'buyback', label: 'Buyback', tipo: 'siNo' },
]
const FLOTA: DefDato[] = [
  { clave: 'numVehiculosActuales', label: 'Vehículos actuales', tipo: 'numero' },
  { clave: 'marcasActuales', label: 'Marcas actuales', tipo: 'texto' },
  { clave: 'actividadEconomica', label: 'Actividad económica', tipo: 'texto' },
  { clave: 'modoFinanciacionActual', label: 'Financiación actual', tipo: 'financiacion' },
  { clave: 'vencimientoContratosActuales', label: 'Vencimiento contratos', tipo: 'fecha' },
]
const NECESIDAD: DefDato[] = [
  { clave: 'plazoEstimadoDecision', label: 'Plazo de decisión', tipo: 'plazo' },
  { clave: 'competidoresDetectados', label: 'Competidores', tipo: 'texto' },
  { clave: 'requisitos', label: 'Requisitos', tipo: 'textoLargo', ancho: true },
]
const SEGUIMIENTO: DefDato[] = [
  { clave: 'proximaAccion', label: 'Próxima acción', tipo: 'texto' },
  { clave: 'fechaProximaAccion', label: 'Fecha próxima acción', tipo: 'fecha' },
  { clave: 'ultimaAccionRealizada', label: 'Última acción realizada', tipo: 'textoLargo', ancho: true },
  { clave: 'observaciones', label: 'Observaciones', tipo: 'textoLargo', ancho: true },
]

export function DetalleLead() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { effectiveRol, usuario, isAdmin, viewAsRole, sedes } = useAuth()
  const esVentas = effectiveRol === RolApp.EquipoVentas
  const llevaFlotas = useLlevaFlotas()
  const veComoVentas = esVentas || (isAdmin && viewAsRole === null)
  // Ventas puede corregir entera una oportunidad importada, pero solo si lo pide (botón de la cabecera).
  const [edicionCompleta, setEdicionCompleta] = useState(false)
  const [verInfo, setVerInfo] = useState(false)

  const [lead, setLead] = useState<Lead | null>(null)
  const [historico, setHistorico] = useState<FaseHistorico[]>([])
  const [concesionario, setConcesionario] = useState<Concesionario | null>(null)
  const [ubicacion, setUbicacion] = useState<Ubicacion | null>(null)
  // Misma empresa (por CIF) ya contactada por otro concesionario, si la hay.
  const [otraEmpresa, setOtraEmpresa] = useState<Empresa | null>(null)
  const [otroConcesionarioNombre, setOtroConcesionarioNombre] = useState<string | null>(null)
  const [cargando, setCargando] = useState(true)
  // Ventana de cambio de fase, o de completar los datos de la fase actual.
  const [dialogo, setDialogo] = useState<'fase' | 'completar' | null>(null)
  // null hasta que cargan las líneas de modelo (para no avisar de que faltan antes de saberlo).
  const [lineas, setLineas] = useState<LineaOportunidad[] | null>(null)
  const [modelos, setModelos] = useState<Modelo[]>([])
  const [versionLineas, setVersionLineas] = useState(0)
  // null = la tabla de tareas aun no existe en el entorno
  const [tareas, setTareas] = useState<Tarea[] | null>(null)
  const [notas, setNotas] = useState<Nota[] | null>([])
  const [adjuntos, setAdjuntos] = useState<Map<string, Adjunto[]>>(new Map())
  const [creandoTarea, setCreandoTarea] = useState(false)

  const cargarActividad = async (leadId: string) => {
    const [t, n] = await Promise.all([fetchTareasDeLead(leadId).catch(() => null), fetchNotas(leadId).catch(() => null)])
    setTareas(t)
    setNotas(n)
    const ids = [...(t ?? []).map((x) => x.fl_tareaid), ...(n ?? []).map((x) => x.fl_notaid)]
    setAdjuntos(ids.length ? await fetchAdjuntos(ids).catch(() => new Map()) : new Map())
  }

  const cargar = () => {
    if (!id) return
    Promise.all([fetchLead(id), fetchHistoricoDeFase(id)])
      .then(([l, h]) => {
        setLead(l)
        setHistorico(h)
        // Ventas abre la oportunidad: las condiciones nuevas quedan vistas (se apaga su aviso).
        if (l && veComoVentas && condicionesPorRevisar(l)) marcarCondicionesRevisadas(l.fl_leadid).catch(() => {})
        if (l) {
          getRecord<Concesionario>(Tables.Concesionario, l._fl_concesionario_value, 'fl_concesionarioid,fl_nombre').then(setConcesionario)
          getRecord<Ubicacion>(Tables.Ubicacion, l._fl_ubicacion_value, 'fl_ubicacionid,fl_nombre,fl_areamanager').then(setUbicacion)
          // El aviso de duplicidad entre concesionarios es solo para ventas y administración.
          if (l.fl_cif && veComoVentas) {
            buscarEmpresaDuplicadaEnOtroConcesionario(l.fl_cif, l._fl_concesionario_value).then((otra) => {
              setOtraEmpresa(otra)
              if (otra) {
                getRecord<Concesionario>(Tables.Concesionario, otra._fl_concesionario_value, 'fl_concesionarioid,fl_nombre').then((c) =>
                  setOtroConcesionarioNombre(c?.fl_nombre ?? null),
                )
              } else {
                setOtroConcesionarioNombre(null)
              }
            })
          } else {
            setOtraEmpresa(null)
            setOtroConcesionarioNombre(null)
          }
        }
      })
      .finally(() => setCargando(false))
    cargarActividad(id)
  }

  useEffect(cargar, [id, veComoVentas])

  if (cargando) return <p className="wizard-loading">Cargando…</p>
  if (!lead) return <p className="wizard-error">No se encontró la oportunidad.</p>

  const importada = !!lead._fl_importacion_value
  // Un concesionario ve las oportunidades de sus sedes, pero solo modifica las que lleva él.
  const sinComercial = !lead._fl_comercial_value
  const deOtroComercial = effectiveRol === RolApp.Concesionario && !esSuOportunidad(lead, usuario)
  // Equipo Flotas: gente de EBRO que contacta directamente con las empresas. Quien es de ventas y
  // lleva una de esas oportunidades la trabaja como cualquier comercial.
  const flotas = esSinConcesionario(lead._fl_concesionario_value)
  const miaDeFlotas = flotas && !!usuario && lead._fl_comercial_value === usuario.fl_usuarioappid
  const soloLectura = esVentas ? !((importada && edicionCompleta) || miaDeFlotas) : deOtroComercial

  const guardarDatos = async (cambios: ActualizarLeadInput) => {
    if (Object.keys(cambios).length === 0) return
    if (cambios.cif) {
      const otra = await cifEnOtraEmpresa(lead._fl_concesionario_value, cambios.cif, lead._fl_empresa_value)
      if (otra) throw new Error(`Ese CIF ya existe en este concesionario: es el de ${otra.fl_razonsocial}. No se ha cambiado.`)
    }
    await actualizarLead(lead.fl_leadid, cambios, lead._fl_empresa_value, lead)
    cargar()
  }

  // Las versiones del PDF de la oferta se guardan como notas numeradas: no van con las notas.
  const notasGenerales = (notas ?? []).filter((n) => !n._fl_tarea_value && !n.fl_versionoferta)
  const versionesOferta = (notas ?? []).filter((n) => !!n.fl_versionoferta).sort((a, b) => (b.fl_versionoferta ?? 0) - (a.fl_versionoferta ?? 0))
  const subirVersionOferta = async (version: number, comentario: string, archivo: File) => {
    if (!usuario) throw new Error('No se pudo identificar su usuario.')
    await crearVersionOferta(lead.fl_leadid, version, comentario, archivo, usuario)
    await cargarActividad(lead.fl_leadid)
  }
  const notasPorTarea = new Map<string, Nota[]>()
  for (const n of notas ?? []) if (n._fl_tarea_value) notasPorTarea.set(n._fl_tarea_value, [...(notasPorTarea.get(n._fl_tarea_value) ?? []), n])

  const guardarNota = async (texto: string, archivos: File[], tareaId?: string) => {
    if (!usuario) throw new Error('No se pudo identificar tu usuario.')
    await crearNotaConAdjuntos(lead.fl_leadid, texto, archivos, usuario, tareaId)
    await cargarActividad(lead.fl_leadid)
  }
  const eliminarNota = async (n: Nota) => {
    if (!window.confirm('¿Eliminar esta nota?')) return
    await borrarNota(n.fl_notaid)
    await cargarActividad(lead.fl_leadid)
  }
  const quitarAdjunto = (a: Adjunto) =>
    setAdjuntos((m) => new Map([...m].map(([k, lista]) => [k, lista.filter((x) => x.annotationid !== a.annotationid)])))

  // La gente de Equipo Flotas negocia directamente: pone también el descuento de marca.
  const editaDescuentoVentas = veComoVentas || (!soloLectura && flotas)
  // Quien de ventas lleva Equipo Flotas pone los dos descuentos en todas las de ese equipo,
  // también en las que gestiona otro comercial.
  const editaDescuentoConcesionario = !soloLectura || (flotas && esVentas && llevaFlotas === true)
  const guardarLineas = async (cambios: CambioLinea[]) => {
    const nuevas = await guardarCambiosLineas(lead.fl_leadid, cambios, modelos, { borrarMarcaSiCambia: !editaDescuentoVentas })
    setLineas(nuevas)
    setVersionLineas((v) => v + 1)
    cargar()
  }
  const enCierre = lead.fl_faseactual === Fase.Cierre || lead.fl_faseactual === Fase.Entrega

  const falta = lineas === null ? null : faltantes(lead.fl_faseactual, { lead, numLineas: lineas.length, lineas })
  const tareasAbiertas = (tareas ?? []).filter(tareaAbierta).length

  return (
    <div className="detalle-lead">
      <button type="button" className="btn-link detalle-volver" onClick={() => navigate(-1)}>
        <Icon name="chevronLeft" size={14} /> Volver
      </button>

      <header className="detalle-cabecera">
        <div className="detalle-cabecera-texto">
          <h1>{lead.fl_razonsocial}</h1>
          <p className="detalle-cabecera-meta">
            <span className="detalle-numero">{lead.fl_numero}</span>
            {concesionario && <span>{concesionario.fl_nombre}</span>}
            {ubicacion && <span>{ubicacion.fl_nombre}</span>}
            {veComoVentas && importada && (
              <span>
                <span className="detalle-etiqueta">Importada</span>
              </span>
            )}
            {lead._fl_empresa_value && (
              <button type="button" className="detalle-enlace" onClick={() => navigate(`/empresa/${lead._fl_empresa_value}`)}>
                Ver empresa y sus oportunidades
              </button>
            )}
          </p>
        </div>
        <div className="detalle-fase-actions">
          <FaseBadge fase={lead.fl_faseactual} conPunto />
          {veComoVentas && (
            <button type="button" className="detalle-info" onClick={() => setVerInfo(true)} aria-label="Información del registro" title="Información del registro">
              <Icon name="info" size={18} />
            </button>
          )}
          {esVentas && importada && (
            <button type="button" className="btn-secondary btn-compacto" onClick={() => setEdicionCompleta((v) => !v)}>
              {edicionCompleta ? 'Terminar edición' : 'Editar esta oportunidad'}
            </button>
          )}
          {!soloLectura && lead.fl_faseactual !== Fase.Perdido && (
            <button type="button" className="btn-secondary btn-compacto" onClick={() => setDialogo('fase')}>
              Cambiar fase
            </button>
          )}
        </div>
      </header>

      {verInfo && <InfoRegistro lead={lead} onCerrar={() => setVerInfo(false)} />}

      {sinComercial && effectiveRol === RolApp.Concesionario && (
        <p className="detalle-aviso-lectura">
          <Icon name="info" size={14} />
          <span>
            Esta oportunidad <strong>no tiene comercial</strong>: la ven todos los que llevan su sede o su concesionario.
          </span>
          <button
            type="button"
            className="btn-secondary btn-compacto"
            onClick={async () => {
              if (!usuario) return
              try {
                await asignarmeOportunidad(lead, usuario, sedes)
                cargar()
              } catch (e) {
                window.alert(e instanceof Error ? e.message : 'No se pudo asignar la oportunidad.')
              }
            }}
          >
            Asignármela
          </button>
        </p>
      )}

      {deOtroComercial && (
        <p className="detalle-aviso-lectura">
          <Icon name="info" size={14} /> Esta oportunidad la lleva <strong>{lead.fl_comercialresponsable || 'otro comercial'}</strong>. Puedes consultarla, pero solo
          su comercial puede modificarla.
        </p>
      )}

      {!soloLectura && falta && lead.fl_faseactual !== Fase.Perdido && falta.obligatorios.length + falta.opcionales.length > 0 && (
        <AvisoFase
          fase={lead.fl_faseactual}
          obligatorios={falta.obligatorios}
          opcionales={falta.opcionales}
          total={requisitosHasta(lead.fl_faseactual).length}
          onCompletar={() => setDialogo('completar')}
        />
      )}

      {dialogo && (
        <CambioFaseDialog
          lead={lead}
          soloCompletar={dialogo === 'completar'}
          onCerrar={() => {
            // Los modelos se guardan al añadirlos, aunque se cancele: se recarga para verlos.
            setDialogo(null)
            cargar()
          }}
          onHecho={() => {
            setDialogo(null)
            cargar()
          }}
        />
      )}

      <div className="detalle-grid">
        <div className="detalle-datos">
          <BloqueDatos
            titulo="Empresa y contacto"
            defs={EMPRESA}
            lead={lead}
            soloLectura={soloLectura}
            editables={esVentas ? ['cif'] : undefined}
            onGuardar={guardarDatos}
            despues={
              <>
                <Comercial lead={lead} usuario={usuario} soloLectura={(soloLectura && !esVentas) || (flotas && effectiveRol === RolApp.Concesionario)} todos={veComoVentas} sedeNombre={ubicacion?.fl_nombre} onCambiado={(salgo) => (salgo && !veComoVentas ? navigate('/mis-leads') : cargar())} />
                <Dato label="Area manager EBRO" valor={ubicacion?.fl_areamanager} />
              </>
            }
          />
          {flotas && <BloqueDatos titulo="Canal de venta y contrato" defs={CANAL} lead={lead} soloLectura={soloLectura} onGuardar={guardarDatos} />}
          <BloqueDatos titulo="Situación de la flota" defs={FLOTA} lead={lead} soloLectura={soloLectura} onGuardar={guardarDatos} />
          <BloqueDatos
            titulo="Necesidad y oportunidad"
            defs={NECESIDAD}
            lead={lead}
            soloLectura={soloLectura}
            onGuardar={guardarDatos}
            antes={
              <LineasOportunidad
                leadId={lead.fl_leadid}
                textoAnterior={lead.fl_modelosinteres}
                soloLectura={soloLectura}
                version={versionLineas}
                conTipoVehiculo={flotas}
                onLineas={(l, m) => {
                  setLineas(l)
                  if (m.length) setModelos(m)
                }}
              />
            }
          />
          <OfertaLead
            lead={lead}
            lineas={lineas}
            modelos={modelos}
            editaConcesionario={editaDescuentoConcesionario}
            editaVentas={editaDescuentoVentas}
            onGuardar={guardarDatos}
            onGuardarLineas={guardarLineas}
            otraEmpresa={veComoVentas ? otraEmpresa : null}
            otroConcesionarioNombre={otroConcesionarioNombre}
          />
          {flotas && <OfertaVersiones versiones={versionesOferta} adjuntos={adjuntos} soloLectura={soloLectura} onSubir={subirVersionOferta} />}
          <BloqueDatos
            titulo="Seguimiento"
            defs={[
              ...SEGUIMIENTO,
              ...(lead.fl_faseactual === Fase.Perdido ? [{ clave: 'motivoPerdida', label: 'Motivo de la pérdida', tipo: 'textoLargo', ancho: true } as DefDato] : []),
            ]}
            lead={lead}
            soloLectura={soloLectura}
            onGuardar={guardarDatos}
            antes={
              <dl className="datos-grid datos-grid-fijo">
                <Dato label="Fecha de primer contacto" valor={fechaLarga(lead.fl_fechaprimercontacto)} />
                <Dato label="Fase actual" valor={<FaseBadge fase={lead.fl_faseactual} size="sm" conPunto />} />
              </dl>
            }
          />
          {enCierre && (
            <CierreOperacion lineas={lineas} modelos={modelos} editaConcesionario={editaDescuentoConcesionario} editaVentas={editaDescuentoVentas} onGuardarLineas={guardarLineas} />
          )}
        </div>

        <div className="detalle-actividad">
          <section className="panel-actividad">
            <header className="panel-actividad-cabecera">
              <h2>Historial y tareas</h2>
              {tareas !== null && tareasAbiertas > 0 && <span className="panel-actividad-nota">{tareasAbiertas} abiertas</span>}
              {!soloLectura && tareas !== null && !creandoTarea && (
                <button type="button" className="btn-mini panel-actividad-accion" onClick={() => setCreandoTarea(true)}>
                  <Icon name="add" size={14} /> Nueva tarea
                </button>
              )}
            </header>
            {creandoTarea && (
              <NuevaTareaForm
                onCancelar={() => setCreandoTarea(false)}
                onGuardar={async ({ adjuntos: archivos, ...input }) => {
                  const tareaId = await crearTarea(lead.fl_leadid, input)
                  if (archivos?.length) await subirAdjuntos({ tipo: 'tarea', id: tareaId }, archivos, lead.fl_leadid)
                  setCreandoTarea(false)
                  await cargarActividad(lead.fl_leadid)
                }}
              />
            )}
            {tareas === null && <p className="flow-meta">Las tareas aún no están activadas en la base de datos.</p>}
            <HistorialTareas
              historico={historico}
              tareas={tareas ?? []}
              notasPorTarea={notasPorTarea}
              adjuntos={adjuntos}
              usuarioId={usuario?.fl_usuarioappid}
              soloLectura={soloLectura}
              onCambiarEstado={async (t: Tarea, estado: EstadoTarea) => {
                await cambiarEstadoTarea(t.fl_tareaid, estado)
                setTareas((ts) => (ts ?? []).map((x) => (x.fl_tareaid === t.fl_tareaid ? { ...x, fl_estado: estado } : x)))
              }}
              onGuardarNota={(t, texto, archivos) => guardarNota(texto, archivos, t.fl_tareaid)}
              onBorrarNota={eliminarNota}
              onAdjuntoBorrado={quitarAdjunto}
            />
          </section>

          <section className="panel-actividad">
            <header className="panel-actividad-cabecera">
              <h2>Notas</h2>
              {notasGenerales.length > 0 && <span className="panel-actividad-nota">{notasGenerales.length}</span>}
            </header>
            <NotasLead
              notas={notas === null ? null : notasGenerales}
              adjuntos={adjuntos}
              usuarioId={usuario?.fl_usuarioappid}
              soloLectura={soloLectura}
              onGuardar={(texto, archivos) => guardarNota(texto, archivos)}
              onBorrar={eliminarNota}
              onAdjuntoBorrado={quitarAdjunto}
            />
          </section>
        </div>
      </div>
    </div>
  )
}

/**
 * Comercial responsable. Un concesionario elige entre quienes llevan la sede de la oportunidad.
 * El equipo de ventas, entre todos los comerciales del concesionario, con buscador: si el elegido
 * no lleva esa sede, la oportunidad pasa a una de las suyas.
 */
function Comercial({
  lead,
  usuario,
  soloLectura,
  todos,
  sedeNombre,
  onCambiado,
}: {
  lead: Lead
  usuario: UsuarioApp | null
  soloLectura: boolean
  /** Equipo de ventas y administración: todos los comerciales del concesionario. */
  todos: boolean
  sedeNombre?: string
  onCambiado: (dejoDeVerla: boolean) => void
}) {
  const [opciones, setOpciones] = useState<ComercialConSedes[] | null>(null)
  const [elegido, setElegido] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const abrir = async () => {
    setError(null)
    setBusqueda('')
    try {
      const lista: ComercialConSedes[] = todos
        ? await fetchComercialesDeConcesionario(lead._fl_concesionario_value)
        : (await fetchComercialesDeSede(lead._fl_ubicacion_value, lead._fl_concesionario_value)).map((u) => ({ usuario: u, entero: false, sedes: [] }))
      setOpciones(lista)
      setElegido(lead._fl_comercial_value ?? (todos ? '' : (lista[0]?.usuario.fl_usuarioappid ?? '')))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los comerciales.')
    }
  }
  const guardar = async () => {
    const o = opciones?.find((x) => x.usuario.fl_usuarioappid === elegido)
    if (!o || elegido === lead._fl_comercial_value) {
      setOpciones(null)
      return
    }
    const c = o.usuario
    // Ventas puede elegir a alguien de otra sede del concesionario: la oportunidad se va con él.
    const nuevaSede = todos && !o.sedes.some((s) => s.fl_ubicacionid === lead._fl_ubicacion_value) ? o.sedes[0] : undefined
    if (nuevaSede && !window.confirm(`${c.fl_nombre} no lleva ${sedeNombre ?? 'la sede de esta oportunidad'}. La oportunidad pasará a ${nuevaSede.fl_nombre}. ¿Continuar?`)) return
    // Solo se cede de verdad si la oportunidad es de una persona y no del equipo de su sede.
    const cedo = !todos && !!c._fl_systemuserid_value && c.fl_usuarioappid !== usuario?.fl_usuarioappid && !(await esDeEquipoDeSede(lead.fl_leadid))
    if (cedo && !window.confirm(`La oportunidad pasará a ${c.fl_nombre}, con sus tareas y notas. Si no eres administrador, dejarás de verla. ¿Continuar?`)) return
    setGuardando(true)
    try {
      const { reasignada } = await cambiarComercial(lead, c, nuevaSede, sedeNombre)
      setOpciones(null)
      onCambiado(reasignada && c.fl_usuarioappid !== usuario?.fl_usuarioappid)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cambiar el comercial.')
    } finally {
      setGuardando(false)
    }
  }

  const visibles = (opciones ?? []).filter((o) => {
    if (!busqueda.trim()) return true
    const t = normalizarTexto(`${o.usuario.fl_nombre} ${o.usuario.fl_correo} ${o.sedes.map((s) => s.fl_nombre).join(' ')}`)
    return normalizarTexto(busqueda).split(/\s+/).every((p) => t.includes(p))
  })

  return (
    <div className={`dato${opciones && todos ? ' is-ancho' : ''}`}>
      <dt>Comercial</dt>
      {opciones && todos ? (
        <dd className="comercial-selector">
          <input
            type="search"
            placeholder="Buscar por nombre, correo o sede…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            disabled={guardando}
            autoFocus
          />
          <div className="comercial-lista" role="listbox">
            {visibles.map((o) => (
              <button
                key={o.usuario.fl_usuarioappid}
                type="button"
                role="option"
                aria-selected={elegido === o.usuario.fl_usuarioappid}
                className={`comercial-opcion${elegido === o.usuario.fl_usuarioappid ? ' is-elegido' : ''}`}
                onClick={() => setElegido(o.usuario.fl_usuarioappid)}
                disabled={guardando}
              >
                <strong>{o.usuario.fl_nombre}</strong>
                <span>{o.entero ? 'Todo el concesionario' : o.sedes.map((s) => s.fl_nombre).join(', ')}</span>
              </button>
            ))}
            {visibles.length === 0 && <p className="flow-meta">{opciones.length ? 'Ningún comercial con ese texto.' : 'Este concesionario no tiene comerciales activos.'}</p>}
          </div>
          <div className="comercial-acciones">
            <span className="flow-meta">
              {visibles.length} de {opciones.length} comerciales del concesionario
            </span>
            <button type="button" className="btn-link" onClick={() => setOpciones(null)} disabled={guardando}>
              Cancelar
            </button>
            <button type="button" className="btn-primary btn-sm" onClick={guardar} disabled={guardando || !elegido || elegido === lead._fl_comercial_value}>
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </dd>
      ) : opciones ? (
        <dd className="dato-edicion">
          <select value={elegido} onChange={(e) => setElegido(e.target.value)} disabled={guardando}>
            {opciones.map((o) => (
              <option key={o.usuario.fl_usuarioappid} value={o.usuario.fl_usuarioappid}>
                {o.usuario.fl_nombre}
              </option>
            ))}
          </select>
          <button type="button" className="btn-link" onClick={() => setOpciones(null)} disabled={guardando}>
            Cancelar
          </button>
          <button type="button" className="btn-link" onClick={guardar} disabled={guardando}>
            {guardando ? 'Guardando…' : 'Guardar'}
          </button>
        </dd>
      ) : (
        <dd className={lead.fl_comercialresponsable ? undefined : 'is-vacio'}>
          {lead.fl_comercialresponsable || 'Sin comercial'}
          {!soloLectura && (
            <button type="button" className="dato-cambiar" onClick={abrir}>
              Cambiar
            </button>
          )}
        </dd>
      )}
      {error && <p className="wizard-error">{error}</p>}
    </div>
  )
}
