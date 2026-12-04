param([Parameter(Mandatory)][ValidateSet('read','on','off')][string]$Mode)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:GITHUB_REPOSITORY -cne 'Zerozero05/Agent_Resource_Manager' -or $env:RUNNER_OS -cne 'Windows' -or
    $env:GITHUB_REF_NAME -notlike 'codex/qa-native-palette-motion-e1518d5-*' -or
    -not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) {
    throw 'Expected the dedicated interactive GitHub-hosted motion job.'
}
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class HostedAnimationPreference {
    [DllImport("user32.dll", EntryPoint="SystemParametersInfoW", SetLastError=true)]
    static extern bool Get(uint action, uint uiParam, out int value, uint flags);
    [DllImport("user32.dll", EntryPoint="SystemParametersInfoW", SetLastError=true)]
    static extern bool Set(uint action, uint uiParam, IntPtr value, uint flags);
    public static bool Read() {
        if(!Get(0x1042,0,out int value,0))throw new Win32Exception(Marshal.GetLastWin32Error());
        return value!=0;
    }
    public static void Apply(bool enabled) {
        const uint updateHostedProfileAndNotify = 3;
        if(!Set(0x1043,0,new IntPtr(enabled?1:0),updateHostedProfileAndNotify))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        if(Read()!=enabled)throw new InvalidOperationException("The hosted animation preference was not applied.");
    }
}
'@
$before = [HostedAnimationPreference]::Read()
if ($Mode -ne 'read' -and $before -ne ($Mode -eq 'on')) {
    [HostedAnimationPreference]::Apply($Mode -eq 'on')
}
[pscustomobject]@{ before=$before; enabled=[HostedAnimationPreference]::Read() } | ConvertTo-Json -Compress
