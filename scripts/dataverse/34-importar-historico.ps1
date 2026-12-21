<#
  Carga de una sola vez del historico de oportunidades que la red llevaba en Excel
  (hoja "FLEET BY DEALER": una fila por modelo; columnas EMPRESA, DEALER, FECHA, ESTADO,
  MODELO, MOTOR, ACABADO, UNIDADES, DESCUENTO EBRO, DESCUENTO DEALER, COMPETIDORES,
  COMENTARIOS). El Excel tiene datos reales: NO se sube al repositorio.

  Reglas acordadas con Ariadna (17/12/2026):
  - Una oportunidad por empresa + concesionario + fase; cada fila es un modelo (linea).
  - ESTADO: "En proceso" (o vacio) -> 5. Negociacion; GANADA y CERRADA -> 6. Cierre;
    PERDIDA -> Perdido (motivo = comentarios).
  - FECHA es la fecha de primer contacto y la de entrada en la fase (asi los paneles no la
    cuentan como actividad del mes de la carga). Varias fechas en un grupo: la mas antigua.
    Las fechas que son texto se leen como dia/mes/ano.
  - El Excel no trae CIF: cada empresa recibe uno provisional HIST001, HIST002... (el mismo
    si aparece en dos concesionarios). Se sustituiran por los reales mas adelante.
  - Unidades en rango ("15-20") -> el maximo. Campos vacios se dejan vacios. Una fila sin
    modelo no genera linea.
  - Descuentos: en el Excel son fracciones (0,12) y en la app porcentajes (12).
  - Modelos: si la combinacion no existe en el catalogo, EXCELLENCE -> LUXURY y
    PREMIUM -> COMFORT.
  - Dealers con otro nombre: LEZA MOTOR = ANTILIA, ACP 3000 = AUTO 3000, AKI = LUYSI,
    DIRECTA = Sin concesionario. ACARVOY no se carga.
  - Sede: una cualquiera del concesionario. Comercial: quien lleva el concesionario entero; si
    no hay, el usuario que mas sedes lleve (y una de sus sedes). Para "Sin concesionario" hay
    que indicarlo con -ComercialSinConcesionario.
  - Propietario (quien la ve): el equipo de la sede (fl_ubicacion.fl_equipo, script 35), asi
    la ven todos los que llevan esa sede; si la sede no tiene equipo, su comercial.
  - Con -SinComercial (decidido el 21/12/2026 para la carga de produccion) ninguna oportunidad
    lleva comercial: queda a nombre del equipo de su concesionario (con una sede cualquiera), la
    ven todos sus usuarios y cualquiera puede quedarsela con "Asignarmela"; ventas puede
    repartirlas desde Importaciones. Las de Equipo Flotas, que no tiene equipo, quedan a nombre
    de quien ejecuta el script: solo las ve ventas, que les pone comercial.
  - "Ultima accion realizada" se deja vacia. De donde viene cada oportunidad lo dice su
    importacion (fl_lead.fl_importacion -> fl_importacion "Historico"), que es lo que la app
    ensena en la seccion Importaciones y en la columna "Forma de alta".
  - CUENTA, DEVENGA, FECHA APERTURA, FECHA CIERRE y FECHA ENTREGA no se cargan.

  Idempotente: una oportunidad ya cargada (misma empresa y fase, de esta importacion) no se
  vuelve a crear. Las que cargo la primera version (marcadas con el texto "Carga del
  historico" en ultima accion) se enlazan a la importacion y se les vacia ese texto.

  Requiere el script 35 ejecutado en el entorno.

  Uso: .\34-importar-historico.ps1 -Excel "ruta.xlsx" [-SinComercial] [-ComercialSinConcesionario correo]
                                   [-Simular] [-Informe "ruta.csv"] [-ComercialUnico correo] [-TodoEnProceso "EMPRESA A","EMPRESA B"] [-ExcluirEmpresas "EMPRESA C"]
#>
param(
    [Parameter(Mandatory)][string]$Excel,
    [string]$ComercialSinConcesionario,
    # Todas las oportunidades sin comercial, a nombre del equipo de su concesionario.
    [switch]$SinComercial,
    # Solo para pruebas en desarrollo, donde casi nadie tiene cuenta: todo se asigna a este usuario.
    [string]$ComercialUnico,
    # Empresas cuyas filas se cargan todas como "En proceso" aunque el Excel diga otra cosa.
    [string[]]$TodoEnProceso = @(),
    # Empresas que no se cargan (p. ej. porque ya tienen una oportunidad dada de alta en la app).
    [string[]]$ExcluirEmpresas = @(),
    [int]$AnioPorDefecto = 2026,
    [string]$NombreImportacion = 'Histórico',
    [switch]$Simular,
    [string]$Informe
)
. "$PSScriptRoot\lib.ps1"

$MARCA = 'Carga del histórico'
$FASES = @{ negociacion = 101000004; cierre = 101000005; perdido = 101000008 }
$FASE_TITULO = @{ 101000004 = 'Negociación'; 101000005 = 'Cierre'; 101000008 = 'Perdido' }
$ALIAS_DEALER = @{ lezamotor = 'ANTILIA'; acp3000 = 'AUTO 3000'; aki = 'LUYSI'; directa = 'Sin concesionario' }
$DEALER_FUERA = @('acarvoy')

$api = "$($script:DvOrgUrl)/api/data/v9.2"
function Q($path) {
    $url = "$api/$path"; $todo = @()
    while ($url) { $r = Invoke-RestMethod -Uri $url -Headers (Get-DvHeaders); $todo += $r.value; $url = $r.'@odata.nextLink' }
    return $todo
}
function Norm([string]$s) { ($s.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '' -replace '[^A-Za-z0-9]', '').ToLowerInvariant() }
# Clave de empresa: sin acentos ni signos y sin la forma juridica final ("Biorizon SL" = "BIORIZON").
function ClaveEmpresa([string]$s) {
    $p = @(($s.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '' -replace '\.', '').ToUpperInvariant() -split '[^A-Z0-9]+' | Where-Object { $_ })
    while ($p.Count -gt 1 -and @('SL', 'SA', 'SLU', 'SAU') -contains $p[-1]) { $p = @($p[0..($p.Count - 2)]) }
    return ($p -join '').ToLowerInvariant()
}
function Esc([string]$s) { [uri]::EscapeDataString(($s -replace "'", "''")) }
function Crear([string]$set, [hashtable]$campos) {
    $r = Invoke-WebRequest -Uri "$api/$set" -Headers (Get-DvHeaders) -Method Post -Body ([Text.Encoding]::UTF8.GetBytes(($campos | ConvertTo-Json -Depth 5))) -UseBasicParsing
    return ("$($r.Headers['OData-EntityId'])" -replace '.*\(([0-9a-fA-F-]+)\).*', '$1')
}
function Cambiar([string]$set, [string]$id, [hashtable]$campos) {
    Invoke-RestMethod -Uri "$api/$set($id)" -Headers (Get-DvHeaders) -Method Patch -Body ([Text.Encoding]::UTF8.GetBytes(($campos | ConvertTo-Json -Depth 5))) | Out-Null
}

# ---------------------------------------------------------------- Excel -> filas
$tmp = Join-Path $env:TEMP "historico-$([guid]::NewGuid()).json"
$proyecto = Split-Path (Split-Path $PSScriptRoot)
Push-Location $proyecto
node -e @'
const ExcelJS=require('exceljs');const fs=require('fs');
const [archivo,salida,anio]=process.argv.slice(1);
const val=v=>{if(v==null)return null;if(v instanceof Date)return v;if(typeof v==='object'){if(v.result!==undefined)return v.result;if(v.text!==undefined)return v.text;if(v.richText)return v.richText.map(t=>t.text).join('');return null}return v};
const txt=v=>{v=val(v);return v==null||v instanceof Date?'':String(v).replace(/\s+/g,' ').trim()};
const iso=(y,m,d)=>`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
function fecha(v){v=val(v);if(v==null||v==='')return{f:null,t:''};
 if(v instanceof Date)return{f:iso(v.getUTCFullYear(),v.getUTCMonth()+1,v.getUTCDate()),t:''};
 const s=String(v).trim();const m=s.match(/^(\d{1,2})\/(\d{1,2})\/?(\d{4})?$/);
 if(m&&+m[1]>=1&&+m[1]<=31&&+m[2]>=1&&+m[2]<=12)return{f:iso(m[3]||anio,+m[2],+m[1]),t:s};
 return{f:null,t:s}}
function unidades(v){v=val(v);if(v==null||v==='')return{n:null,t:''};
 if(typeof v==='number')return{n:Math.round(v),t:''};
 const n=(String(v).match(/\d+/g)||[]).map(Number);return{n:n.length?Math.max(...n):null,t:String(v).trim()}}
const num=v=>{v=val(v);return typeof v==='number'?v:null};
(async()=>{const wb=new ExcelJS.Workbook();await wb.xlsx.readFile(archivo);
 const ws=wb.worksheets.find(w=>/FLEET BY DEALER/i.test(w.name))||wb.worksheets[0];
 let col=null;const filas=[];
 ws.eachRow((r,i)=>{const v=r.values;
  if(!col){const c={};v.forEach((x,j)=>{const k=txt(x).toUpperCase();if(k&&!(k in c))c[k]=j});if('EMPRESA'in c&&'DEALER'in c)col=c;return}
  const empresa=txt(v[col['EMPRESA']]);const dealer=txt(v[col['DEALER']]);if(!empresa||!dealer)return;
  const f=fecha(v[col['FECHA']]);const u=unidades(v[col['UNIDADES']]);
  filas.push({fila:i,empresa,dealer,fecha:f.f,fechaTexto:f.t,estado:txt(v[col['ESTADO']]),
   modelo:[v[col['MODELO']],v[col['MOTOR']],v[col['ACABADO']]].map(txt).filter(Boolean).join(' ').toUpperCase(),
   unidades:u.n,unidadesTexto:u.t,dEbro:num(v[col['DESCUENTO EBRO']]),dDealer:num(v[col['DESCUENTO DEALER']]),
   competidores:txt(v[col['COMPETIDORES']]),comentarios:txt(v[col['COMENTARIOS']])})});
 fs.writeFileSync(salida,JSON.stringify(filas))})().catch(e=>{console.error(e);process.exit(1)})
'@ $Excel $tmp $AnioPorDefecto
Pop-Location
if (-not (Test-Path $tmp)) { throw "No se pudo leer el Excel." }
$filas = @(Get-Content $tmp -Raw -Encoding UTF8 | ConvertFrom-Json)
Remove-Item $tmp
Write-Host "Filas leidas del Excel: $($filas.Count)"

# ---------------------------------------------------------------- catalogo y red
$concs = Q "fl_concesionarios?`$select=fl_concesionarioid,fl_nombre,_fl_equipo_value"
$sedes = Q "fl_ubicacions?`$select=fl_ubicacionid,fl_nombre,_fl_concesionario_value,fl_activo,_fl_equipo_value" | Sort-Object fl_nombre
$modelos = Q "fl_modelos?`$select=fl_modeloid,fl_nombre"
$usuarios = Q "fl_usuarioapps?`$select=fl_usuarioappid,fl_nombre,fl_correo,fl_rol,fl_activo,_fl_systemuserid_value"
$asigs = Q "fl_asignacions?`$select=_fl_usuarioapp_value,_fl_concesionario_value,_fl_ubicacion_value"
$cuentasActivas = @{}; foreach ($s in (Q "systemusers?`$select=systemuserid&`$filter=isdisabled eq false")) { $cuentasActivas[$s.systemuserid] = $true }
$concPorNorm = @{}; foreach ($c in $concs) { $concPorNorm[(Norm $c.fl_nombre)] = $c }
$modeloPorNorm = @{}; foreach ($m in $modelos) { $modeloPorNorm[(Norm $m.fl_nombre)] = $m }
$usuarioPorId = @{}; foreach ($u in $usuarios) { $usuarioPorId[$u.fl_usuarioappid] = $u }
function Valido($u) { $u -and $u.fl_activo -and $u._fl_systemuserid_value -and $cuentasActivas[$u._fl_systemuserid_value] }

$avisos = [System.Collections.Generic.List[string]]::new()

function Resolver-Concesionario([string]$dealer) {
    $n = Norm $dealer
    if ($DEALER_FUERA -contains $n) { return $null }
    if ($ALIAS_DEALER.ContainsKey($n)) { $n = Norm $ALIAS_DEALER[$n] }
    # Desde el script 37 "Sin concesionario" se llama "Equipo Flotas".
    if ($n -eq (Norm 'Sin concesionario') -and -not $concPorNorm.ContainsKey($n)) { $n = Norm 'Equipo Flotas' }
    return $concPorNorm[$n]
}
function Resolver-Modelo([string]$nombre) {
    if (-not $nombre) { return $null }
    $m = $modeloPorNorm[(Norm $nombre)]
    if (-not $m) { $m = $modeloPorNorm[(Norm ($nombre -replace 'EXCELLENCE', 'LUXURY' -replace 'PREMIUM', 'COMFORT'))] }
    return $m
}

# Comercial y sede de cada concesionario
$destino = @{}
function Resolver-Destino($conc) {
    if ($destino.ContainsKey($conc.fl_concesionarioid)) { return $destino[$conc.fl_concesionarioid] }
    $susSedes = @($sedes | Where-Object { $_._fl_concesionario_value -eq $conc.fl_concesionarioid -and $_.fl_activo -ne $false })
    $susAsigs = @($asigs | Where-Object { $_._fl_concesionario_value -eq $conc.fl_concesionarioid })
    $d = $null
    $unico = if ($ComercialUnico) { $usuarios | Where-Object { $_.fl_correo -eq $ComercialUnico.Trim() -and (Valido $_) } | Select-Object -First 1 }
    if ($ComercialUnico -and -not $unico) { throw "-ComercialUnico: no hay un usuario activo con cuenta y correo $ComercialUnico" }
    if ($unico) { $d = @{ comercial = $unico; sede = $susSedes[0]; modo = 'comercial unico (pruebas)' } }
    elseif ($SinComercial) {
        $flotas = (Norm $conc.fl_nombre) -in @('sinconcesionario', 'equipoflotas')
        $equipo = if ($conc._fl_equipo_value) { $conc._fl_equipo_value } elseif ($susSedes.Count) { $susSedes[0]._fl_equipo_value }
        if ($equipo -or $flotas) { $d = @{ comercial = $null; sede = $susSedes[0]; equipo = $equipo; modo = 'sin comercial' } }
        else { $avisos.Add("$($conc.fl_nombre): no tiene equipo (script 35); sin comercial no la veria nadie.") }
    }
    elseif ((Norm $conc.fl_nombre) -in @('sinconcesionario', 'equipoflotas')) {
        $candidatos = @($susAsigs | ForEach-Object { $usuarioPorId[$_._fl_usuarioapp_value] } | Where-Object { Valido $_ } | Sort-Object fl_nombre -Unique)
        $u = if ($ComercialSinConcesionario) { $candidatos | Where-Object { $_.fl_correo -eq $ComercialSinConcesionario.Trim() } | Select-Object -First 1 }
        if ($u) { $d = @{ comercial = $u; sede = $susSedes[0]; modo = 'indicado' } }
        else { $avisos.Add("Sin concesionario: falta -ComercialSinConcesionario. Candidatos: $(($candidatos | ForEach-Object { "$($_.fl_nombre) <$($_.fl_correo)>" }) -join '; ')") }
    } else {
        $enteros = @($susAsigs | Where-Object { -not $_._fl_ubicacion_value } | ForEach-Object { $usuarioPorId[$_._fl_usuarioapp_value] } | Where-Object { Valido $_ } | Sort-Object fl_nombre)
        if ($enteros.Count -gt 0) { $d = @{ comercial = $enteros[0]; sede = $susSedes[0]; modo = 'concesionario entero' } }
        else {
            $deSede = @($susAsigs | Where-Object { $_._fl_ubicacion_value } | ForEach-Object { [pscustomobject]@{ u = $usuarioPorId[$_._fl_usuarioapp_value]; sede = $_._fl_ubicacion_value } } | Where-Object { Valido $_.u } | Group-Object { $_.u.fl_usuarioappid } | Sort-Object @{ Expression = 'Count'; Descending = $true }, @{ Expression = { $_.Group[0].u.fl_nombre } } | ForEach-Object { $_.Group | Sort-Object { $s = $_.sede; ($sedes | Where-Object fl_ubicacionid -eq $s).fl_nombre } | Select-Object -First 1 })
            if ($deSede.Count -gt 0) { $d = @{ comercial = $deSede[0].u; sede = ($sedes | Where-Object fl_ubicacionid -eq $deSede[0].sede); modo = 'usuario de sede' } }
            else { $avisos.Add("$($conc.fl_nombre): no hay ningun usuario activo con cuenta; no se puede asignar comercial.") }
        }
    }
    if ($d -and -not $d.sede) { $avisos.Add("$($conc.fl_nombre): no tiene sedes."); $d = $null }
    $destino[$conc.fl_concesionarioid] = $d
    return $d
}

# ---------------------------------------------------------------- plan
# CIF provisional: el mismo para una empresa aunque este en dos concesionarios.
$empresasNorm = @($filas | ForEach-Object { ClaveEmpresa $_.empresa } | Sort-Object -Unique)
$cifProvisional = @{}; $i = 0; foreach ($e in $empresasNorm) { $i++; $cifProvisional[$e] = 'HIST{0:000}' -f $i }

$grupos = [ordered]@{}
foreach ($f in $filas) {
    $conc = Resolver-Concesionario $f.dealer
    if (-not $conc) {
        if ($DEALER_FUERA -contains (Norm $f.dealer)) { $avisos.Add("Fila $($f.fila): dealer '$($f.dealer)' excluido de la carga ($($f.empresa)).") }
        else { $avisos.Add("Fila $($f.fila): dealer '$($f.dealer)' no existe en la app; NO se carga ($($f.empresa)).") }
        continue
    }
    if ($ExcluirEmpresas | Where-Object { (ClaveEmpresa $_) -eq (ClaveEmpresa $f.empresa) }) { $avisos.Add("Fila $($f.fila): empresa excluida por indicacion; NO se carga ($($f.empresa) / $($f.dealer))."); continue }
    $e = Norm $f.estado
    if ($e -ne 'enproceso' -and $e -ne '' -and ($TodoEnProceso | Where-Object { (ClaveEmpresa $_) -eq (ClaveEmpresa $f.empresa) })) {
        $avisos.Add("Fila $($f.fila): estado '$($f.estado)' -> En proceso por indicacion ($($f.empresa))."); $e = 'enproceso'
    }
    $fase = if ($e -eq 'ganada' -or $e -eq 'cerrada') { $FASES.cierre } elseif ($e -eq 'perdida') { $FASES.perdido } elseif ($e -eq 'enproceso' -or $e -eq '') { $FASES.negociacion } else { $null }
    if (-not $fase) { $avisos.Add("Fila $($f.fila): estado '$($f.estado)' desconocido; NO se carga ($($f.empresa))."); continue }
    if ($e -eq '') { $avisos.Add("Fila $($f.fila): sin estado; se toma como En proceso ($($f.empresa)).") }
    if (-not $f.fecha) { $avisos.Add("Fila $($f.fila): fecha $(if ($f.fechaTexto) { "'$($f.fechaTexto)' ilegible" } else { 'vacia' }) ($($f.empresa)).") }
    elseif ($f.fechaTexto) { $avisos.Add("Fila $($f.fila): fecha escrita como texto '$($f.fechaTexto)' -> $($f.fecha) ($($f.empresa)).") }
    $clave = "$(ClaveEmpresa $f.empresa)|$($conc.fl_concesionarioid)|$fase"
    if (-not $grupos.Contains($clave)) { $grupos[$clave] = @{ empresa = $f.empresa; empresaNorm = (ClaveEmpresa $f.empresa); conc = $conc; fase = $fase; filas = @() } }
    $grupos[$clave].filas += $f
}

$plan = @()
foreach ($g in $grupos.Values) {
    $d = Resolver-Destino $g.conc
    $lineas = @()
    foreach ($f in $g.filas) {
        $m = Resolver-Modelo $f.modelo
        if (-not $f.modelo) { $avisos.Add("Fila $($f.fila): sin modelo; no genera linea ($($f.empresa))."); continue }
        if (-not $m) { $avisos.Add("Fila $($f.fila): modelo '$($f.modelo)' no esta en el catalogo; no genera linea ($($f.empresa))."); continue }
        if ((Norm $m.fl_nombre) -ne (Norm $f.modelo)) { $avisos.Add("Fila $($f.fila): modelo '$($f.modelo)' -> '$($m.fl_nombre)' ($($f.empresa)).") }
        if ($f.unidadesTexto) { $avisos.Add("Fila $($f.fila): unidades '$($f.unidadesTexto)' -> $($f.unidades) ($($f.empresa)).") }
        $lineas += [pscustomobject]@{
            modelo = $m; cantidad = $f.unidades
            dConc  = if ($null -ne $f.dDealer) { [math]::Round([double]$f.dDealer * 100, 2) } else { $null }
            dMarca = if ($null -ne $f.dEbro) { [math]::Round([double]$f.dEbro * 100, 2) } else { $null }
        }
    }
    $fechas = @($g.filas | Where-Object fecha | ForEach-Object { $_.fecha } | Sort-Object)
    $fecha = if ($fechas.Count) { $fechas[0] } else { $null }
    if (@($fechas | Sort-Object -Unique).Count -gt 1) { $avisos.Add("$($g.empresa) / $($g.conc.fl_nombre): varias fechas ($((@($fechas | Sort-Object -Unique)) -join ', ')); se usa $fecha.") }
    # Resumen del lead, igual que resumenDescuentos() de la app (media ponderada por unidades).
    function Media($valor) {
        $s = 0.0; $u = 0
        foreach ($l in $lineas) { $v = & $valor $l; if ($null -eq $v -or -not $l.cantidad) { continue }; $s += $v * $l.cantidad; $u += $l.cantidad }
        if ($u -eq 0) { return $null } else { return [math]::Round($s / $u, 2) }
    }
    $faltaMarca = @($lineas | Where-Object { $null -ne $_.dConc -and $null -eq $_.dMarca }).Count -gt 0
    $comentarios = (@($g.filas | ForEach-Object { $_.comentarios } | Where-Object { $_ } | Select-Object -Unique)) -join ' | '
    $plan += [pscustomobject]@{
        empresa = $g.empresa; cif = $cifProvisional[$g.empresaNorm]; conc = $g.conc; fase = $g.fase; fecha = $fecha
        destino = $d; lineas = $lineas
        unidades = ($lineas | Where-Object cantidad | Measure-Object cantidad -Sum).Sum
        dConc = (Media { param($l) $l.dConc }); dMarca = if ($faltaMarca) { $null } else { (Media { param($l) $l.dMarca }) }
        competidores = (@($g.filas | ForEach-Object { $_.competidores } | Where-Object { $_ } | Select-Object -Unique)) -join ', '
        comentarios = $comentarios
        filasExcel = ($g.filas.fila -join ',')
    }
}

# ---------------------------------------------------------------- informe
$tabla = $plan | ForEach-Object {
    [pscustomobject]@{
        Empresa = $_.empresa; CIF = $_.cif; Concesionario = $_.conc.fl_nombre
        Sede = $_.destino.sede.fl_nombre; Comercial = if ($_.destino -and -not $_.destino.comercial) { 'Sin comercial' } else { $_.destino.comercial.fl_nombre }
        Fase = $FASE_TITULO[$_.fase]; Fecha = $_.fecha
        Modelos = ($_.lineas | ForEach-Object { "$($_.modelo.fl_nombre) x$($_.cantidad)" }) -join '; '
        Unidades = $_.unidades; 'Dto concesionario %' = $_.dConc; 'Dto marca %' = $_.dMarca
        Competidores = $_.competidores; Comentarios = $_.comentarios; 'Filas Excel' = $_.filasExcel
    }
}
$tabla | Sort-Object Concesionario, Empresa | Format-Table Empresa, CIF, Concesionario, Comercial, Fase, Fecha, Unidades -AutoSize | Out-String -Width 250 | Write-Host
Write-Host "Oportunidades: $($plan.Count)  |  lineas de modelo: $(($plan | ForEach-Object { $_.lineas.Count } | Measure-Object -Sum).Sum)  |  empresas: $(@($plan | ForEach-Object { $_.cif } | Sort-Object -Unique).Count)"
$plan | Group-Object { $FASE_TITULO[$_.fase] } | ForEach-Object { Write-Host "  $($_.Name): $($_.Count)" }
Write-Host "`nAVISOS ($($avisos.Count)):" -ForegroundColor Yellow
$avisos | ForEach-Object { Write-Host "  - $_" }
if ($Informe) {
    $tabla | Sort-Object Concesionario, Empresa | Export-Csv -Path $Informe -Encoding UTF8 -Delimiter ';'
    $avisos | Set-Content -Path ([IO.Path]::ChangeExtension($Informe, '.avisos.txt')) -Encoding UTF8
    Write-Host "Informe: $Informe"
}
if ($Simular) { Write-Host "`nSIMULACION: no se ha escrito nada." -ForegroundColor Cyan; return }

# ---------------------------------------------------------------- carga
$sinDestino = @($plan | Where-Object { -not $_.destino })
if ($sinDestino.Count) { throw "Hay $($sinDestino.Count) oportunidades sin comercial o sede (ver avisos). No se carga nada." }

# La importacion a la que quedan enlazadas las oportunidades
$imp = Q "fl_importacions?`$select=fl_importacionid&`$filter=fl_nombre eq '$(Esc $NombreImportacion)'"
if ($imp.Count) { $impId = $imp[0].fl_importacionid }
else {
    $yo = Invoke-RestMethod -Uri "$api/WhoAmI" -Headers (Get-DvHeaders)
    $quien = (Invoke-RestMethod -Uri "$api/systemusers($($yo.UserId))?`$select=fullname" -Headers (Get-DvHeaders)).fullname
    $impId = Crear 'fl_importacions' @{ fl_nombre = $NombreImportacion; fl_tipo = 101000000; fl_fecha = (Get-Date).ToUniversalTime().ToString('s') + 'Z'; fl_archivo = (Split-Path $Excel -Leaf); fl_realizadapor = $quien }
    Write-Host "Importacion creada: $NombreImportacion" -ForegroundColor Green
}

# Quien ejecuta: figura como "creado por" en las que no llevan comercial.
$yoId = (Invoke-RestMethod -Uri "$api/WhoAmI" -Headers (Get-DvHeaders)).UserId
$yoPerfil = $usuarios | Where-Object { $_._fl_systemuserid_value -eq $yoId } | Select-Object -First 1

$res = @{ empresas = 0; oportunidades = 0; yaCargadas = 0; lineas = 0 }
foreach ($o in $plan) {
    $concId = $o.conc.fl_concesionarioid; $com = $o.destino.comercial; $sede = $o.destino.sede
    $abierta = $o.fase -eq $FASES.negociacion

    # Empresa: por CIF provisional dentro del concesionario
    $emp = Q "fl_empresas?`$select=fl_empresaid,fl_estado,_fl_oportunidadabierta_value&`$filter=fl_cif eq '$($o.cif)' and _fl_concesionario_value eq $concId"
    if ($emp.Count) { $empresaId = $emp[0].fl_empresaid; $empAbierta = $emp[0]._fl_oportunidadabierta_value }
    else {
        $campos = @{ fl_razonsocial = $o.empresa; fl_cif = $o.cif; fl_estado = 101000000; "fl_concesionario@odata.bind" = "/fl_concesionarios($concId)" }
        if ($o.conc._fl_equipo_value) { $campos."ownerid@odata.bind" = "/teams($($o.conc._fl_equipo_value))" }
        elseif ($com) { $campos."ownerid@odata.bind" = "/systemusers($($com._fl_systemuserid_value))" }
        $empresaId = Crear 'fl_empresas' $campos; $empAbierta = $null; $res.empresas++
    }

    # Oportunidad: ya cargada?
    $ya = Q "fl_leads?`$select=fl_leadid,_fl_importacion_value&`$filter=_fl_empresa_value eq $empresaId and fl_faseactual eq $($o.fase) and (_fl_importacion_value eq $impId or fl_ultimaaccionrealizada eq '$(Esc $MARCA)')"
    if ($ya.Count) {
        # Cargada con la primera version: se enlaza a la importacion y se quita la marca de texto.
        if (-not $ya[0]._fl_importacion_value) { Cambiar 'fl_leads' $ya[0].fl_leadid @{ "fl_importacion@odata.bind" = "/fl_importacions($impId)"; fl_ultimaaccionrealizada = $null } }
        $res.yaCargadas++; Write-Host "  = ya cargada: $($o.empresa) / $($o.conc.fl_nombre)"; continue
    }
    if ($abierta -and $empAbierta) { Write-Warning "$($o.empresa) / $($o.conc.fl_nombre): la empresa ya tiene una oportunidad abierta; no se carga."; continue }

    $lead = @{
        fl_razonsocial = $o.empresa; fl_cif = $o.cif; fl_faseactual = $o.fase
        "fl_importacion@odata.bind" = "/fl_importacions($impId)"; "fl_empresa@odata.bind" = "/fl_empresas($empresaId)"
        "fl_ubicacion@odata.bind" = "/fl_ubicacions($($sede.fl_ubicacionid))"; "fl_concesionario@odata.bind" = "/fl_concesionarios($concId)"
    }
    if ($com) {
        $lead.fl_comercialresponsable = $com.fl_nombre
        $lead."fl_comercial@odata.bind" = "/fl_usuarioapps($($com.fl_usuarioappid))"
        $lead."fl_creadopor@odata.bind" = "/fl_usuarioapps($($com.fl_usuarioappid))"
    } elseif ($yoPerfil) { $lead."fl_creadopor@odata.bind" = "/fl_usuarioapps($($yoPerfil.fl_usuarioappid))" }
    if ($o.fecha) { $lead.fl_fechaprimercontacto = $o.fecha }
    if ($o.competidores) { $lead.fl_competidoresdetectados = $o.competidores }
    if ($o.fase -eq $FASES.perdido) { $lead.fl_motivoperdida = if ($o.comentarios) { $o.comentarios } else { 'Histórico: oportunidad perdida' } }
    elseif ($o.comentarios) { $lead.fl_observaciones = $o.comentarios }
    if ($o.lineas.Count) {
        $lead.fl_modelosinteres = ($o.lineas | ForEach-Object { $_.modelo.fl_nombre }) -join ', '
        if ($o.unidades) { $lead.fl_numvehiculosrenovarampliar = [int]$o.unidades }
        if ($null -ne $o.dConc) { $lead.fl_descuentoconcesionario = $o.dConc }
        if ($null -ne $o.dMarca) { $lead.fl_descuentoventas = $o.dMarca }
    }
    $leadId = Crear 'fl_leads' $lead
    $numero = (Invoke-RestMethod -Uri "$api/fl_leads($leadId)?`$select=fl_numero" -Headers (Get-DvHeaders)).fl_numero

    foreach ($l in $o.lineas) {
        $c = @{ fl_titulo = if ($l.cantidad) { "$($l.modelo.fl_nombre) x$($l.cantidad)" } else { $l.modelo.fl_nombre };"fl_lead@odata.bind" = "/fl_leads($leadId)"; "fl_modelo@odata.bind" = "/fl_modelos($($l.modelo.fl_modeloid))" }
        if ($l.cantidad) { $c.fl_cantidad = [int]$l.cantidad }
        if ($null -ne $l.dConc) { $c.fl_descuentoconcesionario = $l.dConc }
        if ($null -ne $l.dMarca) { $c.fl_descuentoventas = $l.dMarca }
        Crear 'fl_lineaoportunidads' $c | Out-Null; $res.lineas++
    }
    $inicio = if ($o.fecha) { "$($o.fecha)T09:00:00Z" } else { (Get-Date).ToUniversalTime().ToString('s') + 'Z' }
    Crear 'fl_fasehistoricos' @{ fl_titulo = "$numero — $($FASE_TITULO[$o.fase])"; fl_fase = $o.fase; fl_fechainicio = $inicio; fl_esactual = $true; "fl_lead@odata.bind" = "/fl_leads($leadId)" } | Out-Null

    # Empresa: oportunidad en curso o cliente, como hace la app al cambiar de fase
    if ($abierta) { Cambiar 'fl_empresas' $empresaId @{ "fl_oportunidadabierta@odata.bind" = "/fl_leads($leadId)" } }
    elseif ($o.fase -eq $FASES.cierre) { Cambiar 'fl_empresas' $empresaId @{ fl_estado = 101000001 } }

    # Lo ultimo: la oportunidad pasa al equipo de su sede (o a su comercial si la sede no tiene),
    # y con ella, por cascada, lineas e historico.
    # Sin comercial: al equipo del concesionario (lo ven todos sus usuarios); Equipo Flotas no
    # tiene equipo y se queda a nombre de quien ejecuta (solo lo ve ventas).
    $dueno = if (-not $com) { if ($o.destino.equipo) { "/teams($($o.destino.equipo))" } } elseif ($sede._fl_equipo_value) { "/teams($($sede._fl_equipo_value))" } else { "/systemusers($($com._fl_systemuserid_value))" }
    if ($dueno) { Cambiar 'fl_leads' $leadId @{ "ownerid@odata.bind" = $dueno } }
    $res.oportunidades++
    Write-Host "  + $numero  $($o.empresa) / $($o.conc.fl_nombre) -> $(if ($com) { $com.fl_nombre } else { 'Sin comercial' })"
}
$total = (Q "fl_leads?`$select=fl_leadid&`$filter=_fl_importacion_value eq $impId").Count
Cambiar 'fl_importacions' $impId @{ fl_numoportunidades = $total }
Write-Host "`nEmpresas creadas: $($res.empresas) | oportunidades creadas: $($res.oportunidades) | ya cargadas: $($res.yaCargadas) | lineas: $($res.lineas)" -ForegroundColor Green
