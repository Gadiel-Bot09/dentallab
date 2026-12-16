'use server'
// src/app/login/actions.ts
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { registrarAuditLog } from '@/lib/audit/logger'

export interface LoginActionState {
  error: string | null
  message: string | null
  attemptId?: number
}

export async function loginAction(
  _prevState: LoginActionState,
  formData: FormData
): Promise<LoginActionState> {
  const email = String(formData.get('email') ?? '').trim()
  const password = String(formData.get('password') ?? '')

  if (!email || !password) {
    return {
      error: 'campos_vacios',
      message: 'Ingresa tu correo electrónico y contraseña.',
      attemptId: Date.now(),
    }
  }

  let targetHome = '/dashboard'

  try {
    const supabase = await createClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error || !data.user) {
      return {
        error: 'credenciales_invalidas',
        message: 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.',
        attemptId: Date.now(),
      }
    }

    // Obtener perfil y ruta de inicio del rol RBAC (con fallback al rol base)
    const { data: profile } = await supabase
      .from('usuarios')
      .select('rol, activo, rol_obj:rol_id(home_path)')
      .eq('id', data.user.id)
      .single()

    if (!profile || !profile.activo) {
      await supabase.auth.signOut()
      return {
        error: 'usuario_inactivo',
        message: 'Tu cuenta está inactiva. Contacta al administrador.',
        attemptId: Date.now(),
      }
    }

    // Audit login (no bloquea el acceso si falla el log)
    try {
      const headersList = await headers()
      const ip = headersList.get('x-forwarded-for') ?? headersList.get('x-real-ip') ?? null

      await registrarAuditLog({
        usuario_id: data.user.id,
        rol: profile.rol,
        accion: 'auth.login',
        entidad: 'usuarios',
        entidad_id: data.user.id,
        ip_address: ip,
        metadata: { email: data.user.email },
      })
    } catch {
      // No impedir login si falla auditoría
    }

    const roleHome: Record<string, string> = {
      admin: '/dashboard',
      farmacia: '/farmacia/stock',
      jefe_area: '/solicitudes',
      odontologo: '/dashboard',
      auxiliar: '/dashboard',
      recepcionista: '/dashboard',
      laboratorio: '/externo/ordenes',
    }

    const rolObj = profile.rol_obj as { home_path?: string | null } | null | undefined
    targetHome = rolObj?.home_path || roleHome[profile.rol] || '/dashboard'
  } catch {
    return {
      error: 'auth_error',
      message: 'No se pudo conectar con el servidor de autenticación. Intenta de nuevo.',
      attemptId: Date.now(),
    }
  }

  // redirect() siempre fuera de try/catch para que Next.js procese NEXT_REDIRECT correctamente
  redirect(targetHome)
}

export async function logoutAction() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (user) {
    const { data: profile } = await supabase
      .from('usuarios')
      .select('rol')
      .eq('id', user.id)
      .single()

    const headersList = await headers()
    const ip = headersList.get('x-forwarded-for') ?? null

    await registrarAuditLog({
      usuario_id: user.id,
      rol: profile?.rol ?? 'unknown',
      accion: 'auth.logout',
      entidad: 'usuarios',
      entidad_id: user.id,
      ip_address: ip,
      metadata: {},
    })
  }

  await supabase.auth.signOut()
  redirect('/login')
}
