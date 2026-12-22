param([switch]$Demo)
if ($Demo) {
    $env:MARCACION_EQUIPO = 'Equipo-Prueba-01'
    $env:MARCACION_IVANIA = 'Ivania-Prueba-01'
    $env:MARCACION_HOST = '127.0.0.1'
    $env:MARCACION_DB = 'piloto.sqlite'
}
Push-Location $PSScriptRoot
try { node server.mjs } finally { Pop-Location }
