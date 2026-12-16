-- ============================================================================
-- supabase/migrations/00013_sedes_gastos.sql
-- Módulo Multi-Sede para Solicitudes de Insumos y Medición de Gastos por Sede
-- y por Área:
--   - Tabla maestra `sedes` + asignación `usuario_sedes` + `usuarios.sede_id`
--   - Propagación de `sede_id` en `solicitudes`, `devoluciones` y
--     `movimientos_farmacia` (Kardex inmutable con resolución automática)
--   - Permiso RBAC `sedes.gestionar`
--   - Actualización atómica de `fn_guardar_solicitud`, `fn_crear_devolucion`
--     y `fn_mover_stock_lote` para trazabilidad 100% exacta por Sede y Área
-- ============================================================================

-- 1. TABLA MAESTRA DE SEDES
CREATE TABLE IF NOT EXISTS sedes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo TEXT UNIQUE NOT NULL,
    nombre TEXT UNIQUE NOT NULL,
    ciudad TEXT,
    direccion TEXT,
    telefono TEXT,
    centro_costo TEXT,
    responsable_id UUID REFERENCES usuarios(id) ON DELETE SET NULL,
    activa BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sedes_activa ON sedes(activa, nombre);

-- Semilla inicial para que el sistema opere de inmediato mientras se crean las demás sedes
INSERT INTO sedes (codigo, nombre, ciudad, centro_costo, activa)
VALUES ('SED-PPAL', 'Sede Principal', NULL, 'CC-SEDE-01', true)
ON CONFLICT (codigo) DO NOTHING;

-- 2. ASIGNACIÓN USUARIOS <-> SEDES Y SEDE PRINCIPAL DEL USUARIO
CREATE TABLE IF NOT EXISTS usuario_sedes (
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    sede_id UUID NOT NULL REFERENCES sedes(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (usuario_id, sede_id)
);

ALTER TABLE usuarios
  ADD COLUMN IF NOT EXISTS sede_id UUID REFERENCES sedes(id) ON DELETE SET NULL;

-- 3. PROPAGACIÓN DE `sede_id` EN SOLICITUDES, DEVOLUCIONES Y KARDEX
ALTER TABLE solicitudes
  ADD COLUMN IF NOT EXISTS sede_id UUID REFERENCES sedes(id) ON DELETE RESTRICT;

ALTER TABLE devoluciones
  ADD COLUMN IF NOT EXISTS sede_id UUID REFERENCES sedes(id) ON DELETE RESTRICT;

ALTER TABLE movimientos_farmacia
  ADD COLUMN IF NOT EXISTS sede_id UUID REFERENCES sedes(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_solicitudes_sede ON solicitudes(sede_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_devoluciones_sede ON devoluciones(sede_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mov_farmacia_sede_area ON movimientos_farmacia(sede_id, area_id, tipo, created_at DESC);

-- 4. PERMISO RBAC: sedes.gestionar
INSERT INTO permisos (codigo, modulo, nombre, descripcion, orden) VALUES
  (
    'sedes.gestionar',
    'administracion',
    'Gestionar sedes de la institución',
    'Crear, editar sedes/sucursales, centros de costo por sede y asignar usuarios por sede',
    63
  )
ON CONFLICT (codigo) DO UPDATE SET
  modulo = EXCLUDED.modulo,
  nombre = EXCLUDED.nombre,
  descripcion = EXCLUDED.descripcion,
  orden = EXCLUDED.orden;

INSERT INTO rol_permisos (rol_id, permiso_codigo)
SELECT r.id, 'sedes.gestionar'
FROM roles r
WHERE r.codigo = 'admin'
ON CONFLICT DO NOTHING;

-- 5. RLS EN `sedes` Y `usuario_sedes`
ALTER TABLE sedes ENABLE ROW LEVEL SECURITY;
ALTER TABLE usuario_sedes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sedes_select" ON sedes;
CREATE POLICY "sedes_select" ON sedes FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "sedes_manage" ON sedes;
CREATE POLICY "sedes_manage" ON sedes FOR ALL TO authenticated
  USING (fn_tiene_permiso('sedes.gestionar'))
  WITH CHECK (fn_tiene_permiso('sedes.gestionar'));

DROP POLICY IF EXISTS "usuario_sedes_select" ON usuario_sedes;
CREATE POLICY "usuario_sedes_select" ON usuario_sedes FOR SELECT TO authenticated
  USING (usuario_id = auth.uid() OR fn_tiene_permiso('sedes.gestionar') OR fn_tiene_permiso('usuarios.ver'));

DROP POLICY IF EXISTS "usuario_sedes_manage" ON usuario_sedes;
CREATE POLICY "usuario_sedes_manage" ON usuario_sedes FOR ALL TO authenticated
  USING (fn_tiene_permiso('sedes.gestionar') OR fn_tiene_permiso('usuarios.gestionar'))
  WITH CHECK (fn_tiene_permiso('sedes.gestionar') OR fn_tiene_permiso('usuarios.gestionar'));

-- 6. ACTUALIZAR `fn_mover_stock_lote` (misma firma de 15 args; resuelve `sede_id` automáticamente
--    desde `solicitudes` o `devoluciones` al insertar en `movimientos_farmacia` inmutable)
CREATE OR REPLACE FUNCTION fn_mover_stock_lote(
  p_farmacia_id UUID, p_material_id UUID, p_delta NUMERIC, p_tipo mov_farmacia_tipo,
  p_costo NUMERIC, p_solicitud_id UUID, p_devolucion_id UUID, p_area_id UUID,
  p_motivo TEXT, p_proveedor TEXT, p_documento TEXT,
  p_lote_id UUID DEFAULT NULL, p_recepcion_id UUID DEFAULT NULL,
  p_numero_lote TEXT DEFAULT NULL, p_fecha_vencimiento DATE DEFAULT NULL
) RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_stock stock_farmacia%ROWTYPE;
  v_resultante NUMERIC;
  v_costo NUMERIC;
  v_nuevo_prom NUMERIC;
  v_nombre TEXT;
  v_lote_id UUID := p_lote_id;
  v_num_lote TEXT := NULLIF(trim(coalesce(p_numero_lote, '')), '');
  v_f_vto DATE := p_fecha_vencimiento;
  v_restante NUMERIC;
  v_lote RECORD;
  v_descontar NUMERIC;
  v_sede_id UUID := NULL;
BEGIN
  IF p_delta = 0 THEN RAISE EXCEPTION 'La cantidad del movimiento no puede ser cero'; END IF;

  INSERT INTO stock_farmacia (farmacia_id, material_id, cantidad, costo_promedio)
  SELECT p_farmacia_id, p_material_id, 0, coalesce(i.precio_unitario, 0) FROM inventario i WHERE i.id = p_material_id
  ON CONFLICT (farmacia_id, material_id) DO NOTHING;

  SELECT * INTO v_stock FROM stock_farmacia
  WHERE farmacia_id = p_farmacia_id AND material_id = p_material_id FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Insumo no encontrado en el catálogo'; END IF;

  v_resultante := v_stock.cantidad + p_delta;
  IF v_resultante < 0 THEN
    SELECT nombre INTO v_nombre FROM inventario WHERE id = p_material_id;
    RAISE EXCEPTION 'Stock insuficiente para "%": disponible %, requerido %', v_nombre, v_stock.cantidad, abs(p_delta);
  END IF;

  v_costo := coalesce(p_costo, v_stock.costo_promedio);

  -- Costo promedio ponderado en entradas valorizadas (incluyendo saldo_inicial)
  IF p_delta > 0 AND p_costo IS NOT NULL AND p_tipo IN ('entrada_compra','entrada_devolucion','traslado_entrada','saldo_inicial') THEN
    v_nuevo_prom := CASE WHEN v_resultante > 0
      THEN ((v_stock.cantidad * v_stock.costo_promedio) + (p_delta * p_costo)) / v_resultante
      ELSE p_costo END;
  ELSE
    v_nuevo_prom := v_stock.costo_promedio;
  END IF;

  -- Lógica FEFO automática cuando hay salida sin lote específico
  IF p_delta < 0 AND v_lote_id IS NULL THEN
    v_restante := abs(p_delta);
    FOR v_lote IN
      SELECT id, numero_lote, fecha_vencimiento, cantidad_disponible
      FROM lotes_farmacia
      WHERE farmacia_id = p_farmacia_id
        AND material_id = p_material_id
        AND estado = 'disponible'
        AND cantidad_disponible > 0
      ORDER BY fecha_vencimiento ASC NULLS LAST, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_restante <= 0;
      v_descontar := LEAST(v_lote.cantidad_disponible, v_restante);
      UPDATE lotes_farmacia
         SET cantidad_disponible = cantidad_disponible - v_descontar,
             estado = CASE WHEN cantidad_disponible - v_descontar <= 0 THEN 'agotado' ELSE estado END,
             updated_at = now()
       WHERE id = v_lote.id;

      IF v_lote_id IS NULL THEN
        v_lote_id := v_lote.id;
        v_num_lote := v_lote.numero_lote;
        v_f_vto := v_lote.fecha_vencimiento;
      END IF;
      v_restante := v_restante - v_descontar;
    END LOOP;
  END IF;

  -- Completar snapshot de lote si llegó p_lote_id sin texto
  IF v_lote_id IS NOT NULL AND v_num_lote IS NULL THEN
    SELECT numero_lote, fecha_vencimiento INTO v_num_lote, v_f_vto
    FROM lotes_farmacia WHERE id = v_lote_id;
  END IF;

  -- Resolver sede_id automáticamente desde la solicitud o devolución vinculada
  IF p_solicitud_id IS NOT NULL THEN
    SELECT sede_id INTO v_sede_id FROM solicitudes WHERE id = p_solicitud_id;
  END IF;
  IF v_sede_id IS NULL AND p_devolucion_id IS NOT NULL THEN
    SELECT sede_id INTO v_sede_id FROM devoluciones WHERE id = p_devolucion_id;
  END IF;

  UPDATE stock_farmacia
     SET cantidad = v_resultante,
         costo_promedio = round(v_nuevo_prom, 2),
         solo_agotar_existencia = CASE
           WHEN p_tipo = 'entrada_compra' THEN false
           ELSE solo_agotar_existencia
         END,
         updated_at = now()
   WHERE id = v_stock.id;

  INSERT INTO movimientos_farmacia (
    farmacia_id, material_id, tipo, cantidad, stock_anterior, stock_resultante,
    costo_unitario, valor_total, solicitud_id, devolucion_id, area_id, sede_id,
    motivo, proveedor, documento_referencia,
    lote_id, recepcion_id, numero_lote, fecha_vencimiento, usuario_id
  ) VALUES (
    p_farmacia_id, p_material_id, p_tipo, abs(p_delta), v_stock.cantidad, v_resultante,
    round(v_costo, 2), round(abs(p_delta) * v_costo, 2), p_solicitud_id, p_devolucion_id, p_area_id, v_sede_id,
    NULLIF(trim(coalesce(p_motivo,'')), ''), NULLIF(trim(coalesce(p_proveedor,'')), ''), NULLIF(trim(coalesce(p_documento,'')), ''),
    v_lote_id, p_recepcion_id, v_num_lote, v_f_vto, auth.uid()
  );

  RETURN round(v_costo, 2);
END $$;

REVOKE EXECUTE ON FUNCTION fn_mover_stock_lote(UUID, UUID, NUMERIC, mov_farmacia_tipo, NUMERIC, UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT, DATE) FROM PUBLIC, anon, authenticated;

-- 7. ACTUALIZAR `fn_guardar_solicitud` CON PARÁMETRO `p_sede_id` (eliminando firma vieja de 10 args)
DROP FUNCTION IF EXISTS fn_guardar_solicitud(UUID, UUID, UUID, TEXT, TEXT, DATE, DATE, TEXT, JSONB, BOOLEAN);

CREATE OR REPLACE FUNCTION fn_guardar_solicitud(
  p_solicitud_id UUID, p_area_id UUID, p_farmacia_id UUID, p_tipo TEXT, p_prioridad TEXT,
  p_periodo_inicio DATE, p_periodo_fin DATE, p_observaciones TEXT, p_items JSONB, p_enviar BOOLEAN,
  p_sede_id UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_id UUID;
  v_radicado TEXT;
  v_sol solicitudes%ROWTYPE;
  v_item RECORD;
  v_costo NUMERIC;
  v_sede_id UUID := p_sede_id;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
  IF NOT fn_en_area(p_area_id) THEN RAISE EXCEPTION 'No tiene permiso para solicitar a nombre de esta área'; END IF;
  IF NOT EXISTS (SELECT 1 FROM areas WHERE id = p_area_id AND activa) THEN RAISE EXCEPTION 'El área no existe o está inactiva'; END IF;
  IF NOT EXISTS (SELECT 1 FROM farmacias WHERE id = p_farmacia_id AND activa) THEN RAISE EXCEPTION 'La farmacia no existe o está inactiva'; END IF;

  -- Validar o resolver sede activa
  IF v_sede_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM sedes WHERE id = v_sede_id AND activa) THEN
      RAISE EXCEPTION 'La sede seleccionada no existe o está inactiva';
    END IF;
  ELSE
    SELECT coalesce(
      (SELECT u.sede_id FROM usuarios u WHERE u.id = v_uid),
      (SELECT us.sede_id FROM usuario_sedes us JOIN sedes s ON s.id = us.sede_id WHERE us.usuario_id = v_uid AND s.activa LIMIT 1),
      (SELECT s.id FROM sedes s WHERE s.activa ORDER BY s.created_at ASC LIMIT 1)
    ) INTO v_sede_id;
  END IF;

  IF p_tipo NOT IN ('puntual','semanal','mensual') THEN RAISE EXCEPTION 'Tipo de solicitud inválido'; END IF;
  IF p_prioridad NOT IN ('normal','urgente') THEN RAISE EXCEPTION 'Prioridad inválida'; END IF;
  IF p_tipo <> 'puntual' AND (p_periodo_inicio IS NULL OR p_periodo_fin IS NULL) THEN
    RAISE EXCEPTION 'Las solicitudes semanales o mensuales requieren fecha de inicio y fin del periodo';
  END IF;
  IF p_periodo_inicio IS NOT NULL AND p_periodo_fin IS NOT NULL AND p_periodo_fin < p_periodo_inicio THEN
    RAISE EXCEPTION 'La fecha fin del periodo no puede ser anterior a la fecha de inicio';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Debe agregar al menos un insumo';
  END IF;
  IF (SELECT count(*) FROM jsonb_to_recordset(p_items) AS x(material_id UUID))
     <> (SELECT count(DISTINCT material_id) FROM jsonb_to_recordset(p_items) AS x(material_id UUID)) THEN
    RAISE EXCEPTION 'Hay insumos repetidos en la solicitud';
  END IF;

  IF p_solicitud_id IS NULL THEN
    v_radicado := fn_next_radicado('SOL');
    INSERT INTO solicitudes (radicado, sede_id, area_id, farmacia_id, tipo, prioridad, periodo_inicio, periodo_fin, observaciones, creado_por)
    VALUES (v_radicado, v_sede_id, p_area_id, p_farmacia_id, p_tipo::solicitud_tipo, p_prioridad::solicitud_prioridad,
            p_periodo_inicio, p_periodo_fin, NULLIF(trim(coalesce(p_observaciones,'')), ''), v_uid)
    RETURNING id INTO v_id;
    PERFORM fn_evento_solicitud(v_id, 'crear', NULL, 'borrador', NULL);
  ELSE
    SELECT * INTO v_sol FROM solicitudes WHERE id = p_solicitud_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud no encontrada'; END IF;
    IF v_sol.estado <> 'borrador' THEN RAISE EXCEPTION 'Solo se pueden editar solicitudes en borrador'; END IF;
    IF NOT fn_en_area(v_sol.area_id) THEN RAISE EXCEPTION 'No tiene permiso sobre esta solicitud'; END IF;
    v_id := v_sol.id;
    v_radicado := v_sol.radicado;
    UPDATE solicitudes SET sede_id = v_sede_id, area_id = p_area_id, farmacia_id = p_farmacia_id,
      tipo = p_tipo::solicitud_tipo, prioridad = p_prioridad::solicitud_prioridad,
      periodo_inicio = p_periodo_inicio, periodo_fin = p_periodo_fin,
      observaciones = NULLIF(trim(coalesce(p_observaciones,'')), ''), updated_at = now()
    WHERE id = v_id;
    DELETE FROM solicitud_items WHERE solicitud_id = v_id;
    PERFORM fn_evento_solicitud(v_id, 'editar', 'borrador', 'borrador', NULL);
  END IF;

  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(material_id UUID, cantidad NUMERIC, observaciones TEXT) LOOP
    IF v_item.material_id IS NULL THEN RAISE EXCEPTION 'Insumo inválido'; END IF;
    IF v_item.cantidad IS NULL OR v_item.cantidad <= 0 THEN RAISE EXCEPTION 'Todas las cantidades deben ser mayores a cero'; END IF;
    IF NOT EXISTS (SELECT 1 FROM inventario WHERE id = v_item.material_id AND coalesce(activo, true)) THEN
      RAISE EXCEPTION 'Uno de los insumos no existe o está inactivo';
    END IF;
    SELECT coalesce(sf.costo_promedio, i.precio_unitario, 0) INTO v_costo
      FROM inventario i
      LEFT JOIN stock_farmacia sf ON sf.material_id = i.id AND sf.farmacia_id = p_farmacia_id
     WHERE i.id = v_item.material_id;
    INSERT INTO solicitud_items (solicitud_id, material_id, cantidad_solicitada, costo_unitario, observaciones)
    VALUES (v_id, v_item.material_id, v_item.cantidad, coalesce(v_costo, 0), NULLIF(trim(coalesce(v_item.observaciones,'')), ''));
  END LOOP;

  IF p_enviar THEN
    UPDATE solicitudes SET estado = 'enviada', solicitado_por = v_uid, fecha_solicitud = now(), updated_at = now() WHERE id = v_id;
    PERFORM fn_evento_solicitud(v_id, 'enviar', 'borrador', 'enviada', NULL);
  END IF;

  RETURN jsonb_build_object('id', v_id, 'radicado', v_radicado);
END $$;

GRANT EXECUTE ON FUNCTION fn_guardar_solicitud(UUID, UUID, UUID, TEXT, TEXT, DATE, DATE, TEXT, JSONB, BOOLEAN, UUID) TO authenticated, service_role;

-- 8. ACTUALIZAR `fn_crear_devolucion` PARA HEREDAR `sede_id` DE LA SOLICITUD
CREATE OR REPLACE FUNCTION fn_crear_devolucion(p_solicitud_id UUID, p_motivo TEXT, p_detalle TEXT, p_items JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sol solicitudes%ROWTYPE;
  v_x RECORD;
  v_item solicitud_items%ROWTYPE;
  v_pendiente NUMERIC;
  v_disponible NUMERIC;
  v_dev_id UUID;
  v_radicado TEXT;
  v_total NUMERIC := 0;
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
  IF p_motivo NOT IN ('no_utilizado','vencido','defectuoso','error_despacho','otro') THEN RAISE EXCEPTION 'Motivo de devolución inválido'; END IF;
  IF p_motivo = 'otro' AND trim(coalesce(p_detalle,'')) = '' THEN RAISE EXCEPTION 'Describa el motivo de la devolución'; END IF;

  SELECT * INTO v_sol FROM solicitudes WHERE id = p_solicitud_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Solicitud no encontrada'; END IF;
  IF NOT fn_en_area(v_sol.area_id) THEN RAISE EXCEPTION 'Solo el área solicitante puede registrar devoluciones'; END IF;
  IF v_sol.estado <> 'recibida' THEN RAISE EXCEPTION 'Solo se puede devolver sobre solicitudes recibidas y no cerradas'; END IF;

  v_radicado := fn_next_radicado('DEV');
  INSERT INTO devoluciones (radicado, solicitud_id, sede_id, area_id, farmacia_id, motivo, detalle, devuelto_por)
  VALUES (v_radicado, p_solicitud_id, v_sol.sede_id, v_sol.area_id, v_sol.farmacia_id, p_motivo::devolucion_motivo,
          NULLIF(trim(coalesce(p_detalle,'')), ''), auth.uid())
  RETURNING id INTO v_dev_id;

  FOR v_x IN SELECT * FROM jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) AS x(item_id UUID, cantidad NUMERIC, observaciones TEXT) LOOP
    CONTINUE WHEN v_x.cantidad IS NULL OR v_x.cantidad = 0;
    IF v_x.cantidad < 0 THEN RAISE EXCEPTION 'Las cantidades a devolver no pueden ser negativas'; END IF;

    SELECT * INTO v_item FROM solicitud_items WHERE id = v_x.item_id AND solicitud_id = p_solicitud_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ítem de solicitud no encontrado'; END IF;

    SELECT coalesce(sum(di.cantidad), 0) INTO v_pendiente
      FROM devolucion_items di JOIN devoluciones d ON d.id = di.devolucion_id
     WHERE di.solicitud_item_id = v_item.id AND d.estado = 'pendiente' AND d.id <> v_dev_id;

    v_disponible := v_item.cantidad_recibida - v_item.cantidad_devuelta - v_pendiente;
    IF v_x.cantidad > v_disponible THEN
      RAISE EXCEPTION 'La cantidad a devolver (%) supera lo disponible para devolución (%)', v_x.cantidad, v_disponible;
    END IF;

    INSERT INTO devolucion_items (devolucion_id, solicitud_item_id, material_id, cantidad, costo_unitario, observaciones)
    VALUES (v_dev_id, v_item.id, v_item.material_id, v_x.cantidad, v_item.costo_unitario, NULLIF(trim(coalesce(v_x.observaciones,'')), ''));

    v_total := v_total + round(v_x.cantidad * v_item.costo_unitario, 2);
    v_count := v_count + 1;
  END LOOP;

  IF v_count = 0 THEN RAISE EXCEPTION 'Debe indicar al menos un insumo a devolver'; END IF;

  UPDATE devoluciones SET valor_total = v_total WHERE id = v_dev_id;
  PERFORM fn_evento_solicitud(p_solicitud_id, 'devolucion_registrada', v_sol.estado, v_sol.estado,
    'Devolución ' || v_radicado || ' (' || p_motivo || ') ' || coalesce(p_detalle, ''));

  RETURN jsonb_build_object('id', v_dev_id, 'radicado', v_radicado);
END $$;

-- Permisos PostgREST sobre nuevas tablas y recarga de caché de esquema
GRANT ALL ON TABLE public.sedes TO postgres, anon, authenticated, service_role;
GRANT ALL ON TABLE public.usuario_sedes TO postgres, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
