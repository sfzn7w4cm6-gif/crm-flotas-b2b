import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { TablaDesplazable } from '../../components/TablaDesplazable'
import { FaseBadge } from '../../components/StatusBadge'
import { Buscador, FiltroMulti } from '../../components/filtros/Filtros'
import { PeriodoFiltro } from '../MiActividad/PeriodoFiltro'
import { dentroDePeriodos, type PeriodoMulti } from '../../lib/actividadService'
import { Icon } from '../../components/Icon'
import { fetchModelos } from '../../lib/catalogosService'
import { fetchAsignaciones } from '../../lib/asignacionesService'
import { fetchEmpresas } from '../../lib/empresasService'
import type { Verificacion } from '../../lib/importacionExcel'
import { VerificacionImportacion } from './VerificacionImportacion'
import { EdicionMasiva } from './EdicionMasiva'
import type { Modelo, Ubicacion } from '../../lib/types'
import { fetchTodosLosLeads } from '../../lib/leadsService'
import { fetchConcesionarios, fetchUbicaciones, fetchUsuariosApp } from '../../lib/usuariosService'
import { FALTAS, faltasDe, fetchImportaciones, type Falta } from '../../lib/importacionesService'
import { normalizarTexto } from '../../lib/formato'
import { TipoImportacion, TipoImportacionLabel } from '../../lib/types'
import type { Importacion, Lead } from '../../lib/types'
import '../MisLeads/MisLeads.css'
import './Importaciones.css'

// Importaciones (equipo de ventas): cada carga hecha desde fuera de la app, con sus oportunidades
// y lo que le falta a cada una para estar completa. Desde aquí se abren para corregirlas.

export function Importaciones() {
  const navigate = useNavigate()
  const [cargas, setCargas] = useState<Importacion[] | null>(null)
  const [leads, setLeads] = useState<Lead[]>([])
  const [nombres, setNombres] = useState<Map<string, string>>(new Map())
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  const [modelos, setModelos] = useState<Modelo[]>([])
  // Selección de oportunidades para editarlas a la vez (panel lateral).
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [editando, setEditando] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [faltaSel, setFaltaSel] = useState<Falta | 'completas' | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Subida de un Excel: primero se verifica (sin guardar nada) y después se confirma.
  const [verificacion, setVerificacion] = useState<Verificacion | null>(null)
  const [ocupado, setOcupado] = useState<'plantilla' | 'leyendo' | null>(null)
  const inputArchivo = useRef<HTMLInputElement>(null)
  // Ventana previa a la subida: 1 = los pasos, 2 = elegir el archivo.
  const [asistente, setAsistente] = useState<1 | 2 | null>(null)

  const cargar = (seleccionar?: string) =>
    Promise.all([fetchImportaciones(), fetchTodosLosLeads(), fetchConcesionarios(), fetchUbicaciones(), fetchModelos()])
      .then(([c, l, conc, ubi, mod]) => {
        setModelos(mod)
        setCargas(c)
        setLeads(l.filter((x) => x._fl_importacion_value))
        setUbicaciones(ubi)
        setNombres(new Map([...conc.map((x) => [x.fl_concesionarioid, x.fl_nombre] as const), ...ubi.map((x) => [x.fl_ubicacionid, x.fl_nombre] as const)]))
        setSel(seleccionar ?? c[0]?.fl_importacionid ?? null)
      })
      .catch((e) => {
        setCargas([])
        setError(e instanceof Error ? e.message : 'No se pudieron leer las importaciones.')
      })

  useEffect(() => {
    cargar()
  }, [])

  const descargarPlantilla = async () => {
    setOcupado('plantilla')
    setError(null)
    try {
      const [{ descargarPlantillaImportacion }, concesionarios, ubicaciones, modelos, usuarios, asignaciones] = await Promise.all([
        import('../../lib/importacionExcel'),
        fetchConcesionarios(),
        fetchUbicaciones(),
        fetchModelos(),
        fetchUsuariosApp(),
        fetchAsignaciones(),
      ])
      await descargarPlantillaImportacion({ concesionarios, ubicaciones, modelos, usuarios, asignaciones })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo generar la plantilla.')
    } finally {
      setOcupado(null)
    }
  }

  const archivoElegido = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setOcupado('leyendo')
    setError(null)
    setAsistente(null)
    try {
      // Se vuelve a leer todo en el momento: la verificación compara con lo que hay ahora en la app.
      const [{ verificarExcel }, concesionarios, ubicaciones, modelos, usuarios, asignaciones, empresas, todos] = await Promise.all([
        import('../../lib/importacionExcel'),
        fetchConcesionarios(),
        fetchUbicaciones(),
        fetchModelos(),
        fetchUsuariosApp(),
        fetchAsignaciones(),
        fetchEmpresas(),
        fetchTodosLosLeads(),
      ])
      setVerificacion(await verificarExcel(file, { concesionarios, ubicaciones, modelos, usuarios, asignaciones, empresas, leads: todos }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo.')
    } finally {
      setOcupado(null)
    }
  }

  const deLaCarga = useMemo(() => leads.filter((l) => l._fl_importacion_value === sel).map((l) => ({ lead: l, faltas: faltasDe(l) })), [leads, sel])
  const cuenta = useMemo(() => {
    const m = new Map<string, number>()
    for (const { faltas } of deLaCarga) {
      if (!faltas.length) m.set('completas', (m.get('completas') ?? 0) + 1)
      for (const f of faltas) m.set(f, (m.get(f) ?? 0) + 1)
    }
    return m
  }, [deLaCarga])
  const visibles = deLaCarga.filter(({ lead, faltas }) => {
    if (faltaSel === 'completas' && faltas.length) return false
    if (faltaSel && faltaSel !== 'completas' && !faltas.includes(faltaSel)) return false
    if (busqueda.trim()) {
      const t = normalizarTexto(`${lead.fl_numero} ${lead.fl_razonsocial} ${lead.fl_cif} ${lead.fl_comercialresponsable} ${nombres.get(lead._fl_concesionario_value) ?? ''}`)
      if (!t.includes(normalizarTexto(busqueda))) return false
    }
    return true
  })

  // Filtros de la lista de importaciones: con el tiempo serán muchas.
  const [buscaCarga, setBuscaCarga] = useState('')
  const [periodo, setPeriodo] = useState<PeriodoMulti>([])
  const [autores, setAutores] = useState<string[]>([])
  const [tipos, setTipos] = useState<TipoImportacion[]>([])
  const totalDe = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of leads) if (l._fl_importacion_value) m.set(l._fl_importacion_value, (m.get(l._fl_importacion_value) ?? 0) + 1)
    return m
  }, [leads])
  const opcionesAutor = useMemo(
    () => [...new Set((cargas ?? []).map((c) => c.fl_realizadapor).filter((x): x is string => !!x))].sort().map((a) => ({ value: a, label: a })),
    [cargas],
  )
  const fechaDe = (c: Importacion) => c.fl_fecha ?? c.createdon
  const cargasVisibles = (cargas ?? []).filter((c) => {
    if (autores.length && !autores.includes(c.fl_realizadapor ?? '')) return false
    if (tipos.length && !(c.fl_tipo !== undefined && tipos.includes(c.fl_tipo))) return false
    if (periodo.length && !dentroDePeriodos(new Date(fechaDe(c)), periodo)) return false
    if (buscaCarga.trim()) {
      const t = normalizarTexto(`${c.fl_numero ?? ''} ${c.fl_nombre} ${c.fl_archivo ?? ''} ${c.fl_realizadapor ?? ''}`)
      if (!normalizarTexto(buscaCarga).split(/\s+/).every((x) => t.includes(x))) return false
    }
    return true
  })
  const hayFiltrosCarga = buscaCarga.trim() !== '' || periodo.length + autores.length + tipos.length > 0
  const elegida = (cargas ?? []).find((c) => c.fl_importacionid === sel) ?? null
  const primerAnio = Math.min(new Date().getFullYear() - 1, ...(cargas ?? []).map((c) => new Date(fechaDe(c)).getFullYear()))
  const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const plural = (n: number) => `${n} ${n === 1 ? 'oportunidad' : 'oportunidades'}`

  if (cargas === null) return <p className="wizard-loading">Cargando…</p>

  if (verificacion) {
    return (
      <VerificacionImportacion
        verificacion={verificacion}
        onCancelar={() => setVerificacion(null)}
        onTerminada={(id) => {
          setVerificacion(null)
          setFaltaSel(null)
          cargar(id)
        }}
      />
    )
  }

  return (
    <div>
      <div className="page-header">
        <h1>Importaciones</h1>
        <div className="importaciones-acciones">
          <button type="button" className="btn-secondary" onClick={descargarPlantilla} disabled={ocupado !== null}>
            <Icon name="download" size={14} /> {ocupado === 'plantilla' ? 'Generando…' : 'Descargar plantilla'}
          </button>
          <button type="button" className="btn-primary" onClick={() => setAsistente(1)} disabled={ocupado !== null}>
            <Icon name="add" size={14} /> {ocupado === 'leyendo' ? 'Verificando el archivo…' : 'Nueva importación'}
          </button>
          <input ref={inputArchivo} type="file" accept=".xlsx" hidden onChange={archivoElegido} />
        </div>
      </div>
      <p className="importaciones-intro">
        Registro de las cargas de oportunidades realizadas desde Excel. Seleccione una importación para consultar sus oportunidades y los datos pendientes
        de completar.
      </p>
      {error && <p className="wizard-error">{error}</p>}

      {asistente && (
        <div className="table-modal-backdrop" onClick={() => setAsistente(null)}>
          <div className="table-modal asistente-importacion" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="table-modal-header">
              <h2>Nueva importación · Paso {asistente} de 2</h2>
              <button type="button" className="table-modal-close" onClick={() => setAsistente(null)} aria-label="Cerrar">
                <Icon name="close" size={16} />
              </button>
            </div>
            {asistente === 1 ? (
              <div className="asistente-cuerpo">
                <p className="asistente-titulo">Preparación del archivo</p>
                <ol className="asistente-pasos">
                  <li>
                    <strong>Descargue la plantilla</strong> y cumplimente la hoja «PLANTILLA». No modifique el nombre de la hoja ni los encabezados de las
                    columnas.
                  </li>
                  <li>
                    <strong>Registre una fila por modelo.</strong> Las filas que comparten empresa, concesionario y fase se agrupan en una única
                    oportunidad (en Equipo Flotas, además, el mismo comercial).
                  </li>
                  <li>
                    <strong>Campos obligatorios:</strong> EMPRESA, CONCESIONARIO y FASE (encabezado en negro). Los demás son opcionales; si no dispone
                    del dato, deje la celda vacía.
                  </li>
                  <li>
                    <strong>Campos disponibles:</strong> todos los de la ficha (empresa y contacto, situación de la flota, necesidad, oferta y seguimiento).
                    Se recomienda incluir CIF, MODELO, UNIDADES, descuentos y datos de contacto. Los que falten quedarán señalados en la
                    oportunidad para completarlos posteriormente.
                  </li>
                  <li>
                    <strong>Comercial:</strong> si no se indica su correo, la oportunidad queda «Sin comercial» y es visible para todos los usuarios de
                    la sede indicada o, en su defecto, de todo el concesionario.
                  </li>
                  <li>
                    <strong>Valores de lista:</strong> seleccione CONCESIONARIO, SEDE, COMERCIAL, FASE, MODELO, FINANCIACIÓN ACTUAL y PLAZO DE DECISIÓN en el desplegable
                    de la celda. Los valores admitidos figuran en la hoja «LISTAS».
                  </li>
                  <li>
                    <strong>Equipo Flotas:</strong> indique siempre el correo del comercial. Una empresa puede tener varias oportunidades en curso y se
                    dispone además de las columnas CANAL DE VENTA, BUYBACK y VN / VO (por modelo), que en el resto de concesionarios se ignoran.
                  </li>
                  <li>
                    <strong>Formatos:</strong> fechas en día/mes/año, descuentos en porcentaje (12 equivale a 12 %) y unidades en número entero, sin
                    rangos.
                  </li>
                  <li>
                    <strong>Guarde el archivo en formato .xlsx.</strong> Antes de registrar ningún dato, la aplicación mostrará una verificación con las
                    incidencias detectadas.
                  </li>
                </ol>
                <div className="asistente-pie">
                  <button type="button" className="btn-secondary" onClick={descargarPlantilla} disabled={ocupado !== null}>
                    <Icon name="download" size={14} /> {ocupado === 'plantilla' ? 'Generando…' : 'Descargar plantilla'}
                  </button>
                  <button type="button" className="btn-primary" onClick={() => setAsistente(2)}>
                    Siguiente <Icon name="arrowRight" size={14} />
                  </button>
                </div>
              </div>
            ) : (
              <div className="asistente-cuerpo">
                <p className="asistente-titulo">Selección del archivo</p>
                <button type="button" className="asistente-archivo" onClick={() => inputArchivo.current?.click()}>
                  <Icon name="file" size={26} />
                  <strong>Seleccionar archivo Excel</strong>
                  <span>Formato .xlsx, con la hoja «PLANTILLA»</span>
                </button>
                <p className="flow-meta">En este paso no se registra ningún dato: primero se verifica el archivo y se muestran las incidencias.</p>
                <div className="asistente-pie">
                  <button type="button" className="btn-secondary" onClick={() => setAsistente(1)}>
                    <Icon name="chevronLeft" size={14} /> Atrás
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {editando && (
        <EdicionMasiva
          leads={deLaCarga.map((x) => x.lead).filter((l) => marcadas.has(l.fl_leadid))}
          ubicaciones={ubicaciones}
          modelos={modelos}
          nombres={nombres}
          onCerrar={() => {
            setEditando(false)
            setMarcadas(new Set())
          }}
          onHecho={() => cargar(sel ?? undefined)}
        />
      )}

      {cargas.length === 0 ? (
        <p className="flow-meta">Todavía no se ha realizado ninguna importación.</p>
      ) : (
        <>
          <section className="importaciones-seccion">
            <h2>Importaciones realizadas</h2>
            <div className="lista-barra">
              <div className="lista-filtros">
                <Buscador value={buscaCarga} onChange={setBuscaCarga} placeholder="Buscar por número, nombre o archivo…" />
                <PeriodoFiltro value={periodo} onChange={setPeriodo} primerAnio={primerAnio} etiqueta="Fecha" />
                <FiltroMulti etiqueta="Realizada por" opciones={opcionesAutor} value={autores} onChange={setAutores} />
                <FiltroMulti
                  etiqueta="Tipo"
                  opciones={[
                    { value: TipoImportacion.Historico, label: TipoImportacionLabel[TipoImportacion.Historico] },
                    { value: TipoImportacion.Excel, label: TipoImportacionLabel[TipoImportacion.Excel] },
                  ]}
                  value={tipos}
                  onChange={setTipos}
                />
                {hayFiltrosCarga && (
                  <button
                    type="button"
                    className="lista-limpiar"
                    onClick={() => {
                      setBuscaCarga('')
                      setPeriodo([])
                      setAutores([])
                      setTipos([])
                    }}
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
              <div className="lista-acciones">
                <span className="lista-cuenta">
                  {hayFiltrosCarga ? `${cargasVisibles.length} de ${cargas.length} importaciones` : `${cargas.length} ${cargas.length === 1 ? 'importación' : 'importaciones'}`}
                </span>
              </div>
            </div>
            <div className="importaciones-lista">
              <table className="data-table tabla-tarjetas">
                <thead>
                  <tr>
                    <th>Nº</th>
                    <th>Nombre</th>
                    <th>Fecha</th>
                    <th>Tipo</th>
                    <th>Realizada por</th>
                    <th>Archivo</th>
                    <th>Oportunidades</th>
                  </tr>
                </thead>
                <tbody>
                  {cargasVisibles.map((c) => (
                    <tr
                      key={c.fl_importacionid}
                      className={`row-clickable${sel === c.fl_importacionid ? ' is-seleccionada' : ''}`}
                      aria-selected={sel === c.fl_importacionid}
                      onClick={() => {
                        setSel(c.fl_importacionid)
                        setFaltaSel(null)
                        setMarcadas(new Set())
                        setBusqueda('')
                      }}
                    >
                      <td className="cell-strong" data-etiqueta="Nº" data-rol="aux">{c.fl_numero ?? '—'}</td>
                      <td data-etiqueta="Nombre" data-rol="titulo">{c.fl_nombre}</td>
                      <td data-etiqueta="Fecha">{fechaHora(fechaDe(c))}</td>
                      <td data-etiqueta="Tipo">{c.fl_tipo !== undefined ? (TipoImportacionLabel[c.fl_tipo] ?? '') : ''}</td>
                      <td data-etiqueta="Realizada por">{c.fl_realizadapor}</td>
                      <td data-etiqueta="Archivo" className="importacion-archivo">{c.fl_archivo}</td>
                      <td data-etiqueta="Oportunidades">{totalDe.get(c.fl_importacionid) ?? 0}</td>
                    </tr>
                  ))}
                  {cargasVisibles.length === 0 && (
                    <tr>
                      <td colSpan={7} className="flow-meta">
                        Ninguna importación coincide con los filtros.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {elegida && (
            <section className="importaciones-seccion">
              <h2>
                Oportunidades de {elegida.fl_numero ? `${elegida.fl_numero} · ` : ''}
                {elegida.fl_nombre}
              </h2>
              <div className="importaciones-resumen">
                <button type="button" className={`importacion-chip${faltaSel === null ? ' is-activo' : ''}`} onClick={() => setFaltaSel(null)}>
                  Todas <b>{deLaCarga.length}</b>
                </button>
                {FALTAS.filter((f) => f.clave !== 'canal' || cuenta.get('canal')).map((f) => (
                  <button
                    key={f.clave}
                    type="button"
                    className={`importacion-chip${faltaSel === f.clave ? ' is-activo' : ''}`}
                    disabled={!cuenta.get(f.clave)}
                    onClick={() => setFaltaSel(faltaSel === f.clave ? null : f.clave)}
                  >
                    {f.label} <b>{cuenta.get(f.clave) ?? 0}</b>
                  </button>
                ))}
                <button
                  type="button"
                  className={`importacion-chip${faltaSel === 'completas' ? ' is-activo' : ''}`}
                  disabled={!cuenta.get('completas')}
                  onClick={() => setFaltaSel(faltaSel === 'completas' ? null : 'completas')}
                >
                  Completas <b>{cuenta.get('completas') ?? 0}</b>
                </button>
              </div>

              <div className="lista-barra">
                <div className="lista-filtros">
                  <Buscador value={busqueda} onChange={setBusqueda} placeholder="Buscar por empresa, CIF, comercial…" />
                </div>
                <div className="lista-acciones">
                  {marcadas.size > 0 && (
                    <>
                      <button type="button" className="lista-limpiar" onClick={() => setMarcadas(new Set())}>
                        Quitar selección
                      </button>
                      <button type="button" className="btn-primary btn-sm importaciones-editar" onClick={() => setEditando(true)}>
                        <Icon name="pencil" size={13} /> Editar {marcadas.size} {marcadas.size === 1 ? 'seleccionada' : 'seleccionadas'}
                      </button>
                    </>
                  )}
                  <span className="lista-cuenta">{visibles.length === deLaCarga.length ? plural(deLaCarga.length) : `${visibles.length} de ${plural(deLaCarga.length)}`}</span>
                </div>
              </div>

              <TablaDesplazable>
                <table className="data-table tabla-tarjetas">
                  <thead>
                    <tr>
                      <th className="col-check">
                        <input
                          type="checkbox"
                          aria-label="Seleccionar todas las oportunidades visibles"
                          checked={visibles.length > 0 && visibles.every(({ lead }) => marcadas.has(lead.fl_leadid))}
                          onChange={(e) =>
                            setMarcadas((m) => {
                              const n = new Set(m)
                              for (const { lead } of visibles) if (e.target.checked) n.add(lead.fl_leadid)
                              else n.delete(lead.fl_leadid)
                              return n
                            })
                          }
                        />
                      </th>
                      <th>Nº</th>
                      <th>Empresa</th>
                      <th>CIF / NIF</th>
                      <th>Concesionario</th>
                      <th>Comercial</th>
                      <th>Fase actual</th>
                      <th>Datos pendientes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibles.map(({ lead: l, faltas }) => (
                      <tr key={l.fl_leadid} className={`row-clickable${marcadas.has(l.fl_leadid) ? ' is-seleccionada' : ''}`} onClick={() => navigate(`/lead/${l.fl_leadid}`)}>
                        <td className="col-check" data-rol="accion" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar ${l.fl_numero}`}
                            checked={marcadas.has(l.fl_leadid)}
                            onChange={() =>
                              setMarcadas((m) => {
                                const n = new Set(m)
                                if (n.has(l.fl_leadid)) n.delete(l.fl_leadid)
                                else n.add(l.fl_leadid)
                                return n
                              })
                            }
                          />
                        </td>
                        <td className="cell-strong" data-etiqueta="Nº" data-rol="aux">{l.fl_numero}</td>
                        <td data-etiqueta="Empresa" data-rol="titulo">{l.fl_razonsocial}</td>
                        <td data-etiqueta="CIF / NIF">{l.fl_cif}</td>
                        <td data-etiqueta="Concesionario">
                          {[nombres.get(l._fl_concesionario_value), nombres.get(l._fl_ubicacion_value)].filter(Boolean).join(' · ')}
                        </td>
                        <td data-etiqueta="Comercial">{l.fl_comercialresponsable || 'Sin comercial'}</td>
                        <td data-etiqueta="Fase actual" data-rol="estado">
                          <FaseBadge fase={l.fl_faseactual} size="sm" />
                        </td>
                        <td data-etiqueta="Datos pendientes">
                          {faltas.length === 0 ? (
                            <span className="importacion-ok">Completa</span>
                          ) : (
                            <span className="importacion-faltas">
                              {faltas.map((f) => (
                                <span key={f} className="importacion-falta">
                                  {FALTAS.find((x) => x.clave === f)!.label}
                                </span>
                              ))}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {visibles.length === 0 && (
                      <tr>
                        <td colSpan={8} className="flow-meta">
                          {deLaCarga.length ? 'Ninguna oportunidad coincide con el criterio.' : 'Esta importación no tiene oportunidades.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TablaDesplazable>
            </section>
          )}
        </>
      )}
    </div>
  )
}
