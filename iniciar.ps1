param([switch]$Demo)
$previousAdmin = $env:MARCACION_ADMIN
if ($Demo) {
    if ($env:DATABASE_URL -or $env:RENDER) { throw 'El modo demo requiere SQLite local.' }
    $demoAdmin = node -e "console.log(require('node:crypto').randomBytes(18).toString('base64url'))"
    if (-not $demoAdmin) { throw 'No se pudo generar el acceso de prueba.' }
    $env:MARCACION_ADMIN = $demoAdmin
    Write-Host "Admin local - clave temporal para esta demo: $demoAdmin"
    $env:MARCACION_EQUIPO = 'Equipo-Prueba-01'
    $env:MARCACION_IVANIA = 'Ivania-Prueba-01'
    $env:MARCACION_HOST = '127.0.0.1'
    $env:MARCACION_DB = 'piloto.sqlite'
}
Push-Location $PSScriptRoot
try { node server.mjs } finally { Pop-Location; $env:MARCACION_ADMIN = $previousAdmin }
