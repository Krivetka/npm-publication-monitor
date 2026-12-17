# Opens the HTML made by build.mjs in Microsoft Word, embeds the images, inserts the table of
# contents and the page numbers (top right, none on the title page), and saves the explanatory
# note as .docx and .pdf.
#   pwsh -File documentation/thesis/convert.ps1 [-Html <file>] [-Name Kuliashov_Ivan_Thesis]
param([string]$Html = '', [string]$Name = 'Kuliashov_Ivan_Thesis', [string]$OutDir = '')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Html) { $Html = Join-Path $here '..\build\thesis-word.html' }
if (-not $OutDir) { $OutDir = Join-Path $here '..' }
$html = (Resolve-Path $Html).Path
$out = (Resolve-Path $OutDir).Path
$docx = Join-Path $out "$Name.docx"
$pdf = Join-Path $out "$Name.pdf"

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  "step: opening"
  $doc = $word.Documents.Open($html, $false, $false, $false)
  # Page: A4, margins left 25 mm, right 10 mm, top and bottom 20 mm
  $ps = $doc.PageSetup
  $ps.PaperSize = 7
  $ps.TopMargin = 56.7; $ps.BottomMargin = 56.7; $ps.LeftMargin = 70.9; $ps.RightMargin = 28.35
  $ps.HeaderDistance = 28.35; $ps.FooterDistance = 28.35
  # Embed the linked images
  foreach ($s in @($doc.InlineShapes)) {
    try { if ($s.LinkFormat -ne $null) { $s.LinkFormat.SavePictureWithDocument = $true; $s.LinkFormat.BreakLink() } } catch {}
  }
  # Tables: full text width, the header row repeated on every page, rows not split
  foreach ($t in @($doc.Tables)) {
    try { $t.AutoFitBehavior(2) } catch {}          # wdAutoFitWindow: the table takes the text width
    try { $t.PreferredWidthType = 2; $t.PreferredWidth = 100 } catch {}
    # Three columns or more: the width of a column follows the mean length of its text
    try {
      $nc = $t.Columns.Count
      if ($nc -ge 3) {
        $len = New-Object double[] $nc
        $maxw = New-Object double[] $nc
        foreach ($c in @($t.Range.Cells)) {
          $text = $c.Range.Text; $i = $c.ColumnIndex - 1
          $len[$i] += [Math]::Min($text.Length, 80)
          foreach ($tok in ($text -split '[s/]+')) { if ($tok.Length -gt $maxw[$i]) { $maxw[$i] = $tok.Length } }
        }
        $sum = 0.0
        for ($i = 0; $i -lt $nc; $i++) { $len[$i] = [Math]::Max([Math]::Min([Math]::Max($len[$i] / $t.Rows.Count, 9), 48), [Math]::Min($maxw[$i] + 3, 20)); $sum += $len[$i] }
        for ($i = 0; $i -lt $nc; $i++) { $col = $t.Columns.Item($i + 1); $col.PreferredWidthType = 2; $col.PreferredWidth = [Math]::Round(100 * $len[$i] / $sum, 1) }
      }
    } catch {}
    try {
      $t.Range.Font.Size = 10.5
      $pf = $t.Range.ParagraphFormat
      $pf.LineSpacingRule = 0; $pf.SpaceBefore = 0; $pf.SpaceAfter = 0; $pf.FirstLineIndent = 0; $pf.Alignment = 0
      $t.TopPadding = 2; $t.BottomPadding = 2; $t.LeftPadding = 4; $t.RightPadding = 4
    } catch {}
    try { $t.Rows.Item(1).HeadingFormat = -1 } catch {}
    try { $t.Rows.AllowBreakAcrossPages = 0 } catch {}
    # the paragraph after a table does not touch its border
    try { $n = $t.Range.Next(4, 1); if ($n -ne $null -and $n.ParagraphFormat.SpaceBefore -lt 8) { $n.ParagraphFormat.SpaceBefore = 8 } } catch {}
  }
  # Footnotes: numbered through the whole document, 10 pt, single spacing
  $doc.Footnotes.NumberingRule = 0      # wdRestartContinuous
  $doc.Footnotes.StartingNumber = 1
  try {
    $fs = $doc.Styles.Item(-30)          # wdStyleFootnoteText
    $fs.Font.Name = 'Times New Roman'; $fs.Font.Size = 10
    $fs.ParagraphFormat.LineSpacingRule = 0; $fs.ParagraphFormat.FirstLineIndent = 0
    $fs.ParagraphFormat.SpaceAfter = 0; $fs.ParagraphFormat.Alignment = 0
  } catch {}
  # An appendix is an entry of the table of contents: "Appendix N. Title", from a field in the line "APPENDIX N"
  foreach ($p in @($doc.Paragraphs)) {
    $m = [regex]::Match($p.Range.Text, '^\s*APPENDIX (\d+)\s*$')
    if ($m.Success) {
      $title = $p.Next().Range.Text.Trim().Replace('"', "'")
      $at = $p.Range; $at.MoveEnd(1, -1) | Out-Null; $at.Collapse(0)
      $doc.Fields.Add($at, 9, ('"Appendix {0}. {1}" \l 2' -f $m.Groups[1].Value, $title), $false) | Out-Null   # wdFieldTOCEntry
    }
  }
  # Table of contents at the placeholder: heading levels 1 and 2
  $range = $doc.Content
  $find = $range.Find; $find.ClearFormatting()
  if ($find.Execute('[[TOC]]')) {
    $range.Text = ''
    $toc = $doc.TablesOfContents.Add($range, $true, 1, 2, $true, '', $true, $true, '', $true, $true)
    $toc.Update()
  }
  # Page numbers in the header, at the right; none on the title page
  $sec = $doc.Sections.Item(1)
  $sec.PageSetup.DifferentFirstPageHeaderFooter = -1
  $header = $sec.Headers.Item(1)        # wdHeaderFooterPrimary
  [void]$header.PageNumbers.Add(2, $false)   # wdAlignPageNumberRight
  try {
    $header.Range.Font.Name = 'Times New Roman'; $header.Range.Font.Size = 12
  } catch {}
  "step: fields"
  $doc.Fields.Update() | Out-Null
  if ($doc.TablesOfContents.Count -gt 0) {
    $doc.TablesOfContents.Item(1).Update()
    # the contents: plain 12 pt, without the capitals and the bold of the headings
    $tr = $doc.TablesOfContents.Item(1).Range
    $tr.Font.Name = 'Times New Roman'; $tr.Font.Size = 12; $tr.Font.Bold = 0
    $tr.ParagraphFormat.FirstLineIndent = 0
  }
  "step: saving"
  $doc.SaveAs2($docx, 16)
  "step: pdf"
  $doc.ExportAsFixedFormat($pdf, 17)
  "pages_total=$($doc.ComputeStatistics(2))"
  "footnotes=$($doc.Footnotes.Count)"
  "tables=$($doc.Tables.Count)"
  "images=$($doc.InlineShapes.Count)"
  $doc.Close($false)
} finally {
  $word.Quit()
}
# Word stamps the name of the Windows user as the author: set the name of the title page
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($docx, "Update")
try {
  $entry = $zip.GetEntry("docProps/core.xml")
  $reader = New-Object System.IO.StreamReader($entry.Open()); $xml = $reader.ReadToEnd(); $reader.Close()
  $xml = $xml -replace "<dc:creator>[^<]*</dc:creator>", "<dc:creator>Ivan Kuliashov</dc:creator>" -replace "<cp:lastModifiedBy>[^<]*</cp:lastModifiedBy>", "<cp:lastModifiedBy>Ivan Kuliashov</cp:lastModifiedBy>"
  $entry.Delete()
  $new = $zip.CreateEntry("docProps/core.xml")
  $writer = New-Object System.IO.StreamWriter($new.Open(), (New-Object System.Text.UTF8Encoding($false))); $writer.Write($xml); $writer.Close()
} finally { $zip.Dispose() }
"saved $docx"
"saved $pdf"
