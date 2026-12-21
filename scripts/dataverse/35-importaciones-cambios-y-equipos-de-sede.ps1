<#
  Tanda de diciembre de 2026 (pedida por Ariadna). Idempotente.

  1. fl_importacion: una fila por carga de oportunidades desde Excel (el historico es la
     primera). fl_lead.fl_importacion enlaza cada oportunidad importada con su carga: si
     lo tiene, viene de una importacion; si no, se creo en la app. Seccion "Importaciones"
     y filtro "Forma de alta", solo para Equipo de Ventas.
  2. fl_cambio: historial de cambios de cada oportunidad (quien, cuando, que campo, valor
     anterior y nuevo). Lo escribe la app al guardar; lo lee solo Equipo de Ventas (icono
     de informacion del registro). Es OrganizationOwned: el concesionario puede crear filas
     pero no leerlas.
  3. Visibilidad por sede: un equipo propietario por sede ("CRM Flotas Sede - <sede>",
     guardado en fl_ubicacion.fl_equipo) con el rol Concesionario. Sus miembros son los
     usuarios que llevan esa sede o su concesionario entero. Las oportunidades pasan a ser
     del equipo de su sede (y con ellas, por cascada, lineas, historico, tareas y notas),
     asi que las ven todos los que llevan la sede, las cree quien las cree. Quien puede
     editarlas (solo su comercial) lo decide la app. "Sin concesionario" no cambia: sus
     oportunidades siguen siendo de su comercial.
  4. Equipo de Ventas puede cambiar el comercial y el CIF de cualquier oportunidad:
     Assign Global en las tablas de la oportunidad y Write Global en fl_empresa.

  fl_importacion y fl_cambio ya figuran como origenes nativos en power.config.json y viajan con
  pac code push: NO hay que ejecutar pac code add-data-source en otros entornos (CLAUDE.md, 18).

  El ultimo paso no toca las oportunidades sin comercial: son del equipo de su concesionario.
#>
. "$PSScriptRoot\lib.ps1"
$api = "$($script:DvOrgUrl)/api/data/v9.2"
function Q($u) {
    $url = "$api/$u"; $todo = @()
    while ($url) { $r = Invoke-RestMethod -Uri $url -Headers (Get-DvHeaders); $todo += $r.value; $url = $r.'@odata.nextLink' }
    return $todo
}
function Relacionar($set, $id, $rel, $destino) {
    $body = @{ "@odata.id" = "$api/$destino" } | ConvertTo-Json
    try { Invoke-RestMethod -Uri "$api/$set($id)/$rel/`$ref" -Headers (Get-DvHeaders) -Method Post -Body $body | Out-Null }
    catch { if ("$_ $($_.ErrorDetails.Message)" -notmatch "duplicate|already|ya existe|0x80040237") { throw } }
}

Write-Host "--- fl_importacion ---"
New-DvTable -Name "fl_importacion" -DisplayName "Importacion" -DisplayCollectionName "Importaciones" -PrimaryColumnName "fl_nombre" -PrimaryColumnLabel "Nombre" -Ownership "OrganizationOwned"
Add-DvChoiceColumn -Entity "fl_importacion" -Name "fl_tipo" -Label "Tipo" -Options @("Historico", "Importacion de Excel")
Add-DvDateColumn -Entity "fl_importacion" -Name "fl_fecha" -Label "Fecha de la carga"
Add-DvStringColumn -Entity "fl_importacion" -Name "fl_archivo" -Label "Archivo" -MaxLength 300
Add-DvStringColumn -Entity "fl_importacion" -Name "fl_realizadapor" -Label "Realizada por" -MaxLength 200
Add-DvIntColumn -Entity "fl_importacion" -Name "fl_numoportunidades" -Label "Oportunidades cargadas" -Min 0 -Max 1000000
New-DvLookup -ReferencingEntity "fl_lead" -SchemaName "fl_importacion" -ReferencedEntity "fl_importacion" -Label "Importacion"

Write-Host "--- fl_cambio ---"
New-DvTable -Name "fl_cambio" -DisplayName "Cambio" -DisplayCollectionName "Cambios" -PrimaryColumnName "fl_titulo" -PrimaryColumnLabel "Campo" -Ownership "OrganizationOwned"
Add-DvStringColumn -Entity "fl_cambio" -Name "fl_campo" -Label "Columna" -MaxLength 100
Add-DvMemoColumn -Entity "fl_cambio" -Name "fl_valoranterior" -Label "Valor anterior" -MaxLength 4000
Add-DvMemoColumn -Entity "fl_cambio" -Name "fl_valornuevo" -Label "Valor nuevo" -MaxLength 4000
Add-DvStringColumn -Entity "fl_cambio" -Name "fl_autor" -Label "Autor" -MaxLength 200
New-DvLookup -ReferencingEntity "fl_cambio" -SchemaName "fl_lead" -ReferencedEntity "fl_lead" -Label "Oportunidad"

Write-Host "--- fl_ubicacion.fl_equipo ---"
New-DvLookup -ReferencingEntity "fl_ubicacion" -SchemaName "fl_equipo" -ReferencedEntity "team" -Label "Equipo propietario de la sede"

Write-Host "--- Publicar ---"
$xml = "<importexportxml><entities><entity>fl_importacion</entity><entity>fl_cambio</entity><entity>fl_lead</entity><entity>fl_ubicacion</entity></entities></importexportxml>"
Invoke-RestMethod -Uri "$api/PublishXml" -Headers (Get-DvHeaders) -Method Post -Body (@{ ParameterXml = $xml } | ConvertTo-Json) | Out-Null
Write-Host "    [+] publicado"

Write-Host "--- Privilegios ---"
$rConcesionario = New-DvRole -Name "CRM Flotas B2B - Concesionario"
$rVentas = New-DvRole -Name "CRM Flotas B2B - Equipo de Ventas"
$rAdmin = New-DvRole -Name "CRM Flotas B2B - Administrador"
$TODO_ORG = @("Create", "Read", "Write", "Delete", "Append", "AppendTo")
# Importaciones: solo ventas y administracion
Grant-DvTablePrivileges -RoleId $rVentas -Table "fl_importacion" -Actions @("Create", "Read", "Write", "Append", "AppendTo") -Depth "Global"
Grant-DvTablePrivileges -RoleId $rAdmin -Table "fl_importacion" -Actions $TODO_ORG -Depth "Global"
# Cambios: todos los escriben, solo ventas y administracion los leen
Grant-DvTablePrivileges -RoleId $rConcesionario -Table "fl_cambio" -Actions @("Create", "Append", "AppendTo") -Depth "Global"
Grant-DvTablePrivileges -RoleId $rVentas -Table "fl_cambio" -Actions @("Create", "Read", "Append", "AppendTo") -Depth "Global"
Grant-DvTablePrivileges -RoleId $rAdmin -Table "fl_cambio" -Actions $TODO_ORG -Depth "Global"
# Ventas cambia el comercial (reasignar, con cascada a los hijos) y el CIF (que es de la empresa)
foreach ($t in @("fl_lead", "fl_fasehistorico", "fl_tarea", "fl_lineaoportunidad", "fl_nota")) {
    Grant-DvTablePrivileges -RoleId $rVentas -Table $t -Actions @("Assign") -Depth "Global"
}
try { Grant-DvTablePrivileges -RoleId $rVentas -Table "Note" -Actions @("Assign") -Depth "Global" } catch { Write-Host "    [!] adjuntos (Assign): $($_.Exception.Message)" }
Grant-DvTablePrivileges -RoleId $rVentas -Table "fl_empresa" -Actions @("Write") -Depth "Global"

Write-Host "--- Equipos por sede ---"
$yo = (Invoke-RestMethod -Uri "$api/WhoAmI" -Headers (Get-DvHeaders)).UserId
$concs = Q "fl_concesionarios?`$select=fl_concesionarioid,fl_nombre"
$sinConc = @($concs | Where-Object { $_.fl_nombre -in @('Sin concesionario', 'Equipo Flotas') } | ForEach-Object { $_.fl_concesionarioid })
$sedes = Q "fl_ubicacions?`$select=fl_ubicacionid,fl_nombre,_fl_concesionario_value,_fl_equipo_value"
$equipoDe = @{}; $nuevos = 0
foreach ($s in $sedes) {
    if ($sinConc -contains $s._fl_concesionario_value) { continue }
    $teamId = $s._fl_equipo_value
    if (-not $teamId) {
        $nombre = "CRM Flotas Sede - $($s.fl_nombre)"
        $existente = Q "teams?`$select=teamid&`$filter=name eq '$($nombre -replace "'", "''")' and teamtype eq 0"
        if ($existente.Count -gt 0) { $teamId = $existente[0].teamid }
        else {
            $body = @{
                name = $nombre; teamtype = 0
                description = "Propietario de las oportunidades de la sede $($s.fl_nombre) en CRM Flotas B2B"
                "businessunitid@odata.bind" = "/businessunits($($script:DvRootBusinessUnitId))"
                "administratorid@odata.bind" = "/systemusers($yo)"
            } | ConvertTo-Json
            $resp = Invoke-WebRequest -Uri "$api/teams" -Headers (Get-DvHeaders) -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($body)) -UseBasicParsing
            $teamId = ("$($resp.Headers['OData-EntityId'])" -replace ".*teams\(([0-9a-fA-F-]+)\).*", '$1')
            $nuevos++
        }
        Relacionar "teams" $teamId "teamroles_association" "roles($rConcesionario)"
        Invoke-RestMethod -Uri "$api/fl_ubicacions($($s.fl_ubicacionid))" -Headers (Get-DvHeaders) -Method Patch -Body (@{ "fl_equipo@odata.bind" = "/teams($teamId)" } | ConvertTo-Json) | Out-Null
    }
    $equipoDe[$s.fl_ubicacionid] = $teamId
}
Write-Host "    [=] $($equipoDe.Count) equipos de sede ($nuevos nuevos)"

Write-Host "--- Miembros: quien lleva cada sede o su concesionario entero ---"
$cuentas = @{}; foreach ($c in (Q "systemusers?`$select=systemuserid&`$filter=isdisabled eq false")) { $cuentas[$c.systemuserid] = $true }
$usuarios = @{}; foreach ($u in (Q "fl_usuarioapps?`$select=fl_usuarioappid,fl_activo,_fl_systemuserid_value")) { $usuarios[$u.fl_usuarioappid] = $u }
$asigs = Q "fl_asignacions?`$select=_fl_usuarioapp_value,_fl_concesionario_value,_fl_ubicacion_value"
$m = 0
foreach ($s in $sedes) {
    $teamId = $equipoDe[$s.fl_ubicacionid]; if (-not $teamId) { continue }
    $ya = @{}; foreach ($x in (Q "teams($teamId)/teammembership_association?`$select=systemuserid")) { $ya[$x.systemuserid] = $true }
    foreach ($a in $asigs) {
        $toca = if ($a._fl_ubicacion_value) { $a._fl_ubicacion_value -eq $s.fl_ubicacionid } else { $a._fl_concesionario_value -eq $s._fl_concesionario_value }
        if (-not $toca) { continue }
        $u = $usuarios[$a._fl_usuarioapp_value]
        if (-not $u -or $u.fl_activo -eq $false -or -not $u._fl_systemuserid_value -or -not $cuentas[$u._fl_systemuserid_value] -or $ya[$u._fl_systemuserid_value]) { continue }
        Relacionar "teams" $teamId "teammembership_association" "systemusers($($u._fl_systemuserid_value))"
        $ya[$u._fl_systemuserid_value] = $true; $m++
    }
}
Write-Host "    [+] $m altas en equipos de sede"

Write-Host "--- Oportunidades al equipo de su sede ---"
$n = 0
foreach ($l in (Q "fl_leads?`$select=fl_leadid,fl_numero,_fl_ubicacion_value,_ownerid_value,_fl_comercial_value")) {
    # Las que no tienen comercial son del equipo de su concesionario (su sede es provisional): no se tocan.
    if (-not $l._fl_comercial_value) { continue }
    $teamId = $equipoDe[$l._fl_ubicacion_value]
    if (-not $teamId -or $l._ownerid_value -eq $teamId) { continue }
    Invoke-RestMethod -Uri "$api/fl_leads($($l.fl_leadid))" -Headers (Get-DvHeaders) -Method Patch -Body (@{ "ownerid@odata.bind" = "/teams($teamId)" } | ConvertTo-Json) | Out-Null
    $n++
}
Write-Host "    [+] $n oportunidades reasignadas a su equipo de sede"

Write-Host "=== Listo ==="
