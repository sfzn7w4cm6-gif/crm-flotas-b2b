import { createRecord, listRecords, Tables } from './dataverseClient'
import { CanalVentaLabel, FaseLabel, ModoFinanciacionLabel, PlazoDecisionLabel } from './types'
import type { Cambio, CanalVenta, Fase } from './types'

// Historial de cambios de cada oportunidad (fl_cambio, scripts/dataverse/35): quién cambió qué
// campo, cuándo, y el valor anterior y el nuevo. Lo escribe la app cada vez que guarda; lo lee
// solo el equipo de ventas (icono de información del registro). Empieza a contar desde que se
// publicó: lo anterior no se puede reconstruir.

// Quién está usando la app; lo pone AuthContext al iniciar sesión.
let autor = ''
export function fijarAutorDeCambios(nombre: string): void {
  autor = nombre
}

export interface CambioNuevo {
  /** Nombre del campo tal como se ve en la ficha. */
  etiqueta: string
  /** Columna de Dataverse (o una clave propia si no es una columna). */
  campo: string
  antes?: unknown
  despues?: unknown
}

const texto = (v: unknown): string => (v === null || v === undefined ? '' : String(v))

/**
 * Apunta los cambios. Nunca interrumpe el guardado: si el historial falla (p. ej. la tabla aún
 * no existe en el entorno), la oportunidad ya está guardada y se sigue adelante.
 */
export async function registrarCambios(leadId: string, cambios: CambioNuevo[]): Promise<void> {
  for (const c of cambios) {
    const antes = texto(c.antes)
    const despues = texto(c.despues)
    if (c.campo !== 'hecho' && antes === despues) continue
    try {
      await createRecord(Tables.Cambio, {
        fl_titulo: c.etiqueta.slice(0, 200),
        fl_campo: c.campo.slice(0, 100),
        fl_valoranterior: antes.slice(0, 4000),
        fl_valornuevo: despues.slice(0, 4000),
        fl_autor: autor.slice(0, 200),
        'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
      })
    } catch {
      // Se sigue con el resto. Un concesionario puede crear la fila pero no leerla (así no ve el
      // historial): Dataverse la guarda y devuelve error al no poder devolvérsela. Comprobado el
      // 21/12/2026: con «return» solo quedaba apuntado el primer cambio de cada guardado.
      continue
    }
  }
}

/** Un hecho sin valor anterior ni nuevo (alta, modelo añadido...). */
export function registrarHecho(leadId: string, etiqueta: string, detalle = ''): Promise<void> {
  return registrarCambios(leadId, [{ etiqueta, campo: 'hecho', despues: detalle }])
}

export async function fetchCambios(leadId: string): Promise<Cambio[]> {
  return listRecords<Cambio>(Tables.Cambio, {
    select: 'fl_cambioid,fl_titulo,fl_campo,fl_valoranterior,fl_valornuevo,fl_autor,createdon',
    filter: `_fl_lead_value eq ${leadId}`,
    orderby: 'createdon desc',
  })
}

/** Etiquetas de los campos de la ficha, por columna de Dataverse. */
export const ETIQUETA_CAMPO: Record<string, string> = {
  fl_razonsocial: 'Empresa',
  fl_cif: 'CIF / NIF',
  fl_nombreresponsable: 'Responsable',
  fl_telefonocorporativo: 'Teléfono',
  fl_emailcorporativo: 'E-mail',
  fl_numvehiculosactuales: 'Vehículos actuales',
  fl_marcasactuales: 'Marcas actuales',
  fl_actividadeconomica: 'Actividad económica',
  fl_modofinanciacionactual: 'Financiación actual',
  fl_vencimientocontratosactuales: 'Vencimiento contratos',
  fl_modelosinteres: 'Modelos de interés',
  fl_numvehiculosrenovarampliar: 'Vehículos de interés',
  fl_plazoestimadodecision: 'Plazo de decisión',
  fl_competidoresdetectados: 'Competidores',
  fl_requisitos: 'Requisitos',
  fl_ultimaaccionrealizada: 'Última acción realizada',
  fl_proximaaccion: 'Próxima acción',
  fl_fechaproximaaccion: 'Fecha próxima acción',
  fl_observaciones: 'Observaciones',
  fl_ofertacondiciones: 'Condiciones de la oferta',
  fl_descuentoconcesionario: 'Descuento del concesionario',
  fl_descuentoventas: 'Descuento de marca',
  fl_motivoperdida: 'Motivo de la pérdida',
  fl_canalventa: 'Canal de venta',
  fl_buyback: 'Buyback',
}

/** El valor de una columna como se lee en la ficha (opciones con su nombre, fechas sin hora). */
export function valorLegible(campo: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (campo === 'fl_modofinanciacionactual') return ModoFinanciacionLabel[v as keyof typeof ModoFinanciacionLabel] ?? String(v)
  if (campo === 'fl_plazoestimadodecision') return PlazoDecisionLabel[v as keyof typeof PlazoDecisionLabel] ?? String(v)
  if (campo === 'fl_faseactual') return FaseLabel[v as Fase] ?? String(v)
  if (campo === 'fl_canalventa') return CanalVentaLabel[v as CanalVenta] ?? String(v)
  if (campo === 'fl_buyback') return v === true || v === 'true' ? 'Sí' : 'No'
  if (campo === 'fl_vencimientocontratosactuales' || campo === 'fl_fechaproximaaccion') return String(v).slice(0, 10)
  if (campo === 'fl_descuentoconcesionario' || campo === 'fl_descuentoventas') return `${v} %`
  return String(v)
}
