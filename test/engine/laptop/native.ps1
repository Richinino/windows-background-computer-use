# Test window of our own: a text field, a counter and a real modal dialog. Never takes the foreground. Closes itself after 100 s.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition 'public class QuietForm : System.Windows.Forms.Form { protected override bool ShowWithoutActivation { get { return true; } } }'
$f = New-Object QuietForm; $f.Text = 'CU engine native'; $f.Width = 700; $f.Height = 400
$l = New-Object Windows.Forms.Label; $l.Text = 'COUNT 0'; $l.Top = 10; $l.Left = 10; $l.Width = 300
$t = New-Object Windows.Forms.TextBox; $t.AccessibleName = 'Meno'; $t.Top = 50; $t.Left = 10; $t.Width = 300
$add = New-Object Windows.Forms.Button; $add.Text = 'Pridaj'; $add.Top = 90; $add.Left = 10; $add.Width = 150; $add.Height = 50
$ask = New-Object Windows.Forms.Button; $ask.Text = 'Otvor'; $ask.Top = 90; $ask.Left = 200; $ask.Width = 150; $ask.Height = 50
$script:n = 0; $add.Add_Click({ $script:n++; $l.Text = "COUNT $script:n" })
$ask.Add_Click({ $d = New-Object QuietForm; $d.Text = 'CU otazka'; $b = New-Object Windows.Forms.Button; $b.Text = 'Zavri'; $b.Add_Click({ $d.Close() }); $d.Controls.Add($b); [void]$d.ShowDialog($f) })
$f.Controls.AddRange(@($l, $t, $add, $ask))
$timer = New-Object Windows.Forms.Timer; $timer.Interval = 100000; $timer.Add_Tick({ [Environment]::Exit(0) }); $timer.Start()
[Windows.Forms.Application]::Run($f)
