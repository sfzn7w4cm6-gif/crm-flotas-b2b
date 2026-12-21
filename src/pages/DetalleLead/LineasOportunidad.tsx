import { useEffect, useState } from 'react'
import { fetchModelos } from '../../lib/catalogosService'
import { borrarLinea, cambiarTipoVehiculo, crearLinea, fetchLineas, guardarResumenLineas } from '../../lib/lineasService'
import { TipoVehiculo, TipoVehiculoLabel } from '../../lib/types'
import type { LineaOportunidad, Modelo } from '../../lib/types'

/**
 * Modelos del catálogo y cantidad de cada uno dentro de la oportunidad. Sustituyen al texto libre
 * "Modelos de interés"; los leads anteriores conservan ese texto hasta que se les añade una línea.
 */
export function LineasOportunidad({
  leadId,
  textoAnterior,
  soloLectura,
  onLineas,
  version = 0,
  conTipoVehiculo = false,
}: {
  leadId: string
  textoAnterior?: string
  soloLectura: boolean
  /** Avisa de las líneas al cargar y tras cada cambio (la oferta y el cambio de fase las necesitan). */
  onLineas?: (lineas: LineaOportunidad[], modelos: Modelo[]) => void
  /** Al cambiar, se vuelven a leer (p. ej. tras corregir unidades en el cierre). */
  version?: number
  /** Equipo Flotas: cada modelo indica si es vehículo nuevo (VN) o de ocasión (VO). */
  conTipoVehiculo?: boolean
}) {
  const [lineas, setLineas] = useState<LineaOportunidad[] | null>(null)
  const [modelos, setModelos] = useState<Modelo[]>([])
  const [modeloId, setModeloId] = useState('')
  const [cantidad, setCantidad] = useState('1')
  const [tipo, setTipo] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Tras el primer cambio, el texto anterior ya no aplica: el resumen pasa a salir de las líneas.
  const [editadas, setEditadas] = useState(false)

  useEffect(() => {
    Promise.all([fetchLineas(leadId), fetchModelos()])
      .then(([l, m]) => {
        setLineas(l)
        setModelos(m)
        onLineas?.(l, m)
      })
      .catch(() => {
        setLineas([])
        onLineas?.([], [])
      })
  }, [leadId, version])

  const nombre = new Map(modelos.map((m) => [m.fl_modeloid, m.fl_nombre]))
  const total = (lineas ?? []).reduce((acc, l) => acc + l.fl_cantidad, 0)

  const aplicar = async (accion: () => Promise<void>) => {
    setGuardando(true)
    setError(null)
    try {
      await accion()
      const nuevas = await fetchLineas(leadId)
      await guardarResumenLineas(leadId, nuevas, modelos)
      setLineas(nuevas)
      setEditadas(true)
      onLineas?.(nuevas, modelos)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.')
    } finally {
      setGuardando(false)
    }
  }

  const anadir = () => {
    const modelo = modelos.find((m) => m.fl_modeloid === modeloId)
    const n = Number(cantidad)
    if (!modelo || !Number.isInteger(n) || n < 1) return
    if (conTipoVehiculo && !tipo) return
    aplicar(() => crearLinea(leadId, modelo, n, conTipoVehiculo ? (Number(tipo) as TipoVehiculo) : undefined)).then(() => {
      setModeloId('')
      setCantidad('1')
      setTipo('')
    })
  }

  if (lineas === null) return <p className="flow-meta">Cargando modelos…</p>

  return (
    <div className="lineas-oportunidad">
      <span className="resumen-label">Modelos de interés</span>
      {lineas.length === 0 ? (
        <p className="flow-meta">{!editadas && textoAnterior ? `${textoAnterior} (texto anterior, sin modelo exacto)` : 'Sin modelos añadidos.'}</p>
      ) : (
        <ul className="lineas-lista">
          {lineas.map((l) => (
            <li key={l.fl_lineaoportunidadid}>
              <span>{nombre.get(l._fl_modelo_value) ?? l.fl_titulo}</span>
              {conTipoVehiculo &&
                (soloLectura ? (
                  <span className="lineas-tipo">{l.fl_tipovehiculo != null ? TipoVehiculoLabel[l.fl_tipovehiculo] : '—'}</span>
                ) : (
                  <select
                    className="lineas-tipo"
                    aria-label="Tipo de vehículo"
                    value={l.fl_tipovehiculo ?? ''}
                    disabled={guardando}
                    onChange={(e) => aplicar(() => cambiarTipoVehiculo(l, e.target.value === '' ? null : (Number(e.target.value) as TipoVehiculo)))}
                  >
                    <option value="">VN / VO</option>
                    <option value={TipoVehiculo.VN}>VN</option>
                    <option value={TipoVehiculo.VO}>VO</option>
                  </select>
                ))}
              <span className="lineas-cantidad">{l.fl_cantidad} ud.</span>
              {!soloLectura && (
                <button
                  type="button"
                  className="btn-link"
                  disabled={guardando}
                  onClick={() => aplicar(() => borrarLinea(l.fl_lineaoportunidadid, l))}
                  aria-label="Quitar modelo"
                >
                  Quitar
                </button>
              )}
            </li>
          ))}
          <li className="lineas-total">
            <span>Total</span>
            <span className="lineas-cantidad">{total} vehículos</span>
          </li>
        </ul>
      )}
      {!soloLectura && (
        <div className="lineas-nueva">
          <select value={modeloId} onChange={(e) => setModeloId(e.target.value)} disabled={guardando}>
            <option value="">Añadir modelo…</option>
            {modelos.map((m) => (
              <option key={m.fl_modeloid} value={m.fl_modeloid}>
                {m.fl_nombre}
              </option>
            ))}
          </select>
          {conTipoVehiculo && (
            <select className="lineas-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} disabled={guardando} aria-label="Tipo de vehículo">
              <option value="">VN / VO</option>
              <option value={TipoVehiculo.VN}>VN</option>
              <option value={TipoVehiculo.VO}>VO</option>
            </select>
          )}
          <input type="number" min={1} value={cantidad} onChange={(e) => setCantidad(e.target.value)} disabled={guardando} aria-label="Cantidad" />
          <button type="button" className="btn-secondary" disabled={guardando || !modeloId || (conTipoVehiculo && !tipo)} onClick={anadir}>
            Añadir
          </button>
        </div>
      )}
      {error && <p className="wizard-error">{error}</p>}
    </div>
  )
}
