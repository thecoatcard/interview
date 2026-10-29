Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
Add-Type 'using System; using System.Runtime.InteropServices; public static class FixtureWindow { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n); }'
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Copilot synthetic native lesson fixture'
$form.Size = New-Object System.Drawing.Size(500,240)
$lessonInput = New-Object System.Windows.Forms.TextBox
$lessonInput.AccessibleName = 'Lesson input'
$lessonInput.Location = New-Object System.Drawing.Point(20,20)
$lessonInput.Width = 400
$button = New-Object System.Windows.Forms.Button
$button.Text = 'Check lesson'
$button.Location = New-Object System.Drawing.Point(20,70)
$button.Width = 140
$label = New-Object System.Windows.Forms.Label
$label.Text = 'Ready'
$label.Location = New-Object System.Drawing.Point(20,120)
$label.Width = 400
$button.Add_Click({ $label.Text = 'Native lesson checked: ' + $lessonInput.Text })
$form.Controls.AddRange(@($lessonInput,$button,$label))
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 300
$timer.Add_Tick({ [void][FixtureWindow]::ShowWindow($form.Handle, 5); $form.Activate(); $timer.Stop() })
$timer.Start()
[System.Windows.Forms.Application]::Run($form)
