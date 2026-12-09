# =========================================================================
# 受け口：べんり君と送信ツールが「送るはずの中身」を手元で受け取り、突き合わせる（2026-12-09）
#
#   ShiftMax には何も送らない。べんり君（使い捨てのコピー）の設定シートの URL を
#   http://localhost:8765 に書き換えると、［更新］の中身がここに届く。
#   送信ツールも同じブックの URL を読むので、同じ日を送ればここに届く。
#   同じ日・同じ管轄の「管制更新」が2回届いたら、前後の2つを突き合わせて差分を書き出す。
#
#   🔴 ログインID・パスワードも届くが、保存も表示もしない（項目名だけ残す）。
#   🔴 書き出すファイルには隊員の実名が入る。確かめたら消す。Git・Slack に上げない。
#
#   起動：powershell -ExecutionPolicy Bypass -File 受け口.ps1
#   止める：Ctrl+C
# =========================================================================
param(
    [int]$Port = 8765,
    [string]$OutDir = (Join-Path $HOME 'Downloads\べんり君_受け口')
)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$Secret = @('LoginID', 'LoginPWD')

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

function Read-Form([string]$body) {
    # application/x-www-form-urlencoded → 順序つきの表（+ は空白、%XX は UTF-8）
    $form = [ordered]@{}
    foreach ($pair in $body.Split('&')) {
        if ($pair -eq '') { continue }
        $i = $pair.IndexOf('=')
        if ($i -lt 0) { $k = $pair; $v = '' } else { $k = $pair.Substring(0, $i); $v = $pair.Substring($i + 1) }
        $k = [System.Uri]::UnescapeDataString($k.Replace('+', ' '))
        $v = [System.Uri]::UnescapeDataString($v.Replace('+', ' '))
        $form[$k] = $v
    }
    return $form
}

function Split-Lines([string]$csv) {
    return @($csv -split "`r`n" | Where-Object { $_ -ne '' })
}

function Compare-Capture($a, $b) {
    # a＝先に届いた方、b＝後に届いた方
    $out = New-Object System.Collections.Generic.List[string]
    $out.Add("日付 $($a.Form['ArgNenTukiHi'])／管轄 $($a.Form['ArgKankatu'])")
    $out.Add("A（先）：$($a.File)")
    $out.Add("B（後）：$($b.File)")
    $out.Add('')

    # 1. 項目名と順番
    $ka = ($a.Form.Keys -join ',')
    $kb = ($b.Form.Keys -join ',')
    $out.Add("項目の並び：" + $(if ($ka -eq $kb) { '一致' } else { "違う`r`n  A: $ka`r`n  B: $kb" }))

    # 2. ID・パスワード以外の値（ArgCsv は下で行ごとに見る）
    foreach ($k in $a.Form.Keys) {
        if ($Secret -contains $k -or $k -eq 'ArgCsv') { continue }
        $va = $a.Form[$k]; $vb = $b.Form[$k]
        $out.Add("$k：" + $(if ($va -ceq $vb) { "一致（$va）" } else { "違う（A=$va／B=$vb）" }))
    }
    foreach ($k in $Secret) {
        $out.Add("$k：" + $(if ($a.Form.Contains($k) -and $b.Form.Contains($k)) { '両方にある（値は比べない・残さない）' } else { '🔴 どちらかに無い' }))
    }

    # 3. ArgCsv：見出しと行（順番を問わない）
    $la = Split-Lines $a.Form['ArgCsv']; $lb = Split-Lines $b.Form['ArgCsv']
    $out.Add('見出し：' + $(if ($la[0] -ceq $lb[0]) { '一致' } else { "違う`r`n  A: $($la[0])`r`n  B: $($lb[0])" }))
    $out.Add('末尾の改行：' + $(if ($a.Form['ArgCsv'].EndsWith("`r`n") -eq $b.Form['ArgCsv'].EndsWith("`r`n")) { '一致' } else { '違う' }))

    $count = @{}
    foreach ($l in ($la | Select-Object -Skip 1)) { if ($count.ContainsKey($l)) { $count[$l]++ } else { $count[$l] = 1 } }
    $same = 0; $onlyB = New-Object System.Collections.Generic.List[string]
    foreach ($l in ($lb | Select-Object -Skip 1)) {
        if ($count.ContainsKey($l) -and $count[$l] -gt 0) { $count[$l]--; $same++ } else { $onlyB.Add($l) }
    }
    $onlyA = New-Object System.Collections.Generic.List[string]
    foreach ($k in $count.Keys) { for ($n = 0; $n -lt $count[$k]; $n++) { $onlyA.Add($k) } }

    $out.Add('')
    $out.Add("行：一致 $same／A だけ $($onlyA.Count)／B だけ $($onlyB.Count)（A は見出しを除いて $($la.Count - 1) 行、B は $($lb.Count - 1) 行）")
    $out.Add('')
    $out.Add('---- A だけ ----')
    $onlyA | Sort-Object | ForEach-Object { $out.Add($_) }
    $out.Add('')
    $out.Add('---- B だけ ----')
    $onlyB | Sort-Object | ForEach-Object { $out.Add($_) }
    return ($out -join "`r`n")
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "受け口を開きました：http://localhost:$Port/  （書き出し先：$OutDir）"
Write-Host "べんり君のコピーの設定シート URL を http://localhost:$Port にしてください。止めるときは Ctrl+C。"

$captures = New-Object System.Collections.Generic.List[object]
$seq = 0
try {
    while ($listener.IsListening) {
        $async = $listener.BeginGetContext($null, $null)
        while (-not $async.AsyncWaitHandle.WaitOne(500)) { }   # Ctrl+C で止められるように少しずつ待つ
        $ctx = $listener.EndGetContext($async)
        $req = $ctx.Request; $res = $ctx.Response
        $stamp = Get-Date -Format 'HH:mm:ss'

        $reply = ''; $status = 200
        if ($req.HttpMethod -eq 'POST') {
            $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
            $form = Read-Form $reader.ReadToEnd()
            $reader.Close()
            $seq++
            $type = $form['ArgReqType']
            Write-Host "$stamp  POST $($req.Url.AbsolutePath)  ArgReqType=$type  日付=$($form['ArgNenTukiHi'])  管轄=$($form['ArgKankatu'])"

            # 受け取ったものを書き出す（ID・パスワードは項目名だけ）
            $file = Join-Path $OutDir ("受信_{0:D2}_{1}.txt" -f $seq, (Get-Date -Format 'HHmmss'))
            $lines = New-Object System.Collections.Generic.List[string]
            $lines.Add("受信 $stamp  $($req.HttpMethod) $($req.Url.AbsolutePath)")
            $lines.Add("Content-Type: $($req.ContentType)")
            $lines.Add("User-Agent: $($req.UserAgent)")
            $lines.Add('項目の並び：' + ($form.Keys -join ','))
            foreach ($k in $form.Keys) {
                if ($Secret -contains $k -or $k -eq 'ArgCsv') { continue }
                $lines.Add("$k=$($form[$k])")
            }
            $lines.Add('---- ArgCsv ----')
            $lines.Add([string]$form['ArgCsv'])
            [System.IO.File]::WriteAllText($file, ($lines -join "`r`n"), $utf8)

            if ($type -eq '管制更新') {
                $cap = [pscustomobject]@{ File = (Split-Path $file -Leaf); Form = $form }
                $prev = $captures | Where-Object { $_.Form['ArgNenTukiHi'] -eq $form['ArgNenTukiHi'] -and $_.Form['ArgKankatu'] -eq $form['ArgKankatu'] } | Select-Object -Last 1
                $captures.Add($cap)
                if ($prev) {
                    $diff = Join-Path $OutDir ("比較_{0:D2}_{1}.txt" -f $seq, ($form['ArgNenTukiHi'] -replace '/', '-'))
                    [System.IO.File]::WriteAllText($diff, (Compare-Capture $prev $cap), $utf8)
                    Write-Host "          → 同じ日・同じ管轄の2回目。突き合わせました：$(Split-Path $diff -Leaf)"
                }
                $reply = "0,,`r`n"           # 正常として返す
            } else {
                $status = 500                # 管制更新以外（マスター取得など）は受けない＝コピーのマスターを空で上書きさせない
                $reply = "1,capture only,`r`n"
            }
        } else {
            Write-Host "$stamp  $($req.HttpMethod) $($req.Url.AbsolutePath)"
        }

        $buf = $utf8.GetBytes($reply)
        $res.StatusCode = $status
        $res.ContentType = 'text/plain; charset=utf-8'
        $res.ContentLength64 = $buf.Length
        $res.OutputStream.Write($buf, 0, $buf.Length)
        $res.Close()
    }
} finally {
    $listener.Stop()
    $listener.Close()
    Write-Host '受け口を閉じました。'
}
