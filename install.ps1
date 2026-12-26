# Installs or updates sgrinder on Windows, without administrator rights:
#   irm https://github.com/seongmincho33/sgrinder/releases/latest/download/install.ps1 | iex
#
# $env:SGRINDER_VERSION = "0.1.0"   installs that version instead of the latest one
# $env:SGRINDER_BASE_URL = "..."    downloads from a mirror, for networks without GitHub access
& {
    $ErrorActionPreference = "Stop"
    $ProgressPreference = "SilentlyContinue"  # the progress bar makes downloads much slower
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $base = "https://github.com/seongmincho33/sgrinder/releases"
    if ($env:SGRINDER_BASE_URL) {
        $base = $env:SGRINDER_BASE_URL.TrimEnd("/")
    } elseif ($env:SGRINDER_VERSION) {
        $base = "$base/download/v" + $env:SGRINDER_VERSION.TrimStart("v")
    } else {
        $base = "$base/latest/download"
    }

    # Windows on Arm runs the x64 build through its built-in emulation.
    $name = "sgrinder-windows-x64"
    $app = Join-Path $env:LOCALAPPDATA "Programs\sgrinder"
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("sgrinder-" + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
        Write-Host "Downloading $name"
        $zip = Join-Path $tmp "$name.zip"
        Invoke-WebRequest "$base/$name.zip" -OutFile $zip -UseBasicParsing
        Invoke-WebRequest "$base/$name.zip.sha256" -OutFile "$zip.sha256" -UseBasicParsing
        $expected = ((Get-Content "$zip.sha256" -Raw) -split "\s+")[0]
        if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected) {
            throw "the download is damaged (checksum mismatch)"
        }
        Expand-Archive $zip -DestinationPath $tmp

        # Only the program lives here. Scripts and results are in .sgrinder in the home folder.
        if (Test-Path $app) {
            try { Remove-Item $app -Recurse -Force }
            catch { throw "cannot replace $app. Stop sgrinder if it is running, then try again" }
        }
        New-Item -ItemType Directory -Path (Split-Path $app) -Force | Out-Null
        Move-Item (Join-Path $tmp $name) $app
    } finally {
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }

    $path = [Environment]::GetEnvironmentVariable("Path", "User")
    if (($path -split ";") -notcontains $app) {
        [Environment]::SetEnvironmentVariable("Path", ("$path;$app").TrimStart(";"), "User")
    }
    if (($env:Path -split ";") -notcontains $app) { $env:Path += ";$app" }

    Write-Host "Installed $(& (Join-Path $app 'sgrinder.exe') --version) in $app"
    Write-Host "Start it with: sgrinder start"
}
