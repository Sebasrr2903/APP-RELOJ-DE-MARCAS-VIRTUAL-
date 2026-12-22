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

El modo demo crea su propia base SQLite al arrancar. El ZIP incluye el esquema SQL y la configuración para conectar a Supabase desde Render. Consultá RENDER-SUPABASE.md para ese despliegue. La aprobación sigue bloqueada cuando falta GPS verificable.


## Arquitectura modelo-vista-controlador

- `server.mjs` inicia HTTP, publica los tres recursos de la vista y delega las solicitudes de la API.
- `controllers/api.mjs` gestiona rutas, sesiones, permisos y respuestas HTTP.
- `models/users.mjs`, `models/schedules.mjs` y `models/marks.mjs` contienen las reglas de negocio y las consultas por área. La conexión y los adaptadores para SQLite y PostgreSQL están en `models/connection.mjs` y `models/database.mjs`.
- `views/index.html`, `views/styles.css` y `views/app.js` definen la interfaz, los estilos y la interacción en el navegador.
- `test/api.test.mjs` prueba la aplicación con SQLite en memoria. Ejecutá `npm.cmd run check` desde la raíz del proyecto para validar la sintaxis y correr las pruebas.

## Auditoría y seguridad

Ivania puede consultar accesos correctos y fallidos, cierres explícitos, altas, horarios, marcas y revisiones completadas. El historial consulta las coordenadas desde la marca y estima el navegador y dispositivo. No copia fotos ni guarda contraseñas. Los eventos previos a la instalación no tienen IP histórica.

Se muestran 90 días en hora de Costa Rica. El servidor elimina eventos vencidos al arrancar y cada hora sin borrar marcas. IP habitual indica coincidencia con el evento autenticado anterior. Se compara cada salida con la última entrada abierta por orden de recepción. IP compartida señala cuentas distintas con marcas desde la misma IP en el mismo día de Costa Rica. Tres fallos por nombre o IP en diez minutos generan una alerta. El nombre indicado en un intento fallido no identifica a quien lo hizo.
