<#
  Numero de importacion: fl_importacion.fl_numero, autonumerico "IMP-0001", para distinguir
  las cargas en la seccion Importaciones (dos pueden llamarse igual). Idempotente.

  Las importaciones que ya existian no reciben numero solas (el autonumerico solo actua al
  crear): se les pone aqui, por orden de fecha, y la secuencia se deja en el siguiente.

  Requiere el script 35. Columna nueva en tabla ya registrada: no hay que regenerar nada.
#>
. "$PSScriptRoot\lib.ps1"
$api = "$($script:DvOrgUrl)/api/data/v9.2"

Write-Host "`n== fl_importacion.fl_numero ==" -ForegroundColor Cyan
Add-DvStringColumn -Entity "fl_importacion" -Name "fl_numero" -Label "Numero de importacion" -MaxLength 20 -AutoNumberFormat "IMP-{SEQNUM:4}"
Invoke-RestMethod -Uri "$api/PublishXml" -Headers (Get-DvHeaders) -Method Post -Body (@{ ParameterXml = "<importexportxml><entities><entity>fl_importacion</entity></entities></importexportxml>" } | ConvertTo-Json) | Out-Null

$filas = @((Invoke-RestMethod -Uri "$api/fl_importacions?`$select=fl_importacionid,fl_nombre,fl_numero,createdon&`$orderby=createdon asc" -Headers (Get-DvHeaders)).value)
$max = 0
foreach ($f in $filas) { if ($f.fl_numero -match '(\d+)$') { $max = [Math]::Max($max, [int]$Matches[1]) } }
$puestos = 0
foreach ($f in ($filas | Where-Object { -not $_.fl_numero })) {
    $max++; $num = 'IMP-{0:0000}' -f $max
    Invoke-RestMethod -Uri "$api/fl_importacions($($f.fl_importacionid))" -Headers (Get-DvHeaders) -Method Patch -Body (@{ fl_numero = $num } | ConvertTo-Json) | Out-Null
    Write-Host "    [+] $num  $($f.fl_nombre)"; $puestos++
}
if ($puestos) {
    Invoke-RestMethod -Uri "$api/SetAutoNumberSeed" -Headers (Get-DvHeaders) -Method Post -Body (@{ EntityName = "fl_importacion"; AttributeName = "fl_numero"; Value = ($max + 1) } | ConvertTo-Json) | Out-Null
    Write-Host "    Secuencia: la siguiente sera IMP-$('{0:0000}' -f ($max + 1))"
} else { Write-Host "    [=] todas las importaciones tienen numero" }
Write-Host "`nHecho." -ForegroundColor Green
