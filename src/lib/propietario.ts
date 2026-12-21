import { createRecord, getRecord, Tables, updateRecord } from './dataverseClient'

// Visibilidad por sede (scripts/dataverse/35): cada sede tiene un equipo propietario
// (fl_ubicacion.fl_equipo) cuyos miembros son quienes llevan esa sede o su concesionario entero.
// Las oportunidades son de ese equipo, así que las ven todos ellos, las cree quien las cree.
// Sus líneas, tareas, notas e histórico tienen que ser del mismo equipo: lo que crea un usuario
// es suyo por defecto y sus compañeros no lo verían. Quién puede editar lo decide la app.
// "Sin concesionario" no tiene equipo: sus oportunidades siguen siendo de su comercial.

const equipos = new Map<string, Promise<string | null>>()

/** El equipo dueño de la oportunidad (el de su sede o, si aún no tiene comercial, el de su concesionario), o null si es de una persona. */
export function equipoDeLead(leadId: string): Promise<string | null> {
  let p = equipos.get(leadId)
  if (!p) {
    p = (async () => {
      const lead = await getRecord<{ _ownerid_value?: string; _fl_ubicacion_value?: string; _fl_concesionario_value?: string }>(
        Tables.Lead,
        leadId,
        '_ownerid_value,_fl_ubicacion_value,_fl_concesionario_value',
      )
      if (!lead?._fl_ubicacion_value) return null
      const sede = await getRecord<{ _fl_equipo_value?: string }>(Tables.Ubicacion, lead._fl_ubicacion_value, '_fl_equipo_value')
      if (sede?._fl_equipo_value && sede._fl_equipo_value === lead._ownerid_value) return sede._fl_equipo_value
      if (!lead._fl_concesionario_value) return null
      const conc = await getRecord<{ _fl_equipo_value?: string }>(Tables.Concesionario, lead._fl_concesionario_value, '_fl_equipo_value')
      return conc?._fl_equipo_value && conc._fl_equipo_value === lead._ownerid_value ? conc._fl_equipo_value : null
    })().catch(() => null)
    equipos.set(leadId, p)
  }
  return p
}

/** Tras cambiar el dueño de una oportunidad hay que volver a mirarlo. */
export function olvidarEquipoDeLead(leadId: string): void {
  equipos.delete(leadId)
}

export const propietarioEquipo = (equipoId: string) => ({ 'ownerid@odata.bind': `/teams(${equipoId})` })

/**
 * Crea una fila que cuelga de una oportunidad (línea, tarea, nota, histórico) a nombre del equipo
 * de su sede. Si no deja crearla directamente a su nombre, se crea y después se le asigna; solo si
 * tampoco se puede queda a nombre de quien la crea.
 */
export async function crearDeLead(tabla: string, leadId: string, item: Record<string, unknown>): Promise<string> {
  const equipo = await equipoDeLead(leadId)
  if (!equipo) return createRecord(tabla, item)
  try {
    return await createRecord(tabla, { ...item, ...propietarioEquipo(equipo) })
  } catch {
    const id = await createRecord(tabla, item)
    await updateRecord(tabla, id, propietarioEquipo(equipo)).catch(() => undefined)
    return id
  }
}
