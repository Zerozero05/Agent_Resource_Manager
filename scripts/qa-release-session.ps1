$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or
    $env:RUNNER_OS -cne 'Windows' -or $env:GITHUB_REPOSITORY -cne 'Zerozero05/Agent_Resource_Manager' -or
    $env:GITHUB_REF_NAME -cne 'codex/qa-download-observer-evidence-20261204' -or $env:ARM_NATIVE_NETWORK_LOAD -cne 'download' -or
    [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){
    throw 'This dedicated session credential is restricted to the isolated Windows download test.'
}
$until=[DateTimeOffset]::Parse('2026-12-04T12:20:12+00:00')
$delay=$until-[DateTimeOffset]::UtcNow
if($delay.TotalSeconds -gt 480){throw 'Unexpected server retry time for this bounded download round.'}
if($delay.TotalSeconds -gt 0){
    Write-Output 'Waiting for the observed GitHub rate-limit window to end.'
    while([DateTimeOffset]::UtcNow -lt $until){Start-Sleep -Seconds 3}
}
$token=$env:ARM_RELEASE_READ_TOKEN
if([string]::IsNullOrWhiteSpace($token) -or $token.Length -gt 1024 -or $token -cmatch '[\x00-\x20\x7f]'){
    throw 'The runner-scoped read credential is missing.'
}
$address='https://api.github.com/repos/Panniantong/Agent-Reach/releases/421526768'
try {
    $response=Invoke-WebRequest -UseBasicParsing -Uri $address -TimeoutSec 20 -MaximumRedirection 0 -Headers @{
        Authorization='Bearer '+$token;Accept='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28'
    } -ErrorAction Stop
} catch {
    $code=if($_.Exception.Response){[int]$_.Exception.Response.StatusCode}else{0}
    throw "The read-only GitHub Actions credential could not read the fixed public release (HTTP $code)."
}
$release=$response.Content|ConvertFrom-Json
$asset=@($release.assets|Where-Object{ $_.id -eq 668240314 -and $_.name -ceq 'agent-reach.zip' -and $_.size -eq 676536 })
if($response.StatusCode -ne 200 -or [int]@($response.Headers['x-ratelimit-limit'])[0] -le 60 -or
   $release.id -ne 421526768 -or $release.tag_name -cne 'v1.6.0' -or $asset.Count -ne 1){
    throw 'Authenticated read-only release metadata does not match the original fixed workload.'
}

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class IsolatedReleaseSession {
    const string User = "panniantong/agent-reach";
    const string Target = User + ".io.github.skill-manager.github";
    const int NotFound = 1168;
    const int Generic = 1;
    const int Session = 1;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Credential {
        public int Flags, Type;
        [MarshalAs(UnmanagedType.LPWStr)] public string TargetName, Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public int BlobSize;
        public IntPtr Blob;
        public int Persist, AttributeCount;
        public IntPtr Attributes;
        [MarshalAs(UnmanagedType.LPWStr)] public string TargetAlias, UserName;
    }
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern bool CredWriteW(ref Credential credential, int flags);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
    static extern bool CredDeleteW(string target, int type, int flags);
    [DllImport("advapi32.dll")]
    static extern void CredFree(IntPtr credential);

    static void RequireAbsent() {
        if (CredReadW(Target, Generic, 0, out IntPtr pointer)) {
            CredFree(pointer);
            throw new InvalidOperationException("This test requires a previously empty runner credential slot.");
        }
        if (Marshal.GetLastWin32Error() != NotFound)
            throw new InvalidOperationException("The isolated credential slot could not be validated.");
    }
    public static void Set(string token) {
        RequireAbsent();
        byte[] bytes = Encoding.Unicode.GetBytes(token);
        GCHandle pinned = GCHandle.Alloc(bytes, GCHandleType.Pinned);
        try {
            var credential = new Credential { Type=Generic, Persist=Session, TargetName=Target,
                UserName=User, Comment="GitHub hosted read-only release validation", BlobSize=bytes.Length,
                Blob=pinned.AddrOfPinnedObject() };
            if (!CredWriteW(ref credential, 0))
                throw new InvalidOperationException("The isolated session credential could not be saved.");
        } finally {
            Array.Clear(bytes,0,bytes.Length);
            pinned.Free();
        }
    }
    public static void Clear() {
        if(!CredDeleteW(Target, Generic, 0) && Marshal.GetLastWin32Error()!=NotFound)
            throw new InvalidOperationException("The isolated release session credential was not cleared.");
        RequireAbsent();
    }
}
'@
[IsolatedReleaseSession]::Set($token)
$exitCode=1
try {
    $token=$null
    Remove-Item Env:ARM_RELEASE_READ_TOKEN -ErrorAction Stop
    Write-Output 'The fixed public release was verified with a session-only runner credential.'
    & node (Join-Path $PSScriptRoot 'network-screen-timeline.mjs')
    $exitCode=$LASTEXITCODE
} finally {
    [IsolatedReleaseSession]::Clear()
    Write-Output 'The temporarily populated runner credential was cleared.'
}
exit $exitCode
