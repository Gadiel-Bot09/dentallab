'use client'
// src/app/(interno)/sedes/_components/SedeList.tsx
import { useState, useTransition } from 'react'
import type { Sede, Usuario } from '@/types/database'
import {
  crearSedeAction,
  editarSedeAction,
  toggleSedeAction,
  asignarUsuariosSedeAction,
} from '../actions'

interface SedeListProps {
  initialSedes: Sede[]
  usuarios: Usuario[]
}

export default function SedeList({ initialSedes, usuarios }: SedeListProps) {
  const [isPending, startTransition] = useTransition()
  const [modalOpen, setModalOpen] = useState(false)
  const [editingSede, setEditingSede] = useState<Sede | null>(null)
  const [assignModalSede, setAssignModalSede] = useState<Sede | null>(null)
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const filteredSedes = initialSedes.filter((s) => {
    const q = search.toLowerCase().trim()
    if (!q) return true
    return (
      s.nombre.toLowerCase().includes(q) ||
      s.codigo.toLowerCase().includes(q) ||
      (s.ciudad || '').toLowerCase().includes(q) ||
      (s.centro_costo || '').toLowerCase().includes(q) ||
      (s.direccion || '').toLowerCase().includes(q)
    )
  })

  function openCreateModal() {
    setEditingSede(null)
    setError(null)
    setModalOpen(true)
  }

  function openEditModal(sede: Sede) {
    setEditingSede(sede)
    setError(null)
    setModalOpen(true)
  }

  function openAssignModal(sede: Sede) {
    setAssignModalSede(sede)
    const currentIds = (sede.usuarios_asignados || []).map((u) => u.usuario_id)
    setSelectedUserIds(currentIds)
    setModalOpen(false)
  }

  function toggleUserSelection(uid: string) {
    setSelectedUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    )
  }

  async function handleSubmitSede(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    const fd = new FormData(e.currentTarget)

    startTransition(async () => {
      const res = editingSede
        ? await editarSedeAction(editingSede.id, fd)
        : await crearSedeAction(fd)

      if (!res.success) {
        setError(res.error || 'Ocurrió un error')
      } else {
        setModalOpen(false)
      }
    })
  }

  async function handleToggle(sede: Sede) {
    startTransition(async () => {
      const res = await toggleSedeAction(sede.id, !sede.activa)
      if (!res.success) alert(res.error)
    })
  }

  async function handleSaveAssignments() {
    if (!assignModalSede) return
    startTransition(async () => {
      const res = await asignarUsuariosSedeAction(assignModalSede.id, selectedUserIds)
      if (!res.success) {
        alert(res.error)
      } else {
        setAssignModalSede(null)
      }
    })
  }

  return (
    <div className="space-y-6">
      {/* Barra de búsqueda y botón crear */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 text-sm">🔍</span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por código, sede, ciudad o centro de costo..."
            className="w-full pl-9 pr-4 py-2 bg-slate-900 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500/40"
          />
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-teal-500 to-sky-600 hover:from-teal-400 hover:to-sky-500 text-white font-medium text-sm rounded-xl shadow-lg shadow-teal-500/20 transition-all"
        >
          <span>➕</span>
          <span>Nueva Sede</span>
        </button>
      </div>

      {/* Grilla de Sedes */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredSedes.map((sede) => {
          const userCount = (sede.usuarios_asignados || []).length
          return (
            <div
              key={sede.id}
              className={`p-5 rounded-2xl border transition-all ${
                sede.activa
                  ? 'bg-slate-900/60 border-slate-800 hover:border-teal-500/30'
                  : 'bg-slate-950/40 border-slate-900 opacity-60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 text-xs font-mono font-semibold rounded bg-teal-500/15 text-teal-300 border border-teal-500/30">
                      {sede.codigo}
                    </span>
                    {sede.ciudad && (
                      <span className="text-[11px] text-slate-400">📍 {sede.ciudad}</span>
                    )}
                    {!sede.activa && (
                      <span className="px-2 py-0.5 text-xs rounded bg-red-500/10 text-red-400 border border-red-500/20">
                        Inactiva
                      </span>
                    )}
                  </div>
                  <h3 className="text-lg font-bold text-white mt-1.5">{sede.nombre}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggle(sede)}
                  disabled={isPending}
                  className={`text-xs px-2.5 py-1 rounded-lg border font-medium transition-colors ${
                    sede.activa
                      ? 'border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10'
                      : 'border-slate-700 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {sede.activa ? 'Activa' : 'Inactiva'}
                </button>
              </div>

              <div className="mt-2.5 space-y-1 text-xs text-slate-400">
                {sede.centro_costo && (
                  <p>
                    <span className="text-slate-500">C. Costo:</span>{' '}
                    <span className="font-mono text-slate-300">{sede.centro_costo}</span>
                  </p>
                )}
                {sede.direccion && (
                  <p>
                    <span className="text-slate-500">Dirección:</span> {sede.direccion}
                  </p>
                )}
                {sede.telefono && (
                  <p>
                    <span className="text-slate-500">Teléfono:</span> {sede.telefono}
                  </p>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs text-slate-400">
                <span className="text-slate-500">Responsable: </span>
                <span className="text-slate-300 font-medium">
                  {sede.responsable
                    ? `${sede.responsable.nombre} ${sede.responsable.apellido}`
                    : 'Sin asignar'}
                </span>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 pt-2 border-t border-slate-800/40">
                <button
                  type="button"
                  onClick={() => openAssignModal(sede)}
                  className="inline-flex items-center gap-1.5 text-xs text-teal-400 hover:text-teal-300 transition-colors"
                >
                  <span>👥</span>
                  <span>
                    {userCount} {userCount === 1 ? 'usuario' : 'usuarios'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => openEditModal(sede)}
                  className="text-xs px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors"
                >
                  Editar
                </button>
              </div>
            </div>
          )
        })}

        {filteredSedes.length === 0 && (
          <div className="col-span-full py-12 text-center bg-slate-900/40 border border-dashed border-slate-800 rounded-2xl">
            <p className="text-3xl mb-2">📍</p>
            <p className="text-slate-400 text-sm">No hay sedes que coincidan con tu búsqueda.</p>
          </div>
        )}
      </div>

      {/* Modal Crear / Editar Sede */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-white">
                {editingSede ? `Editar Sede (${editingSede.codigo})` : 'Registrar Nueva Sede'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-500 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            {error && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 text-xs rounded-xl">
                ⚠️ {error}
              </div>
            )}

            <form onSubmit={handleSubmitSede} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Código <span className="text-red-400">*</span>
                  </label>
                  <input
                    name="codigo"
                    required
                    defaultValue={editingSede?.codigo || ''}
                    placeholder="Ej: SED-NORTE"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono uppercase"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-300 font-medium mb-1">
                    Nombre de la Sede <span className="text-red-400">*</span>
                  </label>
                  <input
                    name="nombre"
                    required
                    defaultValue={editingSede?.nombre || ''}
                    placeholder="Ej: Sede Norte / Clínica Centro"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Ciudad / Municipio</label>
                  <input
                    name="ciudad"
                    defaultValue={editingSede?.ciudad || ''}
                    placeholder="Ej: Montería, Cereté..."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Centro de Costo</label>
                  <input
                    name="centro_costo"
                    defaultValue={editingSede?.centro_costo || ''}
                    placeholder="Ej: CC-SEDE-02"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Dirección</label>
                  <input
                    name="direccion"
                    defaultValue={editingSede?.direccion || ''}
                    placeholder="Calle / Carrera..."
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">Teléfono</label>
                  <input
                    name="telefono"
                    defaultValue={editingSede?.telefono || ''}
                    placeholder="Ej: 300 000 0000"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">Responsable / Coordinador de Sede</label>
                <select
                  name="responsable_id"
                  defaultValue={editingSede?.responsable_id || ''}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-white"
                >
                  <option value="">— Sin responsable asignado —</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre} {u.apellido} ({u.rol})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="px-5 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white font-semibold rounded-xl shadow-lg shadow-teal-600/20"
                >
                  {isPending ? 'Guardando...' : editingSede ? 'Guardar Cambios' : 'Crear Sede'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Asignar Usuarios a Sede */}
      {assignModalSede && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Usuarios en {assignModalSede.nombre}</h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Los usuarios asignados verán esta sede pre-seleccionada al generar solicitudes de insumos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalSede(null)}
                className="text-slate-500 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {usuarios.map((u) => {
                const checked = selectedUserIds.includes(u.id)
                return (
                  <label
                    key={u.id}
                    className={`flex items-center justify-between p-2.5 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-teal-500/10 border-teal-500/35'
                        : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleUserSelection(u.id)}
                        className="rounded border-slate-600 text-teal-500"
                      />
                      <div>
                        <p className="text-xs font-medium text-white">
                          {u.nombre} {u.apellido}
                        </p>
                        <p className="text-[10px] text-slate-500">{u.email}</p>
                      </div>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {u.rol}
                    </span>
                  </label>
                )
              })}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setAssignModalSede(null)}
                className="px-4 py-2 bg-slate-800 text-slate-300 text-xs rounded-xl"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleSaveAssignments}
                className="px-5 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl"
              >
                {isPending ? 'Guardando...' : `Guardar (${selectedUserIds.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
