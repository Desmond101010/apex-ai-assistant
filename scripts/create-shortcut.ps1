$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop "Prime Desktop.lnk"
$npmPath = (Get-Command npm.cmd).Source

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $npmPath
$shortcut.Arguments = "run desktop"
$shortcut.WorkingDirectory = $projectRoot
$shortcut.WindowStyle = 7
$shortcut.Description = "Launch Prime personal assistant"
$shortcut.Save()

Write-Output "Created shortcut: $shortcutPath"
