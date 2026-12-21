import { deleteRecord, listRecords, Tables, updateRecord } from './dataverseClient'
import { resumenDescuentos } from './descuento'
import { crearDeLead } from './propietario'
import { registrarCambios, registrarHecho, type CambioNuevo } from './cambiosService'
import { TipoVehiculoLabel } from './types'
import type { LineaOportunidad, Modelo, TipoVehiculo } from './types'

/** Cambia si un modelo de la oportunidad es vehículo nuevo o de ocasión (Equipo Flotas). */
export async function cambiarTipoVehiculo(linea: LineaOportunidad, tipo: TipoVehiculo | null): Promise<void> {
  await updateRecord(Tables.LineaOportunidad, linea.fl_lineaoportunidadid, { fl_tipovehiculo: tipo })
  const de = (t: TipoVehiculo | null | undefined) => (t === null || t === undefined ? '' : TipoVehiculoLabel[t])
  await registrarCambios(linea._fl_lead_value, [{ etiqueta: `${linea.fl_titulo.replace(/ x\d+$/, '')}: tipo de vehículo`, campo: 'fl_tipovehiculo', antes: de(linea.fl_tipovehiculo), despues: de(tipo) }])
}

export async function fetchLineas(leadId: string): Promise<LineaOportunidad[]> {
  return listRecords<LineaOportunidad>(Tables.LineaOportunidad, {
    select: 'fl_lineaoportunidadid,fl_titulo,fl_cantidad,fl_descuentoconcesionario,fl_descuentoventas,fl_tipovehiculo,_fl_lead_value,_fl_modelo_value',
    filter: `_fl_lead_value eq ${leadId}`,
    orderby: 'createdon asc',
  })
}

/** tipoVehiculo (VN / VO) solo se indica en Equipo Flotas. */
export async function crearLinea(leadId: string, modelo: Modelo, cantidad: number, tipoVehiculo?: TipoVehiculo): Promise<void> {
  await crearDeLead(Tables.LineaOportunidad, leadId, {
    fl_titulo: `${modelo.fl_nombre} x${cantidad}`,
    fl_cantidad: cantidad,
    ...(tipoVehiculo !== undefined ? { fl_tipovehiculo: tipoVehiculo } : {}),
    'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
    'fl_modelo@odata.bind': `/${Tables.Modelo}(${modelo.fl_modeloid})`,
  })
  await registrarHecho(leadId, 'Modelo añadido', `${modelo.fl_nombre} x${cantidad}${tipoVehiculo !== undefined ? ` (${TipoVehiculoLabel[tipoVehiculo]})` : ''}`)
}

export async function borrarLinea(lineaId: string, linea?: LineaOportunidad): Promise<void> {
  await deleteRecord(Tables.LineaOportunidad, lineaId)
  if (linea) await registrarHecho(linea._fl_lead_value, 'Modelo quitado', `${linea.fl_titulo.replace(/ x\d+$/, '')} x${linea.fl_cantidad}`)
}

/**
 * Las listas, el embudo y los KPIs leen "Modelos de interés", "Nº vehículos a renovar/ampliar"
 * y los dos descuentos del lead. Con líneas, esos campos pasan a ser su resumen y se recalculan
 * tras cada cambio.
 */
export async function guardarResumenLineas(leadId: string, lineas: LineaOportunidad[], modelos: Modelo[]): Promise<void> {
  const nombre = new Map(modelos.map((m) => [m.fl_modeloid, m.fl_nombre]))
  const campos: Record<string, unknown> = {
    fl_modelosinteres: lineas.map((l) => nombre.get(l._fl_modelo_value) ?? l.fl_titulo).join(', '),
    fl_numvehiculosrenovarampliar: lineas.reduce((acc, l) => acc + l.fl_cantidad, 0),
  }
  // Solo si algún modelo tiene ya descuento: así no se pisa el descuento global de las ofertas antiguas.
  if (lineas.some((l) => l.fl_descuentoconcesionario != null || l.fl_descuentoventas != null)) {
    const r = resumenDescuentos(lineas)
    campos.fl_descuentoconcesionario = r.concesionario
    campos.fl_descuentoventas = r.ventas
  }
  await updateRecord(Tables.Lead, leadId, campos)
}

export interface CambioLinea {
  lineaId: string
  cantidad?: number
  descuentoConcesionario?: number | null
  descuentoVentas?: number | null
}

/**
 * Guarda unidades y descuentos de cada modelo y recalcula el resumen del lead. Si cambia el
 * descuento del concesionario de un modelo sin tocar el de marca, el de marca se borra para que
 * ventas lo revise (salvo en "Sin concesionario", donde los pone la misma persona).
 */
export async function guardarCambiosLineas(
  leadId: string,
  cambios: CambioLinea[],
  modelos: Modelo[],
  opciones: { borrarMarcaSiCambia: boolean },
): Promise<LineaOportunidad[]> {
  const antes = new Map((cambios.length ? await fetchLineas(leadId).catch(() => []) : []).map((l) => [l.fl_lineaoportunidadid, l]))
  const nombre = new Map(modelos.map((m) => [m.fl_modeloid, m.fl_nombre]))
  const historial: CambioNuevo[] = []
  const pct = (v: number | null | undefined) => (v === null || v === undefined ? '' : `${v} %`)
  for (const c of cambios) {
    const previa = antes.get(c.lineaId)
    const modelo = previa ? (nombre.get(previa._fl_modelo_value) ?? previa.fl_titulo.replace(/ x\d+$/, '')) : 'Modelo'
    if (previa && c.cantidad !== undefined) historial.push({ etiqueta: `${modelo}: unidades`, campo: 'fl_cantidad', antes: previa.fl_cantidad, despues: c.cantidad })
    if (previa && c.descuentoConcesionario !== undefined)
      historial.push({ etiqueta: `${modelo}: descuento del concesionario`, campo: 'fl_descuentoconcesionario', antes: pct(previa.fl_descuentoconcesionario), despues: pct(c.descuentoConcesionario) })
    if (previa && c.descuentoVentas !== undefined)
      historial.push({ etiqueta: `${modelo}: descuento de marca`, campo: 'fl_descuentoventas', antes: pct(previa.fl_descuentoventas), despues: pct(c.descuentoVentas) })
    const campos: Record<string, unknown> = {}
    if (c.cantidad !== undefined) campos.fl_cantidad = c.cantidad
    if (c.descuentoConcesionario !== undefined) campos.fl_descuentoconcesionario = c.descuentoConcesionario
    if (c.descuentoVentas !== undefined) campos.fl_descuentoventas = c.descuentoVentas
    else if (c.descuentoConcesionario !== undefined && opciones.borrarMarcaSiCambia) campos.fl_descuentoventas = null
    if (Object.keys(campos).length) await updateRecord(Tables.LineaOportunidad, c.lineaId, campos)
  }
  const lineas = await fetchLineas(leadId)
  await guardarResumenLineas(leadId, lineas, modelos)
  await registrarCambios(leadId, historial)
  return lineas
}
