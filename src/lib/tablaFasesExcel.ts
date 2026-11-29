import ExcelJS from 'exceljs'

// Exporta a Excel (.xlsx real, con formato) la tabla de oportunidades por fase del inicio de
// ventas, tal y como se ve en pantalla: mismas filas, mismo desglose y mismos filtros.
// Se carga solo al pulsar el botón (import dinámico), porque exceljs pesa mucho.

export interface FilaTablaExcel {
  nombre: string
  total: number
  /** Un valor por columna de `columnas`, en el mismo orden. Vacío o 0 = celda en blanco. */
  valores: (number | undefined)[]
  /** 0 = fila de grupo (subtotal, en negrita); 1 = fila de detalle, sangrada. */
  nivel: 0 | 1
}

export interface TablaFasesExcel {
  titulo: string
  /** Líneas bajo el título: periodo, vista y filtros aplicados. */
  detalles: string[]
  columnaPrincipal: string
  columnaTotal: string
  /** Columnas de fase; `color` es el tinte de la cabecera, como '#e8eef7'. */
  columnas: { label: string; color?: string }[]
  filas: FilaTablaExcel[]
  /** Fila final de totales (opcional). */
  total?: Omit<FilaTablaExcel, 'nivel'>
  nombreArchivo: string
}

const NEGRO = 'FF1D1D1B'
const BLANCO = 'FFFFFFFF'
const GRIS_FONDO = 'FFF7F6F4'
const GRIS_BORDE = 'FFE9E7E2'
const GRIS_TEXTO = 'FF76746E'
const FUENTE = 'Segoe UI'

const argb = (hex: string) => 'FF' + hex.replace('#', '').toUpperCase()
const relleno = (color: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: color } })
const borde = (color = GRIS_BORDE): Partial<ExcelJS.Borders> => {
  const lado = { style: 'thin' as const, color: { argb: color } }
  return { top: lado, bottom: lado, left: lado, right: lado }
}

export async function exportarTablaFasesExcel(t: TablaFasesExcel): Promise<void> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Ebro Business'
  wb.created = new Date()

  const numColumnas = 2 + t.columnas.length
  const filaCabecera = t.detalles.length + 3 // título + detalles + una fila en blanco
  const hoja = wb.addWorksheet('Oportunidades', {
    views: [{ state: 'frozen', xSplit: 1, ySplit: filaCabecera, showGridLines: false }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  })

  const masLargo = Math.max(t.columnaPrincipal.length, ...t.filas.map((f) => f.nombre.length + (f.nivel ? 4 : 0)))
  hoja.getColumn(1).width = Math.min(48, Math.max(26, masLargo + 4))
  hoja.getColumn(2).width = 13
  t.columnas.forEach((c, i) => (hoja.getColumn(3 + i).width = Math.max(13, c.label.length + 4)))

  // Título y detalles
  hoja.mergeCells(1, 1, 1, numColumnas)
  const titulo = hoja.getCell(1, 1)
  titulo.value = t.titulo
  titulo.font = { name: FUENTE, size: 15, bold: true, color: { argb: NEGRO } }
  titulo.alignment = { vertical: 'middle' }
  hoja.getRow(1).height = 26
  t.detalles.forEach((linea, i) => {
    hoja.mergeCells(2 + i, 1, 2 + i, numColumnas)
    const celda = hoja.getCell(2 + i, 1)
    celda.value = linea
    celda.font = { name: FUENTE, size: 10, color: { argb: GRIS_TEXTO } }
  })

  // Cabecera
  const cabecera = hoja.getRow(filaCabecera)
  cabecera.height = 24
  const titulos = [t.columnaPrincipal, t.columnaTotal, ...t.columnas.map((c) => c.label)]
  titulos.forEach((texto, i) => {
    const celda = cabecera.getCell(i + 1)
    const color = i >= 2 ? t.columnas[i - 2].color : undefined
    celda.value = texto
    celda.font = { name: FUENTE, size: 10.5, bold: true, color: { argb: color ? NEGRO : BLANCO } }
    celda.fill = relleno(color ? argb(color) : NEGRO)
    celda.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'center', indent: i === 0 ? 1 : 0 }
    celda.border = borde(color ? GRIS_BORDE : NEGRO)
  })

  // Filas
  const pintar = (numFila: number, f: Omit<FilaTablaExcel, 'nivel'>, estilo: 'grupo' | 'detalle' | 'total') => {
    const fila = hoja.getRow(numFila)
    fila.height = estilo === 'detalle' ? 19 : 21
    const valores = [f.nombre, f.total, ...f.valores]
    valores.forEach((v, i) => {
      const celda = fila.getCell(i + 1)
      celda.value = i === 0 ? v : v || null
      const negrita = estilo !== 'detalle' || i === 1
      celda.font = {
        name: FUENTE,
        size: 10.5,
        bold: negrita,
        color: { argb: estilo === 'total' ? BLANCO : estilo === 'detalle' && i === 0 ? GRIS_TEXTO : NEGRO },
      }
      if (estilo === 'total') celda.fill = relleno(NEGRO)
      else if (estilo === 'grupo') celda.fill = relleno(GRIS_FONDO)
      celda.alignment = { vertical: 'middle', horizontal: i === 0 ? 'left' : 'center', indent: i === 0 ? (estilo === 'detalle' ? 3 : 1) : 0 }
      celda.border = borde(estilo === 'total' ? NEGRO : GRIS_BORDE)
      if (i > 0) celda.numFmt = '0'
    })
  }
  let n = filaCabecera + 1
  for (const f of t.filas) pintar(n++, f, f.nivel === 0 ? 'grupo' : 'detalle')
  if (t.total) pintar(n++, t.total, 'total')

  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${t.nombreArchivo}.xlsx`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
