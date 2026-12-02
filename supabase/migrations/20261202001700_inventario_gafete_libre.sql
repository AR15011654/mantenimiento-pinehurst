-- Migración 17: el gafete del inventario (Entrada / Salida) acepta a cualquier empleado ACTIVO,
-- igual que el QR del mecánico desde la migración 14. Antes un técnico sin "puede registrar otros"
-- solo podía usar su propio código, y una cuenta de técnico sin empleado ligado no podía registrar nada.
begin;

create or replace function public.inv_empleado(p_codigo text)
returns public.empleados language plpgsql stable security definer set search_path = public, pg_temp as $$
declare e public.empleados;
begin
  perform public.exigir_usuario();
  if coalesce(btrim(p_codigo), '') = '' then perform public.fallar('empleado', 'Escriba el código del empleado.'); end if;
  select * into e from public.empleados
   where codigo = btrim(p_codigo) or codigo_sin_ceros = public.codigo_sin_ceros(p_codigo)
   order by (codigo = btrim(p_codigo)) desc, activo desc limit 1;
  if e.id is null then perform public.fallar('empleado', 'No existe un empleado con el código ' || btrim(p_codigo) || '.'); end if;
  if not e.activo then perform public.fallar('empleado', 'El empleado ' || e.codigo || ' está inactivo.'); end if;
  return e;
end $$;

revoke execute on function public.inv_empleado(text) from public, anon;

commit;
