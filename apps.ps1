# Every app in the Start menu (name + app ID), as one JSON line. Used by the app groups' picker.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$list = @(Get-StartApps | Where-Object { $_.Name -and $_.AppID -and $_.AppID -notmatch '^https?:|\.(url|txt|chm|html?|pdf|rtf)$' -and $_.Name -notmatch '^(un|de)install|uninstall$' } |
    Sort-Object Name | ForEach-Object { [ordered]@{ name = "$($_.Name)"; id = "$($_.AppID)" } })
ConvertTo-Json -Compress -Depth 3 -InputObject @{ apps = $list }
