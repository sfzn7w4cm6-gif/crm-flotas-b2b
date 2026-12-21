<#
  Tamano maximo de archivo del entorno: de 5 MB a 20 MB (organization.maxuploadfilesize).
  Es el limite de los adjuntos (annotation.documentbody): PDF de la oferta, tareas y notas.
  La app lo refleja en MAX_ADJUNTO_MB (src/lib/adjuntosService.ts): deben coincidir.

  OJO: es un ajuste de TODO el entorno, no solo de esta app. Solo sube: si el entorno ya
  admite 20 MB o mas, no toca nada. Idempotente.
#>
. "$PSScriptRoot\lib.ps1"
$api = "$($script:DvOrgUrl)/api/data/v9.2"
$objetivo = 20 * 1024 * 1024

Write-Host "`n== Tamano maximo de archivo ==" -ForegroundColor Cyan
$org = (Invoke-RestMethod -Uri "$api/organizations?`$select=organizationid,maxuploadfilesize" -Headers (Get-DvHeaders)).value[0]
if ($org.maxuploadfilesize -ge $objetivo) {
    Write-Host "    [=] ya admite $([Math]::Round($org.maxuploadfilesize / 1MB)) MB"
} else {
    Invoke-RestMethod -Uri "$api/organizations($($org.organizationid))" -Headers (Get-DvHeaders) -Method Patch -Body (@{ maxuploadfilesize = $objetivo } | ConvertTo-Json) | Out-Null
    Write-Host "    [+] de $([Math]::Round($org.maxuploadfilesize / 1MB)) MB a 20 MB"
}
Write-Host "`nHecho." -ForegroundColor Green
