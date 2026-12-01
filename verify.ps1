# YOKOHAMA YARD 合格判定（仕様 docs/01_spec.md の受け入れ基準）。試験を足したら Invoke-Step を足す
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$results = @()
function Invoke-Step($name, [scriptblock]$block) {
  Write-Host "== $name" -ForegroundColor Cyan
  & $block
  $ok = ($LASTEXITCODE -eq 0)
  $script:results += [pscustomobject]@{ 項目 = $name; 判定 = $(if ($ok) { 'pass' } else { 'FAIL' }) }
}
Invoke-Step 'ビルド' { node build.cjs }
Invoke-Step 'HTML 検査（外部参照なし・構文・🏠）' { node tests/check_html.cjs }
Invoke-Step 'ルール（模擬RTDB・全ゲーム分）' { node --experimental-eventsource --test tests/rules.test.cjs }
Invoke-Step '地図・移動・設定・封（単体）' { node --test tests/rules_unit.test.cjs }
Invoke-Step '再生（封の検算・公開・ヒント・探偵の選び・札・結果）' { node --test tests/engine.test.cjs }
Invoke-Step '練習モード（コンピューターの探偵で通し）' { node --test tests/cpu.test.cjs }
Invoke-Step '結合（模擬RTDB・3人と6人の通し・取り合い・拒否・当番・片付け）' { node --experimental-eventsource --test tests/integration.test.cjs }
Invoke-Step '画面の通し（DOM 代役・3人・練習モード）' { node --experimental-eventsource --test tests/ui_smoke.test.cjs }
$results | Format-Table -AutoSize
if ($results.判定 -contains 'FAIL') { Write-Host 'verify: FAIL' -ForegroundColor Red; exit 1 }
Write-Host 'verify: PASS' -ForegroundColor Green
exit 0
