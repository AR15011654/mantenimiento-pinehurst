-- Migración 19: los repuestos usados en un MANTENIMIENTO se descuentan aunque no haya existencia;
-- el artículo queda en NEGATIVO hasta que se registre la entrada de ajuste. Las salidas sueltas
-- (pestaña Salida del inventario) siguen sin permitir sacar más de lo que hay.
begin;

do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.inv_articulos'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%existencia%>=%0%'
  loop
    execute format('alter table public.inv_articulos drop constraint %I', c.conname);
  end loop;
end $$;

create or replace function public.inv_registrar_salida(p_articulo_id uuid, p_cantidad numeric, p_codigo_empleado text,
  p_maquina_id uuid, p_mantenimiento_id uuid, p_observacion text, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare u public.usuarios; a public.inv_articulos; e public.empleados; m public.maquinas; t public.mantenimientos;
        v_prev public.inv_movimientos; v_maquina uuid; v_snap text; v_id bigint;
begin
  u := public.exigir_usuario();
  select * into v_prev from public.inv_movimientos where idempotency_key = p_idempotency_key;
  if v_prev.id is not null then return jsonb_build_object('id', v_prev.id, 'existencia', v_prev.existencia_despues, 'repetido', true); end if;
  select * into a from public.inv_articulos where id = p_articulo_id for update;
  if a.id is null or not public.inv_puede(a.modulo_id) then perform public.fallar('sin_acceso', 'No tiene acceso a este repuesto.'); end if;
  if not a.activo then perform public.fallar('inactivo', 'El repuesto ' || a.codigo || ' está dado de baja.'); end if;
  if p_cantidad is null or p_cantidad <= 0 then perform public.fallar('cantidad', 'La cantidad debe ser mayor que cero.'); end if;

  if p_mantenimiento_id is not null then
    select * into t from public.mantenimientos where id = p_mantenimiento_id;
    if t.id is null or not public.puede_trabajar_mantenimiento(t.id) then perform public.fallar('sin_acceso', 'No puede registrar en este trabajo.'); end if;
    if t.estado <> 'en_proceso' then perform public.fallar('estado', 'Solo se pueden registrar repuestos en un trabajo en proceso.'); end if;
    if t.modulo_id is distinct from a.modulo_id then perform public.fallar('modulo', 'El repuesto es de otro inventario.'); end if;
    select * into e from public.empleados where id = t.mecanico_id;
    if t.mecanico_id is null then e.codigo := t.snap_mecanico_codigo; e.nombre := t.snap_mecanico_nombre; end if;   -- externo o código no registrado
    v_maquina := t.maquina_id; v_snap := t.snap_maquina;
    select * into m from public.maquinas where id = t.maquina_id;
  else
    e := public.inv_empleado(p_codigo_empleado);
    if p_maquina_id is not null then
      select * into m from public.maquinas where id = p_maquina_id;
      if m.id is null or not public.tiene_acceso(m.modulo_id, m.area_id) then perform public.fallar('maquina_sin_acceso', 'No tiene acceso a esta máquina.'); end if;
      if m.modulo_id is distinct from a.modulo_id then perform public.fallar('modulo', 'La máquina es de otro módulo.'); end if;
      v_maquina := m.id;
      select concat_ws(' · ', tm.nombre, f.nombre, m.modelo) into v_snap
        from public.maquinas x left join public.tipos_maquina tm on tm.id = x.tipo_id left join public.fabricantes f on f.id = x.fabricante_id
       where x.id = m.id;
      v_snap := coalesce(nullif(v_snap, ''), m.asset_id);
    end if;
  end if;

  -- Repuestos usados en un mantenimiento: se registran aunque no haya existencia (queda en negativo
  -- hasta que se haga el ajuste con una entrada). Las salidas sueltas del inventario siguen validando.
  if p_mantenimiento_id is null and a.existencia < round(p_cantidad, 2) then
    perform public.fallar('sin_existencia', format('No hay suficiente existencia de %s (%s): hay %s y se piden %s.',
      a.codigo, a.descripcion, trim_scale(a.existencia), trim_scale(round(p_cantidad, 2))));
  end if;
  update public.inv_articulos set existencia = existencia - round(p_cantidad, 2), actualizado_en = now()
   where id = a.id returning * into a;
  insert into public.inv_movimientos (modulo_id, articulo_id, tipo, cantidad, precio_unitario, costo_total, existencia_despues,
      empleado_id, snap_empleado_codigo, snap_empleado_nombre, maquina_id, snap_maquina_qr, snap_maquina, mantenimiento_id,
      observacion, usuario_id, idempotency_key)
    values (a.modulo_id, a.id, 'salida', round(p_cantidad, 2), a.precio_usd, round(p_cantidad * a.precio_usd, 2), a.existencia,
      e.id, e.codigo, e.nombre, v_maquina, coalesce(m.qr, m.asset_id), v_snap, p_mantenimiento_id,
      nullif(btrim(p_observacion), ''), u.id, p_idempotency_key)
    returning id into v_id;
  if p_mantenimiento_id is not null then
    insert into public.mantenimiento_eventos (mantenimiento_id, evento, usuario_id, datos)
      values (p_mantenimiento_id, 'repuesto', u.id, jsonb_build_object('movimiento_id', v_id, 'codigo', a.codigo, 'cantidad', round(p_cantidad, 2)));
  end if;
  return jsonb_build_object('id', v_id, 'existencia', a.existencia);
end $$;

commit;
