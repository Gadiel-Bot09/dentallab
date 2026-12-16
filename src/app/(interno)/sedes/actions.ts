'use server'
// src/app/(interno)/sedes/actions.ts
import { createAdminClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { getUserAuthContext } from '@/lib/rbac-server'
import { registrarAuditLog } from '@/lib/audit/logger'

export async function crearSedeAction(formData: FormData) {
  try {
    const ctx = await getUserAuthContext()
    if (!ctx || (!ctx.isAdmin && !ctx.can('sedes.gestionar'))) {
      return { success: false, error: 'No tiene permisos para gestionar sedes' }
    }

    const codigo = (formData.get('codigo') as string)?.trim().toUpperCase()
    const nombre = (formData.get('nombre') as string)?.trim()
    const ciudad = (formData.get('ciudad') as string)?.trim() || null
    const direccion = (formData.get('direccion') as string)?.trim() || null
    const telefono = (formData.get('telefono') as string)?.trim() || null
    const centro_costo = (formData.get('centro_costo') as string)?.trim() || null
    const responsable_id = (formData.get('responsable_id') as string) || null

    if (!codigo || !nombre) {
      return { success: false, error: 'El código y el nombre de la sede son obligatorios' }
    }

    const admin = await createAdminClient()
    const { data, error } = await admin
      .from('sedes')
      .insert({
        codigo,
        nombre,
        ciudad,
        direccion,
        telefono,
        centro_costo,
        responsable_id: responsable_id || null,
        activa: true,
      })
      .select('id')
      .single()

    if (error) {
      if (error.code === '23505') {
        return { success: false, error: 'Ya existe una sede con ese código o nombre' }
      }
      return { success: false, error: error.message }
    }

    await registrarAuditLog({
      usuario_id: ctx.userId,
      rol: ctx.rol,
      accion: 'sede.crear',
      entidad: 'sedes',
      entidad_id: data.id,
      metadata: { codigo, nombre, ciudad, centro_costo },
    })

    revalidatePath('/sedes')
    revalidatePath('/solicitudes/nueva')
    revalidatePath('/solicitudes')
    revalidatePath('/farmacia/reportes')
    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Error al crear la sede' }
  }
}

export async function editarSedeAction(id: string, formData: FormData) {
  try {
    const ctx = await getUserAuthContext()
    if (!ctx || (!ctx.isAdmin && !ctx.can('sedes.gestionar'))) {
      return { success: false, error: 'No tiene permisos para gestionar sedes' }
    }

    const codigo = (formData.get('codigo') as string)?.trim().toUpperCase()
    const nombre = (formData.get('nombre') as string)?.trim()
    const ciudad = (formData.get('ciudad') as string)?.trim() || null
    const direccion = (formData.get('direccion') as string)?.trim() || null
    const telefono = (formData.get('telefono') as string)?.trim() || null
    const centro_costo = (formData.get('centro_costo') as string)?.trim() || null
    const responsable_id = (formData.get('responsable_id') as string) || null

    if (!codigo || !nombre) {
      return { success: false, error: 'El código y el nombre son obligatorios' }
    }

    const admin = await createAdminClient()
    const { error } = await admin
      .from('sedes')
      .update({
        codigo,
        nombre,
        ciudad,
        direccion,
        telefono,
        centro_costo,
        responsable_id: responsable_id || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)

    if (error) {
      if (error.code === '23505') {
        return { success: false, error: 'Ya existe una sede con ese código o nombre' }
      }
      return { success: false, error: error.message }
    }

    revalidatePath('/sedes')
    revalidatePath('/solicitudes/nueva')
    revalidatePath('/solicitudes')
    revalidatePath('/farmacia/reportes')
    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Error al actualizar la sede' }
  }
}

export async function toggleSedeAction(id: string, activa: boolean) {
  try {
    const ctx = await getUserAuthContext()
    if (!ctx || (!ctx.isAdmin && !ctx.can('sedes.gestionar'))) {
      return { success: false, error: 'No tiene permisos para gestionar sedes' }
    }

    const admin = await createAdminClient()
    const { error } = await admin
      .from('sedes')
      .update({ activa, updated_at: new Date().toISOString() })
      .eq('id', id)

    if (error) return { success: false, error: error.message }

    revalidatePath('/sedes')
    revalidatePath('/usuarios')
    revalidatePath('/solicitudes/nueva')
    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Error al cambiar estado' }
  }
}

export async function asignarUsuariosSedeAction(sedeId: string, usuarioIds: string[]) {
  try {
    const ctx = await getUserAuthContext()
    if (!ctx || (!ctx.isAdmin && !ctx.can('sedes.gestionar'))) {
      return { success: false, error: 'No tiene permisos para asignar usuarios a sedes' }
    }

    const admin = await createAdminClient()

    const { error: delError } = await admin
      .from('usuario_sedes')
      .delete()
      .eq('sede_id', sedeId)

    if (delError) return { success: false, error: delError.message }

    if (usuarioIds.length > 0) {
      const records = usuarioIds.map((uid) => ({
        sede_id: sedeId,
        usuario_id: uid,
      }))
      const { error: insError } = await admin.from('usuario_sedes').insert(records)
      if (insError) return { success: false, error: insError.message }

      // Establecer esta sede como sede principal para usuarios que aún no tenían una definida
      await admin
        .from('usuarios')
        .update({ sede_id: sedeId })
        .in('id', usuarioIds)
        .is('sede_id', null)
    }

    revalidatePath('/sedes')
    revalidatePath('/usuarios')
    revalidatePath('/solicitudes/nueva')
    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Error al asignar usuarios' }
  }
}
