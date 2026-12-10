Option Explicit
'==========================================================================
' 送信ツール：新システム（/handoff）の18列CSVを、べんり君と同じ送り方で ShiftMax へ送る
'   2026-12-09 作成（🔴 まだ一度も Excel で動かしていない）
'
'   🔴 べんり君には手を入れない（VBA に鍵がかかっている ─ 2026-12-08）。
'      このモジュールは、べんり君とは別の空のブックに入れる。
'   🔴 送り先・ログインID・パスワードは、このブックに書かない・保存しない。
'      送る瞬間に、開いているべんり君の「設定」シートから読む。
'   🔴 マスター（勤務・社員・管轄）も、開いているべんり君から読む。
'
'   マクロは2本（ボタン、または Alt+F8 の一覧から実行する）：
'     新システムCSV_確かめる … 送らない。送るはずの中身をファイルに書き出す。
'     新システムCSV_送る     … べんり君の設定の送り先へ送る。
'                              送り先が http://localhost のとき（受け口での突き合わせ）は、いつでも送れる。
'                              それ以外（＝ShiftMax）は、下の ALLOW_SEND が True のときだけ送れる。
'
'   手順は docs/benrikun/README.md。
'==========================================================================

' 🔴 ShiftMax へ送ってよいか。試し送信の段取り（事務と）が決まるまで False のまま。
'    送信は行単位の上書きで、ShiftMax の本番データ＝給与の元データを書き換える。
Private Const ALLOW_SEND As Boolean = False

Private Const C_ASHX As String = "ExcelConnectionKansei.ashx"   ' べんり君と同じ宛先
Private Const COL_COUNT As Long = 18

' 18列の既定の見出し（/handoff の CSV と同じ順）
Private Function HeaderNames() As Variant
    HeaderNames = Array("日付", "現場コード", "警備先番号", "現場名", "班名", "開始時間", "開始分", "終了時間", "終了分", "昼休憩", _
                        "個人コード", "隊員ナンバー", "社員名", "予定コメント", "リーダー", "サブ", "遠距離", "請求備考")
End Function

'==========================================================================
' 1. 送らずに確かめる
'==========================================================================
Public Sub 新システムCSV_確かめる()
    Dim wb As Workbook
    Dim strPath As String, strNenTukiHi As String, strKankatuCd As String, strKankatuName As String
    Dim strBody As String, lngRows As Long

    On Error GoTo err_exit

    Set wb = fncFindBenrikun()
    If wb Is Nothing Then Exit Sub
    If Not fncPrepare(wb, strPath, strNenTukiHi, strKankatuCd, strKankatuName, strBody, lngRows) Then Exit Sub

    Call fncWriteUtf8(fncSidePath(strPath, "送る中身"), _
          "べんり君=" & wb.Name & vbCrLf _
        & "ArgReqType=管制更新" & vbCrLf _
        & "ArgNenTukiHi=" & strNenTukiHi & vbCrLf _
        & "ArgKankatu=" & strKankatuCd & "（" & strKankatuName & "）" & vbCrLf _
        & "行数=" & lngRows & vbCrLf _
        & "---- ArgCsv ----" & vbCrLf & strBody)

    MsgBox "送らずに、送るはずの中身を書き出しました。" & vbCrLf & vbCrLf _
         & "  日付：" & strNenTukiHi & vbCrLf _
         & "  管轄：" & strKankatuName & "（" & strKankatuCd & "）" & vbCrLf _
         & "  行数：" & lngRows & vbCrLf & vbCrLf _
         & fncSidePath(strPath, "送る中身"), vbOKOnly + vbInformation, "送信ツール（送信なし）"
    Exit Sub

err_exit:
    MsgBox "処理中にエラーが発生しました。" & vbCrLf & Err.Description, vbOKOnly + vbExclamation
End Sub

'==========================================================================
' 2. 送る
'==========================================================================
Public Sub 新システムCSV_送る()
    Dim wb As Workbook
    Dim strPath As String, strNenTukiHi As String, strKankatuCd As String, strKankatuName As String
    Dim strBody As String, lngRows As Long
    Dim strUrl As String, blnLocal As Boolean, strForm As String
    Dim lngStatus As Long, strResp As String, strCode As String, strMsg As String, strLog As String

    On Error GoTo err_exit

    Set wb = fncFindBenrikun()
    If wb Is Nothing Then Exit Sub

    strUrl = fncSettei(wb, "URL")
    If strUrl = "" Then
        MsgBox "べんり君の設定シートに URL がありません。", vbOKOnly + vbExclamation
        Exit Sub
    End If
    ' localhost の直後が「:」「/」「行末」のときだけ受け口とみなす（localhost.〇〇.com を通さない）
    blnLocal = fncIsLocalhost(strUrl)

    If Not blnLocal And Not ALLOW_SEND Then
        MsgBox "ShiftMax への送信は止めてあります（ALLOW_SEND = False）。" & vbCrLf _
             & "中身の確認は「新システムCSV_確かめる」を使ってください。", vbOKOnly + vbExclamation
        Exit Sub
    End If

    If Not fncPrepare(wb, strPath, strNenTukiHi, strKankatuCd, strKankatuName, strBody, lngRows) Then Exit Sub

    If vbYes <> MsgBox(IIf(blnLocal, "【受け口（手元）へ送ります。ShiftMax には届きません】", "ShiftMax へ送ります。よろしいですか？") & vbCrLf & vbCrLf _
                     & "  送り先：" & strUrl & vbCrLf _
                     & "  日付：" & strNenTukiHi & vbCrLf _
                     & "  管轄：" & strKankatuName & "（" & strKankatuCd & "）" & vbCrLf _
                     & "  行数：" & lngRows & vbCrLf & vbCrLf _
                     & IIf(blnLocal, "", "この日・この管轄の配置が、ShiftMax 上で上書きされます。"), _
                     vbYesNo + vbExclamation + vbDefaultButton2, "送信ツール") Then
        Exit Sub
    End If

    ' べんり君（fncSend2）と同じ項目・同じ順。ID とパスワードは送る瞬間に読み、変数の外に残さない
    strForm = "LoginID=" & fncUrlEncode(fncSettei(wb, "ログインID")) _
            & "&LoginPWD=" & fncUrlEncode(fncSettei(wb, "パスワード")) _
            & "&SrcVersion=" & fncUrlEncode(fncSettei(wb, "バージョン")) _
            & "&XlsVersion=" & fncUrlEncode(Application.Version) _
            & "&ArgReqType=" & fncUrlEncode("管制更新") _
            & "&ArgNenTukiHi=" & fncUrlEncode(strNenTukiHi) _
            & "&ArgKankatu=" & fncUrlEncode(strKankatuCd) _
            & "&ArgCsv=" & fncUrlEncode(strBody)

    Application.Cursor = xlWait
    Call fncPost(fncEndpoint(strUrl), strForm, lngStatus, strResp)
    Application.Cursor = xlDefault
    strForm = ""

    ' 応答の1行目：結果コード, 表示用メッセージ, 例外メッセージ（0 が正常）
    Call fncFirstLine(strResp, strCode, strMsg)

    strLog = "送信日時=" & Format$(Now, "yyyy/mm/dd hh:nn:ss") & vbCrLf _
           & "送り先=" & strUrl & vbCrLf _
           & "ArgNenTukiHi=" & strNenTukiHi & vbCrLf _
           & "ArgKankatu=" & strKankatuCd & "（" & strKankatuName & "）" & vbCrLf _
           & "行数=" & lngRows & vbCrLf _
           & "HTTP=" & lngStatus & vbCrLf _
           & "---- 応答 ----" & vbCrLf & strResp
    Call fncWriteUtf8(fncSidePath(strPath, "送信結果"), strLog)

    If lngStatus = 200 And strCode = "0" Then
        MsgBox "送信が終わりました。" & vbCrLf & vbCrLf & fncSidePath(strPath, "送信結果"), vbOKOnly + vbInformation, "送信ツール"
    Else
        MsgBox "送信で問題がありました（HTTP " & lngStatus & "／結果コード " & strCode & "）。" & vbCrLf _
             & strMsg & vbCrLf & vbCrLf & "応答の全文：" & fncSidePath(strPath, "送信結果"), vbOKOnly + vbExclamation, "送信ツール"
    End If
    Exit Sub

err_exit:
    Application.Cursor = xlDefault
    strForm = ""
    MsgBox "処理中にエラーが発生しました。" & vbCrLf & Err.Description, vbOKOnly + vbExclamation
End Sub

'==========================================================================
' 開いているべんり君を探す（設定・マスター・勤務マスター・社員マスターのシートがあるブック）
'==========================================================================
Private Function fncFindBenrikun() As Workbook
    Dim wb As Workbook, col As New Collection, strList As String, strIn As String, i As Long

    For Each wb In Application.Workbooks
        If Not wb Is ThisWorkbook Then
            If fncHasSheet(wb, "設定") And fncHasSheet(wb, "マスター") _
               And fncHasSheet(wb, "勤務マスター") And fncHasSheet(wb, "社員マスター") Then
                col.Add wb
            End If
        End If
    Next

    If col.Count = 0 Then
        MsgBox "べんり君が開いていません。" & vbCrLf & "その月のべんり君を開いてから実行してください。", vbOKOnly + vbExclamation
        Exit Function
    End If
    If col.Count = 1 Then
        Set fncFindBenrikun = col(1)
        Exit Function
    End If

    For i = 1 To col.Count
        strList = strList & "  " & i & "：" & col(i).Name & vbCrLf
    Next
    strIn = InputBox("べんり君が " & col.Count & " 冊開いています。使う方の番号を入れてください。" & vbCrLf & vbCrLf & strList, "べんり君を選ぶ")
    If strIn = "" Then Exit Function
    If Not IsNumeric(strIn) Then Exit Function
    i = CLng(strIn)
    If i < 1 Or i > col.Count Then Exit Function
    Set fncFindBenrikun = col(i)
End Function

Private Function fncHasSheet(ByVal wb As Workbook, ByVal strName As String) As Boolean
    Dim ws As Object
    On Error Resume Next
    Set ws = wb.Worksheets(strName)
    fncHasSheet = Not ws Is Nothing
    On Error GoTo 0
End Function

' 送り先が手元の受け口か（http://localhost・http://localhost:8765・http://localhost/… だけ）
Private Function fncIsLocalhost(ByVal strUrl As String) As Boolean
    Dim s As String
    s = LCase$(Trim$(strUrl))
    fncIsLocalhost = (s = "http://localhost") Or (s Like "http://localhost:*") Or (s Like "http://localhost/*")
End Function

' 名前付き範囲を取る。シートから取れなければブック全体の名前から取る
'   （ブック全体の名前が別のシートを指していると ws.Range はエラー 1004 になるため）
Private Function fncNamedRange(ByVal wb As Workbook, ByVal ws As Worksheet, ByVal strName As String) As Range
    Dim rng As Range
    On Error Resume Next
    Set rng = ws.Range(strName)
    If rng Is Nothing Then Set rng = wb.Names(strName).RefersToRange
    On Error GoTo 0
    If rng Is Nothing Then
        Err.Raise vbObjectError + 1, , "べんり君に名前付き範囲「" & strName & "」が見つかりません。"
    End If
    Set fncNamedRange = rng
End Function

' 設定シート：A列の項目名 → B列の値
Private Function fncSettei(ByVal wb As Workbook, ByVal strKey As String) As String
    Dim ws As Worksheet, r As Long, lngLast As Long
    Set ws = wb.Worksheets("設定")
    lngLast = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row
    For r = 1 To lngLast
        If CStr(ws.Cells(r, 1).Value) = strKey Then
            fncSettei = Trim$(CStr(ws.Cells(r, 2).Value))
            Exit Function
        End If
    Next
    fncSettei = ""
End Function

'==========================================================================
' 共通：ファイルを選び、確かめ、送る本文を作る
'   戻り値 False＝止めた（理由はこの中で表示済み）
'==========================================================================
Private Function fncPrepare(ByVal wb As Workbook, ByRef strPath As String, ByRef strNenTukiHi As String, _
                            ByRef strKankatuCd As String, ByRef strKankatuName As String, _
                            ByRef strBody As String, ByRef lngRows As Long) As Boolean
    Dim v As Variant
    Dim colRows As Collection
    Dim arrRow As Variant, arrHead As Variant, arrNames As Variant
    Dim i As Long, r As Long
    Dim strErr As String, lngErr As Long
    Dim strFileName As String, strFileDate As String, strFileKankatu As String
    Dim dicGenba As Object, dicKojin As Object
    Dim colLines As Collection

    fncPrepare = False

    v = Application.GetOpenFilename("新システムのCSV (*.csv),*.csv", , "新システム（/handoff）の CSV を選んでください")
    If VarType(v) = vbBoolean Then Exit Function   ' キャンセル
    strPath = CStr(v)

    ' /handoff の CSV は UTF-8（BOM 付き）
    Set colRows = fncParseCsv(fncReadUtf8(strPath))

    If colRows.Count < 2 Then
        MsgBox "CSV に配置の行がありません。送るものがないので止めます。", vbOKOnly + vbExclamation
        Exit Function
    End If

    ' ── 見出し ───────────────────────────────
    arrHead = colRows(1)
    arrNames = HeaderNames()
    If UBound(arrHead) <> COL_COUNT - 1 Then
        MsgBox "見出しが18列ではありません（" & UBound(arrHead) + 1 & "列）。新システムの CSV か確かめてください。", vbOKOnly + vbExclamation
        Exit Function
    End If
    For i = 0 To COL_COUNT - 1
        If arrHead(i) <> arrNames(i) Then
            MsgBox i + 1 & "列目の見出しが「" & arrNames(i) & "」ではありません（「" & arrHead(i) & "」）。", vbOKOnly + vbExclamation
            Exit Function
        End If
    Next

    ' ── 日付（全行で同じ・YYYY/MM/D）─────────────
    arrRow = colRows(2)
    strNenTukiHi = arrRow(0)
    If Not fncIsShiftMaxDate(strNenTukiHi) Then
        MsgBox "日付の形が違います（" & strNenTukiHi & "）。YYYY/MM/D（日は0で埋めない）のはずです。", vbOKOnly + vbExclamation
        Exit Function
    End If

    ' ── ファイル名（べんり君_YYYY-MM-DD_管轄名.csv）と突き合わせる ──
    strFileName = Mid$(strPath, InStrRev(strPath, "\") + 1)
    If Not fncSplitFileName(strFileName, strFileDate, strFileKankatu) Then
        MsgBox "ファイル名が「べんり君_YYYY-MM-DD_管轄名.csv」の形ではありません（" & strFileName & "）。" & vbCrLf _
             & "/handoff からダウンロードしたファイルをそのまま選んでください。", vbOKOnly + vbExclamation
        Exit Function
    End If
    If CDate(strFileDate) <> CDate(strNenTukiHi) Then
        MsgBox "ファイル名の日付（" & strFileDate & "）と、中身の日付（" & strNenTukiHi & "）が違います。", vbOKOnly + vbExclamation
        Exit Function
    End If

    ' ── 管轄（管轄マスターのコードを送る）───────────
    If Not fncFindKankatu(wb, strFileKankatu, strKankatuCd, strKankatuName) Then Exit Function

    ' ── マスターを一度だけ読む ─────────────────────
    Set dicGenba = fncMasterDict(wb, "勤務マスター", "勤務マスター_警備先番号", "勤務マスター_現場コード")
    Set dicKojin = fncMasterDict(wb, "社員マスター", "社員マスター_個人コード", "社員マスター_個人コード")

    ' ── 行ごとの確認 ─────────────────────────
    Set colLines = New Collection
    For r = 2 To colRows.Count
        arrRow = colRows(r)
        If UBound(arrRow) <> COL_COUNT - 1 Then
            Call fncAddErr(strErr, lngErr, r & "行目：列の数が " & UBound(arrRow) + 1 & " です")
        ElseIf arrRow(0) <> strNenTukiHi Then
            Call fncAddErr(strErr, lngErr, r & "行目：日付が " & arrRow(0) & " です（1行目は " & strNenTukiHi & "）")
        Else
            Call fncCheckRow(arrRow, r, dicGenba, dicKojin, strErr, lngErr)
            colLines.Add fncToLine(arrRow)
        End If
    Next
    If lngErr > 0 Then
        MsgBox "送れない行が " & lngErr & " 件あります。止めます。" & vbCrLf & vbCrLf & strErr, vbOKOnly + vbExclamation
        Exit Function
    End If

    ' ── 送る本文：見出しは設定シートで書き換え、CRLF・末尾にも CRLF（べんり君と同じ形）──
    strBody = fncHeaderLine(wb) & vbCrLf
    For r = 1 To colLines.Count
        strBody = strBody & colLines(r) & vbCrLf
    Next
    lngRows = colLines.Count

    fncPrepare = True
End Function

' マスターの1列目 → 2列目 の辞書（キーは文字列にそろえる）
Private Function fncMasterDict(ByVal wb As Workbook, ByVal strSheet As String, _
                               ByVal strKeyName As String, ByVal strValName As String) As Object
    Dim dic As Object, ws As Worksheet, rngK As Range, rngV As Range, r As Long, k As String
    Set dic = CreateObject("Scripting.Dictionary")
    Set ws = wb.Worksheets(strSheet)
    Set rngK = fncNamedRange(wb, ws, strKeyName)
    Set rngV = fncNamedRange(wb, ws, strValName)
    For r = 1 To rngK.Rows.Count
        k = Trim$(CStr(rngK.Cells(r, 1).Value))
        If k <> "" Then
            If Not dic.Exists(k) Then dic.Add k, Trim$(CStr(rngV.Cells(r, 1).Value))
        End If
    Next
    Set fncMasterDict = dic
End Function

' 警備先番号・現場コード・個人コードがマスターにあるか（べんり君の送信で止まるものを先に見る）
Private Sub fncCheckRow(ByVal arrRow As Variant, ByVal r As Long, ByVal dicGenba As Object, ByVal dicKojin As Object, _
                        ByRef strErr As String, ByRef lngErr As Long)
    If Not dicGenba.Exists(CStr(arrRow(2))) Then
        Call fncAddErr(strErr, lngErr, r & "行目：警備先番号 " & arrRow(2) & " が勤務マスターにありません（" & arrRow(3) & "）")
    ElseIf dicGenba(CStr(arrRow(2))) <> CStr(arrRow(1)) Then
        Call fncAddErr(strErr, lngErr, r & "行目：現場コードが勤務マスターと違います（CSV " & arrRow(1) & "／マスター " & dicGenba(CStr(arrRow(2))) & "）")
    End If

    ' 個人コード（0 は空き枠）
    If CStr(arrRow(10)) <> "0" Then
        If Not dicKojin.Exists(CStr(arrRow(10))) Then
            Call fncAddErr(strErr, lngErr, r & "行目：個人コード " & arrRow(10) & " が社員マスターにありません（" & arrRow(12) & "）")
        End If
    End If
End Sub

Private Sub fncAddErr(ByRef strErr As String, ByRef lngErr As Long, ByVal strMsg As String)
    lngErr = lngErr + 1
    If lngErr <= 10 Then
        strErr = strErr & "・" & strMsg & vbCrLf
    ElseIf lngErr = 11 Then
        strErr = strErr & "・（11件目以降は省略）" & vbCrLf
    End If
End Sub

'==========================================================================
' 部品
'==========================================================================

' 見出し行：リーダー・サブ・遠距離は設定シートの名前に書き換える（べんり君と同じ）
'   2026-12-09 時点の 9月のべんり君は3つとも空 → 見出しも空で送る（べんり君と同じ）
Private Function fncHeaderLine(ByVal wb As Workbook) As String
    Dim arrNames As Variant, arrHead() As String, i As Long, strKoumoku As String

    arrNames = HeaderNames()
    ReDim arrHead(COL_COUNT - 1)
    For i = 0 To COL_COUNT - 1
        Select Case arrNames(i)
            Case "リーダー", "サブ", "遠距離"
                strKoumoku = fncSettei(wb, CStr(arrNames(i)))
                If strKoumoku Like "チェック項目*" Then
                    arrHead(i) = Replace(strKoumoku, "チェック項目", "計算用チェック")
                Else
                    arrHead(i) = strKoumoku
                End If
            Case Else
                arrHead(i) = arrNames(i)
        End Select
    Next
    fncHeaderLine = fncToLine(arrHead)
End Function

' 全項目を " で囲み、値の中の " は "" にする（べんり君と同じ）
Private Function fncToLine(ByVal arrRow As Variant) As String
    Dim arrOut() As String, i As Long
    ReDim arrOut(LBound(arrRow) To UBound(arrRow))
    For i = LBound(arrRow) To UBound(arrRow)
        arrOut(i) = Replace(CStr(arrRow(i)), """", """""")
    Next
    fncToLine = """" & Join(arrOut, """,""") & """"
End Function

' YYYY/MM/D（月は2桁・日は0で埋めない）
Private Function fncIsShiftMaxDate(ByVal s As String) As Boolean
    fncIsShiftMaxDate = False
    If Not (s Like "####/##/#" Or s Like "####/##/##") Then Exit Function
    If Mid$(s, 9, 1) = "0" Then Exit Function
    fncIsShiftMaxDate = IsDate(s)
End Function

' べんり君_2026-12-08_東京.csv → "2026/12/08" と "東京"
Private Function fncSplitFileName(ByVal strFileName As String, ByRef strDate As String, ByRef strKankatu As String) As Boolean
    Dim arr As Variant, strBase As String
    fncSplitFileName = False
    If LCase$(Right$(strFileName, 4)) <> ".csv" Then Exit Function
    strBase = Left$(strFileName, Len(strFileName) - 4)
    arr = Split(strBase, "_")
    If UBound(arr) < 2 Then Exit Function
    If Not (arr(1) Like "####-##-##") Then Exit Function
    strDate = Replace(arr(1), "-", "/")
    If Not IsDate(strDate) Then Exit Function
    strKankatu = arr(UBound(arr))
    ' 2回目のダウンロードでブラウザが付ける「 (1)」を外す
    Dim p As Long
    p = InStrRev(strKankatu, " (")
    If p > 0 And Right$(strKankatu, 1) = ")" Then
        If IsNumeric(Mid$(strKankatu, p + 2, Len(strKankatu) - p - 2)) Then strKankatu = Left$(strKankatu, p - 1)
    End If
    fncSplitFileName = (strKankatu <> "")
End Function

' 管轄名 → 管轄マスターのコード。1件に決まらなければ入れてもらう
Private Function fncFindKankatu(ByVal wb As Workbook, ByVal strName As String, ByRef strCd As String, ByRef strDisp As String) As Boolean
    Dim ws As Worksheet, rngCd As Range, rngDisp As Range
    Dim r As Long, lngHit As Long, strList As String, strIn As String

    fncFindKankatu = False
    Set ws = wb.Worksheets("マスター")
    Set rngCd = fncNamedRange(wb, ws, "管轄マスター_管轄コード")
    Set rngDisp = fncNamedRange(wb, ws, "管轄マスター_管轄表示")

    For r = 1 To rngCd.Rows.Count
        If CStr(rngCd.Cells(r, 1).Value) <> "" Then
            strList = strList & "  " & rngCd.Cells(r, 1).Value & "：" & rngDisp.Cells(r, 1).Value & vbCrLf
            If InStr(1, CStr(rngDisp.Cells(r, 1).Value), strName) > 0 Then
                lngHit = lngHit + 1
                strCd = CStr(rngCd.Cells(r, 1).Value)
                strDisp = CStr(rngDisp.Cells(r, 1).Value)
            End If
        End If
    Next
    If lngHit = 1 Then
        fncFindKankatu = True
        Exit Function
    End If

    strIn = InputBox("管轄「" & strName & "」を管轄マスターから1つに決められませんでした。" & vbCrLf _
                   & "送る管轄のコードを入れてください。" & vbCrLf & vbCrLf & strList, "管轄を選ぶ")
    If strIn = "" Then Exit Function
    For r = 1 To rngCd.Rows.Count
        If CStr(rngCd.Cells(r, 1).Value) = strIn Then
            strCd = strIn
            strDisp = CStr(rngDisp.Cells(r, 1).Value)
            fncFindKankatu = True
            Exit Function
        End If
    Next
    MsgBox "管轄コード「" & strIn & "」は管轄マスターにありません。", vbOKOnly + vbExclamation
End Function

'==========================================================================
' 通信（べんり君の fncSend2 と同じ形：XMLHTTP が先・同期・先に GET を1回）
'==========================================================================
Private Function fncEndpoint(ByVal strUrl As String) As String
    If Right$(strUrl, 1) <> "/" Then strUrl = strUrl & "/"
    fncEndpoint = strUrl & C_ASHX
End Function

Private Sub fncPost(ByVal strEndpoint As String, ByVal strForm As String, ByRef lngStatus As Long, ByRef strResp As String)
    Dim x As Object
    Set x = fncCreateXmlHttp()
    If x Is Nothing Then Err.Raise vbObjectError + 2, , "通信部品（XMLHTTP）を作れませんでした。"

    ' べんり君（modWeb.fncSend2）と同じ：証明書エラーを無視する指定・パラメータ無しの GET を先に1回。失敗しても続ける
    On Error Resume Next
    x.setOption(2) = 13056
    x.Open "GET", strEndpoint, False
    x.send CVar("")
    Err.Clear
    On Error GoTo 0

    x.Open "POST", strEndpoint, False
    x.setRequestHeader "Content-Type", "application/x-www-form-urlencoded;charset=UTF-8"
    x.send CVar(strForm)
    lngStatus = x.Status
    strResp = x.responseText
End Sub

' べんり君（modWeb.fncCreateXmlHttp）と同じ順で通信部品を作る（XMLHTTP が先、ServerXMLHTTP は控え）
'   2026-12-10：12/9 版は ServerXMLHTTP 固定だった（記憶違い）。べんり君の実物のコードで確かめて直した
Private Function fncCreateXmlHttp() As Object
    Dim v As Variant
    On Error Resume Next
    For Each v In Array("Msxml2.XMLHTTP.6.0", "Msxml2.XMLHTTP.5.0", "Msxml2.XMLHTTP.4.0", "Msxml2.XMLHTTP.3.0", _
                        "Msxml2.XMLHTTP", "Microsoft.XMLHTTP", _
                        "Msxml2.ServerXMLHTTP.6.0", "Msxml2.ServerXMLHTTP.5.0", "Msxml2.ServerXMLHTTP.4.0", _
                        "Msxml2.ServerXMLHTTP.3.0", "Msxml2.ServerXMLHTTP", "Microsoft.ServerXMLHTTP")
        Err.Clear
        Set fncCreateXmlHttp = CreateObject(CStr(v))
        If Err.Number = 0 And Not fncCreateXmlHttp Is Nothing Then Exit Function
    Next
    Set fncCreateXmlHttp = Nothing
End Function

' 応答の1行目を「結果コード」「メッセージ」に分ける
Private Sub fncFirstLine(ByVal strResp As String, ByRef strCode As String, ByRef strMsg As String)
    Dim strLine As String, arr As Variant, p As Long
    strLine = strResp
    p = InStr(strLine, vbLf)
    If p > 0 Then strLine = Left$(strLine, p - 1)
    strLine = Replace(strLine, vbCr, "")
    arr = Split(strLine, ",")
    strCode = "": strMsg = ""
    If UBound(arr) >= 0 Then strCode = Trim$(Replace(arr(0), """", ""))
    If UBound(arr) >= 1 Then strMsg = Replace(arr(1), """", "")
    If UBound(arr) >= 2 Then strMsg = strMsg & " " & Replace(arr(2), """", "")
End Sub

' UTF-8 でパーセントエンコード。JavaScript の encodeURIComponent と同じ結果にする
'   （べんり君は ScriptControl の encodeURIComponent を使う。変換しないのは 英数字と - _ . ! ~ * ' ( ) ）
'   🔴 べんり君の ScriptControl は32ビット版 Office にしか無く、64ビット版ではべんり君自身が送れない（2026-12-10 判明）。
'      このツールは自前でエンコードするので、どちらでも動く
Private Function fncUrlEncode(ByVal s As String) As String
    Dim st As Object, b() As Byte, i As Long, arrOut() As String
    If Len(s) = 0 Then Exit Function
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2
    st.Charset = "utf-8"
    st.Open
    st.WriteText s
    st.Position = 0
    st.Type = 1
    st.Position = 3           ' BOM を飛ばす
    b = st.Read
    st.Close
    ' 1バイトずつ文字列をつなぐと長い本文で固まるため、配列に入れて最後に Join する
    ReDim arrOut(LBound(b) To UBound(b))
    For i = LBound(b) To UBound(b)
        Select Case b(i)
            Case 48 To 57, 65 To 90, 97 To 122, 45, 46, 95, 126, 33, 39, 40, 41, 42
                arrOut(i) = Chr$(b(i))
            Case Else
                arrOut(i) = "%" & Right$("0" & Hex$(b(i)), 2)
        End Select
    Next
    fncUrlEncode = Join(arrOut, "")
End Function

' 読み込んだ CSV の隣に置くファイルの名前（例：べんり君_2026-12-08_東京_送信結果.txt）
Private Function fncSidePath(ByVal strPath As String, ByVal strSuffix As String) As String
    fncSidePath = Left$(strPath, Len(strPath) - 4) & "_" & strSuffix & ".txt"
End Function

Private Function fncReadUtf8(ByVal strPath As String) As String
    Dim st As Object, s As String
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2
    st.Charset = "utf-8"
    st.Open
    st.LoadFromFile strPath
    s = st.ReadText(-1)
    st.Close
    If Left$(s, 1) = ChrW(&HFEFF) Then s = Mid$(s, 2)   ' BOM
    fncReadUtf8 = s
End Function

Private Sub fncWriteUtf8(ByVal strPath As String, ByVal strText As String)
    Dim st As Object
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2
    st.Charset = "utf-8"
    st.Open
    st.WriteText strText
    st.SaveToFile strPath, 2   ' 上書き
    st.Close
End Sub

' CSV を行ごとの配列に分ける（" で囲んだ項目・"" の中の "・CRLF に対応）
Private Function fncParseCsv(ByVal s As String) As Collection
    Dim colRows As New Collection
    Dim arrF() As String, n As Long
    Dim i As Long, L As Long, c As String, buf As String
    Dim blnQ As Boolean, blnData As Boolean

    L = Len(s)
    ReDim arrF(0): n = 0: buf = "": blnQ = False: blnData = False
    i = 1
    Do While i <= L
        c = Mid$(s, i, 1)
        If blnQ Then
            If c = """" Then
                If i < L And Mid$(s, i + 1, 1) = """" Then
                    buf = buf & """"
                    i = i + 1
                Else
                    blnQ = False
                End If
            Else
                buf = buf & c
            End If
        Else
            Select Case c
                Case """"
                    blnQ = True: blnData = True
                Case ","
                    ReDim Preserve arrF(n): arrF(n) = buf
                    n = n + 1: buf = "": blnData = True
                Case vbCr
                    ' CRLF の CR は読み飛ばす
                Case vbLf
                    If blnData Or buf <> "" Then
                        ReDim Preserve arrF(n): arrF(n) = buf
                        colRows.Add arrF
                    End If
                    ReDim arrF(0): n = 0: buf = "": blnData = False
                Case Else
                    buf = buf & c: blnData = True
            End Select
        End If
        i = i + 1
    Loop
    If blnData Or buf <> "" Then
        ReDim Preserve arrF(n): arrF(n) = buf
        colRows.Add arrF
    End If
    Set fncParseCsv = colRows
End Function
