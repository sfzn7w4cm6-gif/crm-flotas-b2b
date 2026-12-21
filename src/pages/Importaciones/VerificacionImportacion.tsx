import { useState } from 'react'
import { Icon } from '../../components/Icon'
import { TablaDesplazable } from '../../components/TablaDesplazable'
import { FaseBadge } from '../../components/StatusBadge'
import { useAuth } from '../../context/AuthContext'
import { descargarExcel } from '../../lib/excelExport'
import { fechaCorta } from '../../lib/formato'
import type { ResultadoImportacion, Verificacion } from '../../lib/importacionExcel'

// Verificación de un Excel antes de importarlo: qué columnas se han reconocido, qué filas
// tienen fallos (no se cargan) o avisos (se cargan) y qué oportunidades se van a crear.
// Hasta que no se pulsa «Importar» no se guarda nada.

type Nivel = 'todas' | 'error' | 'aviso'

const ops = (n: number) => `${n} ${n === 1 ? 'oportunidad' : 'oportunidades'}`

export function VerificacionImportacion({
  verificacion: v,
  onCancelar,
  onTerminada,
}: {
  verificacion: Verificacion
  onCancelar: () => void
  onTerminada: (importacionId: string) => void
}) {
  const { usuario } = useAuth()
  const [nombre, setNombre] = useState(() => `Importación ${new Date().toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`)
  const [nivel, setNivel] = useState<Nivel>('todas')
  const [progreso, setProgreso] = useState<{ hechas: number; total: number } | null>(null)
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null)
  const [error, setError] = useState<string | null>(null)

  const errores = v.incidencias.filter((i) => i.nivel === 'error')
  const avisos = v.incidencias.filter((i) => i.nivel === 'aviso')
  const visibles = nivel === 'todas' ? v.incidencias : v.incidencias.filter((i) => i.nivel === nivel)
  const lineas = v.oportunidades.reduce((a, o) => a + o.lineas.length, 0)
  const faltanObligatorias = v.columnas.filter((c) => c.obligatoria && !c.enArchivo)
  const estado = v.bloqueada || v.oportunidades.length === 0 ? 'mal' : errores.length ? 'parcial' : 'bien'

  const importar = async () => {
    if (!usuario || !nombre.trim()) return
    const n = v.oportunidades.length
    const aviso = v.descartadas.length ? `\n\n${ops(v.descartadas.length)} con errores no se importarán.` : ''
    if (!window.confirm(`Se van a crear ${ops(n)} en Ebro Business.${aviso}\n\nEsta operación no se puede deshacer automáticamente. ¿Desea continuar?`)) return
    setError(null)
    setProgreso({ hechas: 0, total: n })
    try {
      const { ejecutarImportacion } = await import('../../lib/importacionExcel')
      setResultado(await ejecutarImportacion(v, nombre, usuario, (hechas, total) => setProgreso({ hechas, total })))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo hacer la importación.')
    } finally {
      setProgreso(null)
    }
  }

  const descargarInforme = () =>
    descargarExcel(
      `verificacion-${v.archivo.replace(/\.xlsx$/i, '')}`,
      ['Fila del Excel', 'Tipo', 'Columna', 'Detalle'],
      v.incidencias.map((i) => [i.fila ?? '', i.nivel === 'error' ? 'Error (no se importa)' : 'Aviso (se importa)', i.columna, i.mensaje]),
    )

  if (resultado) {
    return (
      <div className="verificacion">
        <div className="page-header">
          <h1>Importación finalizada</h1>
        </div>
        <div className={`verificacion-estado is-${resultado.fallidas.length ? 'parcial' : 'bien'}`}>
          <Icon name={resultado.fallidas.length ? 'warning' : 'check'} size={18} />
          <div>
            <strong>
              Se han creado {ops(resultado.creadas.length)}{resultado.fallidas.length ? `; ${resultado.fallidas.length} no se han podido crear` : ''}.
            </strong>
            <span>Están disponibles en la importación «{nombre}», con los datos pendientes de cada una.</span>
          </div>
        </div>
        {resultado.fallidas.length > 0 && (
          <TablaDesplazable>
            <table className="data-table tabla-tarjetas">
              <thead>
                <tr>
                  <th>Oportunidad no creada</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {resultado.fallidas.map((f, i) => (
                  <tr key={i}>
                    <td className="cell-strong" data-etiqueta="Oportunidad" data-rol="titulo">{f.empresa}</td>
                    <td data-etiqueta="Motivo">{f.motivo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablaDesplazable>
        )}
        <div className="verificacion-pie">
          <button type="button" className="btn-primary" onClick={() => onTerminada(resultado.importacionId)}>
            Ver la importación
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="verificacion">
      <button type="button" className="btn-link detalle-volver" onClick={onCancelar} disabled={!!progreso}>
        <Icon name="chevronLeft" size={14} /> Volver a Importaciones
      </button>
      <div className="page-header">
        <h1>Verificación del archivo</h1>
      </div>
      <p className="importaciones-intro">
        <strong>{v.archivo}</strong>
        {v.hoja ? ` · hoja «${v.hoja}»` : ''}. Todavía no se ha registrado ningún dato. Revise el resultado; si detecta alguna incidencia, corrija el archivo y vuelva a cargarlo.
      </p>

      <div className={`verificacion-estado is-${estado}`}>
        <Icon name={estado === 'bien' ? 'check' : 'warning'} size={18} />
        <div>
          <strong>
            {estado === 'bien' && `Archivo correcto: se crearán ${ops(v.oportunidades.length)}.`}
            {estado === 'parcial' && `Se pueden crear ${ops(v.oportunidades.length)}; ${v.descartadas.length} ${v.descartadas.length === 1 ? 'presenta errores y no se importará' : 'presentan errores y no se importarán'}.`}
            {estado === 'mal' && (v.bloqueada ? 'El archivo no se puede importar.' : 'Ninguna oportunidad del archivo se puede importar.')}
          </strong>
          <span>
            {estado === 'bien' && (avisos.length ? `Hay ${avisos.length} ${avisos.length === 1 ? 'aviso' : 'avisos'}: no impiden la importación, pero conviene revisarlos.` : 'No se han detectado errores ni avisos.')}
            {estado === 'parcial' && 'Puede importar ahora las oportunidades correctas, o corregir el archivo y volver a cargarlo para importarlas todas.'}
            {estado === 'mal' && 'Revise los errores indicados, corrija el archivo y vuelva a cargarlo.'}
          </span>
        </div>
      </div>

      <div className="verificacion-cifras">
        <div>
          <b>{v.filasLeidas}</b>
          <span>Filas leídas</span>
        </div>
        <div>
          <b>{v.oportunidades.length}</b>
          <span>Oportunidades que se crearán</span>
        </div>
        <div>
          <b>{lineas}</b>
          <span>Modelos (líneas)</span>
        </div>
        <div className={v.descartadas.length ? 'is-error' : undefined}>
          <b>{v.descartadas.length}</b>
          <span>Oportunidades con errores (no se importan)</span>
        </div>
        <div className={avisos.length ? 'is-aviso' : undefined}>
          <b>{avisos.length}</b>
          <span>Avisos</span>
        </div>
      </div>

      <section className="verificacion-bloque">
        <h2>1. Columnas reconocidas</h2>
        <p className="flow-meta">
          {faltanObligatorias.length
            ? `Faltan columnas obligatorias: ${faltanObligatorias.map((c) => c.cabecera).join(', ')}.`
            : 'Se han localizado todas las columnas obligatorias. Las opcionales que no figuren en el archivo quedarán vacías.'}
        </p>
        <div className="verificacion-columnas">
          {v.columnas.map((c) => (
            <span key={c.cabecera} className={`verificacion-columna ${c.enArchivo ? 'is-ok' : c.obligatoria ? 'is-falta' : 'is-vacia'}`}>
              <Icon name={c.enArchivo ? 'check' : 'close'} size={12} />
              {c.cabecera}
              {c.obligatoria && <em>obligatoria</em>}
              <small>{c.enArchivo ? `${c.conDato} de ${v.filasLeidas} filas con dato` : 'no figura en el archivo'}</small>
            </span>
          ))}
        </div>
        {v.columnasIgnoradas.length > 0 && <p className="flow-meta">Columnas del archivo que no se utilizan: {v.columnasIgnoradas.join(', ')}.</p>}
      </section>

      <section className="verificacion-bloque">
        <div className="verificacion-bloque-cabecera">
          <h2>2. Errores y avisos</h2>
          {v.incidencias.length > 0 && (
            <div className="verificacion-filtro">
              <button type="button" className={`importacion-chip${nivel === 'todas' ? ' is-activo' : ''}`} onClick={() => setNivel('todas')}>
                Todo <b>{v.incidencias.length}</b>
              </button>
              <button type="button" className={`importacion-chip${nivel === 'error' ? ' is-activo' : ''}`} onClick={() => setNivel('error')} disabled={!errores.length}>
                Errores <b>{errores.length}</b>
              </button>
              <button type="button" className={`importacion-chip${nivel === 'aviso' ? ' is-activo' : ''}`} onClick={() => setNivel('aviso')} disabled={!avisos.length}>
                Avisos <b>{avisos.length}</b>
              </button>
              <button type="button" className="btn-mini" onClick={descargarInforme}>
                <Icon name="download" size={14} /> Descargar informe
              </button>
            </div>
          )}
        </div>
        <p className="flow-meta">
          Un <strong>error</strong> impide importar la oportunidad afectada (con todas sus filas). Un <strong>aviso</strong> no lo impide: informa del criterio
          aplicado por la aplicación.
        </p>
        {v.incidencias.length === 0 ? (
          <p className="flow-meta">No se han detectado errores ni avisos.</p>
        ) : (
          <TablaDesplazable>
            <table className="data-table tabla-tarjetas verificacion-tabla">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Tipo</th>
                  <th>Columna</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((i, n) => (
                  <tr key={n}>
                    <td data-etiqueta="Fila" data-rol="aux">{i.fila ?? '—'}</td>
                    <td data-etiqueta="Tipo" data-rol="estado">
                      <span className={`verificacion-nivel is-${i.nivel}`}>{i.nivel === 'error' ? 'Error' : 'Aviso'}</span>
                    </td>
                    <td data-etiqueta="Columna">{i.columna}</td>
                    <td data-etiqueta="Detalle" data-rol="titulo">{i.mensaje}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablaDesplazable>
        )}
      </section>

      {v.oportunidades.length > 0 && (
        <section className="verificacion-bloque">
          <h2>3. Oportunidades que se crearán ({v.oportunidades.length})</h2>
          <TablaDesplazable>
            <table className="data-table tabla-tarjetas">
              <thead>
                <tr>
                  <th>Empresa</th>
                  <th>CIF / NIF</th>
                  <th>Concesionario</th>
                  <th>Comercial</th>
                  <th>Fase</th>
                  <th>Fecha</th>
                  <th>Modelos</th>
                  <th>Unidades</th>
                </tr>
              </thead>
              <tbody>
                {v.oportunidades.map((o, n) => (
                  <tr key={n}>
                    <td className="cell-strong" data-etiqueta="Empresa" data-rol="titulo">{o.empresa}</td>
                    <td data-etiqueta="CIF / NIF">
                      {o.cif}
                      {o.cifProvisional && <span className="importacion-falta verificacion-prov">provisional</span>}
                    </td>
                    <td data-etiqueta="Concesionario">
                      {o.concesionario.fl_nombre} · {o.sede.fl_nombre}
                    </td>
                    <td data-etiqueta="Comercial">{o.comercial?.fl_nombre ?? 'Sin comercial'}</td>
                    <td data-etiqueta="Fase" data-rol="estado">
                      <FaseBadge fase={o.fase} size="sm" />
                    </td>
                    <td data-etiqueta="Fecha">{fechaCorta(o.fecha)}</td>
                    <td data-etiqueta="Modelos">{o.lineas.map((l) => l.modelo.fl_nombre).join(', ') || '—'}</td>
                    <td data-etiqueta="Unidades">{o.lineas.reduce((a, l) => a + (l.cantidad ?? 0), 0) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TablaDesplazable>
        </section>
      )}

      {error && <p className="wizard-error">{error}</p>}
      <div className="verificacion-pie">
        {v.oportunidades.length > 0 && (
          <div className="field verificacion-nombre">
            <label>Nombre de la importación</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} disabled={!!progreso} />
          </div>
        )}
        <button type="button" className="btn-secondary" onClick={onCancelar} disabled={!!progreso}>
          Cancelar
        </button>
        <button type="button" className="btn-primary" onClick={importar} disabled={!!progreso || v.oportunidades.length === 0 || !nombre.trim()}>
          {progreso ? `Importando ${progreso.hechas} de ${progreso.total}…` : `Importar ${ops(v.oportunidades.length)}`}
        </button>
      </div>
    </div>
  )
}
