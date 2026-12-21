import { deleteRecord, listRecords, Tables } from './dataverseClient'
import { subirAdjuntos } from './adjuntosService'
import { crearDeLead } from './propietario'
import { registrarHecho } from './cambiosService'
import type { Nota, UsuarioApp } from './types'

const NOTA_SELECT = 'fl_notaid,fl_texto,fl_versionoferta,createdon,_fl_lead_value,_fl_tarea_value,_fl_autor_value'

/** Todas las notas de la oportunidad: las generales y las de sus tareas (_fl_tarea_value). */
export async function fetchNotas(leadId: string): Promise<Nota[]> {
  return listRecords<Nota>(Tables.Nota, {
    select: NOTA_SELECT,
    filter: `_fl_lead_value eq ${leadId}`,
    orderby: 'createdon desc',
  })
}

/** Texto de todas las notas visibles, para que el buscador de las listas también encuentre en ellas. */
export async function fetchTextosNotas(): Promise<Pick<Nota, 'fl_texto' | '_fl_lead_value'>[]> {
  return listRecords<Nota>(Tables.Nota, { select: 'fl_texto,_fl_lead_value' })
}

/** Crea la nota y devuelve su id (para colgarle los adjuntos). Con tareaId, es una nota de esa tarea. */
export async function crearNota(leadId: string, texto: string, autor: UsuarioApp, tareaId?: string): Promise<string> {
  return crearDeLead(Tables.Nota, leadId, {
    // El título es solo para verla en Dataverse; la app muestra el texto completo.
    fl_titulo: texto.length > 100 ? `${texto.slice(0, 97)}…` : texto || 'Adjunto',
    fl_texto: texto,
    'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
    'fl_autor@odata.bind': `/${Tables.UsuarioApp}(${autor.fl_usuarioappid})`,
    ...(tareaId ? { 'fl_tarea@odata.bind': `/${Tables.Tarea}(${tareaId})` } : {}),
  })
}

export async function borrarNota(notaId: string): Promise<void> {
  await deleteRecord(Tables.Nota, notaId)
}

export function autorNota(n: Nota): string {
  return n['_fl_autor_value@OData.Community.Display.V1.FormattedValue'] ?? ''
}

/** Nota con sus archivos: primero la nota y después los adjuntos colgados de ella. */
export async function crearNotaConAdjuntos(leadId: string, texto: string, archivos: File[], autor: UsuarioApp, tareaId?: string): Promise<string> {
  const id = await crearNota(leadId, texto, autor, tareaId)
  if (archivos.length) await subirAdjuntos({ tipo: 'nota', id }, archivos, leadId)
  return id
}

/**
 * Versiones del PDF de la oferta (Equipo Flotas). Cada una es una nota con su número en
 * fl_versionoferta: el PDF va adjunto y el texto es el comentario de lo que cambia. No se borran:
 * la lista es el historial de la oferta. El número lo pone la app (la siguiente a la última).
 */
export async function crearVersionOferta(leadId: string, version: number, comentario: string, archivo: File, autor: UsuarioApp): Promise<void> {
  const id = await crearDeLead(Tables.Nota, leadId, {
    fl_titulo: `Oferta - versión ${version}`,
    fl_texto: comentario,
    fl_versionoferta: version,
    'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
    'fl_autor@odata.bind': `/${Tables.UsuarioApp}(${autor.fl_usuarioappid})`,
  })
  try {
    await subirAdjuntos({ tipo: 'nota', id }, [archivo], leadId)
  } catch (e) {
    // Sin su PDF la versión no sirve: no se deja a medias.
    await deleteRecord(Tables.Nota, id).catch(() => undefined)
    throw e
  }
  await registrarHecho(leadId, 'Oferta: nueva versión', `Versión ${version} · ${archivo.name}`)
}
