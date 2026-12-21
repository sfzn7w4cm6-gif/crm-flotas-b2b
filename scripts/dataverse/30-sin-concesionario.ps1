<#
  Concesionario y sede "comodin" para los usuarios que generan leads sin pertenecer
  a ningun concesionario de la red (ej. equipo propio de EBRO). Asi aparecen solos
  en los filtros de Zona/Concesionario/Sede en vez de romper los lookups obligatorios
  del lead. Idempotente.
#>
. "$PSScriptRoot\lib.ps1"

# Desde el script 37 se llama "Equipo Flotas". Si el entorno aun lo tiene con el nombre antiguo,
# se mantiene ese (el 37 lo renombra): asi nunca se crean dos.
$api = "$($script:DvOrgUrl)/api/data/v9.2"
$antiguo = @((Invoke-RestMethod -Uri "$api/fl_concesionarios?`$select=fl_concesionarioid&`$filter=fl_nombre eq 'Sin concesionario'" -Headers (Get-DvHeaders)).value)
$nombreConc = if ($antiguo.Count) { "Sin concesionario" } else { "Equipo Flotas" }
Write-Host "--- Concesionario '$nombreConc' y sede 'Sin sede' ---"
$concId = Ensure-DvRecord -Table "fl_concesionario" -KeyField "fl_nombre" -KeyValue $nombreConc -Fields @{ fl_activo = $true }
$bind = DvLookupBind "fl_concesionario" "fl_concesionario" $concId
$sedeId = Ensure-DvRecord -Table "fl_ubicacion" -KeyField "fl_nombre" -KeyValue "Sin sede" -Fields @{ fl_activo = $true; "fl_concesionario@odata.bind" = $bind }

Write-Host "Concesionario: $concId"
Write-Host "Sede: $sedeId"
Write-Host "Listo."
