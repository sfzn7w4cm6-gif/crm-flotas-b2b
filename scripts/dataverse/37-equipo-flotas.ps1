<#
  Equipo Flotas (antes "Sin concesionario"): la gente de EBRO que contacta directamente con
  las empresas. Idempotente.

  1. Renombra el concesionario "Sin concesionario" a "Equipo Flotas" (la sede "Sin sede" no
     cambia). La app lo reconoce por cualquiera de los dos nombres.
  2. Columnas nuevas, que la app solo pide y muestra en las oportunidades de Equipo Flotas:
       fl_lead.fl_canalventa            Core / Venta directa / Renting / RAC
       fl_lead.fl_buyback               Si / No
       fl_lineaoportunidad.fl_tipovehiculo   VN / VO (por modelo)
       fl_nota.fl_versionoferta         numero de version del PDF de la oferta. Una nota con
                                        este numero es una version de la oferta: el PDF va
                                        adjunto y el texto es el comentario de lo que cambia.

  3. Equipo de Ventas: Assign Global en fl_empresa. Quien de ventas lleva Equipo Flotas puede
     dar de alta una oportunidad a nombre de otro comercial del equipo, y la empresa tiene que
     quedar tambien a nombre de ese comercial para que pueda verla.

  Columnas nuevas en tablas ya registradas: no hay que regenerar nada.
#>
. "$PSScriptRoot\lib.ps1"
$api = "$($script:DvOrgUrl)/api/data/v9.2"

Write-Host "`n== Nombre: Equipo Flotas ==" -ForegroundColor Cyan
$antiguos = @((Invoke-RestMethod -Uri "$api/fl_concesionarios?`$select=fl_concesionarioid&`$filter=fl_nombre eq 'Sin concesionario'" -Headers (Get-DvHeaders)).value)
$nuevos = @((Invoke-RestMethod -Uri "$api/fl_concesionarios?`$select=fl_concesionarioid&`$filter=fl_nombre eq 'Equipo Flotas'" -Headers (Get-DvHeaders)).value)
if ($antiguos.Count -and $nuevos.Count) { throw "Existen a la vez 'Sin concesionario' y 'Equipo Flotas'. Revisar a mano antes de seguir." }
if ($antiguos.Count) {
    Invoke-RestMethod -Uri "$api/fl_concesionarios($($antiguos[0].fl_concesionarioid))" -Headers (Get-DvHeaders) -Method Patch -Body (@{ fl_nombre = "Equipo Flotas" } | ConvertTo-Json) | Out-Null
    Write-Host "    [+] 'Sin concesionario' pasa a llamarse 'Equipo Flotas'"
} elseif ($nuevos.Count) { Write-Host "    [=] ya se llama 'Equipo Flotas'" }
else { Write-Warning "No existe el concesionario comodin. Ejecutar antes 30-sin-concesionario.ps1." }

Write-Host "`n== Columnas ==" -ForegroundColor Cyan
Add-DvChoiceColumn -Entity "fl_lead" -Name "fl_canalventa" -Label "Canal de venta" -Options @("Core", "Venta directa", "Renting", "RAC")
Add-DvBoolColumn -Entity "fl_lead" -Name "fl_buyback" -Label "Buyback"
Add-DvChoiceColumn -Entity "fl_lineaoportunidad" -Name "fl_tipovehiculo" -Label "Tipo de vehiculo" -Options @("VN", "VO")
Add-DvIntColumn -Entity "fl_nota" -Name "fl_versionoferta" -Label "Version de la oferta" -Min 1 -Max 9999

Write-Host "`n== Privilegios ==" -ForegroundColor Cyan
$rVentas = New-DvRole -Name "CRM Flotas B2B - Equipo de Ventas"
Grant-DvTablePrivileges -RoleId $rVentas -Table "fl_empresa" -Actions @("Assign") -Depth "Global"

Invoke-RestMethod -Uri "$api/PublishXml" -Headers (Get-DvHeaders) -Method Post -Body (@{ ParameterXml = "<importexportxml><entities><entity>fl_lead</entity><entity>fl_lineaoportunidad</entity><entity>fl_nota</entity></entities></importexportxml>" } | ConvertTo-Json) | Out-Null
Write-Host "`nHecho." -ForegroundColor Green
