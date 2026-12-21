import { useEffect, useState } from 'react'
import { useAuth } from './AuthContext'
import { asegurarSinConcesionario } from '../lib/leadsService'
import { esSinConcesionario } from '../lib/descuento'

/**
 * El usuario lleva "Equipo Flotas" (la gente de EBRO que contacta directamente con las
 * empresas). Quien es de ventas y además lo lleva puede dar de alta oportunidades de ese equipo.
 * null mientras se averigua.
 */
export function useLlevaFlotas(): boolean | null {
  const { concesionarios } = useAuth()
  const [listo, setListo] = useState(false)
  useEffect(() => {
    asegurarSinConcesionario().then(() => setListo(true))
  }, [])
  return listo ? concesionarios.some((c) => esSinConcesionario(c.fl_concesionarioid)) : null
}
