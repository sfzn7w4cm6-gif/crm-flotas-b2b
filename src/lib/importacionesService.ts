import { listRecords, Tables } from './dataverseClient'
import { esFaseAbierta } from './leadsService'
import { esSinConcesionario } from './descuento'
import type { Importacion, Lead } from './types'

// Cargas de oportunidades hechas desde fuera de la app (el histórico y las que vengan después).
// Cada oportunidad importada apunta a su carga (fl_lead.fl_importacion); sin carga = alta en la app.

export async function fetchImportaciones(): Promise<Importacion[]> {
  return listRecords<Importacion>(Tables.Importacion, {
    select: 'fl_importacionid,fl_numero,fl_nombre,fl_tipo,fl_fecha,fl_archivo,fl_realizadapor,fl_numoportunidades,createdon',
    orderby: 'createdon desc',
  })
}

export const formaDeAlta = (l: Lead): 'importacion' | 'app' => (l._fl_importacion_value ? 'importacion' : 'app')
export const FormaDeAltaLabel = { app: 'Creada en la app', importacion: 'Importación' } as const

/** Lo que le falta a una oportunidad importada. No se guarda: se calcula al mirarla. */
export const FALTAS = [
  { clave: 'cif', label: 'CIF provisional' },
  { clave: 'comercial', label: 'Sin comercial' },
  { clave: 'contacto', label: 'Sin contacto' },
  { clave: 'modelos', label: 'Sin modelos' },
  { clave: 'unidades', label: 'Sin unidades' },
  { clave: 'descuentos', label: 'Sin descuentos' },
  { clave: 'accion', label: 'Sin próxima acción' },
  // Solo en las oportunidades de Equipo Flotas.
  { clave: 'canal', label: 'Sin canal de venta' },
] as const
export type Falta = (typeof FALTAS)[number]['clave']

/** El CIF que ponen las cargas cuando el Excel no lo trae (HIST001... en el histórico, IMP... en las demás). */
export const cifProvisional = (cif: string | undefined): boolean => !cif || /^(HIST|IMP)\d+$/i.test(cif)

export function faltasDe(l: Lead): Falta[] {
  const f: Falta[] = []
  if (cifProvisional(l.fl_cif)) f.push('cif')
  if (!l._fl_comercial_value) f.push('comercial')
  if (!l.fl_nombreresponsable && !l.fl_telefonocorporativo && !l.fl_emailcorporativo) f.push('contacto')
  if (!l.fl_modelosinteres) f.push('modelos')
  if (!l.fl_numvehiculosrenovarampliar) f.push('unidades')
  if (l.fl_descuentoconcesionario === null || l.fl_descuentoconcesionario === undefined) f.push('descuentos')
  // La próxima acción solo tiene sentido mientras la oportunidad sigue en curso.
  if (esFaseAbierta(l.fl_faseactual) && !l.fl_proximaaccion) f.push('accion')
  if (esSinConcesionario(l._fl_concesionario_value) && (l.fl_canalventa === null || l.fl_canalventa === undefined)) f.push('canal')
  return f
}
