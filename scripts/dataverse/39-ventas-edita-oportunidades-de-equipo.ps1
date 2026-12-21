<#
  Equipo de Ventas: Create y Write Global en lo que cuelga de una oportunidad. Idempotente.

  Por que: las oportunidades de un concesionario son del equipo de su sede (script 35) y el
  equipo de ventas no es miembro de esos equipos. Con Create / Write Basic (script 25), al
  usar "Editar esta oportunidad" en una importada:
    - el cambio de fase fallaba (no podia cerrar la fila de fl_fasehistorico, que es del equipo);
    - las lineas, tareas, notas y adjuntos que anadia quedaban a su nombre y el concesionario
      no los veia.
  Comprobado en desarrollo el 21/12/2026 con una cuenta que solo tiene el rol de ventas.

  Lo que ventas puede tocar en pantalla lo sigue decidiendo la app; esto solo evita que
  Dataverse rechace lo que la app si le deja hacer. Solo sube privilegios, no quita ninguno.
#>
. "$PSScriptRoot\lib.ps1"

Write-Host "`n== Equipo de Ventas: crear y escribir en oportunidades de equipos de sede ==" -ForegroundColor Cyan
$rVentas = New-DvRole -Name "CRM Flotas B2B - Equipo de Ventas"
foreach ($t in "fl_lead", "fl_empresa", "fl_lineaoportunidad", "fl_fasehistorico", "fl_tarea", "fl_nota") {
    Grant-DvTablePrivileges -RoleId $rVentas -Table $t -Actions @("Create", "Write") -Depth "Global"
}
# Adjuntos (annotation): sus privilegios se llaman prv...Note.
Grant-DvTablePrivileges -RoleId $rVentas -Table "Note" -Actions @("Create", "Write") -Depth "Global"
Write-Host "`nHecho." -ForegroundColor Green
