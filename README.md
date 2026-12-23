# Marcación en campo

## Abrir el proyecto

1. Extraé el ZIP.
2. En Visual Studio Code, abrí `Marcacion-en-campo.code-workspace`. En Visual Studio, usá **Archivo → Abrir → Carpeta** y elegí la carpeta extraída.
3. Con Node.js 24 instalado, abrí la terminal PowerShell en la carpeta del proyecto y ejecutá:

```powershell
npm.cmd ci
.\iniciar.ps1 -Demo
```

4. Abrí http://127.0.0.1:4173/ en el navegador.

| Rol | Usuario | Contraseña de prueba |
| --- | --- | --- |
| Personal | Equipo | Equipo-Prueba-01 |
| Supervisión | Ivania | Ivania-Prueba-01 |
| Administración | Admin | Clave temporal que muestra iniciar.ps1 -Demo en la terminal local |

El modo demo crea su propia base SQLite al arrancar. El ZIP incluye el esquema SQL y la configuración para conectar a Supabase desde Render. Consultá RENDER-SUPABASE.md para ese despliegue. Ivania y Admin pueden aprobar, rechazar o solicitar aclaración en cada marca pendiente, aunque no haya GPS verificable. La aprobación manual queda registrada y conserva el estado del GPS.


## Arquitectura modelo-vista-controlador

- `server.mjs` inicia HTTP, publica los tres recursos de la vista y delega las solicitudes de la API.
- `controllers/api.mjs` gestiona rutas, sesiones, permisos y respuestas HTTP.
- `models/users.mjs`, `models/schedules.mjs` y `models/marks.mjs` contienen las reglas de negocio y las consultas por área. La conexión y los adaptadores para SQLite y PostgreSQL están en `models/connection.mjs` y `models/database.mjs`.
- `views/index.html`, `views/styles.css` y `views/app.js` definen la interfaz, los estilos y la interacción en el navegador.
- `test/api.test.mjs` prueba la aplicación con SQLite en memoria. Ejecutá `npm.cmd run check` desde la raíz del proyecto para validar la sintaxis y correr las pruebas.

## Auditoría y seguridad

Ivania puede consultar accesos correctos y fallidos, cierres explícitos, altas, horarios, marcas y revisiones completadas. El historial consulta las coordenadas desde la marca y estima el navegador y dispositivo. No copia fotos ni guarda contraseñas. Los eventos previos a la instalación no tienen IP histórica.

Se muestran 90 días en hora de Costa Rica. El servidor elimina eventos vencidos al arrancar y cada hora sin borrar marcas. IP habitual indica coincidencia con el evento autenticado anterior. Se compara cada salida con la última entrada abierta por orden de recepción. IP compartida señala cuentas distintas con marcas desde la misma IP en el mismo día de Costa Rica. Tres fallos por nombre o IP en diez minutos generan una alerta. El nombre indicado en un intento fallido no identifica a quien lo hizo.

## Administración

Admin puede revisar marcas y consultar la auditoría, gestionar horarios y dar de alta personal, con un historial de acciones separado. Solo Admin puede crear supervisores desde Personal y jornadas → Crear usuario. El rol predeterminado es Empleado. Los supervisores pueden dar de alta empleados, sin conceder privilegios a otros usuarios.

En el servidor, la cuenta se activa mediante MARCACION_ADMIN. Configurá un secreto independiente de 12 a 128 caracteres. Si no está definido, las otras cuentas siguen funcionando. Si ya existe un empleado llamado Admin, permanece como personal y se deshabilita la cuenta administrativa para evitar una colisión.

El archivo render.yaml solicita a Render generar el secreto mediante generateValue cuando se sincroniza el Blueprint. Para servicios configurados manualmente, agregá MARCACION_ADMIN en Environment y volvé a desplegar. No copies el secreto en el repositorio.

Para habilitar nuevas cuentas de supervisión en PostgreSQL, ejecutá migracion-roles.sql con el propietario de la tabla staff. Las cuentas de personal existentes conservan su acceso de empleado. SQLite se actualiza al iniciar.

## Eliminación de empleados

En Personal y jornadas, Admin y los supervisores pueden eliminar cuentas individuales de empleados tras confirmar el nombre. Se borran las credenciales y se bloquea el acceso de todas sus sesiones desde la siguiente petición. La cuenta sale de los listados activos y conserva su nombre reservado para evitar la reasignación de datos. Las marcas, el historial de horarios y la auditoría se conservan según sus plazos de retención. Las cuentas de supervisión y las cuentas integradas Equipo, Ivania y Admin están protegidas.

## Equipo Windows opcional

El agente portátil se compila con agent-windows/compilar.ps1 y .NET Framework en Windows. Distribuí el ejecutable por un canal interno autorizado. No se instala ni necesita permisos de administrador. Consultá agent-windows/LEEME.txt.

En Mi jornada, cada empleado puede adjuntar una ficha al marcar. La aplicación la conserva durante el plazo de auditoría de 90 días en audit_log.target para eventos de entrada y salida. En otras acciones se mantiene el uso previo de target. No requiere migración de datos. Las fichas vencen a los diez minutos y se aceptan hasta dos minutos de diferencia si el reloj local va adelantado.

Supervisión y Admin pueden buscar por nombre de equipo y consultar los cambios de nombre en la auditoría. Estos datos declarados no certifican quién usó una computadora ni su identidad física. Un empleado puede compartir una ficha o modificarla. Las alertas no bloquean la marcación.

## Recordatorios de marcación

En Mi jornada se muestra la próxima entrada o salida y un aviso desde cinco minutos antes. Los avisos del sistema requieren permiso, navegador compatible, página abierta y sesión activa. El cálculo usa hora de Costa Rica y admite turnos nocturnos. Una marca recibida para el movimiento correspondiente evita el recordatorio de la aplicación. Para avisos independientes del navegador, descargar e importar Marcaciones.ics en un calendario compatible con alarmas. La copia abarca hasta 14 días y no se sincroniza. Si cambia el horario, reemplazar los eventos importados.
