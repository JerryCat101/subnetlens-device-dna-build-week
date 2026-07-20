[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$InstallerPath
)

$ErrorActionPreference = 'Stop'
$expectedName = 'Subnetlens-Device-DNA-Build-Week-1.0.0-beta.8.exe'
$expectedBytes = 121887016
$expectedHash = '61F35288FE307B067082CE65AE3D59917375039A662E3B1D489AE7FD1036D08C'
$expectedPublisher = 'CN=HELIOSOFT LTD'

$file = Get-Item -LiteralPath $InstallerPath -ErrorAction Stop
if ($file.PSIsContainer) { throw 'InstallerPath must point to a file.' }

$hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
$signer = if ($signature.SignerCertificate) {
    $signature.SignerCertificate.Subject
} else {
    '(none)'
}

$checks = [ordered]@{
    Filename = $file.Name -eq $expectedName
    Bytes = $file.Length -eq $expectedBytes
    SHA256 = $hash -eq $expectedHash
    Authenticode = $signature.Status -eq [System.Management.Automation.SignatureStatus]::Valid
    Publisher = $signer -like "*$expectedPublisher*"
    Timestamp = $null -ne $signature.TimeStamperCertificate
}

[pscustomobject]@{
    Path = $file.FullName
    Filename = $file.Name
    Bytes = $file.Length
    SHA256 = $hash
    SignatureStatus = $signature.Status
    Signer = $signer
    TimestampSigner = if ($signature.TimeStamperCertificate) {
        $signature.TimeStamperCertificate.Subject
    } else {
        '(none)'
    }
} | Format-List

$checks.GetEnumerator() | ForEach-Object {
    $label = if ($_.Value) { 'PASS' } else { 'FAIL' }
    Write-Host ("[{0}] {1}" -f $label, $_.Key)
}

if ($checks.Values -contains $false) {
    throw 'One or more release identity checks failed.'
}

Write-Host 'PASS: this file matches the signed Build Week judge candidate.' -ForegroundColor Green
