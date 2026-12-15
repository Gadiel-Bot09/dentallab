// src/lib/inventario-inicial-excel.ts
// Generación de plantilla oficial Excel (.xlsx) y parser/validador para
// Carga Masiva de Inventario Inicial / Saldo Inicial de Corte en Farmacia.
import ExcelJS from 'exceljs'
import type { TipoItemInventario } from '@/lib/inventario-tipos'
import type { MaterialSearchOption } from '@/app/(interno)/_components/InsumoSearchSelect'
import type { Proveedor } from '@/types/farmacia'

export interface SaldoInicialDraftRow {
  rowKey: string
  /** Si coincide con catálogo existente */
  material_id: string | null
  codigo_existente: string | null
  tipo_item: TipoItemInventario
  nombre: string
  categoria_id: string
  unidad_medida_id: string
  cantidad: number
  costo_unitario: number
  proveedor_nombre: string
  numero_lote: string
  fecha_vencimiento: string // 'YYYY-MM-DD' o ''
  solo_agotar_existencia: boolean
  observaciones: string
  /** Metadatos de validación para vista previa */
  es_nuevo_catalogo: boolean
  errores: string[]
  origen_fila?: number
}

function normalizeText(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function cellToString(val: ExcelJS.CellValue): string {
  if (val == null) return ''
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'number') return String(val)
  if (typeof val === 'boolean') return val ? 'Si' : 'No'
  if (val instanceof Date) {
    const y = val.getUTCFullYear()
    const m = String(val.getUTCMonth() + 1).padStart(2, '0')
    const d = String(val.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result != null) return cellToString(val.result)
    if ('text' in val && typeof val.text === 'string') return val.text.trim()
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim()
    }
  }
  return String(val).trim()
}

function parseNumberCOP(val: ExcelJS.CellValue): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  let raw = cellToString(val).replace(/[$\s]/g, '')
  if (!raw) return NaN
  // Manejar formatos colombianos: "15.500" -> 15500, "15.500,50" -> 15500.50, "15,500.50" -> 15500.50
  const hasDot = raw.includes('.')
  const hasComma = raw.includes(',')
  if (hasDot && hasComma) {
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      raw = raw.replace(/\./g, '').replace(',', '.')
    } else {
      raw = raw.replace(/,/g, '')
    }
  } else if (hasDot && /^\d{1,3}(\.\d{3})+$/.test(raw)) {
    raw = raw.replace(/\./g, '')
  } else if (hasComma && /^\d{1,3}(,\d{3})+$/.test(raw)) {
    raw = raw.replace(/,/g, '')
  } else if (hasComma) {
    raw = raw.replace(',', '.')
  }
  const n = Number(raw)
  return Number.isFinite(n) ? n : NaN
}

function parseDateIso(val: ExcelJS.CellValue): { iso: string; valid: boolean } {
  if (val == null || val === '') return { iso: '', valid: true }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getUTCFullYear()
    const m = String(val.getUTCMonth() + 1).padStart(2, '0')
    const d = String(val.getUTCDate()).padStart(2, '0')
    return { iso: `${y}-${m}-${d}`, valid: true }
  }
  const str = cellToString(val)
  if (!str) return { iso: '', valid: true }

  // YYYY-MM-DD
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
      return {
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        valid: true,
      }
    }
    return { iso: str, valid: false }
  }

  // DD/MM/YYYY o DD-MM-YYYY
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(str)) {
    const [d, m, y] = str.split(/[/-]/).map(Number)
    const dt = new Date(y, m - 1, d)
    if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
      return {
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        valid: true,
      }
    }
    return { iso: str, valid: false }
  }

  return { iso: str, valid: false }
}

function parseTipoItem(raw: string): TipoItemInventario {
  const n = normalizeText(raw)
  if (n.startsWith('med')) return 'medicamento'
  if (n.startsWith('mat')) return 'material'
  return 'insumo'
}

function parseBoolSiNo(raw: string): boolean {
  const n = normalizeText(raw)
  return ['si', 's', 'yes', 'y', 'true', '1', 'x'].includes(n)
}

export function validateSaldoInicialRow(row: SaldoInicialDraftRow): string[] {
  const errores: string[] = []
  if (!row.nombre.trim()) {
    errores.push('Falta nombre del insumo')
  }
  if (!Number.isFinite(row.cantidad) || row.cantidad <= 0) {
    errores.push('Cantidad debe ser mayor a 0')
  }
  if (!Number.isFinite(row.costo_unitario) || row.costo_unitario < 0) {
    errores.push('Precio unitario inválido')
  }
  if (!row.proveedor_nombre.trim()) {
    errores.push('Falta proveedor')
  }
  if (row.es_nuevo_catalogo && (!row.categoria_id || !row.unidad_medida_id)) {
    errores.push('Seleccione categoría y unidad para crear insumo nuevo')
  }
  if (row.fecha_vencimiento) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.fecha_vencimiento)) {
      errores.push('Fecha de vencimiento inválida (use AAAA-MM-DD)')
    } else {
      const today = new Date()
      const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
      if (row.fecha_vencimiento < todayIso) {
        errores.push('Fecha ya vencida: retírelo físicamente en vez de ingresarlo disponible')
      }
    }
  }
  return errores
}

/** Genera y descarga la plantilla oficial de Excel (.xlsx) para Inventario Inicial */
export async function descargarPlantillaInventarioInicialExcel(params: {
  farmaciaNombre: string
  categorias: { id: string; nombre: string }[]
  unidades: { id: string; nombre: string; abreviatura?: string | null }[]
  proveedores: Proveedor[]
  materiales: MaterialSearchOption[]
}) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'DentalLab Manager'
  workbook.created = new Date()

  // ── HOJA 1: Inventario_Inicial ──────────────────────────────────────────────
  const ws = workbook.addWorksheet('Inventario_Inicial', {
    views: [{ state: 'frozen', ySplit: 4 }],
  })

  ws.mergeCells('A1:L1')
  const title = ws.getCell('A1')
  title.value = `DENTALLAB — PLANTILLA DE INVENTARIO INICIAL / SALDO DE CORTE (${params.farmaciaNombre})`
  title.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } }
  title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4C1D95' } }
  title.alignment = { vertical: 'middle', horizontal: 'center' }
  ws.getRow(1).height = 28

  ws.mergeCells('A2:L2')
  const hint = ws.getCell('A2')
  hint.value =
    'Diligencia desde la fila 5. Campos con (*) son obligatorios. Si el insumo ya existe, pon su código en A o escribe su nombre exacto; si es nuevo, se creará automáticamente con código INS/MED/MAT. Borra o sobrescribe las filas de ejemplo.'
  hint.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF334155' } }
  hint.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3E8FF' } }
  hint.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true }
  ws.getRow(2).height = 24

  ws.addRow([]) // Fila 3 vacía

  const headers = [
    'Codigo_Existente (Opc.)',
    'Tipo (Insumo/Medicamento/Material)',
    'Nombre_Insumo *',
    'Categoria',
    'Unidad',
    'Cantidad_Fisica *',
    'Costo_Unitario_COP *',
    'Proveedor *',
    'Numero_Lote (Opc.)',
    'Fecha_Vencimiento (AAAA-MM-DD Opc.)',
    'Solo_Hasta_Agotar (Si/No)',
    'Observaciones (Opc.)',
  ]

  const headerRow = ws.addRow(headers) // Fila 4
  headerRow.height = 26
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } }
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF475569' } },
      bottom: { style: 'medium', color: { argb: 'FF7C3AED' } },
      left: { style: 'thin', color: { argb: 'FF475569' } },
      right: { style: 'thin', color: { argb: 'FF475569' } },
    }
  })

  const defaultCat = params.categorias[0]?.nombre || 'Otros'
  const defaultUni = params.unidades[0]?.nombre || 'Unidades'
  const defaultProv = params.proveedores[0]?.razon_social || 'Depósito Dental S.A.'

  // Fila de ejemplo (clara y fácil de borrar o reemplazar)
  const ejemploRow = ws.addRow([
    '',
    'Insumo',
    'EJEMPLO — Guantes Nitrilo Talla M (Borrar esta fila)',
    defaultCat,
    defaultUni,
    15,
    24500,
    defaultProv,
    'SALDO-INI-01',
    '',
    'Si',
    'Existencia física previa al sistema',
  ])
  ejemploRow.eachCell((cell) => {
    cell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF64748B' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } }
  })
  ejemploRow.getCell(6).numFmt = '#,##0.##'
  ejemploRow.getCell(7).numFmt = '"$"#,##0'

  const colWidths = [20, 26, 40, 20, 16, 16, 20, 28, 18, 22, 22, 32]
  ws.columns.forEach((col, i) => {
    col.width = colWidths[i] ?? 20
  })

  // ── HOJA 2: Catalogos_y_Guia ────────────────────────────────────────────────
  const wsCat = workbook.addWorksheet('Catalogos_y_Guia')
  wsCat.addRow(['CATEGORÍAS DISPONIBLES', 'UNIDADES DE MEDIDA', 'PROVEEDORES REGISTRADOS', 'CÓDIGO EXISTENTE', 'INSUMO YA EN CATÁLOGO'])
  wsCat.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } }
  })

  const maxRows = Math.max(
    params.categorias.length,
    params.unidades.length,
    params.proveedores.length,
    params.materiales.length,
    1
  )

  for (let i = 0; i < maxRows; i++) {
    wsCat.addRow([
      params.categorias[i]?.nombre || '',
      params.unidades[i]?.nombre || '',
      params.proveedores[i]?.razon_social || '',
      params.materiales[i]?.codigo || '',
      params.materiales[i]?.nombre || '',
    ])
  }

  wsCat.columns = [
    { width: 26 },
    { width: 22 },
    { width: 32 },
    { width: 18 },
    { width: 42 },
  ]

  // Validaciones desplegables en filas 5..300 de Hoja 1
  const catEnd = Math.max(params.categorias.length + 1, 2)
  const uniEnd = Math.max(params.unidades.length + 1, 2)
  for (let r = 5; r <= 300; r++) {
    ws.getCell(`B${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"Insumo,Medicamento,Material"'],
    }
    if (params.categorias.length > 0) {
      ws.getCell(`D${r}`).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`=Catalogos_y_Guia!$A$2:$A$${catEnd}`],
      }
    }
    if (params.unidades.length > 0) {
      ws.getCell(`E${r}`).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`=Catalogos_y_Guia!$B$2:$B$${uniEnd}`],
      }
    }
    ws.getCell(`K${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"Si,No"'],
    }
    if (r > 5) {
      ws.getCell(`F${r}`).numFmt = '#,##0.##'
      ws.getCell(`G${r}`).numFmt = '"$"#,##0'
    }
  }

  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = window.URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `Plantilla_Inventario_Inicial_DentalLab.xlsx`
  a.click()
  window.URL.revokeObjectURL(url)
}

/** Parsea un archivo Excel (.xlsx) subido por el usuario y genera filas validadas para vista previa */
export async function parsearArchivoInventarioInicialExcel(
  file: File,
  catalogos: {
    materiales: MaterialSearchOption[]
    categorias: { id: string; nombre: string }[]
    unidades: { id: string; nombre: string; abreviatura?: string | null }[]
  }
): Promise<{ rows: SaldoInicialDraftRow[]; warning?: string }> {
  const buffer = await file.arrayBuffer()
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)

  const ws =
    workbook.getWorksheet('Inventario_Inicial') ||
    workbook.worksheets[0]

  if (!ws) {
    throw new Error('El archivo Excel no contiene hojas legibles.')
  }

  // Índices de búsqueda rápida en catálogos existentes
  const matByCode = new Map<string, MaterialSearchOption>()
  const matByName = new Map<string, MaterialSearchOption>()
  for (const m of catalogos.materiales) {
    matByCode.set(normalizeText(m.codigo), m)
    matByName.set(normalizeText(m.nombre), m)
  }

  const catByName = new Map<string, string>()
  for (const c of catalogos.categorias) {
    catByName.set(normalizeText(c.nombre), c.id)
  }
  const defaultCatId = catalogos.categorias[0]?.id || ''

  const uniByName = new Map<string, string>()
  for (const u of catalogos.unidades) {
    uniByName.set(normalizeText(u.nombre), u.id)
    if (u.abreviatura) uniByName.set(normalizeText(u.abreviatura), u.id)
  }
  const defaultUniId = catalogos.unidades[0]?.id || ''

  // Detectar dinámicamente la fila de encabezados (busca fila que contenga "nombre" y "cantidad")
  let headerRowNum = -1
  const colIdx: Record<string, number> = {}

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (headerRowNum !== -1 || rowNumber > 15) return
    const tempMap: Record<string, number> = {}
    row.eachCell((cell, colNumber) => {
      const h = normalizeText(cellToString(cell.value))
      if (!h) return
      if (h.includes('codigo')) tempMap.codigo = colNumber
      else if (h.startsWith('tipo')) tempMap.tipo = colNumber
      else if (h.includes('nombre') || h.includes('insumo') || h.includes('medicamento') || h.includes('producto')) {
        if (!tempMap.nombre) tempMap.nombre = colNumber
      } else if (h.includes('categoria')) tempMap.categoria = colNumber
      else if (h.includes('unidad')) tempMap.unidad = colNumber
      else if (h.includes('cantidad') || h.includes('cant') || h.includes('saldo') || h.includes('existencia')) {
        if (!tempMap.cantidad) tempMap.cantidad = colNumber
      } else if (h.includes('costo') || h.includes('precio') || h.includes('valor')) {
        if (!tempMap.costo) tempMap.costo = colNumber
      } else if (h.includes('proveedor')) tempMap.proveedor = colNumber
      else if (h.includes('lote')) tempMap.lote = colNumber
      else if (h.includes('venc') || h.includes('caduc')) tempMap.vencimiento = colNumber
      else if (h.includes('agotar') || h.includes('unico uso') || h.includes('no reponer')) tempMap.solo_agotar = colNumber
      else if (h.includes('observ') || h.includes('nota')) tempMap.observaciones = colNumber
    })

    if (tempMap.nombre && tempMap.cantidad) {
      headerRowNum = rowNumber
      Object.assign(colIdx, tempMap)
    }
  })

  if (headerRowNum === -1) {
    throw new Error(
      'No se encontraron las columnas mínimas ("Nombre_Insumo" y "Cantidad_Fisica"). Descarga y usa la plantilla oficial.'
    )
  }

  const rows: SaldoInicialDraftRow[] = []
  let skippedExamples = 0

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowNum) return

    const codigoRaw = colIdx.codigo ? cellToString(row.getCell(colIdx.codigo).value) : ''
    const tipoRaw = colIdx.tipo ? cellToString(row.getCell(colIdx.tipo).value) : ''
    const nombreRaw = colIdx.nombre ? cellToString(row.getCell(colIdx.nombre).value) : ''
    const catRaw = colIdx.categoria ? cellToString(row.getCell(colIdx.categoria).value) : ''
    const uniRaw = colIdx.unidad ? cellToString(row.getCell(colIdx.unidad).value) : ''
    const cantCell = colIdx.cantidad ? row.getCell(colIdx.cantidad).value : null
    const costoCell = colIdx.costo ? row.getCell(colIdx.costo).value : null
    const provRaw = colIdx.proveedor ? cellToString(row.getCell(colIdx.proveedor).value) : ''
    const loteRaw = colIdx.lote ? cellToString(row.getCell(colIdx.lote).value) : ''
    const vtoCell = colIdx.vencimiento ? row.getCell(colIdx.vencimiento).value : null
    const agotarRaw = colIdx.solo_agotar ? cellToString(row.getCell(colIdx.solo_agotar).value) : ''
    const obsRaw = colIdx.observaciones ? cellToString(row.getCell(colIdx.observaciones).value) : ''

    // Saltar filas totalmente vacías
    if (!codigoRaw && !nombreRaw && cantCell == null && !provRaw) return

    // Saltar la fila de ejemplo si el usuario olvidó borrarla
    if (normalizeText(nombreRaw).startsWith('ejemplo')) {
      skippedExamples += 1
      return
    }

    const matched =
      (codigoRaw ? matByCode.get(normalizeText(codigoRaw)) : undefined) ||
      (nombreRaw ? matByName.get(normalizeText(nombreRaw)) : undefined) ||
      null

    const cantidad = parseNumberCOP(cantCell)
    const costo = costoCell == null || costoCell === '' ? 0 : parseNumberCOP(costoCell)
    const parsedDate = parseDateIso(vtoCell)

    const resolvedCatId = (catRaw ? catByName.get(normalizeText(catRaw)) : undefined) || defaultCatId
    const resolvedUniId = (uniRaw ? uniByName.get(normalizeText(uniRaw)) : undefined) || defaultUniId

    const draft: SaldoInicialDraftRow = {
      rowKey: `xl-${rowNumber}-${Math.random().toString(36).slice(2, 7)}`,
      material_id: matched ? matched.id : null,
      codigo_existente: matched ? matched.codigo : null,
      tipo_item: matched
        ? ((matched.tipo_item as TipoItemInventario) || parseTipoItem(tipoRaw))
        : parseTipoItem(tipoRaw),
      nombre: matched ? matched.nombre : nombreRaw,
      categoria_id: resolvedCatId,
      unidad_medida_id: resolvedUniId,
      cantidad: Number.isFinite(cantidad) ? cantidad : 0,
      costo_unitario: Number.isFinite(costo) ? costo : -1,
      proveedor_nombre: provRaw,
      numero_lote: loteRaw,
      fecha_vencimiento: parsedDate.valid ? parsedDate.iso : parsedDate.iso,
      solo_agotar_existencia: parseBoolSiNo(agotarRaw),
      observaciones: obsRaw,
      es_nuevo_catalogo: !matched,
      errores: [],
      origen_fila: rowNumber,
    }

    draft.errores = validateSaldoInicialRow(draft)
    if (!parsedDate.valid) {
      draft.errores.push(`Fecha de vencimiento "${parsedDate.iso}" no reconocida`)
    }

    rows.push(draft)
  })

  return {
    rows,
    warning:
      skippedExamples > 0
        ? `Se omitió automáticamente ${skippedExamples} fila(s) de ejemplo de la plantilla.`
        : undefined,
  }
}
