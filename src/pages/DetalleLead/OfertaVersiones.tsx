import { useRef, useState } from 'react'
import { Icon } from '../../components/Icon'
import { descargarAdjunto, MAX_ADJUNTO_MB, tamanoArchivo, validarAdjunto } from '../../lib/adjuntosService'
import { fechaCorta } from '../../lib/formato'
import { autorNota } from '../../lib/notasService'
import type { Adjunto, Nota } from '../../lib/types'

/**
 * Documentos de la oferta (solo Equipo Flotas): el PDF que se envía a la empresa y sus
 * revisiones. Cada subida es una versión nueva, numerada por la app; las anteriores no se
 * borran, de modo que la lista es el historial de la oferta. La última es la vigente.
 */
export function OfertaVersiones({
  versiones,
  adjuntos,
  soloLectura,
  onSubir,
}: {
  /** De la más reciente a la más antigua. */
  versiones: Nota[]
  adjuntos: Map<string, Adjunto[]>
  soloLectura: boolean
  onSubir: (version: number, comentario: string, archivo: File) => Promise<void>
}) {
  const entrada = useRef<HTMLInputElement>(null)
  const [archivo, setArchivo] = useState<File | null>(null)
  const [comentario, setComentario] = useState('')
  const [subiendo, setSubiendo] = useState(false)
  const [descargando, setDescargando] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const siguiente = Math.max(0, ...versiones.map((v) => v.fl_versionoferta ?? 0)) + 1

  const elegir = (f: File | undefined) => {
    setError(null)
    if (!f) return
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) return setError('El documento de la oferta debe ser un PDF.')
    const problema = validarAdjunto(f)
    if (problema) return setError(problema)
    setArchivo(f)
  }
  const subir = async () => {
    if (!archivo) return
    setSubiendo(true)
    setError(null)
    try {
      await onSubir(siguiente, comentario.trim(), archivo)
      setArchivo(null)
      setComentario('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo subir el documento.')
    } finally {
      setSubiendo(false)
    }
  }
  const descargar = async (a: Adjunto) => {
    setDescargando(a.annotationid)
    setError(null)
    try {
      await descargarAdjunto(a)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo descargar el documento.')
    } finally {
      setDescargando(null)
    }
  }

  return (
    <section className="bloque-datos oferta-versiones">
      <header className="bloque-datos-cabecera">
        <h2>Documentos de la oferta</h2>
      </header>

      {versiones.length === 0 ? (
        <p className="flow-meta">Todavía no se ha subido ningún documento de oferta.</p>
      ) : (
        <ul className="oferta-versiones-lista">
          {versiones.map((v, i) => {
            const pdf = (adjuntos.get(v.fl_notaid) ?? [])[0]
            return (
              <li key={v.fl_notaid} className={i === 0 ? 'is-vigente' : undefined}>
                <div className="oferta-version-cabecera">
                  <strong>Versión {v.fl_versionoferta}</strong>
                  {i === 0 && <span className="oferta-version-vigente">Vigente</span>}
                  <span className="oferta-version-meta">
                    {fechaCorta(v.createdon)}
                    {autorNota(v) ? ` · ${autorNota(v)}` : ''}
                  </span>
                </div>
                {v.fl_texto && <p className="oferta-version-comentario">{v.fl_texto}</p>}
                {pdf ? (
                  <button type="button" className="adjunto-nombre" onClick={() => descargar(pdf)} disabled={descargando === pdf.annotationid} title={`Descargar ${pdf.filename}`}>
                    <Icon name="file" size={13} />
                    <span>{pdf.filename}</span>
                    <span className="adjunto-tamano">{tamanoArchivo(pdf.filesize)}</span>
                  </button>
                ) : (
                  <span className="flow-meta">Documento no disponible.</span>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {!soloLectura && (
        <div className="oferta-versiones-nueva">
          <input ref={entrada} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => {
            elegir(e.target.files?.[0])
            e.target.value = ''
          }} />
          {archivo ? (
            <>
              <span className="oferta-versiones-archivo">
                <Icon name="file" size={13} /> {archivo.name} · {tamanoArchivo(archivo.size)}
              </span>
              <input value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Qué cambia en esta versión (opcional)" disabled={subiendo} maxLength={500} />
              <div className="oferta-versiones-acciones">
                <button type="button" className="btn-link" onClick={() => setArchivo(null)} disabled={subiendo}>
                  Cancelar
                </button>
                <button type="button" className="btn-primary btn-sm" onClick={subir} disabled={subiendo}>
                  {subiendo ? 'Subiendo…' : `Guardar como versión ${siguiente}`}
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="btn-secondary btn-sm" onClick={() => entrada.current?.click()}>
              {versiones.length === 0 ? 'Subir el PDF de la oferta' : `Subir nueva versión (versión ${siguiente})`}
            </button>
          )}
          <span className="field-ayuda">Solo PDF, hasta {MAX_ADJUNTO_MB} MB. Las versiones anteriores se conservan.</span>
        </div>
      )}
      {error && <p className="wizard-error">{error}</p>}
    </section>
  )
}
