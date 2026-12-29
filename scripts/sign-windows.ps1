#requires -Version 7.2
# Read a SHA-256 digest from stdin and output a P-256 signature in IEEE P1363 format.
$ErrorActionPreference = 'Stop'
$name = 'Zaixianyuedu.Update.P256.3D82F1A1'
$provider = [Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
$mode = [Security.Cryptography.CngKeyOpenOptions]::MachineKey -bor [Security.Cryptography.CngKeyOpenOptions]::Silent
$digest = [Convert]::FromBase64String([Console]::In.ReadToEnd())
if ($digest.Length -ne 32) { throw 'Expected SHA-256 digest' }
if (![Security.Cryptography.CngKey]::Exists($name, $provider, $mode)) {
    throw 'Reader signing key unavailable. Check the one-time Windows CNG grant for the online sandbox.'
}
$key = [Security.Cryptography.CngKey]::Open($name, $provider, $mode)
try {
    if (!$key.IsMachineKey -or $key.ExportPolicy -ne 0 -or
        $key.KeyUsage -ne [Security.Cryptography.CngKeyUsages]::Signing -or $key.KeySize -ne 256) {
        throw 'Unexpected signing key policy'
    }
    $signer = [Security.Cryptography.ECDsaCng]::new($key)
    try {
        $sig = $signer.SignHash($digest, [Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
        [Console]::Out.Write([Convert]::ToBase64String($sig))
    } finally { $signer.Dispose() }
} finally { $key.Dispose() }
