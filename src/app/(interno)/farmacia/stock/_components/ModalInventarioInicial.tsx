'use client'
// src/app/(interno)/farmacia/stock/_components/ModalInventarioInicial.tsx
import { useRef, useState, useTransition } from 'react'
import {
  FileSpreadsheet,
  Download,
  Upload,
  Plus,
  Pencil,
  Trash2,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Package,
  RotateCcw,
} from 'lucide-react'
import type { Proveedor } from '@/types/farmacia'
import type { TipoItemInventario } from '@/lib/inventario-tipos'
import InsumoSearchSelect, {
  type MaterialSearchOption,
} from '@/app/(interno)/_components/InsumoSearchSelect'
import {
  descargarPlantillaInventarioInicialExcel,
  parsearArchivoInventarioInicialExcel,
  validateSaldoInicialRow,
  type SaldoInicialDraftRow,
} from '@/lib/inventario-inicial-excel'
import {
  cerrarInventarioInicialAction,
  obtenerDetalleRecepcionAction,
  registrarSaldoInicialAction,
} from '../actions'
import { generarActaRecepcionPDF } from '@/lib/farmacia-pdf'

interface Props {
  farmaciaId: string
  farmaciaNombre: string
  actasInicialesPrevias: number
  allMaterials: MaterialSearchOption[]
  proveedores: Proveedor[]
  categorias: { id: string; nombre: string }[]
  unidades: { id: string; nombre: string; abreviatura?: string | null }[]
  onClose: () => void
  onSaved: () => void
}

function fmtCOP(v: number) {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(v || 0)
}

function makeEmptyManualRow(
  defaultCatId: string,
  defaultUniId: string,
  defaultProveedor: string
): SaldoInicialDraftRow {
  return {
    rowKey: `man-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    material_id: null,
    codigo_existente: null,
    tipo_item: 'insumo',
    nombre: '',
    categoria_id: defaultCatId,
    unidad_medida_id: defaultUniId,
    cantidad: 1,
    costo_unitario: 0,
    proveedor_nombre: defaultProveedor,
    numero_lote: '',
    fecha_vencimiento: '',
    solo_agotar_existencia: true,
    observaciones: '',
    es_nuevo_catalogo: false,
    errores: [],
  }
}

export default function ModalInventarioInicial({
  farmaciaId,
  farmaciaNombre,
  actasInicialesPrevias,
  allMaterials,
  proveedores,
  categorias,
  unidades,
  onClose,
  onSaved,
}: Props) {
  const [tab, setTab] = useState<'excel' | 'manual' | 'cierre'>('excel')
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [downloadingTpl, setDownloadingTpl] = useState(false)
  const [parsingFile, setParsingFile] = useState(false)
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const defaultCatId = categorias[0]?.id || ''
  const defaultUniId = unidades[0]?.id || ''

  // Cabecera del acta de corte
  const [docReferencia, setDocReferencia] = useState('')
  const [proveedorDefault, setProveedorDefault] = useState('')
  const [observacionesGenerales, setObservacionesGenerales] = useState('')

  // Filas cargadas desde Excel
  const [excelRows, setExcelRows] = useState<SaldoInicialDraftRow[]>([])

  // Captura única (manualDraft) + lista acumulada (manualRows) en pestaña manual
  const [manualDraft, setManualDraft] = useState<SaldoInicialDraftRow>(() =>
    makeEmptyManualRow(defaultCatId, defaultUniId, '')
  )
  const [manualRows, setManualRows] = useState<SaldoInicialDraftRow[]>([])
  const [editingManualKey, setEditingManualKey] = useState<string | null>(null)
  const [manualItemError, setManualItemError] = useState<string | null>(null)
  const [manualFeedback, setManualFeedback] = useState<string | null>(null)

  // Estado de éxito tras guardar una tanda
  const [savedResult, setSavedResult] = useState<{
    id: string
    radicado: string
    items_count: number
    valor_total: number
    nuevos_catalogo: number
  } | null>(null)

  // Confirmación de candado definitivo
  const [notasCierre, setNotasCierre] = useState('')
  const [confirmCheckCierre, setConfirmCheckCierre] = useState(false)

  // Descargar plantilla oficial Excel
  async function handleDownloadTemplate() {
    try {
      setDownloadingTpl(true)
      setError(null)
      await descargarPlantillaInventarioInicialExcel({
        farmaciaNombre,
        categorias,
        unidades,
        proveedores,
        materiales: allMaterials,
      })
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error generando la plantilla Excel')
    } finally {
      setDownloadingTpl(false)
    }
  }

  // Parsear archivo Excel subido
  async function handleExcelFileChange(file: File | null | undefined) {
    if (!file) return
    setError(null)
    setWarning(null)
    setParsingFile(true)
    try {
      const res = await parsearArchivoInventarioInicialExcel(file, {
        materiales: allMaterials,
        categorias,
        unidades,
      })
      setUploadedFileName(file.name)
      setExcelRows(res.rows)
      if (res.warning) setWarning(res.warning)
      if (res.rows.length === 0) {
        setError(
          'No se encontraron filas con datos en el archivo. Verifica haber diligenciado desde la fila 5 (y no solo la fila de ejemplo).'
        )
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo Excel (.xlsx)')
      setExcelRows([])
    } finally {
      setParsingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  // Helpers de edición para filas de Excel o Manual
  function updateRowInList(
    mode: 'excel' | 'manual',
    rowKey: string,
    patch: Partial<SaldoInicialDraftRow>
  ) {
    const updater = (prev: SaldoInicialDraftRow[]) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r
        const next: SaldoInicialDraftRow = { ...r, ...patch }
        next.errores = validateSaldoInicialRow(next)
        return next
      })
    if (mode === 'excel') setExcelRows(updater)
    else setManualRows(updater)
  }

  function removeRowInList(mode: 'excel' | 'manual', rowKey: string) {
    if (mode === 'excel') {
      setExcelRows((prev) => prev.filter((r) => r.rowKey !== rowKey))
    } else {
      setManualRows((prev) => prev.filter((r) => r.rowKey !== rowKey))
      if (editingManualKey === rowKey) {
        setEditingManualKey(null)
        setManualDraft(makeEmptyManualRow(defaultCatId, defaultUniId, proveedorDefault))
      }
    }
  }

  function updateManualDraft(patch: Partial<SaldoInicialDraftRow>) {
    setManualItemError(null)
    setManualDraft((prev) => ({ ...prev, ...patch }))
  }

  function selectExistingMaterialInManualDraft(materialId: string) {
    const mat = allMaterials.find((m) => m.id === materialId)
    if (!mat) {
      updateManualDraft({
        material_id: null,
        codigo_existente: null,
        nombre: '',
        es_nuevo_catalogo: false,
      })
      return
    }
    updateManualDraft({
      material_id: mat.id,
      codigo_existente: mat.codigo,
      tipo_item: (mat.tipo_item as TipoItemInventario) || 'insumo',
      nombre: mat.nombre,
      costo_unitario: Number(mat.precio_unitario || 0),
      es_nuevo_catalogo: false,
    })
  }

  function handleAddOrUpdateManualDraft() {
    setError(null)
    setManualItemError(null)
    const candidate: SaldoInicialDraftRow = {
      ...manualDraft,
      proveedor_nombre: manualDraft.proveedor_nombre.trim() || proveedorDefault.trim(),
    }
    const errs = validateSaldoInicialRow(candidate)
    if (errs.length > 0) {
      setManualItemError(errs.join(' · '))
      return
    }
    candidate.errores = []

    if (editingManualKey) {
      setManualRows((prev) =>
        prev.map((r) => (r.rowKey === editingManualKey ? candidate : r))
      )
      setManualFeedback(`Actualizado: ${candidate.nombre} (×${candidate.cantidad})`)
      setEditingManualKey(null)
    } else {
      setManualRows((prev) => [...prev, candidate])
      setManualFeedback(`Agregado a la lista: ${candidate.nombre} (×${candidate.cantidad})`)
    }
    setManualDraft(makeEmptyManualRow(defaultCatId, defaultUniId, proveedorDefault))
  }

  function handleEditManualRow(row: SaldoInicialDraftRow) {
    setManualItemError(null)
    setManualDraft({ ...row })
    setEditingManualKey(row.rowKey)
  }

  function applyDefaultProviderToEmpty(mode: 'excel' | 'manual') {
    const prov = proveedorDefault.trim()
    if (!prov) return
    if (mode === 'excel') {
      setExcelRows((prev) =>
        prev.map((r) => {
          if (r.proveedor_nombre.trim()) return r
          const next = { ...r, proveedor_nombre: prov }
          next.errores = validateSaldoInicialRow(next)
          return next
        })
      )
    } else {
      setManualRows((prev) =>
        prev.map((r) => {
          if (r.proveedor_nombre.trim()) return r
          const next = { ...r, proveedor_nombre: prov }
          next.errores = validateSaldoInicialRow(next)
          return next
        })
      )
      if (!manualDraft.proveedor_nombre.trim()) {
        setManualDraft((prev) => ({ ...prev, proveedor_nombre: prov }))
      }
    }
  }

  function toggleAllSoloAgotar(mode: 'excel' | 'manual', value: boolean) {
    const updater = (prev: SaldoInicialDraftRow[]) =>
      prev.map((r) => ({ ...r, solo_agotar_existencia: value }))
    if (mode === 'excel') setExcelRows(updater)
    else setManualRows(updater)
  }

  // Calcular resumen del tab activo (en manual incluye borrador activo si ya tiene nombre o insumo)
  const hasManualDraftData = Boolean(manualDraft.material_id || manualDraft.nombre.trim())
  const manualCombinedRows: SaldoInicialDraftRow[] =
    editingManualKey
      ? manualRows.map((r) =>
          r.rowKey === editingManualKey
            ? {
                ...manualDraft,
                proveedor_nombre: manualDraft.proveedor_nombre.trim() || proveedorDefault.trim(),
              }
            : r
        )
      : hasManualDraftData
      ? [
          ...manualRows,
          {
            ...manualDraft,
            proveedor_nombre: manualDraft.proveedor_nombre.trim() || proveedorDefault.trim(),
          },
        ]
      : manualRows

  const activeRows = tab === 'excel' ? excelRows : manualCombinedRows
  const validatedActiveRows = activeRows.map((r) => ({
    ...r,
    errores: validateSaldoInicialRow(r),
  }))
  const rowsWithErrors = validatedActiveRows.filter((r) => r.errores.length > 0)
  const nuevosCatalogoCount = validatedActiveRows.filter((r) => r.es_nuevo_catalogo).length
  const totalValorizado = validatedActiveRows.reduce(
    (sum, r) => sum + (Number.isFinite(r.cantidad * r.costo_unitario) ? r.cantidad * r.costo_unitario : 0),
    0
  )

  function handleConfirmLoad() {
    setError(null)
    if (validatedActiveRows.length === 0) {
      setError('Debes agregar al menos un insumo antes de confirmar.')
      return
    }
    if (rowsWithErrors.length > 0) {
      if (tab === 'excel') {
        setExcelRows(validatedActiveRows)
      } else if (hasManualDraftData) {
        const draftErrs = validateSaldoInicialRow({
          ...manualDraft,
          proveedor_nombre: manualDraft.proveedor_nombre.trim() || proveedorDefault.trim(),
        })
        if (draftErrs.length > 0) setManualItemError(draftErrs.join(' · '))
      }
      setError(
        `Hay ${rowsWithErrors.length} fila(s) con datos pendientes o errores (revisa los campos resaltados).`
      )
      return
    }

    startTransition(async () => {
      const res = await registrarSaldoInicialAction({
        farmacia_id: farmaciaId,
        documento_referencia: docReferencia || null,
        observaciones: observacionesGenerales || null,
        items: validatedActiveRows.map((r) => ({
          material_id: r.es_nuevo_catalogo ? null : r.material_id,
          tipo_item: r.tipo_item,
          nombre: r.nombre.trim(),
          categoria_id: r.categoria_id || defaultCatId,
          unidad_medida_id: r.unidad_medida_id || defaultUniId,
          cantidad: r.cantidad,
          costo_unitario: r.costo_unitario,
          proveedor_nombre: r.proveedor_nombre.trim(),
          numero_lote: r.numero_lote.trim() || null,
          fecha_vencimiento: r.fecha_vencimiento.trim() || null,
          solo_agotar_existencia: r.solo_agotar_existencia,
          observaciones: r.observaciones.trim() || null,
        })),
      })

      if (!res.success || !res.data) {
        setError(res.error || 'No se pudo registrar el inventario inicial')
        return
      }

      setSavedResult(res.data)
      // Descargar automáticamente el Acta de Inventario Inicial en PDF
      const det = await obtenerDetalleRecepcionAction(res.data.id)
      if (det.success && det.data) {
        generarActaRecepcionPDF(det.data)
      }
    })
  }

  function handleCerrarDefinitivo() {
    setError(null)
    if (!confirmCheckCierre) {
      setError('Debes marcar la casilla de confirmación antes de bloquear el Inventario Inicial.')
      return
    }
    startTransition(async () => {
      const res = await cerrarInventarioInicialAction(farmaciaId, notasCierre)
      if (!res.success) {
        setError(res.error || 'No se pudo cerrar el inventario inicial')
        return
      }
      onSaved()
    })
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-slate-900 border border-violet-500/30 rounded-2xl w-full max-w-6xl shadow-2xl shadow-violet-950/40 flex flex-col max-h-[94vh]">
        {/* Cabecera */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0 bg-gradient-to-r from-violet-950/50 via-slate-900 to-slate-900 rounded-t-2xl">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <Package className="w-5 h-5 text-violet-400" />
                <span>Inventario Inicial / Saldo Físico de Corte</span>
              </h3>
              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-violet-500/20 text-violet-300 border border-violet-500/30">
                Uso Único · Corte Abierto
              </span>
            </div>
            <p className="text-xs text-violet-300/90 font-mono mt-0.5">
              Destino: {farmaciaNombre}
              {actasInicialesPrevias > 0 && (
                <span className="text-slate-400 font-sans ml-2">
                  · {actasInicialesPrevias} acta(s) INI cargada(s) en este levantamiento
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={savedResult ? onSaved : onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800"
          >
            ✕
          </button>
        </div>

        {/* Pantalla de Éxito tras cargar una tanda */}
        {savedResult ? (
          <div className="p-8 overflow-y-auto flex-1 flex flex-col items-center justify-center text-center space-y-5">
            <div className="w-16 h-16 rounded-2xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center">
              <CheckCircle2 className="w-9 h-9 text-violet-400" />
            </div>
            <div className="space-y-1.5 max-w-xl">
              <h4 className="text-xl font-bold text-white">
                ¡Inventario Inicial Cargado Exitosamente!
              </h4>
              <p className="text-sm text-slate-300">
                Se generó el acta <span className="font-mono font-bold text-violet-300">{savedResult.radicado}</span> y se descargó el soporte en PDF. Todos los movimientos quedaron diferenciados en el Kardex como{' '}
                <strong className="text-violet-300">Saldo Inicial</strong>.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 w-full max-w-lg">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <p className="text-[11px] text-slate-400">Ítems cargados</p>
                <p className="text-lg font-bold text-white font-mono">{savedResult.items_count}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <p className="text-[11px] text-slate-400">Creados en catálogo</p>
                <p className="text-lg font-bold text-sky-400 font-mono">{savedResult.nuevos_catalogo}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <p className="text-[11px] text-slate-400">Valor del corte</p>
                <p className="text-base font-bold text-emerald-400 font-mono">
                  {fmtCOP(savedResult.valor_total)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSavedResult(null)
                  setExcelRows([])
                  setUploadedFileName(null)
                  setManualRows([])
                  setEditingManualKey(null)
                  setManualDraft(makeEmptyManualRow(defaultCatId, defaultUniId, proveedorDefault))
                }}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold rounded-xl transition-colors"
              >
                ➕ Cargar otra tanda antes de cerrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavedResult(null)
                  setTab('cierre')
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-xl shadow-lg shadow-amber-600/20 transition-colors"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Ya terminé todo → Cerrar Inventario Inicial</span>
              </button>
              <button
                type="button"
                onClick={onSaved}
                className="px-5 py-2.5 bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold rounded-xl transition-colors"
              >
                Ver Stock Actualizado
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Pestañas */}
            <div className="px-6 pt-3 pb-0 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-slate-950/40">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setError(null)
                    setTab('excel')
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-all ${
                    tab === 'excel'
                      ? 'border-violet-400 text-violet-300 bg-violet-500/10 rounded-t-lg'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>1. Importación Masiva (Excel)</span>
                  {excelRows.length > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-violet-500/25 text-violet-200">
                      {excelRows.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError(null)
                    setTab('manual')
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-all ${
                    tab === 'manual'
                      ? 'border-violet-400 text-violet-300 bg-violet-500/10 rounded-t-lg'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  <span>2. Formulario Rápido en Pantalla</span>
                  {manualRows.length > 0 && (
                    <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-violet-500/25 text-violet-200">
                      {manualRows.length}
                    </span>
                  )}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setTab('cierre')
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 mb-1.5 text-xs font-semibold rounded-xl border transition-all ${
                  tab === 'cierre'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                    : 'bg-slate-900 hover:bg-amber-500/10 text-amber-400/90 border-amber-500/30'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Cerrar Inventario Inicial (Candado)</span>
              </button>
            </div>

            {/* Contenido principal scrolleable */}
            <div className="p-6 overflow-y-auto flex-1 space-y-5">
              {error && (
                <div className="p-3.5 bg-red-500/10 border border-red-500/30 text-red-300 text-xs rounded-xl flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {warning && !error && (
                <div className="p-3 bg-sky-500/10 border border-sky-500/30 text-sky-300 text-xs rounded-xl">
                  ℹ️ {warning}
                </div>
              )}

              {/* Datalist compartido de proveedores registrados */}
              <datalist id="proveedores-inicial-list">
                {proveedores.map((p) => (
                  <option key={p.id} value={p.razon_social} />
                ))}
              </datalist>

              {/* ── TAB 3: CANDADO DEFINITIVO ─────────────────────────────────── */}
              {tab === 'cierre' ? (
                <div className="max-w-2xl mx-auto space-y-5 py-2">
                  <div className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="p-2.5 rounded-xl bg-amber-500/20 text-amber-300 shrink-0">
                        <Lock className="w-6 h-6" />
                      </div>
                      <div className="space-y-1.5">
                        <h4 className="text-base font-bold text-amber-200">
                          Cierre Definitivo del Inventario Inicial — {farmaciaNombre}
                        </h4>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Esta acción activa el <strong>candado de único uso a nivel de base de datos</strong> para esta farmacia. Úsala únicamente cuando ya hayas terminado de cargar todas las existencias físicas previas (por Excel o formulario manual).
                        </p>
                      </div>
                    </div>

                    <ul className="text-xs text-slate-300 space-y-1.5 pl-4 list-disc">
                      <li>
                        El botón <strong>Inventario Inicial</strong> desaparecerá para esta farmacia y la base de datos rechazará cualquier nuevo cargue inicial.
                      </li>
                      <li>
                        Todas las compras o ingresos futuros deberán registrarse por el flujo normativo (<strong>Registrar Entrada / Compra</strong>).
                      </li>
                      <li>
                        Las existencias cargadas seguirán activas para despachos FEFO hasta agotar su saldo, y tus actas <span className="font-mono text-violet-300">INI-</span> quedarán siempre consultables en PDF y Kardex.
                      </li>
                    </ul>
                  </div>

                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Actas INI registradas en esta farmacia:</span>
                      <span className="font-mono font-bold text-violet-300 text-sm">
                        {actasInicialesPrevias} acta(s)
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1">
                        Observación / Constancia de Cierre (Opcional)
                      </label>
                      <textarea
                        rows={2}
                        value={notasCierre}
                        onChange={(e) => setNotasCierre(e.target.value)}
                        placeholder="Ej: Conteo físico total finalizado y verificado por Regencia de Farmacia. Se inicia operación 100% controlada."
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 resize-none"
                      />
                    </div>

                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmCheckCierre}
                        onChange={(e) => setConfirmCheckCierre(e.target.checked)}
                        className="mt-0.5 rounded border-slate-600 text-amber-500 focus:ring-amber-500"
                      />
                      <span className="text-xs text-slate-200">
                        Confirmo que el levantamiento físico inicial de <strong>{farmaciaNombre}</strong> ha concluido y deseo <strong>bloquear permanentemente</strong> esta opción de carga inicial.
                      </span>
                    </label>
                  </div>

                  <div className="flex items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setTab('excel')}
                      className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-xl"
                    >
                      Volver a Cargar Ítems
                    </button>
                    <button
                      type="button"
                      disabled={isPending || !confirmCheckCierre}
                      onClick={handleCerrarDefinitivo}
                      className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-bold rounded-xl shadow-lg shadow-amber-600/20"
                    >
                      <Lock className="w-4 h-4" />
                      <span>{isPending ? 'Cerrando corte...' : 'Confirmar Cierre Definitivo'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Banner informativo + metadatos de la tanda */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-950/60 border border-slate-800 rounded-xl p-4">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Referencia del Conteo (Opcional)
                      </label>
                      <input
                        type="text"
                        value={docReferencia}
                        onChange={(e) => setDocReferencia(e.target.value)}
                        placeholder="Ej: Conteo Físico Estantería A"
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Proveedor por defecto (ayuda rápida)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          list="proveedores-inicial-list"
                          value={proveedorDefault}
                          onChange={(e) => setProveedorDefault(e.target.value)}
                          placeholder="Ej: Depósito Dental S.A."
                          className="flex-1 px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500"
                        />
                        {proveedorDefault.trim() && activeRows.length > 0 && (
                          <button
                            type="button"
                            onClick={() => applyDefaultProviderToEmpty(tab)}
                            title="Llenar este proveedor en filas que estén vacías"
                            className="px-2.5 py-1.5 bg-violet-500/20 hover:bg-violet-500/30 text-violet-300 border border-violet-500/30 rounded-lg text-[11px] font-semibold whitespace-nowrap"
                          >
                            Aplicar
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1">
                        Observación del Acta de Corte (Opcional)
                      </label>
                      <input
                        type="text"
                        value={observacionesGenerales}
                        onChange={(e) => setObservacionesGenerales(e.target.value)}
                        placeholder="Ej: Insumos con movimiento físico previo al sistema"
                        className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500"
                      />
                    </div>
                  </div>

                  {/* ── TAB 1: IMPORTACIÓN MASIVA EXCEL ───────────────────────── */}
                  {tab === 'excel' && (
                    <div className="space-y-4">
                      {/* Paso 1 y 2 en tarjeta compacta */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="p-4 rounded-xl bg-violet-950/20 border border-violet-500/25 flex flex-col justify-between gap-3">
                          <div>
                            <p className="text-xs font-bold text-violet-300 uppercase tracking-wider">
                              Paso 1 · Descargar Plantilla Oficial
                            </p>
                            <p className="text-xs text-slate-300 mt-1">
                              Incluye columnas listas (Cantidad, Precio, Proveedor, Lote/Vencimiento opcional, Solo hasta agotar) y una segunda hoja con tus categorías, unidades y códigos ya creados.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={downloadingTpl}
                            onClick={handleDownloadTemplate}
                            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-violet-600/25 hover:bg-violet-600/35 text-violet-200 border border-violet-500/40 rounded-xl text-xs font-bold transition-all"
                          >
                            <Download className="w-4 h-4" />
                            <span>
                              {downloadingTpl
                                ? 'Generando plantilla...'
                                : 'Descargar Plantilla_Inventario_Inicial.xlsx'}
                            </span>
                          </button>
                        </div>

                        <div className="p-4 rounded-xl bg-slate-950/70 border border-dashed border-slate-700 hover:border-violet-500/50 transition-colors flex flex-col justify-between gap-3">
                          <div>
                            <p className="text-xs font-bold text-sky-300 uppercase tracking-wider">
                              Paso 2 · Subir Archivo Diligenciado (.xlsx)
                            </p>
                            <p className="text-xs text-slate-400 mt-1">
                              Validaremos cada fila antes de guardar. Los insumos nuevos se crearán automáticamente con prefijo <span className="font-mono text-emerald-300">INS-</span>, <span className="font-mono text-violet-300">MED-</span> o <span className="font-mono text-sky-300">MAT-</span>.
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              ref={fileInputRef}
                              type="file"
                              accept=".xlsx"
                              onChange={(e) => handleExcelFileChange(e.target.files?.[0])}
                              className="hidden"
                            />
                            <button
                              type="button"
                              disabled={parsingFile}
                              onClick={() => fileInputRef.current?.click()}
                              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/40 rounded-xl text-xs font-bold transition-all"
                            >
                              <Upload className="w-4 h-4" />
                              <span>
                                {parsingFile
                                  ? 'Leyendo archivo...'
                                  : uploadedFileName
                                  ? `Cambiar archivo (${uploadedFileName})`
                                  : 'Seleccionar archivo Excel (.xlsx)'}
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Vista previa editable del Excel */}
                      {excelRows.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-white font-semibold">
                                {excelRows.length} fila(s)
                              </span>
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                {excelRows.length - nuevosCatalogoCount} en catálogo
                              </span>
                              {nuevosCatalogoCount > 0 && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                  <Sparkles className="w-3 h-3" />
                                  {nuevosCatalogoCount} se crearán nuevos
                                </span>
                              )}
                              {rowsWithErrors.length > 0 && (
                                <span className="px-2.5 py-1 rounded-lg bg-red-500/15 text-red-300 border border-red-500/30 font-semibold">
                                  ⚠️ {rowsWithErrors.length} con error
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => toggleAllSoloAgotar('excel', true)}
                                className="px-2.5 py-1 text-[11px] rounded-lg bg-violet-500/15 hover:bg-violet-500/25 text-violet-300 border border-violet-500/30"
                              >
                                Marcar todos &ldquo;Hasta agotar&rdquo;
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleAllSoloAgotar('excel', false)}
                                className="px-2.5 py-1 text-[11px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                              >
                                Desmarcar
                              </button>
                            </div>
                          </div>

                          <div className="overflow-x-auto border border-slate-800 rounded-xl">
                            <table className="w-full text-left text-xs text-slate-300">
                              <thead className="bg-slate-950 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                                <tr>
                                  <th className="px-2.5 py-2.5">Estado</th>
                                  <th className="px-2.5 py-2.5 min-w-[200px]">Insumo / Catálogo</th>
                                  <th className="px-2.5 py-2.5 w-24 text-right">Cantidad</th>
                                  <th className="px-2.5 py-2.5 w-28 text-right">Costo Unit.</th>
                                  <th className="px-2.5 py-2.5 min-w-[160px]">Proveedor *</th>
                                  <th className="px-2.5 py-2.5 w-28">Lote (Opc.)</th>
                                  <th className="px-2.5 py-2.5 w-32">Venc. (Opc.)</th>
                                  <th className="px-2.5 py-2.5 text-center">Hasta agotar</th>
                                  <th className="px-2.5 py-2.5 text-right">Subtotal</th>
                                  <th className="px-2 py-2.5"></th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/70">
                                {validatedActiveRows.map((r) => {
                                  const hasErr = r.errores.length > 0
                                  return (
                                    <tr
                                      key={r.rowKey}
                                      className={
                                        hasErr
                                          ? 'bg-red-950/25'
                                          : 'hover:bg-slate-800/25'
                                      }
                                    >
                                      <td className="px-2.5 py-2 align-top whitespace-nowrap">
                                        {r.es_nuevo_catalogo ? (
                                          <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                            ✨ NUEVO
                                          </span>
                                        ) : (
                                          <span className="inline-block px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                            {r.codigo_existente}
                                          </span>
                                        )}
                                        {r.origen_fila && (
                                          <span className="block text-[9px] text-slate-500 mt-0.5">
                                            Fila {r.origen_fila}
                                          </span>
                                        )}
                                      </td>

                                      <td className="px-2.5 py-2 align-top space-y-1">
                                        <input
                                          type="text"
                                          value={r.nombre}
                                          disabled={!r.es_nuevo_catalogo}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, { nombre: e.target.value })
                                          }
                                          className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-white disabled:opacity-80"
                                        />
                                        {r.es_nuevo_catalogo && (
                                          <div className="flex flex-wrap gap-1">
                                            <select
                                              value={r.tipo_item}
                                              onChange={(e) =>
                                                updateRowInList('excel', r.rowKey, {
                                                  tipo_item: e.target.value as TipoItemInventario,
                                                })
                                              }
                                              className="px-1.5 py-0.5 bg-slate-900 border border-slate-700 rounded text-[10px] text-slate-200"
                                            >
                                              <option value="insumo">INS (Insumo)</option>
                                              <option value="medicamento">MED (Medicamento)</option>
                                              <option value="material">MAT (Material)</option>
                                            </select>
                                            <select
                                              value={r.categoria_id}
                                              onChange={(e) =>
                                                updateRowInList('excel', r.rowKey, {
                                                  categoria_id: e.target.value,
                                                })
                                              }
                                              className="px-1.5 py-0.5 bg-slate-900 border border-slate-700 rounded text-[10px] text-slate-200 max-w-[115px]"
                                            >
                                              {categorias.map((c) => (
                                                <option key={c.id} value={c.id}>
                                                  {c.nombre}
                                                </option>
                                              ))}
                                            </select>
                                            <select
                                              value={r.unidad_medida_id}
                                              onChange={(e) =>
                                                updateRowInList('excel', r.rowKey, {
                                                  unidad_medida_id: e.target.value,
                                                })
                                              }
                                              className="px-1.5 py-0.5 bg-slate-900 border border-slate-700 rounded text-[10px] text-slate-200 max-w-[95px]"
                                            >
                                              {unidades.map((u) => (
                                                <option key={u.id} value={u.id}>
                                                  {u.nombre}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                        )}
                                        {hasErr && (
                                          <p className="text-[10px] text-red-400 font-medium">
                                            ⚠️ {r.errores.join(' · ')}
                                          </p>
                                        )}
                                      </td>

                                      <td className="px-2.5 py-2 align-top">
                                        <input
                                          type="number"
                                          step="0.01"
                                          min="0.01"
                                          value={r.cantidad}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, {
                                              cantidad: parseFloat(e.target.value) || 0,
                                            })
                                          }
                                          className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-white text-right font-mono font-bold"
                                        />
                                      </td>

                                      <td className="px-2.5 py-2 align-top">
                                        <input
                                          type="number"
                                          step="1"
                                          min="0"
                                          value={r.costo_unitario < 0 ? 0 : r.costo_unitario}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, {
                                              costo_unitario: parseFloat(e.target.value) || 0,
                                            })
                                          }
                                          className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-white text-right font-mono"
                                        />
                                      </td>

                                      <td className="px-2.5 py-2 align-top">
                                        <input
                                          type="text"
                                          list="proveedores-inicial-list"
                                          value={r.proveedor_nombre}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, {
                                              proveedor_nombre: e.target.value,
                                            })
                                          }
                                          placeholder="Proveedor *"
                                          className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-white"
                                        />
                                      </td>

                                      <td className="px-2.5 py-2 align-top">
                                        <input
                                          type="text"
                                          value={r.numero_lote}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, {
                                              numero_lote: e.target.value,
                                            })
                                          }
                                          placeholder="SALDO-INI"
                                          className="w-full px-2 py-1 bg-slate-950 border border-slate-800 rounded text-xs text-white font-mono placeholder-slate-600"
                                        />
                                      </td>

                                      <td className="px-2.5 py-2 align-top">
                                        <input
                                          type="date"
                                          value={r.fecha_vencimiento}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, {
                                              fecha_vencimiento: e.target.value,
                                            })
                                          }
                                          className="w-full px-1.5 py-1 bg-slate-950 border border-slate-800 rounded text-[11px] text-white"
                                        />
                                      </td>

                                      <td className="px-2.5 py-2 align-top text-center">
                                        <input
                                          type="checkbox"
                                          checked={r.solo_agotar_existencia}
                                          onChange={(e) =>
                                            updateRowInList('excel', r.rowKey, {
                                              solo_agotar_existencia: e.target.checked,
                                            })
                                          }
                                          title="Si está activo, no genera alertas de stock bajo y al agotarse deja de ofrecerse en nuevas solicitudes"
                                          className="mt-1.5 rounded border-slate-600 text-violet-500"
                                        />
                                      </td>

                                      <td className="px-2.5 py-2 align-top text-right font-mono font-semibold text-emerald-400 whitespace-nowrap">
                                        {fmtCOP(r.cantidad * Math.max(r.costo_unitario, 0))}
                                      </td>

                                      <td className="px-2 py-2 align-top text-right">
                                        <button
                                          type="button"
                                          onClick={() => removeRowInList('excel', r.rowKey)}
                                          className="p-1 text-slate-500 hover:text-red-400"
                                          title="Eliminar fila"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── TAB 2: FORMULARIO RÁPIDO EN PANTALLA (CAPTURA ÚNICA + TABLA) ── */}
                  {tab === 'manual' && (
                    <div className="space-y-4">
                      {/* Caja única de captura / edición */}
                      <div
                        className={`p-4 rounded-xl border space-y-3 transition-colors ${
                          editingManualKey
                            ? 'bg-sky-950/20 border-sky-500/50'
                            : 'bg-slate-950/85 border-violet-500/35'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${
                                editingManualKey
                                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                                  : 'bg-violet-500/20 text-violet-300 border-violet-500/35'
                              }`}
                            >
                              {editingManualKey
                                ? '✏️ Editando ítem seleccionado'
                                : `➕ Capturar ítem #${manualRows.length + 1}`}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateManualDraft({
                                  es_nuevo_catalogo: !manualDraft.es_nuevo_catalogo,
                                  material_id: null,
                                  codigo_existente: null,
                                  nombre: !manualDraft.es_nuevo_catalogo ? manualDraft.nombre : '',
                                })
                              }
                              className={`px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                                manualDraft.es_nuevo_catalogo
                                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-sky-300'
                              }`}
                            >
                              {manualDraft.es_nuevo_catalogo
                                ? '✨ Creando insumo nuevo en catálogo (clic para buscar existente)'
                                : '+ ¿No existe en catálogo? Crear aquí mismo'}
                            </button>
                          </div>

                          <div className="flex items-center gap-3">
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-violet-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={manualDraft.solo_agotar_existencia}
                                onChange={(e) =>
                                  updateManualDraft({ solo_agotar_existencia: e.target.checked })
                                }
                                className="rounded border-slate-600 text-violet-500"
                              />
                              <span>Solo hasta agotar existencia</span>
                            </label>

                            {editingManualKey && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingManualKey(null)
                                  setManualItemError(null)
                                  setManualDraft(
                                    makeEmptyManualRow(defaultCatId, defaultUniId, proveedorDefault)
                                  )
                                }}
                                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded bg-slate-800"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Cancelar</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {manualItemError && (
                          <div className="p-2.5 bg-red-500/10 border border-red-500/30 text-red-300 text-xs rounded-lg">
                            ⚠️ {manualItemError}
                          </div>
                        )}

                        {/* Selección de Insumo (Existente o Nuevo inline) */}
                        {manualDraft.es_nuevo_catalogo ? (
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                            <div className="sm:col-span-3">
                              <label className="block text-[10px] uppercase text-slate-400 mb-1">
                                Tipo / Prefijo *
                              </label>
                              <select
                                value={manualDraft.tipo_item}
                                onChange={(e) =>
                                  updateManualDraft({
                                    tipo_item: e.target.value as TipoItemInventario,
                                  })
                                }
                                className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                              >
                                <option value="insumo">Insumo (INS-)</option>
                                <option value="medicamento">Medicamento (MED-)</option>
                                <option value="material">Material Lab (MAT-)</option>
                              </select>
                            </div>
                            <div className="sm:col-span-4">
                              <label className="block text-[10px] uppercase text-slate-400 mb-1">
                                Nombre del Insumo / Medicamento *
                              </label>
                              <input
                                type="text"
                                value={manualDraft.nombre}
                                onChange={(e) => updateManualDraft({ nombre: e.target.value })}
                                placeholder="Ej: Anestesia Lidocaína 2%..."
                                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                              />
                            </div>
                            <div className="sm:col-span-3">
                              <label className="block text-[10px] uppercase text-slate-400 mb-1">
                                Categoría *
                              </label>
                              <select
                                value={manualDraft.categoria_id}
                                onChange={(e) => updateManualDraft({ categoria_id: e.target.value })}
                                className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                              >
                                {categorias.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.nombre}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-[10px] uppercase text-slate-400 mb-1">
                                Unidad *
                              </label>
                              <select
                                value={manualDraft.unidad_medida_id}
                                onChange={(e) =>
                                  updateManualDraft({ unidad_medida_id: e.target.value })
                                }
                                className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                              >
                                {unidades.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.nombre}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <label className="block text-[10px] uppercase text-slate-400 mb-1">
                              Insumo / Medicamento existente *
                            </label>
                            <InsumoSearchSelect
                              materials={allMaterials}
                              value={manualDraft.material_id || ''}
                              onChange={selectExistingMaterialInManualDraft}
                              onCreateNew={(typed) =>
                                updateManualDraft({
                                  es_nuevo_catalogo: true,
                                  material_id: null,
                                  codigo_existente: null,
                                  nombre: typed || '',
                                })
                              }
                              placeholder="🔍 Buscar por código (INS/MED/MAT), nombre o código de barras..."
                            />
                          </div>
                        )}

                        {/* Cantidad, Precio, Proveedor, Lote, Vencimiento, Total */}
                        <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5">
                          <div className="sm:col-span-2">
                            <label className="block text-[10px] uppercase text-slate-400 mb-1">
                              Cantidad Física *
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={manualDraft.cantidad}
                              onChange={(e) =>
                                updateManualDraft({ cantidad: parseFloat(e.target.value) || 0 })
                              }
                              className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white text-right font-mono font-bold"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[10px] uppercase text-slate-400 mb-1">
                              Precio Unit. (COP) *
                            </label>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={manualDraft.costo_unitario}
                              onChange={(e) =>
                                updateManualDraft({
                                  costo_unitario: parseFloat(e.target.value) || 0,
                                })
                              }
                              className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white text-right font-mono"
                            />
                          </div>

                          <div className="col-span-2 sm:col-span-3">
                            <label className="block text-[10px] uppercase text-slate-400 mb-1">
                              Proveedor *
                            </label>
                            <input
                              type="text"
                              list="proveedores-inicial-list"
                              value={manualDraft.proveedor_nombre}
                              onChange={(e) =>
                                updateManualDraft({ proveedor_nombre: e.target.value })
                              }
                              placeholder={proveedorDefault || 'Nombre del proveedor...'}
                              className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[10px] uppercase text-slate-400 mb-1">
                              Nº Lote (Opc.)
                            </label>
                            <input
                              type="text"
                              value={manualDraft.numero_lote}
                              onChange={(e) =>
                                updateManualDraft({ numero_lote: e.target.value.toUpperCase() })
                              }
                              placeholder="SALDO-INI"
                              className="w-full px-2.5 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white font-mono placeholder-slate-600"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-[10px] uppercase text-slate-400 mb-1">
                              Vencimiento (Opc.)
                            </label>
                            <input
                              type="date"
                              value={manualDraft.fecha_vencimiento}
                              onChange={(e) =>
                                updateManualDraft({ fecha_vencimiento: e.target.value })
                              }
                              className="w-full px-2 py-2 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white"
                            />
                          </div>

                          <div className="col-span-2 sm:col-span-1 flex flex-col justify-end items-end pb-1">
                            <span className="text-[10px] text-slate-500">Total</span>
                            <span className="text-xs font-mono font-bold text-emerald-400 whitespace-nowrap">
                              {fmtCOP(
                                manualDraft.cantidad * Math.max(manualDraft.costo_unitario, 0)
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                          <div className="text-[11px] text-slate-400">
                            {manualFeedback ? (
                              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{manualFeedback}</span>
                              </span>
                            ) : (
                              <span>
                                Cada ítem se suma a la tabla de abajo y el formulario queda limpio para capturar el siguiente.
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={handleAddOrUpdateManualDraft}
                            className={`inline-flex items-center gap-1.5 px-4 py-2 text-white text-xs font-bold rounded-xl shadow-lg transition-all ${
                              editingManualKey
                                ? 'bg-sky-600 hover:bg-sky-500 shadow-sky-600/20'
                                : 'bg-violet-600 hover:bg-violet-500 shadow-violet-600/20'
                            }`}
                          >
                            <Plus className="w-4 h-4" />
                            <span>
                              {editingManualKey
                                ? 'Guardar cambios del ítem'
                                : 'Agregar Ítem al Corte'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* Tabla compacta de ítems acumulados debajo */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <h5 className="text-xs font-bold text-slate-300 flex items-center gap-2">
                            <span>Ítems agregados a este corte inicial</span>
                            <span className="px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-300 border border-violet-500/35 font-mono text-[11px]">
                              {manualRows.length}
                            </span>
                          </h5>
                        </div>

                        {manualRows.length === 0 ? (
                          <div className="py-6 px-4 text-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-xs text-slate-500">
                            Aún no has agregado ítems a la lista. Diligencia arriba y haz clic en{' '}
                            <strong className="text-violet-300">Agregar Ítem al Corte</strong> para acumularlos aquí.
                          </div>
                        ) : (
                          <div className="overflow-x-auto border border-slate-800 rounded-xl">
                            <table className="w-full text-left text-xs text-slate-300">
                              <thead className="bg-slate-950 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                                <tr>
                                  <th className="px-3 py-2 text-center w-9">#</th>
                                  <th className="px-3 py-2">Insumo</th>
                                  <th className="px-3 py-2">Proveedor</th>
                                  <th className="px-3 py-2">Lote / Vto</th>
                                  <th className="px-3 py-2 text-center">Modo</th>
                                  <th className="px-3 py-2 text-right">Cant.</th>
                                  <th className="px-3 py-2 text-right">Precio Unit.</th>
                                  <th className="px-3 py-2 text-right">Total</th>
                                  <th className="px-3 py-2 text-right w-20">Acciones</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/70">
                                {manualRows.map((r, idx) => (
                                  <tr
                                    key={r.rowKey}
                                    className={
                                      editingManualKey === r.rowKey
                                        ? 'bg-sky-500/10'
                                        : 'hover:bg-slate-800/30'
                                    }
                                  >
                                    <td className="px-3 py-2.5 text-center font-mono text-slate-500 font-bold">
                                      {idx + 1}
                                    </td>
                                    <td className="px-3 py-2.5">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        {r.es_nuevo_catalogo ? (
                                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
                                            ✨ NUEVO
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                            {r.codigo_existente}
                                          </span>
                                        )}
                                        <span className="font-medium text-white">{r.nombre}</span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-2.5 text-slate-300">
                                      {r.proveedor_nombre}
                                    </td>
                                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                                      <span>{r.numero_lote || 'SALDO-INI'}</span>
                                      {r.fecha_vencimiento && (
                                        <span className="block text-[10px] text-slate-500">
                                          Vto: {r.fecha_vencimiento.split('-').reverse().join('/')}
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                                      {r.solo_agotar_existencia ? (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-500/15 text-violet-300 border border-violet-500/35">
                                          Hasta agotar
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-400">
                                          Normal
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono font-bold text-white">
                                      {r.cantidad}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono text-slate-300">
                                      {fmtCOP(r.costo_unitario)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">
                                      {fmtCOP(r.cantidad * Math.max(r.costo_unitario, 0))}
                                    </td>
                                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => handleEditManualRow(r)}
                                          className="p-1.5 text-slate-400 hover:text-sky-400 hover:bg-sky-500/10 rounded-lg"
                                          title="Editar arriba"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => removeRowInList('manual', r.rowKey)}
                                          className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg"
                                          title="Quitar ítem"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Pie de acciones (solo visible en pestañas Excel / Manual) */}
            {tab !== 'cierre' && (
              <div className="px-6 py-4 border-t border-slate-800 bg-slate-950/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 rounded-b-2xl">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <span className="text-slate-400">
                    Ítems a cargar:{' '}
                    <strong className="text-white font-mono">{activeRows.length}</strong>
                  </span>
                  {nuevosCatalogoCount > 0 && (
                    <span className="text-sky-400">
                      Nuevos en catálogo:{' '}
                      <strong className="font-mono">{nuevosCatalogoCount}</strong>
                    </span>
                  )}
                  <span className="text-slate-400">
                    Valorizado Saldo Inicial:{' '}
                    <strong className="text-emerald-400 font-mono text-sm">
                      {fmtCOP(totalValorizado)}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-xl"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isPending || activeRows.length === 0}
                    onClick={handleConfirmLoad}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-40 text-white text-xs font-bold rounded-xl shadow-lg shadow-violet-600/25 transition-all"
                  >
                    <span>
                      {isPending
                        ? 'Registrando corte...'
                        : 'Confirmar Saldo Inicial y Generar Acta PDF'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
