-- ============================================================================
-- supabase/migrations/00012_inventario_inicial.sql
-- Módulo de Inventario Inicial / Saldo Inicial de Corte (Go-Live Farmacia):
--   - Nuevo tipo de movimiento en Kardex: `saldo_inicial` (separado de compras)
--   - Candado definitivo por farmacia (`farmacias.inventario_inicial_cerrado`)
--   - Bandera `solo_agotar_existencia` en `stock_farmacia` (sin alertas de
--     reposición; al agotarse deja de ofrecerse en nuevas solicitudes)
--   - Origen auditable en `lotes_farmacia` (`compra`, `saldo_inicial`, etc.)
--   - Soporte de actas `INI-YYYY-XXXX` en `recepciones_farmacia`
--   - Permiso RBAC dedicado `farmacia.inventario_inicial`
--   - RPCs atómicas: `fn_registrar_saldo_inicial` y `fn_cerrar_inventario_inicial`
-- ============================================================================

-- 1. Nuevo valor en ENUM mov_farmacia_tipo (sentencia de nivel superior)
ALTER TYPE mov_farmacia_tipo ADD VALUE IF NOT EXISTS 'saldo_inicial';

-- 2. Candado definitivo de Inventario Inicial por Farmacia
ALTER TABLE farmacias
  ADD COLUMN IF NOT EXISTS inventario_inicial_cerrado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS inventario_inicial_cerrado_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS inventario_inicial_cerrado_por UUID REFERENCES usuarios(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS inventario_inicial_notas_cierre TEXT;

-- 3. Bandera "Solo hasta agotar existencia" en stock_farmacia
ALTER TABLE stock_farmacia
  ADD COLUMN IF NOT EXISTS solo_agotar_existencia BOOLEAN NOT NULL DEFAULT false;

-- 4. Origen auditable en lotes_farmacia
ALTER TABLE lotes_farmacia
  ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'compra';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lotes_farmacia_origen') THEN
    ALTER TABLE lotes_farmacia
      ADD CONSTRAINT chk_lotes_farmacia_origen
      CHECK (origen IN ('compra', 'saldo_inicial', 'devolucion', 'ajuste'));
  END IF;
END $$;

-- 5. Soporte de actas de Inventario Inicial en recepciones_farmacia
ALTER TABLE recepciones_farmacia
  ADD COLUMN IF NOT EXISTS es_saldo_inicial BOOLEAN NOT NULL DEFAULT false;

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  -- Reemplazar CHECK de tipo_documento para incluir 'inventario_inicial'
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'recepciones_farmacia'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%tipo_documento%'
  LOOP
    EXECUTE format('ALTER TABLE public.recepciones_farmacia DROP CONSTRAINT %I', v_conname);
  END LOOP;

  ALTER TABLE public.recepciones_farmacia
    ADD CONSTRAINT chk_recepciones_tipo_documento
    CHECK (tipo_documento IN ('factura','remision','orden_compra','donacion','traslado','inventario_inicial','otro'));
END $$;

CREATE INDEX IF NOT EXISTS idx_recepciones_farmacia_inicial
  ON recepciones_farmacia (farmacia_id, es_saldo_inicial)
  WHERE es_saldo_inicial = true;

-- 6. Permiso RBAC dedicado: farmacia.inventario_inicial
INSERT INTO permisos (codigo, modulo, nombre, descripcion, orden) VALUES
  (
    'farmacia.inventario_inicial',
    'farmacia',
    'Cargar y cerrar inventario inicial',
    'Registrar existencias físicas previas (Saldo Inicial) por Excel o formulario y bloquear definitivamente el corte inicial por farmacia',
    41
  )
ON CONFLICT (codigo) DO UPDATE SET
  modulo = EXCLUDED.modulo,
  nombre = EXCLUDED.nombre,
  descripcion = EXCLUDED.descripcion,
  orden = EXCLUDED.orden;

-- Conceder por defecto a los roles admin y farmacia_regente
INSERT INTO rol_permisos (rol_id, permiso_codigo)
SELECT r.id, 'farmacia.inventario_inicial'
FROM roles r
WHERE r.codigo IN ('admin', 'farmacia_regente')
ON CONFLICT DO NOTHING;

-- 7. Actualizar fn_mover_stock_lote para:
--    a) Valorizar costo promedio ponderado en 'saldo_inicial'
--    b) Si llega una compra normal ('entrada_compra'), reactivar reposición (solo_agotar_existencia = false)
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
    costo_unitario, valor_total, solicitud_id, devolucion_id, area_id,
    motivo, proveedor, documento_referencia,
    lote_id, recepcion_id, numero_lote, fecha_vencimiento, usuario_id
  ) VALUES (
    p_farmacia_id, p_material_id, p_tipo, abs(p_delta), v_stock.cantidad, v_resultante,
    round(v_costo, 2), round(abs(p_delta) * v_costo, 2), p_solicitud_id, p_devolucion_id, p_area_id,
    NULLIF(trim(coalesce(p_motivo,'')), ''), NULLIF(trim(coalesce(p_proveedor,'')), ''), NULLIF(trim(coalesce(p_documento,'')), ''),
    v_lote_id, p_recepcion_id, v_num_lote, v_f_vto, auth.uid()
  );

  RETURN round(v_costo, 2);
END $$;

REVOKE EXECUTE ON FUNCTION fn_mover_stock_lote(UUID, UUID, NUMERIC, mov_farmacia_tipo, NUMERIC, UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT, DATE) FROM PUBLIC, anon, authenticated;

-- 8. Función atómica: Registrar Corte de Inventario Inicial / Saldo Inicial
-- p_items JSONB array de objetos:
-- {
--   material_id: UUID,
--   cantidad: NUMERIC,
--   costo_unitario: NUMERIC,
--   proveedor_nombre?: TEXT,
--   numero_lote?: TEXT,
--   fecha_vencimiento?: DATE,
--   solo_agotar_existencia?: BOOLEAN,
--   observaciones?: TEXT
-- }
CREATE OR REPLACE FUNCTION fn_registrar_saldo_inicial(
  p_farmacia_id UUID,
  p_documento_referencia TEXT,
  p_observaciones TEXT,
  p_items JSONB
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_farm RECORD;
  v_radicado TEXT;
  v_recepcion_id UUID;
  v_x RECORD;
  v_mat RECORD;
  v_lote_id UUID;
  v_num_lote TEXT;
  v_prov TEXT;
  v_obs_item TEXT;
  v_tot NUMERIC;
  v_sum_tot NUMERIC := 0;
  v_count INTEGER := 0;
  v_distinct_provs TEXT[];
  v_header_prov TEXT;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
  IF NOT (fn_es_admin() OR fn_tiene_permiso('farmacia.inventario_inicial') OR fn_en_farmacia(p_farmacia_id)) THEN
    RAISE EXCEPTION 'No tiene permiso para registrar inventario inicial en esta farmacia';
  END IF;

  -- Candado a nivel de base de datos (irreversible para la operación normal)
  SELECT id, nombre, inventario_inicial_cerrado
    INTO v_farm
    FROM farmacias
   WHERE id = p_farmacia_id
   FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'La farmacia seleccionada no existe'; END IF;
  IF coalesce(v_farm.inventario_inicial_cerrado, false) THEN
    RAISE EXCEPTION 'El inventario inicial de "%" ya fue cerrado definitivamente. Todo ingreso nuevo debe registrarse por Recepción Técnica / Compra.', v_farm.nombre;
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Debe incluir al menos un insumo en el inventario inicial';
  END IF;

  -- Determinar resumen de proveedores para la cabecera del acta
  SELECT array_agg(DISTINCT trim(elem->>'proveedor_nombre'))
    INTO v_distinct_provs
    FROM jsonb_array_elements(p_items) elem
   WHERE NULLIF(trim(coalesce(elem->>'proveedor_nombre', '')), '') IS NOT NULL;

  IF v_distinct_provs IS NULL OR array_length(v_distinct_provs, 1) IS NULL THEN
    v_header_prov := 'Existencia física previa (Proveedor no especificado)';
  ELSIF array_length(v_distinct_provs, 1) = 1 THEN
    v_header_prov := v_distinct_provs[1];
  ELSE
    v_header_prov := 'Varios proveedores (' || array_length(v_distinct_provs, 1) || ')';
  END IF;

  v_radicado := fn_next_radicado('INI');

  INSERT INTO recepciones_farmacia (
    radicado, farmacia_id, proveedor_id, proveedor_nombre, proveedor_nit,
    tipo_documento, numero_documento, fecha_documento,
    condiciones_empaque_ok, cadena_frio_ok, dictamen_tecnico,
    es_saldo_inicial, observaciones, recibido_por
  ) VALUES (
    v_radicado,
    p_farmacia_id,
    NULL,
    v_header_prov,
    NULL,
    'inventario_inicial',
    coalesce(NULLIF(trim(coalesce(p_documento_referencia, '')), ''), v_radicado),
    CURRENT_DATE,
    true,
    true,
    'aprobado',
    true,
    coalesce(NULLIF(trim(coalesce(p_observaciones, '')), ''), 'Levantamiento de inventario físico inicial (existencias previas en bodega).'),
    v_uid
  ) RETURNING id INTO v_recepcion_id;

  FOR v_x IN
    SELECT * FROM jsonb_to_recordset(p_items) AS x(
      material_id UUID,
      cantidad NUMERIC,
      costo_unitario NUMERIC,
      proveedor_nombre TEXT,
      numero_lote TEXT,
      fecha_vencimiento DATE,
      solo_agotar_existencia BOOLEAN,
      observaciones TEXT
    )
  LOOP
    IF v_x.material_id IS NULL THEN
      RAISE EXCEPTION 'Uno de los ítems no tiene insumo válido';
    END IF;
    IF v_x.cantidad IS NULL OR v_x.cantidad <= 0 THEN
      RAISE EXCEPTION 'Todas las cantidades físicas deben ser mayores a cero';
    END IF;
    IF v_x.costo_unitario IS NULL OR v_x.costo_unitario < 0 THEN
      RAISE EXCEPTION 'El costo unitario no puede ser negativo';
    END IF;

    SELECT id, nombre, condiciones_almacenamiento, registro_sanitario,
           laboratorio_fabricante, presentacion_comercial, codigo_barras
      INTO v_mat
      FROM inventario
     WHERE id = v_x.material_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Insumo no encontrado en el catálogo maestro';
    END IF;

    -- Bloquear carga disponible de productos ya vencidos (seguridad del paciente)
    IF v_x.fecha_vencimiento IS NOT NULL AND v_x.fecha_vencimiento < CURRENT_DATE THEN
      RAISE EXCEPTION 'El insumo "%" tiene fecha de vencimiento vencida (%). Retírelo físicamente en lugar de cargarlo como disponible.',
        v_mat.nombre, to_char(v_x.fecha_vencimiento, 'DD/MM/YYYY');
    END IF;

    v_num_lote := coalesce(NULLIF(trim(coalesce(v_x.numero_lote, '')), ''), 'SALDO-INI');
    v_prov := NULLIF(trim(coalesce(v_x.proveedor_nombre, '')), '');
    v_tot := round(v_x.cantidad * v_x.costo_unitario, 2);
    v_sum_tot := v_sum_tot + v_tot;

    -- Construir nota trazable para el acta PDF y el lote
    v_obs_item := trim(concat_ws(' | ',
      CASE WHEN v_prov IS NOT NULL THEN 'Prov: ' || v_prov ELSE NULL END,
      CASE WHEN coalesce(v_x.solo_agotar_existencia, false) THEN 'Solo hasta agotar existencia' ELSE NULL END,
      NULLIF(trim(coalesce(v_x.observaciones, '')), '')
    ));

    -- Buscar si ya existe un lote saldo_inicial idéntico disponible en esta farmacia
    SELECT id INTO v_lote_id
    FROM lotes_farmacia
    WHERE farmacia_id = p_farmacia_id
      AND material_id = v_x.material_id
      AND upper(trim(numero_lote)) = upper(trim(v_num_lote))
      AND coalesce(fecha_vencimiento, DATE '9999-12-31') = coalesce(v_x.fecha_vencimiento, DATE '9999-12-31')
      AND estado = 'disponible'
      AND origen = 'saldo_inicial'
    LIMIT 1
    FOR UPDATE;

    IF v_lote_id IS NOT NULL THEN
      UPDATE lotes_farmacia
         SET cantidad_inicial = cantidad_inicial + v_x.cantidad,
             cantidad_disponible = cantidad_disponible + v_x.cantidad,
             costo_unitario = v_x.costo_unitario,
             proveedor_nombre = coalesce(v_prov, proveedor_nombre),
             observaciones = coalesce(NULLIF(v_obs_item, ''), observaciones),
             updated_at = now()
       WHERE id = v_lote_id;
    ELSE
      INSERT INTO lotes_farmacia (
        farmacia_id, material_id, numero_lote, fecha_vencimiento,
        codigo_barras, registro_sanitario, laboratorio_fabricante, presentacion,
        condiciones_almacenamiento, proveedor_id, proveedor_nombre, recepcion_id,
        cantidad_inicial, cantidad_disponible, costo_unitario, iva_porcentaje,
        estado, origen, observaciones
      ) VALUES (
        p_farmacia_id, v_x.material_id, v_num_lote, v_x.fecha_vencimiento,
        v_mat.codigo_barras, v_mat.registro_sanitario, v_mat.laboratorio_fabricante, v_mat.presentacion_comercial,
        coalesce(v_mat.condiciones_almacenamiento, 'ambiente'), NULL, v_prov, v_recepcion_id,
        v_x.cantidad, v_x.cantidad, v_x.costo_unitario, 0,
        'disponible', 'saldo_inicial', NULLIF(v_obs_item, '')
      ) RETURNING id INTO v_lote_id;
    END IF;

    -- Registrar movimiento en stock_farmacia + Kardex inmutable con tipo 'saldo_inicial'
    PERFORM fn_mover_stock_lote(
      p_farmacia_id,
      v_x.material_id,
      v_x.cantidad,
      'saldo_inicial'::mov_farmacia_tipo,
      v_x.costo_unitario,
      NULL,
      NULL,
      NULL,
      concat_ws(' — ',
        'Saldo Inicial (' || v_radicado || ')',
        CASE WHEN coalesce(v_x.solo_agotar_existencia, false) THEN 'Solo hasta agotar' ELSE NULL END,
        NULLIF(trim(coalesce(v_x.observaciones, '')), '')
      ),
      v_prov,
      v_radicado,
      v_lote_id,
      v_recepcion_id,
      v_num_lote,
      v_x.fecha_vencimiento
    );

    -- Aplicar bandera "solo hasta agotar existencia" si corresponde
    IF coalesce(v_x.solo_agotar_existencia, false) THEN
      UPDATE stock_farmacia
         SET solo_agotar_existencia = true,
             updated_at = now()
       WHERE farmacia_id = p_farmacia_id
         AND material_id = v_x.material_id;
    END IF;

    -- Guardar detalle del acta INI
    INSERT INTO recepcion_items (
      recepcion_id, material_id, lote_id, numero_lote, fecha_vencimiento,
      codigo_barras, registro_sanitario, laboratorio_fabricante, presentacion,
      cantidad, costo_unitario, descuento_porcentaje, iva_porcentaje,
      subtotal, valor_descuento, valor_iva, valor_total,
      cumple_especificaciones, condiciones_almacenamiento, estado_recepcion, observaciones
    ) VALUES (
      v_recepcion_id, v_x.material_id, v_lote_id, v_num_lote, v_x.fecha_vencimiento,
      v_mat.codigo_barras, v_mat.registro_sanitario, v_mat.laboratorio_fabricante, v_mat.presentacion_comercial,
      v_x.cantidad, v_x.costo_unitario, 0, 0,
      v_tot, 0, 0, v_tot,
      true, coalesce(v_mat.condiciones_almacenamiento, 'ambiente'), 'disponible', NULLIF(v_obs_item, '')
    );

    v_count := v_count + 1;
  END LOOP;

  UPDATE recepciones_farmacia
     SET subtotal = v_sum_tot,
         descuento_total = 0,
         iva_total = 0,
         valor_total = v_sum_tot
   WHERE id = v_recepcion_id;

  RETURN jsonb_build_object(
    'id', v_recepcion_id,
    'radicado', v_radicado,
    'items_count', v_count,
    'valor_total', v_sum_tot
  );
END $$;

-- 9. Función atómica: Cerrar definitivamente el Inventario Inicial de una Farmacia (Candado)
CREATE OR REPLACE FUNCTION fn_cerrar_inventario_inicial(
  p_farmacia_id UUID,
  p_notas TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_farm RECORD;
  v_actas_iniciales INTEGER;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'No autenticado'; END IF;
  IF NOT (fn_es_admin() OR fn_tiene_permiso('farmacia.inventario_inicial')) THEN
    RAISE EXCEPTION 'No tiene permiso para cerrar el inventario inicial';
  END IF;

  SELECT id, nombre, inventario_inicial_cerrado
    INTO v_farm
    FROM farmacias
   WHERE id = p_farmacia_id
   FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'La farmacia no existe'; END IF;
  IF coalesce(v_farm.inventario_inicial_cerrado, false) THEN
    RAISE EXCEPTION 'El inventario inicial de "%" ya se encuentra cerrado definitivamente.', v_farm.nombre;
  END IF;

  SELECT count(*) INTO v_actas_iniciales
  FROM recepciones_farmacia
  WHERE farmacia_id = p_farmacia_id AND es_saldo_inicial = true;

  UPDATE farmacias
     SET inventario_inicial_cerrado = true,
         inventario_inicial_cerrado_at = now(),
         inventario_inicial_cerrado_por = v_uid,
         inventario_inicial_notas_cierre = NULLIF(trim(coalesce(p_notas, '')), ''),
         updated_at = now()
   WHERE id = p_farmacia_id;

  RETURN jsonb_build_object(
    'farmacia_id', p_farmacia_id,
    'cerrado', true,
    'actas_iniciales', v_actas_iniciales,
    'cerrado_at', now()
  );
END $$;

-- Permisos de ejecución para PostgREST
GRANT EXECUTE ON FUNCTION fn_registrar_saldo_inicial(UUID, TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION fn_cerrar_inventario_inicial(UUID, TEXT) TO authenticated, service_role;
