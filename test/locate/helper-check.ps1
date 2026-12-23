# Compiles the C# of src/locate/helper.ps1 with the fakes beside this file and prints name=result. Touches no window.
$ErrorActionPreference = 'Stop'
$script = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../../src/locate/helper.ps1')) -replace "`r`n", "`n"
$from = $script.IndexOf("@'`n") + 3
$code = $script.Substring($from, $script.IndexOf("`n'@", $from) - $from) + "`n" + [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'helper-fakes.cs'))
# The laptop runs the helper in Windows PowerShell, whose compiler knows C# 5 only.
if ($PSVersionTable.PSVersion.Major -ge 6) { Add-Type -TypeDefinition $code -CompilerOptions '-langversion:5' -IgnoreWarnings }
else { Add-Type -ReferencedAssemblies System.Core -TypeDefinition $code }
[Checks]::Run()
