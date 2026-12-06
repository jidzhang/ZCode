@echo off
rem Local build entry for the npm-channel CLI packages
rem (@dc99-tech/zcode-cli + @dc99-tech/zcode-tui, see specs/zcode-unified-distribution.md).
rem
rem Usage:
rem   build-cli.bat             Build and pack only. Artifacts stay under
rem                             dist\zcode\npm\<version>\. Nothing is installed,
rem                             nothing is published.
rem   build-cli.bat --install   After building, install both packed tarballs into
rem                             the global npm prefix from the local files.
rem
rem Publishing to npm happens only via GitHub Actions when a v* tag is pushed;
rem this script never publishes. Version comes from the root package.json
rem (same line as desktop release tags).
rem
rem NOTE: keep this file ASCII-only; cmd parses .bat in the ANSI codepage (GBK).
setlocal
cd /d %~dp0

rem npm packages must embed the production provider config; the build script
rem fails staging otherwise. Keep turbo telemetry off like the other one-click bats.
set "ZCODE_ENV=production"
set "TURBO_TELEMETRY_DISABLED=1"

set "DO_INSTALL="
if "%~1"=="" goto :args_ok
if /i "%~1"=="--install" set "DO_INSTALL=1" & goto :args_ok
echo Unknown argument: %~1
echo Usage: build-cli.bat [--install]
goto :fail

:args_ok
call pnpm --version >nul 2>&1
if errorlevel 1 goto :no_pnpm

for /f "usebackq delims=" %%v in (`node -p "require('./package.json').version"`) do set "PKG_VERSION=%%v"
if "%PKG_VERSION%"=="" goto :no_version
echo Building npm packages for version %PKG_VERSION% ...

call pnpm run build:npm
if errorlevel 1 goto :fail

set "PKG_DIR=%~dp0dist\zcode\npm\%PKG_VERSION%"
if not exist "%PKG_DIR%\zcode-cli\package.json" goto :no_stage

pushd "%PKG_DIR%\zcode-cli"
call npm pack
if errorlevel 1 goto :fail_pop
popd
pushd "%PKG_DIR%\zcode-tui"
call npm pack
if errorlevel 1 goto :fail_pop
popd

if not defined DO_INSTALL goto :done_no_install

echo Installing local tarballs into the global npm prefix ...
rem The --allow-scripts list REPLACES the user .npmrc allowScripts setting for
rem this install (npm ignores the rc file when the flag is present), so both
rem native-optional packages must be listed or their scripts get blocked.
call npm i -g --allow-scripts=koffi,unsafe-pointer "%PKG_DIR%\zcode-cli\dc99-tech-zcode-cli-%PKG_VERSION%.tgz" "%PKG_DIR%\zcode-tui\dc99-tech-zcode-tui-%PKG_VERSION%.tgz"
if errorlevel 1 goto :fail

echo.
echo INSTALLED. Verify with:  zcode --version
echo Uninstall with:          npm uninstall -g @dc99-tech/zcode-cli
goto :end

:done_no_install
echo.
echo DONE. Packages in %PKG_DIR%
echo Nothing installed, nothing published. To install locally: build-cli.bat --install
goto :end

:no_pnpm
echo pnpm not found in PATH. Install it manually first: npm i -g pnpm@10.33.2
goto :fail
:no_version
echo Could not read version from root package.json.
goto :fail
:no_stage
echo Staged packages not found under %PKG_DIR% - build:npm output missing.
goto :fail
:fail_pop
popd
goto :fail
:fail
echo.
echo BUILD FAILED
:end
PAUSE
