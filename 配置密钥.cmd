@echo off
chcp 65001 >nul
cd /d "%~dp0"
powershell.exe -NoProfile -Command "$k=Read-Host 'DeepSeek API Key' -AsSecureString; if ($k.Length -gt 0) { New-Item -ItemType Directory -Force data | Out-Null; ConvertFrom-SecureString $k | Set-Content -Encoding ascii data/key.dpapi }"
echo 请重启后端使设置生效。不要分享 data 目录。
pause
