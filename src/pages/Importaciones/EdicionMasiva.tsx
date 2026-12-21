import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../../components/Icon'
import { fetchComercialesDeConcesionario, type ComercialConSedes } from '../../lib/asignacionesService'
import { actualizarLead, cambiarComercial, cambiarSede, cifEnOtraEmpresa, esFaseAbierta, quitarComercial, type ActualizarLeadInput } from '../../lib/leadsService'
import { crearLinea, fetchLineas, guardarCambiosLineas, guardarResumenLineas, type CambioLinea } from '../../lib/lineasService'
import { normalizarCif } from '../../lib/empresasService'
import { esSinConcesionario } from '../../lib/descuento'
import { FALTAS, faltasDe, type Falta } from '../../lib/importacionesService'
import { cifNifValido, emailValido, telefonoValido } from '../../lib/validators'
import { normalizarTexto } from '../../lib/formato'
import { CanalVentaLabel } from '../../lib/types'
import type { Lead, Modelo, Ubicacion } from '../../lib/types'

// Edición de varias oportunidades importadas a la vez (panel lateral). Dos partes:
//  1. Cambios comunes a todas: sede, comercial (o dejarlas sin comercial) y próxima acción.
//  2. Datos pendientes de cada una (los de la columna «Datos pendientes»): CIF, contacto,
//     modelo, unidades, descuento del concesionario y próxima acción.
// Lo que se deja vacío o en «Sin cambios» no se toca. Comercial y sede solo se pueden cambiar si
// todas las seleccionadas son del mismo concesionario.

interface Resultado {
  actualizadas: number
  omitidas: { numero: string; empresa: string; motivo: string }[]
}

/** Lo que se ha escrito en la tarjeta de una oportunidad. Todo texto; vacío = no tocar. */
interface Pendiente {
  cif?: string
  responsable?: string
  telefono?: string
  email?: string
  modelo?: string
  unidades?: string
  descuento?: string
  accion?: string
  fecha?: string
  canal?: string
}

const ETIQUETA_FALTA = new Map<Falta, string>(FALTAS.map((f) => [f.clave, f.label]))
const conAlgo = (p: Pendiente | undefined) => !!p && Object.values(p).some((v) => (v ?? '').trim() !== '')
const numero = (v: string | undefined) => (v && v.trim() !== '' ? Number(v.trim().replace(',', '.')) : undefined)

export function EdicionMasiva({
  leads,
  ubicaciones,
  modelos,
  nombres,
  onCerrar,
  onHecho,
}: {
  leads: Lead[]
  ubicaciones: Ubicacion[]
  modelos: Modelo[]
  /** Nombre de cada concesionario y sede, por id. */
  nombres: Map<string, string>
  onCerrar: () => void
  /** Se ha guardado algo: hay que volver a leer las oportunidades. */
  onHecho: () => void
}) {
  const concesionarios = useMemo(() => [...new Set(leads.map((l) => l._fl_concesionario_value))], [leads])
  const unConcesionario = concesionarios.length === 1 ? concesionarios[0] : null
  const sedes = useMemo(() => ubicaciones.filter((u) => u._fl_concesionario_value === unConcesionario), [ubicaciones, unConcesionario])
  // Lo que le falta a cada una (el comercial se resuelve en la parte común).
  const conFaltas = useMemo(
    () => leads.map((lead) => ({ lead, faltas: faltasDe(lead).filter((f) => f !== 'comercial') })).filter((x) => x.faltas.length > 0),
    [leads],
  )
  const modelosActivos = useMemo(() => modelos.filter((m) => m.fl_activo !== false), [modelos])

  const [comerciales, setComerciales] = useState<ComercialConSedes[] | null>(null)
  const [busca, setBusca] = useState('')
  const [comercialId, setComercialId] = useState('')
  // Dejar sin comercial: quedan a la vista de todos los que llevan su sede.
  const [sinComercial, setSinComercial] = useState(false)
  const [sedeId, setSedeId] = useState('')
  const [proximaAccion, setProximaAccion] = useState('')
  const [fechaProxima, setFechaProxima] = useState('')
  const [pendientes, setPendientes] = useState<Record<string, Pendiente>>({})
  const [errores, setErrores] = useState<Record<string, string>>({})
  const [progreso, setProgreso] = useState<number | null>(null)
  const [resultado, setResultado] = useState<Resultado | null>(null)

  useEffect(() => {
    if (!unConcesionario) return
    fetchComercialesDeConcesionario(unConcesionario)
      .then(setComerciales)
      .catch(() => setComerciales([]))
  }, [unConcesionario])

  const comercial = sinComercial ? undefined : comerciales?.find((c) => c.usuario.fl_usuarioappid === comercialId)
  const sede = sedes.find((s) => s.fl_ubicacionid === sedeId)
  const comercialesVisibles = (comerciales ?? []).filter((c) => {
    if (c.usuario.fl_usuarioappid === comercialId) return true
    if (sede && !c.sedes.some((s) => s.fl_ubicacionid === sede.fl_ubicacionid)) return false
    if (!busca.trim()) return true
    const t = normalizarTexto(`${c.usuario.fl_nombre} ${c.usuario.fl_correo} ${c.sedes.map((s) => s.fl_nombre).join(' ')}`)
    return normalizarTexto(busca)
      .split(/\s+/)
      .every((p) => t.includes(p))
  })
  const incompatible = !!comercial && !!sede && !comercial.sedes.some((s) => s.fl_ubicacionid === sede.fl_ubicacionid)
  const hayComunes = sinComercial || !!comercial || !!sede || proximaAccion.trim() !== '' || fechaProxima !== ''
  const conPendientes = conFaltas.filter((x) => conAlgo(pendientes[x.lead.fl_leadid]))
  const hayCambios = hayComunes || conPendientes.length > 0
  const ocupado = progreso !== null
  const llevaSede = (usuarioId: string | undefined, ubicacionId: string) =>
    !usuarioId || !!comerciales?.find((c) => c.usuario.fl_usuarioappid === usuarioId)?.sedes.some((s) => s.fl_ubicacionid === ubicacionId)

  const escribir = (leadId: string, campo: keyof Pendiente, valor: string) => {
    setPendientes((p) => ({ ...p, [leadId]: { ...p[leadId], [campo]: valor } }))
    setErrores((e) => {
      if (!e[leadId]) return e
      const n = { ...e }
      delete n[leadId]
      return n
    })
  }

  /** Comprueba el formato de lo escrito en una tarjeta. Devuelve el primer problema, si lo hay. */
  const validar = (faltas: Falta[], p: Pendiente): string | null => {
    if (p.cif?.trim() && !cifNifValido(p.cif)) return 'El CIF no tiene un formato válido.'
    if (p.telefono?.trim() && !telefonoValido(p.telefono)) return 'El teléfono no tiene un formato válido (9 dígitos).'
    if (p.email?.trim() && !emailValido(p.email)) return 'El correo electrónico no tiene un formato válido.'
    const uds = numero(p.unidades)
    if (uds !== undefined && (!Number.isInteger(uds) || uds <= 0)) return 'Las unidades deben ser un número entero mayor que cero.'
    if (p.modelo && uds === undefined) return 'Indique las unidades del modelo.'
    if (faltas.includes('modelos') && !p.modelo && uds !== undefined) return 'Elija también el modelo de esas unidades.'
    const dto = numero(p.descuento)
    if (dto !== undefined && (Number.isNaN(dto) || dto < 0 || dto > 100)) return 'El descuento debe estar entre 0 y 100.'
    return null
  }

  /** Guarda los datos pendientes de una oportunidad. Devuelve si ha cambiado algo. */
  const guardarPendientes = async (l: Lead, actual: Lead, p: Pendiente): Promise<boolean> => {
    let tocada = false
    const uds = numero(p.unidades)
    const dto = numero(p.descuento)
    const tocaLineas = !!p.modelo || uds !== undefined || dto !== undefined
    let lineas = tocaLineas ? await fetchLineas(l.fl_leadid) : []
    if (!p.modelo && uds !== undefined && lineas.length > 1) throw new Error('Tiene varios modelos: indique las unidades de cada uno en su ficha.')

    const datos: ActualizarLeadInput = {}
    if (p.cif?.trim()) {
      const cif = normalizarCif(p.cif)
      const otra = await cifEnOtraEmpresa(l._fl_concesionario_value, cif, l._fl_empresa_value)
      if (otra) throw new Error(`El CIF ${cif} ya existe en este concesionario: es el de ${otra.fl_razonsocial}.`)
      datos.cif = cif
    }
    if (p.responsable?.trim()) datos.nombreResponsable = p.responsable.trim()
    if (p.telefono?.trim()) datos.telefonoCorporativo = p.telefono.trim()
    if (p.email?.trim()) datos.emailCorporativo = p.email.trim()
    if (p.canal) datos.canalVenta = Number(p.canal)
    // La próxima acción escrita en la tarjeta manda sobre la común, que solo se pone en las que
    // siguen en curso (en una cerrada o perdida no tiene sentido).
    const enCurso = esFaseAbierta(l.fl_faseactual)
    const accion = p.accion?.trim() || (enCurso ? proximaAccion.trim() : '')
    const fecha = p.fecha || (enCurso ? fechaProxima : '')
    if (accion && accion !== (l.fl_proximaaccion ?? '')) datos.proximaAccion = accion
    if (fecha && fecha !== (l.fl_fechaproximaaccion ?? '').slice(0, 10)) datos.fechaProximaAccion = fecha
    if (tocaLineas && !p.modelo && lineas.length === 0) {
      // Oportunidad sin modelos dados de alta: las cifras van al resumen de la oportunidad.
      if (uds !== undefined) datos.numVehiculosRenovarAmpliar = uds
      if (dto !== undefined) datos.descuentoConcesionario = dto
    }
    if (Object.keys(datos).length) {
      await actualizarLead(l.fl_leadid, datos, l._fl_empresa_value, actual)
      tocada = true
    }

    if (p.modelo) {
      const modelo = modelos.find((m) => m.fl_modeloid === p.modelo)
      if (!modelo || uds === undefined) throw new Error('Falta el modelo o sus unidades.')
      const previas = new Set(lineas.map((x) => x.fl_lineaoportunidadid))
      await crearLinea(l.fl_leadid, modelo, uds)
      lineas = await fetchLineas(l.fl_leadid)
      const nueva = lineas.find((x) => !previas.has(x.fl_lineaoportunidadid))
      if (dto !== undefined && nueva) {
        await guardarCambiosLineas(l.fl_leadid, [{ lineaId: nueva.fl_lineaoportunidadid, descuentoConcesionario: dto }], modelos, { borrarMarcaSiCambia: false })
      } else await guardarResumenLineas(l.fl_leadid, lineas, modelos)
      tocada = true
    } else if (tocaLineas && lineas.length > 0) {
      // El descuento se pone en los modelos que aún no lo tienen.
      const cambios: CambioLinea[] = lineas
        .map((x) => ({
          lineaId: x.fl_lineaoportunidadid,
          ...(uds !== undefined ? { cantidad: uds } : {}),
          ...(dto !== undefined && (x.fl_descuentoconcesionario === null || x.fl_descuentoconcesionario === undefined) ? { descuentoConcesionario: dto } : {}),
        }))
        .filter((c) => Object.keys(c).length > 1)
      if (cambios.length) {
        await guardarCambiosLineas(l.fl_leadid, cambios, modelos, { borrarMarcaSiCambia: !esSinConcesionario(l._fl_concesionario_value) })
        tocada = true
      }
    }
    return tocada
  }

  const aplicar = async () => {
    if (!hayCambios || incompatible) return
    const fallos: Record<string, string> = {}
    for (const { lead, faltas } of conPendientes) {
      const problema = validar(faltas, pendientes[lead.fl_leadid])
      if (problema) fallos[lead.fl_leadid] = problema
    }
    setErrores(fallos)
    if (Object.keys(fallos).length) {
      document.getElementById(`pendiente-${Object.keys(fallos)[0]}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    const afectadas = hayComunes ? leads : conPendientes.map((x) => x.lead)
    const partes = [
      sinComercial ? 'quedarán sin comercial' : '',
      comercial ? `comercial: ${comercial.usuario.fl_nombre}` : '',
      sede ? `sede: ${sede.fl_nombre}` : '',
      proximaAccion.trim() ? 'próxima acción' : '',
      fechaProxima ? 'fecha de la próxima acción' : '',
      conPendientes.length ? `datos pendientes de ${conPendientes.length}` : '',
    ].filter(Boolean)
    if (!window.confirm(`Se van a modificar ${afectadas.length} ${afectadas.length === 1 ? 'oportunidad' : 'oportunidades'} (${partes.join(', ')}). ¿Desea continuar?`)) return
    const r: Resultado = { actualizadas: 0, omitidas: [] }
    let hechas = 0
    setProgreso(0)
    for (const l of afectadas) {
      const omitir = (motivo: string) => r.omitidas.push({ numero: l.fl_numero, empresa: l.fl_razonsocial, motivo })
      try {
        let tocada = false
        let actual = l
        if (sinComercial) {
          const nuevaSede = sede && sede.fl_ubicacionid !== l._fl_ubicacion_value ? sede : undefined
          if (nuevaSede) {
            await cambiarSede(l, nuevaSede, nombres.get(l._fl_ubicacion_value))
            tocada = true
          }
          if (l._fl_comercial_value) {
            await quitarComercial(l, nuevaSede)
            actual = { ...l, _fl_comercial_value: undefined, fl_comercialresponsable: '' } as Lead
            tocada = true
          }
        } else if (comercial) {
          // Si no se elige sede y el comercial no lleva la de la oportunidad, pasa a una de las suyas.
          const destino = sede ?? (comercial.sedes.some((s) => s.fl_ubicacionid === l._fl_ubicacion_value) ? undefined : comercial.sedes[0])
          const nuevaSede = destino && destino.fl_ubicacionid !== l._fl_ubicacion_value ? destino : undefined
          if (comercial.usuario.fl_usuarioappid !== l._fl_comercial_value || nuevaSede) {
            await cambiarComercial(l, comercial.usuario, nuevaSede, nombres.get(l._fl_ubicacion_value))
            actual = { ...l, _fl_comercial_value: comercial.usuario.fl_usuarioappid, fl_comercialresponsable: comercial.usuario.fl_nombre }
            tocada = true
          }
        } else if (sede && sede.fl_ubicacionid !== l._fl_ubicacion_value) {
          if (llevaSede(l._fl_comercial_value, sede.fl_ubicacionid)) {
            await cambiarSede(l, sede, nombres.get(l._fl_ubicacion_value))
            tocada = true
          } else omitir(`La sede no se ha cambiado: su comercial (${l.fl_comercialresponsable}) no lleva ${sede.fl_nombre}. Cambie también el comercial.`)
        }
        if (await guardarPendientes(l, actual, pendientes[l.fl_leadid] ?? {})) tocada = true
        if (tocada) r.actualizadas++
        else if (!r.omitidas.some((o) => o.numero === l.fl_numero))
          omitir(!esFaseAbierta(l.fl_faseactual) && (proximaAccion.trim() || fechaProxima) ? 'No está en curso: la próxima acción no se le aplica.' : 'Ya tenía esos valores.')
      } catch (e) {
        omitir(e instanceof Error ? e.message : 'Error desconocido')
      }
      setProgreso(++hechas)
    }
    setProgreso(null)
    setResultado(r)
    onHecho()
  }

  const total = hayComunes ? leads.length : conPendientes.length

  return (
    <div className="panel-lateral-fondo" onClick={ocupado ? undefined : onCerrar}>
      <aside className="panel-lateral" role="dialog" aria-modal="true" aria-label="Edición de varias oportunidades" onClick={(e) => e.stopPropagation()}>
        <header className="panel-lateral-cabecera">
          <div>
            <h2>Editar oportunidades seleccionadas</h2>
            <p>
              {leads.length} {leads.length === 1 ? 'oportunidad' : 'oportunidades'}
              {unConcesionario ? ` · ${nombres.get(unConcesionario) ?? ''}` : ` · ${concesionarios.length} concesionarios`}
            </p>
          </div>
          <button type="button" className="table-modal-close" onClick={onCerrar} aria-label="Cerrar" disabled={ocupado}>
            <Icon name="close" size={16} />
          </button>
        </header>

        {resultado ? (
          <div className="panel-lateral-cuerpo">
            <div className={`verificacion-estado is-${resultado.omitidas.length ? 'parcial' : 'bien'}`}>
              <Icon name={resultado.omitidas.length ? 'warning' : 'check'} size={18} />
              <div>
                <strong>
                  {resultado.actualizadas} {resultado.actualizadas === 1 ? 'oportunidad actualizada' : 'oportunidades actualizadas'}.
                </strong>
                {resultado.omitidas.length > 0 && <span>{resultado.omitidas.length} con incidencias; se detalla el motivo de cada una.</span>}
              </div>
            </div>
            {resultado.omitidas.map((o, i) => (
              <p key={`${o.numero}-${i}`} className="panel-lateral-omitida">
                <strong>
                  {o.numero} · {o.empresa}
                </strong>
                <span>{o.motivo}</span>
              </p>
            ))}
            <div className="panel-lateral-pie">
              <button type="button" className="btn-primary" onClick={onCerrar}>
                Cerrar
              </button>
            </div>
          </div>
        ) : (
          <div className="panel-lateral-cuerpo">
            <p className="flow-meta">Indique solo los datos que desea modificar. Los campos que deje vacíos o en «Sin cambios» conservan su valor actual.</p>

            <h3 className="panel-lateral-titulo">Cambios para todas las seleccionadas</h3>

            <label className="panel-lateral-casilla">
              <input type="checkbox" checked={sinComercial} onChange={(e) => setSinComercial(e.target.checked)} disabled={ocupado} />
              <span>
                <strong>Dejar sin comercial</strong>
                <small>Las oportunidades quedan sin asignar: las ven todos los usuarios que llevan su sede o el concesionario entero, y cualquiera de ellos puede asignársela.</small>
              </span>
            </label>

            {!unConcesionario ? (
              <p className="panel-lateral-nota">
                <Icon name="info" size={14} />
                Las oportunidades seleccionadas pertenecen a varios concesionarios. Para asignar un comercial o cambiar la sede, seleccione oportunidades de un único concesionario.
              </p>
            ) : (
              <>
                <div className="field">
                  <label>Sede</label>
                  <select value={sedeId} onChange={(e) => setSedeId(e.target.value)} disabled={ocupado}>
                    <option value="">Sin cambios</option>
                    {sedes.map((s) => (
                      <option key={s.fl_ubicacionid} value={s.fl_ubicacionid}>
                        {s.fl_nombre}
                      </option>
                    ))}
                  </select>
                </div>

                {!sinComercial && (
                  <div className="field">
                    <label>Comercial</label>
                    {comerciales === null ? (
                      <p className="flow-meta">Cargando comerciales…</p>
                    ) : (
                      <>
                        <input type="search" placeholder="Buscar por nombre, correo o sede…" value={busca} onChange={(e) => setBusca(e.target.value)} disabled={ocupado} />
                        <div className="comercial-lista" role="listbox">
                          <button type="button" role="option" aria-selected={!comercialId} className={`comercial-opcion${!comercialId ? ' is-elegido' : ''}`} onClick={() => setComercialId('')}>
                            <strong>Sin cambios</strong>
                          </button>
                          {comercialesVisibles.map((c) => (
                            <button
                              key={c.usuario.fl_usuarioappid}
                              type="button"
                              role="option"
                              aria-selected={comercialId === c.usuario.fl_usuarioappid}
                              className={`comercial-opcion${comercialId === c.usuario.fl_usuarioappid ? ' is-elegido' : ''}`}
                              onClick={() => setComercialId(c.usuario.fl_usuarioappid)}
                              disabled={ocupado}
                            >
                              <strong>{c.usuario.fl_nombre}</strong>
                              <span>{c.entero ? 'Todo el concesionario' : c.sedes.map((s) => s.fl_nombre).join(', ')}</span>
                            </button>
                          ))}
                          {comerciales.length === 0 && <p className="flow-meta">Este concesionario no tiene comerciales activos.</p>}
                        </div>
                        <span className="field-ayuda">
                          {sede ? `Se muestran los comerciales que llevan ${sede.fl_nombre}.` : 'Si el comercial elegido no lleva la sede de una oportunidad, esta pasará a una de las sedes del comercial.'}
                        </span>
                      </>
                    )}
                  </div>
                )}
                {incompatible && (
                  <p className="wizard-error">
                    {comercial?.usuario.fl_nombre} no lleva la sede {sede?.fl_nombre}. Elija otra sede u otro comercial.
                  </p>
                )}
              </>
            )}

            <div className="panel-lateral-dos">
              <div className="field">
                <label>Próxima acción</label>
                <input value={proximaAccion} onChange={(e) => setProximaAccion(e.target.value)} placeholder="Sin cambios" disabled={ocupado} />
                <span className="field-ayuda">Solo se aplica a las oportunidades en curso.</span>
              </div>
              <div className="field">
                <label>Fecha próxima acción</label>
                <input type="date" value={fechaProxima} onChange={(e) => setFechaProxima(e.target.value)} disabled={ocupado} />
              </div>
            </div>

            <h3 className="panel-lateral-titulo">Datos pendientes de cada oportunidad</h3>
            {conFaltas.length === 0 ? (
              <p className="flow-meta">Las oportunidades seleccionadas no tienen más datos pendientes.</p>
            ) : (
              <>
                <p className="flow-meta">Complete aquí lo que falta en cada una. Solo se muestran los campos pendientes; el resto se edita en la ficha.</p>
                {conFaltas.map(({ lead: l, faltas }) => {
                  const p = pendientes[l.fl_leadid] ?? {}
                  const campo = (clave: keyof Pendiente, etiqueta: string, extra?: { tipo?: string; ejemplo?: string }) => (
                    <div className="field">
                      <label>{etiqueta}</label>
                      <input
                        type={extra?.tipo ?? 'text'}
                        inputMode={extra?.tipo === 'number' ? 'decimal' : undefined}
                        value={p[clave] ?? ''}
                        placeholder={extra?.ejemplo}
                        onChange={(e) => escribir(l.fl_leadid, clave, e.target.value)}
                        disabled={ocupado}
                      />
                    </div>
                  )
                  return (
                    <section key={l.fl_leadid} id={`pendiente-${l.fl_leadid}`} className={`pendiente-tarjeta${errores[l.fl_leadid] ? ' is-error' : ''}`}>
                      <header>
                        <strong>
                          {l.fl_numero} · {l.fl_razonsocial}
                        </strong>
                        <span>{faltas.map((f) => ETIQUETA_FALTA.get(f)).join(' · ')}</span>
                      </header>
                      <div className="pendiente-campos">
                        {faltas.includes('cif') && campo('cif', `CIF${l.fl_cif ? ` (ahora ${l.fl_cif})` : ''}`, { ejemplo: 'B12345678' })}
                        {faltas.includes('contacto') && (
                          <>
                            {campo('responsable', 'Responsable')}
                            {campo('telefono', 'Teléfono', { tipo: 'tel' })}
                            {campo('email', 'Correo electrónico', { tipo: 'email' })}
                          </>
                        )}
                        {faltas.includes('modelos') && (
                          <div className="field">
                            <label>Modelo</label>
                            <select value={p.modelo ?? ''} onChange={(e) => escribir(l.fl_leadid, 'modelo', e.target.value)} disabled={ocupado}>
                              <option value="">Sin indicar</option>
                              {modelosActivos.map((m) => (
                                <option key={m.fl_modeloid} value={m.fl_modeloid}>
                                  {m.fl_nombre}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {(faltas.includes('modelos') || faltas.includes('unidades')) && campo('unidades', 'Unidades', { tipo: 'number' })}
                        {faltas.includes('descuentos') && campo('descuento', 'Descuento concesionario (%)', { tipo: 'number' })}
                        {faltas.includes('canal') && (
                          <div className="field">
                            <label>Canal de venta</label>
                            <select value={p.canal ?? ''} onChange={(e) => escribir(l.fl_leadid, 'canal', e.target.value)} disabled={ocupado}>
                              <option value="">Sin indicar</option>
                              {Object.entries(CanalVentaLabel).map(([valor, nombre]) => (
                                <option key={valor} value={valor}>
                                  {nombre}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        {faltas.includes('accion') && (
                          <>
                            {campo('accion', 'Próxima acción')}
                            {campo('fecha', 'Fecha próxima acción', { tipo: 'date' })}
                          </>
                        )}
                      </div>
                      {errores[l.fl_leadid] && <p className="wizard-error">{errores[l.fl_leadid]}</p>}
                    </section>
                  )
                })}
              </>
            )}

            <div className="panel-lateral-pie">
              {Object.keys(errores).length > 0 && <span className="panel-lateral-aviso">Revise los datos marcados en rojo.</span>}
              <button type="button" className="btn-secondary" onClick={onCerrar} disabled={ocupado}>
                Cancelar
              </button>
              <button type="button" className="btn-primary" onClick={aplicar} disabled={!hayCambios || incompatible || ocupado}>
                {ocupado ? `Guardando ${progreso} de ${total}…` : hayCambios ? `Guardar cambios en ${total} ${total === 1 ? 'oportunidad' : 'oportunidades'}` : 'Guardar cambios'}
              </button>
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}
