# Marcación en campo en Render y Supabase

El servidor se conecta por SQL a PostgreSQL. La interfaz usa las rutas del servidor y las credenciales de la base se configuran en Render.

1. Elegir el proyecto Supabase y ejecutar `supabase-schema.sql` desde SQL Editor. El esquema `marcacion_campo` se mantiene fuera de los esquemas expuestos por la Data API.
2. Crear un usuario PostgreSQL dedicado y concederle USAGE en `marcacion_campo`, SELECT, INSERT, UPDATE y DELETE en sus tablas y USAGE en sus secuencias. Crear y guardar su contraseña por un canal seguro.
3. En Supabase, obtener los datos de **Connect → Session pooler**, puerto 5432. Usar el usuario dedicado con el sufijo del proyecto que indica el panel y obtener el certificado CA desde la configuración de SSL.
4. Conectar a Render un repositorio privado cuyo directorio raíz sea esta aplicación. Al importar `render.yaml`, completar `DATABASE_URL` con la URL de conexión, `DATABASE_CA_CERT` con el certificado PEM y `MARCACION_EQUIPO` y `MARCACION_IVANIA` con contraseñas nuevas.
5. En el despliegue, probar el acceso y crear un usuario, un horario y una incidencia de prueba. Confirmar que aparezcan tras reiniciar el servicio.

La base local del piloto queda en SQLite. Supabase comienza con un esquema nuevo. No se trasladan las marcas, selfies ni cuentas locales por defecto.


## Actualización de auditoría

Antes de publicar, ejecutar de nuevo supabase-schema.sql y conceder al rol de la aplicación SELECT, INSERT y DELETE en marcacion_campo.audit_log y USAGE en la secuencia marcacion_campo.audit_log_id_seq.

En conexión directa se usa la IP del socket. Con RENDER=true, el servicio debe recibir el tráfico únicamente por el ingreso de Render. Se lee X-Forwarded-For desde la derecha y se omiten las direcciones internas finales de los proxies y luego un salto de Cloudflare si está presente. Si viene CF-Connecting-IP, debe coincidir. Si faltan datos fiables, se conserva la marca con origen sin confirmar. La IP identifica una conexión compartible, no acredita identidad ni ubicación.

Probar una entrada y una salida desde dos conexiones conocidas y revisar sus direcciones en Auditoría y seguridad. Los registros históricos sin IP no se modifican. Revisar periódicamente las redes de Cloudflare en https://www.cloudflare.com/ips-v4 y https://www.cloudflare.com/ips-v6. Referencia de Render https://render.com/articles/how-render-handles-ddos-attacks

Para probar la detección de la conexión actual, abrir /api/connection-status. El resultado indica si se detectó una IP y el origen o motivo de descarte. No incluye la dirección ni recupera datos de otras solicitudes.
