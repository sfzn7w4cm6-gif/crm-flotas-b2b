import ExcelJS from 'exceljs'
import { createRecord, getRecord, Tables, updateRecord } from './dataverseClient'
import { marcarOportunidadAbierta, normalizarCif, numeroOportunidadAbierta } from './empresasService'
import { esFaseAbierta } from './leadsService'
import { resumenDescuentos } from './descuento'
import { propietarioEquipo } from './propietario'
import { cifNifValido, emailValido } from './validators'
import { CanalVentaLabel, EstadoEmpresa, Fase, FaseLabel, ModoFinanciacionLabel, PlazoDecisionLabel, TipoImportacion, TipoVehiculoLabel } from './types'
import type { Asignacion, Concesionario, Empresa, Lead, LineaOportunidad, Modelo, Ubicacion, UsuarioApp } from './types'

// Importación de oportunidades desde Excel (sección Importaciones, equipo de ventas).
// Tres pasos: descargar la plantilla (con instrucciones y listas de valores válidos), verificar
// el archivo sin guardar nada (qué columnas se han reconocido, qué filas fallan y qué se va a
// crear) y, solo al confirmar, crear las oportunidades enlazadas a una importación nueva.
// Este módulo carga exceljs: se importa con import() desde la pantalla, no de forma estática.

/** Todo lo que hace falta para casar el Excel con lo que ya existe en la app. */
export interface DatosRed {
  concesionarios: Concesionario[]
  ubicaciones: Ubicacion[]
  modelos: Modelo[]
  usuarios: UsuarioApp[]
  asignaciones: Asignacion[]
  empresas: Empresa[]
  leads: Lead[]
}

type ClaveCol =
  | 'empresa'
  | 'cif'
  | 'concesionario'
  | 'sede'
  | 'comercial'
  | 'fecha'
  | 'fase'
  | 'modelo'
  | 'unidades'
  | 'dConc'
  | 'dMarca'
  | 'responsable'
  | 'telefono'
  | 'email'
  | 'competidores'
  | 'comentarios'
  | 'vehiculosActuales'
  | 'marcasActuales'
  | 'actividad'
  | 'financiacion'
  | 'vencimiento'
  | 'plazo'
  | 'requisitos'
  | 'condiciones'
  | 'ultimaAccion'
  | 'proximaAccion'
  | 'fechaProximaAccion'
  | 'canal'
  | 'buyback'
  | 'tipoVehiculo'

interface DefColumna {
  clave: ClaveCol
  cabecera: string
  obligatoria: boolean
  ancho: number
  /** Cómo rellenarla (hoja de instrucciones). */
  ayuda: string
  ejemplo: string
  /** Otras cabeceras que también se aceptan. */
  alias?: string[]
}

export const COLUMNAS_PLANTILLA: DefColumna[] = [
  { clave: 'empresa', cabecera: 'EMPRESA', obligatoria: true, ancho: 36, ayuda: 'Nombre fiscal de la empresa (razón social). Escríbalo siempre igual: las filas con la misma empresa, concesionario y fase forman una sola oportunidad.', ejemplo: 'Transportes Ejemplo SL', alias: ['razon social', 'cliente'] },
  { clave: 'cif', cabecera: 'CIF', obligatoria: false, ancho: 14, ayuda: 'CIF o NIF de la empresa, sin espacios ni guiones. Muy recomendable. Si se deja vacío se pone uno provisional y la oportunidad queda marcada como «CIF provisional» para completarlo después.', ejemplo: 'B12345678', alias: ['cif / nif', 'nif', 'cif nif'] },
  { clave: 'concesionario', cabecera: 'CONCESIONARIO', obligatoria: true, ancho: 24, ayuda: 'Grupo concesionario, tal y como figura en la aplicación. Elíjalo del desplegable (los nombres válidos están en la hoja LISTAS).', ejemplo: 'QUADIS', alias: ['dealer', 'grupo'] },
  { clave: 'sede', cabecera: 'SEDE', obligatoria: false, ancho: 28, ayuda: 'Sede del concesionario (hoja LISTAS). Si se deja vacía y no hay comercial, la oportunidad la ven todos los usuarios del concesionario y se le pone una sede provisional.', ejemplo: 'Quadis-Mataró', alias: ['instalacion', 'ubicacion'] },
  { clave: 'comercial', cabecera: 'COMERCIAL (CORREO)', obligatoria: false, ancho: 30, ayuda: 'Correo del usuario de Ebro Business que llevará la oportunidad. Selecciónelo en el desplegable; en la hoja LISTAS figura, junto a cada correo, el nombre del comercial y las sedes que lleva (debe llevar el concesionario o la sede de la fila). Si se deja vacío la oportunidad queda «Sin comercial»: la ven todos los usuarios que llevan esa sede (o todo el concesionario, si tampoco se indica sede) y cualquiera de ellos puede asignársela. Obligatorio en «Equipo Flotas».', ejemplo: 'nombre@concesionario.es', alias: ['comercial', 'correo comercial', 'email comercial'] },
  { clave: 'fecha', cabecera: 'FECHA', obligatoria: false, ancho: 14, ayuda: 'Fecha del primer contacto, como fecha de Excel o escrita día/mes/año. Si se deja vacía se pone la fecha de la importación.', ejemplo: '15/10/2026', alias: ['fecha primer contacto', 'fecha de primer contacto'] },
  { clave: 'fase', cabecera: 'FASE', obligatoria: true, ancho: 20, ayuda: 'Fase en la que está la oportunidad. Elíjala del desplegable: Prospección, Primer Contacto, Cualificación, Propuesta, Negociación, Cierre, Entrega o Perdido. Solo puede haber una oportunidad en curso (de Prospección a Negociación) por empresa y concesionario.', ejemplo: 'Negociación', alias: ['estado'] },
  { clave: 'responsable', cabecera: 'RESPONSABLE', obligatoria: false, ancho: 24, ayuda: 'Persona de contacto en la empresa.', ejemplo: 'Laura Pérez', alias: ['contacto', 'persona de contacto'] },
  { clave: 'telefono', cabecera: 'TELÉFONO', obligatoria: false, ancho: 14, ayuda: 'Teléfono de contacto, 9 cifras.', ejemplo: '600123123' },
  { clave: 'email', cabecera: 'E-MAIL', obligatoria: false, ancho: 26, ayuda: 'Correo de contacto de la empresa.', ejemplo: 'laura.perez@empresa.es', alias: ['email', 'correo', 'mail'] },
  { clave: 'vehiculosActuales', cabecera: 'VEHÍCULOS ACTUALES', obligatoria: false, ancho: 14, ayuda: 'Situación de la flota: número de vehículos que tiene actualmente la empresa. Número entero.', ejemplo: '45', alias: ['n vehiculos actuales', 'flota actual', 'num vehiculos actuales'] },
  { clave: 'marcasActuales', cabecera: 'MARCAS ACTUALES', obligatoria: false, ancho: 24, ayuda: 'Situación de la flota: marcas de los vehículos actuales, separadas por comas.', ejemplo: 'Toyota, Renault' },
  { clave: 'actividad', cabecera: 'ACTIVIDAD ECONÓMICA', obligatoria: false, ancho: 24, ayuda: 'Situación de la flota: sector o actividad de la empresa.', ejemplo: 'Distribución alimentaria', alias: ['actividad', 'sector'] },
  { clave: 'financiacion', cabecera: 'FINANCIACIÓN ACTUAL', obligatoria: false, ancho: 20, ayuda: 'Situación de la flota: modalidad con la que financia su flota actual. Selecciónela en el desplegable: Renting, Leasing, Compra financiada, Compra al contado u Otro.', ejemplo: 'Renting', alias: ['modo de financiacion', 'modo financiacion actual', 'financiacion'] },
  { clave: 'vencimiento', cabecera: 'VENCIMIENTO CONTRATOS', obligatoria: false, ancho: 16, ayuda: 'Situación de la flota: fecha en la que vencen los contratos actuales, como fecha de Excel o día/mes/año.', ejemplo: '30/06/2027', alias: ['vencimiento de contratos', 'vencimiento contratos actuales'] },
  { clave: 'modelo', cabecera: 'MODELO', obligatoria: false, ancho: 26, ayuda: 'Modelo del catálogo, con motorización y acabado. Elíjalo del desplegable (hoja LISTAS). Una fila por cada modelo: si la empresa quiere tres modelos, son tres filas con la misma empresa.', ejemplo: 'S700 HEV LUXURY', alias: ['modelo de interes'] },
  { clave: 'unidades', cabecera: 'UNIDADES', obligatoria: false, ancho: 12, ayuda: 'Número de vehículos de ese modelo, entero. Sin rangos: si es «15-20», escriba 20.', ejemplo: '20', alias: ['cantidad', 'vehiculos'] },
  { clave: 'dConc', cabecera: 'DESCUENTO CONCESIONARIO %', obligatoria: false, ancho: 18, ayuda: 'Descuento del concesionario para ese modelo, en porcentaje. Escriba 12 para un 12 %.', ejemplo: '12', alias: ['descuento dealer', 'descuento concesionario', 'descuento dealer %'] },
  { clave: 'dMarca', cabecera: 'DESCUENTO MARCA %', obligatoria: false, ancho: 16, ayuda: 'Descuento de marca (EBRO) para ese modelo, en porcentaje. Los dos descuentos juntos no pueden pasar de 100.', ejemplo: '5', alias: ['descuento ebro', 'descuento marca', 'descuento ebro %'] },
  { clave: 'plazo', cabecera: 'PLAZO DE DECISIÓN', obligatoria: false, ancho: 18, ayuda: 'Plazo estimado en el que la empresa tomará la decisión. Selecciónelo en el desplegable: Menos de 1 mes, 1-3 meses, 3-6 meses o Más de 6 meses.', ejemplo: '1-3 meses', alias: ['plazo estimado de decision', 'plazo'] },
  { clave: 'competidores', cabecera: 'COMPETIDORES', obligatoria: false, ancho: 22, ayuda: 'Otras marcas con las que compite la oferta.', ejemplo: 'Toyota, Kia' },
  { clave: 'requisitos', cabecera: 'REQUISITOS', obligatoria: false, ancho: 30, ayuda: 'Requisitos de la empresa para la operación (equipamiento, plazos de entrega, condiciones).', ejemplo: 'Entrega antes de marzo' },
  { clave: 'condiciones', cabecera: 'CONDICIONES DE LA OFERTA', obligatoria: false, ancho: 30, ayuda: 'Condiciones de la oferta presentada, además de los descuentos por modelo.', ejemplo: 'Mantenimiento incluido 4 años', alias: ['condiciones', 'oferta condiciones'] },
  { clave: 'ultimaAccion', cabecera: 'ÚLTIMA ACCIÓN REALIZADA', obligatoria: false, ancho: 28, ayuda: 'Seguimiento: última gestión realizada con la empresa.', ejemplo: 'Presentación de la oferta', alias: ['ultima accion'] },
  { clave: 'proximaAccion', cabecera: 'PRÓXIMA ACCIÓN', obligatoria: false, ancho: 28, ayuda: 'Seguimiento: siguiente gestión prevista. Recomendable en las oportunidades en curso.', ejemplo: 'Llamada de seguimiento' },
  { clave: 'fechaProximaAccion', cabecera: 'FECHA PRÓXIMA ACCIÓN', obligatoria: false, ancho: 16, ayuda: 'Seguimiento: fecha prevista para la próxima acción, como fecha de Excel o día/mes/año.', ejemplo: '15/01/2027', alias: ['fecha de proxima accion'] },
  { clave: 'comentarios', cabecera: 'COMENTARIOS', obligatoria: false, ancho: 40, ayuda: 'Observaciones. En las oportunidades en fase Perdido se guarda como motivo de la pérdida.', ejemplo: 'Pendiente de comité en enero' },
  // Solo Equipo Flotas (en el resto de concesionarios se ignoran).
  { clave: 'canal', cabecera: 'CANAL DE VENTA', obligatoria: false, ancho: 18, ayuda: 'Solo Equipo Flotas. Canal de venta de la oportunidad. Selecciónelo en el desplegable: Core, Venta directa, Renting o RAC. Si se deja vacío queda como dato pendiente.', ejemplo: 'Renting', alias: ['canal', 'canal venta'] },
  { clave: 'buyback', cabecera: 'BUYBACK', obligatoria: false, ancho: 12, ayuda: 'Solo Equipo Flotas. Indique Sí o No. Si se deja vacío se entiende que no.', ejemplo: 'No' },
  { clave: 'tipoVehiculo', cabecera: 'VN / VO', obligatoria: false, ancho: 10, ayuda: 'Solo Equipo Flotas. Tipo de vehículo del modelo de esa fila: VN (vehículo nuevo) o VO (vehículo de ocasión).', ejemplo: 'VN', alias: ['tipo de vehiculo', 'tipo vehiculo', 'vn vo'] },
]

/** Equipo Flotas (antes "Sin concesionario"): reglas propias, también al importar. */
const esFlotas = (c: Concesionario) => ['equipoflotas', 'sinconcesionario'].includes(norm(c.fl_nombre))

const HOJA_DATOS = 'PLANTILLA'
const FILAS_PLANTILLA = 500

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

/** Misma empresa aunque cambie "SL", "S.A.U.", mayúsculas o signos. */
const claveEmpresa = (s: string) => norm(s.replace(/[\s,.]+(s\.?\s?l\.?\s?u?\.?|s\.?\s?a\.?\s?u?\.?)\s*$/i, ''))

const FASES_TEXTO: Record<string, Fase> = {
  prospeccion: Fase.Prospeccion,
  primercontacto: Fase.PrimerContacto,
  cualificacion: Fase.Cualificacion,
  propuesta: Fase.Propuesta,
  negociacion: Fase.Negociacion,
  enproceso: Fase.Negociacion,
  cierre: Fase.Cierre,
  ganada: Fase.Cierre,
  cerrada: Fase.Cierre,
  entrega: Fase.Entrega,
  entregada: Fase.Entrega,
  perdido: Fase.Perdido,
  perdida: Fase.Perdido,
}
const NOMBRES_FINANCIACION = Object.values(ModoFinanciacionLabel)
const NOMBRES_PLAZO = Object.values(PlazoDecisionLabel)
const NOMBRES_CANAL = Object.values(CanalVentaLabel)
const NOMBRES_TIPO = Object.values(TipoVehiculoLabel)
const NOMBRES_SI_NO = ['Sí', 'No']
/** Texto de una lista → su valor numérico (sin distinguir mayúsculas, tildes ni signos). */
const valorDeLista = (labels: Record<number, string>, t: string): number | undefined => {
  const hallado = Object.entries(labels).find(([, l]) => norm(l) === norm(t))
  return hallado ? Number(hallado[0]) : undefined
}
const NOMBRES_FASE = ['Prospección', 'Primer Contacto', 'Cualificación', 'Propuesta', 'Negociación', 'Cierre', 'Entrega', 'Perdido']
const TITULO_FASE: Record<Fase, string> = {
  [Fase.Prospeccion]: 'Prospección',
  [Fase.PrimerContacto]: 'Primer Contacto',
  [Fase.Cualificacion]: 'Cualificación',
  [Fase.Propuesta]: 'Propuesta',
  [Fase.Negociacion]: 'Negociación',
  [Fase.Cierre]: 'Cierre',
  [Fase.Entrega]: 'Entrega',
  [Fase.Perdido]: 'Perdido',
}

function descargar(buffer: ExcelJS.Buffer, nombre: string) {
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

// ---------------------------------------------------------------- plantilla

const NEGRO = 'FF1D1D1B'
const GRIS = 'FF6B6B66'
const cabeceraOscura = (celda: ExcelJS.Cell, fondo = NEGRO) => {
  celda.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fondo } }
  celda.alignment = { vertical: 'middle', wrapText: true }
}

/** Plantilla .xlsx: instrucciones paso a paso, la hoja a rellenar y las listas de valores válidos. */
/** Lo que necesita la plantilla para sus listas de valores válidos. */
export type RedPlantilla = Pick<DatosRed, 'concesionarios' | 'ubicaciones' | 'modelos' | 'usuarios' | 'asignaciones'>

export async function descargarPlantillaImportacion(red: RedPlantilla): Promise<void> {
  descargar(await construirPlantilla(red), 'plantilla-importar-oportunidades-ebro-business.xlsx')
}

export async function construirPlantilla(red: RedPlantilla): Promise<ExcelJS.Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Ebro Business'
  wb.created = new Date()

  // Hoja 1: instrucciones
  const ins = wb.addWorksheet('INSTRUCCIONES')
  ins.columns = [{ width: 30 }, { width: 16 }, { width: 95 }, { width: 28 }]
  ins.addRow(['Ebro Business · Importación de oportunidades']).font = { bold: true, size: 16 }
  ins.addRow([])
  ins.addRow(['Procedimiento']).font = { bold: true, size: 12 }
  const pasos = [
    `1. Cumplimente la hoja «${HOJA_DATOS}». No modifique el nombre de la hoja ni los encabezados de las columnas.`,
    '2. Registre una fila por modelo. Las filas que comparten EMPRESA, CONCESIONARIO y FASE se agrupan en una única oportunidad (los datos comunes basta con indicarlos en la primera fila); por ejemplo, una empresa interesada en tres modelos ocupa tres filas.',
    '3. Los encabezados en negro corresponden a campos obligatorios: EMPRESA, CONCESIONARIO y FASE. Los encabezados en gris son opcionales; si no dispone del dato, deje la celda vacía.',
    '4. Seleccione CONCESIONARIO, SEDE, COMERCIAL (CORREO), FASE, MODELO, FINANCIACIÓN ACTUAL, PLAZO DE DECISIÓN y, en Equipo Flotas, CANAL DE VENTA, BUYBACK y VN / VO en el desplegable de la celda. Los valores admitidos figuran en la hoja «LISTAS». Si copia datos de otro archivo, compruebe que coinciden exactamente.',
    '5. La plantilla incluye todos los campos de la ficha de la oportunidad: empresa y contacto, situación de la flota, necesidad, oferta y seguimiento. Campos recomendados: CIF, MODELO, UNIDADES, descuentos y datos de contacto (RESPONSABLE, TELÉFONO, E-MAIL). Los que falten quedarán señalados en la oportunidad para completarlos posteriormente.',
    '6. Si no se indica el correo del comercial, la oportunidad queda «Sin comercial» y es visible para todos los usuarios de la sede indicada o, en su defecto, de todo el concesionario.',
    '7. Guarde el archivo en formato .xlsx y cárguelo en Ebro Business: Importaciones › Nueva importación.',
    '8. Antes de registrar ningún dato, la aplicación muestra una verificación: columnas reconocidas, filas con errores (no se importan) y oportunidades que se crearán. Puede corregir el archivo y cargarlo de nuevo tantas veces como sea necesario.',
    '9. Cuando la verificación sea correcta, pulse «Importar». Las oportunidades quedan registradas en la sección Importaciones, con los datos pendientes de cada una.',
  ]
  for (const p of pasos) {
    const f = ins.addRow([p])
    ins.mergeCells(f.number, 1, f.number, 4)
    f.getCell(1).alignment = { wrapText: true, vertical: 'top' }
    f.height = p.length > 200 ? 48 : 34
  }
  ins.addRow([])
  ins.addRow(['Criterios de validación']).font = { bold: true, size: 12 }
  const reglas = [
    'Cada empresa admite una única oportunidad en curso (de Prospección a Negociación) por concesionario. Si ya existe una en la aplicación, la fila no se importa. Esta regla no se aplica a Equipo Flotas.',
    'No se duplican oportunidades: si la empresa ya tiene en la aplicación una oportunidad en la misma fase, se notifica y no se crea otra.',
    'Fechas: formato de fecha de Excel o día/mes/año (15/10/2026). Descuentos: en porcentaje (12 equivale a 12 %). Unidades: número entero, sin rangos.',
    'Equipo Flotas: indique siempre el correo del comercial (cada comercial solo ve sus oportunidades y sus empresas). Una empresa puede tener varias oportunidades en curso. Las columnas CANAL DE VENTA, BUYBACK y VN / VO solo se utilizan en Equipo Flotas; en el resto de concesionarios se ignoran.',
  ]
  for (const r of reglas) {
    const f = ins.addRow([`• ${r}`])
    ins.mergeCells(f.number, 1, f.number, 4)
    f.getCell(1).alignment = { wrapText: true, vertical: 'top' }
    f.height = r.length > 200 ? 48 : 32
  }
  ins.addRow([])
  ins.addRow(['Descripción de las columnas']).font = { bold: true, size: 12 }
  const cab = ins.addRow(['Columna', 'Obligatoria', 'Descripción', 'Ejemplo'])
  cab.eachCell((c) => cabeceraOscura(c))
  for (const c of COLUMNAS_PLANTILLA) {
    const f = ins.addRow([c.cabecera, c.obligatoria ? 'Sí' : 'No', c.ayuda, c.ejemplo])
    f.getCell(1).font = { bold: true }
    f.getCell(2).font = { bold: c.obligatoria, color: { argb: c.obligatoria ? NEGRO : GRIS } }
    f.eachCell((celda) => (celda.alignment = { wrapText: true, vertical: 'top' }))
    f.height = c.ayuda.length > 180 ? 62 : c.ayuda.length > 95 ? 34 : 20
  }

  // Hoja 3 (se crea antes para poder apuntar a sus rangos): listas de valores válidos
  const concs = red.concesionarios.map((c) => c.fl_nombre)
  const nombreConc = new Map(red.concesionarios.map((c) => [c.fl_concesionarioid, c.fl_nombre]))
  const sedes = red.ubicaciones.filter((s) => nombreConc.has(s._fl_concesionario_value))
  const modelos = red.modelos.filter((m) => m.fl_activo !== false).map((m) => m.fl_nombre)

  const hoja = wb.addWorksheet(HOJA_DATOS, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] })
  hoja.columns = COLUMNAS_PLANTILLA.map((c) => ({ header: c.cabecera, key: c.clave, width: c.ancho }))
  hoja.getRow(1).height = 32
  hoja.getRow(1).eachCell((celda, n) => cabeceraOscura(celda, COLUMNAS_PLANTILLA[n - 1].obligatoria ? NEGRO : GRIS))
  COLUMNAS_PLANTILLA.forEach((c, i) => {
    hoja.getCell(1, i + 1).note = `${c.obligatoria ? 'OBLIGATORIA. ' : 'Opcional. '}${c.ayuda}\nEjemplo: ${c.ejemplo}`
  })

  const listas = wb.addWorksheet('LISTAS')
  listas.columns = [{ width: 28 }, { width: 34 }, { width: 28 }, { width: 28 }, { width: 20 }, { width: 22 }, { width: 20 }, { width: 34 }, { width: 28 }, { width: 46 }, { width: 18 }, { width: 12 }, { width: 10 }]
  // Comerciales: usuarios activos que llevan alguna sede, ordenados por concesionario.
  const nombreSede = new Map(red.ubicaciones.map((u) => [u.fl_ubicacionid, u.fl_nombre]))
  const comerciales = red.usuarios
    .filter((u) => u.fl_activo !== false && u.fl_correo)
    .map((u) => {
      const suyas = red.asignaciones.filter((a) => a._fl_usuarioapp_value === u.fl_usuarioappid && nombreConc.has(a._fl_concesionario_value))
      const lleva = [...new Set(suyas.map((a) => (a._fl_ubicacion_value ? (nombreSede.get(a._fl_ubicacion_value) ?? '') : `${nombreConc.get(a._fl_concesionario_value)} (todo el concesionario)`)).filter(Boolean))]
      return { correo: u.fl_correo.trim(), nombre: u.fl_nombre, lleva: lleva.join(', '), orden: nombreConc.get(suyas[0]?._fl_concesionario_value ?? '') ?? '' }
    })
    .filter((c) => c.lleva)
    .sort((a, b) => a.orden.localeCompare(b.orden) || a.nombre.localeCompare(b.nombre))
  listas.addRow(['CONCESIONARIOS', 'SEDES', 'Concesionario de la sede', 'MODELOS', 'FASES', 'FINANCIACIÓN ACTUAL', 'PLAZO DE DECISIÓN', 'COMERCIALES (CORREO)', 'Nombre del comercial', 'Sedes que lleva', 'CANAL DE VENTA', 'BUYBACK', 'VN / VO']).eachCell((c) => cabeceraOscura(c))
  const largo = Math.max(concs.length, sedes.length, modelos.length, NOMBRES_FASE.length, comerciales.length)
  for (let i = 0; i < largo; i++) {
    listas.addRow([concs[i] ?? null, sedes[i]?.fl_nombre ?? null, sedes[i] ? nombreConc.get(sedes[i]._fl_concesionario_value) : null, modelos[i] ?? null, NOMBRES_FASE[i] ?? null, NOMBRES_FINANCIACION[i] ?? null, NOMBRES_PLAZO[i] ?? null, comerciales[i]?.correo ?? null, comerciales[i]?.nombre ?? null, comerciales[i]?.lleva ?? null, NOMBRES_CANAL[i] ?? null, NOMBRES_SI_NO[i] ?? null, NOMBRES_TIPO[i] ?? null])
  }

  const col = (clave: ClaveCol) => COLUMNAS_PLANTILLA.findIndex((c) => c.clave === clave) + 1
  const validar = (clave: ClaveCol, letraLista: string, n: number, estricta: boolean) => {
    if (!n) return
    for (let f = 2; f <= FILAS_PLANTILLA + 1; f++) {
      hoja.getCell(f, col(clave)).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`LISTAS!$${letraLista}$2:$${letraLista}$${n + 1}`],
        showErrorMessage: estricta,
        errorStyle: 'error',
        errorTitle: 'Valor no válido',
        error: 'Elija un valor del desplegable (hoja LISTAS).',
      }
    }
  }
  validar('concesionario', 'A', concs.length, true)
  validar('sede', 'B', sedes.length, true)
  validar('modelo', 'D', modelos.length, true)
  validar('fase', 'E', NOMBRES_FASE.length, true)
  validar('financiacion', 'F', NOMBRES_FINANCIACION.length, true)
  validar('plazo', 'G', NOMBRES_PLAZO.length, true)
  validar('comercial', 'H', comerciales.length, true)
  validar('canal', 'K', NOMBRES_CANAL.length, true)
  validar('buyback', 'L', NOMBRES_SI_NO.length, true)
  validar('tipoVehiculo', 'M', NOMBRES_TIPO.length, true)
  for (const c of ['fecha', 'vencimiento', 'fechaProximaAccion'] as const) hoja.getColumn(col(c)).numFmt = 'dd/mm/yyyy'
  hoja.getColumn(col('cif')).numFmt = '@'
  hoja.getColumn(col('telefono')).numFmt = '@'

  return wb.xlsx.writeBuffer()
}

// ---------------------------------------------------------------- verificación

export interface Incidencia {
  /** Fila del Excel; null si es del archivo entero. */
  fila: number | null
  nivel: 'error' | 'aviso'
  columna: string
  mensaje: string
}

export interface LineaPlan {
  modelo: Modelo
  cantidad: number | null
  dConc: number | null
  dMarca: number | null
  /** VN / VO (solo Equipo Flotas). */
  tipo?: number
}

export interface OportunidadPlan {
  empresa: string
  cif: string
  cifProvisional: boolean
  /** Empresa que ya existe en la app y se reutiliza. */
  empresaExistente?: Empresa
  concesionario: Concesionario
  /** Equipo Flotas: la empresa y la oportunidad son de su comercial. */
  flotas: boolean
  sede: Ubicacion
  /** Sin comercial: la ven todos los del equipo dueño y cualquiera puede asignársela. */
  comercial?: UsuarioApp
  /** Equipo dueño cuando no es el de la sede (sin comercial ni sede: el del concesionario). */
  equipoId?: string
  fase: Fase
  /** aaaa-mm-dd */
  fecha: string
  lineas: LineaPlan[]
  responsable: string
  telefono: string
  email: string
  competidores: string
  comentarios: string
  /** Resto de campos de la ficha (situación de la flota, necesidad, oferta y seguimiento), ya como columnas de Dataverse. */
  extra: Record<string, string | number | boolean>
  filas: number[]
}

export interface ColumnaVerificada {
  cabecera: string
  obligatoria: boolean
  /** Título con el que aparece en el archivo; undefined = no está. */
  enArchivo?: string
  /** Filas con algún dato en esa columna. */
  conDato: number
}

export interface Verificacion {
  archivo: string
  hoja: string
  filasLeidas: number
  columnas: ColumnaVerificada[]
  /** Columnas del archivo que la app no usa. */
  columnasIgnoradas: string[]
  incidencias: Incidencia[]
  /** Oportunidades que se crearán. */
  oportunidades: OportunidadPlan[]
  /** Oportunidades que no se cargan por tener algún error. */
  descartadas: { empresa: string; concesionario: string; filas: number[] }[]
  /** Falta algo imprescindible en el archivo: no se puede importar nada. */
  bloqueada: boolean
}

const texto = (v: ExcelJS.CellValue): string => {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString()
  if (typeof v === 'object') {
    if ('result' in v) return texto(v.result as ExcelJS.CellValue)
    if ('text' in v) return String(v.text ?? '').trim()
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim()
    if ('error' in v) return ''
  }
  return String(v).trim()
}
const valorCrudo = (v: ExcelJS.CellValue): ExcelJS.CellValue => (v && typeof v === 'object' && !(v instanceof Date) && 'result' in v ? (v.result as ExcelJS.CellValue) : v)

const iso = (a: number, m: number, d: number) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
/** El día existe en ese mes (31/02 no). */
const fechaReal = (a: number, m: number, d: number) => new Date(Date.UTC(a, m - 1, d)).getUTCDate() === d

/** Fecha de Excel o texto día/mes/año → aaaa-mm-dd; null si no se entiende. */
function leerFecha(v: ExcelJS.CellValue): string | null {
  const c = valorCrudo(v)
  if (c instanceof Date) return iso(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate())
  if (typeof c === 'number' && c > 20000 && c < 80000) {
    const d = new Date(Math.round((c - 25569) * 86400000))
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
  }
  const t = texto(v)
  let m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/.exec(t)
  if (m) {
    const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3].length === 2 ? `20${m[3]}` : m[3])]
    if (d >= 1 && mes >= 1 && mes <= 12 && fechaReal(a, mes, d)) return iso(a, mes, d)
    return null
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
  return m && fechaReal(Number(m[1]), Number(m[2]), Number(m[3])) ? iso(Number(m[1]), Number(m[2]), Number(m[3])) : null
}

function leerNumero(v: ExcelJS.CellValue): number | null | 'mal' {
  const c = valorCrudo(v)
  if (typeof c === 'number') return c
  const t = texto(v).replace('%', '').replace(',', '.').trim()
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : 'mal'
}

/** Lee el Excel y lo casa con la app. No guarda nada. */
export async function verificarExcel(file: File, red: DatosRed): Promise<Verificacion> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(await file.arrayBuffer())
  } catch {
    throw new Error('No se pudo abrir el archivo. Tiene que ser un Excel en formato .xlsx.')
  }

  // Hoja y fila de títulos: la hoja PLANTILLA o la primera que tenga una columna EMPRESA.
  const filaTitulos = (h: ExcelJS.Worksheet): number => {
    for (let f = 1; f <= Math.min(10, h.rowCount); f++) {
      let hay = false
      h.getRow(f).eachCell((c) => {
        if (norm(texto(c.value)) === 'empresa') hay = true
      })
      if (hay) return f
    }
    return 0
  }
  const candidatas = [...wb.worksheets].sort((a, b) => Number(norm(b.name) === 'plantilla') - Number(norm(a.name) === 'plantilla'))
  const hoja = candidatas.find((h) => filaTitulos(h) > 0)
  const incidencias: Incidencia[] = []
  const vacia: Verificacion = {
    archivo: file.name,
    hoja: hoja?.name ?? '',
    filasLeidas: 0,
    columnas: COLUMNAS_PLANTILLA.map((c) => ({ cabecera: c.cabecera, obligatoria: c.obligatoria, conDato: 0 })),
    columnasIgnoradas: [],
    incidencias,
    oportunidades: [],
    descartadas: [],
    bloqueada: true,
  }
  if (!hoja) {
    incidencias.push({ fila: null, nivel: 'error', columna: 'Archivo', mensaje: `No se encuentra ninguna hoja con la columna EMPRESA. Use la plantilla (hoja «${HOJA_DATOS}»).` })
    return vacia
  }
  const fTit = filaTitulos(hoja)

  // Mapeo de columnas
  const colDe = new Map<ClaveCol, number>()
  const tituloDe = new Map<ClaveCol, string>()
  const ignoradas: string[] = []
  hoja.getRow(fTit).eachCell((celda, n) => {
    const t = texto(celda.value)
    if (!t) return
    const def = COLUMNAS_PLANTILLA.find((c) => [c.cabecera, ...(c.alias ?? [])].some((x) => norm(x) === norm(t)))
    if (def && !colDe.has(def.clave)) {
      colDe.set(def.clave, n)
      tituloDe.set(def.clave, t)
    } else ignoradas.push(t)
  })
  for (const c of COLUMNAS_PLANTILLA) {
    if (!colDe.has(c.clave) && c.obligatoria) incidencias.push({ fila: null, nivel: 'error', columna: c.cabecera, mensaje: `Falta la columna obligatoria ${c.cabecera}. No se puede importar nada sin ella.` })
  }

  // Filas con datos
  type Fila = { n: number; v: Record<ClaveCol, ExcelJS.CellValue> }
  const filas: Fila[] = []
  const conDato = new Map<ClaveCol, number>()
  hoja.eachRow((fila, n) => {
    if (n <= fTit) return
    const v = {} as Record<ClaveCol, ExcelJS.CellValue>
    let alguno = false
    for (const c of COLUMNAS_PLANTILLA) {
      const col = colDe.get(c.clave)
      v[c.clave] = col ? fila.getCell(col).value : null
      if (texto(v[c.clave]) !== '') {
        alguno = true
        conDato.set(c.clave, (conDato.get(c.clave) ?? 0) + 1)
      }
    }
    if (alguno) filas.push({ n, v })
  })
  const columnas: ColumnaVerificada[] = COLUMNAS_PLANTILLA.map((c) => ({ cabecera: c.cabecera, obligatoria: c.obligatoria, enArchivo: tituloDe.get(c.clave), conDato: conDato.get(c.clave) ?? 0 }))
  const base = { ...vacia, hoja: hoja.name, filasLeidas: filas.length, columnas, columnasIgnoradas: ignoradas }
  if (incidencias.length) return base
  if (!filas.length) {
    incidencias.push({ fila: null, nivel: 'error', columna: 'Archivo', mensaje: `La hoja «${hoja.name}» no tiene ninguna fila con datos.` })
    return base
  }

  // Catálogos por nombre
  const concPorNorm = new Map(red.concesionarios.map((c) => [norm(c.fl_nombre), c]))
  const modeloPorNorm = new Map(red.modelos.filter((m) => m.fl_activo !== false).map((m) => [norm(m.fl_nombre), m]))
  const usuarioPorId = new Map(red.usuarios.map((u) => [u.fl_usuarioappid, u]))
  const usuarioPorCorreo = new Map(red.usuarios.filter((u) => u.fl_correo).map((u) => [u.fl_correo.trim().toLowerCase(), u]))
  const activo = (u: UsuarioApp | undefined): u is UsuarioApp => !!u && u.fl_activo !== false
  const hoy = new Date()
  const hoyIso = iso(hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate())

  // Agrupar por empresa + concesionario + fase
  interface Grupo {
    filas: Fila[]
    empresa: string
    conc?: Concesionario
    fase?: Fase
    errores: number
  }
  const grupos = new Map<string, Grupo>()
  const error = (g: Grupo | null, fila: number, columna: string, mensaje: string) => {
    incidencias.push({ fila, nivel: 'error', columna, mensaje })
    if (g) g.errores++
  }
  const aviso = (fila: number | null, columna: string, mensaje: string) => incidencias.push({ fila, nivel: 'aviso', columna, mensaje })
  const sueltas: { empresa: string; concesionario: string; filas: number[] }[] = []
  // Equipo Flotas: cada comercial tiene su oportunidad con la empresa, así que el comercial forma
  // parte de la agrupación. Si una fila no lo trae, vale el de la fila anterior de esa empresa y fase.
  const comercialPrevio = new Map<string, string>()

  for (const f of filas) {
    const empresa = texto(f.v.empresa)
    const dealer = texto(f.v.concesionario)
    const faseTxt = texto(f.v.fase)
    const conc = concPorNorm.get(norm(dealer))
    const fase = FASES_TEXTO[norm(faseTxt.replace(/^\d+\.?\s*/, ''))]
    let mal = false
    if (!empresa) {
      error(null, f.n, 'EMPRESA', 'Falta el nombre de la empresa.')
      mal = true
    }
    if (!dealer) {
      error(null, f.n, 'CONCESIONARIO', 'Falta el concesionario.')
      mal = true
    } else if (!conc) {
      error(null, f.n, 'CONCESIONARIO', `«${dealer}» no es un concesionario registrado en la aplicación. Use el nombre de la hoja LISTAS.`)
      mal = true
    }
    if (!faseTxt) {
      error(null, f.n, 'FASE', 'Falta la fase.')
      mal = true
    } else if (fase === undefined) {
      error(null, f.n, 'FASE', `«${faseTxt}» no es una fase válida (${NOMBRES_FASE.join(', ')}).`)
      mal = true
    }
    if (mal) {
      sueltas.push({ empresa: empresa || '(sin empresa)', concesionario: dealer, filas: [f.n] })
      continue
    }
    let clave = `${claveEmpresa(empresa)}|${conc!.fl_concesionarioid}|${fase}`
    if (esFlotas(conc!)) {
      const correo = norm(texto(f.v.comercial)) || comercialPrevio.get(clave) || ''
      comercialPrevio.set(clave, correo)
      clave += `|${correo}`
    }
    const g = grupos.get(clave) ?? { filas: [], empresa, conc, fase, errores: 0 }
    g.filas.push(f)
    grupos.set(clave, g)
  }

  // Empresas y oportunidades que ya existen
  const empresasDeConc = new Map<string, Empresa[]>()
  for (const e of red.empresas) empresasDeConc.set(e._fl_concesionario_value, [...(empresasDeConc.get(e._fl_concesionario_value) ?? []), e])
  const leadsDeEmpresa = new Map<string, Lead[]>()
  for (const l of red.leads) if (l._fl_empresa_value) leadsDeEmpresa.set(l._fl_empresa_value, [...(leadsDeEmpresa.get(l._fl_empresa_value) ?? []), l])
  const cifsUsados = new Set(red.empresas.map((e) => e.fl_cif))
  const sello = `${String(hoy.getFullYear()).slice(2)}${String(hoy.getMonth() + 1).padStart(2, '0')}${String(hoy.getDate()).padStart(2, '0')}`
  let contador = 0
  const provisionalDe = new Map<string, string>()
  const cifProvisional = (empresa: string): string => {
    const k = claveEmpresa(empresa)
    let c = provisionalDe.get(k)
    if (c) return c
    while (!c || cifsUsados.has(c)) c = `IMP${sello}${String(++contador).padStart(3, '0')}`
    provisionalDe.set(k, c)
    cifsUsados.add(c)
    return c
  }
  const abiertaEnArchivo = new Set<string>()

  const oportunidades: OportunidadPlan[] = []
  const descartadas = [...sueltas]

  for (const g of grupos.values()) {
    const conc = g.conc!
    const fase = g.fase!
    const flotas = esFlotas(conc)
    const n0 = g.filas[0].n
    const primero = (clave: ClaveCol) => g.filas.map((f) => texto(f.v[clave])).find((t) => t !== '') ?? ''
    const todos = (clave: ClaveCol) => [...new Set(g.filas.map((f) => texto(f.v[clave])).filter(Boolean))]

    // CIF
    const cifs = [...new Set(todos('cif').map(normalizarCif))]
    let cif = cifs[0] ?? ''
    if (cifs.length > 1) error(g, n0, 'CIF', `${g.empresa}: aparece con varios CIF distintos (${cifs.join(', ')}).`)
    else if (cif && !cifNifValido(cif)) error(g, n0, 'CIF', `${g.empresa}: «${cif}» no tiene formato de CIF / NIF. Corríjalo o deje la celda vacía.`)

    // Empresa existente: por CIF y, si no trae CIF, por nombre
    // En Equipo Flotas solo cuentan las empresas del comercial de la fila: no ve las de los demás.
    const cuentaFlotas = flotas ? usuarioPorCorreo.get(primero('comercial').toLowerCase())?._fl_systemuserid_value : undefined
    const delConc = (empresasDeConc.get(conc.fl_concesionarioid) ?? []).filter((e) => !flotas || (!!cuentaFlotas && e._ownerid_value === cuentaFlotas))
    const existente = cif ? delConc.find((e) => e.fl_cif === cif) : delConc.find((e) => claveEmpresa(e.fl_razonsocial) === claveEmpresa(g.empresa))
    if (existente) {
      aviso(n0, 'EMPRESA', `${g.empresa}: ya existe en ${conc.fl_nombre} (${existente.fl_razonsocial}, ${existente.fl_cif}). La oportunidad se añade a esa empresa.`)
      const suyas = leadsDeEmpresa.get(existente.fl_empresaid) ?? []
      const repetida = suyas.find((l) => l.fl_faseactual === fase)
      if (repetida && flotas) aviso(n0, 'EMPRESA', `${g.empresa}: ya tiene en la aplicación una oportunidad en ${FaseLabel[fase]} (${repetida.fl_numero}). Se creará otra; compruebe que no es la misma.`)
      else if (repetida) error(g, n0, 'EMPRESA', `${g.empresa}: ya tiene en la aplicación una oportunidad en ${FaseLabel[fase]} (${repetida.fl_numero}). No se importa de nuevo.`)
      else if (!flotas && esFaseAbierta(fase) && existente._fl_oportunidadabierta_value)
        error(g, n0, 'FASE', `${g.empresa}: ya tiene una oportunidad en curso en ${conc.fl_nombre}${numeroOportunidadAbierta(existente) ? ` (${numeroOportunidadAbierta(existente)})` : ''}. Solo puede haber una.`)
    }
    if (!flotas && esFaseAbierta(fase)) {
      const k = `${claveEmpresa(g.empresa)}|${conc.fl_concesionarioid}`
      if (abiertaEnArchivo.has(k)) error(g, n0, 'FASE', `${g.empresa}: en el archivo aparece con dos fases en curso distintas en ${conc.fl_nombre}. Solo puede haber una oportunidad en curso.`)
      abiertaEnArchivo.add(k)
    }
    const provisional = !cif && !existente
    if (existente) cif = existente.fl_cif
    else if (provisional) {
      cif = cifProvisional(g.empresa)
      aviso(n0, 'CIF', `${g.empresa}: sin CIF. Se carga con el provisional ${cif}.`)
    }

    // Sede y comercial
    const sedesConc = red.ubicaciones.filter((s) => s._fl_concesionario_value === conc.fl_concesionarioid)
    const asigsConc = red.asignaciones.filter((a) => a._fl_concesionario_value === conc.fl_concesionarioid)
    const lleva = (u: UsuarioApp, s: Ubicacion) => asigsConc.some((a) => a._fl_usuarioapp_value === u.fl_usuarioappid && (!a._fl_ubicacion_value || a._fl_ubicacion_value === s.fl_ubicacionid))
    let sede: Ubicacion | undefined
    const sedeTxt = primero('sede')
    if (todos('sede').length > 1) error(g, n0, 'SEDE', `${g.empresa}: aparece con varias sedes distintas (${todos('sede').join(', ')}).`)
    if (sedeTxt) {
      sede = sedesConc.find((s) => norm(s.fl_nombre) === norm(sedeTxt))
      if (!sede) error(g, n0, 'SEDE', `«${sedeTxt}» no es una sede de ${conc.fl_nombre}. Use el nombre de la hoja LISTAS o deje la celda vacía.`)
    }
    let comercial: UsuarioApp | undefined
    let equipoId: string | undefined
    const correo = primero('comercial').toLowerCase()
    if (todos('comercial').length > 1) error(g, n0, 'COMERCIAL (CORREO)', `${g.empresa}: aparece con varios comerciales distintos.`)
    if (correo) {
      const u = usuarioPorCorreo.get(correo)
      if (!activo(u)) error(g, n0, 'COMERCIAL (CORREO)', `«${correo}» no es un usuario activo de Ebro Business.`)
      else if (!asigsConc.some((a) => a._fl_usuarioapp_value === u.fl_usuarioappid)) error(g, n0, 'COMERCIAL (CORREO)', `${u.fl_nombre} no lleva ninguna sede de ${conc.fl_nombre}.`)
      else if (sede && !lleva(u, sede)) error(g, n0, 'COMERCIAL (CORREO)', `${u.fl_nombre} no lleva la sede ${sede.fl_nombre}.`)
      else if (flotas && !u._fl_systemuserid_value) error(g, n0, 'COMERCIAL (CORREO)', `${u.fl_nombre} todavía no tiene cuenta en la aplicación: no se le pueden asignar oportunidades de Equipo Flotas.`)
      else {
        comercial = u
        sede ??= sedesConc.find((s) => lleva(u, s))
      }
    } else if (flotas) {
      error(g, n0, 'COMERCIAL (CORREO)', `${g.empresa}: en «Equipo Flotas» hay que indicar el correo del comercial.`)
    } else {
      // Sin comercial: queda a la vista de todos los que llevan la sede indicada o, si no se
      // indica, de todo el concesionario. Cualquiera de ellos puede asignársela después.
      const sedeIndicada = !!sede
      sede ??= sedesConc[0]
      const equipo = sedeIndicada ? sede?._fl_equipo_value : (conc._fl_equipo_value ?? sede?._fl_equipo_value)
      if (!equipo) error(g, n0, 'COMERCIAL (CORREO)', `${g.empresa}: ${conc.fl_nombre} no admite oportunidades sin comercial. Indique el correo del comercial.`)
      else {
        if (!sedeIndicada) equipoId = equipo
        const quienes = asigsConc.filter((a) => activo(usuarioPorId.get(a._fl_usuarioapp_value)) && (!sedeIndicada || !a._fl_ubicacion_value || a._fl_ubicacion_value === sede?.fl_ubicacionid))
        const n = new Set(quienes.map((a) => a._fl_usuarioapp_value)).size
        aviso(
          n0,
          'COMERCIAL (CORREO)',
          `${g.empresa}: queda «Sin comercial». La verán los usuarios de ${sedeIndicada ? sede?.fl_nombre : `todo ${conc.fl_nombre}`} (${n} ahora mismo)${n === 0 ? ': hasta que haya alguno, solo el equipo de ventas' : ''}.`,
        )
      }
    }
    if (!sede && g.errores === 0) error(g, n0, 'SEDE', `${conc.fl_nombre} no tiene sedes activas.`)

    // Fecha: la más antigua del grupo
    const fechas: string[] = []
    for (const f of g.filas) {
      if (texto(f.v.fecha) === '') continue
      const d = leerFecha(f.v.fecha)
      if (!d) error(g, f.n, 'FECHA', `«${texto(f.v.fecha)}» no es una fecha. Escríbala como día/mes/año.`)
      else {
        if (d > hoyIso) aviso(f.n, 'FECHA', `La fecha ${d.split('-').reverse().join('/')} es posterior a hoy. Compruebe que el día y el mes no están cambiados.`)
        else if (d < '2020-01-01') aviso(f.n, 'FECHA', `La fecha ${d.split('-').reverse().join('/')} es muy antigua. Compruebe el año.`)
        fechas.push(d)
      }
    }
    const distintas = [...new Set(fechas)].sort()
    if (distintas.length > 1) aviso(n0, 'FECHA', `${g.empresa}: varias fechas en sus filas; se usa la más antigua (${distintas[0].split('-').reverse().join('/')}).`)
    if (!distintas.length) aviso(n0, 'FECHA', `${g.empresa}: sin fecha. Se pone la de hoy.`)
    const fecha = distintas[0] ?? hoyIso

    // Modelos
    const lineas: LineaPlan[] = []
    for (const f of g.filas) {
      const mTxt = texto(f.v.modelo)
      const unidades = leerNumero(f.v.unidades)
      const pct = (clave: 'dConc' | 'dMarca', cabecera: string): number | null => {
        const n = leerNumero(f.v[clave])
        if (n === null) return null
        if (n === 'mal') {
          error(g, f.n, cabecera, `«${texto(f.v[clave])}» no es un porcentaje. Escriba solo el número (12 para un 12 %).`)
          return null
        }
        // Una celda con formato de porcentaje llega como fracción (0,12).
        const p = Math.round((n > 0 && n < 1 ? n * 100 : n) * 100) / 100
        if (p < 0 || p > 100) {
          error(g, f.n, cabecera, `El descuento ${p} está fuera de 0 a 100.`)
          return null
        }
        return p
      }
      const dConc = pct('dConc', 'DESCUENTO CONCESIONARIO %')
      const dMarca = pct('dMarca', 'DESCUENTO MARCA %')
      if (!mTxt) {
        if (unidades !== null || dConc !== null || dMarca !== null) aviso(f.n, 'MODELO', 'Fila sin modelo: sus unidades y descuentos no se cargan.')
        continue
      }
      const modelo = modeloPorNorm.get(norm(mTxt))
      if (!modelo) {
        error(g, f.n, 'MODELO', `«${mTxt}» no está en el catálogo de modelos. Use el nombre de la hoja LISTAS.`)
        continue
      }
      let cantidad: number | null = null
      if (unidades === 'mal') error(g, f.n, 'UNIDADES', `«${texto(f.v.unidades)}» no es un número. Sin rangos: escriba una sola cifra.`)
      else if (unidades !== null) {
        if (!Number.isInteger(unidades) || unidades < 1) error(g, f.n, 'UNIDADES', `Las unidades (${unidades}) tienen que ser un número entero de 1 o más.`)
        else cantidad = unidades
      }
      if (dConc !== null && dMarca !== null && dConc + dMarca > 100) error(g, f.n, 'DESCUENTO MARCA %', `Los dos descuentos suman ${dConc + dMarca}: no pueden pasar de 100.`)
      if (lineas.some((l) => l.modelo.fl_modeloid === modelo.fl_modeloid)) aviso(f.n, 'MODELO', `${g.empresa}: ${modelo.fl_nombre} aparece dos veces; se cargan las dos filas.`)
      let tipo: number | undefined
      const tipoTxt = texto(f.v.tipoVehiculo)
      if (flotas && tipoTxt) {
        tipo = valorDeLista(TipoVehiculoLabel, tipoTxt)
        if (tipo === undefined) error(g, f.n, 'VN / VO', `«${tipoTxt}» no es un valor admitido (VN o VO).`)
      }
      lineas.push({ modelo, cantidad, dConc, dMarca, tipo })
    }
    if (!lineas.length) aviso(n0, 'MODELO', `${g.empresa}: sin modelos. La oportunidad se carga sin ellos.`)

    // Resto de la ficha: se toma el primer valor que aparezca en las filas de la oportunidad.
    const extra: Record<string, string | number | boolean> = {}
    const filaCon = (clave: ClaveCol) => g.filas.find((f) => texto(f.v[clave]) !== '')
    const textoA = (clave: ClaveCol, campo: string) => {
      if (primero(clave)) extra[campo] = primero(clave)
    }
    const fechaA = (clave: ClaveCol, campo: string, cabecera: string) => {
      const f = filaCon(clave)
      if (!f) return
      const d = leerFecha(f.v[clave])
      if (!d) error(g, f.n, cabecera, `«${texto(f.v[clave])}» no es una fecha. Escríbala como día/mes/año.`)
      else extra[campo] = d
    }
    const listaA = (clave: ClaveCol, campo: string, cabecera: string, labels: Record<number, string>) => {
      const f = filaCon(clave)
      if (!f) return
      const n = valorDeLista(labels, texto(f.v[clave]))
      if (n === undefined) error(g, f.n, cabecera, `«${texto(f.v[clave])}» no es un valor admitido (${Object.values(labels).join(', ')}).`)
      else extra[campo] = n
    }
    const fVeh = filaCon('vehiculosActuales')
    if (fVeh) {
      const n = leerNumero(fVeh.v.vehiculosActuales)
      if (n === 'mal' || n === null || !Number.isInteger(n) || n < 0) error(g, fVeh.n, 'VEHÍCULOS ACTUALES', `«${texto(fVeh.v.vehiculosActuales)}» no es un número entero.`)
      else extra.fl_numvehiculosactuales = n
    }
    textoA('marcasActuales', 'fl_marcasactuales')
    textoA('actividad', 'fl_actividadeconomica')
    listaA('financiacion', 'fl_modofinanciacionactual', 'FINANCIACIÓN ACTUAL', ModoFinanciacionLabel)
    fechaA('vencimiento', 'fl_vencimientocontratosactuales', 'VENCIMIENTO CONTRATOS')
    listaA('plazo', 'fl_plazoestimadodecision', 'PLAZO DE DECISIÓN', PlazoDecisionLabel)
    textoA('requisitos', 'fl_requisitos')
    textoA('condiciones', 'fl_ofertacondiciones')
    textoA('ultimaAccion', 'fl_ultimaaccionrealizada')
    textoA('proximaAccion', 'fl_proximaaccion')
    fechaA('fechaProximaAccion', 'fl_fechaproximaaccion', 'FECHA PRÓXIMA ACCIÓN')
    // Canal de venta, buyback y VN / VO: solo Equipo Flotas.
    if (flotas) {
      listaA('canal', 'fl_canalventa', 'CANAL DE VENTA', CanalVentaLabel)
      if (!filaCon('canal')) aviso(n0, 'CANAL DE VENTA', `${g.empresa}: sin canal de venta. Queda como dato pendiente.`)
      const fB = filaCon('buyback')
      if (fB) {
        const b = norm(texto(fB.v.buyback))
        if (['si', 's', 'x', 'true', '1'].includes(b)) extra.fl_buyback = true
        else if (['no', 'n', 'false', '0'].includes(b)) extra.fl_buyback = false
        else error(g, fB.n, 'BUYBACK', `«${texto(fB.v.buyback)}» no es un valor admitido (Sí o No).`)
      }
    } else if (filaCon('canal') || filaCon('buyback') || filaCon('tipoVehiculo')) {
      aviso(n0, 'CANAL DE VENTA', `${g.empresa}: CANAL DE VENTA, BUYBACK y VN / VO solo se utilizan en Equipo Flotas; en ${conc.fl_nombre} se ignoran.`)
    }

    const email = primero('email')
    if (email && !emailValido(email)) aviso(n0, 'E-MAIL', `${g.empresa}: «${email}» no parece un correo válido; se carga tal cual.`)

    if (g.errores > 0 || !sede) {
      descartadas.push({ empresa: g.empresa, concesionario: conc.fl_nombre, filas: g.filas.map((f) => f.n) })
      continue
    }
    oportunidades.push({
      empresa: g.empresa,
      cif,
      cifProvisional: provisional,
      empresaExistente: existente,
      concesionario: conc,
      flotas,
      sede,
      comercial,
      equipoId,
      fase,
      fecha,
      lineas,
      responsable: primero('responsable'),
      telefono: primero('telefono'),
      email,
      competidores: todos('competidores').join(', '),
      comentarios: todos('comentarios').join(' · '),
      extra,
      filas: g.filas.map((f) => f.n),
    })
  }

  // De lo que no se va a cargar solo interesan los fallos: sus avisos ("se asigna a...") sobran.
  const filasMalas = new Set(descartadas.flatMap((d) => d.filas))
  const utiles = incidencias.filter((i) => i.nivel === 'error' || i.fila === null || !filasMalas.has(i.fila)).sort((a, b) => (a.fila ?? 0) - (b.fila ?? 0))
  return { ...base, incidencias: utiles, oportunidades, descartadas, bloqueada: false }
}

// ---------------------------------------------------------------- carga

export interface ResultadoImportacion {
  importacionId: string
  creadas: { numero: string; empresa: string }[]
  fallidas: { empresa: string; motivo: string }[]
}

/** Crea la importación y sus oportunidades. Lo que falle se devuelve sin parar el resto. */
export async function ejecutarImportacion(
  v: Verificacion,
  nombre: string,
  usuario: UsuarioApp,
  onProgreso: (hechas: number, total: number) => void,
): Promise<ResultadoImportacion> {
  const importacionId = await createRecord(Tables.Importacion, {
    fl_nombre: nombre.trim().slice(0, 200),
    fl_tipo: TipoImportacion.Excel,
    fl_fecha: new Date().toISOString(),
    fl_archivo: v.archivo.slice(0, 200),
    fl_realizadapor: usuario.fl_nombre,
    fl_numoportunidades: 0,
  })
  const creadas: ResultadoImportacion['creadas'] = []
  const fallidas: ResultadoImportacion['fallidas'] = []
  // A nombre de otro (equipo o persona): si no deja al crear, se crea y después se asigna.
  const crearCon = async (tabla: string, item: Record<string, unknown>, dueno: Record<string, unknown> | null): Promise<string> => {
    if (!dueno) return createRecord(tabla, item)
    try {
      return await createRecord(tabla, { ...item, ...dueno })
    } catch {
      const id = await createRecord(tabla, item)
      await updateRecord(tabla, id, dueno).catch(() => undefined)
      return id
    }
  }
  const empresaCreada = new Map<string, string>()

  let hechas = 0
  for (const o of v.oportunidades) {
    try {
      const concId = o.concesionario.fl_concesionarioid
      const dueno = o.equipoId
        ? propietarioEquipo(o.equipoId)
        : o.sede._fl_equipo_value
          ? propietarioEquipo(o.sede._fl_equipo_value)
          : o.comercial?._fl_systemuserid_value
          ? { 'ownerid@odata.bind': `/systemusers(${o.comercial._fl_systemuserid_value})` }
          : null

      // En Equipo Flotas cada comercial tiene su empresa, aunque el CIF sea el mismo.
      const claveEmp = `${concId}|${o.cif}|${o.flotas ? (o.comercial?.fl_usuarioappid ?? '') : ''}`
      const ex = o.empresaExistente
      if (ex) {
        // El contacto se ve desde la empresa: lo que traiga el Excel rellena lo que le falte.
        const contacto = {
          ...(!ex.fl_nombreresponsable && o.responsable ? { fl_nombreresponsable: o.responsable } : {}),
          ...(!ex.fl_telefonocorporativo && o.telefono ? { fl_telefonocorporativo: o.telefono } : {}),
          ...(!ex.fl_emailcorporativo && o.email ? { fl_emailcorporativo: o.email } : {}),
        }
        if (Object.keys(contacto).length) await updateRecord(Tables.Empresa, ex.fl_empresaid, contacto).catch(() => undefined)
      }
      let empresaId = ex?.fl_empresaid ?? empresaCreada.get(claveEmp)
      if (!empresaId) {
        empresaId = await crearCon(
          Tables.Empresa,
          {
            fl_razonsocial: o.empresa,
            fl_cif: o.cif,
            fl_estado: EstadoEmpresa.ClientePotencial,
            ...(o.responsable ? { fl_nombreresponsable: o.responsable } : {}),
            ...(o.telefono ? { fl_telefonocorporativo: o.telefono } : {}),
            ...(o.email ? { fl_emailcorporativo: o.email } : {}),
            'fl_concesionario@odata.bind': `/${Tables.Concesionario}(${concId})`,
          },
          o.concesionario._fl_equipo_value ? propietarioEquipo(o.concesionario._fl_equipo_value) : dueno,
        )
        empresaCreada.set(claveEmp, empresaId)
      }

      const falsas = o.lineas.map((l) => ({ fl_cantidad: l.cantidad ?? 0, fl_descuentoconcesionario: l.dConc, fl_descuentoventas: l.dMarca }) as LineaOportunidad)
      const resumen = resumenDescuentos(falsas)
      const unidades = o.lineas.reduce((a, l) => a + (l.cantidad ?? 0), 0)
      const leadId = await crearCon(
        Tables.Lead,
        {
          fl_razonsocial: o.empresa,
          fl_cif: o.cif,
          fl_nombreresponsable: o.responsable,
          fl_telefonocorporativo: o.telefono,
          fl_emailcorporativo: o.email,
          fl_fechaprimercontacto: o.fecha,
          ...o.extra,
          // Las condiciones las carga ventas: no quedan como pendientes de revisar.
          ...(o.extra.fl_ofertacondiciones ? { fl_condicionesrevisadas: true } : {}),
          fl_faseactual: o.fase,
          ...(o.comercial ? { fl_comercialresponsable: o.comercial.fl_nombre, 'fl_comercial@odata.bind': `/${Tables.UsuarioApp}(${o.comercial.fl_usuarioappid})` } : {}),
          ...(o.competidores ? { fl_competidoresdetectados: o.competidores } : {}),
          ...(o.fase === Fase.Perdido ? { fl_motivoperdida: o.comentarios || 'Importación: oportunidad perdida' } : o.comentarios ? { fl_observaciones: o.comentarios } : {}),
          ...(o.lineas.length ? { fl_modelosinteres: o.lineas.map((l) => l.modelo.fl_nombre).join(', ') } : {}),
          ...(unidades ? { fl_numvehiculosrenovarampliar: unidades } : {}),
          ...(resumen.concesionario !== null ? { fl_descuentoconcesionario: resumen.concesionario } : {}),
          ...(resumen.ventas !== null ? { fl_descuentoventas: resumen.ventas } : {}),
          'fl_empresa@odata.bind': `/${Tables.Empresa}(${empresaId})`,
          'fl_ubicacion@odata.bind': `/${Tables.Ubicacion}(${o.sede.fl_ubicacionid})`,
          'fl_concesionario@odata.bind': `/${Tables.Concesionario}(${concId})`,
          'fl_creadopor@odata.bind': `/${Tables.UsuarioApp}(${usuario.fl_usuarioappid})`,
          'fl_importacion@odata.bind': `/${Tables.Importacion}(${importacionId})`,
        },
        dueno,
      )
      const numero = (await getRecord<Pick<Lead, 'fl_numero'>>(Tables.Lead, leadId, 'fl_numero'))?.fl_numero ?? ''

      for (const l of o.lineas) {
        await crearCon(
          Tables.LineaOportunidad,
          {
            fl_titulo: l.cantidad ? `${l.modelo.fl_nombre} x${l.cantidad}` : l.modelo.fl_nombre,
            ...(l.cantidad ? { fl_cantidad: l.cantidad } : {}),
            ...(l.dConc !== null ? { fl_descuentoconcesionario: l.dConc } : {}),
            ...(l.dMarca !== null ? { fl_descuentoventas: l.dMarca } : {}),
            ...(l.tipo !== undefined ? { fl_tipovehiculo: l.tipo } : {}),
            'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
            'fl_modelo@odata.bind': `/${Tables.Modelo}(${l.modelo.fl_modeloid})`,
          },
          dueno,
        )
      }
      await crearCon(
        Tables.FaseHistorico,
        {
          fl_titulo: `${numero || leadId} — ${TITULO_FASE[o.fase]}`,
          fl_fase: o.fase,
          fl_fechainicio: `${o.fecha}T09:00:00Z`,
          fl_esactual: true,
          'fl_lead@odata.bind': `/${Tables.Lead}(${leadId})`,
        },
        dueno,
      )
      // La empresa, como al cambiar de fase en la app: su oportunidad en curso o ya cliente.
      if (esFaseAbierta(o.fase)) await marcarOportunidadAbierta(empresaId, leadId)
      else if (o.fase === Fase.Cierre || o.fase === Fase.Entrega) await updateRecord(Tables.Empresa, empresaId, { fl_estado: EstadoEmpresa.Cliente })
      creadas.push({ numero, empresa: o.empresa })
    } catch (e) {
      fallidas.push({ empresa: `${o.empresa} (${o.concesionario.fl_nombre})`, motivo: e instanceof Error ? e.message : 'Error desconocido' })
    }
    onProgreso(++hechas, v.oportunidades.length)
  }
  await updateRecord(Tables.Importacion, importacionId, { fl_numoportunidades: creadas.length }).catch(() => undefined)
  return { importacionId, creadas, fallidas }
}
