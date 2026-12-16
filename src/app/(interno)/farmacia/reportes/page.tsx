// src/app/(interno)/farmacia/reportes/page.tsx
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { startOfMonth, format } from 'date-fns'
import type { Area, Farmacia, Sede } from '@/types/database'
import FarmaciaReportesClient, {
  type ConsumoSedeRow,
  type ConsumoAreaRow,
  type ConsumoSedeAreaRow,
  type ConsumoInsumoRow,
} from './_components/FarmaciaReportesClient'

export const metadata: Metadata = {
  title: 'Indicadores y Reportes de Farmacia — DentalLab Manager',
}

interface PageProps {
  searchParams: Promise<{
    desde?: string
    hasta?: string
    sede_id?: string
    farmacia_id?: string
    area_id?: string
  }>
}

export default async function FarmaciaReportesPage({ searchParams }: PageProps) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('usuarios')
    .select('id, nombre, apellido, rol')
    .eq('id', user.id)
    .single()

  const adminSupabase = await createAdminClient()
  const sp = await searchParams

  const todayStr = format(new Date(), 'yyyy-MM-dd')
  const startMonthStr = format(startOfMonth(new Date()), 'yyyy-MM-dd')

  const desde = sp.desde || startMonthStr
  const hasta = sp.hasta || todayStr
  const sedeId = sp.sede_id || ''
  const farmaciaId = sp.farmacia_id || ''
  const areaId = sp.area_id || ''

  // Cargar catálogos para filtros (incluyendo sedes con fallback seguro si la migración 00013 aún no se aplica)
  const [areasRes, farmaciasRes, sedesRes] = await Promise.all([
    adminSupabase.from('areas').select('*').order('nombre'),
    adminSupabase.from('farmacias').select('*').order('nombre'),
    adminSupabase.from('sedes').select('*').order('nombre'),
  ])

  const areasData = (areasRes.data as Area[]) || []
  const farmaciasData = (farmaciasRes.data as Farmacia[]) || []
  const sedesMigrationReady = !sedesRes.error
  const sedesData = sedesMigrationReady ? ((sedesRes.data as Sede[]) || []) : []

  // Consultar movimientos dentro del rango de fecha
  const selectWithSede = `
    id, tipo, cantidad, valor_total, created_at,
    sede_id, farmacia_id, area_id, material_id,
    sede:sede_id(id, codigo, nombre, ciudad, centro_costo),
    farmacia:farmacia_id(codigo, nombre),
    area:area_id(codigo, nombre, centro_costo),
    material:material_id(
      codigo, nombre,
      categoria:categoria_id(nombre),
      unidad_medida:unidad_medida_id(nombre, abreviatura)
    )
  `
  const selectLegacy = `
    id, tipo, cantidad, valor_total, created_at,
    farmacia_id, area_id, material_id,
    farmacia:farmacia_id(codigo, nombre),
    area:area_id(codigo, nombre, centro_costo),
    material:material_id(
      codigo, nombre,
      categoria:categoria_id(nombre),
      unidad_medida:unidad_medida_id(nombre, abreviatura)
    )
  `

  let query = adminSupabase
    .from('movimientos_farmacia')
    .select(sedesMigrationReady ? selectWithSede : selectLegacy)
    .in('tipo', ['salida_despacho', 'entrada_devolucion'])
    .gte('created_at', `${desde}T00:00:00.000Z`)
    .lte('created_at', `${hasta}T23:59:59.999Z`)

  if (sedesMigrationReady && sedeId) {
    if (sedeId === 'sin_sede') {
      query = query.is('sede_id', null)
    } else {
      query = query.eq('sede_id', sedeId)
    }
  }
  if (farmaciaId) query = query.eq('farmacia_id', farmaciaId)
  if (areaId) query = query.eq('area_id', areaId)

  const { data: movimientos } = await query

  // Mapas de agregación
  const sedeMap = new Map<string, ConsumoSedeRow>()
  const sedeAreasSet = new Map<string, Set<string>>()

  const areaMap = new Map<string, ConsumoAreaRow>()
  const areaSedesSet = new Map<string, Set<string>>()

  const sedeAreaMap = new Map<string, ConsumoSedeAreaRow>()
  const insumoMap = new Map<string, ConsumoInsumoRow>()

  let totalValorDespachado = 0
  let totalValorDevuelto = 0
  let totalCantDespachada = 0
  let totalCantDevuelta = 0

  interface MovimientoReporteRow {
    tipo: string
    cantidad: number | string | null
    valor_total: number | string | null
    sede_id?: string | null
    area_id?: string | null
    material_id?: string | null
    sede?: { id?: string; codigo?: string; nombre?: string; ciudad?: string | null; centro_costo?: string | null } | null
    area?: { codigo?: string; nombre?: string; centro_costo?: string | null } | null
    material?: {
      codigo?: string
      nombre?: string
      categoria?: { nombre?: string } | null
      unidad_medida?: { nombre?: string; abreviatura?: string | null } | null
    } | null
  }

  ;((movimientos as unknown as MovimientoReporteRow[]) || []).forEach((m) => {
    const isDespacho = m.tipo === 'salida_despacho'
    const isDevolucion = m.tipo === 'entrada_devolucion'

    const cant = Number(m.cantidad || 0)
    const val = Number(m.valor_total || 0)

    if (isDespacho) {
      totalValorDespachado += val
      totalCantDespachada += cant
    } else if (isDevolucion) {
      totalValorDevuelto += val
      totalCantDevuelta += cant
    }

    // Identificadores normalizados de Sede y Área (incluyendo bucket histórico si sede_id es NULL)
    const normSedeId: string = m.sede_id || 'sin_sede'
    const normSedeCodigo: string = m.sede?.codigo || 'HIST'
    const normSedeNombre: string = m.sede?.nombre || 'Sin sede asignada (Histórico)'
    const normSedeCiudad: string = m.sede?.ciudad || ''
    const normSedeCC: string = m.sede?.centro_costo || ''

    const normAreaId: string = m.area_id || 'sin_area'
    const normAreaCodigo: string = m.area?.codigo || 'S/C'
    const normAreaNombre: string = m.area?.nombre || 'Área Desconocida'
    const normAreaCC: string = m.area?.centro_costo || ''

    // 1. Por Sede
    const existingSede = sedeMap.get(normSedeId) || {
      sede_id: normSedeId,
      sede_codigo: normSedeCodigo,
      sede_nombre: normSedeNombre,
      ciudad: normSedeCiudad,
      centro_costo: normSedeCC,
      areas_activas: 0,
      cant_despachada: 0,
      cant_devuelta: 0,
      valor_despachado: 0,
      valor_devuelto: 0,
      gasto_neto: 0,
    }
    if (isDespacho) {
      existingSede.cant_despachada += cant
      existingSede.valor_despachado += val
      existingSede.gasto_neto += val
    } else if (isDevolucion) {
      existingSede.cant_devuelta += cant
      existingSede.valor_devuelto += val
      existingSede.gasto_neto -= val
    }
    if (m.area_id) {
      const aSet = sedeAreasSet.get(normSedeId) || new Set<string>()
      aSet.add(m.area_id)
      sedeAreasSet.set(normSedeId, aSet)
      existingSede.areas_activas = aSet.size
    }
    sedeMap.set(normSedeId, existingSede)

    // 2. Por Área
    if (m.area_id) {
      const existingArea = areaMap.get(m.area_id) || {
        area_id: m.area_id,
        area_codigo: normAreaCodigo,
        area_nombre: normAreaNombre,
        centro_costo: normAreaCC,
        sedes_activas: 0,
        cant_despachada: 0,
        cant_devuelta: 0,
        valor_despachado: 0,
        valor_devuelto: 0,
        gasto_neto: 0,
      }

      if (isDespacho) {
        existingArea.cant_despachada += cant
        existingArea.valor_despachado += val
        existingArea.gasto_neto += val
      } else if (isDevolucion) {
        existingArea.cant_devuelta += cant
        existingArea.valor_devuelto += val
        existingArea.gasto_neto -= val
      }

      const sSet = areaSedesSet.get(m.area_id) || new Set<string>()
      sSet.add(normSedeId)
      areaSedesSet.set(m.area_id, sSet)
      existingArea.sedes_activas = sSet.size

      areaMap.set(m.area_id, existingArea)
    }

    // 3. Matriz Cruzada Sede × Área
    const crossKey = `${normSedeId}::${normAreaId}`
    const existingCross = sedeAreaMap.get(crossKey) || {
      key: crossKey,
      sede_id: normSedeId,
      sede_codigo: normSedeCodigo,
      sede_nombre: normSedeNombre,
      area_id: normAreaId,
      area_codigo: normAreaCodigo,
      area_nombre: normAreaNombre,
      centro_costo: normAreaCC,
      cant_despachada: 0,
      cant_devuelta: 0,
      valor_despachado: 0,
      valor_devuelto: 0,
      gasto_neto: 0,
    }
    if (isDespacho) {
      existingCross.cant_despachada += cant
      existingCross.valor_despachado += val
      existingCross.gasto_neto += val
    } else if (isDevolucion) {
      existingCross.cant_devuelta += cant
      existingCross.valor_devuelto += val
      existingCross.gasto_neto -= val
    }
    sedeAreaMap.set(crossKey, existingCross)

    // 4. Por Insumo
    if (m.material_id) {
      const existingInsumo = insumoMap.get(m.material_id) || {
        material_id: m.material_id,
        material_codigo: m.material?.codigo || '',
        material_nombre: m.material?.nombre || 'Insumo',
        categoria: m.material?.categoria?.nombre || 'General',
        unidad: m.material?.unidad_medida?.abreviatura || m.material?.unidad_medida?.nombre || 'Und',
        cantidad_neta: 0,
        valor_neto: 0,
      }

      if (isDespacho) {
        existingInsumo.cantidad_neta += cant
        existingInsumo.valor_neto += val
      } else if (isDevolucion) {
        existingInsumo.cantidad_neta -= cant
        existingInsumo.valor_neto -= val
      }

      insumoMap.set(m.material_id, existingInsumo)
    }
  })

  const consumoPorSede = Array.from(sedeMap.values()).sort(
    (a, b) => b.gasto_neto - a.gasto_neto
  )

  const consumoPorArea = Array.from(areaMap.values()).sort(
    (a, b) => b.gasto_neto - a.gasto_neto
  )

  const consumoSedeArea = Array.from(sedeAreaMap.values()).sort(
    (a, b) => b.gasto_neto - a.gasto_neto
  )

  const topInsumos = Array.from(insumoMap.values())
    .filter((i) => i.cantidad_neta > 0)
    .sort((a, b) => b.valor_neto - a.valor_neto)
    .slice(0, 20)

  // Conteo de solicitudes en el período respetando los filtros aplicados
  let solQuery = adminSupabase
    .from('solicitudes')
    .select('*', { count: 'exact', head: true })
    .gte('created_at', `${desde}T00:00:00.000Z`)
    .lte('created_at', `${hasta}T23:59:59.999Z`)

  if (sedesMigrationReady && sedeId) {
    if (sedeId === 'sin_sede') {
      solQuery = solQuery.is('sede_id', null)
    } else {
      solQuery = solQuery.eq('sede_id', sedeId)
    }
  }
  if (farmaciaId) solQuery = solQuery.eq('farmacia_id', farmaciaId)
  if (areaId) solQuery = solQuery.eq('area_id', areaId)

  const { count: totalSolicitudes } = await solQuery

  const userName = profile ? `${profile.nombre} ${profile.apellido}` : 'Usuario'

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-white">Indicadores y Reportes de Farmacia</h1>
        <p className="text-slate-400 text-sm mt-1">
          Análisis valorizado de consumo por sede institucional, por área asistencial, matriz cruzada Sede × Área, devoluciones y exportación a Excel / PDF.
        </p>
      </div>

      {/* Aviso si la migración 00013 aún no ha sido aplicada */}
      {!sedesMigrationReady && (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-xs text-amber-200 flex items-start gap-3">
          <span className="text-lg">⚠️</span>
          <div>
            <p className="font-bold text-amber-300">
              Migración SQL pendiente: <code className="font-mono">00013_sedes_gastos.sql</code>
            </p>
            <p className="text-amber-200/80 mt-0.5">
              Ejecuta <code className="font-mono">supabase/migrations/00013_sedes_gastos.sql</code> en tu base de datos para habilitar el filtro y la medición de gastos por Sede.
            </p>
          </div>
        </div>
      )}

      {/* Formulario de Filtros */}
      <form method="GET" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-slate-900/60 p-4 rounded-2xl border border-slate-800 text-xs">
        <div>
          <label className="block text-slate-400 font-medium mb-1">Fecha Desde</label>
          <input
            name="desde"
            type="date"
            defaultValue={desde}
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
          />
        </div>

        <div>
          <label className="block text-slate-400 font-medium mb-1">Fecha Hasta</label>
          <input
            name="hasta"
            type="date"
            defaultValue={hasta}
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
          />
        </div>

        <div>
          <label className="block text-violet-300 font-medium mb-1">📍 Sede</label>
          <select
            name="sede_id"
            defaultValue={sedeId}
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
          >
            <option value="">Todas las sedes</option>
            {sedesData.map((s) => (
              <option key={s.id} value={s.id}>
                {s.codigo} — {s.nombre}
              </option>
            ))}
            <option value="sin_sede">Sin sede (Histórico)</option>
          </select>
        </div>

        <div>
          <label className="block text-slate-400 font-medium mb-1">🏥 Farmacia</label>
          <select
            name="farmacia_id"
            defaultValue={farmaciaId}
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
          >
            <option value="">Todas las farmacias</option>
            {farmaciasData.map((f) => (
              <option key={f.id} value={f.id}>
                {f.codigo} — {f.nombre}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-slate-400 font-medium mb-1">🏢 Área</label>
          <select
            name="area_id"
            defaultValue={areaId}
            className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
          >
            <option value="">Todas las áreas</option>
            {areasData.map((a) => (
              <option key={a.id} value={a.id}>
                {a.codigo} — {a.nombre}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end gap-1.5">
          <button
            type="submit"
            className="flex-1 px-4 py-2 bg-sky-500 hover:bg-sky-400 text-white font-medium rounded-xl shadow-lg shadow-sky-500/20 transition-all"
          >
            Actualizar
          </button>
          <a
            href="/farmacia/reportes"
            title="Limpiar filtros"
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-xl transition-colors"
          >
            ✕
          </a>
        </div>
      </form>

      {/* Componente Cliente con KPIs, Tablas (Sede, Área, Matriz Sede × Área, Top Insumos) y Exportación Excel/PDF */}
      <FarmaciaReportesClient
        sedes={sedesData}
        areas={areasData}
        farmacias={farmaciasData}
        consumoPorSede={consumoPorSede}
        consumoPorArea={consumoPorArea}
        consumoSedeArea={consumoSedeArea}
        topInsumos={topInsumos}
        totales={{
          gastoNeto: totalValorDespachado - totalValorDevuelto,
          valorDespachado: totalValorDespachado,
          valorDevuelto: totalValorDevuelto,
          cantDespachada: totalCantDespachada,
          cantDevuelta: totalCantDevuelta,
          totalSolicitudes: totalSolicitudes || 0,
        }}
        filtros={{
          desde,
          hasta,
          sedeId,
          farmaciaId,
          areaId,
        }}
        userName={userName}
      />
    </div>
  )
}
