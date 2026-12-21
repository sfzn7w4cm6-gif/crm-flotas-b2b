import { useEffect, useState } from 'react'
import { Icon } from '../../components/Icon'
import { fetchCambios } from '../../lib/cambiosService'
import type { Cambio, Lead } from '../../lib/types'

// Información del registro (solo equipo de ventas y administración): cómo se dio de alta, quién
// el último cambio y el historial de cambios, del más reciente al más antiguo. Todo sale de lo
// que los usuarios hacen en la app (fl_cambio), no de la fecha de modificación de Dataverse, que
// también cambia con operaciones técnicas (reasignaciones, cargas) y confunde.

/** Qué le pasó al campo: se rellenó, se cambió o se borró. Un «hecho» es una acción (alta, modelo añadido…). */
type TipoCambio = 'accion' | 'anadido' | 'borrado' | 'modificado'
const TIPO_ETIQUETA: Record<TipoCambio, string> = { accion: 'Acción', anadido: 'Añadido', borrado: 'Borrado', modificado: 'Modificado' }
function tipoDe(c: Cambio): TipoCambio {
  if (c.fl_campo === 'hecho') return 'accion'
  if (!c.fl_valoranterior) return 'anadido'
  if (!c.fl_valornuevo) return 'borrado'
  return 'modificado'
}
const corto = (s: string | undefined) => (s && s.length > 60 ? `${s.slice(0, 60)}…` : (s ?? ''))
/** El cambio en una frase: «Fase: 1. Prospección → 2. Primer Contacto», «Teléfono: borrado»… */
function resumenDe(c: Cambio): string {
  const t = tipoDe(c)
  if (t === 'accion') return `${c.fl_titulo}${c.fl_valornuevo ? `: ${corto(c.fl_valornuevo)}` : ''}`
  if (t === 'anadido') return `${c.fl_titulo}: ${corto(c.fl_valornuevo)}`
  if (t === 'borrado') return `${c.fl_titulo}: borrado (antes «${corto(c.fl_valoranterior)}»)`
  return `${c.fl_titulo}: ${corto(c.fl_valoranterior)} → ${corto(c.fl_valornuevo)}`
}

const fechaHora = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

export function InfoRegistro({ lead, onCerrar }: { lead: Lead; onCerrar: () => void }) {
  // null = cargando; 'error' = el historial no se puede leer en este entorno.
  const [cambios, setCambios] = useState<Cambio[] | null | 'error'>(null)

  useEffect(() => {
    fetchCambios(lead.fl_leadid)
      .then(setCambios)
      .catch(() => setCambios('error'))
  }, [lead.fl_leadid])

  const importacion = lead['_fl_importacion_value@OData.Community.Display.V1.FormattedValue']
  const creadaPor = lead['_fl_creadopor_value@OData.Community.Display.V1.FormattedValue']
  const ultimo = Array.isArray(cambios) ? cambios[0] : undefined

  return (
    <div className="table-modal-backdrop" onClick={onCerrar}>
      <div className="table-modal info-registro" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="table-modal-header">
          <h2>Información del registro · {lead.fl_numero}</h2>
          <button type="button" className="table-modal-close" onClick={onCerrar} aria-label="Cerrar">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="table-modal-body info-registro-cuerpo">
          <dl className="info-registro-datos">
            <div>
              <dt>Forma de alta</dt>
              <dd>{lead._fl_importacion_value ? `Importación${importacion ? `: ${importacion}` : ''}` : 'Creada en la app'}</dd>
            </div>
            <div>
              <dt>Alta</dt>
              <dd>
                {fechaHora(lead.createdon)}
                {creadaPor ? ` · ${creadaPor}` : ''}
              </dd>
            </div>
            <div>
              <dt>Último cambio</dt>
              <dd>
                {cambios === null ? 'Cargando…' : ultimo ? `${fechaHora(ultimo.createdon)}${ultimo.fl_autor ? ` · ${ultimo.fl_autor}` : ''}` : 'Sin cambios registrados'}
                {ultimo && <span className="info-registro-ultimo">{resumenDe(ultimo)}</span>}
              </dd>
            </div>
          </dl>

          <h3 className="info-registro-titulo">Historial de cambios</h3>
          {cambios === null && <p className="flow-meta">Cargando…</p>}
          {cambios === 'error' && <p className="flow-meta">No se pudo leer el historial de cambios.</p>}
          {Array.isArray(cambios) && cambios.length === 0 && (
            <p className="flow-meta">Todavía no hay cambios apuntados. El historial recoge lo que se modifica desde que se activó esta función.</p>
          )}
          {Array.isArray(cambios) && cambios.length > 0 && (
            <table className="data-table info-registro-tabla tabla-tarjetas">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Quién</th>
                  <th>Campo</th>
                  <th>Cambio</th>
                  <th>Antes</th>
                  <th>Después</th>
                </tr>
              </thead>
              <tbody>
                {cambios.map((c) => (
                  <tr key={c.fl_cambioid}>
                    <td data-etiqueta="Fecha" data-rol="aux">{fechaHora(c.createdon)}</td>
                    <td data-etiqueta="Quién">{c.fl_autor || '—'}</td>
                    <td data-etiqueta="Campo" data-rol="titulo" className="cell-strong">{c.fl_titulo}</td>
                    <td data-etiqueta="Cambio" data-rol="estado">
                      <span className={`info-registro-tipo is-${tipoDe(c)}`}>{TIPO_ETIQUETA[tipoDe(c)]}</span>
                    </td>
                    <td data-etiqueta="Antes">{c.fl_campo === 'hecho' ? '' : c.fl_valoranterior || '(vacío)'}</td>
                    <td data-etiqueta="Después">{c.fl_valornuevo || (c.fl_campo === 'hecho' ? '' : '(vacío)')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
