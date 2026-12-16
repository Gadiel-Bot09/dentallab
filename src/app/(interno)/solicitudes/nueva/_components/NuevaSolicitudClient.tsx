'use client'
// src/app/(interno)/solicitudes/nueva/_components/NuevaSolicitudClient.tsx
import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
} from 'date-fns'
import { es } from 'date-fns/locale'
import { Plus, Trash2, CheckCircle2, MapPin } from 'lucide-react'
import type { Area, Farmacia, Sede } from '@/types/database'
import { guardarSolicitudAction } from '../../actions'
import InsumoSearchSelect from '@/app/(interno)/_components/InsumoSearchSelect'
import DatePickerInput, {
  parseLocalDate,
  toIsoDate,
} from '@/app/(interno)/_components/DatePickerInput'
import { getBadgeClassPorCodigo } from '@/lib/inventario-tipos'

interface MaterialOption {
  id: string
  codigo: string
  nombre: string
  categoria?: { nombre: string } | null
  unidad_medida?: { nombre: string; abreviatura: string | null } | null
  precio_unitario: number
}

interface SolicitudItemRow {
  material_id: string
  cantidad: number
  observaciones: string
}

interface Props {
  sedes: Sede[]
  defaultSedeId?: string
  areas: Area[]
  farmacias: Farmacia[]
  materials: MaterialOption[]
  stockMap: Record<string, Record<string, number>> // farmacia_id -> { material_id: cantidad }
  hiddenAgotadosMap?: Record<string, string[]> // farmacia_id -> material_id[] marcados "solo hasta agotar" ya en 0
  initialData?: {
    sede_id?: string
    area_id?: string
    farmacia_id?: string
    tipo?: 'puntual' | 'semanal' | 'mensual'
    prioridad?: 'normal' | 'urgente'
    periodo_inicio?: string
    periodo_fin?: string
    observaciones?: string
    items?: SolicitudItemRow[]
  }
}

export default function NuevaSolicitudClient({
  sedes,
  defaultSedeId,
  areas,
  farmacias,
  materials,
  stockMap,
  hiddenAgotadosMap,
  initialData,
}: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const [sedeId, setSedeId] = useState(
    initialData?.sede_id || defaultSedeId || (sedes[0]?.id ?? '')
  )
  const [areaId, setAreaId] = useState(initialData?.area_id || (areas[0]?.id ?? ''))
  const [farmaciaId, setFarmaciaId] = useState(initialData?.farmacia_id || (farmacias[0]?.id ?? ''))
  const [tipo, setTipo] = useState<'puntual' | 'semanal' | 'mensual'>(initialData?.tipo || 'puntual')
  const [prioridad, setPrioridad] = useState<'normal' | 'urgente'>(initialData?.prioridad || 'normal')
  const [periodoInicio, setPeriodoInicio] = useState(initialData?.periodo_inicio || '')
  const [periodoFin, setPeriodoFin] = useState(initialData?.periodo_fin || '')
  const [observaciones, setObservaciones] = useState(initialData?.observaciones || '')

  const [items, setItems] = useState<SolicitudItemRow[]>(
    initialData?.items && initialData.items.length > 0
      ? initialData.items.filter((i) => i.material_id && i.cantidad > 0)
      : []
  )

  // Barra única de captura rápida (agrega ítem tras ítem debajo sin abrir filas nuevas)
  const [draftMaterialId, setDraftMaterialId] = useState('')
  const [draftCantidad, setDraftCantidad] = useState<number>(1)
  const [draftObs, setDraftObs] = useState('')
  const [addFeedback, setAddFeedback] = useState<string | null>(null)
  const qtyInputRef = useRef<HTMLInputElement>(null)

  function handlePeriodoInicioChange(newInicio: string) {
    setPeriodoInicio(newInicio)
    if (!newInicio) return
    const start = parseLocalDate(newInicio)
    if (!start) return
    // Si no hay fecha de fin o quedó antes de la nueva fecha de inicio, sugerir automáticamente el fin del periodo
    if (!periodoFin || periodoFin < newInicio) {
      const suggestedEnd =
        tipo === 'mensual' ? endOfMonth(start) : addDays(start, 6)
      setPeriodoFin(toIsoDate(suggestedEnd))
    }
  }

  function applyQuickRange(preset: 'esta_semana' | 'proxima_semana' | '7_dias' | 'este_mes' | 'proximo_mes' | '30_dias') {
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    let start: Date
    let end: Date

    switch (preset) {
      case 'esta_semana':
        start = startOfWeek(today, { weekStartsOn: 1 })
        end = endOfWeek(today, { weekStartsOn: 1 })
        break
      case 'proxima_semana': {
        const nextMon = addDays(startOfWeek(today, { weekStartsOn: 1 }), 7)
        start = nextMon
        end = addDays(nextMon, 6)
        break
      }
      case '7_dias':
        start = today
        end = addDays(today, 6)
        break
      case 'este_mes':
        start = startOfMonth(today)
        end = endOfMonth(today)
        break
      case 'proximo_mes': {
        const nextM = addMonths(today, 1)
        start = startOfMonth(nextM)
        end = endOfMonth(nextM)
        break
      }
      case '30_dias':
        start = today
        end = addDays(today, 29)
        break
    }

    setPeriodoInicio(toIsoDate(start))
    setPeriodoFin(toIsoDate(end))
  }

  const hiddenIdsForFarmacia = new Set(
    farmaciaId && hiddenAgotadosMap ? hiddenAgotadosMap[farmaciaId] || [] : []
  )
  const availableMaterials =
    hiddenIdsForFarmacia.size > 0
      ? materials.filter((m) => !hiddenIdsForFarmacia.has(m.id))
      : materials

  const parsedInicio = parseLocalDate(periodoInicio)
  const parsedFin = parseLocalDate(periodoFin)
  const diasSeleccionados =
    parsedInicio && parsedFin && parsedFin >= parsedInicio
      ? differenceInCalendarDays(parsedFin, parsedInicio) + 1
      : null

  const draftSelectedMat = materials.find((m) => m.id === draftMaterialId)
  const draftAvailableStock =
    farmaciaId && draftMaterialId ? stockMap[farmaciaId]?.[draftMaterialId] ?? 0 : 0

  function addDraftItem(): boolean {
    setError(null)
    if (!draftMaterialId) {
      setError('Selecciona un insumo antes de agregarlo a la lista')
      return false
    }
    const cant = Number(draftCantidad)
    if (!Number.isFinite(cant) || cant <= 0) {
      setError('La cantidad a solicitar debe ser mayor a cero')
      return false
    }

    const mat = materials.find((m) => m.id === draftMaterialId)
    const obsTrim = draftObs.trim()

    setItems((prev) => {
      const existingIdx = prev.findIndex((i) => i.material_id === draftMaterialId)
      if (existingIdx >= 0) {
        const next = [...prev]
        const nuevaCant = Number((next[existingIdx].cantidad + cant).toFixed(2))
        next[existingIdx] = {
          ...next[existingIdx],
          cantidad: nuevaCant,
          observaciones: obsTrim
            ? next[existingIdx].observaciones
              ? `${next[existingIdx].observaciones} · ${obsTrim}`
              : obsTrim
            : next[existingIdx].observaciones,
        }
        setAddFeedback(
          `Se sumó +${cant} a ${mat?.nombre || 'insumo'} (Total en pedido: ${nuevaCant})`
        )
        return next
      }
      setAddFeedback(`Agregado: ${mat?.codigo ?? ''} — ${mat?.nombre ?? 'Insumo'} (×${cant})`)
      return [...prev, { material_id: draftMaterialId, cantidad: cant, observaciones: obsTrim }]
    })

    // Limpiar barra de captura para ingresar inmediatamente el siguiente ítem
    setDraftMaterialId('')
    setDraftCantidad(1)
    setDraftObs('')
    return true
  }

  function removeItem(index: number) {
    setItems((prev) => prev.filter((_, i) => i !== index))
  }

  function updateItem<K extends keyof SolicitudItemRow>(
    index: number,
    field: K,
    value: SolicitudItemRow[K]
  ) {
    setItems((prev) => {
      const next = [...prev]
      next[index] = { ...next[index], [field]: value }
      return next
    })
  }

  async function handleSubmit(enviar: boolean) {
    setError(null)

    if (sedes.length > 0 && !sedeId) {
      setError('Debes seleccionar la sede desde donde realizas la solicitud')
      return
    }
    if (!areaId) {
      setError('Debes seleccionar un área solicitante')
      return
    }
    if (!farmaciaId) {
      setError('Debes seleccionar una farmacia destino')
      return
    }
    if (tipo !== 'puntual' && (!periodoInicio || !periodoFin)) {
      setError('Las solicitudes semanales o mensuales requieren especificar fecha de inicio y fin')
      return
    }
    if (tipo !== 'puntual' && periodoFin < periodoInicio) {
      setError('La fecha de fin no puede ser anterior a la fecha de inicio')
      return
    }

    // Si el usuario dejó un insumo seleccionado en la barra superior sin darle "Agregar", lo incluimos automáticamente
    const mergedItems: SolicitudItemRow[] = items
      .filter((i) => i.material_id && i.cantidad > 0)
      .map((i) => ({ ...i }))

    if (draftMaterialId) {
      const cant = Number(draftCantidad)
      if (!Number.isFinite(cant) || cant <= 0) {
        setError('La cantidad del insumo seleccionado debe ser mayor a cero')
        return
      }
      const existingIdx = mergedItems.findIndex((i) => i.material_id === draftMaterialId)
      const obsTrim = draftObs.trim()
      if (existingIdx >= 0) {
        mergedItems[existingIdx] = {
          ...mergedItems[existingIdx],
          cantidad: Number((mergedItems[existingIdx].cantidad + cant).toFixed(2)),
          observaciones: obsTrim
            ? mergedItems[existingIdx].observaciones
              ? `${mergedItems[existingIdx].observaciones} · ${obsTrim}`
              : obsTrim
            : mergedItems[existingIdx].observaciones,
        }
      } else {
        mergedItems.push({
          material_id: draftMaterialId,
          cantidad: cant,
          observaciones: obsTrim,
        })
      }
    }

    if (mergedItems.length === 0) {
      setError('Debes agregar al menos un insumo con cantidad mayor a cero')
      return
    }

    startTransition(async () => {
      const res = await guardarSolicitudAction({
        sedeId: sedeId || null,
        areaId,
        farmaciaId,
        tipo,
        prioridad,
        periodoInicio: tipo !== 'puntual' ? periodoInicio : null,
        periodoFin: tipo !== 'puntual' ? periodoFin : null,
        observaciones: observaciones || null,
        items: mergedItems,
        enviar,
      })

      if (!res.success) {
        setError(res.error || 'Error al procesar la solicitud')
      } else {
        router.push(`/solicitudes/${res.data.id}`)
      }
    })
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {error && (
        <div className="p-4 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-2xl flex items-center gap-3">
          <span className="text-xl">⚠️</span>
          <span className="flex-1">{error}</span>
        </div>
      )}

      {/* Cabecera del formulario */}
      <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-800 space-y-5">
        <h3 className="text-base font-bold text-white border-b border-slate-800 pb-3 flex items-center gap-2">
          <span>📋</span>
          <span>Datos Generales de la Solicitud</span>
        </h3>

        <div className={`grid grid-cols-1 ${sedes.length > 0 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-4`}>
          {sedes.length > 0 && (
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-teal-300 mb-1">
                <MapPin className="w-3.5 h-3.5 text-teal-400" />
                <span>Sede del Solicitante <span className="text-red-400">*</span></span>
              </label>
              <select
                value={sedeId}
                onChange={(e) => setSedeId(e.target.value)}
                required
                className="w-full px-3 py-2 bg-slate-950 border border-teal-500/40 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              >
                <option value="">— Seleccionar sede —</option>
                {sedes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.codigo} — {s.nombre} {s.ciudad ? `(${s.ciudad})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Área Solicitante <span className="text-red-400">*</span>
            </label>
            <select
              value={areaId}
              onChange={(e) => setAreaId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.codigo} — {a.nombre} {a.centro_costo ? `(${a.centro_costo})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Farmacia Destino <span className="text-red-400">*</span>
            </label>
            <select
              value={farmaciaId}
              onChange={(e) => setFarmaciaId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            >
              {farmacias.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.codigo} — {f.nombre}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Tipo de Pedido
            </label>
            <select
              value={tipo}
              onChange={(e) => setTipo(e.target.value as 'puntual' | 'semanal' | 'mensual')}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
            >
              <option value="puntual">Puntual / Inmediato (Para el día)</option>
              <option value="semanal">Programado Semanal (Insumos para la semana)</option>
              <option value="mensual">Programado Mensual (Dotación del mes)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Prioridad
            </label>
            <select
              value={prioridad}
              onChange={(e) => setPrioridad(e.target.value as 'normal' | 'urgente')}
              className={`w-full px-3 py-2 bg-slate-950 border rounded-xl text-sm font-medium focus:outline-none focus:ring-2 ${
                prioridad === 'urgente'
                  ? 'border-red-500/50 text-red-400 focus:ring-red-500/40'
                  : 'border-slate-800 text-white focus:ring-sky-500/40'
              }`}
            >
              <option value="normal">Normal</option>
              <option value="urgente">🚨 Urgente / Prioritario</option>
            </select>
          </div>
        </div>

        {tipo !== 'puntual' && (
          <div className="p-4 bg-sky-500/5 border border-sky-500/20 rounded-xl space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs text-sky-400 font-medium">
                📅 Selecciona el rango de fechas para el cual se requieren estos insumos:
              </p>

              {/* Atajos rápidos de 1 clic */}
              <div className="flex flex-wrap items-center gap-1.5">
                {tipo === 'semanal' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => applyQuickRange('esta_semana')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 transition-colors"
                    >
                      Esta semana
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickRange('proxima_semana')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 transition-colors"
                    >
                      Próxima semana
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickRange('7_dias')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors"
                    >
                      7 días desde hoy
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => applyQuickRange('este_mes')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 transition-colors"
                    >
                      Este mes
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickRange('proximo_mes')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 transition-colors"
                    >
                      Próximo mes
                    </button>
                    <button
                      type="button"
                      onClick={() => applyQuickRange('30_dias')}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors"
                    >
                      30 días desde hoy
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1">
                  Fecha de Inicio <span className="text-red-400">*</span>
                </label>
                <DatePickerInput
                  id="periodo-inicio"
                  value={periodoInicio}
                  onChange={handlePeriodoInicioChange}
                  placeholder="Seleccionar fecha de inicio..."
                  rangeStart={periodoInicio}
                  rangeEnd={periodoFin}
                  align="left"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 font-medium mb-1">
                  Fecha de Fin <span className="text-red-400">*</span>
                </label>
                <DatePickerInput
                  id="periodo-fin"
                  value={periodoFin}
                  onChange={setPeriodoFin}
                  placeholder="Seleccionar fecha de fin..."
                  min={periodoInicio || undefined}
                  rangeStart={periodoInicio}
                  rangeEnd={periodoFin}
                  align="right"
                />
              </div>
            </div>

            {diasSeleccionados !== null && parsedInicio && parsedFin && (
              <div className="flex items-center gap-2 text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-lg w-fit">
                <span>✓</span>
                <span>
                  Periodo de <strong>{diasSeleccionados} {diasSeleccionados === 1 ? 'día' : 'días'}</strong>:{' '}
                  <span className="capitalize">{format(parsedInicio, "dd MMM yyyy", { locale: es })}</span>
                  {' → '}
                  <span className="capitalize">{format(parsedFin, "dd MMM yyyy", { locale: es })}</span>
                </span>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1">
            Observaciones o Justificación General
          </label>
          <textarea
            value={observaciones}
            onChange={(e) => setObservaciones(e.target.value)}
            rows={2}
            placeholder="Motivo del pedido, paciente específico o necesidad del área..."
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500/40 resize-none"
          />
        </div>
      </div>

      {/* Captura Única + Lista Acumulada de Insumos */}
      <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-800 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <span>📦</span>
              <span>Insumos Solicitados</span>
              <span className="px-2 py-0.5 rounded-full text-xs font-mono bg-sky-500/15 text-sky-300 border border-sky-500/30">
                {items.length} ítem{items.length === 1 ? '' : 's'}
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Elige el insumo, escribe la cantidad y haz clic en <strong className="text-sky-300">Agregar</strong> (o presiona <kbd className="px-1 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-200">Enter</kbd>) para ir sumando ítems debajo sin abrir nuevas filas.
            </p>
          </div>
          {addFeedback && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{addFeedback}</span>
            </div>
          )}
        </div>

        {/* Barra fija de captura rápida */}
        <div className="p-4 rounded-xl bg-slate-950/90 border border-sky-500/30 space-y-3">
          <div className="grid grid-cols-12 gap-3 items-end">
            <div className="col-span-12 sm:col-span-5">
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Insumo / Medicamento <span className="text-red-400">*</span>
              </label>
              <InsumoSearchSelect
                materials={availableMaterials}
                value={draftMaterialId}
                onChange={(matId) => {
                  setDraftMaterialId(matId)
                  setError(null)
                  if (matId) {
                    setTimeout(() => qtyInputRef.current?.select(), 30)
                  }
                }}
                stockMap={farmaciaId ? stockMap[farmaciaId] : undefined}
                placeholder="🔍 Buscar por código (INS/MED/MAT) o nombre..."
              />
            </div>

            <div className="col-span-5 sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Cantidad <span className="text-red-400">*</span>
              </label>
              <input
                ref={qtyInputRef}
                type="number"
                step="0.01"
                min="0.01"
                value={draftCantidad}
                onChange={(e) => setDraftCantidad(parseFloat(e.target.value) || 0)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addDraftItem()
                  }
                }}
                placeholder="1"
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 focus:border-sky-500 rounded-lg text-sm text-white text-right font-mono font-bold focus:outline-none"
              />
            </div>

            <div className="col-span-7 sm:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                Detalle / Nota (Opcional)
              </label>
              <input
                type="text"
                value={draftObs}
                onChange={(e) => setDraftObs(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addDraftItem()
                  }
                }}
                placeholder="Ej: Calibre 21, talla M..."
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 focus:border-sky-500 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>

            <div className="col-span-12 sm:col-span-2">
              <button
                type="button"
                onClick={addDraftItem}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-sky-500 hover:bg-sky-400 text-white font-bold text-xs rounded-lg shadow-lg shadow-sky-500/20 transition-all h-[38px]"
              >
                <Plus className="w-4 h-4" />
                <span>Agregar</span>
              </button>
            </div>
          </div>

          {draftSelectedMat && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1 border-t border-slate-800/80">
              <span className="text-slate-400">
                Seleccionado: <strong className="text-white">{draftSelectedMat.nombre}</strong>
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-400">
                Unidad: {draftSelectedMat.unidad_medida?.nombre || 'Und'}
              </span>
              <span className="text-slate-600">·</span>
              <span
                className={
                  draftAvailableStock > 0
                    ? 'text-emerald-400 font-semibold'
                    : 'text-red-400 font-semibold'
                }
              >
                Stock Farmacia: {draftAvailableStock}{' '}
                {draftSelectedMat.unidad_medida?.abreviatura || 'Und'}
              </span>
            </div>
          )}
        </div>

        {/* Tabla compacta de ítems acumulados debajo */}
        {items.length === 0 ? (
          <div className="py-10 px-4 text-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 text-slate-500 text-xs">
            Aún no has agregado insumos a la lista. Selecciona un insumo arriba y haz clic en{' '}
            <strong className="text-sky-400">Agregar</strong> para irlos acumulando aquí debajo.
          </div>
        ) : (
          <div className="overflow-x-auto border border-slate-800 rounded-xl">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-3 py-2.5 w-10 text-center">#</th>
                  <th className="px-3 py-2.5">Insumo / Código</th>
                  <th className="px-3 py-2.5 text-center">Stock Farmacia</th>
                  <th className="px-3 py-2.5 w-36 text-center">Cantidad</th>
                  <th className="px-3 py-2.5 min-w-[180px]">Detalle / Nota</th>
                  <th className="px-3 py-2.5 w-12 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {items.map((item, idx) => {
                  const mat = materials.find((m) => m.id === item.material_id)
                  const avail =
                    farmaciaId && item.material_id
                      ? stockMap[farmaciaId]?.[item.material_id] ?? 0
                      : 0
                  const exceedsStock = item.cantidad > avail
                  const unitLabel = mat?.unidad_medida?.abreviatura || mat?.unidad_medida?.nombre || 'Und'

                  return (
                    <tr key={`${item.material_id}-${idx}`} className="hover:bg-slate-800/30 transition-colors">
                      <td className="px-3 py-2.5 text-center font-mono text-slate-500 font-bold">
                        {idx + 1}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border ${getBadgeClassPorCodigo(
                              mat?.codigo
                            )}`}
                          >
                            {mat?.codigo || '—'}
                          </span>
                          <span className="font-medium text-white">{mat?.nombre || 'Insumo'}</span>
                          <span className="text-[10px] text-slate-500">({unitLabel})</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono whitespace-nowrap">
                        <span
                          className={
                            avail <= 0
                              ? 'text-red-400 font-semibold'
                              : exceedsStock
                              ? 'text-amber-400 font-semibold'
                              : 'text-emerald-400'
                          }
                        >
                          {avail} {unitLabel}
                        </span>
                        {exceedsStock && (
                          <span className="block text-[9px] text-amber-400">
                            Supera stock
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              updateItem(idx, 'cantidad', Math.max(1, Number((item.cantidad - 1).toFixed(2))))
                            }
                            className="w-6 h-7 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold"
                            title="Disminuir"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            value={item.cantidad}
                            onChange={(e) =>
                              updateItem(idx, 'cantidad', parseFloat(e.target.value) || 0)
                            }
                            className="w-16 px-2 py-1 bg-slate-950 border border-slate-700 rounded text-xs text-white text-right font-mono font-bold"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              updateItem(idx, 'cantidad', Number((item.cantidad + 1).toFixed(2)))
                            }
                            className="w-6 h-7 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold"
                            title="Aumentar"
                          >
                            +
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="text"
                          value={item.observaciones}
                          onChange={(e) => updateItem(idx, 'observaciones', e.target.value)}
                          placeholder="Agregar nota..."
                          className="w-full px-2.5 py-1 bg-slate-950 border border-slate-800 focus:border-slate-600 rounded text-xs text-white placeholder-slate-600 focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                          title="Quitar de la lista"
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
        )}
      </div>

      {/* Botones de Envío */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={() => router.back()}
          className="w-full sm:w-auto px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-sm rounded-xl transition-colors"
        >
          ← Cancelar
        </button>

        <div className="flex items-center gap-3 w-full sm:w-auto">
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleSubmit(false)}
            className="flex-1 sm:flex-initial px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-medium text-sm rounded-xl transition-all"
          >
            {isPending ? 'Guardando...' : 'Guardar como Borrador'}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleSubmit(true)}
            className="flex-1 sm:flex-initial px-6 py-2.5 bg-gradient-to-r from-sky-500 to-indigo-600 hover:from-sky-400 hover:to-indigo-500 disabled:opacity-50 text-white font-bold text-sm rounded-xl shadow-lg shadow-sky-500/20 transition-all"
          >
            {isPending ? 'Enviando...' : '🚀 Enviar a Farmacia'}
          </button>
        </div>
      </div>
    </div>
  )
}
