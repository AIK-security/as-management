Option Explicit
'==========================================================================
' 新システム（/handoff）の18列CSVを読み込み、ShiftMax へ送る（2026-12-08 下書き）
'
'   🔴 べんり君の「コピー（送信用）」にだけ入れる。原本には入れない。
'   🔴 既存のコードは1行も変えない。この標準モジュールを1本足すだけ。
'      使う既存の関数：fncSend2（modWeb）／fncCreateCsv_Kansei（modKansei）／
'                      fncGetSetteiValue・fncGetWorksheet・fncMatchStr（modFunc）
'   🔴 認証情報はこのモジュールに書かない。送信は既存の fncSend2 が設定シートから読む。
'
'   マクロは2本（Alt+F8 の一覧から実行する）：
'     新システムCSV_確かめる … 送らない。送るはずの中身をファイルに書き出す。
'                              その日の管制シートを開いていれば、べんり君が今作る中身と突き合わせる。
'     新システムCSV_送る     … ShiftMax へ送る。🔴 下の ALLOW_SEND が False のあいだは動かない。
'
'   手順と確かめ方は docs/benrikun/README.md。
'==========================================================================

' 🔴 送信を許すか。試し送信の段取り（事務と）が決まるまで False のまま。
'    送信は行単位の上書き（upsert）で、ShiftMax の本番データ＝給与の元データを書き換える。
Private Const ALLOW_SEND As Boolean = False

Private Const COL_COUNT As Long = 18

' 18列の既定の見出し（/handoff の CSV・fncCreateCsv_Kansei と同じ順）
Private Function HeaderNames() As Variant
    HeaderNames = Array("日付", "現場コード", "警備先番号", "現場名", "班名", "開始時間", "開始分", "終了時間", "終了分", "昼休憩", _
                        "個人コード", "隊員ナンバー", "社員名", "予定コメント", "リーダー", "サブ", "遠距離", "請求備考")
End Function

'==========================================================================
' 1. 送らずに確かめる
'==========================================================================
Public Sub 新システムCSV_確かめる()
    Dim strPath As String, strNenTukiHi As String, strKankatuCd As String, strKankatuName As String
    Dim strBody As String, colNew As Collection
    Dim strOut As String, strReport As String

    On Error GoTo err_exit

    If Not fncPrepare(strPath, strNenTukiHi, strKankatuCd, strKankatuName, strBody, colNew) Then Exit Sub

    ' 送るはずの中身（fncSend2 に渡す引数そのもの）
    strOut = "ArgReqType=管制更新" & vbCrLf _
           & "ArgNenTukiHi=" & strNenTukiHi & vbCrLf _
           & "ArgKankatu=" & strKankatuCd & "（" & strKankatuName & "）" & vbCrLf _
           & "行数=" & colNew.Count & vbCrLf _
           & "---- ArgCsv ----" & vbCrLf & strBody
    Call fncWriteUtf8(fncSidePath(strPath, "送る中身"), strOut)

    strReport = "送らずに、送るはずの中身を書き出しました。" & vbCrLf _
              & "  日付：" & strNenTukiHi & "　管轄：" & strKankatuName & "（" & strKankatuCd & "）　行数：" & colNew.Count & vbCrLf _
              & "  " & fncSidePath(strPath, "送る中身") & vbCrLf & vbCrLf

    strReport = strReport & fncCompareWithSheet(ActiveSheet, strPath, strNenTukiHi, strKankatuCd, colNew)

    MsgBox strReport, vbOKOnly + vbInformation, "新システムCSV（送信なし）"
    Exit Sub

err_exit:
    MsgBox "処理中にエラーが発生しました。" & vbCrLf & Err.Description, vbOKOnly + vbExclamation
End Sub

'==========================================================================
' 2. 送る
'==========================================================================
Public Sub 新システムCSV_送る()
    Dim strPath As String, strNenTukiHi As String, strKankatuCd As String, strKankatuName As String
    Dim strBody As String, colNew As Collection
    Dim dicArgs As Object, typRtn As RETURN_TYPE
    Dim strDetail As String, i As Long

    On Error GoTo err_exit

    If Not ALLOW_SEND Then
        MsgBox "送信は止めてあります（ALLOW_SEND = False）。" & vbCrLf _
             & "中身の確認は「新システムCSV_確かめる」を使ってください。", vbOKOnly + vbExclamation
        Exit Sub
    End If

    If Not fncPrepare(strPath, strNenTukiHi, strKankatuCd, strKankatuName, strBody, colNew) Then Exit Sub

    If vbYes <> MsgBox("ShiftMax へ送ります。よろしいですか？" & vbCrLf & vbCrLf _
                     & "  日付：" & strNenTukiHi & vbCrLf _
                     & "  管轄：" & strKankatuName & "（" & strKankatuCd & "）" & vbCrLf _
                     & "  行数：" & colNew.Count & vbCrLf & vbCrLf _
                     & "この日・この管轄の配置が、ShiftMax 上で上書きされます。", _
                     vbYesNo + vbExclamation + vbDefaultButton2, "新システムCSV を送る") Then
        Exit Sub
    End If

    ' fncUpdate_Kansei（更新ボタン）と同じ引数・同じ送り方
    Set dicArgs = CreateObject("Scripting.Dictionary")
    dicArgs("ArgReqType") = "管制更新"
    dicArgs("ArgNenTukiHi") = strNenTukiHi
    dicArgs("ArgKankatu") = strKankatuCd
    dicArgs("ArgCsv") = strBody

    Application.Cursor = xlWait
    typRtn = fncSend2(dicArgs)
    Application.Cursor = xlDefault

    If typRtn.blnReturn Then
        MsgBox "送信が終わりました。", vbOKOnly + vbInformation
        Exit Sub
    End If

    If typRtn.strMessage = "" Then Exit Sub   ' ログインのキャンセル

    ' エラーの明細（行・区分・項目・メッセージ）があればファイルに残す
    On Error Resume Next
    If IsArray(typRtn.arrData) Then
        For i = LBound(typRtn.arrData) To UBound(typRtn.arrData)
            strDetail = strDetail & Join(typRtn.arrData(i), ",") & vbCrLf
        Next
    End If
    On Error GoTo err_exit
    If strDetail <> "" Then
        Call fncWriteUtf8(fncSidePath(strPath, "送信エラー"), typRtn.strMessage & vbCrLf & strDetail)
        MsgBox typRtn.strMessage & vbCrLf & vbCrLf & "明細：" & fncSidePath(strPath, "送信エラー"), vbOKOnly + vbExclamation
    Else
        MsgBox typRtn.strMessage, vbOKOnly + vbExclamation
    End If
    Exit Sub

err_exit:
    Application.Cursor = xlDefault
    MsgBox "処理中にエラーが発生しました。" & vbCrLf & Err.Description, vbOKOnly + vbExclamation
End Sub

'==========================================================================
' 共通：ファイルを選び、確かめ、送る本文を作る
'   戻り値 False＝止めた（理由はこの中で表示済み）
'==========================================================================
Private Function fncPrepare(ByRef strPath As String, ByRef strNenTukiHi As String, _
                            ByRef strKankatuCd As String, ByRef strKankatuName As String, _
                            ByRef strBody As String, ByRef colNew As Collection) As Boolean
    Dim v As Variant
    Dim colRows As Collection
    Dim arrRow As Variant, arrHead As Variant, arrNames As Variant
    Dim i As Long, r As Long
    Dim strErr As String, lngErr As Long
    Dim strFileName As String, strFileDate As String, strFileKankatu As String

    fncPrepare = False

    v = Application.GetOpenFilename("新システムのCSV (*.csv),*.csv", , "新システム（/handoff）の CSV を選んでください")
    If VarType(v) = vbBoolean Then Exit Function   ' キャンセル
    strPath = CStr(v)

    ' 🔴 /handoff の CSV は UTF-8（BOM 付き）。既存の fncRead は Shift_JIS で読むため使わない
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
        ' 15〜17列目（リーダー・サブ・遠距離）は送る前に設定シートの名前へ書き換えるので見ない
        If i < 14 Or i > 16 Then
            If arrHead(i) <> arrNames(i) Then
                MsgBox i + 1 & "列目の見出しが「" & arrNames(i) & "」ではありません（「" & arrHead(i) & "」）。", vbOKOnly + vbExclamation
                Exit Function
            End If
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
    If Not fncFindKankatu(strFileKankatu, strKankatuCd, strKankatuName) Then Exit Function

    ' ── 行ごとの確認 ─────────────────────────
    Set colNew = New Collection
    For r = 2 To colRows.Count
        arrRow = colRows(r)
        If UBound(arrRow) <> COL_COUNT - 1 Then
            Call fncAddErr(strErr, lngErr, r & "行目：列の数が " & UBound(arrRow) + 1 & " です")
        ElseIf arrRow(0) <> strNenTukiHi Then
            Call fncAddErr(strErr, lngErr, r & "行目：日付が " & arrRow(0) & " です（1行目は " & strNenTukiHi & "）")
        Else
            Call fncCheckRow(arrRow, r, strErr, lngErr)
            colNew.Add fncToLine(arrRow)
        End If
    Next
    If lngErr > 0 Then
        MsgBox "送れない行が " & lngErr & " 件あります。止めます。" & vbCrLf & vbCrLf & strErr, vbOKOnly + vbExclamation
        Exit Function
    End If

    ' ── 送る本文：見出しは設定シートで書き換え、CRLF・末尾にも CRLF（fncCreateCsv_Kansei と同じ形）──
    strBody = fncHeaderLine() & vbCrLf
    For r = 1 To colNew.Count
        strBody = strBody & colNew(r) & vbCrLf
    Next

    fncPrepare = True
End Function

' 警備先番号・現場コード・個人コードがマスターにあるか（べんり君の送信で止まるものを先に見る）
Private Sub fncCheckRow(ByVal arrRow As Variant, ByVal r As Long, ByRef strErr As String, ByRef lngErr As Long)
    Dim wsKinmu As Worksheet, wsShain As Worksheet
    Dim v As Variant, strCd As String

    Set wsKinmu = fncGetWorksheet("勤務マスター")
    Set wsShain = fncGetWorksheet("社員マスター")

    ' 警備先番号 → 現場コード（fncCreateCsv_Kansei と同じ引き方）
    v = fncMatchStr(CStr(arrRow(2)), wsKinmu.Range("勤務マスター_警備先番号"), 0)
    If Not IsNumeric(v) Then
        Call fncAddErr(strErr, lngErr, r & "行目：警備先番号 " & arrRow(2) & " が勤務マスターにありません（" & arrRow(3) & "）")
    Else
        strCd = CStr(wsKinmu.Range("勤務マスター_現場コード").Cells(CLng(v), 1).Value)
        If strCd <> arrRow(1) Then
            Call fncAddErr(strErr, lngErr, r & "行目：現場コードが勤務マスターと違います（CSV " & arrRow(1) & "／マスター " & strCd & "）")
        End If
    End If

    ' 個人コード（0 は空き枠）
    If arrRow(10) <> "0" Then
        v = fncMatchStr(CStr(arrRow(10)), wsShain.Range("社員マスター_個人コード"), 0)
        If Not IsNumeric(v) Then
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
' 突き合わせ：開いている管制シートから、べんり君が今作る中身と比べる
'==========================================================================
Private Function fncCompareWithSheet(ByVal ws As Object, ByVal strPath As String, ByVal strNenTukiHi As String, _
                                     ByVal strKankatuCd As String, ByVal colNew As Collection) As String
    Dim strSheetDate As String, strSheetKankatu As String
    Dim typStr As STR_RETURN_TYPE
    Dim colOld As Collection, arrLines As Variant, i As Long
    Dim lngSame As Long, strOnlyNew As String, strOnlyOld As String, lngOnlyNew As Long, lngOnlyOld As Long

    fncCompareWithSheet = "突き合わせはしていません。" & vbCrLf _
                        & "  べんり君と比べるときは、" & strNenTukiHi & " の管制シートを開いてから実行してください。"

    If TypeName(ws) <> "Worksheet" Then Exit Function
    ' 雛形（sht管制）ではなく、日ごとの管制シート（sht管制NN）
    If ws.CodeName = STR_CODENAME_KANSEI Or Not (ws.CodeName Like STR_CODENAME_KANSEI & "*") Then Exit Function

    ' 管制シートの年月・日・管轄（更新ボタンと同じ組み立て）
    On Error Resume Next
    strSheetDate = "" & ws.OLEObjects("cmbNenTuki").Object.Value
    strSheetDate = Left(strSheetDate, 4) & "/" & Right(strSheetDate, 2) & "/" & ws.OLEObjects("cmbHi").Object.Value
    strSheetKankatu = "" & ws.OLEObjects("cmbKankatu").Object.Value
    On Error GoTo 0

    If strSheetDate <> strNenTukiHi Or strSheetKankatu <> strKankatuCd Then
        fncCompareWithSheet = "突き合わせはしていません。" & vbCrLf _
                            & "  開いている管制シートは " & strSheetDate & "・管轄 " & strSheetKankatu & " です（CSV は " & strNenTukiHi & "・管轄 " & strKankatuCd & "）。"
        Exit Function
    End If

    ' べんり君が更新ボタンで作る CSV（既存の関数をそのまま呼ぶ。送信はしない）
    typStr = fncCreateCsv_Kansei(ws, strNenTukiHi, "管制更新")
    If typStr.lngErrCode <> 0 Then
        fncCompareWithSheet = "突き合わせできませんでした（べんり君側の CSV が作れない）：" & vbCrLf & "  " & typStr.strMessage
        Exit Function
    End If
    Call fncWriteUtf8(fncSidePath(strPath, "べんり君の中身"), typStr.strReturn)

    ' 見出しを除いた行どうしを、順番を問わずに比べる
    Set colOld = New Collection
    arrLines = Split(typStr.strReturn, vbCrLf)
    For i = 1 To UBound(arrLines)
        If arrLines(i) <> "" Then colOld.Add arrLines(i)
    Next
    lngSame = fncDiff(colNew, colOld, strOnlyNew, lngOnlyNew, strOnlyOld, lngOnlyOld)

    Call fncWriteUtf8(fncSidePath(strPath, "差分"), _
          "日付 " & strNenTukiHi & "／管轄 " & strKankatuCd & vbCrLf _
        & "一致 " & lngSame & " 行／新システムだけ " & lngOnlyNew & " 行／べんり君だけ " & lngOnlyOld & " 行" & vbCrLf & vbCrLf _
        & "---- 新システムだけ ----" & vbCrLf & strOnlyNew & vbCrLf _
        & "---- べんり君だけ ----" & vbCrLf & strOnlyOld)

    fncCompareWithSheet = "べんり君の管制シートと突き合わせました。" & vbCrLf _
                        & "  一致 " & lngSame & " 行／新システムだけ " & lngOnlyNew & " 行／べんり君だけ " & lngOnlyOld & " 行" & vbCrLf _
                        & "  " & fncSidePath(strPath, "差分")
End Function

' 行の多重集合どうしの差。戻り値＝一致した行数
Private Function fncDiff(ByVal colA As Collection, ByVal colB As Collection, _
                         ByRef strOnlyA As String, ByRef lngOnlyA As Long, _
                         ByRef strOnlyB As String, ByRef lngOnlyB As Long) As Long
    Dim dic As Object, x As Variant, k As Variant, n As Long, lngSame As Long

    Set dic = CreateObject("Scripting.Dictionary")
    For Each x In colA
        If dic.Exists(x) Then dic(x) = dic(x) + 1 Else dic.Add x, 1
    Next
    For Each x In colB
        If dic.Exists(x) Then
            If dic(x) > 0 Then
                dic(x) = dic(x) - 1
                lngSame = lngSame + 1
            Else
                strOnlyB = strOnlyB & x & vbCrLf: lngOnlyB = lngOnlyB + 1
            End If
        Else
            strOnlyB = strOnlyB & x & vbCrLf: lngOnlyB = lngOnlyB + 1
        End If
    Next
    For Each k In dic.Keys
        For n = 1 To dic(k)
            strOnlyA = strOnlyA & k & vbCrLf: lngOnlyA = lngOnlyA + 1
        Next
    Next
    fncDiff = lngSame
End Function

'==========================================================================
' 部品
'==========================================================================

' 見出し行（fncCreateCsv_Kansei と同じ書き換え：リーダー・サブ・遠距離は設定シートの名前）
Private Function fncHeaderLine() As String
    Dim arrNames As Variant, arrHead() As String, i As Long, strKoumoku As String

    arrNames = HeaderNames()
    ReDim arrHead(COL_COUNT - 1)
    For i = 0 To COL_COUNT - 1
        Select Case arrNames(i)
            Case "リーダー", "サブ", "遠距離"
                strKoumoku = fncGetSetteiValue(arrNames(i))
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

' 全項目を " で囲み、値の中の " は "" にする（fncCreateCsv_Kansei と同じ）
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
    fncSplitFileName = (strKankatu <> "")
End Function

' 管轄名 → 管轄マスターのコード。1件に決まらなければ選んでもらう
Private Function fncFindKankatu(ByVal strName As String, ByRef strCd As String, ByRef strDisp As String) As Boolean
    Dim ws As Worksheet, rngCd As Range, rngDisp As Range
    Dim r As Long, lngHit As Long, strList As String, strIn As String

    fncFindKankatu = False
    Set ws = fncGetWorksheet("管轄マスター")
    If ws Is Nothing Then
        MsgBox "管轄マスターが見つかりません。マスターを取得してから実行してください。", vbOKOnly + vbExclamation
        Exit Function
    End If
    Set rngCd = ws.Range("管轄マスター_管轄コード")
    Set rngDisp = ws.Range("管轄マスター_管轄表示")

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

    ' 1件に決まらない → コードを入れてもらう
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

' 読み込んだ CSV の隣に置くファイルの名前（例：べんり君_2026-12-08_東京_差分.txt）
Private Function fncSidePath(ByVal strPath As String, ByVal strSuffix As String) As String
    fncSidePath = Left$(strPath, Len(strPath) - 4) & "_" & strSuffix & ".txt"
End Function

Private Function fncReadUtf8(ByVal strPath As String) As String
    Dim st As Object, s As String
    Set st = CreateObject("ADODB.Stream")
    st.Type = 2            ' テキスト
    st.Charset = "utf-8"
    st.Open
    st.LoadFromFile strPath
    s = st.ReadText(-1)    ' 全部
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
