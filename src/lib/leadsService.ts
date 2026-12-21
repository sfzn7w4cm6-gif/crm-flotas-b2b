import { createRecord, getRecord, listRecords, Tables, updateRecord } from './dataverseClient'
import {
  actualizarEmpresa,
  buscarEmpresaPorCif,
  fetchEmpresa,
  fetchEmpresasPorIds,
  marcarOportunidadAbierta,
  normalizarCif,
  numeroOportunidadAbierta,
  type ActualizarEmpresaInput,
} from './empresasService'
import { esSinConcesionario, registrarSinConcesionario } from './descuento'
import { crearDeLead, equipoDeLead, olvidarEquipoDeLead, propietarioEquipo } from './propietario'
import { ETIQUETA_CAMPO, registrarCambios, registrarHecho, valorLegible } from './cambiosService'
import { EstadoEmpresa, Fase, FaseLabel } from './types'
import type { CanalVenta } from './types'
import type { Empresa, FaseHistorico, Lead, Ubicacion, UsuarioApp } from './types'

/** Una oportunidad está abierta mientras no ha llegado a Cierre ni se ha perdido. Solo puede haber una por empresa. */
export function esFaseAbierta(fase: Fase): boolean {
  return fase !== Fase.Perdido && fase <= Fase.Negociacion
}

/** La empresa ya tiene una oportunidad en curso: no se crea otra, se continúa esa. */
export class OportunidadDuplicadaError extends Error {
  leadId: string
  numero?: string
  constructor(empresa: Empresa) {
    const numero = numeroOportunidadAbierta(empresa)
    super(
      `${empresa.fl_razonsocial} ya tiene una oportunidad en curso${numero ? ` (${numero})` : ''}. ` +
        'Continúa esa oportunidad en lugar de crear otra.',
    )
    this.leadId = empresa._fl_oportunidadabierta_value ?? ''
    this.numero = numero
  }
}

export interface NuevaOportunidadInput {
  razonSocial: string
  cif: string
  nombreResponsable: string
  telefonoCorporativo: string
  emailCorporativo: string
  /** Comercial que llevará la oportunidad: el usuario conectado u otro que lleve la misma sede. */
  comercial: UsuarioApp
  /** Solo Equipo Flotas. */
  canalVenta?: CanalVenta
  buyback?: boolean
}

/**
 * Da de alta una oportunidad en fase Prospección. Si la empresa (por CIF) ya existe en el
 * concesionario se reutiliza y se actualizan sus contactos; si no, se crea. Si el comercial
 * elegido es otro, la oportunidad pasa a ser suya (y con ella su histórico, por cascada).
 */
export async function crearOportunidad(
  input: NuevaOportunidadInput,
  usuario: UsuarioApp,
  sede: Ubicacion,
  /** Equipo del concesionario de la sede: dueño de las empresas nuevas. */
  equipoId?: string,
): Promise<{ leadId: string; numero: string; asignadaA?: string }> {
  const concesionarioId = sede._fl_concesionario_value
  const cif = normalizarCif(input.cif)

  // Equipo Flotas: cada comercial tiene sus empresas (no ve las de los demás) y puede tener
  // varias oportunidades en curso con la misma.
  await asegurarSinConcesionario()
  const flotas = esSinConcesionario(concesionarioId)
  const cuentaComercial = input.comercial._fl_systemuserid_value
  const paraOtro = input.comercial.fl_usuarioappid !== usuario.fl_usuarioappid
  // Sin cuenta vinculada no se le puede pasar ni la oportunidad ni la empresa: no la vería.
  if (flotas && paraOtro && !cuentaComercial) {
    throw new Error(`${input.comercial.fl_nombre} todavía no tiene cuenta en la aplicación: no se le puede asignar una oportunidad de Equipo Flotas.`)
  }

  // Se vuelve a buscar justo antes de crear, por si un compañero la ha dado de alta mientras tanto.
  const existente = await buscarEmpresaPorCif(concesionarioId, cif, flotas ? (cuentaComercial ?? usuario._fl_systemuserid_value) : undefined)
  if (!flotas && existente?._fl_oportunidadabierta_value) throw new OportunidadDuplicadaError(existente)

  let empresaId: string
  if (existente) {
    empresaId = existente.fl_empresaid
    // Un contacto que se deja vacío (en Equipo Flotas son opcionales) no borra el que ya había.
    await actualizarEmpresa(empresaId, {
      razonSocial: input.razonSocial,
      nombreResponsable: input.nombreResponsable,
      telefonoCorporativo: input.telefonoCorporativo || undefined,
      emailCorporativo: input.emailCorporativo || undefined,
    })
  } else {
    const empresa = {
      fl_razonsocial: input.razonSocial,
      fl_cif: cif,
      fl_nombreresponsable: input.nombreResponsable,
      fl_telefonocorporativo: input.telefonoCorporativo,
      fl_emailcorporativo: input.emailCorporativo,
      fl_estado: EstadoEmpresa.ClientePotencial,
      'fl_concesionario@odata.bind': `/${Tables.Concesionario}(${concesionarioId})`,
    }
    // La empresa es del equipo del concesionario, para que la vean todos sus comerciales y
    // ninguno de otro concesionario. Si no se puede, queda a nombre de quien la da de alta.
    // (Equipo Flotas nunca: cada comercial tiene sus empresas.)
    empresaId = equipoId && !flotas
      ? await createRecord(Tables.Empresa, { ...empresa, 'ownerid@odata.bind': `/teams(${equipoId})` }).catch(() =>
          createRecord(Tables.Empresa, empresa),
        )
      : await createRecord(Tables.Empresa, empresa)
    // Equipo Flotas, alta a nombre de otro: la empresa es de quien va a llevarla.
    if (flotas && cuentaComercial && paraOtro) {
      try {
        await updateRecord(Tables.Empresa, empresaId, { 'ownerid@odata.bind': `/systemusers(${cuentaComercial})` })
      } catch {
        throw new Error(`No se ha podido asignar la empresa a ${input.comercial.fl_nombre}. La oportunidad no se ha creado; inténtelo de nuevo.`)
      }
    }
  }

  const hoy = new Date().toISOString().slice(0, 10)
  const nuevoLead = {
    // Razón social y CIF se copian en el lead porque las listas filtran y ordenan por ellos.
    fl_razonsocial: input.razonSocial,
    fl_cif: cif,
    fl_nombreresponsable: input.nombreResponsable,
    fl_telefonocorporativo: input.telefonoCorporativo,
    fl_emailcorporativo: input.emailCorporativo,
    fl_fechaprimercontacto: hoy,
    fl_faseactual: Fase.Prospeccion,
    fl_ultimaaccionrealizada: 'Alta de la oportunidad',
    fl_comercialresponsable: input.comercial.fl_nombre,
    ...(input.canalVenta !== undefined ? { fl_canalventa: input.canalVenta } : {}),
    ...(input.buyback !== undefined ? { fl_buyback: input.buyback } : {}),
    'fl_empresa@odata.bind': `/${Tables.Empresa}(${empresaId})`,
    'fl_comercial@odata.bind': `/${Tables.UsuarioApp}(${input.comercial.fl_usuarioappid})`,
    'fl_ubicacion@odata.bind': `/${Tables.Ubicacion}(${sede.fl_ubicacionid})`,
    'fl_concesionario@odata.bind': `/${Tables.Concesionario}(${concesionarioId})`,
    'fl_creadopor@odata.bind': `/${Tables.UsuarioApp}(${usuario.fl_usuarioappid})`,
  }
  // La oportunidad es del equipo de la sede: la ven todos los que llevan esa sede o el
  // concesionario entero. Sin equipo ("Sin concesionario"), es de su comercial.
  const equipoSede = sede._fl_equipo_value
  let deEquipo = false
  let leadId: string
  if (equipoSede) {
    try {
      leadId = await createRecord(Tables.Lead, { ...nuevoLead, ...propietarioEquipo(equipoSede) })
      deEquipo = true
    } catch {
      leadId = await createRecord(Tables.Lead, nuevoLead)
    }
  } else {
    leadId = await createRecord(Tables.Lead, nuevoLead)
  }
  const lead = await getRecord<Pick<Lead, 'fl_numero'>>(Tables.Lead, leadId, 'fl_numero')

  await crearDeLead(Tables.FaseHistorico, leadId, {
    fl_titulo: `${lead?.fl_numero ?? leadId} — Prospección`,
    fl_fase: Fase.Prospeccion,
    fl_fechainicio: new Date().toISOString(),
    fl_esactual: true,
    'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
  })
  await marcarOportunidadAbierta(empresaId, leadId)
  await registrarHecho(leadId, 'Alta de la oportunidad', `Comercial: ${input.comercial.fl_nombre}`)

  // Solo si no es de un equipo de sede: pasa a ser de su comercial y quien la creó deja de verla
  // (seguridad Basic). Si el comercial no tiene usuario vinculado, queda a nombre de quien la crea.
  let asignadaA: string | undefined
  const systemUserId = input.comercial._fl_systemuserid_value
  if (!deEquipo && input.comercial.fl_usuarioappid !== usuario.fl_usuarioappid && systemUserId) {
    await updateRecord(Tables.Lead, leadId, { 'ownerid@odata.bind': `/systemusers(${systemUserId})` })
    olvidarEquipoDeLead(leadId)
    asignadaA = input.comercial.fl_nombre
  }

  return { leadId, numero: lead?.fl_numero ?? '', asignadaA }
}

/** Cambia la fase de un lead, cerrando el historico abierto y abriendo uno nuevo. */
export async function cambiarFaseLead(
  leadId: string,
  numero: string,
  nuevaFase: Fase,
  motivoPerdida?: string,
  empresaId?: string,
): Promise<void> {
  const abiertos = await listRecords<FaseHistorico>(Tables.FaseHistorico, {
    filter: `_fl_lead_value eq ${leadId} and fl_esactual eq true`,
    top: 1,
  })
  const ahora = new Date()

  if (abiertos.length > 0) {
    const abierto = abiertos[0]
    const inicio = new Date(abierto.fl_fechainicio)
    const dias = Math.max(0, Math.round((ahora.getTime() - inicio.getTime()) / (1000 * 60 * 60 * 24)))
    await updateRecord(Tables.FaseHistorico, abierto.fl_fasehistoricoid, {
      fl_fechafin: ahora.toISOString(),
      fl_esactual: false,
      fl_diasenfase: dias,
    })
  }

  await crearDeLead(Tables.FaseHistorico, leadId, {
    fl_titulo: `${numero} — ${FASE_TITULOS[nuevaFase]}`,
    fl_fase: nuevaFase,
    fl_fechainicio: ahora.toISOString(),
    fl_esactual: true,
    'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
  })

  const updateFields: Record<string, unknown> = { fl_faseactual: nuevaFase }
  if (nuevaFase === Fase.Perdido) {
    updateFields.fl_motivoperdida = motivoPerdida ?? ''
  }
  await updateRecord(Tables.Lead, leadId, updateFields)
  await registrarCambios(leadId, [
    { etiqueta: 'Fase', campo: 'fl_faseactual', antes: abiertos[0] ? FaseLabel[abiertos[0].fl_fase] : '', despues: FaseLabel[nuevaFase] },
    ...(nuevaFase === Fase.Perdido ? [{ etiqueta: 'Motivo de la pérdida', campo: 'fl_motivoperdida', antes: '', despues: motivoPerdida ?? '' }] : []),
  ])
  if (empresaId) await sincronizarEmpresaConFase(empresaId, leadId, nuevaFase)
}

/** Mantiene en la empresa cuál es su oportunidad en curso y si ya es cliente. */
async function sincronizarEmpresaConFase(empresaId: string, leadId: string, fase: Fase): Promise<void> {
  // Si no se puede leer la empresa, la fase ya está guardada: no se da el cambio por fallido.
  const empresa = await fetchEmpresa(empresaId).catch(() => null)
  if (!empresa) return
  const abierta = empresa._fl_oportunidadabierta_value
  if (esFaseAbierta(fase)) {
    if (!abierta) await marcarOportunidadAbierta(empresaId, leadId)
  } else if (abierta === leadId) {
    await marcarOportunidadAbierta(empresaId, null)
  }
  if ((fase === Fase.Cierre || fase === Fase.Entrega) && empresa.fl_estado !== EstadoEmpresa.Cliente) {
    await actualizarEmpresa(empresaId, { estado: EstadoEmpresa.Cliente })
  }
}

const FASE_TITULOS: Record<Fase, string> = {
  [Fase.Prospeccion]: 'Prospección',
  [Fase.PrimerContacto]: 'Primer Contacto',
  [Fase.Cualificacion]: 'Cualificación',
  [Fase.Propuesta]: 'Propuesta',
  [Fase.Negociacion]: 'Negociación',
  [Fase.Cierre]: 'Cierre',
  [Fase.Entrega]: 'Entrega',
  [Fase.Perdido]: 'Perdido',
}

const LEAD_SELECT =
  'fl_leadid,fl_numero,fl_razonsocial,fl_cif,fl_nombreresponsable,fl_telefonocorporativo,fl_emailcorporativo,' +
  'fl_numvehiculosactuales,fl_marcasactuales,fl_actividadeconomica,fl_modofinanciacionactual,fl_vencimientocontratosactuales,' +
  'fl_modelosinteres,fl_numvehiculosrenovarampliar,fl_plazoestimadodecision,fl_competidoresdetectados,' +
  'fl_requisitos,fl_fechaprimercontacto,fl_faseactual,fl_ofertacondiciones,fl_descuentoconcesionario,fl_descuentoventas,fl_fechacondiciones,fl_condicionesrevisadas,fl_ultimaaccionrealizada,fl_proximaaccion,' +
  'fl_fechaproximaaccion,fl_comercialresponsable,fl_observaciones,fl_motivoperdida,fl_canalventa,fl_buyback,createdon,modifiedon,' +
  '_fl_ubicacion_value,_fl_concesionario_value,_fl_creadopor_value,_ownerid_value,_fl_empresa_value,_fl_comercial_value,' +
  '_fl_importacion_value,_modifiedby_value'

/** Leads del concesionario conectado (la seguridad de fila ya restringe el resultado a los suyos). */
export async function fetchMisLeads(): Promise<Lead[]> {
  return conDatosDeEmpresa(await listRecords<Lead>(Tables.Lead, { select: LEAD_SELECT, orderby: 'createdon desc' }))
}

/** Oportunidades de una empresa que el usuario puede ver, de la más reciente a la más antigua. */
export async function fetchOportunidadesDeEmpresa(empresaId: string): Promise<Lead[]> {
  return conDatosDeEmpresa(
    await listRecords<Lead>(Tables.Lead, {
      select: LEAD_SELECT,
      filter: `_fl_empresa_value eq ${empresaId}`,
      orderby: 'createdon desc',
    }),
  )
}

/**
 * Los datos de empresa y contactos (secciones 1 y 2) se guardan en fl_empresa. Se copian sobre cada lead
 * al leerlo para que listas, KPIs y exportaciones sigan usando los mismos campos de siempre.
 */
async function conDatosDeEmpresa(leads: Lead[]): Promise<Lead[]> {
  const [empresas] = await Promise.all([fetchEmpresasPorIds(leads.map((l) => l._fl_empresa_value ?? '')), asegurarSinConcesionario()])
  return leads.map((l) => {
    const e = l._fl_empresa_value ? empresas.get(l._fl_empresa_value) : undefined
    if (!e) return l
    return {
      ...l,
      fl_razonsocial: e.fl_razonsocial,
      fl_cif: e.fl_cif,
      fl_nombreresponsable: e.fl_nombreresponsable ?? '',
      fl_telefonocorporativo: e.fl_telefonocorporativo ?? '',
      fl_emailcorporativo: e.fl_emailcorporativo ?? '',
    }
  })
}

// Se busca una sola vez por sesión: el id de "Sin concesionario" cambia entre entornos.
let sinConcesionarioCargado: Promise<void> | null = null
export function asegurarSinConcesionario(): Promise<void> {
  sinConcesionarioCargado ??= listRecords<{ fl_concesionarioid: string }>(Tables.Concesionario, {
    select: 'fl_concesionarioid',
    // Desde el script 37 se llama "Equipo Flotas"; el nombre antiguo sigue valiendo.
    filter: "fl_nombre eq 'Equipo Flotas' or fl_nombre eq 'Sin concesionario'",
  })
    .then((c) => registrarSinConcesionario(c.map((x) => x.fl_concesionarioid)))
    .catch(() => {
      sinConcesionarioCargado = null
    })
  return sinConcesionarioCargado
}

export interface FiltrosLeads {
  concesionarioId?: string
  ubicacionId?: string
  fase?: Fase
  texto?: string
}

/** Todos los leads de la red (equipo de ventas), con filtros opcionales. */
export async function fetchTodosLosLeads(filtros: FiltrosLeads = {}): Promise<Lead[]> {
  const partes: string[] = []
  if (filtros.concesionarioId) partes.push(`_fl_concesionario_value eq ${filtros.concesionarioId}`)
  if (filtros.ubicacionId) partes.push(`_fl_ubicacion_value eq ${filtros.ubicacionId}`)
  if (filtros.fase !== undefined) partes.push(`fl_faseactual eq ${filtros.fase}`)
  if (filtros.texto) partes.push(`contains(fl_razonsocial, '${filtros.texto.replace(/'/g, "''")}')`)
  return conDatosDeEmpresa(
    await listRecords<Lead>(Tables.Lead, {
      select: LEAD_SELECT,
      filter: partes.length ? partes.join(' and ') : undefined,
      orderby: 'createdon desc',
    }),
  )
}

export async function fetchLead(leadId: string): Promise<Lead | null> {
  const lead = await getRecord<Lead>(Tables.Lead, leadId, LEAD_SELECT)
  return lead ? (await conDatosDeEmpresa([lead]))[0] : null
}

export async function fetchHistoricoDeFase(leadId: string): Promise<FaseHistorico[]> {
  return listRecords<FaseHistorico>(Tables.FaseHistorico, {
    filter: `_fl_lead_value eq ${leadId}`,
    orderby: 'fl_fechainicio asc',
  })
}

export interface ActualizarLeadInput {
  razonSocial?: string
  cif?: string
  nombreResponsable?: string
  telefonoCorporativo?: string
  emailCorporativo?: string
  numVehiculosActuales?: number
  marcasActuales?: string
  actividadEconomica?: string
  modoFinanciacionActual?: number
  vencimientoContratosActuales?: string
  modelosInteres?: string
  numVehiculosRenovarAmpliar?: number
  plazoEstimadoDecision?: number
  competidoresDetectados?: string
  requisitos?: string
  ultimaAccionRealizada?: string
  proximaAccion?: string
  fechaProximaAccion?: string
  observaciones?: string
  ofertaCondiciones?: string
  descuentoConcesionario?: number | null
  descuentoVentas?: number | null
  motivoPerdida?: string
  /** Solo Equipo Flotas. */
  canalVenta?: number | null
  buyback?: boolean | null
}

const CAMPO_MAP: Record<keyof ActualizarLeadInput, string> = {
  razonSocial: 'fl_razonsocial',
  cif: 'fl_cif',
  nombreResponsable: 'fl_nombreresponsable',
  telefonoCorporativo: 'fl_telefonocorporativo',
  emailCorporativo: 'fl_emailcorporativo',
  numVehiculosActuales: 'fl_numvehiculosactuales',
  marcasActuales: 'fl_marcasactuales',
  actividadEconomica: 'fl_actividadeconomica',
  modoFinanciacionActual: 'fl_modofinanciacionactual',
  vencimientoContratosActuales: 'fl_vencimientocontratosactuales',
  modelosInteres: 'fl_modelosinteres',
  numVehiculosRenovarAmpliar: 'fl_numvehiculosrenovarampliar',
  plazoEstimadoDecision: 'fl_plazoestimadodecision',
  competidoresDetectados: 'fl_competidoresdetectados',
  requisitos: 'fl_requisitos',
  ultimaAccionRealizada: 'fl_ultimaaccionrealizada',
  proximaAccion: 'fl_proximaaccion',
  fechaProximaAccion: 'fl_fechaproximaaccion',
  observaciones: 'fl_observaciones',
  ofertaCondiciones: 'fl_ofertacondiciones',
  descuentoConcesionario: 'fl_descuentoconcesionario',
  descuentoVentas: 'fl_descuentoventas',
  motivoPerdida: 'fl_motivoperdida',
  canalVenta: 'fl_canalventa',
  buyback: 'fl_buyback',
}

// Campos que pertenecen a la empresa (sección 2, contactos). Desde la sección 3 todo es de la oportunidad.
const CAMPOS_EMPRESA = new Set<keyof ActualizarLeadInput>(['nombreResponsable', 'telefonoCorporativo', 'emailCorporativo'])
// Razón social y CIF son de la empresa, pero el lead guarda una copia porque las listas filtran por ellos.
const CAMPOS_EMPRESA_Y_LEAD = new Set<keyof ActualizarLeadInput>(['razonSocial', 'cif'])

/** Guarda la edición del detalle: los datos de empresa en su empresa (si la tiene) y el resto en el lead. */
/** Con 'anterior' (la oportunidad antes de guardar) se apunta cada cambio en el historial. */
export async function actualizarLead(leadId: string, input: ActualizarLeadInput, empresaId?: string, anterior?: Lead): Promise<void> {
  const fields: Record<string, unknown> = {}
  const empresa: Record<string, unknown> = {}
  const historial: { etiqueta: string; campo: string; antes: string; despues: string }[] = []
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    const k = key as keyof ActualizarLeadInput
    const v = k === 'cif' ? normalizarCif(String(value)) : value
    if (anterior && CAMPO_MAP[k]) {
      const col = CAMPO_MAP[k]
      historial.push({
        etiqueta: ETIQUETA_CAMPO[col] ?? col,
        campo: col,
        antes: valorLegible(col, (anterior as unknown as Record<string, unknown>)[col]),
        despues: valorLegible(col, v),
      })
    }
    if (empresaId && (CAMPOS_EMPRESA.has(k) || CAMPOS_EMPRESA_Y_LEAD.has(k))) empresa[k] = v
    if (!empresaId || !CAMPOS_EMPRESA.has(k)) fields[CAMPO_MAP[k]] = v
  }
  // Si cambia el descuento del concesionario, el de ventas se borra para que ventas lo revise
  // (salvo que se guarden los dos a la vez, como hace el administrador).
  if (input.descuentoConcesionario !== undefined && input.descuentoVentas === undefined) fields.fl_descuentoventas = null
  // Condiciones nuevas: quedan pendientes de revisar por ventas (aviso en la campanita).
  if (input.ofertaCondiciones !== undefined) {
    fields.fl_fechacondiciones = input.ofertaCondiciones ? new Date().toISOString() : null
    fields.fl_condicionesrevisadas = !input.ofertaCondiciones
  }
  if (empresaId) await actualizarEmpresa(empresaId, empresa as ActualizarEmpresaInput)
  if (Object.keys(fields).length > 0) await updateRecord(Tables.Lead, leadId, fields)
  await registrarCambios(leadId, historial)
}

/** Ventas ha abierto la oportunidad: las condiciones dejan de estar pendientes de revisar. */
export async function marcarCondicionesRevisadas(leadId: string): Promise<void> {
  await updateRecord(Tables.Lead, leadId, { fl_condicionesrevisadas: true })
}

/** Condiciones puestas por el concesionario que ventas aún no ha visto. */
export function condicionesPorRevisar(l: Lead): boolean {
  return !!l.fl_ofertacondiciones && !!l.fl_fechacondiciones && l.fl_condicionesrevisadas === false && !esSinConcesionario(l._fl_concesionario_value)
}

/** Otra empresa del mismo concesionario con ese CIF, si la hay (el CIF identifica a la empresa). */
export async function cifEnOtraEmpresa(concesionarioId: string, cif: string, empresaId?: string): Promise<Empresa | null> {
  // Equipo Flotas: cada comercial tiene sus empresas, así que solo choca con las del mismo comercial.
  await asegurarSinConcesionario()
  let propietario: string | undefined
  if (esSinConcesionario(concesionarioId) && empresaId) {
    propietario = (await getRecord<{ _ownerid_value?: string }>(Tables.Empresa, empresaId, '_ownerid_value').catch(() => null))?._ownerid_value
  }
  const otra = await buscarEmpresaPorCif(concesionarioId, cif, propietario)
  return otra && otra.fl_empresaid !== empresaId ? otra : null
}

/** Si la oportunidad es del equipo de su sede, cambiar de comercial no cambia quién la ve. */
export function esDeEquipoDeSede(leadId: string): Promise<boolean> {
  return equipoDeLead(leadId).then((e) => !!e)
}

/** Solo su comercial la modifica; los compañeros de sede la consultan. Sin comercial, quien la ve. */
export function esSuOportunidad(lead: Lead, usuario: UsuarioApp | null): boolean {
  return !lead._fl_comercial_value || lead._fl_comercial_value === usuario?.fl_usuarioappid
}

/**
 * Cambia el comercial de la oportunidad. Si es del equipo de su sede, solo cambia quién la lleva
 * (y quién puede modificarla). Si es de una persona ("Sin concesionario") y el nuevo comercial
 * tiene usuario vinculado, pasa a ser suya con su histórico, tareas, notas y adjuntos, y quien la
 * cede deja de verla.
 */
export async function cambiarComercial(
  lead: Lead,
  comercial: UsuarioApp,
  /** Si el nuevo comercial no lleva la sede de la oportunidad, la sede suya a la que pasa (solo ventas). */
  nuevaSede?: Ubicacion,
  sedeAnterior?: string,
): Promise<{ reasignada: boolean }> {
  await asegurarSinConcesionario()
  const flotas = esSinConcesionario(lead._fl_concesionario_value)
  if (flotas && !comercial._fl_systemuserid_value) {
    throw new Error(`${comercial.fl_nombre} todavía no tiene cuenta en la aplicación: no se le puede asignar una oportunidad de Equipo Flotas.`)
  }
  await updateRecord(Tables.Lead, lead.fl_leadid, {
    fl_comercialresponsable: comercial.fl_nombre,
    'fl_comercial@odata.bind': `/${Tables.UsuarioApp}(${comercial.fl_usuarioappid})`,
    ...(nuevaSede ? { 'fl_ubicacion@odata.bind': `/${Tables.Ubicacion}(${nuevaSede.fl_ubicacionid})` } : {}),
  })
  await registrarCambios(lead.fl_leadid, [
    { etiqueta: 'Comercial', campo: 'fl_comercial', antes: lead.fl_comercialresponsable, despues: comercial.fl_nombre },
    ...(nuevaSede ? [{ etiqueta: 'Sede', campo: 'fl_ubicacion', antes: sedeAnterior ?? '', despues: nuevaSede.fl_nombre }] : []),
  ])
  // Con comercial, la oportunidad es del equipo de su sede (las que entraron sin comercial son del
  // equipo del concesionario hasta que alguien se las queda).
  const equipoSede = nuevaSede
    ? nuevaSede._fl_equipo_value
    : (await getRecord<{ _fl_equipo_value?: string }>(Tables.Ubicacion, lead._fl_ubicacion_value, '_fl_equipo_value'))?._fl_equipo_value
  if (equipoSede) {
    if (lead._ownerid_value !== equipoSede) {
      await updateRecord(Tables.Lead, lead.fl_leadid, propietarioEquipo(equipoSede)).catch(() => undefined)
      olvidarEquipoDeLead(lead.fl_leadid)
    }
    return { reasignada: false }
  }
  if (await equipoDeLead(lead.fl_leadid)) return { reasignada: false }
  const systemUserId = comercial._fl_systemuserid_value
  if (!systemUserId || systemUserId === lead._ownerid_value) return { reasignada: false }
  await updateRecord(Tables.Lead, lead.fl_leadid, { 'ownerid@odata.bind': `/systemusers(${systemUserId})` })
  olvidarEquipoDeLead(lead.fl_leadid)
  if (flotas) {
    try {
      await pasarEmpresaDeFlotas(lead, systemUserId)
    } catch {
      throw new Error(`El comercial se ha cambiado, pero la empresa no se ha podido pasar a ${comercial.fl_nombre}. Avise al administrador.`)
    }
  }
  return { reasignada: true }
}

/**
 * Equipo Flotas: la empresa es de su comercial, así que al cambiar el comercial de una oportunidad
 * hay que darle también la empresa; si no, no podría leerla. Si el nuevo comercial ya tiene esa
 * empresa (mismo CIF), la oportunidad pasa a colgar de la suya; si la empresa solo tenía esta
 * oportunidad, cambia de dueño; y si tiene más, el nuevo comercial recibe una copia.
 */
async function pasarEmpresaDeFlotas(lead: Lead, systemUserId: string): Promise<void> {
  const empresaId = lead._fl_empresa_value
  if (!empresaId) return
  const empresa = await fetchEmpresa(empresaId)
  if (!empresa) return
  const enlazar = (id: string) => updateRecord(Tables.Lead, lead.fl_leadid, { 'fl_empresa@odata.bind': `/${Tables.Empresa}(${id})` })
  const suya = await buscarEmpresaPorCif(lead._fl_concesionario_value, empresa.fl_cif, systemUserId)
  if (suya) {
    if (suya.fl_empresaid !== empresaId) await enlazar(suya.fl_empresaid)
    return
  }
  const otras = await listRecords<{ fl_leadid: string }>(Tables.Lead, {
    select: 'fl_leadid',
    filter: `_fl_empresa_value eq ${empresaId} and fl_leadid ne ${lead.fl_leadid}`,
    top: 1,
  })
  const dueno = { 'ownerid@odata.bind': `/systemusers(${systemUserId})` }
  if (otras.length === 0) {
    await updateRecord(Tables.Empresa, empresaId, dueno)
    return
  }
  const copia = await createRecord(Tables.Empresa, {
    fl_razonsocial: empresa.fl_razonsocial,
    fl_cif: empresa.fl_cif,
    fl_nombreresponsable: empresa.fl_nombreresponsable,
    fl_telefonocorporativo: empresa.fl_telefonocorporativo,
    fl_emailcorporativo: empresa.fl_emailcorporativo,
    fl_estado: empresa.fl_estado,
    'fl_concesionario@odata.bind': `/${Tables.Concesionario}(${lead._fl_concesionario_value})`,
  })
  await updateRecord(Tables.Empresa, copia, dueno)
  await enlazar(copia)
  if (empresa._fl_oportunidadabierta_value === lead.fl_leadid) {
    await marcarOportunidadAbierta(empresaId, null).catch(() => undefined)
    await marcarOportunidadAbierta(copia, lead.fl_leadid).catch(() => undefined)
  }
}

/**
 * Una oportunidad sin comercial (importada así) la ve todo el que lleva su sede o su concesionario.
 * Quien se la queda pasa a ser su comercial; si no lleva la sede que traía, pasa a una de las suyas.
 */
export async function asignarmeOportunidad(lead: Lead, usuario: UsuarioApp, misSedes: Ubicacion[]): Promise<void> {
  const delConcesionario = misSedes.filter((s) => s._fl_concesionario_value === lead._fl_concesionario_value)
  const sede = delConcesionario.find((s) => s.fl_ubicacionid === lead._fl_ubicacion_value) ?? delConcesionario[0]
  if (!sede) throw new Error('No llevas ninguna sede de este concesionario.')
  await updateRecord(Tables.Lead, lead.fl_leadid, {
    fl_comercialresponsable: usuario.fl_nombre,
    'fl_comercial@odata.bind': `/${Tables.UsuarioApp}(${usuario.fl_usuarioappid})`,
    ...(sede.fl_ubicacionid !== lead._fl_ubicacion_value ? { 'fl_ubicacion@odata.bind': `/${Tables.Ubicacion}(${sede.fl_ubicacionid})` } : {}),
  })
  if (sede._fl_equipo_value && sede._fl_equipo_value !== lead._ownerid_value) {
    await updateRecord(Tables.Lead, lead.fl_leadid, propietarioEquipo(sede._fl_equipo_value)).catch(() => undefined)
  } else if (!sede._fl_equipo_value && usuario._fl_systemuserid_value && usuario._fl_systemuserid_value !== lead._ownerid_value) {
    // Sin equipo de sede (Equipo Flotas): pasa a ser suya, con su empresa.
    await updateRecord(Tables.Lead, lead.fl_leadid, { 'ownerid@odata.bind': `/systemusers(${usuario._fl_systemuserid_value})` }).catch(() => undefined)
    await pasarEmpresaDeFlotas(lead, usuario._fl_systemuserid_value).catch(() => undefined)
  }
  olvidarEquipoDeLead(lead.fl_leadid)
  await registrarCambios(lead.fl_leadid, [{ etiqueta: 'Comercial', campo: 'fl_comercial', antes: '', despues: usuario.fl_nombre }])
}

/** Pasa la oportunidad a otra sede de su concesionario (y al equipo de esa sede). Solo ventas. */
export async function cambiarSede(lead: Lead, sede: Ubicacion, sedeAnterior?: string): Promise<void> {
  await updateRecord(Tables.Lead, lead.fl_leadid, { 'fl_ubicacion@odata.bind': `/${Tables.Ubicacion}(${sede.fl_ubicacionid})` })
  if (sede._fl_equipo_value && sede._fl_equipo_value !== lead._ownerid_value) {
    await updateRecord(Tables.Lead, lead.fl_leadid, propietarioEquipo(sede._fl_equipo_value)).catch(() => undefined)
  }
  olvidarEquipoDeLead(lead.fl_leadid)
  await registrarCambios(lead.fl_leadid, [{ etiqueta: 'Sede', campo: 'fl_ubicacion', antes: sedeAnterior ?? '', despues: sede.fl_nombre }])
}

/**
 * Deja la oportunidad sin comercial: la ven y la pueden llevar todos los que pertenecen al equipo
 * de su sede, y cualquiera de ellos puede quedársela con «Asignármela». Solo ventas. No vale para
 * "Sin concesionario", que no tiene equipo: sin comercial no la vería nadie.
 */
export async function quitarComercial(lead: Lead, sede?: Ubicacion): Promise<void> {
  if (esSinConcesionario(lead._fl_concesionario_value)) throw new Error('Las oportunidades de «Equipo Flotas» necesitan un comercial.')
  const equipo =
    sede?._fl_equipo_value ??
    (await getRecord<{ _fl_equipo_value?: string }>(Tables.Ubicacion, lead._fl_ubicacion_value, '_fl_equipo_value'))?._fl_equipo_value
  if (!equipo) throw new Error('Su sede no tiene equipo: no se puede dejar sin comercial.')
  // Primero el propietario: si no pudiera pasar al equipo, se queda como estaba, con su comercial.
  if (equipo !== lead._ownerid_value) {
    await updateRecord(Tables.Lead, lead.fl_leadid, propietarioEquipo(equipo))
    olvidarEquipoDeLead(lead.fl_leadid)
  }
  await updateRecord(Tables.Lead, lead.fl_leadid, { fl_comercialresponsable: null, 'fl_comercial@odata.bind': null })
  await registrarCambios(lead.fl_leadid, [{ etiqueta: 'Comercial', campo: 'fl_comercial', antes: lead.fl_comercialresponsable ?? '', despues: 'Sin comercial' }])
}
