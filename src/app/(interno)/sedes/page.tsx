// src/app/(interno)/sedes/page.tsx
import { createAdminClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import type { Sede, Usuario } from '@/types/database'
import { getUserAuthContext } from '@/lib/rbac-server'
import SedeList from './_components/SedeList'

export const metadata: Metadata = {
  title: 'Sedes de la Institución — DentalLab Manager',
}

export default async function SedesPage() {
  const ctx = await getUserAuthContext()
  if (!ctx) redirect('/login')
  if (!ctx.isAdmin && !ctx.can('sedes.gestionar')) {
    redirect('/dashboard?error=sin_permiso')
  }

  const adminSupabase = await createAdminClient()

  const [sedesRes, { data: usuariosData }] = await Promise.all([
    adminSupabase
      .from('sedes')
      .select(`
        *,
        responsable:responsable_id(id, nombre, apellido, email, rol),
        usuarios_asignados:usuario_sedes(
          usuario_id,
          usuario:usuario_id(id, nombre, apellido, email, rol)
        )
      `)
      .order('nombre'),
    adminSupabase
      .from('usuarios')
      .select('id, nombre, apellido, email, rol, activo, laboratorio_id, created_at, updated_at')
      .eq('activo', true)
      .order('nombre'),
  ])

  const sedesMigrationReady = !sedesRes.error

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold text-white">Sedes de la Institución</h1>
        <p className="text-slate-400 text-sm mt-1">
          Administra las sedes y sucursales donde opera el personal para medir gastos de insumos por sede, por área y matriz cruzada.
        </p>
      </div>

      {!sedesMigrationReady && (
        <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-xs text-amber-200 flex items-start gap-3">
          <span className="text-lg">⚠️</span>
          <div>
            <p className="font-bold text-amber-300">
              Migración SQL pendiente: <code className="font-mono">00013_sedes_gastos.sql</code>
            </p>
            <p className="text-amber-200/80 mt-0.5">
              Ejecuta el archivo <code className="font-mono">supabase/migrations/00013_sedes_gastos.sql</code> en tu base de datos Supabase para crear la tabla de Sedes y habilitar el control de gastos multi-sede.
            </p>
          </div>
        </div>
      )}

      <SedeList
        initialSedes={sedesMigrationReady ? ((sedesRes.data as unknown as Sede[]) || []) : []}
        usuarios={(usuariosData as unknown as Usuario[]) || []}
      />
    </div>
  )
}
